const DAY = 86400000;

export function shelfLifeGrade(days) {
  if (!Number.isFinite(days)) return null;
  return days >= 180 ? 'A' : days >= 120 ? 'B' : 'C';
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
  // Receive operations preserve the original expiry and supplier in their label snapshot.
  // Later consumption, lot edits and product supplier changes must not rewrite this evidence.
  const from = new Date(Date.UTC(year,0,1)-7*3600000).toISOString();
  const to = new Date(Date.UTC(year+1,0,1)-7*3600000).toISOString();
  const {results} = await env.DB.prepare(`
    SELECT o.operation_id,o.item_id,date(o.created_at,'+7 hours') AS received_date,
      json_extract(o.response_json,'$.labels[0].item.supplier_id') AS supplier_id,
      json_extract(o.response_json,'$.item_name') AS item_name,
      json_extract(o.response_json,'$.labels[0].lot') AS lot,
      json_extract(o.response_json,'$.labels[0].expiry') AS expiry_date,
      json_extract(o.response_json,'$.total_sub') AS quantity,
      json_extract(o.response_json,'$.unit') AS unit,
      p.pr_no,po.po_no
    FROM stock_operations o
    LEFT JOIN purchase_requisition_items l ON l.line_id=o.pr_line_id
    LEFT JOIN purchase_requisitions p ON p.pr_id=l.pr_id
    LEFT JOIN pr_purchase_orders po ON po.pr_id=p.pr_id
    WHERE o.kind='RECEIVE' AND o.reversed_by='' AND o.created_at>=? AND o.created_at<?
      AND json_valid(o.response_json)
      AND (? IS NULL OR json_extract(o.response_json,'$.labels[0].item.supplier_id')=?)
    ORDER BY o.created_at DESC,o.operation_id
  `).bind(from,to,supplierId,supplierId).all();
  const rows = results.map(row=>{
    const expiry = row.expiry_date;
    const valid = typeof expiry==='string' && /^\d{4}-\d{2}-\d{2}$/.test(expiry) &&
      Number.isFinite(Date.parse(expiry)) && new Date(expiry).toISOString().slice(0,10)===expiry;
    const days = valid ? Math.round((Date.parse(expiry)-Date.parse(row.received_date))/DAY) : null;
    return {...row,days,grade:shelfLifeGrade(days)};
  });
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
    year, summary:summarizeShelfLife(rows), suppliers:bySupplier,
    items:[...items].map(([item_id,receipts])=>({
      item_id,item_name:receipts[0].item_name,...summarizeShelfLife(receipts),
    })),
    rows,
  };
}
