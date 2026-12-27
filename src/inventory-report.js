import {exportWorkbook} from './export-xlsx.js';

const columns = [
 ['reagent_name','สินค้า'],['machine','เครื่อง'],['supplier','Supplier'],['lot','Lot'],
 ['expiry_date','วันหมดอายุ'],['quantity','จำนวนคงเหลือ'],['unit','หน่วย'],
 ['status','สถานะ'],['unit_price','ราคาต้นทุนต่อหน่วย'],['stock_value','มูลค่าคงเหลือ'],
];
const statusLabels = {OUT_OF_STOCK:'หมดสต๊อก',EXPIRED:'หมดอายุ',NEAR:'ใกล้หมดอายุ 90 วัน',OK:'ปกติ'};
export async function inventoryReport(env,user,params) {
 const admin=user.role==='admin';
 const q=(params.get('q') || '').trim().toLocaleLowerCase();
 const machine=params.get('machine') || '';
 const supplier=params.get('supplier') || '';
 const status=params.get('status') || '';
 if (!['','EXPIRED','NEAR','OK','OUT_OF_STOCK'].includes(status)) throw Object.assign(new Error('สถานะไม่ถูกต้อง'),{status:400});
 const {results}=await env.DB.prepare(`
  SELECT s.item_id,COALESCE(i.reagent_name,s.reagent_name) AS reagent_name,
   COALESCE(NULLIF(s.machine,''),i.machine,'') AS machine,s.supplier_id AS supplier_id,
   COALESCE(v.name,'ยังไม่ระบุ Supplier') AS supplier,s.lot AS lot,s.expiry_date AS expiry_date,
   COUNT(*) AS quantity,COALESCE(NULLIF(s.sub_unit,''),i.sub_unit,i.main_unit,'') AS unit,
   COALESCE(i.unit_price,0) AS unit_price
  FROM stock_units s LEFT JOIN items i ON i.item_id=s.item_id
  LEFT JOIN suppliers v ON v.supplier_id=s.supplier_id
  WHERE s.status='IN_STOCK'
  GROUP BY s.item_id,COALESCE(i.reagent_name,s.reagent_name),
   COALESCE(NULLIF(s.machine,''),i.machine,''),s.supplier_id,s.lot,s.expiry_date,
   COALESCE(NULLIF(s.sub_unit,''),i.sub_unit,i.main_unit,'')
  UNION ALL
  SELECT i.item_id,i.reagent_name,COALESCE(i.machine,''),i.supplier_id,
   COALESCE(v.name,'ยังไม่ระบุ Supplier'),'','',0,
   CASE WHEN i.has_sub_unit=0 THEN i.main_unit ELSE COALESCE(NULLIF(i.sub_unit,''),i.main_unit) END,
   COALESCE(i.unit_price,0)
  FROM items i LEFT JOIN suppliers v ON v.supplier_id=i.supplier_id
  WHERE i.is_deleted=0 AND NOT EXISTS(
   SELECT 1 FROM stock_units s WHERE s.item_id=i.item_id AND s.status='IN_STOCK'
  )
  ORDER BY reagent_name,expiry_date,lot,supplier_id
 `).all();
 const asOf=new Date().toISOString();
 const today=new Date(Date.now()+7*3600000).toISOString().slice(0,10);
 const all=results.map(row=>{
  const days=Math.round((Date.parse(row.expiry_date)-Date.parse(today))/86400000);
  const stockValue=Math.round(Number(row.unit_price)*Number(row.quantity)*100)/100;
  const {unit_price,...safe}=row;
  return {...safe,status:Number(row.quantity)===0?'OUT_OF_STOCK':days<0?'EXPIRED':days<90?'NEAR':'OK',...(admin?{unit_price,stock_value:stockValue}:{})};
 });
 const rows=all.filter(row=>(!machine||row.machine===machine) &&
  (!supplier||(row.supplier_id || 'UNASSIGNED')===supplier) &&
  (!status||row.status===status) &&
  (!q||[row.reagent_name,row.machine,row.supplier,row.lot].some(value=>String(value || '').toLocaleLowerCase().includes(q))));
 const units=new Map();
 for(const row of rows)units.set(row.unit,(units.get(row.unit)||0)+Number(row.quantity));
 const summary={
  items:new Set(rows.map(row=>row.item_id)).size,lots:rows.filter(row=>Number(row.quantity)>0).length,
  quantities:[...units].map(([unit,quantity])=>({unit,quantity})),
  ...(admin?{stock_value:Math.round(rows.reduce((sum,row)=>sum+row.stock_value,0)*100)/100}:{}),
 };
 if(params.get('format')==='xlsx') {
  const selectedColumns=columns.filter(([key])=>admin||!['unit_price','stock_value'].includes(key));
  const reportRows=rows.map(row=>Object.fromEntries(selectedColumns.map(([key,label])=>[
   label,key==='status'?statusLabels[row.status]:row[key] ?? '',
  ])));
  const metadata=[
   {รายการ:'ข้อมูล ณ เวลา UTC',ค่า:asOf},
   {รายการ:'เครื่อง',ค่า:machine||'ทั้งหมด'},
   {รายการ:'Supplier',ค่า:all.find(row=>(row.supplier_id||'UNASSIGNED')===supplier)?.supplier || 'ทั้งหมด'},
   {รายการ:'สถานะ',ค่า:statusLabels[status]||'ทั้งหมด'},
   {รายการ:'ค้นหา',ค่า:q},
   {รายการ:'จำนวนสินค้า',ค่า:summary.items},
   ...summary.quantities.map(row=>({รายการ:'จำนวนคงเหลือ ('+row.unit+')',ค่า:row.quantity})),
   ...(admin?[{รายการ:'มูลค่าคงเหลือประมาณจากต้นทุนปัจจุบัน',ค่า:summary.stock_value}]:[]),
  ];
  return new Response(exportWorkbook({'สินค้าคงเหลือ':reportRows,'ข้อมูลรายงาน':metadata}),{headers:{
   'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
   'content-disposition':`attachment; filename="inventory_${today}.xlsx"`,
   'cache-control':'no-store',
  }});
 }
 return {
  as_of:asOf,rows,summary,can_view_prices:admin,
  machines:[...new Set(all.map(row=>row.machine).filter(Boolean))],
  suppliers:[...new Map(all.map(row=>[row.supplier_id || 'UNASSIGNED',row.supplier])).entries()]
   .map(([supplier_id,name])=>({supplier_id,name})),
 };
}
