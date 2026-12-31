import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {cleanQualityCriteria,cleanQualityForm} from '../src/quality-rules.js';
const require=createRequire(import.meta.resolve('wrangler'));
const {Miniflare,convertV4MiniflareOptions}=require('miniflare'),esbuild=require('esbuild');
let mf,db,item,criteria,receipt;
async function call(actor,path,{method='GET',body}={}){
 const worker=await mf.getWorker(actor),response=await worker.fetch('http://localhost/api'+path,{method,headers:{origin:'http://localhost','content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const data=response.headers.get('content-type')?.includes('application/json')?await response.json():new Uint8Array(await response.arrayBuffer());return {status:response.status,data,headers:response.headers};
}
const write=(actor,path,body)=>call(actor,path,{method:'POST',body:{request_id:randomUUID(),...body}});
const put=(actor,path,body)=>call(actor,path,{method:'PUT',body});
async function grant(actor,verify,release){const r=await put('admin','/quality/permissions',{username:actor,can_verify:verify,can_release:release,authorization_ref:'SYNTHETIC lab delegation for integration tests'});assert.equal(r.status,200,JSON.stringify(r.data));}
async function receive(lot='SYNTHETIC-Q',expiry='2030-12-31'){
 const r=await write('verifier','/receive',{item_id:item,quantity:1,unit_mode:'main',sticker_mode:'main',lot,expiry_date:expiry});assert.equal(r.status,200,JSON.stringify(r.data));return r.data;
}
const validForm=()=>({kind:'NEW_LOT',reference_lot:'SYNTHETIC-OLD',reference_expiry:'2030-01-01',conditions:'Synthetic controlled conditions',coverage:'Synthetic samples across low, normal and high values',summary:'Synthetic passing result',evidence:'Synthetic QC worksheet, no patient data',qc1:'PASS',qc1_value:'QC1 within approved range',qc2:'PASS',qc2_value:'QC2 within approved range',samples:[10,50,100,200,400].map((n,i)=>({code:'SYN-'+i,old:n,current:n*1.01}))});
async function edit(id,action,form=validForm(),extra={}){
 const current=await call('verifier','/quality/shipments/'+id);assert.equal(current.status,200);
 return put(action==='save'||action==='submit'?'verifier':'reviewer','/quality/shipments/'+id,{action,revision:current.data.record?.revision||0,shipment_revision:current.data.shipment.revision,criteria_id:criteria,form,reason:'Synthetic technical review decision',acceptance_confirmed:true,...extra});
}
before(async()=>{
 const bundle=(await esbuild.build({entryPoints:['src/index.js'],bundle:true,write:false,format:'esm',platform:'browser',mainFields:['browser','module','main'],conditions:['workerd','browser'],logLevel:'silent'})).outputFiles[0].text;
 const workers=['admin','verifier','reviewer','staff','disabled','preparation','preparation-admin'].map(name=>({name,modules:[{type:'ESModule',path:'worker.js',contents:bundle}],compatibilityDate:'2026-08-31',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'quality-test-db'},bindings:{DEV_ACCESS_EMAIL:(name==='preparation-admin'?'admin':['disabled','preparation'].includes(name)?'staff':name)+'@synthetic.example',ISO_RECEIPT_CAPTURE:'1',ISO_QUALITY_WORKFLOW:name==='disabled'?'0':'1',ISO_QUALITY_ENFORCE:['disabled','preparation','preparation-admin'].includes(name)?'0':'1'},serviceBindings:{ASSETS:()=>new Response('synthetic')}}));
 mf=new Miniflare(convertV4MiniflareOptions({defaultPersistRoot:resolve('work/test-quality-'+randomUUID()),workers}));db=await mf.getD1Database('DB','admin');
 for(const file of (await readdir('migrations')).sort())for(const statement of (await readFile('migrations/'+file,'utf8')).split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(statement).run();
 const stamp=new Date().toISOString();for(const actor of ['admin','verifier','reviewer','staff'])await db.prepare('INSERT INTO users(user_id,username,email,password_hash,salt,role,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)').bind(actor,actor,actor+'@synthetic.example','unused','unused',actor==='admin'?'admin':'staff',stamp,stamp).run();
 await db.prepare("INSERT INTO suppliers(supplier_id,name,created_at,updated_at) VALUES('SYN-SUP','Synthetic vendor',?,?)").bind(stamp,stamp).run();
 const created=await write('admin','/items',{reagent_name:'Synthetic quantitative item',machine:'Manual',supplier_id:'SYN-SUP',main_unit:'BOX',sub_unit:'TEST',has_sub_unit:1,sub_per_main:10,main_unit_price:100});assert.equal(created.status,200,JSON.stringify(created.data));item=created.data.item_id;
});
after(async()=>{await mf?.dispose();});
test('preparation mode exposes quality records without enabling new ordinary issue restrictions or fabricating release',async()=>{
 const received=await write('preparation','/receive',{item_id:item,quantity:1,unit_mode:'main',sticker_mode:'main',lot:'SYN-PREPARATION',expiry_date:'2030-12-31'});assert.equal(received.status,200);
 const detail=await call('preparation','/quality/shipments/'+received.data.operation_id);assert.equal(detail.data.enforced,false);assert.equal(detail.data.shipment.state,'QUARANTINE');assert.equal(detail.data.record,null);
 assert.equal((await write('staff','/consume',{barcode:received.data.labels[0].code,package_quantity:1})).status,409);
 assert.equal((await write('preparation','/consume',{barcode:received.data.labels[0].code,package_quantity:1})).status,200);
 assert.equal((await call('preparation','/me')).data.features.iso_quality_enforced,false);
});
test('preparation restore preserves the approved rollout mode instead of importing strict activation from a backup',async()=>{
 const backup=await call('preparation-admin','/backup');assert.equal(backup.status,200);backup.data.tables.settings=backup.data.tables.settings.filter(row=>row.key!=='iso_quality_enforced');backup.data.tables.settings.push({key:'iso_quality_enforced',value:'1',updated_at:new Date().toISOString()});backup.data.counts.settings=backup.data.tables.settings.length;
 assert.equal((await write('preparation-admin','/restore',backup.data)).status,200);
 assert.equal((await call('preparation','/me')).data.features.iso_quality_enforced,false);
 assert.equal((await db.prepare("SELECT value FROM settings WHERE key='iso_quality_enforced'").first()).value,'0');
});
test('quality authority is separate from admin and criteria are immutable per-item versions',async()=>{
 assert.equal((await call('admin','/me')).data.quality_permissions.can_release,false);
 const config={item_id:item,type:'QUANTITATIVE',method:'Synthetic analyte',source_ref:'Synthetic approved FM-LAB-14-01, test only',acceptance:'QC two levels and five coded samples within synthetic limit',metric:'PERCENT',tea:20,limit:10,unit:'synthetic unit',qc1_rule:'Synthetic QC1 limits',qc2_rule:'Synthetic QC2 limits'};
 assert.equal((await write('admin','/quality/criteria',config)).status,403);
 assert.equal((await put('staff','/quality/permissions',{username:'staff',can_release:true,can_verify:true,authorization_ref:'fake'})).status,403);
 await grant('verifier',true,true);await grant('reviewer',false,true);
 const approved=await write('reviewer','/quality/criteria',config);assert.equal(approved.status,200,JSON.stringify(approved.data));criteria=approved.data.criteria_id;assert.equal(approved.data.version,1);
 assert.equal((await write('reviewer','/quality/criteria',{...config,limit:11})).status,400);
 assert.equal((await call('staff','/quality/criteria')).status,403);
 const version=await write('reviewer','/quality/criteria',{...config,acceptance:'Synthetic next immutable version'});assert.equal(version.data.version,2);
 assert.equal((await call('verifier','/quality/criteria?item_id='+item)).data.rows.find(r=>r.criteria_id===criteria).config.acceptance,config.acceptance);
});
test('quarantine blocks single/package issue; authorized sampling is distinct and same-lot deliveries are isolated',async()=>{
 receipt=await receive();const barcode=receipt.labels[0].code;
 assert.equal((await write('admin','/consume',{barcode,confirm_fefo:true})).status,409);
 assert.equal((await write('staff','/consume/preview',{barcode})).status,409);
 assert.equal((await write('staff','/quality/sample',{barcode,package_quantity:1,reason:'Synthetic QC sampling'})).status,403);
 const sample=await write('verifier','/quality/sample',{barcode,package_quantity:2,reason:'Synthetic QC sampling'});assert.equal(sample.status,200,JSON.stringify(sample.data));assert.equal(sample.data.kind,'VERIFY_SAMPLE');assert.equal(sample.data.remaining_sub,8);
 const unit=await db.prepare("SELECT barcode FROM stock_units WHERE parent_barcode=? AND status='IN_STOCK' LIMIT 1").bind(barcode).first();assert.equal((await write('verifier','/consume',{barcode:unit.barcode,confirm_fefo:true})).status,409);
 const available=await call('staff','/stock/available');assert.equal(available.data.rows.find(r=>r.barcode===barcode).quantity_sub,8);assert.equal(available.data.rows.find(r=>r.barcode===barcode).usable_quantity,0);
 const premature=await edit(receipt.operation_id,'submit',{...validForm(),kind:'SAME_LOT_SHIPMENT',samples:[]});assert.equal(premature.status,400);
});
test('failed verification cannot release; return, correction, separate approval and frozen evidence work',async()=>{
 const bad=validForm();bad.samples[0].current=20;
 assert.equal((await edit(receipt.operation_id,'submit',bad)).status,200);
 assert.equal((await edit(receipt.operation_id,'release')).status,409);
 const current=await call('verifier','/quality/shipments/'+receipt.operation_id);
 assert.equal((await put('verifier','/quality/shipments/'+receipt.operation_id,{action:'release',shipment_revision:current.data.shipment.revision,revision:current.data.record.revision,reason:'Synthetic self approval'})).status,403);
 assert.equal((await edit(receipt.operation_id,'return')).status,200);
 assert.equal((await edit(receipt.operation_id,'save')).status,200);
 assert.equal((await edit(receipt.operation_id,'submit')).status,200);
 const pending=await call('reviewer','/quality/shipments/'+receipt.operation_id),command={action:'release',shipment_revision:pending.data.shipment.revision,revision:pending.data.record.revision,reason:'Synthetic QC and comparison reviewed',acceptance_confirmed:true};
 const outcomes=await Promise.all([put('reviewer','/quality/shipments/'+receipt.operation_id,command),put('reviewer','/quality/shipments/'+receipt.operation_id,command)]);assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
 assert.equal((await edit(receipt.operation_id,'save')).status,409);
 assert.equal((await write('admin','/operations/'+receipt.operation_id+'/reverse',{reason:'Synthetic reversal attempt'})).status,409);
 const stock=await call('staff','/stock/available');assert.equal(stock.data.rows.find(r=>r.barcode===receipt.labels[0].code).usable_quantity,8);
 assert.equal((await write('staff','/consume',{barcode:receipt.labels[0].code,package_quantity:1})).status,200);
 const details=await call('staff','/quality/shipments/'+receipt.operation_id);assert.equal(details.data.record.status,'RELEASED');assert.equal(details.data.record.form,undefined);
});
test('new shipment of approved Lot starts quarantined, validates same-lot QC and revoked authority',async()=>{
 const next=await receive();assert.equal((await write('staff','/consume',{barcode:next.labels[0].code,confirm_fefo:true})).status,409);
 assert.equal((await edit(next.operation_id,'submit',{...validForm(),kind:'SAME_LOT_SHIPMENT',samples:[]})).status,200);
 await grant('reviewer',false,false);assert.equal((await edit(next.operation_id,'release')).status,403);await grant('reviewer',false,true);
 assert.equal((await edit(next.operation_id,'release')).status,200);
 assert.equal((await edit(next.operation_id,'hold')).status,200);
 assert.equal((await write('admin','/consume',{barcode:next.labels[0].code,confirm_fefo:true,note:'Synthetic override'})).status,409);
 assert.equal((await write('staff','/consume',{barcode:next.labels[0].code,kind:'DISPOSE',package_quantity:1,reason:'Synthetic disposal of held stock'})).status,200);
 const expired=await receive('SYN-EXPIRED','2020-01-01');assert.equal((await edit(expired.operation_id,'submit')).status,400);
 assert.equal((await write('verifier','/quality/sample',{barcode:expired.labels[0].code,package_quantity:1,reason:'Expired cannot sample'})).status,409);
});
test('legacy and positive count adjustment cannot gain release; backup restores quality without changing quantities',async()=>{
 const unit=await db.prepare("SELECT * FROM stock_units WHERE item_id=? AND status='IN_STOCK' LIMIT 1").bind(item).first();
 await db.prepare("INSERT INTO stock_units(barcode,item_id,reagent_name,lot,expiry_date,machine,sub_unit,status,received_at) VALUES('SYN-LEGACY',?,?,?,'2030-12-31','Manual','TEST','IN_STOCK',?)").bind(item,'Synthetic legacy','LEGACY',new Date().toISOString()).run();
 assert.equal((await write('staff','/consume',{barcode:'SYN-LEGACY',confirm_fefo:true,note:'Synthetic override'})).status,409);
 const count=await write('staff','/stock-counts',{item_id:item,lot:'COUNT-NEW',expiry_date:'2030-12-31',counted_qty:1,reason:'Synthetic count adjustment'});assert.equal(count.status,200,JSON.stringify(count.data));
 const adjusted=await write('admin','/stock-counts/'+count.data.count_id+'/approve',{});assert.equal(adjusted.status,200,JSON.stringify(adjusted.data));assert.equal((await write('staff','/consume',{barcode:adjusted.data.labels[0].code,confirm_fefo:true,note:'Synthetic override'})).status,409);
 const backup=await call('admin','/backup');assert.equal(backup.data.version,7);assert.ok(backup.data.tables.quality_shipments.length>=3);assert.equal(backup.data.tables.lot_verifications.find(r=>r.shipment_id===receipt.operation_id).status,'RELEASED');
 const old={...backup.data,version:5,tables:{...backup.data.tables}};for(const key of ['quality_permissions','quality_criteria','quality_shipments','quality_units','lot_verifications'])delete old.tables[key];assert.equal((await write('admin','/restore',old)).status,400);
 const restored=await write('admin','/restore',backup.data);assert.equal(restored.status,200,JSON.stringify(restored.data));
 const after=await call('admin','/backup');for(const table of ['stock_units','quality_shipments','quality_units','lot_verifications'])assert.equal(after.data.counts[table],backup.data.counts[table]);
 assert.equal((await call('reviewer','/quality/shipments/'+receipt.operation_id)).data.record.status,'RELEASED');
 assert.equal((await call('staff','/quality/shipments')).data.legacy_unverified,2);
});
test('quantitative boundary, coded samples and qualitative controls follow explicit configured rules',()=>{
 const config=cleanQualityCriteria({type:'QUANTITATIVE',method:'Synthetic',source_ref:'Synthetic worksheet',acceptance:'Synthetic criteria',metric:'PERCENT',tea:20,limit:10,unit:'unit',qc1_rule:'range',qc2_rule:'range'});
 const form=validForm();form.samples[0]={code:'SYN-0',old:100,current:110};assert.equal(cleanQualityForm(form,config,{complete:true}).evaluation.passed,true);
 form.samples[0].old=0;assert.equal(cleanQualityForm(form,config,{complete:true}).evaluation.passed,false);
 assert.throws(()=>cleanQualityForm({...validForm(),samples:[]},config,{complete:true}));
 const qualitative=cleanQualityCriteria({type:'QUALITATIVE',method:'Synthetic test',source_ref:'Synthetic IFU',acceptance:'Correct positive and negative controls'});
 assert.throws(()=>cleanQualityForm({kind:'NEW_LOT',conditions:'Synthetic',summary:'Synthetic',evidence:'Worksheet',positive:'PASS',negative:'PASS',weak_positive:'UNAVAILABLE'},qualitative,{complete:true}));
 assert.equal(cleanQualityForm({kind:'NEW_LOT',conditions:'Synthetic',summary:'Synthetic',evidence:'Worksheet',positive:'PASS',negative:'FAIL',weak_positive:'UNAVAILABLE',weak_positive_reason:'Synthetic no specimen'},qualitative,{complete:true}).evaluation.passed,false);
});

test('rejection requires NC evidence; expired, rejected and approved sampling reversals stay blocked',async()=>{
 const next=await receive('SYN-REJECT');assert.equal((await edit(next.operation_id,'submit')).status,200);
 assert.equal((await edit(next.operation_id,'release',validForm(),{acceptance_confirmed:false})).status,400);
 assert.equal((await edit(next.operation_id,'reject')).status,400);
 assert.equal((await edit(next.operation_id,'reject',validForm(),{incident_ref:'SYN-NC-001'})).status,200);
 const record=await call('reviewer','/quality/shipments/'+next.operation_id);assert.equal(record.data.record.incident_ref,'SYN-NC-001');assert.equal(record.data.record.status,'REJECTED');
 assert.equal((await write('staff','/consume',{barcode:next.labels[0].code,confirm_fefo:true,note:'Synthetic override cannot bypass rejection'})).status,409);
 assert.equal((await edit(next.operation_id,'save')).status,409);
 const sample=await db.prepare("SELECT operation_id FROM stock_operations WHERE kind='VERIFY_SAMPLE' LIMIT 1").first();assert.equal((await write('admin','/operations/'+sample.operation_id+'/reverse',{reason:'Synthetic reverse after approval'})).status,409);
 const expired=await receive('SYN-DATE-CHANGE');assert.equal((await edit(expired.operation_id,'submit')).status,200);
 await db.prepare("UPDATE quality_shipments SET expiry_date='2020-01-01' WHERE shipment_id=?").bind(expired.operation_id).run();
 assert.equal((await edit(expired.operation_id,'release')).status,409);
});
test('verified legacy receipt registration preserves QR and quantity without retrospective release',async()=>{
 const legacy=await receive('SYN-REGISTER');await db.prepare('DELETE FROM quality_units WHERE shipment_id=?').bind(legacy.operation_id).run();await db.prepare('DELETE FROM quality_shipments WHERE shipment_id=?').bind(legacy.operation_id).run();
 const before=Number((await db.prepare('SELECT COUNT(*) n FROM stock_units').first()).n);
 const command={shipment_id:legacy.operation_id,reason:'Synthetic legacy evidence reconciled against original receipt'};
 assert.equal((await write('staff','/quality/register',command)).status,403);
 assert.equal((await write('verifier','/quality/register',command)).status,200);
 assert.equal((await write('verifier','/quality/register',command)).status,409);
 assert.equal(Number((await db.prepare('SELECT COUNT(*) n FROM stock_units').first()).n),before);
 assert.equal((await call('verifier','/quality/shipments/'+legacy.operation_id)).data.shipment.state,'QUARANTINE');
 assert.equal((await write('staff','/consume',{barcode:legacy.labels[0].code,confirm_fefo:true,note:'Still no release'})).status,409);
 const mismatch=await receive('SYN-CHANGED');await db.prepare('DELETE FROM quality_units WHERE shipment_id=?').bind(mismatch.operation_id).run();await db.prepare('DELETE FROM quality_shipments WHERE shipment_id=?').bind(mismatch.operation_id).run();await db.prepare("UPDATE stock_units SET lot='CHANGED' WHERE parent_barcode=?").bind(mismatch.labels[0].code).run();
 assert.equal((await write('verifier','/quality/register',{...command,shipment_id:mismatch.operation_id})).status,409);
});
test('sticky enforcement survives disabled config, FEFO ignores quarantined lots and hold/issue races remain safe',async()=>{
 assert.equal((await call('disabled','/me')).data.features.iso_quality,true);
 assert.equal((await write('disabled','/consume',{barcode:'SYN-LEGACY',confirm_fefo:true,note:'Config flag cannot bypass hold'})).status,409);
 const earlier=await receive('SYN-EARLY','2029-01-01');
 const preview=await write('staff','/consume/preview',{barcode:receipt.labels[0].code});assert.equal(preview.status,200,JSON.stringify(preview.data));assert.ok(!preview.data.warnings.some(w=>w.includes('SYN-EARLY')));
 const next=await receive('SYN-RACE');assert.equal((await edit(next.operation_id,'submit')).status,200);assert.equal((await edit(next.operation_id,'release')).status,200);
 const current=await call('reviewer','/quality/shipments/'+next.operation_id);
 const [held,issued]=await Promise.all([put('reviewer','/quality/shipments/'+next.operation_id,{action:'hold',shipment_revision:current.data.shipment.revision,revision:current.data.record.revision,reason:'Synthetic urgent quality hold'}),write('staff','/consume',{barcode:next.labels[0].code,package_quantity:1,confirm_fefo:true,note:'Synthetic concurrent issue'})]);assert.equal(held.status,200);assert.ok([200,409].includes(issued.status));
 assert.equal((await write('staff','/consume',{barcode:next.labels[0].code,package_quantity:1,confirm_fefo:true,note:'Issue after hold must fail'})).status,409);
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM stock_units WHERE parent_barcode=? AND status='USED'").bind(next.labels[0].code).first()).n,issued.status===200?1:0);
});
test('qualitative and consumable forms enforce their own evidence rather than quantitative sample thresholds',async()=>{
 for(const type of ['QUALITATIVE','CONSUMABLE']){
  const rule=await write('reviewer','/quality/criteria',{item_id:item,type,method:'Synthetic '+type,source_ref:'Synthetic IFU criteria',acceptance:'Synthetic correct controls or no clinically significant difference'});assert.equal(rule.status,200);
  const next=await receive('SYN-'+type),form=type==='QUALITATIVE'?{kind:'NEW_LOT',conditions:'Synthetic conditions',summary:'Correct controls',evidence:'Synthetic control worksheet',positive:'PASS',negative:'PASS',weak_positive:'UNAVAILABLE',weak_positive_reason:'No coded weak positive available'}:{kind:'NEW_BRAND',reference_lot:'SYN-OLD-MATERIAL',conditions:'Synthetic conditions',summary:'No clinical difference',evidence:'Synthetic comparison worksheet',comparison:'Synthetic paired material trial result',consumable:'PASS'};
  assert.equal((await edit(next.operation_id,'submit',form,{criteria_id:rule.data.criteria_id})).status,200);assert.equal((await edit(next.operation_id,'release')).status,200);
 }
});
test('a package containing one unreleased member cannot partially commit an ordinary full-package issue',async()=>{
 const ready=await receive('SYN-MIXED');assert.equal((await edit(ready.operation_id,'submit')).status,200);assert.equal((await edit(ready.operation_id,'release')).status,200);
 const pending=await receive('SYN-MIXED');const member=await db.prepare('SELECT barcode FROM stock_units WHERE parent_barcode=? ORDER BY expiry_date DESC,received_at DESC,barcode DESC LIMIT 1').bind(ready.labels[0].code).first();
 // Synthetic mixed-membership fixture exercises per-unit checking, regardless of parent metadata.
 await db.prepare('UPDATE quality_units SET shipment_id=? WHERE barcode=?').bind(pending.operation_id,member.barcode).run();
 const before=await db.prepare("SELECT COUNT(*) n FROM stock_units WHERE parent_barcode=? AND status='IN_STOCK'").bind(ready.labels[0].code).first();
 assert.equal((await write('staff','/consume',{barcode:ready.labels[0].code,package_quantity:10,confirm_fefo:true,note:'Synthetic mixed-package issue'})).status,409);
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM stock_units WHERE parent_barcode=? AND status='IN_STOCK'").bind(ready.labels[0].code).first()).n,before.n);
});

test('PDF/image evidence is private, retained across draft changes, frozen on submission and recoverable from backup',async()=>{
 const next=await receive('SYN-FILES'),pdf={name:'synthetic-proof.pdf',type:'application/pdf',base64:btoa('%PDF-1.7\nSYNTHETIC EVIDENCE\n%%EOF')},png={name:'synthetic-control.png',type:'image/png',base64:btoa('\x89PNG\r\n\x1a\nSYNTHETIC')};
 const uploaded=await edit(next.operation_id,'save',validForm(),{attachment_changes:{add:[pdf,png]}});assert.equal(uploaded.status,200,JSON.stringify(uploaded.data));
 let detail=await call('verifier','/quality/shipments/'+next.operation_id);assert.equal(detail.data.attachments.length,2);const file=detail.data.attachments.find(file=>file.file_type==='application/pdf');assert.equal(file.file_base64,undefined);assert.deepEqual(new Set(detail.data.record.form.evidence_files),new Set(detail.data.attachments.map(file=>file.file_id)));
 for(const actor of ['admin','verifier','reviewer']){const downloaded=await call(actor,'/quality/files/'+file.file_id);assert.equal(downloaded.status,200);assert.equal(new TextDecoder().decode(downloaded.data),atob(pdf.base64));assert.ok(downloaded.headers.get('content-disposition').startsWith('attachment;'));}
 assert.equal((await call('staff','/quality/files/'+file.file_id)).status,403);const staff=await call('staff','/quality/shipments/'+next.operation_id);assert.equal(staff.data.attachments,undefined);assert.ok(!JSON.stringify(staff.data).includes(pdf.name));
 const before=detail.data.record.revision;assert.equal((await edit(next.operation_id,'save',validForm(),{attachment_changes:{add:[{...pdf,base64:btoa('invalid')}]}})).status,400);assert.equal((await call('verifier','/quality/shipments/'+next.operation_id)).data.record.revision,before);
 const other=await receive('SYN-OTHER-FILES');assert.equal((await edit(other.operation_id,'save',validForm(),{attachment_changes:{remove:[file.file_id]}})).status,409);
 assert.equal((await edit(next.operation_id,'save',validForm(),{attachment_changes:{add:[pdf,pdf,pdf,pdf]}})).status,400);
 assert.equal((await edit(next.operation_id,'save',validForm(),{attachment_changes:{remove:[file.file_id]}})).status,200);
 detail=await call('verifier','/quality/shipments/'+next.operation_id);assert.equal(detail.data.attachments.length,1);assert.equal(detail.data.attachment_history.length,1);assert.equal(detail.data.attachment_history[0].file_id,file.file_id);assert.equal((await call('reviewer','/quality/files/'+file.file_id)).status,200);
 assert.equal((await edit(next.operation_id,'submit',{...validForm(),evidence:''})).status,200);
 assert.equal((await edit(next.operation_id,'save',validForm(),{attachment_changes:{add:[pdf]}})).status,409);
 assert.equal((await edit(next.operation_id,'release')).status,200);
 assert.equal((await edit(next.operation_id,'save',validForm(),{attachment_changes:{remove:[detail.data.attachments[0].file_id]}})).status,409);
 const audit=await db.prepare("SELECT details FROM audit_logs WHERE target_id=? AND action='QUALITY_SAVE' ORDER BY timestamp DESC LIMIT 1").bind(next.operation_id).first();assert.ok(!audit.details.includes(pdf.base64));
 const backup=await call('admin','/backup');assert.equal(backup.data.version,7);assert.equal(backup.data.tables.lot_verification_files.filter(file=>file.shipment_id===next.operation_id).length,2);
 const old={...backup.data,version:6,tables:{...backup.data.tables}};delete old.tables.lot_verification_files;assert.equal((await write('admin','/restore',old)).status,400);
 assert.equal((await write('admin','/restore',backup.data)).status,200);assert.equal((await call('reviewer','/quality/files/'+file.file_id)).status,200);assert.equal((await call('reviewer','/quality/shipments/'+next.operation_id)).data.attachment_history.length,1);
});
test('concurrent evidence saves commit only one file set and revoked technical rights deny downloads',async()=>{
 const next=await receive('SYN-FILE-RACE'),current=await call('verifier','/quality/shipments/'+next.operation_id),file={name:'synthetic-race.pdf',type:'application/pdf',base64:btoa('%PDF-1.7 synthetic')},body={action:'save',shipment_revision:current.data.shipment.revision,revision:0,criteria_id:criteria,form:validForm(),attachment_changes:{add:[file]}};
 const outcomes=await Promise.all([put('verifier','/quality/shipments/'+next.operation_id,body),put('verifier','/quality/shipments/'+next.operation_id,body)]);assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
 const result=await call('verifier','/quality/shipments/'+next.operation_id);assert.equal(result.data.attachments.length,1);const id=result.data.attachments[0].file_id;
 await grant('reviewer',false,false);assert.equal((await call('reviewer','/quality/files/'+id)).status,403);await grant('reviewer',false,true);
});
