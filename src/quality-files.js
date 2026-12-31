import {qualityText} from './quality-rules.js';
export const QUALITY_FILE_LIMIT=1048576;
export const QUALITY_FILE_COUNT=5;
const extensions={'application/pdf':['pdf'],'image/png':['png'],'image/jpeg':['jpg','jpeg'],'image/webp':['webp']};
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export const qualityFileMetadata=({file_id,file_name,file_type,byte_size,uploaded_revision,uploaded_by,uploaded_at,removed_revision,removed_by,removed_at})=>({file_id,file_name,file_type,byte_size,uploaded_revision,uploaded_by,uploaded_at,removed_revision,removed_by,removed_at});
export function cleanQualityFileChanges(changes){
 if(changes===undefined)return {add:[],remove:[]};
 if(!changes||typeof changes!=='object'||Array.isArray(changes)||Object.keys(changes).some(key=>!['add','remove'].includes(key)))throw fail('ข้อมูลไฟล์แนบไม่ถูกต้อง');
 const add=changes.add??[],remove=changes.remove??[];
 if(!Array.isArray(add)||!Array.isArray(remove)||add.length>QUALITY_FILE_COUNT||remove.length>QUALITY_FILE_COUNT||new Set(remove).size!==remove.length)throw fail('แนบไฟล์ได้ไม่เกิน 5 ไฟล์ต่อใบทวนสอบ');
 for(const id of remove)if(typeof id!=='string'||id.length>100)throw fail('รหัสไฟล์ไม่ถูกต้อง');
 return {remove,add:add.map(file=>{
  const name=qualityText(file?.name,'ชื่อไฟล์',200,true),type=file?.type,content=file?.base64;
  if(/[\u0000-\u001f\u007f/\\]/.test(name)||!Object.hasOwn(extensions,type)||!extensions[type].includes(name.split('.').at(-1).toLowerCase())||typeof content!=='string'||content.length>1398104||!content.length||content.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(content))throw fail('ไฟล์ต้องเป็น PDF, PNG, JPG หรือ WebP ขนาดไม่เกิน 1 MB และนามสกุลตรงชนิดไฟล์');
  let bytes;try{bytes=atob(content);}catch{throw fail('ข้อมูลไฟล์ไม่ถูกต้อง');}
  if(!bytes.length||bytes.length>QUALITY_FILE_LIMIT||btoa(bytes)!==content)throw fail('ขนาดหรือข้อมูลไฟล์ไม่ถูกต้อง');
  const valid=type==='application/pdf'?bytes.startsWith('%PDF-'):type==='image/png'?bytes.startsWith('\x89PNG\r\n\x1a\n'):type==='image/jpeg'?bytes.startsWith('\xff\xd8\xff'):bytes.startsWith('RIFF')&&bytes.slice(8,12)==='WEBP';
  if(!valid)throw fail('ข้อมูลภายในไฟล์ไม่ตรงกับชนิดที่ระบุ');
  return {file_id:'QF-'+crypto.randomUUID(),file_name:name,file_type:type,file_base64:content,byte_size:bytes.length};
 })};
}
export function qualityFileResponse(file){
 const encoded=encodeURIComponent(file.file_name).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
 return new Response(Uint8Array.from(atob(file.file_base64),c=>c.charCodeAt(0)),{headers:{'content-type':file.file_type,'content-disposition':`attachment; filename="lot-evidence.${extensions[file.file_type]?.[0]||'bin'}"; filename*=UTF-8''${encoded}`,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"sandbox; default-src 'none'; frame-ancestors 'none'"}});
}
