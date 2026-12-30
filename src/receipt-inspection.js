// Observations only: no acceptance thresholds or automatic quality release.
const fail=message=>Object.assign(new Error(message),{status:400});
const fields=['delivery_reference','packaging_condition','transport_temperature_c','receipt_observation'];
export function receiptInspection(body,enabled){
 if(!enabled){if(fields.some(key=>body[key]!==undefined&&body[key]!==''))throw fail('ยังไม่เปิดใช้ข้อมูลตรวจรับในระบบนี้');return null;}
 const text=(key,max)=>{const value=body[key]??'';if(typeof value!=='string'||value.length>max)throw fail(`ข้อมูล ${key} ไม่ถูกต้องหรือยาวเกิน ${max} ตัวอักษร`);return value.trim();};
 const condition=text('packaging_condition',30)||'NOT_RECORDED';
 if(!['NOT_RECORDED','INTACT','DAMAGED','OTHER'].includes(condition))throw fail('สภาพบรรจุภัณฑ์ไม่ถูกต้อง');
 const temperature=body.transport_temperature_c;
 if(temperature!==undefined&&temperature!==null&&temperature!==''&&( !['string','number'].includes(typeof temperature)||String(temperature).trim()===''||String(temperature).length>32||!Number.isFinite(Number(temperature))))throw fail('อุณหภูมิต้องเป็นตัวเลข หรือเว้นว่างเมื่อไม่ได้วัด');
 const observation=text('receipt_observation',1000);
 if(['DAMAGED','OTHER'].includes(condition)&&!observation)throw fail('กรุณาระบุรายละเอียดสภาพบรรจุภัณฑ์');
 return {delivery_reference:text('delivery_reference',200),packaging_condition:condition,transport_temperature_c:temperature===undefined||temperature===null||temperature===''?null:Number(temperature),observation,quality_assessment:'NOT_ASSESSED'};
}
export function publicShipment(shipment,admin){
 if(!shipment)return null;
 const {inspection,...rest}=shipment;
 if(!inspection)return rest;
 const {observation,...safe}=inspection;
 return {...rest,inspection:admin?inspection:{...safe,has_observation:!!observation}};
}
