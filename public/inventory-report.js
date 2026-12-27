export function createInventoryReport({$,api,esc,renderTable,formatDateOnly,formatDateTime,downloadBlob}) {
 let requestId=0;
 let displayedParams=null;
 const number=value=>Number(value || 0).toLocaleString('th-TH',{maximumFractionDigits:2});
 const statuses={OUT_OF_STOCK:'หมดสต๊อก',EXPIRED:'หมดอายุ',NEAR:'ใกล้หมดอายุ',OK:'ปกติ'};

 function bind() {
  $('#inventoryReportFilters').addEventListener('submit',event=>{event.preventDefault();refresh();});
  $('#downloadInventoryReport').addEventListener('click',download);
 }

 function fillOptions(select,rows,valueKey,labelKey,label,selected) {
  const options=rows.slice();
  if(selected && !options.some(row=>row[valueKey]===selected)) {
   options.push({[valueKey]:selected,[labelKey]:select.selectedOptions[0]?.textContent || selected});
  }
  select.innerHTML=`<option value="">${label}</option>`+options.map(row=>
   `<option value="${esc(row[valueKey])}">${esc(row[labelKey])}</option>`).join('');
  select.value=selected;
 }

 async function refresh() {
  const request=++requestId;
  const form=$('#inventoryReportFilters');
  const params=new URLSearchParams(new FormData(form));
  displayedParams=null;
  $('#downloadInventoryReport').disabled=true;
  $('#inventoryReportStatus').textContent='กำลังโหลดสินค้าคงเหลือ…';
  $('#inventoryReportTable').replaceChildren();
  $('#inventoryReportTableCards').replaceChildren();
  $('#inventoryReportSummary').textContent='';
  try {
   const result=await api('/api/reports/inventory?'+params);
   if(request!==requestId)return;
   displayedParams=result.rows.length?params:null;
   fillOptions(form.elements.machine,result.machines.map(name=>({name})), 'name','name','ทุกเครื่อง',params.get('machine'));
   fillOptions(form.elements.supplier,result.suppliers,'supplier_id','name','ทุก Supplier',params.get('supplier'));
   const columns=[
    ['reagent_name','สินค้า'],['machine','เครื่อง'],['supplier','Supplier'],['lot','Lot'],
    ['expiry_date','หมดอายุ'],['quantity','จำนวนคงเหลือ'],['unit','หน่วย'],['status','สถานะ'],
    ...(result.can_view_prices?[['unit_price','ต้นทุน/หน่วย'],['stock_value','มูลค่าคงเหลือ']]:[]),
   ];
   renderTable($('#inventoryReportTable'),columns,result.rows,{
    quantity:number,expiry_date:value=>value?esc(formatDateOnly(value)):'—',
    status:value=>esc(statuses[value]),unit_price:number,stock_value:number,
   });
   const quantities=result.summary.quantities.map(row=>number(row.quantity)+' '+row.unit).join(' · ');
   $('#inventoryReportSummary').textContent=`${result.summary.items} สินค้า · ${result.summary.lots} รายการ Lot/Supplier · ${quantities || 'ไม่มียอดคงเหลือ'}${result.can_view_prices?' · มูลค่าประมาณ '+number(result.summary.stock_value)+' บาท':''}`;
   $('#inventoryReportStatus').textContent=`ข้อมูล ณ ${formatDateTime(result.as_of)}`;
   $('#downloadInventoryReport').disabled=result.rows.length===0;
  } catch(error) {
   if(request===requestId)$('#inventoryReportStatus').textContent=error.message;
  }
 }

 async function download() {
  if(!displayedParams)return;
  const button=$('#downloadInventoryReport');
  const params=new URLSearchParams(displayedParams);
  params.set('format','xlsx');
  button.disabled=true;
  try {
   const response=await fetch('/api/reports/inventory?'+params);
   if(!response.ok) {
    const error=await response.json().catch(()=>({}));
    throw new Error(error.error || 'ดาวน์โหลดรายงานไม่สำเร็จ');
   }
   if(!response.headers.get('content-type')?.includes('spreadsheetml'))throw new Error('ไฟล์ที่ได้รับไม่ใช่ Excel');
   const blob=await response.blob();
   if(!blob.size)throw new Error('ไฟล์ Excel ว่าง');
   downloadBlob(blob,'inventory_report.xlsx');
  } catch(error) {
   $('#inventoryReportStatus').textContent=error.message;
  } finally {button.disabled=!displayedParams;}
 }
 return {bind,refresh};
}
