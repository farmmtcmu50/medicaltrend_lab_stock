const DAY = 86400000;

export function shelfLifeGrade(days) {
  if (!Number.isFinite(days)) return null;
  return days >= 180 ? 'A' : days >= 120 ? 'B' : 'C';
}

export function receiptShelfLife(expiry,received) {
  const valid = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number(value.slice(0,4))>=1900 && Number(value.slice(0,4))<=2199 &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
  if (!valid(expiry) || !valid(received)) return {days:null,grade:null,date_issue:'วันที่ไม่ถูกต้องหรือปีไม่อยู่ในช่วง ค.ศ. 1900–2199'};
  const days = Math.round((Date.parse(expiry)-Date.parse(received))/DAY);
  return {days,grade:shelfLifeGrade(days),date_issue:null};
}

export function summarizeShelfLife(rows) {
  const valid = rows.filter(row=>Number.isFinite(row.days));
  const average = valid.length ? valid.reduce((sum,row)=>sum+row.days,0)/valid.length : null;
  return {
    samples:valid.length, unknown:rows.length-valid.length,
    average_days:average, grade:shelfLifeGrade(average),
    grades:Object.fromEntries(['A','B','C'].map(grade=>[grade,valid.filter(row=>row.grade===grade).length])),
  };
}

export async function supplierShelfLife(env,year,supplierId=null) {
  const rows = await shelfLifeRows(env,`${year}-01-01`,`${year}-12-31`,supplierId);
  return {year,...groupShelfLife(rows)};
}

async function shelfLifeRows(env,start,end,supplierId=null) {
  // Original receipt snapshots keep this evidence stable after stock use and supplier changes.
  const from = new Date(Date.parse(start)-7*3600000).toISOString();
  const to = new Date(Date.parse(end)+DAY-7*3600000).toISOString();
  const {results} = await env.DB.prepare(`
    SELECT o.operation_id,o.item_id,date(o.created_at,'+7 hours') AS received_date,
      json_extract(o.response_json,'$.labels[0].item.supplier_id') AS supplier_id,
      COALESCE(json_extract(o.response_json,'$.labels[0].item.supplier'),v.name,'ยังไม่ระบุ Supplier') AS supplier_name,
      json_extract(o.response_json,'$.item_name') AS item_name,
      json_extract(o.response_json,'$.labels[0].lot') AS lot,
      json_extract(o.response_json,'$.labels[0].expiry') AS expiry_date,
      json_extract(o.response_json,'$.total_sub') AS quantity,
      json_extract(o.response_json,'$.unit') AS unit,
      p.pr_no,po.po_no
    FROM stock_operations o
    LEFT JOIN suppliers v ON v.supplier_id=json_extract(o.response_json,'$.labels[0].item.supplier_id')
    LEFT JOIN purchase_requisition_items l ON l.line_id=o.pr_line_id
    LEFT JOIN purchase_requisitions p ON p.pr_id=l.pr_id
    LEFT JOIN pr_purchase_orders po ON po.pr_id=p.pr_id
    WHERE o.kind='RECEIVE' AND o.reversed_by='' AND o.created_at>=? AND o.created_at<?
      AND json_valid(o.response_json)
      AND (? IS NULL OR json_extract(o.response_json,'$.labels[0].item.supplier_id')=?)
    ORDER BY o.created_at DESC,o.operation_id
  `).bind(from,to,supplierId,supplierId).all();
  return results.map(row=>({...row,...receiptShelfLife(row.expiry_date,row.received_date)}));
}
function groupShelfLife(rows) {
  const suppliers = new Map();
  for (const row of rows) {
    if (!suppliers.has(row.supplier_id)) suppliers.set(row.supplier_id,[]);
    suppliers.get(row.supplier_id).push(row);
  }
  const bySupplier = Object.fromEntries([...suppliers].map(([id,receipts])=>[id,summarizeShelfLife(receipts)]));
  const items = new Map();
  for (const row of rows) {
    if (!items.has(row.item_id)) items.set(row.item_id,[]);
    items.get(row.item_id).push(row);
  }
  return {
    summary:summarizeShelfLife(rows), suppliers:bySupplier,
    items:[...items].map(([item_id,receipts])=>({
      item_id,item_name:receipts[0].item_name,...summarizeShelfLife(receipts),
    })),
    rows,
  };
}

export async function shelfLifeReport(env,params) {
  const today = new Date(Date.now()+7*3600000).toISOString().slice(0,10);
  const start = params.get('from') || today.slice(0,8)+'01';
  const end = params.get('to') || today;
  const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
  if (!valid(start) || !valid(end) || start>end) throw Object.assign(new Error('ช่วงวันที่รับเข้าไม่ถูกต้อง'),{status:400});
  const grade = params.get('grade') || '';
  if (!['','A','B','C','UNKNOWN'].includes(grade)) throw Object.assign(new Error('เกรดไม่ถูกต้อง'),{status:400});
  const supplier = params.get('supplier') || '';
  const query = (params.get('q') || '').trim().toLocaleLowerCase();
  const all = await shelfLifeRows(env,start,end);
  const rows = all.filter(row=>
    (!supplier || (row.supplier_id || 'UNKNOWN')===supplier) &&
    (!grade || (row.grade || 'UNKNOWN')===grade) &&
    (!query || [row.item_name,row.lot,row.po_no,row.pr_no,row.supplier_name].some(value=>
      String(value || '').toLocaleLowerCase().includes(query)))
  );
  const grouped = groupShelfLife(rows);
  const names = new Map(all.map(row=>[row.supplier_id || 'UNKNOWN',row.supplier_name]));
  return {
    from:start,to:end,summary:grouped.summary,items:grouped.items,rows,
    supplier_options:[...names].map(([supplier_id,name])=>({supplier_id,name})),
    suppliers:Object.entries(grouped.suppliers).map(([id,summary])=>({
      supplier_id:id,supplier_name:names.get(id==='null'?'UNKNOWN':id) || 'ยังไม่ระบุ Supplier',...summary,
    })),
  };
}
