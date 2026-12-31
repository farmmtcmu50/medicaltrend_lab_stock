import {cleanQualityFileChanges,qualityFileMetadata,qualityFileResponse,QUALITY_FILE_COUNT} from './quality-files.js';
import {publicShipment} from './receipt-inspection.js';
import {cleanQualityCriteria,cleanQualityForm,qualityText} from './quality-rules.js';
export const qualityEnabled=env=>env.ISO_QUALITY_WORKFLOW==='1';
export const qualityEnforced=env=>env.ISO_QUALITY_ENFORCE==='1';
// Activation is sticky in DB: switching a UI/config flag off must not bypass established holds.
export async function qualityEnvironment(env){
 const setting=await env.DB.prepare("SELECT value FROM settings WHERE key='iso_quality_enforced'").first();
 return setting?.value==='1'?{...env,ISO_QUALITY_WORKFLOW:'1',ISO_QUALITY_ENFORCE:'1'}:env;
}
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const now=()=>new Date().toISOString();
export const qualityToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export async function qualityPermissions(env,user){
 if(!qualityEnabled(env))return {can_verify:false,can_release:false};
 const row=await env.DB.prepare('SELECT can_verify,can_release FROM quality_permissions WHERE username=?').bind(user.username).first();
 return {can_verify:!!row?.can_verify,can_release:!!row?.can_release};
}
export function usableUnitSql(alias='s'){
 return `${alias}.expiry_date>=date('now','+7 hours') AND EXISTS(SELECT 1 FROM quality_units qu JOIN quality_shipments qs ON qs.shipment_id=qu.shipment_id JOIN stock_operations qo ON qo.operation_id=qs.shipment_id WHERE qu.barcode=${alias}.barcode AND qs.state='RELEASED' AND qo.reversed_by='' AND qs.item_id=${alias}.item_id AND qs.lot=${alias}.lot AND qs.expiry_date=${alias}.expiry_date)`;
}
export async function qualityIssueGuards(env,user,units,{sampling=false,guard,id,reason}){
 if(!qualityEnabled(env)){
  if(sampling)throw fail('ยังไม่เปิดใช้การทวนสอบ',404);
  return [];
 }
 if(!sampling&&!qualityEnforced(env))return [];
 const permission=await qualityPermissions(env,user);
 if(sampling&&!permission.can_verify)throw fail('ไม่มีสิทธิ์นำสินค้าไปทวนสอบ',403);
 if(sampling&&String(reason||'').trim().length<3)throw fail('กรุณาระบุเหตุผลและการทวนสอบที่ใช้ตัวอย่าง');
 if(!units.length||new Set(units.map(unit=>unit.barcode)).size!==units.length)throw fail('จำนวน QR ไม่ถูกต้อง',409);
 const predicate=sampling?`s.expiry_date>=date('now','+7 hours') AND EXISTS(SELECT 1 FROM quality_units qu JOIN quality_shipments qs ON qs.shipment_id=qu.shipment_id JOIN stock_operations qo ON qo.operation_id=qs.shipment_id WHERE qu.barcode=s.barcode AND qs.state='QUARANTINE' AND qo.reversed_by='' AND qs.item_id=s.item_id AND qs.lot=s.lot AND qs.expiry_date=s.expiry_date)`:usableUnitSql('s');
 const codes=JSON.stringify(units.map(unit=>unit.barcode));
 // One indexed set check for the whole selected package, repeated atomically at commit.
 const condition=`(SELECT COUNT(*) FROM stock_units s WHERE s.barcode IN (SELECT value FROM json_each(?)) AND s.status='IN_STOCK' AND ${predicate})=?`;
 if(!await env.DB.prepare('SELECT 1 ok WHERE '+condition).bind(codes,units.length).first())throw fail(sampling?'รับตัวอย่างได้เฉพาะการจัดส่งที่ยังอยู่ระหว่างทวนสอบและไม่หมดอายุ':'ยังไม่อนุมัติปล่อยใช้ / ถูกระงับ / หมดอายุ หรือยังไม่มีหลักฐานการจัดส่ง',409);
 const statements=[guard(id,condition,codes,units.length)];
 if(sampling)statements.push(guard(id,"EXISTS(SELECT 1 FROM quality_permissions p JOIN users u ON u.username=p.username WHERE p.username=? AND p.can_verify=1 AND u.is_active=1)",user.username));
 return statements;
}
function guard(env,id,condition,...args){return env.DB.prepare(`INSERT INTO workflow_guards(operation_id,ok) VALUES (?,CASE WHEN (${condition}) THEN 1 ELSE 0 END)`).bind(id,...args);}
function audit(env,user,action,target,details){return env.DB.prepare("INSERT INTO audit_logs(audit_id,timestamp,username,action,target_type,target_id,result,details) VALUES(?,?,?,?,'quality',?,'SUCCESS',?)").bind('QA-'+crypto.randomUUID(),now(),user.username,action,target,JSON.stringify(details));}
async function batch(env,statements){try{await env.DB.batch(statements);}catch(error){if(/CHECK|UNIQUE|FOREIGN KEY/.test(error.message))throw fail('ข้อมูลหรือสิทธิ์เปลี่ยนแล้ว กรุณาโหลดใหม่ก่อนยืนยัน',409);throw error;}}
const permissionGuard=(env,id,user,key)=>guard(env,id,`EXISTS(SELECT 1 FROM quality_permissions p JOIN users u ON u.username=p.username WHERE p.username=? AND p.${key}=1 AND u.is_active=1)`,user.username);
function publicRecord(row,technical){
 if(!row)return null;
 const base={shipment_id:row.shipment_id,status:row.status,revision:row.revision,submitted_by:row.submitted_by,submitted_at:row.submitted_at,reviewed_by:row.reviewed_by,reviewed_at:row.reviewed_at};
 return technical?{...base,updated_by:row.updated_by,criteria_id:row.criteria_id,criteria:JSON.parse(row.criteria_json),form:JSON.parse(row.form_json),evaluation:JSON.parse(row.evaluation_json),review_reason:row.review_reason,incident_ref:row.incident_ref,acceptance_confirmed:!!row.acceptance_confirmed}:base;
}
export async function qualityApi(request,env,user,readBody){
 if(!qualityEnabled(env))throw fail('ยังไม่เปิดใช้ขั้นตอนทวนสอบในระบบนี้',404);
 const url=new URL(request.url),path=url.pathname.replace(/^\/api\/quality/,''),method=request.method,permissions=await qualityPermissions(env,user),technical=user.role==='admin'||permissions.can_verify||permissions.can_release;
 const fileMatch=path.match(/^\/files\/([^/]+)$/);
 if(fileMatch&&method==='GET'){
  if(!technical)throw fail('ไม่มีสิทธิ์ดาวน์โหลดหลักฐานทางเทคนิค',403);
  const file=await env.DB.prepare('SELECT * FROM lot_verification_files WHERE file_id=?').bind(decodeURIComponent(fileMatch[1])).first();
  if(!file)throw fail('ไม่พบไฟล์หลักฐาน',404);
  return qualityFileResponse(file);
 }
 if(path==='/permissions'){
  if(user.role!=='admin')throw fail('เฉพาะผู้ดูแลกำหนดสิทธิ์ตามหนังสือมอบหมาย',403);
  if(method==='GET')return {ok:true,rows:(await env.DB.prepare('SELECT u.username,u.role,COALESCE(p.can_verify,0) can_verify,COALESCE(p.can_release,0) can_release,p.authorization_ref,p.updated_by,p.updated_at FROM users u LEFT JOIN quality_permissions p ON p.username=u.username WHERE u.is_active=1 ORDER BY u.username').all()).results};
  if(method==='PUT'){
   const body=await readBody(request),username=qualityText(body.username,'ผู้ใช้',100,true),ref=qualityText(body.authorization_ref,'หลักฐานมอบหมายอำนาจทางเทคนิค',1000,true);
   if(typeof body.can_verify!=='boolean'||typeof body.can_release!=='boolean')throw fail('สิทธิ์ไม่ถูกต้อง');
   const before=await env.DB.prepare('SELECT * FROM quality_permissions WHERE username=?').bind(username).first();
   if(!await env.DB.prepare('SELECT 1 ok FROM users WHERE username=? AND is_active=1').bind(username).first())throw fail('ไม่พบผู้ใช้ที่เปิดใช้งาน');
   const id=crypto.randomUUID();await batch(env,[guard(env,id,"EXISTS(SELECT 1 FROM users WHERE username=? AND is_active=1 AND role='admin')",user.username),env.DB.prepare('INSERT INTO quality_permissions(username,can_verify,can_release,authorization_ref,updated_by,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(username) DO UPDATE SET can_verify=excluded.can_verify,can_release=excluded.can_release,authorization_ref=excluded.authorization_ref,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(username,+body.can_verify,+body.can_release,ref,user.username,now()),audit(env,user,'QUALITY_PERMISSION',username,{before,after:{can_verify:body.can_verify,can_release:body.can_release,authorization_ref:ref}}),env.DB.prepare('DELETE FROM workflow_guards WHERE operation_id=?').bind(id)]);
   return {ok:true};
  }
 }
 if(path==='/register'&&method==='POST'){
  if(!permissions.can_verify)throw fail('ต้องได้รับมอบหมายสิทธิ์ทวนสอบ',403);
  const body=await readBody(request),id=qualityText(body.shipment_id,'รหัสรับเข้าต้นฉบับ',150,true),reason=qualityText(body.reason,'เหตุผลลงทะเบียนการจัดส่งเดิม',1000,true);
  const operation=await env.DB.prepare("SELECT * FROM stock_operations WHERE operation_id=? AND kind='RECEIVE' AND reversed_by=''").bind(id).first();
  if(!operation)throw fail('ไม่พบการรับเข้าต้นฉบับที่ยังไม่กลับรายการ',404);
  if(await env.DB.prepare('SELECT 1 ok FROM quality_shipments WHERE shipment_id=?').bind(id).first())throw fail('การจัดส่งนี้ลงทะเบียนแล้ว',409);
  const original=JSON.parse(operation.response_json),lot=original.shipment?.lot||original.labels?.[0]?.lot,expiry=original.shipment?.expiry_date||original.labels?.[0]?.expiry;
  const units=(await env.DB.prepare('SELECT s.* FROM stock_operation_units u JOIN stock_units s ON s.barcode=u.barcode WHERE u.operation_id=?').bind(id).all()).results;
  if(!units.length||units.length!==Number(original.total_sub)||units.some(u=>u.item_id!==operation.item_id||u.lot!==lot||u.expiry_date!==expiry)||!units.some(u=>u.status==='IN_STOCK'))throw fail('หลักฐาน QR/Lot/วันหมดอายุต้นฉบับไม่ครบหรือตรงกับ Stock ปัจจุบัน ต้องตรวจสอบก่อน',409);
  const gid=crypto.randomUUID(),stamp=now();
  await batch(env,[permissionGuard(env,gid,user,'can_verify'),guard(env,gid,"EXISTS(SELECT 1 FROM stock_operations WHERE operation_id=? AND kind='RECEIVE' AND reversed_by='')",id),guard(env,gid,'NOT EXISTS(SELECT 1 FROM quality_shipments WHERE shipment_id=?)',id),guard(env,gid,"NOT EXISTS(SELECT 1 FROM stock_operation_units u JOIN stock_units s ON s.barcode=u.barcode WHERE u.operation_id=? AND (s.item_id<>? OR s.lot<>? OR s.expiry_date<>?))",id,operation.item_id,lot,expiry),env.DB.prepare("INSERT INTO quality_shipments(shipment_id,item_id,lot,expiry_date,state,created_at,updated_at) VALUES(?,?,?,?,'QUARANTINE',?,?)").bind(id,operation.item_id,lot,expiry,operation.created_at,stamp),...units.map(u=>env.DB.prepare('INSERT INTO quality_units(barcode,shipment_id) VALUES(?,?)').bind(u.barcode,id)),audit(env,user,'REGISTER_LEGACY_SHIPMENT',id,{reason,original_receipt_at:operation.created_at,registered_at:stamp,quantity:units.length,state:'QUARANTINE',no_retroactive_release:true}),env.DB.prepare('DELETE FROM workflow_guards WHERE operation_id=?').bind(gid)]);
  return {ok:true,shipment_id:id};
 }
 if(path==='/criteria'){
  if(method==='GET'){
   if(!technical)throw fail('ไม่มีสิทธิ์อ่านเกณฑ์ทางเทคนิค',403);
   return {ok:true,rows:(await env.DB.prepare('SELECT c.*,i.reagent_name FROM quality_criteria c JOIN items i ON i.item_id=c.item_id WHERE (?=\'\' OR c.item_id=?) ORDER BY c.approved_at DESC,c.version DESC LIMIT 500').bind(url.searchParams.get('item_id')||'',url.searchParams.get('item_id')||'').all()).results.map(({config_json,...row})=>({...row,config:JSON.parse(config_json)}))};
  }
  if(method==='POST'){
   if(!permissions.can_release)throw fail('ต้องได้รับมอบหมายอำนาจอนุมัติเกณฑ์ทางเทคนิค',403);
   const body=await readBody(request),config=cleanQualityCriteria(body),item=await env.DB.prepare('SELECT item_id FROM items WHERE item_id=? AND is_deleted=0 AND is_active=1').bind(String(body.item_id||'')).first();
   if(!item)throw fail('ไม่พบสินค้าที่เปิดใช้งาน');
   const version=Number((await env.DB.prepare('SELECT COALESCE(MAX(version),0)+1 version FROM quality_criteria WHERE item_id=?').bind(item.item_id).first()).version),id='QC-'+crypto.randomUUID(),guardId=crypto.randomUUID();
   await batch(env,[permissionGuard(env,guardId,user,'can_release'),env.DB.prepare('INSERT INTO quality_criteria(criteria_id,item_id,version,config_json,approved_by,approved_at) VALUES(?,?,?,?,?,?)').bind(id,item.item_id,version,JSON.stringify(config),user.username,now()),audit(env,user,'APPROVE_QUALITY_CRITERIA',id,{item_id:item.item_id,version,config}),env.DB.prepare('DELETE FROM workflow_guards WHERE operation_id=?').bind(guardId)]);
   return {ok:true,criteria_id:id,version};
  }
 }
 if(path==='/shipments'&&method==='GET'){
  const search=qualityText(url.searchParams.get('q')||'','ค้นหา',200),status=url.searchParams.get('state')||'';
  if(status&&!['QUARANTINE','PENDING_VERIFICATION','RELEASED','REJECTED','HOLD'].includes(status))throw fail('สถานะไม่ถูกต้อง');
  const rows=(await env.DB.prepare(`SELECT q.*,i.reagent_name,i.sub_unit,i.main_unit,o.username received_by,o.reversed_by,
    (SELECT COUNT(*) FROM quality_units u JOIN stock_units s ON s.barcode=u.barcode WHERE u.shipment_id=q.shipment_id AND s.status='IN_STOCK') on_hand,
    (SELECT COUNT(*) FROM quality_units u JOIN stock_units s ON s.barcode=u.barcode WHERE u.shipment_id=q.shipment_id AND s.status='IN_STOCK' AND ${usableUnitSql('s')}) usable,
    v.status verification_status,v.revision verification_revision
    FROM quality_shipments q JOIN items i ON i.item_id=q.item_id JOIN stock_operations o ON o.operation_id=q.shipment_id LEFT JOIN lot_verifications v ON v.shipment_id=q.shipment_id
    WHERE (?='' OR q.state=?) AND (?='' OR instr(lower(i.reagent_name||' '||q.lot||' '||q.shipment_id),lower(?))>0)
    ORDER BY q.created_at DESC,q.shipment_id DESC LIMIT 200`).bind(status,status,search,search).all()).results;
  const legacy=await env.DB.prepare("SELECT COUNT(*) n FROM stock_units s WHERE s.status='IN_STOCK' AND NOT EXISTS(SELECT 1 FROM quality_units u WHERE u.barcode=s.barcode)").first();
  return {ok:true,rows,permissions,technical,enforced:qualityEnforced(env),legacy_unverified:Number(legacy.n),limit:200};
 }
 const match=path.match(/^\/shipments\/([^/]+)$/);
 if(match){
  const id=decodeURIComponent(match[1]),raw=await env.DB.prepare("SELECT q.*,o.reversed_by,json_extract(o.response_json,'$.shipment') receipt_json FROM quality_shipments q JOIN stock_operations o ON o.operation_id=q.shipment_id WHERE q.shipment_id=?").bind(id).first();
  if(!raw)throw fail('ไม่พบการจัดส่ง',404);
  const {receipt_json,...shipment}=raw;
  const receipt=publicShipment(receipt_json?JSON.parse(receipt_json):null,technical);
  const record=await env.DB.prepare('SELECT * FROM lot_verifications WHERE shipment_id=?').bind(id).first();
  const files=technical?(await env.DB.prepare('SELECT file_id,file_name,file_type,byte_size,uploaded_revision,uploaded_by,uploaded_at,removed_revision,removed_by,removed_at FROM lot_verification_files WHERE shipment_id=? ORDER BY uploaded_at,file_id').bind(id).all()).results:[];
  if(method==='GET')return {ok:true,shipment,receipt,record:publicRecord(record,technical),permissions,technical,enforced:qualityEnforced(env),...(technical?{attachments:files.filter(f=>!f.removed_at),attachment_history:files.filter(f=>f.removed_at)}:{})};
  if(method==='PUT'){
   const body=await readBody(request),action=body.action;
   if(!['save','submit','return','release','reject','hold'].includes(action))throw fail('คำสั่งไม่ถูกต้อง');
   const decision=['return','release','reject','hold'].includes(action);
   if(decision?!permissions.can_release:!permissions.can_verify)throw fail('ไม่ได้รับมอบหมายสิทธิ์ทางเทคนิคสำหรับขั้นตอนนี้',403);
   if(body.shipment_revision!==shipment.revision||body.revision!==(record?.revision||0))throw fail('ข้อมูลเปลี่ยนแล้ว กรุณาโหลดใหม่',409);
   if(shipment.reversed_by)throw fail('การรับเข้านี้ถูกกลับรายการแล้ว',409);
   const guardId=crypto.randomUUID(),stamp=now(),statements=[permissionGuard(env,guardId,user,decision?'can_release':'can_verify'),guard(env,guardId,"EXISTS(SELECT 1 FROM quality_shipments q JOIN stock_operations o ON o.operation_id=q.shipment_id WHERE q.shipment_id=? AND q.revision=? AND q.state=? AND o.reversed_by='')",id,shipment.revision,shipment.state),guard(env,guardId,'COALESCE((SELECT revision FROM lot_verifications WHERE shipment_id=?),0)=?',id,record?.revision||0)];
   let details;
   if(!['save','submit'].includes(action)&&body.attachment_changes!==undefined)throw fail('แก้ไขไฟล์ได้เฉพาะแบบร่าง');
   if(action==='save'||action==='submit'){
    if(shipment.state!=='QUARANTINE'||record&&record.status!=='DRAFT')throw fail('แก้ไขได้เฉพาะแบบร่างที่ยังไม่ตัดสิน',409);
    if(record&&record.updated_by!==user.username)throw fail('แก้ไขได้เฉพาะแบบร่างที่ตนเองรับผิดชอบ',403);
    const criteria=await env.DB.prepare('SELECT * FROM quality_criteria WHERE criteria_id=? AND item_id=?').bind(String(body.criteria_id||''),shipment.item_id).first();
    if(!criteria)throw fail('ต้องเลือกเกณฑ์ที่อนุมัติและตรงกับสินค้า');
    const config=JSON.parse(criteria.config_json),status=action==='submit'?'SUBMITTED':'DRAFT';
    const changes=cleanQualityFileChanges(body.attachment_changes),active=files.filter(f=>!f.removed_at);
    if(changes.remove.some(fileId=>!active.some(f=>f.file_id===fileId)))throw fail('ไฟล์ที่ขอนำออกไม่อยู่ในใบทวนสอบนี้หรือถูกนำออกแล้ว',409);
    const retained=active.filter(f=>!changes.remove.includes(f.file_id)),revision=(record?.revision||0)+1;
    if(retained.length+changes.add.length>QUALITY_FILE_COUNT)throw fail('แนบไฟล์ได้ไม่เกิน 5 ไฟล์ต่อใบทวนสอบ');
    const {form,evaluation}=cleanQualityForm(body.form||{},config,{complete:action==='submit',hasEvidenceFiles:retained.length+changes.add.length>0});
    const added=changes.add.map(f=>({...f,shipment_id:id,uploaded_revision:revision,uploaded_by:user.username,uploaded_at:stamp}));
    form.evidence_files=[...retained,...added].map(f=>f.file_id);
    if(form.kind==='SAME_LOT_SHIPMENT'&&!await env.DB.prepare("SELECT 1 ok FROM quality_shipments WHERE item_id=? AND lot=? AND shipment_id<>? AND state='RELEASED' LIMIT 1").bind(shipment.item_id,shipment.lot,id).first())throw fail('ยังไม่มีการจัดส่ง Lot นี้ที่ปล่อยใช้แล้ว ต้องทวนสอบเป็นล็อตใหม่');
    if(action==='submit'&&shipment.expiry_date<qualityToday())throw fail('ไม่สามารถส่งอนุมัติสินค้าหมดอายุ');
    statements.push(env.DB.prepare(`INSERT INTO lot_verifications(shipment_id,criteria_id,criteria_json,form_json,evaluation_json,status,revision,updated_by,updated_at,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,1,?,?,?,?) ON CONFLICT(shipment_id) DO UPDATE SET criteria_id=excluded.criteria_id,criteria_json=excluded.criteria_json,form_json=excluded.form_json,evaluation_json=excluded.evaluation_json,status=excluded.status,revision=lot_verifications.revision+1,updated_by=excluded.updated_by,updated_at=excluded.updated_at,submitted_by=excluded.submitted_by,submitted_at=excluded.submitted_at,review_reason=''`).bind(id,criteria.criteria_id,criteria.config_json,JSON.stringify(form),JSON.stringify(evaluation),status,user.username,stamp,action==='submit'?user.username:'',action==='submit'?stamp:null));
    statements.push(env.DB.prepare('UPDATE quality_shipments SET state=?,revision=revision+1,updated_at=? WHERE shipment_id=?').bind(action==='submit'?'PENDING_VERIFICATION':'QUARANTINE',stamp,id));
    for(const fileId of changes.remove)statements.push(env.DB.prepare('UPDATE lot_verification_files SET removed_revision=?,removed_by=?,removed_at=? WHERE file_id=? AND shipment_id=? AND removed_at IS NULL').bind(revision,user.username,stamp,fileId,id));
    for(const file of added)statements.push(env.DB.prepare('INSERT INTO lot_verification_files(file_id,shipment_id,file_name,file_type,file_base64,byte_size,uploaded_revision,uploaded_by,uploaded_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(file.file_id,id,file.file_name,file.file_type,file.file_base64,file.byte_size,revision,user.username,stamp));
    details={before:publicRecord(record,true),after:{status,criteria_id:criteria.criteria_id,criteria:config,form,evaluation},files:{before:active.map(qualityFileMetadata),after:[...retained,...added].map(qualityFileMetadata),removed:changes.remove}};
   }else{
    const reason=qualityText(body.reason,'เหตุผลการทบทวน/ตัดสิน',2000,true);if(reason.length<3)throw fail('เหตุผลต้องไม่น้อยกว่า 3 ตัวอักษร');
    if(action==='hold'){
     if(shipment.state!=='RELEASED')throw fail('ระงับได้เฉพาะการจัดส่งที่ปล่อยใช้แล้ว',409);
     statements.push(env.DB.prepare("UPDATE quality_shipments SET state='HOLD',revision=revision+1,updated_at=? WHERE shipment_id=?").bind(stamp,id));
     details={before:{state:shipment.state},after:{state:'HOLD'},reason};
    }else{
     if(!record||record.status!=='SUBMITTED'||shipment.state!=='PENDING_VERIFICATION')throw fail('ต้องส่งทวนสอบก่อนให้ผู้อนุมัติพิจารณา',409);
     if(record.submitted_by===user.username)throw fail('ผู้ส่งทวนสอบและผู้อนุมัติต้องเป็นคนละบัญชี',403);
     const config=JSON.parse(record.criteria_json),{evaluation}=cleanQualityForm(JSON.parse(record.form_json),config,{complete:true,hasEvidenceFiles:files.some(file=>!file.removed_at)});
     if(action==='release'){
      if(body.acceptance_confirmed!==true)throw fail('กรุณายืนยันการทบทวนสภาพรับเข้า IFU เกณฑ์และหลักฐานครบก่อนปล่อยใช้');
      if(!evaluation.passed)throw fail('ผลทวนสอบไม่ผ่านเกณฑ์ ไม่สามารถอนุมัติปล่อยใช้',409);
      if(shipment.expiry_date<qualityToday())throw fail('ไม่อนุมัติปล่อยใช้สินค้าหมดอายุ',409);
      statements.push(guard(env,guardId,"EXISTS(SELECT 1 FROM quality_shipments WHERE shipment_id=? AND expiry_date>=date('now','+7 hours'))",id));
      statements.push(guard(env,guardId,"NOT EXISTS(SELECT 1 FROM quality_units u JOIN stock_units s ON s.barcode=u.barcode WHERE u.shipment_id=? AND (s.lot<>? OR s.expiry_date<>?))",id,shipment.lot,shipment.expiry_date));
      if(JSON.parse(record.form_json).kind==='SAME_LOT_SHIPMENT')statements.push(guard(env,guardId,"EXISTS(SELECT 1 FROM quality_shipments WHERE item_id=? AND lot=? AND shipment_id<>? AND state='RELEASED')",shipment.item_id,shipment.lot,id));
     }
     const incident=action==='reject'?qualityText(body.incident_ref,'เลข NC / หลักฐานแจ้งปัญหาคุณภาพ',200,true):'';
     const status={release:'RELEASED',reject:'REJECTED',return:'DRAFT'}[action],state=action==='return'?'QUARANTINE':status;
     statements.push(env.DB.prepare('UPDATE lot_verifications SET status=?,revision=revision+1,reviewed_by=?,reviewed_at=?,review_reason=?,incident_ref=?,acceptance_confirmed=?,updated_at=? WHERE shipment_id=?').bind(status,user.username,stamp,reason,incident,action==='release'?1:0,stamp,id),env.DB.prepare('UPDATE quality_shipments SET state=?,revision=revision+1,updated_at=? WHERE shipment_id=?').bind(state,stamp,id));
     details={before:{status:record.status,state:shipment.state},after:{status,state},reason,incident_ref:incident,acceptance_confirmed:action==='release'};
    }
   }
   statements.push(audit(env,user,'QUALITY_'+action.toUpperCase(),id,details),env.DB.prepare('DELETE FROM workflow_guards WHERE operation_id=?').bind(guardId));
   await batch(env,statements);return {ok:true};
  }
 }
 throw fail('ไม่พบคำสั่งคุณภาพ',404);
}
