const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export const receiptStageSql=`CASE WHEN EXISTS(SELECT 1 FROM purchase_requisition_items WHERE pr_id=purchase_requisitions.pr_id AND fulfillment<>'CANCELLED' AND received_qty<order_qty-0.000000001) THEN CASE WHEN EXISTS(SELECT 1 FROM purchase_requisition_items WHERE pr_id=purchase_requisitions.pr_id AND received_qty>0) THEN 'PARTIALLY_RECEIVED' ELSE 'PO_ISSUED' END ELSE 'RECEIVED' END`;
export async function issuePurchaseOrder(request,env,user,readBody){
 if(user.role!=='admin')throw fail('เฉพาะ admin เท่านั้นที่ออก PO ได้',403);
 const id=decodeURIComponent(new URL(request.url).pathname.split('/')[3]);
 const pr=await env.DB.prepare('SELECT * FROM purchase_requisitions WHERE pr_id=?').bind(id).first();if(!pr)throw fail('ไม่พบใบ PR',404);if(pr.status!=='APPROVED')throw fail('ต้องอนุมัติ PR ก่อนออก PO หรือใบนี้มี PO แล้ว',409);
 const body=await readBody(request),link=String(body.link||'').trim(),file=String(body.file_base64||''),name=String(body.file_name||'').trim(),type=String(body.file_type||''),poNo=String(body.po_no||'').trim(),issued=String(body.issued_date||''),expected=String(body.expected_date||'');
 if(poNo.length>120||link.length>2000||name.length>200)throw fail('ข้อมูล PO ยาวเกินไป');
 if(link){let url;try{url=new URL(link);}catch{throw fail('Link PO ไม่ถูกต้อง');}if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw fail('Link PO ต้องเป็น http หรือ https');}
 if(!link&&!file)throw fail('กรุณาแนบไฟล์หรือ Link PO ก่อนรับสินค้า');
 if(file){if(file.length>1400000||!name||!['application/pdf','image/png','image/jpeg','image/webp'].includes(type)||!/^[A-Za-z0-9+/]+={0,2}$/.test(file))throw fail('ไฟล์ PO ต้องเป็น PDF/PNG/JPG/WebP ขนาดไม่เกิน 1 MB');let bytes;try{bytes=atob(file);}catch{throw fail('ไฟล์ PO ไม่ถูกต้อง');}if(bytes.length>1048576)throw fail('ไฟล์ PO ใหญ่เกิน 1 MB');const valid=type==='application/pdf'?bytes.startsWith('%PDF-'):type==='image/png'?bytes.startsWith('\x89PNG\r\n\x1a\n'):type==='image/jpeg'?bytes.startsWith('\xff\xd8\xff'):bytes.startsWith('RIFF')&&bytes.slice(8,12)==='WEBP';if(!valid)throw fail('ชนิดไฟล์ PO ไม่ตรงกับข้อมูลไฟล์');}
 const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&!isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 if(!validDate(issued)||expected&&(!validDate(expected)||expected<issued))throw fail('วันที่ออก PO / นัดส่งไม่ถูกต้อง');
 const now=new Date().toISOString(),op=crypto.randomUUID();
 const batch=[env.DB.prepare("INSERT INTO workflow_guards(operation_id,ok) VALUES(?,EXISTS(SELECT 1 FROM purchase_requisitions WHERE pr_id=? AND status='APPROVED'))").bind(op,id),env.DB.prepare('INSERT INTO pr_purchase_orders(pr_id,po_no,link,file_name,file_type,file_base64,issued_date,issued_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,poNo,link,file?name:'',file?type:'',file,issued,user.username,now),env.DB.prepare(`UPDATE purchase_requisitions SET status=${receiptStageSql},updated_at=? WHERE pr_id=?`).bind(now,id)];
 if(expected)batch.push(env.DB.prepare('INSERT OR REPLACE INTO pr_delivery_terms(pr_id,issued_date,expected_date,updated_by,updated_at) VALUES(?,?,?,?,?)').bind(id,issued,expected,user.username,now));
 batch.push(env.DB.prepare("INSERT INTO audit_logs(audit_id,timestamp,username,action,target_type,target_id,result,details) VALUES(?,?,?,'ISSUE_PO','purchase_requisition',?,'SUCCESS',?)").bind(op,now,user.username,id,JSON.stringify({po_no:poNo,has_link:!!link,file_name:name,issued_date:issued,expected_date:expected})),env.DB.prepare('DELETE FROM workflow_guards WHERE operation_id=?').bind(op));
 try{await env.DB.batch(batch);}catch(error){if(/UNIQUE|CHECK/.test(String(error)))throw fail('สถานะ PR เปลี่ยนแล้วหรือมี PO แล้ว กรุณารีเฟรช',409);throw error;}return {ok:true};
}
export async function purchaseOrderFile(env,user,id){
 if(user.role!=='admin')throw fail('เฉพาะ Admin ดาวน์โหลดเอกสาร PO ได้',403);
 const row=await env.DB.prepare('SELECT file_name,file_type,file_base64 FROM pr_purchase_orders WHERE pr_id=?').bind(id).first();
 if(!row?.file_base64)throw fail('ไม่พบไฟล์ PO',404);
 const bytes=Uint8Array.from(atob(row.file_base64),c=>c.charCodeAt(0));return new Response(bytes,{headers:{'content-type':row.file_type,'content-disposition':`attachment; filename="PO-${id.replace(/[^A-Za-z0-9_-]/g,'')}.${row.file_type==='application/pdf'?'pdf':row.file_type==='image/jpeg'?'jpg':row.file_type==='image/png'?'png':'webp'}"`,'cache-control':'no-store','x-content-type-options':'nosniff'}});
}
export async function backOrders(env,user,params){
 const q='%'+String(params.get('q')||'').trim()+'%',supplier=String(params.get('supplier')||'').trim();
 const result=await env.DB.prepare(`SELECT p.pr_id,p.pr_no,o.po_no,o.issued_date,o.created_at AS po_version,l.line_id,l.item_id,l.item_name,COALESCE(v.name,l.supplier) supplier,i.machine,l.order_qty,l.received_qty,MAX(0,l.order_qty-l.received_qty) remaining_qty,l.unit,l.unit_price,CAST(MAX(0,julianday(date('now'))-julianday(o.issued_date)) AS INTEGER) waiting_days FROM purchase_requisitions p JOIN pr_purchase_orders o ON o.pr_id=p.pr_id JOIN purchase_requisition_items l ON l.pr_id=p.pr_id LEFT JOIN items i ON i.item_id=l.item_id LEFT JOIN suppliers v ON v.supplier_id=l.supplier_id WHERE (p.status='PARTIALLY_RECEIVED' OR (p.status='PO_ISSUED' AND l.fulfillment='BACK_ORDER')) AND l.fulfillment<>'CANCELLED' AND l.back_order_cleared=0 AND (?='admin' OR p.requested_by=?) AND l.received_qty<l.order_qty-0.000000001 AND (?='' OR COALESCE(v.name,l.supplier)=?) AND (p.pr_no LIKE ? OR o.po_no LIKE ? OR l.item_name LIKE ? OR COALESCE(v.name,l.supplier) LIKE ?) ORDER BY o.issued_date,p.pr_no,l.item_name`).bind(user.role,user.username,supplier,supplier,q,q,q,q).all();
 return {ok:true,rows:result.results.map(row=>{if(user.role==='admin')return {...row,outstanding_value:row.remaining_qty*row.unit_price};const {unit_price,...safe}=row;return safe;}),can_view_prices:user.role==='admin'};
}

export async function resolvePurchaseOrder(env, user, id, body) {
 if (user.role !== 'admin') throw fail('เฉพาะ Admin จัดการ PO ได้',403);
 const {action, line_id, po_version} = body;
 if (!['cancel_po','cancel_line','back_order','clear_back_order'].includes(action)) throw fail('การดำเนินการไม่ถูกต้อง');
 const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
 if (!reason || reason.length > 500) throw fail('กรุณาระบุเหตุผลไม่เกิน 500 ตัวอักษร');
 const db = env.DB;
 const po = await db.prepare('SELECT po_no,issued_date,created_at,link,file_name FROM pr_purchase_orders WHERE pr_id=?').bind(id).first();
 if (!po || po.created_at !== po_version) throw fail('PO เปลี่ยนแล้ว กรุณาเปิดรายการใหม่',409);
 const stamp = new Date().toISOString();
 const operation = crypto.randomUUID();
 const batch = [];
 if (action === 'cancel_po') {
  batch.push(db.prepare(`
   UPDATE purchase_requisitions SET status='PENDING',approver='',approved_by='',approved_at=NULL,updated_at=?
   WHERE pr_id=? AND status IN ('PO_ISSUED','PARTIALLY_RECEIVED','RECEIVED')
     AND EXISTS(SELECT 1 FROM pr_purchase_orders WHERE pr_id=? AND created_at=?)
     AND NOT EXISTS(SELECT 1 FROM purchase_requisition_items l WHERE l.pr_id=? AND
       (l.received_qty>0 OR EXISTS(SELECT 1 FROM stock_operations o WHERE o.pr_line_id=l.line_id)))
  `).bind(stamp,id,id,po_version,id));
 } else {
  batch.push(db.prepare(`
   UPDATE purchase_requisition_items SET fulfillment=?, back_order_cleared=?
   WHERE pr_id=? AND line_id=? AND fulfillment<>'CANCELLED' AND received_qty<order_qty-0.000000001
     AND (?=0 OR (back_order_cleared=0 AND (fulfillment='BACK_ORDER' OR EXISTS(
       SELECT 1 FROM purchase_requisitions WHERE pr_id=? AND status='PARTIALLY_RECEIVED'
     ))))
     AND EXISTS(SELECT 1 FROM purchase_requisitions p JOIN pr_purchase_orders o ON o.pr_id=p.pr_id
       WHERE p.pr_id=? AND p.status IN ('PO_ISSUED','PARTIALLY_RECEIVED') AND o.created_at=?)
  `).bind(({cancel_line:'CANCELLED',back_order:'BACK_ORDER',clear_back_order:''})[action],
    Number(action === 'clear_back_order'),id,line_id || '',Number(action === 'clear_back_order'),id,id,po_version));
 }
 batch.push(db.prepare('INSERT INTO workflow_guards(operation_id,ok) VALUES(?,changes()=1)').bind(operation));
 if (action === 'cancel_po') {
  batch.push(
   db.prepare('DELETE FROM pr_purchase_orders WHERE pr_id=?').bind(id),
   db.prepare('DELETE FROM pr_delivery_terms WHERE pr_id=?').bind(id),
   db.prepare("UPDATE purchase_requisition_items SET fulfillment='',back_order_cleared=0 WHERE pr_id=?").bind(id),
  );
 } else {
  batch.push(db.prepare(`UPDATE purchase_requisitions SET status=${receiptStageSql},updated_at=? WHERE pr_id=?`).bind(stamp,id));
 }
 batch.push(
  db.prepare(`INSERT INTO audit_logs(audit_id,timestamp,username,action,target_type,target_id,result,details)
    VALUES(?,?,?,?,'purchase_requisition',?,'SUCCESS',?)`).bind(operation,stamp,user.username,
     action.toUpperCase(),id,JSON.stringify({po,line_id:line_id || null,reason})),
  db.prepare('DELETE FROM workflow_guards WHERE operation_id=?').bind(operation),
 );
 try { await db.batch(batch); }
 catch (error) {
  if (/CHECK constraint failed: ok/.test(String(error))) {
   throw fail(action === 'cancel_po' ? 'ยกเลิกทั้ง PO ได้เฉพาะใบที่ยังไม่มีประวัติรับของ กรุณารีเฟรชสถานะ' : 'รายการนี้ไม่มีค้างรับแล้ว หรือ PO เปลี่ยนไป กรุณารีเฟรช',409);
  }
  throw error;
 }
 return {ok:true};
}
