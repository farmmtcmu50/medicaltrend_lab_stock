export function createQualityWorkflow({state,$,$$,api,esc,renderTable,stockWrite,toast,refreshStock}){
 let permissions={},criteria=[],selected=null,selectedShipment=null,permissionRows=[],busy=false,requestVersion=0;
 const labels={QUARANTINE:'รอทวนสอบ',PENDING_VERIFICATION:'รออนุมัติ',RELEASED:'ปล่อยใช้แล้ว',REJECTED:'ไม่ยอมรับ',HOLD:'ระงับใช้',DRAFT:'แบบร่าง',SUBMITTED:'ส่งทวนสอบแล้ว'};
 const status=value=>`<span class="quality-status ${esc(value)}">${esc(labels[value]||value)}</span>`;
 const fields=()=>$('#qualityVerificationForm').elements;
 const itemName=id=>state.items.find(item=>item.item_id===id)?.reagent_name||id;
 const number=value=>value==null?'—':Number(value).toLocaleString('th-TH',{maximumFractionDigits:4});
 const date=value=>value?new Date(value).toLocaleString('th-TH'):'—';
 const error=message=>{$('#qualityVerificationError').textContent=message;};
 async function run(work){if(busy)return;busy=true;try{await work();}catch(e){error(e.message);toast(e.message,true);}finally{busy=false;}}
 function sampleRow(row={}){
  const tr=document.createElement('tr');tr.innerHTML=`<td><input data-sample="code" aria-label="รหัสตัวอย่างไม่ระบุตัวผู้ป่วย" maxlength="80" value="${esc(row.code||'')}"></td><td><input data-sample="old" aria-label="ผล Lot เดิม" type="number" step="any" value="${esc(row.old??'')}"></td><td><input data-sample="current" aria-label="ผล Lot ใหม่" type="number" step="any" value="${esc(row.current??'')}"></td><td>${row.pass==null?'คำนวณเมื่อบันทึก':row.pass?'ผ่าน':'ไม่ผ่าน'}${row.percent==null?'':' · '+number(row.percent)+'%'}</td><td><button type="button" data-remove-sample>ลบ</button></td>`;
  tr.querySelector('button').addEventListener('click',()=>tr.remove());$('#qualitySampleRows').appendChild(tr);
 }
 function selectedConfig(){return selected?.record&&selected.record.status!=='DRAFT'?selected.record.criteria:criteria.find(row=>row.criteria_id===fields().criteria_id.value)?.config;}
 function syncResults(){
  const config=selectedConfig();
  for(const [id,type]of [['qualityQuantResults','QUANTITATIVE'],['qualityQualResults','QUALITATIVE'],['qualityConsumableResults','CONSUMABLE']]){$('#'+id).hidden=config?.type!==type;$('#'+id).disabled=config?.type!==type;}
  $('#qualitySelectedCriteria').textContent=config?`${config.method} · ${config.source_ref}\n${config.acceptance}${config.unit?' · หน่วยผลตรวจ '+config.unit:''}`+(config.type==='QUANTITATIVE'?`\nผลต่าง ≤ ${config.limit} ${config.metric==='PERCENT'?'%':config.unit} · TEa ${config.tea}\nQC1: ${config.qc1_rule}\nQC2: ${config.qc2_rule}`:''):'ยังไม่มีเกณฑ์ที่อนุมัติสำหรับสินค้านี้';
 }
 function syncCriteriaType(){const quant=$('#qualityCriteriaForm').elements.type.value==='QUANTITATIVE';$('#qualityQuantCriteria').hidden=!quant;$('#qualityQuantCriteria').disabled=!quant;}
 function syncPermissionForm(){const form=$('#qualityPermissionsForm'),row=permissionRows.find(row=>row.username===form.elements.username.value);form.elements.can_verify.checked=!!row?.can_verify;form.elements.can_release.checked=!!row?.can_release;form.elements.authorization_ref.value=row?.authorization_ref||'';}
 async function loadPermissions(){
  if(state.user.role!=='admin')return;
  const result=await api('/api/quality/permissions');permissionRows=result.rows;
  $('#qualityPermissionsForm').elements.username.innerHTML=permissionRows.map(row=>`<option value="${esc(row.username)}">${esc(row.username)} (${esc(row.role)})</option>`).join('');syncPermissionForm();
  $('#qualityPermissionsList').innerHTML=permissionRows.map(row=>`<p>${esc(row.username)} · ทวนสอบ: ${row.can_verify?'ได้':'ไม่ได้'} · อนุมัติ: ${row.can_release?'ได้':'ไม่ได้'}</p>`).join('');
 }
 async function loadCriteria(){
  if(!(state.user.role==='admin'||permissions.can_verify||permissions.can_release)){criteria=[];return;}
  criteria=(await api('/api/quality/criteria')).rows;
  $('#qualityCriteriaForm').elements.item_id.innerHTML=state.items.filter(item=>Number(item.is_active??1)&&!Number(item.is_deleted)).map(item=>`<option value="${esc(item.item_id)}">${esc(item.reagent_name)}</option>`).join('');
  $('#qualityCriteriaList').innerHTML=criteria.slice(0,20).map(row=>`<p>${esc(row.reagent_name)} · v${row.version} · ${esc(row.config.method)} · อนุมัติ ${esc(row.approved_by)} · ${esc(date(row.approved_at))}</p>`).join('');
 }
 async function refresh(){
  const version=++requestVersion;$('#qualityStatus').textContent='กำลังโหลดข้อมูลคุณภาพ…';
  try{
   const result=await api('/api/quality/shipments?'+new URLSearchParams(new FormData($('#qualityFilters'))));if(version!==requestVersion)return;
   permissions=result.permissions;
   $('#qualityStatus').textContent=`แสดง ${result.rows.length} การจัดส่ง (สูงสุด ${result.limit}) · Stock เดิม / ตรวจนับเพิ่มที่ยังไม่มีหลักฐานการปล่อยใช้ ${result.legacy_unverified} หน่วยย่อย ถูกห้ามเบิกใช้งาน · จำนวนที่มีจริงแยกจากจำนวนพร้อมใช้`;
   $('#qualitySamplingPanel').hidden=!permissions.can_verify;$('#qualityLegacyPanel').hidden=!permissions.can_verify;$('#qualityCriteriaPanel').hidden=!permissions.can_release;$('#qualityPermissionsPanel').hidden=state.user.role!=='admin';
   const actions=(_,row)=>`<button type="button" data-quality-open="${esc(row.shipment_id)}">${result.technical?'เปิดใบทวนสอบ':'ดูสถานะ'}</button>`;
   renderTable($('#qualityShipmentsTable'),[['reagent_name','สินค้า'],['lot','Lot'],['expiry_date','หมดอายุ'],['state','คุณภาพ'],['on_hand','มีจริง'],['usable','พร้อมใช้'],['created_at','รับเมื่อ'],['shipment_id','รหัสจัดส่ง'],['action','จัดการ']],result.rows,{state:status,created_at:date,action:actions});
   $('#qualityShipmentCards').innerHTML=result.rows.map(row=>`<article><strong>${esc(row.reagent_name)}</strong><p>Lot ${esc(row.lot)} · หมดอายุ ${esc(row.expiry_date)}</p><p>${status(row.state)}${row.reversed_by?' · กลับรายการแล้ว':''}</p><p>มีจริง ${number(row.on_hand)} · พร้อมใช้ ${number(row.usable)} ${esc(row.sub_unit||row.main_unit)}</p>${actions(null,row)}</article>`).join('');
   $$('[data-quality-open]').forEach(button=>button.addEventListener('click',()=>run(()=>open(button.dataset.qualityOpen))));
   await Promise.all([loadCriteria(),loadPermissions()]);
  }catch(e){if(version!==requestVersion)return;$('#qualityStatus').textContent=e.message;$('#qualityShipmentsTable').innerHTML='';$('#qualityShipmentCards').innerHTML='';throw e;}
 }
 async function open(id){
  selected=await api('/api/quality/shipments/'+encodeURIComponent(id));permissions=selected.permissions;selectedShipment=id;
  if(selected.technical)await loadCriteria();
  const {shipment,record}=selected,form=$('#qualityVerificationForm');form.reset();error('');
  $('#qualityVerificationTitle').textContent=`ทวนสอบ ${itemName(shipment.item_id)} · Lot ${shipment.lot}`;
  $('#qualityVerificationMeta').textContent=`${shipment.shipment_id} · ${labels[shipment.state]} · หมดอายุ ${shipment.expiry_date}${shipment.reversed_by?' · กลับรายการรับเข้าแล้ว':''}`;
  const inspection=selected.receipt?.inspection;if(inspection&&selected.technical)$('#qualityVerificationMeta').textContent+=` · บรรจุภัณฑ์ ${inspection.packaging_condition} · อุณหภูมิ ${inspection.transport_temperature_c===null?'ไม่ได้วัด':inspection.transport_temperature_c+' °C'} · ใบส่งของ ${inspection.delivery_reference||'—'} · ข้อสังเกต ${inspection.observation||'—'}`;
  $('#qualityTechnicalFields').hidden=!selected.technical;$('#qualityOperationalView').hidden=selected.technical;$('#qualityOperationalView').textContent=`สถานะ: ${labels[shipment.state]} · ผู้อนุมัติ ${record?.reviewed_by||'—'} · ${date(record?.reviewed_at)}`;
  $('#qualityTechnicalFields').disabled=!selected.technical||!permissions.can_verify||!!record&&record.status!=='DRAFT'||!!shipment.reversed_by||shipment.state!=='QUARANTINE';
  const options=criteria.filter(row=>row.item_id===shipment.item_id);
  fields().criteria_id.innerHTML=options.map(row=>`<option value="${esc(row.criteria_id)}">v${row.version} · ${esc(row.config.method)} · ${esc(row.approved_by)}</option>`).join('');
  if(record?.criteria_id&&!options.some(row=>row.criteria_id===record.criteria_id))fields().criteria_id.insertAdjacentHTML('afterbegin',`<option value="${esc(record.criteria_id)}">เกณฑ์ที่บันทึกไว้</option>`);
  if(record?.criteria_id)fields().criteria_id.value=record.criteria_id;
  if(record?.form)for(const [key,value]of Object.entries(record.form)){const field=fields().namedItem(key);if(field&&key!=='samples')field.value=value??'';}
  $('#qualitySampleRows').innerHTML='';if(record?.form?.samples?.length)record.form.samples.forEach(sampleRow);else for(let i=0;i<5;i++)sampleRow();
  syncResults();
  $('#qualityEvaluation').textContent=record?.evaluation?`${record.evaluation.complete?(record.evaluation.passed?'ผลที่บันทึกผ่านเกณฑ์':'ผลที่บันทึกไม่ผ่านเกณฑ์'):'แบบร่างยังไม่ส่งอนุมัติ'} · ผู้ส่ง ${record.submitted_by||'—'} · ผู้พิจารณา ${record.reviewed_by||'—'} · ${record.review_reason||''}`:'ยังไม่มีผลทวนสอบ';
  const actions=[];
  if(permissions.can_verify&&shipment.state==='QUARANTINE'&&(!record||record.status==='DRAFT')&&!shipment.reversed_by)actions.push(['save','บันทึกร่าง'],['submit','ส่งทวนสอบเพื่ออนุมัติ']);
  if(permissions.can_release&&shipment.state==='PENDING_VERIFICATION'&&record?.submitted_by!==state.user.username&&!shipment.reversed_by)actions.push(['return','ส่งกลับแก้ไข'],['reject','ไม่ยอมรับ'],...(record?.evaluation?.passed?[['release','อนุมัติปล่อยใช้']]:[]));
  if(permissions.can_release&&shipment.state==='RELEASED'&&!shipment.reversed_by)actions.push(['hold','ระงับใช้']);
  $('#qualityDecisionLabel').hidden=!actions.some(([action])=>['return','reject','release','hold'].includes(action));$('#qualityAcceptanceLabel').hidden=!actions.some(([action])=>action==='release');$('#qualityAcceptanceConfirmed').checked=false;$('#qualityDecisionReason').value='';$('#qualityIncidentRef').value=record?.incident_ref||'';$('#qualityIncidentLabel').hidden=!actions.some(([action])=>action==='reject');
  $('#qualityVerificationActions').innerHTML=actions.map(([action,label])=>`<button type="button" data-quality-action="${action}" class="${action==='release'||action==='submit'?'primary':action==='reject'?'danger':''}">${label}</button>`).join('')+(selected.technical&&record?'<button type="button" id="printQualityRecord">พิมพ์ / Save PDF</button>':'');
  $$('[data-quality-action]').forEach(button=>button.addEventListener('click',()=>run(()=>act(button.dataset.qualityAction))));
  $('#printQualityRecord')?.addEventListener('click',printRecord);
  if(!$('#qualityVerificationDialog').open)$('#qualityVerificationDialog').showModal();
 }
 async function act(action){
  const data=Object.fromEntries(new FormData($('#qualityVerificationForm'))),config=selectedConfig();
  const samples=$$('#qualitySampleRows tr').map(row=>Object.fromEntries([...row.querySelectorAll('[data-sample]')].map(input=>[input.dataset.sample,input.value]))).filter(row=>row.code||row.old||row.current);
  const form={...data,samples:config?.type==='QUANTITATIVE'?samples:[]};delete form.criteria_id;
  await api('/api/quality/shipments/'+encodeURIComponent(selectedShipment),{method:'PUT',body:{action,revision:selected.record?.revision||0,shipment_revision:selected.shipment.revision,criteria_id:data.criteria_id,form,reason:$('#qualityDecisionReason').value,incident_ref:$('#qualityIncidentRef').value,acceptance_confirmed:$('#qualityAcceptanceConfirmed').checked}});
  await open(selectedShipment);await refresh();await refreshStock();toast('บันทึกขั้นตอนคุณภาพแล้ว');
 }
 function printRecord(){
  const record=selected?.record;if(!record?.form||!selected.technical)return;
  const win=window.open('','_blank');if(!win){toast('กรุณาอนุญาตหน้าต่างพิมพ์',true);return;}
  const pairs=[['รหัสจัดส่ง',selectedShipment],['สินค้า',itemName(selected.shipment.item_id)],['Lot / หมดอายุ',selected.shipment.lot+' / '+selected.shipment.expiry_date],['สถานะ',labels[selected.shipment.state]+' / '+(labels[record.status]||record.status)],['ประเภท',record.form.kind],['วิธี',record.criteria.method],['เอกสารเกณฑ์',record.criteria.source_ref],['เกณฑ์',record.criteria.acceptance],['TEa / เกณฑ์ผลต่าง',record.criteria.type==='QUANTITATIVE'?`${record.criteria.tea} / ≤ ${record.criteria.limit} ${record.criteria.metric==='PERCENT'?'%':record.criteria.unit}`:''],['เกณฑ์ QC 1 / 2',record.criteria.type==='QUANTITATIVE'?record.criteria.qc1_rule+' / '+record.criteria.qc2_rule:''],['การครอบคลุมช่วงค่า',record.form.coverage],['เหตุผลไม่มีบวกอ่อน',record.form.weak_positive_reason],['สภาวะ',record.form.conditions],['Lot เปรียบเทียบ',record.form.reference_lot+' / '+record.form.reference_expiry],['QC1',record.form.qc1_value+' / '+record.form.qc1],['QC2',record.form.qc2_value+' / '+record.form.qc2],['Positive / Negative / Weak positive',[record.form.positive,record.form.negative,record.form.weak_positive].filter(Boolean).join(' / ')],['เปรียบเทียบวัสดุ',record.form.comparison],['สรุป',record.form.summary],['หลักฐาน',record.form.evidence],['ลิงก์',record.form.evidence_link],['ผู้ส่ง',record.submitted_by+' / '+date(record.submitted_at)],['ผู้พิจารณา',record.reviewed_by+' / '+date(record.reviewed_at)],['เหตุผล',record.review_reason],['NC',record.incident_ref],['ยืนยันสภาพรับเข้า/IFU/หลักฐาน',record.acceptance_confirmed?'ยืนยันแล้ว':'ยังไม่ยืนยัน']];
  win.document.write('<!doctype html><html lang="th"><meta charset="utf-8"><title>Lot verification</title><style>body{font:14px sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #aaa;padding:6px;text-align:left;white-space:pre-wrap}@page{size:A4;margin:12mm}</style><h2>บันทึกทวนสอบ / อนุมัติปล่อยใช้</h2><p>อ้างอิง FM-LAB-10-01 ฉบับ 00 · ระบบทดสอบ · พิมพ์ '+esc(date(new Date()))+'</p><table>'+pairs.filter(([,value])=>value&&value!=='undefined / undefined').map(([label,value])=>'<tr><th>'+esc(label)+'</th><td>'+esc(value)+'</td></tr>').join('')+'</table><h3>ผลเปรียบเทียบ</h3><table><tr><th>รหัส</th><th>เดิม</th><th>ใหม่</th><th>% ผลต่าง</th><th>ผ่าน</th></tr>'+(record.form.samples||[]).map(row=>'<tr>'+[row.code,row.old,row.current,number(row.percent),row.pass?'ผ่าน':'ไม่ผ่าน'].map(value=>'<td>'+esc(value)+'</td>').join('')+'</tr>').join('')+'</table></html>');win.document.close();win.focus();win.print();
 }
 function bind(){
  $('#refreshQualityBtn').addEventListener('click',()=>run(refresh));$('#qualityFilters').addEventListener('submit',event=>{event.preventDefault();run(refresh);});
  $('#closeQualityDialog').addEventListener('click',()=>$('#qualityVerificationDialog').close());$('#qualityVerificationForm').addEventListener('submit',event=>event.preventDefault());
  $('#addQualitySample').addEventListener('click',()=>{if($$('#qualitySampleRows tr').length<50)sampleRow();});fields().criteria_id.addEventListener('change',syncResults);
  $('#qualityCriteriaForm').elements.type.addEventListener('change',syncCriteriaType);syncCriteriaType();
  $('#qualityPermissionsForm').elements.username.addEventListener('change',syncPermissionForm);
  $('#qualityCriteriaForm').addEventListener('submit',event=>{event.preventDefault();run(async()=>{await api('/api/quality/criteria',{method:'POST',body:Object.fromEntries(new FormData(event.target))});event.target.reset();syncCriteriaType();await refresh();toast('อนุมัติเกณฑ์เวอร์ชันใหม่แล้ว');});});
  $('#qualityPermissionsForm').addEventListener('submit',event=>{event.preventDefault();run(async()=>{const form=event.target;await api('/api/quality/permissions',{method:'PUT',body:{username:form.elements.username.value,can_verify:form.elements.can_verify.checked,can_release:form.elements.can_release.checked,authorization_ref:form.elements.authorization_ref.value}});await refresh();toast('บันทึกสิทธิ์ด้านเทคนิคแล้ว');});});
  $('#qualityLegacyForm').addEventListener('submit',event=>{event.preventDefault();run(async()=>{await api('/api/quality/register',{method:'POST',body:Object.fromEntries(new FormData(event.target))});event.target.reset();await refresh();toast('ลงทะเบียนการจัดส่งเดิมเป็นรอทวนสอบแล้ว');});});
  $('#qualitySamplingForm').addEventListener('submit',event=>{event.preventDefault();run(async()=>{await stockWrite('/api/quality/sample',Object.fromEntries(new FormData(event.target)));event.target.reset();await refresh();await refreshStock();toast('บันทึกนำสินค้าไปทวนสอบแล้ว');});});
 }
 return {bind,refresh};
}
