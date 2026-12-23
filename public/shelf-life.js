export function createShelfLifeReport({$,$$,api,esc,renderTable,state,formatDateOnly}) {
  let requestId=0;
  let displayed=null;
  const number=value=>value==null?'—':Number(value).toLocaleString('th-TH',{maximumFractionDigits:1});
  const date=value=>value?esc(formatDateOnly(value)):'—';
  const grade=value=>value?esc(value):'—';

  function bind() {
    const today=new Date(Date.now()+7*3600000).toISOString().slice(0,10);
    const form=$('#shelfLifeFilters');
    form.elements.from.value=today.slice(0,8)+'01';
    form.elements.to.value=today;
    form.addEventListener('submit',event=>{event.preventDefault();refresh();});
    $('#printShelfLifeBtn').addEventListener('click',print);
  }

  async function refresh() {
    const request=++requestId;
    const form=$('#shelfLifeFilters');
    const params=new URLSearchParams(new FormData(form));
    displayed=null;
    $('#shelfLifeReport').hidden=true;
    $('#printShelfLifeBtn').disabled=true;
    $('#shelfLifeStatus').textContent='กำลังโหลด Shelf life…';
    try {
      const data=await api('/api/reports/shelf-life?'+params);
      if(request!==requestId)return;
      displayed={data,filters:Object.fromEntries(params)};
      const selected=params.get('supplier');
      const options=data.supplier_options.slice();
      if(selected && !options.some(option=>option.supplier_id===selected)) {
        options.push({supplier_id:selected,name:form.elements.supplier.selectedOptions[0]?.textContent || selected});
      }
      form.elements.supplier.innerHTML='<option value="">ทุก Supplier</option>'+options.map(option=>
        `<option value="${esc(option.supplier_id)}">${esc(option.name)}</option>`).join('');
      form.elements.supplier.value=selected;
      render(data);
      $('#shelfLifeStatus').textContent=`รับระหว่าง ${formatDateOnly(data.from)} ถึง ${formatDateOnly(data.to)} · ${data.rows.length} ครั้งรับตามตัวกรอง`;
      $('#shelfLifeReport').hidden=false;
      $('#printShelfLifeBtn').disabled=false;
    } catch(error) {
      if(request===requestId)$('#shelfLifeStatus').textContent=error.message;
    }
  }

  function render(data) {
    const summary=data.summary;
    const cards=[
      ['Shelf life เฉลี่ย',number(summary.average_days)+' วัน'],
      ['เกรดค่าเฉลี่ย',summary.grade || '—'],
      ['A',summary.grades.A+' ครั้งรับ'],['B',summary.grades.B+' ครั้งรับ'],
      ['C',summary.grades.C+' ครั้งรับ'],['ข้อมูลไม่ครบ',summary.unknown+' ครั้งรับ'],
    ];
    $('#shelfLifeSummary').innerHTML=cards.map(([label,value])=>
      `<article><span>${esc(label)}</span><strong>${esc(value)}</strong></article>`).join('');
    const summaryColumns=[
      ['average_days','เฉลี่ย (วัน)'],['grade','เกรดเฉลี่ย'],['samples','ครั้งรับที่คำนวณได้'],
      ['A','A'],['B','B'],['C','C'],['unknown','ข้อมูลไม่ครบ'],
    ];
    const summaryRows=rows=>rows.map(row=>({...row,...row.grades}));
    const format={average_days:number,grade};
    renderTable($('#shelfLifeSuppliersTable'),[['supplier_name','Supplier'],...summaryColumns],summaryRows(data.suppliers),format);
    renderTable($('#shelfLifeItemsTable'),[['item_name','สินค้า'],...summaryColumns],summaryRows(data.items),format);
    renderTable($('#shelfLifeReceiptsTable'),[
      ['received_date','วันที่รับ'],['supplier_name','Supplier'],['item_name','สินค้า'],['lot','Lot'],
      ['expiry_date','หมดอายุ'],['date_issue','ตรวจสอบวันที่'],['days','Shelf life (วัน)'],['grade','เกรด'],
      ['quantity','จำนวน'],['unit','หน่วย'],['pr_no','PR'],['po_no','PO'],
    ],data.rows,{received_date:date,expiry_date:date,days:number,quantity:number,grade});
  }

  function print() {
    if(!displayed)return;
    const {data,filters}=displayed;
    const supplier=data.supplier_options.find(row=>row.supplier_id===filters.supplier)?.name || 'ทั้งหมด';
    const win=window.open('','_blank');
    if(!win){$('#shelfLifeStatus').textContent='กรุณาอนุญาตให้เปิดหน้าต่างพิมพ์';return;}
    const clone=$('#shelfLifeReport').cloneNode(true);
    $$('.mobile-records',clone).forEach(node=>node.remove());
    win.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8">
      <title>รายงาน Shelf life</title><style>
      body{font:12px system-ui;color:#182334;overflow-wrap:anywhere;margin:20px}
      table{width:100%;border-collapse:collapse;margin:8px 0 18px;font-size:10px}
      th,td{border:1px solid #dde5ef;padding:5px;text-align:left}
      .summary-grid{display:flex;flex-wrap:wrap;gap:18px}.summary-grid article{display:grid}
      h1{font-size:22px}h3{font-size:15px}tr{break-inside:avoid}
      @page{size:A4 landscape;margin:12mm}@media print{button{display:none}body{margin:0}}
      </style></head><body><button onclick="window.print()">พิมพ์ / Save PDF</button>
      <p>${esc(state.branding.lab_name)}</p><h1>รายงาน Shelf life</h1>
      <p>วันที่รับ ${date(data.from)} – ${date(data.to)} · Supplier ${esc(supplier)} · เกรด ${esc(filters.grade || 'ทั้งหมด')} · ค้นหา ${esc(filters.q || 'ทั้งหมด')}</p>
      <p>A ≥180 วัน · B 120–179 วัน · C &lt;120 วัน</p>${clone.innerHTML}</body></html>`);
    win.document.close();
    win.focus();
  }

  return {bind,refresh};
}
