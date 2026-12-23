import {supplierShelfLife} from './shelf-life.js';
const EPSILON = 1e-9;
const fail = (message, status = 400) => Object.assign(new Error(message), {status});
export const REVIEW_CRITERIA = {delivery: 35, quality: 30, commercial: 20, service: 15};

function reviewYear(value) {
  if (!/^\d{4}$/.test(value) || Number(value) < 2000 || Number(value) > 2199) throw fail('ปีประเมินต้องเป็นปี ค.ศ. 2000–2199');
  return Number(value);
}

function localDate(now = new Date()) {
  return new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
}

export function summarizeDelivery(lines, year, today) {
  const orders = new Map();
  for (const line of lines) {
    const key = line.pr_id;
    if (!orders.has(key)) orders.set(key, {
      pr_no: line.pr_no, po_no: line.po_no, issued_date: line.issued_date,
      expected_date: line.expected_date, received_date: null, incomplete: false, missing_history: false,
    });
    const order = orders.get(key);
    if (Number(line.logged_qty) + EPSILON < Number(line.received_qty)) order.missing_history = true;
    if (Number(line.logged_qty) + EPSILON < Number(line.order_qty) || !line.last_received) {
      order.incomplete = true;
    } else if (!order.received_date || line.last_received > order.received_date) {
      order.received_date = line.last_received;
    }
  }
  let eligible = 0, onTime = 0, noDueDate = 0, missingHistory = 0;
  const leadDays = [];
  const evidence = [...orders.values()].map(({incomplete, missing_history, ...order}) => {
    if (incomplete || missing_history) order.received_date = null;
    if (order.received_date && order.received_date >= order.issued_date) {
      leadDays.push((Date.parse(order.received_date) - Date.parse(order.issued_date)) / 86400000);
    }
    let result;
    if (!order.expected_date) { noDueDate++; result = 'NO_DUE_DATE'; }
    else if (!order.expected_date.startsWith(String(year))) result = 'OTHER_YEAR';
    else if (order.expected_date > today || (order.expected_date === today && !order.received_date)) result = 'NOT_DUE';
    else if (missing_history) { missingHistory++; result = 'MISSING_HISTORY'; }
    else {
      eligible++;
      if (!order.received_date) result = 'OUTSTANDING';
      else if (order.received_date <= order.expected_date) { onTime++; result = 'ON_TIME'; }
      else result = 'LATE';
    }
    return {...order, result};
  });
  return {
    eligible, on_time: onTime, no_due_date: noDueDate, missing_history: missingHistory,
    otif: eligible ? onTime / eligible * 100 : null,
    lead_days: leadDays.length ? leadDays.reduce((sum, days) => sum + days, 0) / leadDays.length : null,
    lead_samples: leadDays.length, orders: evidence, as_of: today,
  };
}

async function deliveryMetrics(env, supplierId, year) {
  const start = `${year}-01-01`, end = `${year + 1}-01-01`;
  const result = await env.DB.prepare(`
    SELECT p.pr_id,p.pr_no,o.po_no,o.issued_date,d.expected_date,l.order_qty,l.received_qty,
           COALESCE(SUM(r.pr_quantity),0) AS logged_qty,
           MAX(date(r.created_at,'+7 hours')) AS last_received
    FROM purchase_requisition_items l
    JOIN purchase_requisitions p ON p.pr_id=l.pr_id
    JOIN pr_purchase_orders o ON o.pr_id=p.pr_id
    LEFT JOIN pr_delivery_terms d ON d.pr_id=p.pr_id
    LEFT JOIN stock_operations r ON r.pr_line_id=l.line_id AND r.kind='RECEIVE' AND r.reversed_by=''
    WHERE l.supplier_id=? AND ((o.issued_date>=? AND o.issued_date<?)
      OR (d.expected_date>=? AND d.expected_date<?))
    GROUP BY l.line_id ORDER BY o.issued_date,p.pr_no
  `).bind(supplierId,start,end,start,end).all();
  return summarizeDelivery(result.results,year,localDate());
}

function publicReview(row, admin) {
  if (!row) return null;
  const {form_json,metrics_json,...review} = row;
  const form = JSON.parse(form_json);
  const metrics = metrics_json ? JSON.parse(metrics_json) : null;
  if (admin) return {...review,form,metrics};
  const {final_score,review_note,...safe} = review;
  const scores = Object.fromEntries(Object.entries(form.scores || {})
    .filter(([key])=>key !== 'commercial')
    .map(([key,part])=>[key,{score:part.score,has_evidence:!!(part.note || part.link)}]));
  return {...safe,was_returned:!!review_note,form:{
    scores,recommendation:form.recommendation,has_summary:!!form.summary,
  },metrics};
}

async function overview(env, year, admin) {
  const start = `${year}-01-01`, end = `${year + 1}-01-01`;
  const {results: rows} = await env.DB.prepare(`
    WITH activity AS (
      SELECT l.supplier_id,COUNT(DISTINCT o.pr_id) AS po_count
      FROM purchase_requisition_items l JOIN pr_purchase_orders o ON o.pr_id=l.pr_id
      LEFT JOIN pr_delivery_terms d ON d.pr_id=o.pr_id
      WHERE (o.issued_date>=? AND o.issued_date<?) OR (d.expected_date>=? AND d.expected_date<?)
      GROUP BY l.supplier_id
    ), directory AS (
      SELECT supplier_id,name,is_active FROM suppliers WHERE is_placeholder=0
      UNION ALL
      SELECT r.supplier_id,r.supplier_name,0 FROM supplier_reviews r WHERE r.review_year=?
      AND NOT EXISTS(SELECT 1 FROM suppliers s WHERE s.supplier_id=r.supplier_id)
    )
    SELECT s.supplier_id,COALESCE(r.supplier_name,s.name) AS name,s.is_active,
           COALESCE(a.po_count,0) AS po_count,r.status,r.final_score,r.approved_at
    FROM directory s LEFT JOIN activity a ON a.supplier_id=s.supplier_id
    LEFT JOIN supplier_reviews r ON r.supplier_id=s.supplier_id AND r.review_year=?
    ORDER BY s.name COLLATE NOCASE
  `).bind(start,end,start,end,year,year).all();
  const shelf = await supplierShelfLife(env,year);
  const summaries = rows.map(row=>({...row,shelf_life:shelf.suppliers[row.supplier_id] || {
    samples:0,unknown:0,average_days:null,grade:null,grades:{A:0,B:0,C:0},
  }}));
  return {year, rows:admin ? summaries : summaries.map(({final_score,...row})=>row)};
}

function textField(value, max) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max) throw fail('ข้อความหรือหลักฐานยาวเกินกำหนด');
  return value.trim();
}

const fileExtensions = {
  'application/pdf':'pdf', 'image/png':'png', 'image/jpeg':'jpg', 'image/webp':'webp',
};

function cleanFiles(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('ข้อมูลไฟล์หลักฐานไม่ถูกต้อง');
  const changes = new Map();
  for (const [key,file] of Object.entries(input)) {
    if (!Object.hasOwn(REVIEW_CRITERIA,key)) throw fail('เกณฑ์ของไฟล์หลักฐานไม่ถูกต้อง');
    if (file === null) { changes.set(key,null); continue; }
    const name = textField(file?.name,200);
    const type = file?.type;
    const content = file?.base64;
    if (!name || !Object.hasOwn(fileExtensions,type) || typeof content !== 'string' ||
      content.length > 1398104 || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) {
      throw fail('ไฟล์หลักฐานต้องเป็น PDF, PNG, JPG หรือ WebP ขนาดไม่เกิน 1 MB');
    }
    let bytes;
    try { bytes = atob(content); } catch { throw fail('ไฟล์หลักฐานไม่ถูกต้อง'); }
    if (bytes.length > 1048576) throw fail('ไฟล์หลักฐานใหญ่เกิน 1 MB');
    const valid = type === 'application/pdf' ? bytes.startsWith('%PDF-') :
      type === 'image/png' ? bytes.startsWith('\x89PNG\r\n\x1a\n') :
      type === 'image/jpeg' ? bytes.startsWith('\xff\xd8\xff') :
      bytes.startsWith('RIFF') && bytes.slice(8,12) === 'WEBP';
    if (!valid) throw fail('ชนิดไฟล์หลักฐานไม่ตรงกับข้อมูลไฟล์');
    changes.set(key,{name,type,content});
  }
  return changes;
}

export async function supplierReviewFile(env, user, params) {
  if (user.role !== 'admin') throw fail('เฉพาะ Admin ดาวน์โหลดไฟล์หลักฐานได้',403);
  const year = reviewYear(params.get('year'));
  const criterion = params.get('criterion');
  if (!Object.hasOwn(REVIEW_CRITERIA,criterion)) throw fail('เกณฑ์ของไฟล์หลักฐานไม่ถูกต้อง');
  const file = await env.DB.prepare(`
    SELECT file_name,file_type,file_base64 FROM supplier_review_files
    WHERE review_year=? AND supplier_id=? AND criterion=?
  `).bind(year,params.get('supplier_id') || '',criterion).first();
  if (!file) throw fail('ไม่พบไฟล์หลักฐาน',404);
  const extension = fileExtensions[file.file_type];
  const filename = encodeURIComponent(file.file_name).replace(/[!'()*]/g,char=>'%'+char.charCodeAt(0).toString(16));
  return new Response(Uint8Array.from(atob(file.file_base64),char=>char.charCodeAt(0)),{headers:{
    'content-type': extension ? file.file_type : 'application/octet-stream',
    'content-disposition': `attachment; filename="evidence.${extension || 'bin'}"; filename*=UTF-8''${filename}`,
    'cache-control':'no-store',
    'x-content-type-options':'nosniff',
  }});
}

function cleanForm(input, complete, files, requireCommercial) {
  const scores = {};
  for (const key of Object.keys(REVIEW_CRITERIA)) {
    const part = input?.scores?.[key];
    const score = part?.score ?? null;
    if (score !== null && (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100)) throw fail('คะแนนต้องอยู่ระหว่าง 0–100');
    const note = textField(part?.note, 2500);
    const link = textField(part?.link, 2000);
    if (link) {
      let url;
      try { url = new URL(link); } catch { throw fail('ลิงก์หลักฐานไม่ถูกต้อง'); }
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw fail('ลิงก์หลักฐานต้องเป็น HTTP หรือ HTTPS');
    }
    if (complete && key !== 'delivery' && (key !== 'commercial' || requireCommercial) && (score === null || (!note && !link && !files.has(key)))) throw fail('กรอกคะแนนและหลักฐานให้ครบตามเกณฑ์');
    scores[key] = {score, note, link};
  }
  const recommendation = textField(input?.recommendation, 30);
  if (recommendation && !['CONTINUE','MONITOR','REVIEW'].includes(recommendation)) throw fail('ข้อสรุปไม่ถูกต้อง');
  const summary = textField(input?.summary, 4000);
  const owner = textField(input?.owner, 150);
  const follow_up = textField(input?.follow_up, 10);
  if (follow_up && (!/^\d{4}-\d{2}-\d{2}$/.test(follow_up) || !Number.isFinite(Date.parse(follow_up)) || new Date(follow_up).toISOString().slice(0,10) !== follow_up)) throw fail('วันติดตามไม่ถูกต้อง');
  if (complete && (!recommendation || !summary || (recommendation !== 'CONTINUE' && (!owner || !follow_up)))) throw fail('ระบุข้อสรุป เหตุผล และผู้รับผิดชอบกับวันติดตามหากต้องดำเนินการต่อ');
  return {scores, recommendation, summary, owner, follow_up};
}

export async function supplierReviewApi(request, env, user, readBody) {
  const url = new URL(request.url);
  const year = reviewYear(url.searchParams.get('year'));
  const id = url.searchParams.get('supplier_id');
  const admin = user.role === 'admin';
  if (!id && request.method === 'GET') return overview(env,year,admin);
  if (!id || id.length > 120) throw fail('กรุณาเลือก Supplier');
  const db = env.DB;
  const select = () => db.prepare('SELECT * FROM supplier_reviews WHERE review_year=? AND supplier_id=?').bind(year,id).first();
  const row = await select();
  const supplier = await db.prepare('SELECT name FROM suppliers WHERE supplier_id=? AND is_placeholder=0').bind(id).first();
  if (!row && !supplier) throw fail('ไม่พบ Supplier',404);
  const {results: attachments} = await db.prepare(
    'SELECT criterion,file_name FROM supplier_review_files WHERE review_year=? AND supplier_id=?'
  ).bind(year,id).all();
  if (request.method === 'GET') {
    const review = publicReview(row,admin);
    return {year, supplier_id:id, supplier_name:review?.supplier_name || supplier.name, review, attachments:admin ? attachments : attachments.filter(file=>file.criterion!=='commercial').map(({criterion})=>({criterion})),
      metrics: review?.metrics || await deliveryMetrics(env,id,year),
      shelf_life: await supplierShelfLife(env,year,id),
      can_edit: !row || (row.status === 'DRAFT' && (row.created_by === user.username || user.role === 'admin'))};
  }
  if (request.method !== 'PUT') throw fail('Method not allowed',405);
  const body = await readBody(request);
  const action = body.action;
  if (!['save','submit','approve','return'].includes(action)) throw fail('ไม่รู้จักคำสั่ง');
  if (['approve','return'].includes(action) && user.role !== 'admin') throw fail('เฉพาะ Admin ทำรายการนี้ได้',403);
  const current = row?.status || 'DRAFT';
  const editing = action === 'save' || action === 'submit';
  if (editing && row && row.created_by !== user.username && user.role !== 'admin') throw fail('เฉพาะผู้สร้างหรือ Admin แก้ไขแบบประเมินได้',403);
  if (current !== (editing ? 'DRAFT' : 'SUBMITTED') || body.revision !== (row?.revision || 0)) throw fail('ข้อมูลเปลี่ยนแล้ว กรุณาเปิดใบประเมินใหม่',409);
  const approval = action === 'approve';
  if (!admin && (Object.hasOwn(body.form?.scores || {},'commercial') || Object.hasOwn(body.attachments || {},'commercial'))) {
    throw fail('เฉพาะ Admin แก้ไขคะแนนและหลักฐานด้านราคาได้',403);
  }
  const fileChanges = editing || approval ? cleanFiles(body.attachments) : new Map();
  if (approval && [...fileChanges.keys()].some(key=>key !== 'commercial')) throw fail('แก้ไขได้เฉพาะหลักฐานด้านราคาขณะอนุมัติ');

  const files = new Set(attachments.map(file=>file.criterion));
  for (const [key,file] of fileChanges) {
    if (file) files.add(key);
    else files.delete(key);
  }
  const previousForm = row ? JSON.parse(row.form_json) : {};
  let input = editing ? body.form : previousForm;
  if (approval && Object.hasOwn(body.form?.scores || {},'commercial')) {
    input = {...previousForm,scores:{...previousForm.scores,commercial:body.form.scores.commercial}};
  }
  if (editing && !admin) {
    const scores = {...input?.scores,commercial:previousForm.scores?.commercial};
    // Staff can submit new operational evidence without receiving back private text or links.
    for (const key of ['delivery','quality','service']) {
      const previous = previousForm.scores?.[key];
      scores[key] = {...scores[key],note:scores[key]?.note || previous?.note,link:scores[key]?.link || previous?.link};
    }
    input = {...input,scores,summary:input?.summary || previousForm.summary,
      owner:input?.owner || previousForm.owner,follow_up:input?.follow_up || previousForm.follow_up};
  }
  const form = cleanForm(input,action === 'submit' || approval,files,admin);
  const status = {save:'DRAFT',submit:'SUBMITTED',approve:'APPROVED',return:'DRAFT'}[action];
  const metrics = ['submit','approve'].includes(action) ? await deliveryMetrics(env,id,year) : null;
  const manualDelivery = form.scores.delivery;
  if (metrics?.otif === null && (manualDelivery.score === null || (!manualDelivery.note && !manualDelivery.link && !files.has('delivery')))) {
    throw fail('ข้อมูล PO ไม่พอ กรุณากรอกคะแนนส่งมอบพร้อมหลักฐานที่ตรวจสอบได้');
  }
  const score = metrics && form.scores.commercial.score !== null ? Math.round(Object.entries(REVIEW_CRITERIA).reduce((sum,[key,weight]) => {
    const value = key === 'delivery' ? metrics.otif ?? manualDelivery.score : form.scores[key].score;
    return sum + value * weight;
  },0))/100 : null;
  // Save the evidence the approver actually reviewed. If receipts changed, send it back for review.
  if (action === 'approve') {
    const {as_of: oldDate, ...previous} = JSON.parse(row.metrics_json);
    const {as_of: newDate, ...latest} = metrics;
    if (JSON.stringify(previous) !== JSON.stringify(latest)) throw fail('ข้อมูลการส่งมอบเปลี่ยนแล้ว กรุณาส่งกลับเพื่อทบทวนและส่งใหม่',409);
  }
  const snapshot = metrics ? JSON.stringify(metrics) : null;
  if (snapshot && new TextEncoder().encode(snapshot).length > 1000000) throw fail('ข้อมูลหลักฐาน PO ของผู้ขายรายนี้มากเกินกว่าที่จะบันทึกในใบเดียว');
  const reviewNote = action === 'return' ? textField(body.note,2500) : row?.review_note || '';
  if (action === 'return' && !reviewNote) throw fail('กรุณาระบุเหตุผลที่ส่งกลับ');
  const stamp = new Date().toISOString();
  const formJson = JSON.stringify(form);
  const write = row ? db.prepare(`
    UPDATE supplier_reviews
    SET status=?, revision=revision+1, form_json=?, metrics_json=?, final_score=?, review_note=?,updated_at=?,
        submitted_by=?,submitted_at=?,approved_by=?,approved_at=?
    WHERE review_year=? AND supplier_id=? AND revision=? AND status=?
  `).bind(status,formJson,snapshot,score,reviewNote,stamp,
    action === 'submit' ? user.username : row.submitted_by,
    action === 'submit' ? stamp : row.submitted_at,
    action === 'approve' ? user.username : null,action === 'approve' ? stamp : null,
    year,id,row.revision,current) : db.prepare(`
    INSERT INTO supplier_reviews(supplier_id,review_year,supplier_name,status,form_json,metrics_json,final_score,created_by,updated_at,submitted_by,submitted_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(review_year,supplier_id) DO NOTHING
  `).bind(id,year,supplier.name,status,formJson,snapshot,score,user.username,stamp,
    action === 'submit' ? user.username : null,action === 'submit' ? stamp : null);
  const operationId = crypto.randomUUID();
  // Guard the file mutations and audit against a stale review revision in the same batch.
  const statements = [
    write,
    db.prepare('INSERT INTO workflow_guards(operation_id,ok) VALUES(?,changes()=1)').bind(operationId),
  ];
  for (const [key,file] of fileChanges) {
    statements.push(file ? db.prepare(`
      INSERT INTO supplier_review_files(review_year,supplier_id,criterion,file_name,file_type,file_base64)
      VALUES(?,?,?,?,?,?) ON CONFLICT(review_year,supplier_id,criterion) DO UPDATE
      SET file_name=excluded.file_name,file_type=excluded.file_type,file_base64=excluded.file_base64
    `).bind(year,id,key,file.name,file.type,file.content) : db.prepare(
      'DELETE FROM supplier_review_files WHERE review_year=? AND supplier_id=? AND criterion=?'
    ).bind(year,id,key));
  }
  statements.push(db.prepare(`
    INSERT INTO audit_logs(audit_id,timestamp,username,action,target_type,target_id,result,details)
    VALUES(?,?,?,?,'supplier_review',?,'SUCCESS',?)
  `).bind(operationId,stamp,user.username,'SUPPLIER_REVIEW_'+action.toUpperCase(),`${year}/${id}`,
    JSON.stringify({status,score,attachment_changes:[...fileChanges.keys()]})));
  statements.push(db.prepare('DELETE FROM workflow_guards WHERE operation_id=?').bind(operationId));
  try {
    await db.batch(statements);
  } catch (error) {
    if (/CHECK constraint failed: ok/.test(String(error))) throw fail('ข้อมูลเปลี่ยนแล้ว กรุณาเปิดใบประเมินใหม่',409);
    throw error;
  }
  return {ok:true, review:publicReview(await select(),admin)};
}
