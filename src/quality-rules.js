const fail=message=>Object.assign(new Error(message),{status:400});
export function qualityText(value,label,max=1000,required=false){
 if(value==null)value='';
 if(typeof value!=='string'||value.length>max||required&&!value.trim())throw fail(`กรุณาระบุ ${label} ให้ถูกต้อง (ไม่เกิน ${max} ตัวอักษร)`);
 return value.trim();
}
const finite=(value,label)=>{if(!['number','string'].includes(typeof value)||String(value).trim()===''||!Number.isFinite(Number(value)))throw fail(`${label} ต้องเป็นตัวเลข`);return Number(value);};
export function cleanQualityCriteria(body){
 const type=body.type;
 if(!['QUANTITATIVE','QUALITATIVE','CONSUMABLE'].includes(type))throw fail('ประเภทการทวนสอบไม่ถูกต้อง');
 const config={type,method:qualityText(body.method,'วิธี/รายการตรวจ',200,true),source_ref:qualityText(body.source_ref,'เอกสารอ้างอิงและฉบับ',500,true),acceptance:qualityText(body.acceptance,'เกณฑ์ยอมรับ',2000,true)};
 if(type==='QUANTITATIVE'){
  const metric=body.metric;if(!['PERCENT','ABSOLUTE'].includes(metric))throw fail('หน่วยเกณฑ์ผลต่างไม่ถูกต้อง');
  const tea=finite(body.tea,'TEa'),limit=finite(body.limit,'เกณฑ์ผลต่าง');
  if(tea<=0||limit<0||limit>tea/2)throw fail('เกณฑ์ผลต่างต้องไม่เกิน TEa/2 และ TEa ต้องมากกว่า 0');
  Object.assign(config,{metric,tea,limit,unit:qualityText(body.unit,'หน่วยผลตรวจ',50,true),qc1_rule:qualityText(body.qc1_rule,'เกณฑ์ QC ระดับ 1',500,true),qc2_rule:qualityText(body.qc2_rule,'เกณฑ์ QC ระดับ 2',500,true)});
 }
 return config;
}
const answer=(v,label)=>{if(!['PASS','FAIL'].includes(v))throw fail(`กรุณาระบุผล ${label}`);return v;};
export function cleanQualityForm(body,criteria,{complete=false,hasEvidenceFiles=false}={}){
 const kind=body.kind;if(!['NEW_LOT','SAME_LOT_SHIPMENT','NEW_BRAND'].includes(kind))throw fail('ประเภท Lot/การจัดส่งไม่ถูกต้อง');
 const form={kind,conditions:qualityText(body.conditions,'สภาวะการทวนสอบ',1000,complete),summary:qualityText(body.summary,'สรุปผล',2000,complete),evidence:qualityText(body.evidence,'หลักฐาน/เลขเอกสาร',2000,complete&&!body.evidence_link&&!hasEvidenceFiles),evidence_link:qualityText(body.evidence_link,'ลิงก์หลักฐาน',2000),reference_lot:qualityText(body.reference_lot,'Lot เปรียบเทียบ',100),reference_expiry:qualityText(body.reference_expiry,'วันหมดอายุ Lot เปรียบเทียบ',10),coverage:qualityText(body.coverage,'การครอบคลุมช่วงค่า',1000),weak_positive_reason:qualityText(body.weak_positive_reason,'เหตุผลไม่มีตัวอย่างบวกอ่อน',1000)};
 if(form.evidence_link){let url;try{url=new URL(form.evidence_link);}catch{throw fail('ลิงก์หลักฐานไม่ถูกต้อง');}if(url.protocol!=='https:'||url.username||url.password)throw fail('หลักฐานต้องเป็นลิงก์ https โดยไม่มีรหัสผ่านใน URL');}
 if(form.reference_expiry&&(!/^\d{4}-\d{2}-\d{2}$/.test(form.reference_expiry)||!Number.isFinite(Date.parse(form.reference_expiry))||new Date(form.reference_expiry).toISOString().slice(0,10)!==form.reference_expiry||Number(form.reference_expiry.slice(0,4))>2199||Number(form.reference_expiry.slice(0,4))<1900))throw fail('วันหมดอายุ Lot เปรียบเทียบไม่ถูกต้อง');
 const checks=[];
 const result=(key,label)=>{const value=body[key]||'';if(value||complete)answer(value,label);form[key]=value;if(value)checks.push({label,pass:value==='PASS'});};
 if(criteria.type==='QUANTITATIVE'){
  for(const key of ['qc1','qc2']){form[key+'_value']=qualityText(body[key+'_value'],key+' ผลและค่าเป้าหมาย',500,complete);result(key,key);}
  form.samples=[];
  if(body.samples!==undefined&&!Array.isArray(body.samples))throw fail('ตัวอย่างเปรียบเทียบไม่ถูกต้อง');
  if((body.samples||[]).length>50)throw fail('ตัวอย่างเกิน 50 รายการ');
  for(const row of body.samples||[]){
   const code=qualityText(row.code,'รหัสตัวอย่างที่ไม่ระบุตัวผู้ป่วย',80,true),old=finite(row.old,'ผล Lot เดิม'),current=finite(row.current,'ผล Lot ใหม่');
   if(form.samples.some(s=>s.code===code))throw fail('รหัสตัวอย่างซ้ำ');
   const difference=current-old,percent=old===0?null:Math.abs(difference/old)*100,value=criteria.metric==='PERCENT'?percent:Math.abs(difference),pass=value!==null&&value<=criteria.limit+1e-9;
   form.samples.push({code,old,current,difference,percent,pass});checks.push({label:code,pass});
  }
  if(complete&&kind!=='SAME_LOT_SHIPMENT'){
   if(form.samples.length<5||!form.reference_lot||!form.reference_expiry||!form.coverage)throw fail('ล็อตใหม่ต้องมี Lot/วันหมดอายุเปรียบเทียบ อย่างน้อย 5 ตัวอย่าง และคำอธิบายการครอบคลุมช่วงค่า');
  }
 }else if(criteria.type==='QUALITATIVE'){
  result('positive','ตัวควบคุมผลบวก');result('negative','ตัวควบคุมผลลบ');
  form.weak_positive=body.weak_positive||'';
  if(!['','PASS','FAIL','UNAVAILABLE'].includes(form.weak_positive))throw fail('ผลบวกอ่อนไม่ถูกต้อง');
  if(complete&&!form.weak_positive)throw fail('กรุณาระบุผลบวกอ่อนหรือเหตุผลที่ไม่มีตัวอย่าง');
  if(form.weak_positive==='UNAVAILABLE'&&complete&&!form.weak_positive_reason)throw fail('กรุณาระบุเหตุผลที่ไม่มีตัวอย่างบวกอ่อน');
  if(['PASS','FAIL'].includes(form.weak_positive))checks.push({label:'บวกอ่อน',pass:form.weak_positive==='PASS'});
 }else{
  form.comparison=qualityText(body.comparison,'ผลเปรียบเทียบ/ทดลองใช้',2000,complete);result('consumable','ผลทดลองใช้เทียบเกณฑ์ทางคลินิก');
  if(complete&&!form.reference_lot)throw fail('กรุณาระบุวัสดุ/Lot เดิมที่ใช้เปรียบเทียบ');
 }
 return {form,evaluation:{complete,passed:complete&&checks.length>0&&checks.every(c=>c.pass),checks}};
}
