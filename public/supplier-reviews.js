const criteria = [
  ['delivery','การส่งมอบ',35], ['quality','คุณภาพสินค้า',30],
  ['commercial','ราคาและเงื่อนไขการค้า',20], ['service','บริการและการแก้ปัญหา',15],
];
const statusLabels = {DRAFT:'ร่าง',SUBMITTED:'รออนุมัติ',APPROVED:'อนุมัติแล้ว'};
const recommendations = {CONTINUE:'ใช้ต่อ',MONITOR:'ใช้ต่อโดยติดตามการปรับปรุง',REVIEW:'ทบทวนการใช้ผู้ขาย'};
const deliveryLabels = {
  ON_TIME:'ตรงเวลาและครบ', LATE:'รับครบเกินกำหนด', OUTSTANDING:'เลยกำหนดและยังรับไม่ครบ',
  NO_DUE_DATE:'ไม่มีวันนัดส่ง', MISSING_HISTORY:'ประวัติรับเข้าไม่ครบ',
  NOT_DUE:'ยังไม่ถึงกำหนด', OTHER_YEAR:'วันนัดอยู่คนละปี',
};
const scoreText = value => value == null ? '—' : Number(value).toLocaleString('th-TH',{maximumFractionDigits:2});
function evidenceUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function createSupplierReviews({state,$,$$,api,esc,formatDateOnly,formatDateTime,toast}) {
  let overview;
  let displayed;
  let listRequest = 0;
  let detailRequest = 0;

  const date = value => value ? esc(formatDateOnly(value)) : '—';
  const requestPath = (year,id) => '/api/supplier-reviews?' + new URLSearchParams({year,...(id ? {supplier_id:id} : {})});

  function bind() {
    const filters = $('#supplierReviewFilters');
    filters.elements.year.value = new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Asia/Bangkok'}).format(new Date());
    filters.addEventListener('submit',event => {event.preventDefault(); refresh();});
    filters.elements.query.addEventListener('input',renderOverview);
    filters.elements.scope.addEventListener('change',renderOverview);
    $('#supplierReviewDialog').addEventListener('close',()=>{ if (!$('#supplierReviewDialog').open) { displayed=null; detailRequest++; } });
  }

  async function refresh() {
    const request = ++listRequest;
    const filters = $('#supplierReviewFilters');
    $('#supplierReviewStatus').textContent = 'กำลังโหลดข้อมูล…';
    overview = null;
    $('#supplierReviewResults').replaceChildren();
    try {
      const result = await api(requestPath(filters.elements.year.value));
      if (request !== listRequest) return;
      overview = result;
      renderOverview();
    } catch (error) {
      if (request === listRequest) $('#supplierReviewStatus').textContent = error.message;
    }
  }

  function renderOverview() {
    if (!overview) return;
    const {year,rows} = overview;
    const filters = $('#supplierReviewFilters');
    const query = filters.elements.query.value.trim().toLocaleLowerCase();
    const targets = rows.filter(row => filters.elements.scope.value === 'all' || row.po_count || row.status || row.shelf_life?.samples || row.shelf_life?.unknown);
    const visible = targets.filter(row => row.name.toLocaleLowerCase().includes(query));
    const count = status => targets.filter(row => row.status === status).length;
    $('#supplierReviewStatus').textContent = `ปี ${year} · แสดง ${visible.length} จาก ${targets.length} ผู้ขาย · ยังไม่เริ่ม ${count(null)} · ร่าง ${count('DRAFT')} · รออนุมัติ ${count('SUBMITTED')} · อนุมัติแล้ว ${count('APPROVED')}`;
    $('#supplierReviewResults').innerHTML = visible.map(row => `
      <article class="supplier-review-card${['SUBMITTED','APPROVED'].includes(row.status) ? ' is-evaluated' : ''}">
        <h3>${esc(row.name)}</h3>
        <p>${statusLabels[row.status] || 'ยังไม่เริ่ม'} · ${row.po_count} PO
        ${row.status === 'APPROVED' && row.final_score != null ? ' · ' + scoreText(row.final_score) + ' / 100' : ''}</p>
        ${row.shelf_life?.samples ? `<p>Shelf life เฉลี่ย <strong>${scoreText(row.shelf_life.average_days)} วัน</strong> · เกรด ${esc(row.shelf_life.grade)}<br>
        A ${row.shelf_life.grades.A} · B ${row.shelf_life.grades.B} · C ${row.shelf_life.grades.C} · ${row.shelf_life.samples} ครั้งรับ</p>` : '<p>Shelf life — ยังไม่มีข้อมูลรับเข้าที่คำนวณได้</p>'}
        <button type="button" data-review-supplier="${esc(row.supplier_id)}">${row.status ? 'เปิดใบประเมิน' : 'เริ่มประเมิน'}</button>
      </article>`).join('') || '<p>ไม่พบ Supplier ตามตัวกรอง</p>';
    $$('[data-review-supplier]',$('#supplierReviewResults')).forEach(button =>
      button.addEventListener('click',()=>openReview(year,button.dataset.reviewSupplier)));
  }

  async function openReview(year,id) {
    const request = ++detailRequest;
    const dialog = $('#supplierReviewDialog');
    $('#supplierReviewTitle').textContent = 'ใบประเมินผู้ขาย';
    $('#supplierReviewBody').textContent = 'กำลังโหลดข้อมูล…';
    $('#supplierReviewError').textContent = '';
    if (!dialog.open) dialog.showModal();
    try {
      const data = await api(requestPath(year,id));
      if (request !== detailRequest) return;
      displayed = data;
      renderReview(data);
    } catch (error) {
      if (request === detailRequest) $('#supplierReviewError').textContent = error.message;
    }
  }

  function deliveryEvidence(metrics) {
    const {orders,otif,eligible,on_time,no_due_date,missing_history,lead_days,lead_samples,as_of} = metrics;
    return `<section class="panel">
      <h4>หลักฐานจาก PO และประวัติรับเข้า</h4>
      <p>ส่งตรงเวลาและครบ ${on_time} จาก ${eligible} PO · ${otif == null ? 'ข้อมูลไม่พอคำนวณ' : scoreText(otif)+'%'}<br>
      Lead Time เฉลี่ย ${scoreText(lead_days)} วัน จาก ${lead_samples} PO ที่รับครบ<br>
      ไม่มีวันนัด ${no_due_date} PO · ประวัติรับเข้าไม่ครบ ${missing_history} PO · ข้อมูล ณ ${date(as_of)}</p>
      ${orders.length ? `<details class="review-orders"><summary>ดูหลักฐาน ${orders.length} PO</summary>
        <ul>${orders.map(order=>`<li><strong>${esc(order.po_no || order.pr_no)}</strong>${order.po_no ? ' · '+esc(order.pr_no) : ''}<br>
        ออก PO ${date(order.issued_date)} · นัดส่ง ${date(order.expected_date)} · รับครบ ${date(order.received_date)}<br>
        ${esc(deliveryLabels[order.result])}</li>`).join('')}</ul></details>` : '<p>ไม่พบ PO ในรอบประเมิน</p>'}
    </section>`;
  }

  function shelfLifeEvidence(data) {
    const shelf = data.shelf_life;
    if (!shelf) return '';
    const summary = shelf.summary;
    const gradeText = grade => grade ? `เกรด ${esc(grade)}` : '—';
    return `<section class="panel">
      <h4>Shelf life เมื่อส่งมอบ · ปี ${shelf.year}</h4>
      <p>เฉลี่ย <strong>${scoreText(summary.average_days)} วัน</strong> · ${gradeText(summary.grade)}<br>
      A ${summary.grades.A} · B ${summary.grades.B} · C ${summary.grades.C} · คำนวณได้ ${summary.samples} ครั้งรับ · ไม่ทราบวันหมดอายุ ${summary.unknown} ครั้งรับ</p>
      <p>วันหมดอายุ − วันที่รับจริง (เวลาไทย) · A ≥180 วัน · B 120–179 วัน · C &lt;120 วัน<br>
      เฉลี่ยต่อครั้งรับของสินค้าแต่ละรายการ รวมรับเข้าทั่วไปและจาก PO โดยตัดรายการที่กลับรายการแล้วออก · ข้อมูลตามวันที่รับเข้าของปีที่เลือก</p>
      ${shelf.items.length ? `<details class="review-orders"><summary>ค่าเฉลี่ยแยกตามสินค้า ${shelf.items.length} รายการ</summary>
      <ul>${shelf.items.map(item=>`<li><strong>${esc(item.item_name || item.item_id)}</strong> · ${scoreText(item.average_days)} วัน · ${gradeText(item.grade)}<br>
      ${item.samples} ครั้งรับ · A ${item.grades.A} / B ${item.grades.B} / C ${item.grades.C}</li>`).join('')}</ul></details>` : ''}
      ${shelf.rows.length ? `<details class="review-orders"><summary>ดู Shelf life ทุกครั้งรับ ${shelf.rows.length} รายการ</summary>
      <ul>${shelf.rows.map(row=>`<li><strong>${esc(row.item_name || row.item_id)}</strong> · Lot ${esc(row.lot || '—')}<br>
      รับ ${date(row.received_date)} · หมดอายุ ${date(row.expiry_date)}${row.date_issue ? ` · ${esc(row.date_issue)}` : ''} · ${scoreText(row.days)} วัน · ${gradeText(row.grade)}<br>
      จำนวน ${scoreText(row.quantity)} ${esc(row.unit || '')} · ${esc(row.po_no || row.pr_no || 'รับเข้าทั่วไป')}</li>`).join('')}</ul></details>` : ''}
    </section>`;
  }

  function evidenceFields(key,part={},editable) {
    const link = evidenceUrl(part.link);
    if (!editable) return `<p>คะแนน ${scoreText(part.score)} / 100</p>
      ${part.note ? `<p class="review-note">${esc(part.note)}</p>` : ''}
      ${link ? `<p><a href="${esc(link)}" target="_blank" rel="noopener noreferrer">เปิดลิงก์หลักฐาน</a></p>` : ''}`;
    return `<label>คะแนน 0–100<input name="${key}_score" type="number" min="0" max="100" step="0.01" value="${esc(part.score ?? '')}"></label>
      <label>หลักฐาน / เลขที่เอกสาร / เหตุการณ์<textarea name="${key}_note" maxlength="2500">${esc(part.note || '')}</textarea></label>
      <label>ลิงก์หลักฐาน<input name="${key}_link" type="url" maxlength="2000" value="${esc(part.link || '')}"></label>`;
  }

  function attachmentFields(data,key,editable) {
    const file = (data.attachments || []).find(attachment=>attachment.criterion === key);
    const params = new URLSearchParams({year:data.year,supplier_id:data.supplier_id,criterion:key});
    const link = file?.file_name ? `<p>ไฟล์หลักฐาน <a href="${esc(location.origin+'/api/supplier-reviews/file?'+params)}">${esc(file.file_name)}</a></p>` : file ? '<p>แนบหลักฐานไว้แล้ว</p>' : '';
    if (!editable) return link;
    return `${link}
      <label>${file ? 'เลือกไฟล์ใหม่เพื่อแทนไฟล์เดิม' : 'แนบไฟล์หลักฐาน'}
        <input name="${key}_file" type="file" accept="application/pdf,image/png,image/jpeg,image/webp">
        <small class="field-note">PDF, PNG, JPG หรือ WebP · 1 ไฟล์ต่อเกณฑ์ · ไม่เกิน 1 MB</small>
      </label>
      ${file ? `<label class="review-remove-file"><input name="${key}_remove_file" type="checkbox"> ลบไฟล์เดิมเมื่อบันทึก</label>` : ''}`;
  }

  function reviewContent(data,editable,reviewing=false) {
    const {metrics,review} = data;
    const form = review?.form || {};
    const admin = state.user?.role === 'admin';
    const sections = criteria.filter(([key])=>admin || key !== 'commercial').map(([key,label,weight]) => {
      const editCriterion = editable || (reviewing && key === 'commercial');
      return `<section class="panel stack"><h4>${label} · ${weight}%</h4>
      ${key === 'delivery' && metrics.otif != null
        ? `<p>คะแนนจาก PO ${scoreText(metrics.otif)} / 100</p>`
        : (key === 'delivery' ? '<p>ใช้หลักฐานการส่งมอบที่ตรวจสอบได้ หากยังไม่มีให้บันทึกร่าง</p>' : '') + evidenceFields(key,form.scores?.[key],editCriterion)}
      ${form.scores?.[key]?.has_evidence ? '<p>บันทึกข้อความหรือลิงก์หลักฐานไว้แล้ว</p>' : ''}
      ${attachmentFields(data,key,editCriterion)}</section>`;
    }).join('');
    const outcome = editable ? `
      <label>ข้อสรุป<select name="recommendation"><option value="">เลือกข้อสรุป</option>${Object.entries(recommendations).map(([key,label])=>`<option value="${key}"${key===form.recommendation?' selected':''}>${label}</option>`).join('')}</select></label>
      ${form.has_summary ? '<p>บันทึกเหตุผลไว้แล้ว กรอกใหม่หากต้องการแก้ไข</p>' : ''}
      <label>เหตุผล / แผนปรับปรุง<textarea name="summary" maxlength="4000">${esc(form.summary || '')}</textarea></label>
      <label>ผู้รับผิดชอบติดตาม<input name="owner" maxlength="150" value="${esc(form.owner || '')}"></label>
      <label>กำหนดติดตาม<input name="follow_up" type="date" value="${esc(form.follow_up || '')}"></label>` :
      `<p>${recommendations[form.recommendation] || '—'}</p><p class="review-note">${esc(form.summary || '')}</p>
       <p>ผู้รับผิดชอบ ${esc(form.owner || '—')} · กำหนดติดตาม ${date(form.follow_up)}</p>`;
    return `<p><strong>${statusLabels[review?.status] || 'ร่าง'}</strong>${review?.final_score != null ? ' · คะแนนรวม '+scoreText(review.final_score)+' / 100' : ''}</p>
      ${review?.submitted_at ? `<p>ส่งทบทวนโดย ${esc(review.submitted_by)} · ${esc(formatDateTime(review.submitted_at))}</p>` : ''}
      ${review?.approved_at ? `<p>อนุมัติโดย ${esc(review.approved_by)} · ${esc(formatDateTime(review.approved_at))}</p>` : ''}
      ${review?.was_returned ? '<p>Admin ส่งกลับมาทบทวน</p>' : ''}
      ${review?.review_note ? `<p class="review-note">เหตุผลที่ส่งกลับ ${esc(review.review_note)}</p>` : ''}
      ${deliveryEvidence(metrics)}${shelfLifeEvidence(data)}<div class="supplier-review-grid">${sections}</div>
      <section class="panel stack"><h4>ข้อสรุปการประเมิน</h4>${outcome}</section>`;
  }

  function renderReview(data) {
    const {review,can_edit:editable} = data;
    const admin = state.user?.role === 'admin';
    const reviewing = admin && review?.status === 'SUBMITTED';
    const printable = admin && review?.status === 'APPROVED';
    $('#supplierReviewTitle').textContent = `${data.supplier_name} · ปี ${data.year}`;
    const host = $('#supplierReviewBody');
    host.innerHTML = `<form id="annualReviewForm">${reviewContent(data,editable,reviewing)}
      ${reviewing ? '<label>เหตุผลเมื่อส่งกลับ<textarea name="return_note" maxlength="2500"></textarea></label>' : ''}
      <div class="button-row end">
      ${editable ? '<button name="action" value="save">บันทึกร่าง</button><button class="primary" name="action" value="submit">ส่งให้ Admin ทบทวน</button>' : ''}
      ${reviewing ? '<button name="action" value="return">ส่งกลับแก้ไข</button><button class="primary" name="action" value="approve">อนุมัติ</button>' : ''}
      ${printable ? '<button type="button" id="printSupplierReview" class="primary">พิมพ์ / Save PDF</button>' : ''}
      </div></form>`;
    $('#annualReviewForm').addEventListener('submit',event=>{
      event.preventDefault();
      const action = event.submitter?.value;
      if (action) saveReview(data,event.currentTarget,action);
    });
    if (printable) $('#printSupplierReview').addEventListener('click',()=>printReview(data));
  }

  async function saveReview(data,form,action) {
    const inputs = new FormData(form);
    const buttonList = $$('button',form);
    buttonList.forEach(button=>button.disabled=true);
    $('#supplierReviewError').textContent = '';
    const scores = Object.fromEntries(criteria.filter(([key])=>inputs.has(key+'_score')).map(([key])=>{
      const value = inputs.get(key+'_score');
      return [key,{score:value == null || value === '' ? null : Number(value), note:inputs.get(key+'_note'),link:inputs.get(key+'_link')}];
    }));
    try {
      const attachments = {};
      if (action !== 'return') {
        for (const [key,label] of criteria) {
          const field = form.elements.namedItem(key+'_file');
          const file = field?.files[0];
          if (file) {
            if (!file.size || file.size > 1048576) throw new Error(label+' ต้องแนบไฟล์ขนาดไม่เกิน 1 MB');
            const base64 = (await new Promise((resolve,reject)=>{
              const reader = new FileReader();
              reader.onload = ()=>resolve(String(reader.result).split(',')[1]);
              reader.onerror = ()=>reject(new Error('อ่านไฟล์หลักฐานไม่สำเร็จ'));
              reader.readAsDataURL(file);
            }));
            attachments[key] = {name:file.name,type:file.type,base64};
          } else if (inputs.has(key+'_remove_file')) {
            attachments[key] = null;
          }
        }
      }
      await api(requestPath(data.year,data.supplier_id),{method:'PUT',body:{
        action, revision:data.review?.revision || 0, note:inputs.get('return_note'), attachments,
        form:{scores,recommendation:inputs.get('recommendation'),summary:inputs.get('summary'),owner:inputs.get('owner'),follow_up:inputs.get('follow_up')},
      }});
      if (displayed === data) await openReview(data.year,data.supplier_id);
      refresh();
      toast('บันทึกผลประเมินแล้ว');
    } catch (error) {
      if (displayed === data) $('#supplierReviewError').textContent = error.message;
    } finally { buttonList.forEach(button=>button.disabled=false); }
  }

  function printReview(data) {
    const win = window.open('','_blank');
    if (!win) {toast('กรุณาอนุญาตให้เปิดหน้าต่างพิมพ์',true);return;}
    win.document.write(`<!doctype html><html lang="th"><meta charset="utf-8">
      <title>ประเมินผู้ขาย ${esc(data.supplier_name)} ${data.year}</title>
      <style>body{font:14px system-ui;color:#182334;max-width:900px;margin:24px auto;padding:0 16px;overflow-wrap:anywhere}h4{margin:0}.panel{border:1px solid #dde5ef;padding:10px;margin:10px 0;break-inside:avoid}.review-note{white-space:pre-wrap}li{margin-bottom:6px;break-inside:avoid}.review-orders{break-inside:auto}.panel:has(.review-orders){break-inside:auto}@page{size:A4;margin:14mm}@media print{body{margin:0;padding:0}button{display:none}}</style>
      <body><button onclick="window.print()">พิมพ์ / Save PDF</button><p>${esc(state.branding.lab_name)}</p>
      <h1>ผลประเมินผู้ขายประจำปี ${data.year}</h1><h2>${esc(data.supplier_name)}</h2>${reviewContent(data,false)}</body></html>`);
    win.document.close();
    win.document.querySelectorAll('details').forEach(details=>details.open=true);
    win.focus();
  }

  return {bind,refresh};
}
