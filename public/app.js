const state = {
  user: null,
  items: [],
  machines: [],
  dashboard: [],
  prSuggestionRows: [],
  dashboardCardFilter: "all",
  dashboardView: "stock",
  dashboardDates: {period:"month"},
  stock: [],
  reprintStock: [],
  lotOptions: [],
  reportRows: [],
  reportMeta: null,
  prRows: [],
  prRequests: [],
  editingPrId: "",
  branding: {
    lab_name: "Medical Trend",
    logo_data_url: "/logo-medical-trend.png",
  },
  users: [],
  audits: [],
  lastLabels: [],
  consumeScanTimer: null,
  consumeScanBusy: false,
  stockViewsDirty: new Set(),
};

const dashboardColumns = [
  ["status", "สถานะ"], ["name", "ชื่อ"], ["lot", "Lot"], ["expiry", "Expire"], ["machine", "เครื่อง"],
  ["qty_sub", "จำนวนคงเหลือ"], ["qty_main_display", "จำนวนหลัก"], ["sub_unit", "หน่วย"], ["unit_price", "ราคาย่อย"],
  ["main_unit_price", "ราคาหลัก"], ["stock_value", "มูลค่า Stock"], ["reorder_point_sub", "Safety Stock"],
  ["lead_time_days", "Lead"], ["supplier", "Supplier"],
];
const priceColumnKeys = new Set(["unit_price", "main_unit_price", "stock_value", "total", "total_value"]);

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const workflowUi = {busy:false,consumeBusy:false,operations:[],cursor:null,counts:[],prLines:[],recent:[]};
let bindExecutiveUi,refreshExecutive,supplierReviews,shelfLifeReport,inventoryReport,qualityWorkflow;
boot();

async function boot() {
  const {createExecutiveReport}=await import('/executive.js');
  const executive=createExecutiveReport({state,$,$$,api,formData,todayText,renderTable,money,esc,toast,switchTab,renderInventoryVisual});
  bindExecutiveUi=executive.bindExecutiveUi;refreshExecutive=executive.refreshExecutive;
  const {createSupplierReviews}=await import("/supplier-reviews.js");
  supplierReviews=createSupplierReviews({state,$,$$,api,esc,formatDateOnly,formatDateTime,toast});
  const {createShelfLifeReport}=await import("/shelf-life.js");
  shelfLifeReport=createShelfLifeReport({$,$$,api,esc,renderTable,state,formatDateOnly});
  const {createInventoryReport}=await import("/inventory-report.js");
  inventoryReport=createInventoryReport({$,api,esc,renderTable,formatDateOnly,formatDateTime,downloadBlob});
  const {createQualityWorkflow}=await import('/quality.js');
  qualityWorkflow=createQualityWorkflow({state,$,$$,api,esc,renderTable,stockWrite,toast,refreshStock});
  bindUi();
  try {
    const me = await api("/api/me");
    state.user = me.user;
    state.auth = me.auth;
    showApp();
    await refreshAll();
  } catch (error) {
    if (error.auth === "access") showAccessError(error.message);
    $("#loginView").classList.remove("hidden");
  }
}

function bindUi() {
  bindTableLayout();
  bindWorkspace();
  bindProcurementUi();
  bindExecutiveUi();
  supplierReviews.bind();
  shelfLifeReport.bind();
  inventoryReport.bind();
  qualityWorkflow.bind();
  $("#openInventoryReport").addEventListener("click",()=>switchTab("inventory-report"));
  $$('[data-settings-tab]').forEach(button=>{
    button.addEventListener('click',()=>selectSettingsTab(button.dataset.settingsTab));
    button.addEventListener('keydown',event=>{
      const buttons=settingsTabButtons(),index=buttons.indexOf(button);let next;
      if(event.key==='ArrowRight')next=(index+1)%buttons.length;
      else if(event.key==='ArrowLeft')next=(index-1+buttons.length)%buttons.length;
      else if(event.key==='Home')next=0;else if(event.key==='End')next=buttons.length-1;else return;
      event.preventDefault();selectSettingsTab(buttons[next].dataset.settingsTab);buttons[next].focus();
    });
  });
  bindWorkflowUi();
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    showLoginError("");
    try {
      const data = formData(e.target);
      const res = await api("/api/login", { method: "POST", body: data });
      state.user = res.user;
      showApp();
      await refreshAll();
    } catch (error) {
      showLoginError(error.message || "ใส่ username หรือ password ผิด");
    }
  });
  $("#loginForm").username.addEventListener("input", () => showLoginError(""));
  $("#loginForm").password.addEventListener("input", () => showLoginError(""));
  $("#logoutBtn").addEventListener("click", async () => {
    if (state.auth === "access") return location.assign("/cdn-cgi/access/logout");
    await api("/api/logout", { method: "POST" });
    location.reload();
  });
  const mobileMenu = $("#mobileMenuBtn");
  mobileMenu.addEventListener("click", () => {
    mobileMenu.setAttribute("aria-expanded", String(mobileMenu.getAttribute("aria-expanded") !== "true"));
  });
  mobileMenu.closest(".sidebar").addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || mobileMenu.offsetWidth === 0 || mobileMenu.getAttribute("aria-expanded") !== "true") return;
    event.preventDefault();
    mobileMenu.setAttribute("aria-expanded", "false");
    mobileMenu.focus();
  });
  $$("[data-nav-toggle]").forEach(button=>button.addEventListener("click",()=>{
    const open=button.getAttribute("aria-expanded")!=="true";
    button.setAttribute("aria-expanded",String(open));
    document.getElementById(button.getAttribute("aria-controls")).hidden=!open;
    if (open) button.closest(".nav-group").scrollIntoView({block:"nearest"});
  }));
  $$(".nav[data-tab]").forEach((btn) => btn.addEventListener("click", () => {
    switchTab(btn.dataset.tab);
    if (mobileMenu.offsetWidth > 0) {
      mobileMenu.setAttribute("aria-expanded", "false");
      mobileMenu.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }));

  const reloadDashboard = () => refreshDashboard().catch(error=>toast(error.message,true));
  $("#dashboardSearchBtn").addEventListener("click", reloadDashboard);
  $("#dashboardSearch").addEventListener("keydown", enter(reloadDashboard));
  $("#dashboardSearch").addEventListener("input", event=>{if(!event.target.value)reloadDashboard();});
  $("#dashboardMachineFilter").addEventListener("change", reloadDashboard);
  $("#refreshDashboardBtn").addEventListener("click", reloadDashboard);
  $$("[data-dashboard-view]").forEach(button => button.addEventListener("click", () => {
    state.dashboardView = button.dataset.dashboardView;
    renderAnalytics();
  }));
  $("#dashboardPeriod").addEventListener("change", () => {
    const custom = $("#dashboardPeriod").value === "custom";
    $("#dashboardStartLabel").hidden = $("#dashboardEndLabel").hidden = !custom;
    if (custom) {
      $("#dashboardStart").value ||= state.analytics.range.start;
      $("#dashboardEnd").value ||= state.analytics.range.end;
    }
    applyDashboardDates();
  });
  for (const id of ["dashboardStart","dashboardEnd"]) $("#"+id).addEventListener("change",applyDashboardDates);
  $('#setPurchaseTotalBtn').addEventListener('click',()=>{const a=state.analytics;if(!a)return;$('#purchaseTotalPeriod').textContent=`${a.range.start} ถึง ${a.range.end}`;$('#purchaseTotalForm').total_value.value=a.purchase_total??'';$('#purchaseTotalDialog').showModal();});
  $('#closePurchaseTotal').addEventListener('click',()=>$('#purchaseTotalDialog').close());
  $('#purchaseTotalForm').addEventListener('submit',async event=>{event.preventDefault();try{const a=state.analytics;await api('/api/dashboard/purchase-total',{method:'PUT',body:{start:a.range.start,end:a.range.end,total_value:Number(event.target.total_value.value)}});$('#purchaseTotalDialog').close();await refreshDashboard();toast('บันทึกมูลค่าซื้อแล้ว');}catch(e){toast(e.message,true);}});
  $('#closeDeliveryTerms').addEventListener('click',()=>$('#deliveryTermsDialog').close());
  $('#deliveryTermsForm').addEventListener('submit',async event=>{event.preventDefault();try{await api('/api/dashboard/delivery',{method:'PUT',body:formData(event.target)});$('#deliveryTermsDialog').close();$('#analyticsDetailsDialog').close();await refreshDashboard();toast('บันทึกวันจัดซื้อแล้ว');}catch(e){toast(e.message,true);}});
  $$(".dashboard-filter-card").forEach((card) => {
    card.addEventListener("click", () => setDashboardCardFilter(card.dataset.dashboardFilter));
  });
  $('#importItemsBtn').addEventListener('click',()=>$('#importItemsFile').click());
  $('#importItemsFile').addEventListener('change',previewItemsFile);
  $('#cancelImportItemsBtn').addEventListener('click',()=>$('#importItemsDialog').close());
  $('#confirmImportItemsBtn').addEventListener('click',confirmItemsImport);
  $("#itemSearchBtn").addEventListener("click", refreshItems);
  $("#itemSearch").addEventListener("keydown", enter(refreshItems));
  $("#itemMachineFilter").addEventListener("change", refreshItems);
  $("#receiveItemSearchBtn").addEventListener("click", renderReceiveItems);
  $("#receiveItemSearch").addEventListener("keydown", enter(renderReceiveItems));
  $("#stockSearchBtn").addEventListener("click", refreshStock);
  $("#stockSearch").addEventListener("keydown", enter(refreshStock));
  $("#reprintSearchBtn").addEventListener("click", refreshReprintStock);
  $("#reprintSearch").addEventListener("keydown", enter(refreshReprintStock));
  $("#printSelectedReprintBtn").addEventListener("click", printSelectedReprint);
  $("#reportForm").addEventListener("submit", refreshReport);
  $("#reportForm").period.addEventListener("change", updateReportDates);
  $("#reportForm").anchor.addEventListener("change", updateReportDates);
  $("#reportForm").from.addEventListener("change", () => { $("#reportForm").period.value = "custom"; });
  $("#reportForm").to.addEventListener("change", () => { $("#reportForm").period.value = "custom"; });
  $("#reportForm").q.addEventListener("keydown", enter(refreshReport));
  $("#printReportBtn").addEventListener("click", printReport);
  $$("[data-report-type]").forEach((btn) => btn.addEventListener("click", () => setReportType(btn.dataset.reportType)));
  $$('[data-pr-source]').forEach(button=>button.addEventListener('click',()=>{ togglePrSource(button.dataset.prSource);renderPrSuggestions(); }));
  $("#refreshPrSuggestionsBtn").addEventListener("click", () => refreshPrSuggestions(true));
  $("#addSelectedPrBtn").addEventListener("click", addSelectedPrSuggestions);
  $("#addAllVisiblePrBtn").addEventListener("click", addAllVisiblePrSuggestions);
  $("#openManualPrDialogBtn").addEventListener("click", openManualPrDialog);
  $("#closeManualPrDialogBtn").addEventListener("click", () => $("#manualPrDialog").close());
  $("#manualPrSearchBtn").addEventListener("click", renderManualPrItems);
  $("#manualPrSearch").addEventListener("keydown", enter(renderManualPrItems));
  $("#printPrBtn").addEventListener("click", printPurchaseRequisition);
  $('#splitPrBtn').addEventListener('click',previewSupplierPrs);
  $('#closeSplitPrBtn').addEventListener('click',()=>$('#splitPrDialog').close());
  $('#confirmSplitPrBtn').addEventListener('click',submitSupplierPrs);
  $("#submitPrBtn").addEventListener("click", submitPurchaseRequisition);
  bindPrArchiveUi();
  $("#refreshPrRequestsBtn").addEventListener("click", refreshPurchaseRequisitions);
  $("#clearPrBtn").addEventListener("click", clearPurchaseRequisition);
  $("#cancelEditPrBtn").addEventListener("click", cancelPurchaseRequisitionEdit);

  $('#machineSearchBtn').addEventListener('click',()=>renderMachineRegistry());
  $('#machineSearch').addEventListener('input',()=>renderMachineRegistry());
  $('#newMachineBtn').addEventListener('click',()=>openMachineForm());
  $('#closeMachineBtn').addEventListener('click',()=>$('#machineDialog').close());
  $('#machineForm').addEventListener('submit',saveMachine);
  const itemForm = $("#itemForm");
  itemForm.addEventListener("submit", saveItem);
  itemForm.has_sub_unit.addEventListener("change", syncItemUnits);
  itemForm.unit_price.addEventListener("input", () => calcPrice("unit"));
  itemForm.main_unit_price.addEventListener("input", () => calcPrice("main"));
  itemForm.sub_per_main.addEventListener("input", () => calcPrice(itemForm.dataset.lastPrice || "unit"));
  $("#openItemFormBtn").addEventListener("click", openNewItemDialog);
  $("#cancelEditItemBtn").addEventListener("click", closeItemDialog);

  $("#receiveForm").addEventListener("submit", receiveStock);
  $("#receiveForm").lot.addEventListener("change", applySelectedLotExpiry);
  $("#closeReceiveDialogBtn").addEventListener("click", () => $("#receiveDialog").close());
  $("#printLastLabelsBtn").addEventListener("click", () => printLabels(state.lastLabels));
  $("#consumeForm").addEventListener("submit", consumeFromForm);
  $("#consumeForm").barcode.addEventListener("input", scheduleConsumeScan);

  $("#expiringForm").addEventListener("submit", saveExpiring);
  $("#labelSize").value = localStorage.getItem("stock-label-size") || "50x25";
  if (!$("#labelSize").value) $("#labelSize").value = "50x25";
  $("#labelSize").addEventListener("change", e => localStorage.setItem("stock-label-size", e.target.value));
  $('#dashboardPermissionsForm').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.target,button=form.querySelector('button');button.disabled=true;
    try{const permissions=Object.fromEntries(['stock','near','delivery','finance'].map(key=>[key,form.elements.namedItem(key).checked]));await api('/api/settings/dashboard-permissions',{method:'PUT',body:{role:'staff',permissions}});$('#dashboardPermissionsStatus').textContent='บันทึกแล้ว มีผลกับ staff เมื่อโหลด Dashboard ครั้งถัดไป';toast('บันทึกสิทธิ์ Dashboard แล้ว');}catch(error){toast(error.message,true);}finally{button.disabled=false;}
  });
  $("#brandingForm").addEventListener("submit", (e) => saveBranding(e).catch(error => toast(error.message, true)));
  $("#brandingForm").logo.addEventListener("change", previewBrandingLogo);
  $("#changePasswordForm").addEventListener("submit", changeOwnPassword);
  $("#restoreForm").addEventListener("submit", restoreBackup);
  $$('a[href="/api/backup"],a[href^="/api/export/"]').forEach(link=>link.addEventListener('click',async event=>{
    event.preventDefault();if(link.dataset.busy)return;link.dataset.busy='1';link.setAttribute('aria-disabled','true');
    $('#databaseTransferStatus').textContent='กำลังเตรียมไฟล์ กรุณารอ…';
    try{await downloadDatabaseFile(link.getAttribute('href'));$('#databaseTransferStatus').textContent='เตรียมไฟล์ครบแล้ว และส่งไฟล์ให้เบราว์เซอร์ดาวน์โหลด กรุณาตรวจโฟลเดอร์ Downloads';toast('ดาวน์โหลดไฟล์แล้ว');}catch(error){$('#databaseTransferStatus').textContent=error.message;toast(error.message,true);}finally{delete link.dataset.busy;link.removeAttribute('aria-disabled');}
  }));
  $("#clearForm").addEventListener("submit", clearDatabase);
  $("#optimizeBtn").addEventListener("click", () => optimizeDb().catch(error => toast(error.message,true)));
  for(const id of ['dashboardTable','analyticsDetailsTable'])$('#'+id).addEventListener('click',event=>{const button=event.target.closest('[data-expired-dispose]');if(button)openExpiredDisposal(button.dataset.expiredDispose,button.dataset.lot,button.dataset.expiry).catch(e=>toast(e.message,true));});
  $('#cancelExpiredDisposalBtn').addEventListener('click',()=>$('#expiredDisposalDialog').close());
  $('#expiredDisposalForm').lot_index.addEventListener('change',updateExpiredDisposalBalance);
  $('#expiredDisposalForm').addEventListener('submit',saveExpiredDisposal);
  $('#cancelEditLotBtn').addEventListener('click',()=>$('#editLotDialog').close());
  $('#moreLotUnitsBtn').addEventListener('click',()=>loadLotUnits(true).catch(e=>toast(e.message,true)));
  $('#editLotForm').addEventListener('submit',async event=>{event.preventDefault();try{const old=state.managedLot,body={...formData(event.target),item_id:state.managedLotItem,lot:old.lot,expiry_date:old.expiry_date,expected_count:old.total};await stockWrite('/api/item-lots/edit',body);$('#editLotDialog').close();await openItemLots(state.managedLotItem);['dashboard','reprint','reports','pr','settings'].forEach(tab=>state.stockViewsDirty.add(tab));await refreshStock();toast('แก้ไข Lot แล้ว กรุณาพิมพ์ฉลากใหม่');}catch(e){toast(e.message,true);}});
  $('#supplierSearchBtn').addEventListener('click',()=>refreshSuppliers().catch(e=>toast(e.message,true)));
  $('#supplierSearch').addEventListener('keydown',enter(refreshSuppliers));
  $('#newSupplierBtn').addEventListener('click',()=>openSupplierForm());
  $('#cancelSupplierBtn').addEventListener('click',()=>$('#supplierDialog').close());
  $('#supplierForm').addEventListener('submit',async event=>{event.preventDefault();try{const body=formData(event.target),id=body.supplier_id;await api('/api/suppliers'+(id?'/'+encodeURIComponent(id):''),{method:id?'PUT':'POST',body});$('#supplierDialog').close();await Promise.all([refreshSuppliers(),refreshItems(),refreshDashboard()]);toast('บันทึก Supplier แล้ว');}catch(e){toast(e.message,true);}});
  $("#userForm").addEventListener("submit", saveUser);
  setDefaultReportDates();
  setDefaultPrMeta();
}

function showApp() {
  showPendingStockWrite();
  $("#loginView").classList.add("hidden");
  $("#appView").classList.remove("hidden");
  $("#userLabel").textContent = state.user.username;
  $("#userAvatar").textContent = state.user.username.slice(0,1).toUpperCase();
  $("#userRole").textContent = state.user.role === "admin" ? "ผู้ดูแลระบบ" : "เจ้าหน้าที่";
  $("#mobileUser").textContent = `${state.user.username} · ${$("#userRole").textContent}`;
  if ($("#prMetaForm") && !$("#prMetaForm").requester.value) $("#prMetaForm").requester.value = state.user.username;
  $$(".admin-only").forEach((el) => el.classList.toggle("hidden", state.user.role !== "admin"));
  $$(".password-only").forEach((el) => el.classList.toggle("hidden", state.auth === "access"));
  $$(".price-only").forEach((el) => el.classList.toggle("hidden", !canViewPrices()));
  selectSettingsTab(state.settingsTab || "branding");
}

function settingsTabButtons(){
 return $$('[data-settings-tab]').filter(button=>(!button.classList.contains('admin-only')||state.user?.role==='admin')&&(!button.classList.contains('password-only')||state.auth!=='access'));
}
function selectSettingsTab(key){
 const buttons=settingsTabButtons(),selected=buttons.find(button=>button.dataset.settingsTab===key)||buttons[0];
 if(!selected)return;
 state.settingsTab=selected.dataset.settingsTab;
 $$('[data-settings-tab]').forEach(button=>{const active=button===selected;button.hidden=!buttons.includes(button);button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;});
 $$('[data-settings-panel]').forEach(panel=>{panel.hidden=panel.dataset.settingsPanel!==state.settingsTab;});
}

// Use the actual menu entries, including collapsed children, for shortcuts and search.
function menuEntries(query) {
  const aliases = {
    dashboard:"dashboard", consume:"stock เบิก สแกน qr", reprint:"barcode บาร์โค้ด",
    receive:"รับสินค้า po", quality:"อนุมัติ คุณภาพ", suppliers:"ผู้ขาย",
    "pr-list":"ใบสั่งซื้อ", pr:"ใบขอซื้อ", "pr-archive":"ย้อนหลัง",
    "inventory-report":"stock สต๊อก", "back-orders":"ค้างรับ", "shelf-life":"อายุสินค้า",
    counts:"กลับรายการนับสต๊อก ยกเลิกผลนับ นับใหม่ ปรับยอด",
    executive:"ผู้บริหาร", items:"นำเข้า xlsx",
  };
  const words = query.toLowerCase().trim().split(/\s+/);
  return $$(".nav[data-tab]").filter(button=>!button.hidden && !button.classList.contains("hidden"))
    .map(button=>({
      tab:button.dataset.tab,
      label:button.textContent.trim(),
      group:button.closest(".nav-group")?.querySelector("[data-nav-toggle]")?.textContent.trim() || "",
    }))
    .filter(({label,group,tab})=>{
      const text = [label,group,aliases[tab]].join(" ").toLowerCase();
      return words.every(word=>text.includes(word));
    });
}

function bindWorkspace() {
  const toggle = $("#sidebarToggle");
  toggle.addEventListener("click", () => {
    const collapsed = $("#appView").classList.toggle("sidebar-collapsed");
    toggle.setAttribute("aria-expanded",String(!collapsed));
    toggle.title = collapsed ? "แสดงเมนูด้านข้าง" : "ซ่อนเมนูด้านข้าง";
    toggle.setAttribute("aria-label",toggle.title);
    scheduleTableLayout();
  });
  $$("[data-go]").forEach(button=>button.addEventListener("click",()=>switchTab(button.dataset.go)));
  const dialog = $("#menuDialog"), query = $("#menuQuery"), matches = $("#menuMatches");
  if (/Mac/.test(navigator.platform)) $("#menuShortcut").textContent = "⌘ K";
  function search() {
    matches.innerHTML = menuEntries(query.value).map(({tab,label,group}) =>
      `<button type="button" data-result="${esc(tab)}">${esc(label)}<small>${esc(group)}</small></button>`
    ).join("") || '<p class="muted" role="status">ไม่พบเมนูที่ตรงกับคำค้น</p>';
    matches.scrollTop = 0;
  }
  function openSearch() {
    $("#mobileMenuBtn").setAttribute("aria-expanded","false");
    query.value = "";
    search();
    dialog.showModal();
    query.focus();
  }
  $$("[data-menu-search]").forEach(button=>button.addEventListener("click",openSearch));
  $("#closeMenuSearch").addEventListener("click",()=>dialog.close());
  query.addEventListener("input",search);
  matches.addEventListener("click",event=>{
    const result = event.target.closest("[data-result]");
    if (!result) return;
    dialog.close();
    switchTab(result.dataset.result);
  });
  dialog.addEventListener("keydown",event=>{
    if (event.isComposing) return;
    const choices = [query,...$$("button",matches)];
    const index = choices.indexOf(event.target);
    if (index === -1) return;
    if (index === 0 && event.key === "Enter") choices[1]?.click();
    if (["ArrowUp","ArrowDown"].includes(event.key)) {
      event.preventDefault();
      choices[(index + (event.key==="ArrowUp" ? -1 : 1) + choices.length) % choices.length].focus();
    }
  });
  document.addEventListener("keydown",event=>{
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==="k" && state.user && !$("dialog[open]")) {
      event.preventDefault();
      openSearch();
    }
  });
  window.addEventListener("hashchange",()=>{
    const tab = location.hash.slice(1) || "dashboard";
    if (state.user && $(".tab.active")?.id !== tab) switchTab(tab);
  });
}

function switchTab(tab) {
  if(tab==='executive'&&state.user?.role!=='admin')tab='reports';
  const links = $$(".nav[data-tab]");
  if (!links.some(link=>link.dataset.tab===tab && !link.hidden && !link.classList.contains("hidden"))) tab="dashboard";
  links.forEach(link => {
    const active = link.dataset.tab === tab;
    link.classList.toggle("active",active);
    if (active) {
      link.setAttribute("aria-current","page");
      $("#currentPage").textContent = link.textContent.trim();
    } else link.removeAttribute("aria-current");
  });
  $$(".nav-group").forEach(group=>{
    const toggle=$("[data-nav-toggle]",group);
    if(!toggle)return;
    const active=$$("[data-tab]",group).some(button=>button.dataset.tab===tab);
    toggle.classList.toggle("active",active);
    toggle.setAttribute("aria-expanded",String(active));
    document.getElementById(toggle.getAttribute("aria-controls")).hidden=!active;
  });
  $(".nav[aria-current='page']")?.scrollIntoView?.({block:"nearest"});
  $$(".tab").forEach((el) => el.classList.toggle("active", el.id === tab));
  if (location.hash !== "#"+tab && (location.hash || tab !== "dashboard")) window.history?.pushState(null,"","#"+tab);
  window.scrollTo?.(0,0);
  if (tab === 'pr-list') refreshPurchaseRequisitions().catch(error=>toast(error.message,true));
  if (tab === 'pr-archive') refreshPrArchive().catch(error=>toast(error.message,true));
  if (tab === "back-orders") refreshBackOrders().catch(error=>toast(error.message,true));
  if (tab === "executive") refreshExecutive();
  if (tab === "shelf-life") shelfLifeReport.refresh();
  if (tab === "inventory-report") inventoryReport.refresh();
  if (tab === "quality") qualityWorkflow.refresh().catch(error=>toast(error.message,true));
  if (tab === "items") { resizeItemsTable(); refreshItems().catch(error=>toast(error.message,true)); }
  if (tab === "machines") refreshMachineRegistry().catch(error=>toast(error.message,true));
  if (tab === "supplier-reviews") supplierReviews.refresh();
  if (tab === "suppliers") refreshSuppliers().catch(error=>toast(error.message,true));
  if (tab === "operations") refreshOperations().catch(error=>toast(error.message,true));
  if (tab === "counts") refreshCounts().catch(error=>toast(error.message,true));
  if (state.stockViewsDirty.has(tab)) {
    const refreshers = {
      dashboard: refreshDashboard,
      pr: refreshPrSuggestions,
      reprint: refreshReprintStock,
      reports: refreshReport,
      settings: async () => { await refreshSettings(); await refreshAuditMaybe(); },
    };
    if (refreshers[tab]) {
      state.stockViewsDirty.delete(tab);
      refreshers[tab]().catch((error) => { state.stockViewsDirty.add(tab); toast(error.message, true); });
    }
  }
  if (tab === "consume") setTimeout(() => $("#consumeForm").barcode.focus(), 0);
}

// Medical Trend's own deployment signs in through Cloudflare Access; there is no password form.
function showAccessError(message) {
  $$("#loginForm label, #loginForm button").forEach((el) => el.classList.add("hidden"));
  $("#accessLogout").classList.remove("hidden");
  showLoginError(message || "ไม่สามารถยืนยันตัวตนผ่าน Cloudflare Access ได้");
}

function showLoginError(message) {
  const el = $("#loginError");
  if (!el) return;
  el.textContent = message;
  el.classList.toggle("hidden", !message);
}

async function refreshAll() {
  const me=await api('/api/me');state.features=me.features||{};
  $$('[data-quality-only]').forEach(node=>node.hidden=!state.features.iso_quality);
  await loadItemColumnPreference();
  await Promise.all([refreshMachineMaster(), refreshSupplierMaster(), refreshSettings(), refreshItems(), refreshDashboard(), refreshPrSuggestions(), refreshStock(), refreshReprintStock()]);
  await Promise.all([refreshReport(), refreshPurchaseRequisitions()]);
  if (state.user.role === "admin") await Promise.all([refreshUsers(), refreshAudit()]);
  if (location.hash) switchTab(location.hash.slice(1));
}

async function refreshSettings() {
  const res = await api("/api/settings");
  if (res.subscription) {
    let banner = document.getElementById('subscriptionBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'subscriptionBanner';
      banner.className = 'panel';
      banner.setAttribute('role', 'status');
      document.querySelector('.content').prepend(banner);
    }
    const end = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeZone: 'Asia/Bangkok' }).format(new Date(res.subscription.expires_at));
    banner.textContent = res.subscription.status === 'expired'
      ? `Subscription หมดอายุเมื่อ ${end} — ดูและส่งออกข้อมูลได้ กรุณาติดต่อผู้ให้บริการเพื่อต่ออายุ`
      : `${res.subscription.name} · ${res.subscription.status === 'trial' ? 'ทดลองใช้' : 'Subscription'} ถึง ${end}`;
  }
  state.branding = {
    lab_name: res.branding?.lab_name || "Medical Trend",
    logo_data_url: res.branding?.logo_data_url || "/logo-medical-trend.png",
  };
  applyBranding();
  $("#brandingForm").lab_name.value = state.branding.lab_name;
  $("#brandingPreview").src = state.branding.logo_data_url;
  if(state.user?.role==='admin'){
    const access=await api('/api/settings/dashboard-permissions');
    for(const key of ['stock','near','delivery','finance'])$('#dashboardPermissionsForm').elements.namedItem(key).checked=access.permissions[key];
  }
  $("#expiringForm").value.value = res.expiring_days;
  $("#systemInfo").innerHTML = Object.entries({
    Platform: "Cloudflare Workers + D1",
    Domain: location.hostname,
    Items: res.info.items,
    "Stock Units": res.info.stock_units,
    "Main QR": res.info.packages,
    ...(canViewPrices() ? {"Active Users":res.info.active_users,"Audit Logs":res.info.audit_logs} : {}),
  }).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
}

function applyBranding() {
  document.title = `${state.branding.lab_name} Lab Stock`;
  $$(".lab-name").forEach((el) => { el.textContent = state.branding.lab_name; });
  $$(".brand-logo").forEach((img) => { img.src = state.branding.logo_data_url; });
}

function applyDashboardDates() {
  const period = $("#dashboardPeriod").value;
  const start = $("#dashboardStart").value, end = $("#dashboardEnd").value;
  if (period === "custom" && (!start || !end)) return;
  refreshDashboard(period === "custom" ? {period,start,end} : {period}).catch(error=>toast(error.message,true));
}

let dashboardRequest = 0;
// Incomplete or rejected custom dates must not break stock refreshes from other menus.
async function refreshDashboard(dates = state.dashboardDates) {
  const request = ++dashboardRequest;
  const q = encodeURIComponent($("#dashboardSearch").value.trim());
  const selectedMachine = $("#dashboardMachineFilter").value.trim();
  const machine = encodeURIComponent(selectedMachine);
  const res = await api(`/api/dashboard?q=${q}&machine=${machine}&${new URLSearchParams(dates)}`);
  if (request !== dashboardRequest) return;
  state.dashboardDates = dates;
  const timestamp = new Date().toLocaleString("th-TH-u-ca-gregory", {day:"numeric", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit", timeZone:"Asia/Bangkok"});
  $("#dashboardUpdated").textContent = "อัปเดตล่าสุด " + timestamp + " น.";
  for(const id of ["dashboardStockDialog","analyticsDetailsDialog"])if($("#"+id).open)$("#"+id).close();
  state.dashboardPermissions=res.permissions;
  state.analytics=res.analytics;
  state.dashboard = res.rows;
  renderAnalytics();
  renderMachineFilter($("#dashboardMachineFilter"), res.machines || [], selectedMachine);
  for (const [key,id] of Object.entries({critical:"Critical",reorder:"Reorder",expiring:"Expiring",expired:"Expired"})) {
    const count = filteredDashboardRows(key).length;
    $("#sum"+id+"Items").textContent = count;
    const rate = $("#rate"+id);
    if (rate) rate.textContent = res.rows.length ? (100*count/res.rows.length).toFixed(1)+"%" : "";
  }
  if (res.can_view_prices && canViewPrices()) {
    $("#sumValue").textContent = money(res.total_value);
    $("#sumAgingValue").textContent = money(res.rows
      .filter((row) => ["EXPIRED", "EXPIRING"].includes(row.status))
      .reduce((sum, row) => sum + Number(row.stock_value || 0), 0));
  }
  renderDashboardColumns();
  renderDashboardTable();
}

function setDashboardCardFilter(filter) {
  state.dashboardCardFilter = filter;
  renderDashboardTable();
  if(!$("#dashboardStockDialog").open)$("#dashboardStockDialog").showModal();
}

const dashboardTitles = {
  all:"สินค้าทั้งหมด", critical:"หมดสต๊อก", reorder:"ถึงจุดสั่งซื้อ (รวมสินค้าหมดสต๊อก)",
  expiring:"ใกล้หมดอายุ", expired:"หมดอายุแล้ว", aging:"ใกล้หมดอายุและหมดอายุ",
  above:"สูงกว่าจุดสั่งซื้อ", low:"ถึงจุดสั่งซื้อและยังมีของ",
};
function filteredDashboardRows(filter = state.dashboardCardFilter) {
  const below = row => Number(row.qty_sub) <= Number(row.reorder_point_sub || 0);
  switch (filter) {
    case "above": return state.dashboard.filter(row => row.qty_sub > 0 && !below(row));
    case "low": return state.dashboard.filter(row => row.qty_sub > 0 && below(row));
    case "critical": return state.dashboard.filter(row => Number(row.qty_sub) <= 0);
    case "reorder": return state.dashboard.filter(below);
    case "expiring": return state.dashboard.filter(row => row.status === "EXPIRING");
    case "expired": return state.dashboard.filter(row => row.status === "EXPIRED");
    case "aging": return state.dashboard.filter(row => ["EXPIRED","EXPIRING"].includes(row.status));
    default: return state.dashboard;
  }
}

function stockBadge(status) {
  const labels = {CRITICAL:"หมดสต๊อก",REORDER:"ถึงจุดสั่งซื้อ",EXPIRING:"ใกล้หมดอายุ",EXPIRED:"หมดอายุ",OK:"ปกติ"};
  return `<span class="badge ${esc(status)}">${esc(labels[status] || status)}</span>`;
}

function renderDashboardTable() {
  const rows=filteredDashboardRows(),columns=dashboardVisibleColumns();if(rows.some(row=>row.status==='EXPIRED'))columns.push(['dispose_action','ตัดทิ้ง']);
  $("#dashboardStockTitle").textContent = `${dashboardTitles[state.dashboardCardFilter]} · ${rows.length} รายการ`;
  renderTable($("#dashboardTable"), columns, rows, {
    dispose_action:(_,row)=>row.status==='EXPIRED'?expiredDisposeButton(row.item_id):'',
    status: stockBadge,
    unit_price: money, main_unit_price: money, stock_value: money,
  }, (row) => row.status);
  applyDashboardColumnVisibility();
}

function renderDashboardColumns() {
  const host = $("#dashboardColumns");
  const visible = loadDashboardColumnPreference();
  if (host.children.length) {
    $$("input", host).forEach((box) => { box.checked = visible.has(box.dataset.col); });
    return;
  }
  host.innerHTML = dashboardVisibleColumns().map(([key, label]) =>
    `<label><input type="checkbox" data-col="${key}" ${visible.has(key) ? "checked" : ""}> ${label}</label>`
  ).join("");
  $$("input", host).forEach((box) => box.addEventListener("change", () => {
    let nextVisible = new Set($$("input:checked", host).map((b) => b.dataset.col));
    if (!nextVisible.size) {
      box.checked = true;
      nextVisible = new Set([box.dataset.col]);
    }
    saveDashboardColumnPreference(nextVisible);
    applyDashboardColumnVisibility();
  }));
}

function dashboardColumnStorageKey() {
  return `mt_dashboard_columns_${state.user?.username || "guest"}`;
}

function loadDashboardColumnPreference() {
  const all = dashboardVisibleColumns().map(([key]) => key);
  try {
    const saved = JSON.parse(localStorage.getItem(dashboardColumnStorageKey()) || "null");
    const valid = Array.isArray(saved) ? saved.filter((key) => all.includes(key)) : [];
    return new Set(valid.length ? valid : all);
  } catch {
    return new Set(all);
  }
}

function saveDashboardColumnPreference(visible) {
  localStorage.setItem(dashboardColumnStorageKey(), JSON.stringify([...visible]));
}

function applyDashboardColumnVisibility() {
  const visible = new Set($$("input:checked", $("#dashboardColumns")).map((box) => box.dataset.col));
  $$("[data-key]", $("#dashboardTable")).forEach((cell) => cell.classList.toggle("hidden", cell.dataset.key!=='dispose_action'&&!visible.has(cell.dataset.key)));
}

async function previewItemsFile(event){
 const file=event.target.files?.[0];if(!file)return;
 const button=$('#importItemsBtn'),status=$('#importItemsStatus');button.disabled=true;status.textContent='กำลังตรวจไฟล์…';state.itemImportId=null;
 try{
  if(!/\.xlsx$/i.test(file.name)||file.size>2*1024*1024)throw new Error('เลือกไฟล์ .xlsx ขนาดไม่เกิน 2 MB');
  const response=await fetch('/api/items/import/preview',{method:'POST',headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'},body:file});
  const result=await response.json();if(!response.ok||result.ok===false)throw new Error(result.error||'ตรวจไฟล์ไม่สำเร็จ');
  state.itemImportId=result.import_id;
  const invalid=result.rows.filter(row=>row.errors.length).length;
  $('#importItemsSummary').textContent=`ทั้งหมด ${result.rows.length} รายการ · ผ่าน ${result.rows.length-invalid} · ต้องแก้ไข ${invalid}`;
  const columns=[['excel_row','แถว Excel'],['reagent_name','ชื่อสินค้า'],['machine','เครื่อง'],['supplier','Supplier'],['main_unit','หน่วยหลัก'],['has_sub_unit','ใช้หน่วยย่อย'],['sub_unit','หน่วยย่อย'],['sub_per_main','ย่อย/หลัก'],['lead_time_days','Lead Time'],['reorder_point_sub','Safety Stock'],...(canViewPrices()?[['main_unit_price','ต้นทุนต่อหลัก']]:[]),['errors','ผลตรวจสอบ']];
  renderTable($('#importItemsTable'),columns,result.rows.map(row=>({...row.data,excel_row:row.excel_row,errors:row.errors.join(' / ')||'ผ่าน'})),{main_unit_price:money,has_sub_unit:value=>value?'มี':'ไม่มี'});
  $('#confirmImportItemsBtn').disabled=!result.valid;$('#importItemsError').textContent=result.valid?'':'ยังบันทึกไม่ได้ กรุณาแก้แถวที่ผิดแล้วอัปโหลดใหม่';$('#importItemsDialog').showModal();status.textContent='';
 }catch(error){status.textContent=error.message;toast(error.message,true);}finally{button.disabled=false;event.target.value='';}
}
async function confirmItemsImport(){
 const button=$('#confirmImportItemsBtn');if(button.disabled||!state.itemImportId)return;button.disabled=true;$('#cancelImportItemsBtn').disabled=true;
 try{
  const result=await api('/api/items/import/commit',{method:'POST',body:{import_id:state.itemImportId}});
  $('#importItemsDialog').close();state.itemImportId=null;toast(`นำเข้าสินค้า ${result.count} รายการแล้ว`);
  await Promise.all([refreshItems(),refreshDashboard(),refreshPrSuggestions(),refreshSuppliers()]);
 }catch(error){$('#importItemsError').textContent=error.message+' · กดยืนยันเพื่อลองอีกครั้งได้';}
 finally{button.disabled=!state.itemImportId;$('#cancelImportItemsBtn').disabled=false;}
}

function filterItemMenuRows(items,query='',machine=''){
 const q=String(query).trim().toLowerCase(),selected=String(machine).trim().toLowerCase();
 return items.filter(item=>(!selected||String(item.machine||'').toLowerCase()===selected)&&(!q||[item.reagent_name,item.machine,item.supplier].some(value=>String(value||'').toLowerCase().includes(q))));
}

async function refreshItems() {
  state.stockViewsDirty.add("pr");
  // Keep the shared product master complete. Only this menu's rendered rows are filtered.
  const res = await api('/api/items?include_stock=1');
  state.items = res.rows;
  const q = $("#itemSearch").value;
  const selectedMachine = $("#itemMachineFilter").value.trim();
  const visibleItems=filterItemMenuRows(state.items,q,selectedMachine);
  renderMachineFilter($("#itemMachineFilter"), res.machines || [], selectedMachine);
  renderReceiveItems();
  renderManualPrItems();
  renderTable($("#itemsTable"), itemVisibleColumns(), visibleItems.map((item) => ({
    ...item,
    active_label: Number(item.is_active ?? 1) ? "Active" : "Inactive",
    sub_unit: Number(item.has_sub_unit ?? 1) ? item.sub_unit : "—",
    sub_per_main: Number(item.has_sub_unit ?? 1) ? item.sub_per_main : "—",
    actions: item.item_id,
  })), {
    active_label: (v) => `<span class="badge ${esc(v.toUpperCase())}">${esc(v)}</span>`,
    stock_quantity: (value,row) => `${Number(value||0).toLocaleString('th-TH')} ${esc(Number(row.has_sub_unit??1)?row.sub_unit||row.main_unit:row.main_unit||row.sub_unit)}`,
    unit_price: money,
    main_unit_price: (value,row) => `${money(value)} บาท / ${esc(row.main_unit||row.sub_unit||'หน่วย')}`,
    actions: (_, item) => {
      const active = Number(item.is_active ?? 1) === 1;
      return `<div class="row-actions"><button data-edit-item="${item.item_id}">แก้ไข</button><button data-item-lots="${esc(item.item_id)}">จัดการ Lot</button><button data-toggle-item="${item.item_id}" class="${active ? "warning" : "primary"}">${active ? "Inactive" : "Active"}</button><button class="danger" data-delete-item="${item.item_id}">ลบ</button></div>`;
    },
  });
  renderItemColumns();
  applyItemColumnVisibility();
  $$("[data-edit-item]").forEach((btn) => btn.addEventListener("click", () => editItem(btn.dataset.editItem)));
  $$('[data-item-lots]').forEach(button=>button.addEventListener('click',()=>openItemLots(button.dataset.itemLots).catch(e=>toast(e.message,true))));
  $$("[data-toggle-item]").forEach((btn) => btn.addEventListener("click", () => toggleItemActive(btn.dataset.toggleItem)));
  $$("[data-delete-item]").forEach((btn) => btn.addEventListener("click", () => deleteItem(btn.dataset.deleteItem)));
}

function dashboardVisibleColumns() {
  const showPrices = canViewPrices() && state.dashboardPermissions?.finance !== false;
  return dashboardColumns.filter(([key]) => showPrices || !priceColumnKeys.has(key));
}

async function loadItemColumnPreference(){
 const result=await api('/api/preferences/item-columns');state.itemColumns=result.columns;
}
function selectedItemColumns(){
 const all=itemVisibleColumns().map(([key])=>key),valid=(state.itemColumns||all).filter(key=>all.includes(key));
 return new Set(valid.length?valid:all);
}
function applyItemColumnVisibility(){
 const selected=selectedItemColumns();
 $$('[data-key]',$('#itemsTable')).forEach(cell=>cell.classList.toggle('hidden',!selected.has(cell.dataset.key)));
 $$('[data-key]',$('#itemsTableCards')).forEach(field=>field.classList.toggle('hidden',!selected.has(field.dataset.key)));
}
function renderItemColumns(){
 const host=$('#itemColumns');if(!host)return;const selected=selectedItemColumns();
 host.innerHTML=itemVisibleColumns().map(([key,label])=>`<label><input type="checkbox" data-item-column="${key}"${selected.has(key)?' checked':''}> ${esc(label)}</label>`).join('');
 $$('input',host).forEach(box=>box.addEventListener('change',async()=>{
  const columns=$$('input:checked',host).map(input=>input.dataset.itemColumn);
  if(!columns.length){box.checked=true;toast('ต้องแสดงอย่างน้อยหนึ่งคอลัมน์',true);return;}
  const previous=state.itemColumns;state.itemColumns=columns;applyItemColumnVisibility();
  $$('input',host).forEach(input=>input.disabled=true);$('#itemColumnsStatus').textContent='กำลังบันทึก…';
  try{const result=await api('/api/preferences/item-columns',{method:'PUT',body:{columns}});state.itemColumns=result.columns;$('#itemColumnsStatus').textContent='บันทึกการตั้งค่าของคุณแล้ว';}
  catch(error){state.itemColumns=previous;applyItemColumnVisibility();$('#itemColumnsStatus').textContent='บันทึกไม่สำเร็จ: '+error.message;}
  finally{renderItemColumns();}
 }));
}

function itemVisibleColumns() {
  return [
    ["active_label", "สถานะ"], ["reagent_name", "ชื่อ"], ["machine", "เครื่อง"], ["main_unit", "หน่วยหลัก"], ["sub_unit", "หน่วยย่อย"],
    ["sub_per_main", "ย่อย/หลัก"], ["stock_quantity", "คงเหลือ"], ["supplier", "Supplier"], ["lead_time_days", "Lead"],
    ["reorder_point_sub", "Safety Stock"], ["main_unit_price", "ราคาต้นทุน"], ["actions", "จัดการ"],
  ].filter(([key]) => canViewPrices() || !priceColumnKeys.has(key));
}

function canViewPrices() {
  return state.user?.role === "admin";
}

function renderMachineFilter(select, machines, selected) {
  const unique = [...new Set((machines || []).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "th"));
  const options = [`<option value="">ทุกเครื่อง</option>`].concat(
    unique.map((machine) => `<option value="${esc(machine)}" ${machine === selected ? "selected" : ""}>${esc(machine)}</option>`)
  );
  if (selected && !unique.includes(selected)) {
    options.push(`<option value="${esc(selected)}" selected>${esc(selected)}</option>`);
  }
  select.innerHTML = options.join("");
}

function renderReceiveItems() {
  const q = ($("#receiveItemSearch")?.value || "").trim().toLowerCase();
  const rows = state.items.filter((item) => Number(item.is_active ?? 1) === 1).filter((item) => !q
    || String(item.reagent_name || "").toLowerCase().includes(q)
    || String(item.machine || "").toLowerCase().includes(q)
    || String(item.supplier || "").toLowerCase().includes(q));
  renderTable($("#receiveItemsTable"), [
    ["reagent_name", "ชื่อ"], ["machine", "เครื่อง"], ["main_unit", "หน่วยหลัก"], ["sub_unit", "หน่วยย่อย"],
    ["sub_per_main", "ย่อย/หลัก"], ["supplier", "Supplier"], ["actions", "รับเข้า"],
  ], rows.map((item) => ({ ...item, actions: item.item_id })), {
    actions: (_, item) => `<button data-receive-item="${esc(item.item_id)}" type="button">รับเข้า</button>`,
  });
  $$("[data-receive-item]").forEach((btn) => btn.addEventListener("click", () => openReceiveDialog(btn.dataset.receiveItem)));
}

async function openReceiveDialog(itemId) {
  const item = state.items.find((row) => row.item_id === itemId);
  if (!item) return toast("ไม่พบรายการสินค้า", true);
  const form = $("#receiveForm");
  const capability=await api('/api/me');
  const inspectionFields=$('#receiptInspectionFields');
  inspectionFields.hidden=inspectionFields.disabled=!capability.features?.iso_receipt_capture;
  form.reset();
  form.item_id.value = item.item_id;
  form.quantity.value = 1;
  $("#receiveDialogTitle").textContent = `รับเข้า: ${item.reagent_name}`;
  $("#receiveDialogMeta").textContent = `${item.machine || "-"} | ${item.main_unit || "-"} / ${item.sub_unit || "-"} | Supplier: ${item.supplier || "-"}`;
  const enabled = Number(item.has_sub_unit ?? 1) === 1;
  form.unit_mode.innerHTML = enabled ? `<option value="sub">🧪 หน่วยย่อย · ${esc(item.sub_unit)}</option><option value="main">📦 หน่วยหลัก · ${esc(item.main_unit)}</option>` : `<option value="main">📦 หน่วยหลัก · ${esc(item.main_unit)}</option>`;
  form.sticker_mode.innerHTML = enabled ? '<option value="sub">หน่วยย่อยหลายดวง</option><option value="main">หน่วยหลัก 1 ดวง</option>' : '<option value="sub">หน่วยหลัก 1 ดวงต่อหน่วย</option>';
  form.unit_mode.value = "main";
  form.sticker_mode.value = enabled ? "main" : "sub";
  await refreshLotOptions();
  await refreshReceiptLines(itemId);
  $("#receiveDialog").showModal();
  form.quantity.focus();
}

async function refreshStock() {
  state.stockViewsDirty.add("pr");
  const q = encodeURIComponent($("#stockSearch").value.trim());
  const res = await api(`/api/stock/available?q=${q}`);
  state.stock = res.rows;
  state.qualityEnforced=!!res.quality_enforced;
  renderStock();
}

function renderStock() {
  renderTable($("#stockTable"), [
    ["barcode", "QR code"], ["reagent_name", "สินค้า"], ["lot", "Lot"], ["expiry_date", "หมดอายุ"],
    ["quantity_sub", state.qualityEnforced?"จำนวนที่มีจริง":"จำนวน"], ...(state.qualityEnforced?[["usable_quantity","พร้อมใช้"],["quality_status","สถานะคุณภาพ"]]:[]), ["sub_unit", "หน่วย"], ["received_at", "รับเมื่อ"], ["actions", "ตัดออก"],
  ], state.stock.map((row) => ({ ...row, actions: row.barcode })), {
    actions: (_, row) => `<button data-manual-consume="${esc(row.barcode)}">ตัดสต๊อก</button>`,
  });
  $$("[data-manual-consume]").forEach((btn) => btn.addEventListener("click", () => manualConsume(btn.dataset.manualConsume)));
}

async function refreshReprintStock() {
  const q = encodeURIComponent($("#reprintSearch").value.trim());
  const res = await api(`/api/stock/available?q=${q}`);
  state.reprintStock = res.rows;
  renderTable($("#reprintTable"), [
    ["select", "เลือก"], ["barcode", "QR code"], ["reagent_name", "สินค้า"], ["lot", "Lot"], ["expiry_date", "หมดอายุ"],
    ["quantity_sub", "จำนวน"], ["sub_unit", "หน่วย"], ["type", "ประเภท"], ["actions", "พิมพ์"],
  ], res.rows.map((row) => ({
    ...row,
    select: row.barcode,
    type: Number(row.is_package) ? "หน่วยหลัก" : "หน่วยย่อย",
    actions: row.barcode,
  })), {
    select: (_, row) => `<input class="row-check reprint-check" type="checkbox" value="${esc(row.barcode)}" aria-label="เลือก ${esc(row.barcode)}">`,
    actions: (_, row) => `<button data-reprint-one="${esc(row.barcode)}">พิมพ์</button>`,
  });
  $$("[data-reprint-one]").forEach((btn) => btn.addEventListener("click", () => printReprintRows([btn.dataset.reprintOne])));
}

async function refreshReport(e) {
  if (e) e.preventDefault();
  const form = $("#reportForm");
  if (form.period.value !== "custom") updateReportDates();
  const params = new URLSearchParams(formData(form));
  const res = await api(`/api/reports?${params.toString()}`);
  state.reportRows = res.rows;
  state.reportMeta = res;
  renderTable($("#reportTable"), reportColumns(res.report_type), res.rows.map((row) => ({
    ...row,
    type_label: workflowTypeLabel(row.type)+(row.reversed_by?" (กลับรายการแล้ว)":""),
  })));
}

function reportColumns(reportType) {
  const columns = [
    ["timestamp", "เวลา"], ["type_label", "ประเภท"], ["reagent_name", "ชื่อ"], ["lot", "Lot"],
    ["barcode", "QR code"], ["quantity_sub", "จำนวน"], ["display_unit", "หน่วย"], ["operator_username", "ผู้ทำรายการ"], ...(canViewPrices() ? [["operator_note", "Note"]] : []),
  ];
  return reportType === "receive" ? columns.filter(([key]) => key !== "barcode") : columns;
}

async function setReportType(type) {
  const form = $("#reportForm");
  form.type.value = ["receive","consume","dispose","verification","adjustment","all"].includes(type)?type:"receive";
  $$("[data-report-type]").forEach((btn) => btn.classList.toggle("active", btn.dataset.reportType === form.type.value));
  await refreshReport();
}

function setDefaultReportDates() {
  const form = $("#reportForm");
  form.anchor.value = todayText();
  updateReportDates();
}

function updateReportDates() {
  const form = $("#reportForm");
  const anchor = parseLocalDate(form.anchor.value || todayText());
  const period = form.period.value;
  if (period === "custom") return;
  const [from, to] = reportRange(anchor, period);
  form.from.value = dateInput(from);
  form.to.value = dateInput(to);
}

function reportRange(anchor, period) {
  const d = new Date(anchor);
  if (period === "week") {
    const day = d.getDay() || 7;
    const start = addDays(d, 1 - day);
    return [start, addDays(start, 6)];
  }
  if (period === "month") return [new Date(d.getFullYear(), d.getMonth(), 1), new Date(d.getFullYear(), d.getMonth() + 1, 0)];
  if (period === "quarter") {
    const startMonth = Math.floor(d.getMonth() / 3) * 3;
    return [new Date(d.getFullYear(), startMonth, 1), new Date(d.getFullYear(), startMonth + 3, 0)];
  }
  if (period === "year") return [new Date(d.getFullYear(), 0, 1), new Date(d.getFullYear(), 11, 31)];
  return [d, d];
}

function printReport() {
  if (!state.reportRows.length) return toast("ไม่มีข้อมูลรายงานสำหรับพิมพ์", true);
  const meta = state.reportMeta || {};
  const labName = state.branding.lab_name;
  const logoSrc = state.branding.logo_data_url;
  const title = ({receive:"รายงานรับเข้า",consume:"รายงานนำไปใช้",verification:"รายงานนำไปทวนสอบ",dispose:"รายงานตัดทิ้ง",adjustment:"รายงานปรับยอด",all:"ประวัติการเคลื่อนไหว"})[meta.report_type]||"รายงาน";
  const showBarcode = meta.report_type !== "receive";
  const rows = state.reportRows.map((row) => `
    <tr>
      <td>${esc(formatDateTime(row.timestamp))}</td>
      <td>${esc(workflowTypeLabel(row.type))}${row.reversed_by?" (กลับรายการแล้ว)":""}</td>
      <td>${esc(row.reagent_name)}</td>
      <td>${esc(row.lot)}</td>
      ${showBarcode ? `<td>${esc(row.barcode)}</td>` : ""}
      <td>${esc(row.quantity_sub)} ${esc(row.display_unit||"")}</td>
      <td>${esc(row.operator_username)}</td>
      ${canViewPrices() ? `<td>${esc(row.operator_note)}</td>` : ""}
    </tr>`).join("");
  const barcodeHeader = showBarcode ? "<th>QR code</th>" : "";
  const win = window.open("", "_blank");
  win.document.open();
  win.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${title}</title>
    <style>
      body{font-family:-apple-system,BlinkMacSystemFont,"Sukhumvit Set","Segoe UI",Arial,sans-serif;margin:24px;color:#182334}
      header{display:flex;align-items:center;gap:14px;margin-bottom:18px;border-bottom:2px solid #dde5ef;padding-bottom:12px}
      img{width:64px;height:64px;object-fit:contain} h1{font-size:22px;margin:0} p{margin:4px 0 0;color:#64748b}
      table{width:100%;border-collapse:collapse;font-size:12px} th,td{border:1px solid #dbe4ef;padding:7px;text-align:left;vertical-align:top} th{background:#f3f6fa}
      .summary{display:flex;gap:16px;margin:10px 0 18px;font-weight:700}
      @media print{button{display:none} body{margin:12mm}}
    </style></head><body>
    <button onclick="window.print()">พิมพ์รายงาน</button>
    <header><img src="${esc(logoSrc)}" alt=""><div><h1>${title}</h1><p>${esc(labName)}</p><p>ช่วงวันที่ ${esc(meta.from || "")} ถึง ${esc(meta.to || "")}</p></div></header>
    <div class="summary"><span>จำนวนรายการ: ${esc(meta.summary?.rows || 0)}</span><span>ผลรวมแยกหน่วย (ไม่รวมรายการที่กลับแล้ว): ${esc(Object.entries(meta.summary?.totals_by_unit||{}).map(([unit,qty])=>`${qty} ${unit}`).join(" / "))}</span><span>จำนวนชนิดสินค้า: ${esc(meta.summary?.items || 0)}</span></div>
    <table><thead><tr><th>เวลา</th><th>ประเภท</th><th>ชื่อ</th><th>Lot</th>${barcodeHeader}<th>จำนวน / หน่วย</th><th>ผู้ทำรายการ</th>${canViewPrices() ? "<th>Note</th>" : ""}</tr></thead><tbody>${rows}</tbody></table>
    </body></html>`);
  win.document.close();
}

async function refreshPrSuggestions(notify=false) {
  const res=await api('/api/pr-suggestions');
  state.prSuggestionRows=res.rows||[];
  renderPrSuggestions();
  if(notify)toast("รีเฟรชรายการแนะนำแล้ว");
}

function renderPrSuggestions() {
  $$('[data-pr-source]').forEach(button=>button.setAttribute('aria-pressed',String(prSources().has(button.dataset.prSource))));
  const table = $("#prSuggestedTable");
  if (!table) return;
  const rows = suggestedPrRows();
  renderTable(table, [
    ["select", "เลือก"], ["status", "สถานะ"], ["name", "ชื่อ"], ["qty_main_display", "Stock ปัจจุบัน"], ["order_qty", "จำนวนสั่ง"], ["actions", "เพิ่ม"],
  ], rows.map((row) => ({
    ...row,
    select: row.item_id,
    order_qty: state.prSuggestionQuantities?.[row.item_id] ?? defaultPrQty(row),
    unit: row.main_unit || row.sub_unit || "",
    reason: prReason(row),
    actions: row.item_id,
  })), {
    select: (_, row) => `<input class="row-check pr-suggest-check" type="checkbox" value="${esc(row.item_id)}" aria-label="เลือก ${esc(row.name)}">`,
    status: stockBadge,
    name: (v,row)=>`<button type="button" class="pr-detail-link" data-pr-suggest-detail="${esc(row.item_id)}" aria-label="ดูรายละเอียด ${esc(v)}">${esc(v)}</button>`,
    order_qty: (v, row) => `<div class="pr-suggest-quantity"><input class="table-input pr-suggest-qty" aria-label="จำนวนสั่ง ${esc(row.name)}" data-pr-qty="${esc(row.item_id)}" type="number" min="1" step="1" value="${esc(v)}"><span>${esc(row.main_unit||row.sub_unit||'')}</span></div>`,
    actions: (_, row) => `<button data-add-pr-suggest="${esc(row.item_id)}" type="button">เพิ่ม</button>`,
  }, (row) => row.status);
  $$('[data-pr-qty]',table).forEach(input=>input.addEventListener('input',()=>{state.prSuggestionQuantities??={};state.prSuggestionQuantities[input.dataset.prQty]=input.value;}));
  $$('[data-pr-suggest-detail]',table).forEach(button=>button.addEventListener('click',()=>openPrSuggestionDetails(button.dataset.prSuggestDetail)));
  $$("[data-add-pr-suggest]").forEach((btn) => btn.addEventListener("click", () => addPrSuggestion(btn.dataset.addPrSuggest)));
}

function prSources(){
 return new Set(($('#prSource')?.value??'expiring').split(',').filter(value=>['expiring','reorder_point','reorder'].includes(value)));
}
function togglePrSource(source){
 const selected=prSources();if(selected.has(source))selected.delete(source);else selected.add(source);
 $('#prSource').value=[...selected].join(',');
}
function suggestedPrRows() {
  const sources=prSources();
  const drafted=new Set(state.prRows.map(row=>row.item_id).filter(Boolean));
  return state.prSuggestionRows.filter((row) => {
    if(drafted.has(row.item_id))return false;
    const expiring = ["EXPIRING", "EXPIRED"].includes(row.status);
    const reorder = ["REORDER", "CRITICAL"].includes(row.status);
    return (sources.has('expiring')&&expiring)||(sources.has('reorder_point')&&row.status==='REORDER')||(sources.has('reorder')&&reorder);
  });
}

function addSelectedPrSuggestions() {
  const ids = $$(".pr-suggest-check:checked").map((box) => box.value);
  if (!ids.length) return toast("กรุณาเลือกรายการที่ต้องการเพิ่มเข้าใบ PR", true);
  ids.forEach(id=>addPrSuggestion(id,false));
  renderPurchaseRequisition();
  toast("เพิ่มรายการที่เลือกเข้าใบ PR แล้ว");
}

function addAllVisiblePrSuggestions() {
  const rows = suggestedPrRows();
  if (!rows.length) return toast("ไม่มีรายการแนะนำที่แสดงอยู่", true);
  rows.forEach((row) => addPrSuggestion(row.item_id,false));
  renderPurchaseRequisition();
  toast(`เพิ่มรายการทั้งหมดที่แสดงเข้าใบ PR แล้ว (${rows.length} รายการ)`);
}

function addPrSuggestion(itemId,refresh=true) {
  const row = suggestedPrRows().find((item) => item.item_id === itemId);
  if (!row) return;
  const qtyInput = $(`[data-pr-qty="${CSS.escape(itemId)}"]`);
  const orderQty = Math.max(1, Number(qtyInput?.value || defaultPrQty(row)));
  const existing = state.prRows.find((item) => item.item_id === itemId && item.source !== "manual");
  if (existing) {
    existing.order_qty = orderQty;
    existing.reason = prReason(row);
  } else {
    state.prRows.push({
      id: nextClientId("PR"),
      item_id: itemId,
      name: row.name,
      supplier: row.supplier || "",
      order_qty: orderQty,
      unit: row.main_unit || row.sub_unit || "",
      unit_price: Number(row.main_unit_price || row.unit_price || 0),
      current_stock: row.qty_main_display || `${row.qty_sub || 0} ${row.sub_unit || ""}`.trim(),
      lot: row.lot || "",
      expiry: row.expiry || "",
      reason: prReason(row),
      source: "stock",
    });
  }
  if(refresh)renderPurchaseRequisition();
}

function openManualPrDialog() {
  $("#manualPrSearch").value = "";
  renderManualPrItems();
  $("#manualPrDialog").showModal();
  $("#manualPrSearch").focus();
}

function renderManualPrItems() {
  const q = ($("#manualPrSearch")?.value || "").trim().toLowerCase();
  const rows = state.items.filter((item) => Number(item.is_active ?? 1) === 1).filter((item) => !q
    || String(item.reagent_name || "").toLowerCase().includes(q)
    || String(item.machine || "").toLowerCase().includes(q)
    || String(item.supplier || "").toLowerCase().includes(q));
  const columns = [
    ["reagent_name", "ชื่อสินค้า"], ["machine", "เครื่อง"], ["supplier", "Supplier"], ["order_qty", "จำนวน"],
    ["unit", "หน่วย"], ["unit_price", "ราคา"], ["reason", "เหตุผล"], ["actions", "เลือก"],
  ].filter(([key]) => canViewPrices() || !priceColumnKeys.has(key));
  renderTable($("#manualPrTable"), columns, rows.map((item) => ({
    ...item,
    order_qty: 1,
    unit: item.main_unit || item.sub_unit || "",
    unit_price: Number(item.main_unit_price || item.unit_price || 0).toFixed(2),
    reason: "ต้องการสั่งซื้อเพิ่มเติม",
    actions: item.item_id,
  })), {
    order_qty: (v, item) => `<input class="table-input" data-manual-pr="${esc(item.item_id)}" data-field="order_qty" type="number" min="1" value="${esc(v)}">`,
    unit: (v, item) => `<input class="table-input" data-manual-pr="${esc(item.item_id)}" data-field="unit" value="${esc(v)}">`,
    unit_price: (v, item) => `<input class="table-input" data-manual-pr="${esc(item.item_id)}" data-field="unit_price" type="number" min="0" step="0.01" value="${esc(v)}">`,
    reason: (v, item) => `<input class="table-input wide" data-manual-pr="${esc(item.item_id)}" data-field="reason" value="${esc(v)}">`,
    actions: (_, item) => `<button data-add-manual-pr="${esc(item.item_id)}" type="button">เลือก</button>`,
  });
  $$("[data-add-manual-pr]").forEach((btn) => btn.addEventListener("click", () => addManualPrItem(btn.dataset.addManualPr,btn)));
}

async function addManualPrItem(itemId,button) {
  if(state.manualPrAdding)return;
  const item = state.items.find((row) => row.item_id === itemId);
  if (!item) return toast("กรุณาเลือกรายการสินค้าจากฐานข้อมูล", true);
  const data = manualPrRowData(itemId, item);
  state.manualPrAdding=true;if(button)button.disabled=true;
  try{
    const balance=await api(`/api/items/${encodeURIComponent(itemId)}/stock`);
    const ok = await confirmBox("ยืนยันเพิ่มรายการเข้าใบ PR", `เพิ่ม ${esc(item.reagent_name)} จำนวน ${esc(data.order_qty)} ${esc(data.unit)} เข้าใบ PR ใช่ไหม?`);
    if (!ok) return;
    state.prRows.push({
      id: nextClientId("PRM"),
      item_id: item.item_id,
      name: item.reagent_name,
      supplier: item.supplier || "",
      order_qty: Math.max(1, Number(data.order_qty || 1)),
      unit: data.unit || item.main_unit || item.sub_unit || "",
      unit_price: Number(data.unit_price || item.main_unit_price || item.unit_price || 0),
      current_stock: balance.current_stock,
      lot: "",
      expiry: "",
      reason: data.reason || "ต้องการสั่งซื้อเพิ่มเติม",
      source: "manual",
    });
    renderPurchaseRequisition();
    $("#manualPrDialog").close();
    toast("เพิ่มรายการเข้าใบ PR แล้ว");
  }catch(error){toast(error.message,true);}finally{state.manualPrAdding=false;if(button)button.disabled=false;}
}

function manualPrRowData(itemId, item) {
  const read = (field, fallback = "") => $(`[data-manual-pr="${CSS.escape(itemId)}"][data-field="${field}"]`)?.value || fallback;
  return {
    order_qty: read("order_qty", 1),
    unit: read("unit", item.main_unit || item.sub_unit || ""),
    unit_price: read("unit_price", item.main_unit_price || item.unit_price || 0),
    reason: read("reason", "ต้องการสั่งซื้อเพิ่มเติม"),
  };
}

function renderPurchaseRequisition() {
  $("#splitPrBtn")?.classList.toggle("hidden",Boolean(state.editingPrId));
  const columns = [
    ["name", "ชื่อสินค้า"], ["supplier", "Supplier"], ["current_stock", "Stock ปัจจุบัน"], ["order_qty", "จำนวนสั่ง"], ["unit", "หน่วย"], ["unit_price", "ราคาประมาณ"],
    ["total", "รวม"], ["reason", "เหตุผล"], ["actions", "ลบ"],
  ].filter(([key]) => canViewPrices() || !priceColumnKeys.has(key));
  renderTable($("#prTable"), columns, state.prRows.map((row) => ({
    ...row,
    total: Number(row.order_qty || 0) * Number(row.unit_price || 0),
    actions: row.id,
  })), {
    order_qty: (v, row) => `<input class="table-input" data-pr-edit="${esc(row.id)}" data-field="order_qty" type="number" min="1" value="${esc(v)}">`,
    unit: (v, row) => `<input class="table-input" data-pr-edit="${esc(row.id)}" data-field="unit" value="${esc(v)}">`,
    unit_price: (v, row) => `<input class="table-input" data-pr-edit="${esc(row.id)}" data-field="unit_price" type="number" min="0" step="0.01" value="${esc(v)}">`,
    reason: (v, row) => `<input class="table-input wide" data-pr-edit="${esc(row.id)}" data-field="reason" value="${esc(v)}">`,
    total: money,
    actions: (_, row) => `<button class="danger" data-delete-pr="${esc(row.id)}" type="button">ลบ</button>`,
  });
  $$("[data-pr-edit]").forEach((input) => input.addEventListener("input", updatePrRow));
  $$("[data-delete-pr]").forEach((btn) => btn.addEventListener("click", () => deletePrRow(btn.dataset.deletePr)));
  renderPrSuggestions();
}

function updatePrRow(e) {
  const row = state.prRows.find((item) => item.id === e.target.dataset.prEdit);
  if (!row) return;
  const field = e.target.dataset.field;
  row[field] = ["order_qty", "unit_price"].includes(field) ? Number(e.target.value || 0) : e.target.value;
}

function deletePrRow(id) {
  const removed=state.prRows.find(row=>row.id===id);if(removed?.item_id){state.prSuggestionQuantities??={};state.prSuggestionQuantities[removed.item_id]=removed.order_qty;}
  state.prRows = state.prRows.filter((row) => row.id !== id);
  renderPurchaseRequisition();
}

async function clearPurchaseRequisition() {
  if (!state.prRows.length) return;
  if (!(await confirmBox("ล้างใบ PR", "ต้องการลบรายการทั้งหมดในใบ PR นี้ใช่ไหม?"))) return;
  state.prRows = [];
  renderPurchaseRequisition();
}

async function refreshPurchaseRequisitions() {
  const res = await api("/api/purchase-requisitions");
  state.prRequests = (res.rows || []).filter(row=>row.status!=='COMPLETED');
  const columns = [
    ["pr_no", "เลขที่ PR"], ["status", "สถานะ"], ["request_date", "วันที่ขอซื้อ"], ["requester", "ผู้ขอซื้อ"],
    ["suppliers", "Supplier"], ["po", "PO"],
    ["total_value", "มูลค่า"], ["actions", "จัดการ"],
  ].filter(([key]) => canViewPrices() || !priceColumnKeys.has(key));
  renderTable($("#prRequestsTable"), columns, state.prRequests.map((row) => ({ ...row, suppliers: [...new Set((row.items || []).map(item => String(item.supplier || "").trim() || "ยังไม่ระบุ Supplier"))].join(", ") || "ยังไม่ระบุ Supplier", actions: row.pr_id })), {
    pr_no:(value,row)=>`<button type="button" class="pr-number-link" data-view-pr="${esc(row.pr_id)}" aria-label="ดูรายการ ${esc(value)}">${esc(value)}</button>`,
    status: (v,row) => `<span class="badge ${esc(v)}" title="${v==='COMPLETED'?esc(`ปิดโดย ${row.completed_by||''} · ${formatDateTime(row.completed_at)}`):''}">${esc(prStatusLabel(v))}</span>`,
    total_value: money,
    po: (_,row)=>poReference(row),
    actions: (_, row) => prRequestActions(row),
  }, (row) => row.status);
  $$("#prRequestsTable [data-view-pr], #prRequestsTableCards [data-view-pr]").forEach(button=>button.addEventListener("click",()=>viewPrDetails(button.dataset.viewPr)));
  $$("[data-approve-pr]").forEach((btn) => btn.addEventListener("click", () => approvePurchaseRequisition(btn.dataset.approvePr)));
  $$("[data-issue-po]").forEach(btn=>btn.addEventListener("click",()=>openPoForm(btn.dataset.issuePo)));
  $$("[data-complete-pr]").forEach(btn=>btn.addEventListener("click",()=>completePurchaseRequisition(btn.dataset.completePr,btn)));
  $$("[data-unapprove-pr]").forEach((btn) => btn.addEventListener("click", () => unapprovePurchaseRequisition(btn.dataset.unapprovePr)));
  $$("[data-receive-pr]").forEach(btn=>btn.addEventListener("click",()=>openPrReceiving(btn.dataset.receivePr)));
  $$("[data-print-pr]").forEach((btn) => btn.addEventListener("click", () => printSavedPurchaseRequisition(btn.dataset.printPr)));
  $$("[data-edit-pr-request]").forEach((btn) => btn.addEventListener("click", () => editPurchaseRequisition(btn.dataset.editPrRequest)));
  $$("[data-delete-pr-request]").forEach((btn) => btn.addEventListener("click", () => deletePurchaseRequisition(btn.dataset.deletePrRequest)));
}

function prRequestActions(row) {
  const isAdmin = canViewPrices();
  const canEdit = row.status === "PENDING" && (isAdmin || row.requested_by === state.user?.username);
  const canDelete = row.status === "PENDING" && (isAdmin || row.requested_by === state.user?.username);
  const approve = row.status === "PENDING" ? `<button data-approve-pr="${esc(row.pr_id)}" type="button">อนุมัติ</button>` : "";
  const unapprove = row.status === "APPROVED" && !row.has_receipt_history ? `<button class="warning" data-unapprove-pr="${esc(row.pr_id)}" type="button">ถอยอนุมัติ</button>` : "";
  const canCancelPo = isAdmin && row.po_version && !row.has_receipt_history;
  const receive = ['PO_ISSUED','PARTIALLY_RECEIVED'].includes(row.status)
    ? `<button data-receive-pr="${esc(row.pr_id)}">รับของ / ดูยอดค้างรับ</button>`
    : row.status==='RECEIVED' && canCancelPo ? `<button data-receive-pr="${esc(row.pr_id)}">จัดการ PO</button>` : '';
  const print = isAdmin ? `<button data-print-pr="${esc(row.pr_id)}" type="button">พิมพ์</button>` : "";
  const edit = canEdit ? `<button data-edit-pr-request="${esc(row.pr_id)}" type="button">แก้ไข</button>` : "";
  const remove = canDelete ? `<button class="danger" data-delete-pr-request="${esc(row.pr_id)}" type="button">ลบ</button>` : "";
  const complete=isAdmin&&row.status==='RECEIVED'?`<button data-complete-pr="${esc(row.pr_id)}" type="button">จบกระบวนการ</button>`:"";
  const issue=isAdmin&&row.status==='APPROVED'?`<button data-issue-po="${esc(row.pr_id)}">ออก PO</button>`:'';
  return `<div class="row-actions">${issue}${complete}${isAdmin ? approve + unapprove : ""}${receive}${print}${edit}${remove}</div>`;
}

async function completePurchaseRequisition(id,button){
 const row=state.prRequests.find(pr=>pr.pr_id===id);if(!row)return;
 const outstanding=(row.items||[]).some(item=>prLineRemaining(item)>0);
 if(outstanding)return toast('ยังมียอดค้างรับที่ยังไม่ยกเลิก ไม่สามารถจบกระบวนการ',true);
 if(!(await confirmBox('จบกระบวนการใบ PR',`ยืนยันปิด ${esc(row.pr_no)} หลังจัดการยอดค้างครบแล้วหรือไม่? หลังปิดจะไม่สามารถรับเพิ่มหรือกลับรายการรับของได้`)))return;
 button.disabled=true;
 try{await api(`/api/purchase-requisitions/${encodeURIComponent(id)}/complete`,{method:'PUT',body:{}});await refreshPurchaseRequisitions();await refreshReceiptLines($('#receiveForm').item_id.value);state.stockViewsDirty.add('dashboard');toast('จบกระบวนการใบ PR แล้ว');}catch(error){toast(error.message,true);}finally{button.disabled=false;}
}

function supplierPrGroups(rows,suppliers){
 const groups=new Map();
 for(const row of rows){
  const supplier=suppliers.find(s=>!s.is_placeholder&&Number(s.is_active)&&s.name.toLowerCase()===String(row.supplier||'').trim().toLowerCase());
  if(!supplier)throw new Error(`กรุณากำหนด Supplier ที่เปิดใช้งานให้ ${row.name||'รายการสินค้า'}`);
  if(!Number.isFinite(Number(row.order_qty))||Number(row.order_qty)<=0)throw new Error(`จำนวนสั่งของ ${row.name} ต้องมากกว่าศูนย์`);
  if(!groups.has(supplier.supplier_id))groups.set(supplier.supplier_id,{supplier:supplier.name,rows:[]});
  groups.get(supplier.supplier_id).rows.push(row);
 }
 return [...groups.values()];
}
function previewSupplierPrs(){
 try{
  if(state.editingPrId)throw new Error('การแยก Supplier ใช้สำหรับสร้าง PR ใหม่ กรุณาจบการแก้ไขใบเดิมก่อน');
  if(!state.prRows.length)throw new Error('กรุณาเพิ่มรายการในใบ PR ก่อน');
  const groups=supplierPrGroups(state.prRows,state.suppliers||[]),meta=formData($('#prMetaForm'));
  const body={...meta,items:JSON.parse(JSON.stringify(state.prRows))};
  const payload=JSON.stringify(body);
  if(state.splitPrPayload!==payload){state.splitPrPayload=payload;state.splitPrRequest={...body,request_id:crypto.randomUUID()};}
  $('#splitPrPreview').innerHTML=`<p>สร้าง ${groups.length} ใบ · ${state.prRows.length} รายการ${meta.pr_no?' · เลขเอกสาร '+esc(meta.pr_no)+'-01, -02, …':' · ระบบออกเลข PR อัตโนมัติ'}</p>`+groups.map(group=>`<section class="panel"><h4>${esc(group.supplier)} · ${group.rows.length} รายการ</h4><ul>${group.rows.map(row=>`<li>${esc(row.name)} — ${esc(row.order_qty)} ${esc(row.unit)}</li>`).join('')}</ul></section>`).join('');
  $('#splitPrError').textContent='';$('#splitPrDialog').showModal();
 }catch(error){toast(error.message,true);}
}
async function submitSupplierPrs(){
 const button=$('#confirmSplitPrBtn');if(button.disabled)return;button.disabled=true;$('#closeSplitPrBtn').disabled=true;
 try{
  const result=await api('/api/purchase-requisitions/split',{method:'POST',body:state.splitPrRequest});
  $('#splitPrDialog').close();state.splitPrRequest=null;state.splitPrPayload='';resetPurchaseRequisitionEditor();
  toast(`สร้าง PR แยก Supplier ${result.rows.length} ใบ เพื่อรออนุมัติแล้ว`);
  await Promise.all([refreshPurchaseRequisitions(),refreshAuditMaybe()]);
 }catch(error){$('#splitPrError').textContent=error.message+' · สามารถกดยืนยันเพื่อลองอีกครั้งได้';}
 finally{button.disabled=false;$('#closeSplitPrBtn').disabled=false;}
}

async function submitPurchaseRequisition() {
  if (!state.prRows.length) return toast("กรุณาเพิ่มรายการในใบ PR ก่อนส่งอนุมัติ", true);
  const meta = formData($("#prMetaForm"));
  const editing = Boolean(state.editingPrId);
  const path = editing ? `/api/purchase-requisitions/${encodeURIComponent(state.editingPrId)}` : "/api/purchase-requisitions";
  const res = await api(path, { method: editing ? "PUT" : "POST", body: { ...meta, items: state.prRows } });
  resetPurchaseRequisitionEditor();
  await Promise.all([refreshPurchaseRequisitions(), refreshAuditMaybe()]);
  toast(editing ? `บันทึกแก้ไขใบ PR ${res.pr_no} แล้ว` : `ส่งใบ PR ${res.pr_no} เพื่อรออนุมัติแล้ว`);
}

async function approvePurchaseRequisition(prId) {
  const row = state.prRequests.find((item) => item.pr_id === prId);
  if (!row) return;
  if (!(await confirmBox("อนุมัติใบ PR", `อนุมัติใบ PR ${row.pr_no} ใช่ไหม?`))) return;
  await api(`/api/purchase-requisitions/${encodeURIComponent(prId)}/approve`, { method: "PUT", body: {} });
  await Promise.all([refreshPurchaseRequisitions(), refreshAuditMaybe()]);
  toast(`อนุมัติใบ PR ${row.pr_no} แล้ว`);
}

async function unapprovePurchaseRequisition(prId) {
  const row = state.prRequests.find((item) => item.pr_id === prId);
  if (!row) return;
  if (!(await confirmBox("ยืนยันถอยการอนุมัติ", `ต้องการถอยการอนุมัติใบ PR ${row.pr_no} ใช่ไหม? สถานะจะกลับเป็น PENDING`))) return;
  await api(`/api/purchase-requisitions/${encodeURIComponent(prId)}/unapprove`, { method: "PUT", body: {} });
  await Promise.all([refreshPurchaseRequisitions(), refreshAuditMaybe()]);
  toast(`ถอยอนุมัติใบ PR ${row.pr_no} แล้ว`);
}

async function deletePurchaseRequisition(prId) {
  const row = state.prRequests.find((item) => item.pr_id === prId);
  if (!row) return;
  if (!(await confirmBox("ยืนยันลบใบ PR", `ต้องการลบใบ PR ${row.pr_no} ใช่ไหม? ลบได้เฉพาะใบที่ยังไม่ได้รับอนุมัติ`))) return;
  await api(`/api/purchase-requisitions/${encodeURIComponent(prId)}`, { method: "DELETE" });
  await Promise.all([refreshPurchaseRequisitions(), refreshAuditMaybe()]);
  toast(`ลบใบ PR ${row.pr_no} แล้ว`);
}

function editPurchaseRequisition(prId) {
  const row = state.prRequests.find((item) => item.pr_id === prId);
  if (!row) return;
  state.editingPrId = prId;
  const form = $("#prMetaForm");
  form.pr_no.value = row.pr_no || "";
  form.request_date.value = row.request_date || todayText();
  form.requester.value = row.requester || state.user?.username || "";
  form.department.value = row.department || "Laboratory";
  state.prRows = (row.items || []).map((item) => ({
    id: nextClientId("PRE"),
    line_id: item.line_id,
    item_id: item.item_id || "",
    name: item.item_name || "",
    supplier: item.supplier || "",
    order_qty: Number(item.order_qty || 0),
    unit: item.unit || "",
    unit_price: Number(item.unit_price || 0),
    current_stock: item.current_stock || "",
    lot: item.lot || "",
    expiry: item.expiry || "",
    reason: item.reason || "",
    source: item.source || "edit",
  }));
  $("#prEditBanner").textContent = `กำลังแก้ไขใบ PR ${row.pr_no}${row.status === "APPROVED" ? " (อนุมัติแล้ว)" : ""}`;
  $("#prEditBanner").classList.remove("hidden");
  $("#cancelEditPrBtn").classList.remove("hidden");
  $("#submitPrBtn").textContent = "บันทึกแก้ไขใบ PR";
  renderPurchaseRequisition();
  switchTab("pr");
}

function cancelPurchaseRequisitionEdit() {
  resetPurchaseRequisitionEditor();
  toast("ยกเลิกการแก้ไขใบ PR แล้ว");
}

function printSavedPurchaseRequisition(prId,archived=false) {
  const row = (archived?(state.prArchive||[]):state.prRequests).find(item=>item.pr_id===prId);
  if (!row) return;
  printPrDocument({
    pr_no: row.pr_no,
    request_date: row.request_date,
    requester: row.requester,
    department: row.department,
    approver: row.approver || row.approved_by,
    status: row.status,
    approved_by: row.approved_by,
    approved_at: row.approved_at,
  }, (row.items || []).map((item) => ({
    ...item,
    name: item.item_name,
    expiry: item.expiry,
  })));
}

function printPurchaseRequisition() {
  if (!state.prRows.length) return toast("กรุณาเพิ่มรายการในใบ PR ก่อนพิมพ์", true);
  printPrDocument(formData($("#prMetaForm")), state.prRows);
}

function printPrDocument(meta, rowsData) {
  const labName = state.branding.lab_name;
  const logoSrc = state.branding.logo_data_url;
  const prNo = meta.pr_no || `PR-${dateInput(new Date()).replaceAll("-", "")}-${String(Date.now()).slice(-4)}`;
  const showPrices = canViewPrices();
  const total = showPrices ? rowsData.reduce((sum, row) => sum + Number(row.order_qty || 0) * Number(row.unit_price || 0), 0) : 0;
  const rows = rowsData.map((row, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${esc(row.name)}</td>
      <td>${esc(row.supplier)}</td>
      <td>${esc(row.current_stock)}</td>
      <td>${esc(row.order_qty)}</td>
      <td>${esc(row.unit)}</td>
      ${showPrices ? `<td>${money(row.unit_price)}</td><td>${money(Number(row.order_qty || 0) * Number(row.unit_price || 0))}</td>` : ""}
      <td>${esc(row.reason)}</td>
    </tr>`).join("");
  const priceHeaders = showPrices ? "<th>ราคา/หน่วย</th><th>รวม</th>" : "";
  const totalBlock = showPrices ? `<div class="total">รวมประมาณ: ${money(total)}</div>` : "";
  const win = window.open("", "_blank");
  win.document.open();
  win.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${esc(prNo)}</title>
    <style>
      body{font-family:-apple-system,BlinkMacSystemFont,"Sukhumvit Set","Segoe UI",Arial,sans-serif;margin:22px;color:#182334}
      header{display:flex;align-items:center;gap:14px;margin-bottom:14px;border-bottom:2px solid #182334;padding-bottom:12px}
      img{width:68px;height:68px;object-fit:contain} h1{font-size:24px;margin:0} p{margin:3px 0;color:#475569}
      .meta{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 16px;margin:12px 0 18px;font-size:13px}
      table{width:100%;border-collapse:collapse;font-size:11px} th,td{border:1px solid #cbd7e6;padding:6px;text-align:left;vertical-align:top} th{background:#f3f6fa}
      .total{text-align:right;margin:12px 0 28px;font-weight:700}
      .signatures{display:grid;grid-template-columns:1fr 1fr;gap:42px;margin-top:42px}
      .sign{border-top:1px solid #182334;text-align:center;padding-top:8px;min-height:60px}
      button{margin-bottom:12px} @media print{button{display:none} body{margin:10mm}}
    </style></head><body>
    <button onclick="window.print()">พิมพ์ / Save PDF</button>
    <header><img src="${esc(logoSrc)}" alt=""><div><h1>Purchase Requisition</h1><p>${esc(labName)} Lab Stock</p></div></header>
    <section class="meta">
      <div><strong>เลขที่ PR:</strong> ${esc(prNo)}</div>
      <div><strong>วันที่ขอซื้อ:</strong> ${esc(meta.request_date || dateInput(new Date()))}</div>
      <div><strong>แผนก:</strong> ${esc(meta.department || "")}</div>
      <div><strong>ผู้ขอซื้อ:</strong> ${esc(meta.requester || state.user?.username || "")}</div>
      <div><strong>ผู้อนุมัติ:</strong> ${esc(meta.approver || "")}</div>
      <div><strong>สถานะ:</strong> ${esc(prStatusLabel(meta.status||'DRAFT'))}</div>
      <div><strong>อนุมัติโดย:</strong> ${esc(meta.approved_by || "")}</div>
      <div><strong>อนุมัติเมื่อ:</strong> ${esc(formatDateTime(meta.approved_at || ""))}</div>
    </section>
    <table><thead><tr><th>#</th><th>รายการ</th><th>Supplier</th><th>Stock ณ วันขอซื้อ</th><th>จำนวนขอซื้อ</th><th>หน่วย</th>${priceHeaders}<th>เหตุผล</th></tr></thead><tbody>${rows}</tbody></table>
    ${totalBlock}
    <section class="signatures"><div class="sign">ผู้สั่งซื้อ / ผู้ขอซื้อ</div><div class="sign">ผู้บริหาร / ผู้อนุมัติ</div></section>
    </body></html>`);
  win.document.close();
}

function setDefaultPrMeta() {
  const form = $("#prMetaForm");
  form.request_date.value = todayText();
  form.requester.value = state.user?.username || "";
  form.pr_no.value = "";
  form.department.value = form.department.value || "Laboratory";
  renderPurchaseRequisition();
}

function resetPurchaseRequisitionEditor() {
  state.editingPrId = "";
  state.prRows = [];
  $("#prEditBanner").textContent = "";
  $("#prEditBanner").classList.add("hidden");
  $("#cancelEditPrBtn").classList.add("hidden");
  $("#submitPrBtn").textContent = "ส่งใบ PR เพื่ออนุมัติ";
  setDefaultPrMeta();
}

function defaultPrQty(row) {
  const subPerMain = Math.max(1, Number(row.sub_per_main || 1));
  const shortage = Math.max(0, Number(row.reorder_point_sub || 0) - Number(row.qty_sub || 0));
  return Math.max(1, Math.ceil(shortage / subPerMain));
}

function prReason(row) {
  if (row.status === "CRITICAL") return "Stock หมด";
  if (row.status === "REORDER") return "Stock ต่ำกว่า Safety Stock";
  if (row.status === "EXPIRED") return "มีรายการหมดอายุใน Stock";
  if (row.status === "EXPIRING") return "ใกล้หมดอายุ";
  return "ต้องการสั่งซื้อเพิ่มเติม";
}

async function saveItem(e) {
  e.preventDefault();
  const form = e.target;
  const data = formData(form);
  data.has_sub_unit = form.has_sub_unit.checked ? 1 : 0;
  if (!data.has_sub_unit) { data.sub_unit = data.main_unit; data.sub_per_main = 1; data.unit_price = data.main_unit_price; }
  if (data.item_id) {
    await api(`/api/items/${encodeURIComponent(data.item_id)}`, { method: "PUT", body: data });
    toast("บันทึกแก้ไขรายการสินค้าแล้ว");
  } else {
    await api("/api/items", { method: "POST", body: data });
    toast("เพิ่มรายการสินค้าแล้ว");
  }
  resetItemForm();
  $("#itemDialog").close();
  await Promise.all([refreshItems(), refreshDashboard(), refreshSuppliers()]);
}

function openNewItemDialog() {
  resetItemForm();
  renderSupplierOptions('');
  $("#itemDialogTitle").textContent = "เพิ่มสินค้าใหม่";
  $("#itemDialog").showModal();
  $("#itemForm").reagent_name.focus();
}

function editItem(id) {
  const item = state.items.find((x) => x.item_id === id);
  const form = $("#itemForm");
  renderSupplierOptions(item.supplier_id);
  renderMachineOptions(item.machine);
  Object.entries(item).forEach(([k, v]) => { if (form[k]) form[k].value = v ?? ""; });
  form.item_id.value = id;
  form.has_sub_unit.checked = Number(item.has_sub_unit ?? 1) === 1;
  syncItemUnits();
  $("#saveItemBtn").textContent = "บันทึกแก้ไขรายการ";
  $("#itemDialogTitle").textContent = "แก้ไขรายการสินค้า";
  $("#itemDialog").showModal();
  form.reagent_name.focus();
}

async function deleteItem(id) {
  const item = state.items.find((x) => x.item_id === id);
  if (!(await confirmBox("ยืนยันลบรายการสินค้า", `ต้องการลบ ${item?.reagent_name || id} ใช่ไหม?`))) return;
  await api(`/api/items/${encodeURIComponent(id)}`, { method: "DELETE" });
  await Promise.all([refreshItems(), refreshDashboard()]);
  toast("ลบรายการแล้ว");
}

async function toggleItemActive(id) {
  const item = state.items.find((x) => x.item_id === id);
  const active = Number(item?.is_active ?? 1) === 1;
  const nextText = active ? "Inactive" : "Active";
  const message = active
    ? `ตั้ง ${item?.reagent_name || id} เป็น Inactive ใช่ไหม? รายการนี้จะไม่แสดงใน Dashboard และไม่ถูกคำนวณสถานะ/มูลค่า Stock`
    : `เปิด ${item?.reagent_name || id} กลับมาเป็น Active ใช่ไหม? รายการนี้จะกลับไปคำนวณใน Dashboard ตามปกติ`;
  if (!(await confirmBox(`ยืนยัน ${nextText} รายการสินค้า`, message))) return;
  await api(`/api/items/${encodeURIComponent(id)}/active`, { method: "PUT", body: { is_active: active ? 0 : 1 } });
  await Promise.all([refreshItems(), refreshDashboard(), refreshStock(), refreshReprintStock(), refreshAuditMaybe()]);
  toast(`เปลี่ยนสถานะเป็น ${nextText} แล้ว`);
}

function resetItemForm() {
  $("#itemForm").reset();
  $("#itemForm").item_id.value = "";
  renderMachineOptions("Manual");
  $("#itemForm").sub_per_main.value = 1;
  $("#itemForm").unit_price.value = 0;
  $("#itemForm").main_unit_price.value = 0;
  $("#itemForm").has_sub_unit.checked = false;
  syncItemUnits();
  $("#saveItemBtn").textContent = "บันทึกรายการ";
  $("#itemDialogTitle").textContent = "เพิ่มสินค้าใหม่";
}

function closeItemDialog() {
  resetItemForm();
  $("#itemDialog").close();
}

let tableLayoutFrame=0;
function resizeItemsTable() {
 scheduleTableLayout();
}
function scheduleTableLayout() {
 if(tableLayoutFrame)return;
 tableLayoutFrame=requestAnimationFrame(()=>{
  tableLayoutFrame=0;
  const section=$(".content > .tab.active");
  if(!section)return;
  const bottomPadding=parseFloat(getComputedStyle($(".content")).paddingBottom) || 12;
  const plans=$$(".table-wrap",section).filter(wrap=>
   !wrap.closest("dialog, .expiry-priority") && wrap.getClientRects().length
  ).map(wrap=>{
   let footer=0;
   let ancestor=wrap;
   // Leave room for pagination and action panels following the table.
   while(ancestor && ancestor!==section) {
    for(let next=ancestor.nextElementSibling;next;next=next.nextElementSibling) {
     if(!next.getClientRects().length)continue;
     const style=getComputedStyle(next);
     footer+=next.getBoundingClientRect().height+
      (parseFloat(style.marginTop)||0)+(parseFloat(style.marginBottom)||0);
    }
    const style=getComputedStyle(ancestor.parentElement);
    footer+=(parseFloat(style.paddingBottom)||0);
    ancestor=ancestor.parentElement;
   }
   const top=wrap.getBoundingClientRect().top+window.scrollY;
   const height=Math.max(200,window.innerHeight-top-footer-bottomPadding-2);
   return {wrap,height:Math.floor(height)};
  });
  for(const {wrap,height} of plans) {
   if(!wrap.classList.contains("viewport-table"))wrap.classList.add("viewport-table");
   const value=height+"px";
   if(wrap.style.getPropertyValue("--table-available-height")!==value)
    wrap.style.setProperty("--table-available-height",value);
  }
 });
}
function bindTableLayout() {
 window.addEventListener("resize",scheduleTableLayout);
 window.visualViewport?.addEventListener("resize",scheduleTableLayout);
 document.addEventListener("toggle",scheduleTableLayout,true);
 const content=$(".content");
 new MutationObserver(scheduleTableLayout).observe(content,{
  childList:true,subtree:true,attributes:true,attributeFilter:["class","hidden","open"],
 });
 document.fonts?.ready.then(scheduleTableLayout);
 scheduleTableLayout();
}

function syncItemUnits() {
  const form = $("#itemForm");
  const enabled = form.has_sub_unit.checked;
  $$('[data-sub-unit-field]', form).forEach((label) => { label.hidden = !enabled; });
  form.sub_unit.disabled = !enabled;
  form.sub_per_main.disabled = !enabled;
  form.unit_price.disabled = !enabled;
  form.sub_unit.required = enabled;
  form.sub_per_main.required = enabled;
  if (!enabled) { form.sub_per_main.value = 1; form.unit_price.value = form.main_unit_price.value; }
}

function calcPrice(mode) {
  const form = $("#itemForm");
  form.dataset.lastPrice = mode;
  const factor = form.has_sub_unit.checked ? Math.max(1, Number(form.sub_per_main.value || 1)) : 1;
  if (mode === "unit") {
    form.main_unit_price.value = (Number(form.unit_price.value || 0) * factor).toFixed(2);
  } else {
    form.unit_price.value = (Number(form.main_unit_price.value || 0) / factor).toFixed(2);
  }
}

async function receiveStock(e) {
  e.preventDefault();
  try {
  const body = formData(e.target);
  if (!body.pr_line_id) {
    await refreshReceiptLines(body.item_id);
    const orders = [...new Set(receiptMatches(body.item_id).map(line=>line.pr_no))];
    if (orders.length) {
      const confirmed = await confirmBox("สินค้านี้มี PO ค้างรับ",
        `PO อ้างอิง PR ${orders.map(esc).join(", ")}<br>หากเป็นของจาก PO ให้กลับไปเลือกใบในช่องรับเข้า หากเป็นของคนละรายการจัดซื้อ ให้ยืนยันรับเข้าทั่วไป`);
      if (!confirmed) { e.target.pr_line_id.focus(); return; }
      body.confirm_manual_receipt = true;
    }
  }
  const res = await stockWrite("/api/receive", body);
  state.lastLabelOperation = res.operation_id;
  state.lastLabels = res.labels;
  $("#lastLabels").classList.remove("hidden");
  $("#lastLabelsList").innerHTML = res.labels.map((l) => `<span class="chip">${esc(l.code)} ${l.type === "main" ? "(หน่วยหลัก)" : ""}</span>`).join("");
  $("#receiveDialog").close();
  await Promise.all([refreshDashboard(), refreshStock(), refreshReprintStock(), refreshLotOptions(), refreshAuditMaybe()]);
  if(e.target.pr_line_id.value){await refreshPurchaseRequisitions();if(state.backOrders)await refreshBackOrders();}
  if (await confirmBox("พิมพ์ QR code", "ต้องการเปิดหน้าพิมพ์ / Save PDF ตอนนี้ไหม?")) await printLabels(res.labels);
  } catch(error) { toast(error.message,true); }
}

async function refreshLotOptions() {
  const form = $("#receiveForm");
  const itemId = form.item_id.value;
  if (!itemId) {
    state.lotOptions = [];
    if ($("#lotOptions")) $("#lotOptions").innerHTML = "";
    if ($("#lotHint")) $("#lotHint").textContent = "เลือก Lot เดิมหรือพิมพ์ Lot ใหม่ได้";
    return;
  }
  const res = await api(`/api/lots?item_id=${encodeURIComponent(itemId)}`);
  state.lotOptions = res.rows;
  $("#lotOptions").innerHTML = res.rows.map((row) =>
    `<option value="${esc(row.lot)}" label="Exp ${esc(row.expiry_date)} | Stock ${Number(row.qty_in_stock || 0)}"></option>`
  ).join("");
  $("#lotHint").textContent = res.rows.length
    ? `พบ Lot เดิมที่ยังไม่หมดอายุ ${res.rows.length} รายการ หรือพิมพ์ Lot ใหม่ได้`
    : "ยังไม่มี Lot เดิมที่ยังไม่หมดอายุ สามารถพิมพ์ Lot ใหม่ได้";
}

function applySelectedLotExpiry() {
  const form = $("#receiveForm");
  const lot = form.lot.value.trim().toLowerCase();
  const match = state.lotOptions.find((row) => String(row.lot || "").toLowerCase() === lot);
  if (match?.expiry_date && !form.expiry_date.value) form.expiry_date.value = match.expiry_date;
}

async function printSelectedReprint() {
  const codes = $$(".reprint-check:checked").map((box) => box.value);
  if (!codes.length) return toast("กรุณาเลือกรายการ QR ที่ต้องการพิมพ์ซ้ำ", true);
  await printReprintRows(codes);
}

async function printReprintRows(codes) {
  const labels = codes.map((code) => {
    const target = state.reprintStock.find((x) => x.barcode.toLowerCase() === code.toLowerCase());
    return stockRowToLabel(target || { barcode: code });
  });
  await printLabels(labels);
}

function stockRowToLabel(row) {
  return {
    code: row.barcode,
    type: Number(row.is_package) ? "main" : "sub",
    lot: row.lot || "",
    expiry: row.expiry_date || "",
    sub_count: row.quantity_sub || 1,
    item: {
      reagent_name: row.reagent_name || "",
      machine: row.machine || "",
      main_unit: row.main_unit || "",
      sub_unit: row.sub_unit || "",
    },
  };
}

async function printLabels(labels) {
  const html = await apiText("/api/labels", { method: "POST", body: { labels, size: $("#labelSize").value } });
  const win = window.open("", "_blank");
  win.document.open();
  win.document.write(html);
  win.document.close();
}

async function consumeFromForm(e) {
  e.preventDefault();
  const form = e.target;
  clearTimeout(state.consumeScanTimer);
  await consumeScannedBarcode(form);
}

function scheduleConsumeScan(e) {
  clearTimeout(state.consumeScanTimer);
  const form = e.target.form;
  const barcode = form.barcode.value.trim();
  if (barcode.length < 8 || !$("#autoScanEnabled").checked) return;
  state.consumeScanTimer = setTimeout(() => consumeScannedBarcode(form), 420);
}

async function consumeScannedBarcode(form) {
  const barcode = form.barcode.value.trim();
  if (!barcode || state.consumeScanBusy) return;
  state.consumeScanBusy = true;
  try {
    await consume({ barcode }, { scanned: true });
    form.barcode.value = "";
    form.barcode.focus();
  } finally {
    state.consumeScanBusy = false;
  }
}

async function manualConsume(code) {
  const target = state.stock.find((x) => x.barcode === code);
  let qty = target?.is_package ? Number(prompt(`QR หน่วยหลักนี้มี ${target.quantity_sub} ${target.sub_unit || "ชิ้น"} ต้องการตัดกี่ชิ้น?`, target.quantity_sub) || 0) : 1;
  if (!qty || qty < 1) return;
  if (!(await confirmBox("ยืนยันตัด Stock แบบ Manual", `ตัด ${esc(target.reagent_name)} Lot ${esc(target.lot)} จำนวน ${qty} ${esc(target.sub_unit || "")}?`))) return;
  await consume({ barcode: code, package_quantity: qty });
}

async function consume(data, options = {}) {
  if(workflowUi.consumeBusy) return toast('กำลังตรวจและบันทึกการสแกน กรุณารอ',true);
  workflowUi.consumeBusy=true;
  try {
    if (workflowUi.busy || readPendingStockWrite()) throw new Error("กรุณาตรวจรายการที่ค้างก่อนทำรายการใหม่");
    if (workflowUi.recent.some(r=>r.barcode.toLowerCase()===data.barcode.toLowerCase()&&Date.now()-r.time<10000)) {
      if (!(await confirmBox("สแกนรหัสเดิมซ้ำ", "รหัสนี้เพิ่งทำรายการใน 10 วินาทีที่ผ่านมา ต้องการตัดเพิ่มจริงหรือไม่?"))) return;
    }
    const form=$("#consumeForm"); data.kind=form.kind?.value||"CONSUME";
    data.reason=form.reason?.value.trim()||""; data.note=data.reason;
    if (data.kind==='DISPOSE' && data.reason.length<3) throw new Error("กรุณาระบุเหตุผลตัดทิ้งอย่างน้อย 3 ตัวอักษร");
    const preview = await api("/api/consume/preview", { method: "POST", body: data });
    if (preview.target.is_package && !data.package_quantity) {
      const qty = prompt(`QR หน่วยหลักนี้มี ${preview.target.quantity_sub} ${preview.target.sub_unit || "ชิ้น"} ต้องการตัดกี่ชิ้น?`, preview.target.quantity_sub);
      if (!qty) return;
      data.package_quantity = qty;
    }
    if (preview.warnings.length && data.kind!=="DISPOSE") {
      const ok = await confirmBox("แจ้งเตือน FEFO", `${preview.warnings.map(esc).join("<br>")}<br><br>ยืนยันว่าจะนำสินค้า QR นี้ออกจาก stock ไปใช้จริงหรือไม่?`);
      if (!ok) return;
      data.confirm_fefo = true;
    }
    const result = await stockWrite("/api/consume",data);
    // Keep the scanner responsive without reading the whole inventory after every scan.
    state.stock = state.stock.flatMap((row) => {
      if (row.barcode !== result.barcode && row.barcode !== result.parent_barcode) return [row];
      const remaining = result.remaining_sub;
      return remaining > 0 ? [{ ...row, quantity_sub: remaining, ...('usable_quantity' in row?{usable_quantity:Math.max(0,Number(row.usable_quantity)-Number(result.consumed||0))}:{}) }] : [];
    });
    ["dashboard", "pr", "reprint", "reports", "settings"].forEach((tab) => state.stockViewsDirty.add(tab));
    renderStock();
    showScanResult(result,preview.target);
    toast(options.scanned ? `ตัด Stock แล้ว: ${preview.target.reagent_name}` : "ตัด Stock แล้ว");
  } catch (error) {
    toast(error.message, true);
  } finally {
    workflowUi.consumeBusy=false;
    if (options.scanned) $("#consumeForm").barcode.focus();
  }
}

async function previewBrandingLogo(e) {
  const file = e.target.files[0];
  if (!file) {
    $("#brandingPreview").src = state.branding.logo_data_url;
    return;
  }
  try {
    const dataUrl = await readLogoFile(file);
    $("#brandingPreview").src = dataUrl;
  } catch (error) {
    e.target.value = "";
    $("#brandingPreview").src = state.branding.logo_data_url;
    toast(error.message, true);
  }
}

async function saveBranding(e) {
  e.preventDefault();
  const form = e.target;
  let logoDataUrl = state.branding.logo_data_url.startsWith("data:") ? state.branding.logo_data_url : "";
  const file = form.logo.files[0];
  if (file) logoDataUrl = await readLogoFile(file);
  const res = await api("/api/settings/branding", {
    method: "PUT",
    body: { lab_name: form.lab_name.value.trim(), logo_data_url: logoDataUrl },
  });
  state.branding = {
    lab_name: res.branding.lab_name,
    logo_data_url: res.branding.logo_data_url || "/logo-medical-trend.png",
  };
  form.logo.value = "";
  applyBranding();
  $("#brandingPreview").src = state.branding.logo_data_url;
  await refreshAuditMaybe();
  toast("บันทึก Logo / ชื่อแล็บแล้ว");
}

async function readLogoFile(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("กรุณาเลือกไฟล์ PNG, JPG หรือ WebP");
  if (file.size > 500 * 1024) throw new Error("ไฟล์โลโก้ใหญ่เกินไป กรุณาใช้ไฟล์ไม่เกิน 500 KB");
  const dataUrl = await fileToDataUrl(file);
  const size = await imageSize(dataUrl);
  if (!size.width || !size.height) throw new Error("ไฟล์รูปไม่ถูกต้อง");
  return dataUrl;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("อ่านไฟล์โลโก้ไม่สำเร็จ"));
    reader.readAsDataURL(file);
  });
}

function imageSize(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("ไฟล์รูปไม่ถูกต้อง"));
    img.src = src;
  });
}

async function saveExpiring(e) {
  e.preventDefault();
  await api("/api/settings/expiring-days", { method: "PUT", body: formData(e.target) });
  await Promise.all([refreshSettings(), refreshDashboard(), refreshAuditMaybe()]);
  toast("บันทึกจำนวนวันใกล้หมดอายุแล้ว");
}

async function optimizeDb() {
  await api("/api/optimize", { method: "POST" });
  await Promise.all([refreshSettings(), refreshAuditMaybe()]);
  toast("ตรวจสอบ/Optimize database แล้ว");
}

async function changeOwnPassword(e) {
  e.preventDefault();
  const form = e.target;
  const data = formData(form);
  if (data.new_password !== data.confirm_password) {
    toast("รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน", true);
    return;
  }
  await api("/api/me/password", { method: "PUT", body: data });
  form.reset();
  await refreshAuditMaybe();
  toast("เปลี่ยนรหัสผ่านเรียบร้อยแล้ว");
}

async function clearDatabase(e) {
  e.preventDefault();
  if (!(await confirmBox("ลบข้อมูลใน Database ทั้งหมด", "ระบบจะลบ stock และซ่อนรายการสินค้าทั้งหมด ยืนยันทำต่อ?"))) return;
  await api("/api/clear", { method: "POST", body: formData(e.target) });
  await refreshAll();
  toast("ลบข้อมูลแล้ว");
}

function verifyBackupFile(data){
 if(!data?.tables||!Array.isArray(data.tables.items)||!Array.isArray(data.tables.stock_units)||!Array.isArray(data.tables.users))throw new Error('ไฟล์นี้ไม่ใช่ JSON Backup ที่ใช้กู้คืนได้');
 if(data.version>=2)for(const [table,rows] of Object.entries(data.tables))if(!Array.isArray(rows)||data.counts?.[table]!==rows.length)throw new Error('ไฟล์ Backup ไม่ครบหรือจำนวนแถวไม่ตรง: '+table);
 return data;
}
async function downloadDatabaseFile(path){
 const response=await fetch(path,{credentials:'same-origin',cache:'no-store'});
 if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error.error||`ดาวน์โหลดไม่สำเร็จ (HTTP ${response.status})`);}
 const contentType=response.headers.get('content-type')||'';
 if(contentType.includes('text/html'))throw new Error('กรุณาเข้าสู่ระบบใหม่ แล้วลองดาวน์โหลดอีกครั้ง');
 const blob=await response.blob();if(!blob.size)throw new Error('ไฟล์ที่ดาวน์โหลดไม่มีข้อมูล');
 let data=null;
 if(path==='/api/backup'){try{data=verifyBackupFile(JSON.parse(await blob.text()));}catch(error){throw new Error('ตรวจสอบไฟล์สำรองไม่ผ่าน: '+error.message);}}
 const name=response.headers.get('content-disposition')?.match(/filename="?([^";]+)"?/)?.[1]||(data?'stock_backup.json':'stock_export.xlsx');
 downloadBlob(blob,name);
 return data;
}
async function restoreBackup(e) {
 e.preventDefault();const form=e.target,file=form.file.files[0],button=form.querySelector('button');
 if(!file)return toast('กรุณาเลือกไฟล์ backup',true);
 button.disabled=true;
 try{
  let data;try{data=verifyBackupFile(JSON.parse(await file.text()));}catch(error){throw new Error('อ่านไฟล์ Backup ไม่สำเร็จ: '+error.message);}
  if(!(await confirmBox('Restore Database',`แทนที่ข้อมูลด้วย Backup: ${data.tables.items.length} สินค้า / ${data.tables.stock_units.length} แถวสต๊อก ระบบจะดาวน์โหลด Backup ปัจจุบันก่อนเริ่ม กรุณาเก็บไฟล์นี้ไว้เพื่อกู้คืนหากจำเป็น`)))return;
  $('#databaseTransferStatus').textContent='กำลังดาวน์โหลด Backup ปัจจุบันก่อน Restore…';
  await downloadDatabaseFile('/api/backup');
  $('#databaseTransferStatus').textContent='กำลังกู้คืนข้อมูล กรุณารอ…';
  await api('/api/restore',{method:'POST',body:{...data,return_safety_backup:false}});
  await refreshAll();$('#databaseTransferStatus').textContent='Restore สำเร็จ มีไฟล์สำรองก่อนกู้คืนใน Downloads';toast('Restore database แล้ว');
 }catch(error){$('#databaseTransferStatus').textContent=error.message;toast(error.message,true);}finally{button.disabled=false;}
}

async function refreshUsers() {
  const res = await api("/api/users");
  state.users = res.rows;
  renderTable($("#usersTable"), [["username", "Username"], ["email", "Email"], ["role", "Role"], ["created_at", "Created"], ["actions", "จัดการ"]],
    res.rows.map((u) => ({ ...u, actions: u.user_id })), {
      actions: (_, user) => `<div class="row-actions"><button data-edit-user="${user.user_id}">แก้ไข</button><button class="danger" data-delete-user="${user.user_id}" ${user.username === "admin" ? "disabled" : ""}>ลบ</button></div>`,
    });
  $$("[data-edit-user]").forEach((btn) => btn.addEventListener("click", () => editUser(btn.dataset.editUser)));
  $$("[data-delete-user]").forEach((btn) => btn.addEventListener("click", () => deleteUser(btn.dataset.deleteUser)));
}

function editUser(id) {
  const user = state.users.find((x) => x.user_id === id);
  const form = $("#userForm");
  form.user_id.value = user.user_id;
  form.username.value = user.username;
  form.email.value = user.email || "";
  form.role.value = user.role;
  form.password.value = "";
}

function resetUserForm() { $("#userForm").reset(); $("#userForm").user_id.value = ""; }

async function saveUser(e) {
  e.preventDefault();
  try {
    const data = formData(e.target);
    if (data.user_id) await api(`/api/users/${encodeURIComponent(data.user_id)}`, { method: "PUT", body: data });
    else await api("/api/users", { method: "POST", body: data });
    resetUserForm();
    await Promise.all([refreshUsers(), refreshAuditMaybe(), refreshSettings()]);
    toast("บันทึกผู้ใช้งานแล้ว");
  } catch (error) {
    toast(error.message || "บันทึกผู้ใช้งานไม่สำเร็จ", true);
  }
}

async function deleteUser(id) {
  const user = state.users.find((x) => x.user_id === id);
  if (!(await confirmBox("ลบผู้ใช้งาน", `ลบผู้ใช้งาน ${user.username}?`))) return;
  await api(`/api/users/${encodeURIComponent(id)}`, { method: "DELETE" });
  await Promise.all([refreshUsers(), refreshAuditMaybe(), refreshSettings()]);
}

async function refreshAuditMaybe() { if (state.user?.role === "admin") await refreshAudit(); }

async function refreshAudit() {
  const res = await api("/api/audit");
  state.audits = res.rows;
  renderTable($("#auditTable"), [["timestamp", "เวลา"], ["username", "User"], ["action", "Action"], ["target_type", "Type"], ["target_id", "Target"], ["result", "Result"], ["details", "Details"]], res.rows);
}

const mobileRecordLayouts = {
  inventoryReportTable:["reagent_name","quantity","unit","lot","expiry_date"],
  shelfLifeSuppliersTable:["supplier_name","average_days","grade","samples"],
  shelfLifeItemsTable:["item_name","average_days","grade","samples"],
  shelfLifeReceiptsTable:["item_name","supplier_name","lot","days","grade"],
  itemsTable: ["reagent_name", "active_label", "stock_quantity", "machine"],
  prRequestsTable: ["pr_no", "status", "suppliers", "request_date"],
  prArchiveTable: ["pr_no", "suppliers", "request_date"],
  prArchiveDetailsTable: ["item_name", "order_qty", "unit", "received_qty", "remaining_qty"],
};

function renderTable(table, cols, rows, formatters = {}, rowClass = null) {
  const wrap=table.closest('.table-wrap');if(wrap){wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','ตารางข้อมูล เลื่อนดูคอลัมน์เพิ่มเติมได้');}
  const records = rows.map(row => ({row, fields: cols.map(([key, label]) => ({
    key,
    label,
    value: formatters[key] ? formatters[key](row[key] ?? "", row) : formatDisplayValue(key, row[key] ?? ""),
  }))}));
  table.innerHTML = `<thead><tr>${cols.map(([key, label]) => `<th scope="col" data-key="${key}">${label}</th>`).join("")}</tr></thead><tbody></tbody>`;
  const stack = table.classList.contains("stack-on-phone");
  $("tbody", table).innerHTML = records.map(({row, fields}) =>
    `<tr class="${rowClass ? rowClass(row) : ""}">${fields.map(({key, label, value}) => `<td data-key="${key}"${stack ? ` data-label="${esc(label)}"` : ""}>${value}</td>`).join("")}</tr>`
  ).join("");
  if (!records.length && table.id !== "qualityShipmentsTable") {
    const message = table.id === "prTable" ? "เลือกสินค้าจากรายการแนะนำ หรือกดเพิ่มรายการเอง" : "ไม่พบรายการ";
    $("tbody",table).innerHTML = `<tr class="empty-row"><td colspan="${cols.length}">${message}</td></tr>`;
  }
  delete table.dataset.sortIndex;
  $$("th", table).forEach(th => {
    if (["actions","action","select","dispose_action"].includes(th.dataset.key) || records.length < 2) return;
    th.tabIndex = 0;
    th.title = "เรียงตาม" + th.textContent;
    th.addEventListener("click", () => sortTable(table, th.cellIndex));
    th.addEventListener("keydown", event=>{
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        th.click();
      }
    });
  });
  const layout = mobileRecordLayouts[table.id];
  if (layout) renderMobileRecords(wrap, $(`#${table.id}Cards`), records, layout);
}

function renderMobileRecords(tableWrap, host, records, [titleKey, ...summaryKeys]) {
  tableWrap.classList.add("mobile-record-table");
  const fieldHtml = ({key, label, value}) => `<div data-key="${key}"><dt>${esc(label)}</dt><dd>${value || "—"}</dd></div>`;
  host.innerHTML = records.map(({fields}) => {
    const title = fields.find(field => field.key === titleKey);
    const summary = summaryKeys.map(key => fields.find(field => field.key === key)).filter(Boolean);
    const detail = fields.filter(field => field.key !== titleKey && !summaryKeys.includes(field.key));
    return `<article class="mobile-record">
      <h4 data-key="${titleKey}">${title?.value || "—"}</h4>
      <dl class="mobile-record-fields">${summary.map(fieldHtml).join("")}</dl>
      <details><summary>รายละเอียดเพิ่มเติม</summary><dl class="mobile-record-fields">${detail.map(fieldHtml).join("")}</dl></details>
    </article>`;
  }).join("") || '<p class="muted">ไม่พบรายการ</p>';
}

function formatDisplayValue(key, value) {
  if (isDateTimeKey(key)) return esc(formatDateTime(value));
  if (isDateOnlyKey(key)) return esc(formatDateOnly(value));
  return esc(value);
}

function isDateTimeKey(key) {
  return ["timestamp", "created_at", "updated_at", "received_at", "used_at"].includes(key);
}

function isDateOnlyKey(key) {
  return ["expiry", "expiry_date", "request_date"].includes(key);
}

function sortTable(table, index) {
  const tbody = $("tbody", table);
  const rows = $$("tr", tbody);
  const asc = table.dataset.sortIndex == index ? table.dataset.sortDir !== "asc" : true;
  rows.sort((a, b) => compare(a.children[index]?.innerText || "", b.children[index]?.innerText || "", asc));
  rows.forEach((r) => tbody.appendChild(r));
  table.dataset.sortIndex = index;
  table.dataset.sortDir = asc ? "asc" : "desc";
  $$("th",table).forEach(th=>{
    if (th.cellIndex === index) th.setAttribute("aria-sort",asc ? "ascending" : "descending");
    else th.removeAttribute("aria-sort");
  });
}

function compare(a, b, asc) {
  const na = Number(a.replace(/,/g, "")); const nb = Number(b.replace(/,/g, ""));
  const da = Date.parse(a); const db = Date.parse(b);
  let v = Number.isFinite(na) && Number.isFinite(nb) ? na - nb : (!Number.isNaN(da) && !Number.isNaN(db) ? da - db : a.localeCompare(b, "th"));
  return asc ? v : -v;
}

async function api(path, opts = {}) {
  const res = await fetch(path, jsonOpts(opts));
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), {status:res.status,auth:data.auth});
  return data;
}

async function apiText(path, opts = {}) {
  const res = await fetch(path, jsonOpts(opts));
  if (!res.ok) throw new Error(await res.text());
  return res.text();
}

function jsonOpts(opts) {
  const out = { ...opts, headers: { ...(opts.headers || {}) } };
  if (out.body && !(out.body instanceof FormData)) {
    out.headers["content-type"] = "application/json";
    out.body = JSON.stringify(out.body);
  }
  return out;
}

function formData(form) { return Object.fromEntries(new FormData(form).entries()); }
function enter(fn) { return (e) => { if (e.key === "Enter") { e.preventDefault(); fn(); } }; }
function money(v) { return Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function esc(v) { return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function todayText() { return dateInput(new Date()); }
function formatDateOnly(value) {
  if (!value) return "";
  const text = String(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleDateString("en-GB", { timeZone: "Asia/Bangkok", day: "2-digit", month: "2-digit", year: "numeric" });
}
function formatDateTime(value) {
  if (!value) return "";
  const text = String(value);
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text) ? text.replace(" ", "T") : text;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleString("en-GB", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).replace(",", "");
}
function parseLocalDate(value) {
  const [y, m, d] = String(value).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}
function dateInput(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function nextClientId(prefix) { return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`; }

function toast(message, bad = false) {
  const el = $("#toast");
  el.textContent = message;
  el.style.background = bad ? "#9f1d16" : "#10213f";
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 3800);
}

async function confirmBox(title, html) {
  const dialog = $("#confirmDialog");
  dialog.returnValue = "";
  $("#confirmTitle").textContent = title;
  $("#confirmBody").innerHTML = html;
  dialog.showModal();
  const value = await new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true }));
  return value === "ok";
}

function downloadBlob(blob,filename){
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;
 document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function downloadJson(data, filename) {
 downloadBlob(new Blob([JSON.stringify(data)],{type:'application/json'}),filename);
}

// Durable client request IDs let a lost response be checked or retried safely.
function pendingStockKey(){ return `stock-pending:${state.user?.username||'anonymous'}`; }
function readPendingStockWrite(){
 try{return JSON.parse(localStorage.getItem(pendingStockKey())||'null');}catch{return null;}
}
function showPendingStockWrite(){
 const pending=readPendingStockWrite(),panel=$('#pendingStockWrite');
 if(!panel)return;
 panel.classList.toggle('hidden',!pending);
 if(pending)$('#pendingStockText').textContent=`${pending.path} · รหัส ${pending.body.request_id} · ${formatDateTime(pending.created_at)}`;
}
async function stockWrite(path,data){
 if(workflowUi.busy)throw new Error('กำลังบันทึก กรุณารอผล');
 if(readPendingStockWrite())throw new Error('มีรายการที่ยังไม่ยืนยันผล กรุณาตรวจสถานะหรือส่งคำขอเดิมอีกครั้ง');
 const command={path,body:{...data,request_id:crypto.randomUUID()},created_at:new Date().toISOString()};
 // Fail before sending if this browser cannot persist the recovery key.
 localStorage.setItem(pendingStockKey(),JSON.stringify(command));showPendingStockWrite();
 return sendPendingStockWrite(command);
}
async function sendPendingStockWrite(command){
 if(workflowUi.busy)throw new Error('กำลังบันทึก กรุณารอผล');
 workflowUi.busy=true;
 try{
  const result=await api(command.path,{method:'POST',body:command.body});
  localStorage.removeItem(pendingStockKey());showPendingStockWrite();return result;
 }catch(error){
  // A client validation error confirms no mutation. Server/network errors are uncertain.
  if(error.status>=400&&error.status<500){localStorage.removeItem(pendingStockKey());showPendingStockWrite();throw error;}
  try{
   const status=await api(`/api/operations/status?request_id=${encodeURIComponent(command.body.request_id)}`);
   if(status.found){localStorage.removeItem(pendingStockKey());showPendingStockWrite();return {...status.result,replayed:true};}
  }catch{}
  showPendingStockWrite();throw new Error('ยังยืนยันผลบันทึกไม่ได้ อย่าทำรายการใหม่ ให้ใช้ตรวจสถานะหรือส่งคำขอเดิมอีกครั้ง');
 }finally{workflowUi.busy=false;}
}
async function recoverPendingStockWrite(retry){
 const command=readPendingStockWrite();if(!command||workflowUi.busy)return;
 try{
  let result;
  if(retry)result=await sendPendingStockWrite(command);
  else{
   const status=await api(`/api/operations/status?request_id=${encodeURIComponent(command.body.request_id)}`);
   if(!status.found){toast('ยังไม่พบรายการที่บันทึกสำเร็จ สามารถส่งคำขอเดิมอีกครั้งได้โดยใช้ปุ่มด้านล่าง',true);return;}
   result=status.result;localStorage.removeItem(pendingStockKey());showPendingStockWrite();
  }
  clearReversedLabels(result);
  if(result.labels?.length)showWorkflowLabels(result.labels,result.operation_id);
  if(command.path==='/api/consume')showScanResult(result,{reagent_name:result.item_name});
  await refreshAll();toast('ยืนยันผลสำเร็จ · '+result.operation_id);
 }catch(error){toast(error.message,true);}
}
function showWorkflowLabels(labels,operationId){
 state.lastLabelOperation=operationId;
 state.lastLabels=labels;
 $('#lastLabels').classList.remove('hidden');
 $('#lastLabelsList').innerHTML=labels.map(l=>`<span class="chip">${esc(l.code)}</span>`).join('');
 // Printing is also available after recovering a response or a count adjustment.
 const panel=$('#workflowLabels');
 if(panel){panel.hidden=!labels.length;}
}
function workflowTypeLabel(kind){return ({RECEIVE:'รับเข้า',CONSUME:'นำไปใช้',VERIFY_SAMPLE:'นำไปทวนสอบ',REVERSAL_VERIFY_SAMPLE:'คืนจากการทวนสอบ',DISPOSE:'ตัดทิ้ง',ADJUSTMENT:'ปรับยอด',COUNT_DRAFT:'บันทึกผลนับ',COUNT_CANCEL:'ยกเลิกผลนับ',REVERSAL:'กลับรายการ',LOT_EDIT:'แก้ไขข้อมูล Lot',REVERSAL_RECEIVE:'กลับการรับเข้า',REVERSAL_CONSUME:'คืนจากการใช้',REVERSAL_DISPOSE:'คืนจากการตัดทิ้ง',REVERSAL_ADJUSTMENT:'กลับการปรับยอด'})[kind]||kind;}
function showScanResult(result,target){
 const row={barcode:result.barcode,item:result.item_name||target.reagent_name,lot:result.lot||target.lot,quantity:result.consumed,unit:result.unit||target.sub_unit||'',time:Date.now(),kind:result.kind||'CONSUME'};
 if(!workflowUi.recent.some(r=>r.operation_id===result.operation_id))workflowUi.recent.unshift({...row,operation_id:result.operation_id});
 workflowUi.recent=workflowUi.recent.slice(0,10);
 $('#scanFeedback').textContent=`สำเร็จ: ${workflowTypeLabel(row.kind)} ${row.item} · Lot ${row.lot} · ${row.quantity} ${row.unit} · คงเหลือใน QR นี้ ${result.remaining_sub} ${row.unit}`;
 $('#recentScans').innerHTML='<strong>รายการสแกนล่าสุด (ในหน้านี้)</strong>'+workflowUi.recent.map(r=>`<p>${esc(new Date(r.time).toLocaleTimeString('th-TH'))} · ${esc(workflowTypeLabel(r.kind))} ${esc(r.item)} · Lot ${esc(r.lot)} · ${esc(r.quantity)} ${esc(r.unit)} · ${esc(r.barcode)}</p>`).join('');
}
function bindWorkflowUi(){
 const safe=fn=>async event=>{try{await fn(event);}catch(error){toast(error.message,true);}};
 $('#refreshOperationsBtn').addEventListener('click',safe(()=>refreshOperations()));
 $('#moreOperationsBtn').addEventListener('click',safe(()=>refreshOperations(true)));
 $('#refreshCountsBtn').addEventListener('click',safe(refreshCounts));
 $('#countForm').addEventListener('submit',safe(async event=>{
  event.preventDefault();if(!$('#countForm').item_id.value){$('#countItemSearch').setCustomValidity('กรุณาเลือกสินค้าจากผลการค้นหา');$('#countItemSearch').reportValidity();return;}const body=formData(event.target);
  const res=await stockWrite('/api/stock-counts',body);
  toast(`บันทึกผลนับแล้ว: ในระบบ ${res.system_qty} / นับจริง ${res.counted_qty} / ต่าง ${res.difference}`);
  await refreshCounts();
 }));
 $('#countItemSearch').addEventListener('input',safe(async()=>{
  const form=$('#countForm'),search=$('#countItemSearch');
  search.setCustomValidity('');
  const item=state.items.find(i=>Number(i.is_active??1)&&countItemLabel(i)===search.value);
  const next=item?.item_id||'';
  if(form.item_id.value===next)return;
  form.item_id.value=next;form.lot.value='';form.expiry_date.value='';
  await refreshCountLots();
 }));
 $('#countLotSelect').addEventListener('change',()=>{
  const selected=$('#countLotSelect').selectedOptions[0];
  $('#countForm').lot.value=selected.dataset.lot||'';
  $('#countForm').expiry_date.value=selected.dataset.expiry||'';
 });
 $('#checkPendingWrite').addEventListener('click',()=>recoverPendingStockWrite(false));
 $('#retryPendingWrite').addEventListener('click',()=>recoverPendingStockWrite(true));
 $('#receiveForm').pr_line_id.addEventListener('change',updateReceiptHint);
 $('#autoScanEnabled').addEventListener('change',()=>clearTimeout(state.consumeScanTimer));
 $('#consumeForm').kind.addEventListener('change',()=>{
  $('#consumeForm').reason.required=$('#consumeForm').kind.value==='DISPOSE';
  $('#consumeForm').reason.minLength=$('#consumeForm').kind.value==='DISPOSE'?3:0;
 });
 $('#printWorkflowLabels').addEventListener('click',()=>printLabels(state.lastLabels));
}
async function refreshOperations(append=false){
 const res=await api('/api/operations'+(append&&workflowUi.cursor?`?before=${encodeURIComponent(workflowUi.cursor)}`:''));
 workflowUi.operations=append?[...workflowUi.operations,...res.rows]:res.rows;workflowUi.cursor=res.next_cursor;
 $('#moreOperationsBtn').hidden=!res.next_cursor;
 renderTable($('#operationsTable'),[['created_at','เวลา'],['kind','ประเภท'],['reagent_name','สินค้า'],['lot','Lot'],['quantity','จำนวน'],['unit','หน่วย'],['shelf_life_days','Shelf life (วัน)'],['shelf_life_grade','เกรด'],['username','ผู้ทำรายการ'],...(canViewPrices()?[['reason','เหตุผล']]:[]),['operation_id','รหัสรายการ'],['action','การดำเนินการ']],workflowUi.operations,{
  kind:workflowTypeLabel,
  action:(_,row)=>['COUNT_DRAFT','COUNT_CANCEL'].includes(row.kind) ? '<span class="muted">ไม่ปรับสต๊อก</span>' :
   `<button data-detail-operation="${esc(row.operation_id)}">${row.kind==='RECEIVE'?'การจัดส่ง / QR':'ดู QR'}</button>`+(row.reversed_by?'กลับรายการแล้ว':state.user.role==='admin'&&['RECEIVE','CONSUME','DISPOSE','ADJUSTMENT','VERIFY_SAMPLE'].includes(row.kind)?`<button data-reverse-operation="${esc(row.operation_id)}">กลับรายการ</button>`:''),
 });
 $$('[data-detail-operation]').forEach(button=>button.addEventListener('click',async()=>{
  try { const result=await api(`/api/operations/${encodeURIComponent(button.dataset.detailOperation)}/units`);$('#operationDetailsRows').innerHTML='';if(result.shipment){const shipment=result.shipment,inspection=shipment.inspection,condition={NOT_RECORDED:'ยังไม่ได้บันทึก',INTACT:'สมบูรณ์',DAMAGED:'ชำรุด',OTHER:'อื่น ๆ'};const summary=document.createElement('p');summary.textContent=`การจัดส่ง ${shipment.shipment_id} · Lot ${shipment.lot} · ${shipment.quantity_sub} ${shipment.unit} · ${result.reversed?'กลับรายการแล้ว · ':''}ยังไม่ประเมินคุณภาพ / ยังไม่ใช่ผลปล่อยใช้ · ใบส่งของ: ${inspection.delivery_reference||'ไม่ระบุ'} · บรรจุภัณฑ์: ${condition[inspection.packaging_condition]||inspection.packaging_condition} · อุณหภูมิ: ${inspection.transport_temperature_c===null?'ไม่ได้วัด':inspection.transport_temperature_c+' °C'}`+(inspection.observation?' · ข้อสังเกต: '+inspection.observation:'');$('#operationDetailsRows').appendChild(summary);}renderTable($('#operationDetailsRows').appendChild(document.createElement('table')),[['barcode','QR'],['after_status','สถานะหลังทำรายการ'],['current_status','สถานะปัจจุบัน']],result.rows);$('#operationDetailsDialog').showModal(); }catch(error){toast(error.message,true);}
 }));
 $$('[data-reverse-operation]').forEach(button=>button.addEventListener('click',async()=>{
  const why=prompt('ระบุเหตุผลการกลับรายการ (อย่างน้อย 3 ตัวอักษร)');if(!why)return;
  const row=workflowUi.operations.find(r=>r.operation_id===button.dataset.reverseOperation);
  if(!await confirmBox('ยืนยันกลับรายการ',`${esc(workflowTypeLabel(row.kind))} ${esc(row.reagent_name)} · Lot ${esc(row.lot)} · ${row.quantity} ${esc(row.unit)}<br>เหตุผล: ${esc(why)}<br>ระบบจะเปลี่ยนสถานะ QR และคืน/หักยอดตามรายการเดิม โดยเก็บประวัติไว้ ต้องการดำเนินการหรือไม่?`))return;
  try{const result=await stockWrite(`/api/operations/${encodeURIComponent(button.dataset.reverseOperation)}/reverse`,{reason:why});await Promise.all([refreshOperations(),refreshAfterReversal(result)]);toast('กลับรายการสำเร็จ');}catch(error){toast(error.message,true);}
 }));
}
function countItemLabel(item){return `${item.reagent_name} (${item.sub_unit||item.main_unit}) · ${item.item_id}`;}
function countActions(row) {
  const id=esc(row.count_id);
  if (row.status==='CANCELLED' || row.reversed_by) {
    return `<button type="button" data-recount="${id}">นับใหม่</button>`;
  }
  if (state.user.role!=='admin') return '';
  if (row.status==='PENDING') {
    return `<div class="count-actions">
      <button type="button" data-approve-count="${id}">ตรวจและยืนยัน</button>
      <button type="button" data-undo-count="${id}" class="warning">ยกเลิกผลนับ</button>
    </div>`;
  }
  if (row.status==='APPROVED' && row.operation_id) {
    return `<button type="button" data-undo-count="${id}" class="warning">กลับรายการ</button>`;
  }
  return '';
}

function countStatus(value,row) {
  const [label,tone]=row.reversed_by ? ['กลับรายการแล้ว','INACTIVE']
    : value==='CANCELLED' ? ['ยกเลิกแล้ว','INACTIVE']
    : value==='APPROVED' ? ['ยืนยันแล้ว','APPROVED'] : ['รอยืนยัน','PENDING'];
  const badge=`<span class="badge ${tone}">${label}</span>`+
    (row.approved_by ? `<small>ยืนยันโดย ${esc(row.approved_by)}</small>` : '');
  if (!row.undone_by || state.user.role!=='admin') return badge;
  return badge+`<details><summary>ดูเหตุผล</summary>${esc(row.undo_reason)}<br>${esc(row.undone_by)} · ${esc(formatDateTime(row.undone_at))}</details>`;
}

function countUndoAction(row) {
  if (state.user.role!=='admin' || row.reversed_by) return null;
  if (row.status==='PENDING') return {
    title:'ยกเลิกผลนับ', path:'/api/stock-counts/'+encodeURIComponent(row.count_id)+'/cancel',
    impact:'รายการนี้ยังไม่ได้ปรับยอด การยกเลิกจะไม่เปลี่ยนสต๊อกหรือ QR และจะเก็บประวัติเดิมไว้',
    success:'ยกเลิกผลนับแล้ว ยอดสต๊อกไม่เปลี่ยนแปลง',
  };
  if (row.status!=='APPROVED' || !row.operation_id) return null;
  const delta=row.system_qty-row.counted_qty;
  const effect=delta>0 ? `คืน ${delta} ${row.unit} เข้าคลังตาม QR เดิม`
    : delta<0 ? `หัก ${-delta} ${row.unit} ออกจากคลัง และยกเลิก QR ที่เพิ่มจากการนับครั้งนี้`
    : 'ผลต่างเป็นศูนย์ ยอดสต๊อกจะไม่เปลี่ยนแปลง';
  return {
    title:'กลับรายการตรวจนับ', path:'/api/operations/'+encodeURIComponent(row.operation_id)+'/reverse',
    impact:effect+' หาก QR ที่เกี่ยวข้องมีรายการถัดไป หรือมีผลนับที่ยืนยันใหม่กว่า ระบบจะไม่กลับรายการ',
    success:'กลับรายการตรวจนับแล้ว',
  };
}

function openCountUndo(row) {
  const action=countUndoAction(row);
  if (!action) return;
  const dialog=$('#countUndoDialog'), form=$('#countUndoForm'), error=$('#countUndoError');
  const submit=$('#countUndoSubmit'), close=$('#countUndoClose');
  form.reset();
  error.hidden=true;
  $('#countUndoTitle').textContent=action.title;
  $('#countUndoItem').textContent=row.reagent_name+' ('+row.unit+')';
  $('#countUndoLot').textContent=`Lot ${row.lot} · หมดอายุ ${formatDateOnly(row.expiry_date)} · นับเมื่อ ${formatDateTime(row.created_at)}`;
  $('#countUndoSystem').textContent=row.system_qty;
  $('#countUndoActual').textContent=row.counted_qty;
  $('#countUndoDelta').textContent=row.counted_qty-row.system_qty;
  $('#countUndoImpact').textContent=action.impact;
  submit.textContent='ยืนยัน'+action.title;
  submit.disabled=close.disabled=false;
  close.onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(close.disabled)event.preventDefault();};
  form.onsubmit=async event=>{
    event.preventDefault();
    const why=form.reason.value.trim();
    if (submit.disabled) return;
    if (why.length<3) {
      error.textContent='ระบุเหตุผลอย่างน้อย 3 ตัวอักษร';
      error.hidden=false;
      form.reason.focus();
      return;
    }
    submit.disabled=close.disabled=true;
    error.hidden=true;
    let result;
    try {
      result=await stockWrite(action.path,{reason:why});
    } catch (e) {
      close.disabled=false;
      submit.disabled=e.status===409 || !!readPendingStockWrite();
      error.textContent=e.message;
      error.hidden=false;
      if(e.status===409) refreshCounts().catch(err=>toast(err.message,true));
      return;
    }
    dialog.close();
    const countForm=$('#countForm');
    if (countForm.item_id.value===row.item_id && countForm.lot.value===row.lot && countForm.expiry_date.value===row.expiry_date &&
        countForm.counted_qty.value===String(row.counted_qty) && countForm.reason.value.trim()===row.reason) {
      countForm.counted_qty.value='';
      countForm.reason.value='';
    }
    try {
      await Promise.all([refreshCounts(), result.reversed_operation && refreshAfterReversal(result)]);
      toast(action.success+' · กดนับใหม่เพื่อกรอกยอดที่ถูกต้อง');
    } catch (e) {
      toast(action.success+' แต่โหลดข้อมูลล่าสุดไม่ได้ กรุณารีเฟรช',true);
    }
  };
  dialog.showModal();
}

function clearReversedLabels(result) {
  if (!result.reversed_operation || result.reversed_operation!==state.lastLabelOperation) return;
  state.lastLabels=[];
  state.lastLabelOperation=null;
  $('#workflowLabels').hidden=true;
  $('#lastLabels').classList.add('hidden');
  $('#lastLabelsList').innerHTML='';
}

async function refreshAfterReversal(result) {
  clearReversedLabels(result);
  ['dashboard','reprint','reports','pr','settings'].forEach(tab=>state.stockViewsDirty.add(tab));
  await refreshStock();
}

async function prepareRecount(row) {
  const item=state.items.find(i=>i.item_id===row.item_id && Number(i.is_active??1));
  if(!item)throw new Error('ไม่พบสินค้าที่เปิดใช้งานสำหรับการนับใหม่');
  const form=$('#countForm'), search=$('#countItemSearch');
  search.setCustomValidity('');
  search.value=countItemLabel(item);
  form.item_id.value=item.item_id;
  form.lot.value=row.lot;
  form.expiry_date.value=row.expiry_date;
  form.counted_qty.value='';
  form.reason.value='';
  form.counted_qty.focus();
  await refreshCountLots();
}

async function refreshCounts(){
 const form=$('#countForm'),selected=state.items.find(i=>i.item_id===form.item_id.value&&Number(i.is_active??1));
 $('#countItemOptions').innerHTML=state.items.filter(i=>Number(i.is_active??1)).map(item=>`<option value="${esc(countItemLabel(item))}"></option>`).join('');
 if(!selected){form.item_id.value='';$('#countItemSearch').value='';}
 else $('#countItemSearch').value=countItemLabel(selected);
 await refreshCountLots();
 const res=await api('/api/stock-counts');workflowUi.counts=res.rows;
 const columns=[['created_at','วันที่นับ'],['reagent_name','สินค้า'],['lot','Lot / หมดอายุ'],
  ['system_qty','ยอดเดิม'],['counted_qty','นับจริง'],['difference','ผลต่าง'],['unit','หน่วย'],['status','สถานะ'],['actions','จัดการ']];
 renderTable($('#countsTable'),columns,res.rows.map(row=>({...row,difference:row.counted_qty-row.system_qty})),{
  created_at:(value,row)=>`${esc(formatDateTime(value))}<small>นับโดย ${esc(row.created_by)}</small>`,
  reagent_name:(value,row)=>esc(value)+(canViewPrices() ? `<small>${esc(row.reason)}</small>` : ''),
  lot:(value,row)=>`${esc(value)}<small>${esc(formatDateOnly(row.expiry_date))}</small>`,
  status:countStatus,
  actions:(_,row)=>countActions(row),
 });
 $$('[data-undo-count]').forEach(button=>button.addEventListener('click',()=>{
  openCountUndo(res.rows.find(row=>row.count_id===button.dataset.undoCount));
 }));
 $$('[data-recount]').forEach(button=>button.addEventListener('click',()=>{
  prepareRecount(res.rows.find(row=>row.count_id===button.dataset.recount)).catch(error=>toast(error.message,true));
 }));
 $$('[data-approve-count]').forEach(button=>button.addEventListener('click',async()=>{
  const row=workflowUi.counts.find(r=>r.count_id===button.dataset.approveCount);
  if(!await confirmBox('ยืนยันผลตรวจนับ',`${esc(row.reagent_name)} · Lot ${esc(row.lot)} · หมดอายุ ${esc(formatDateOnly(row.expiry_date))}<br>ยอดระบบ ${row.system_qty} → นับจริง ${row.counted_qty} ${esc(row.unit)} (ผลต่าง ${row.counted_qty-row.system_qty})<br>เหตุผล ${esc(row.reason)}<br>หากยอดเคลื่อนไประหว่างนับ ระบบจะให้ตรวจนับใหม่`))return;
  try{const result=await stockWrite(`/api/stock-counts/${encodeURIComponent(row.count_id)}/approve`,{});if(result.labels?.length){showWorkflowLabels(result.labels,result.operation_id);if(await confirmBox('พิมพ์ QR สำหรับยอดที่เพิ่ม','ต้องการพิมพ์ QR สำหรับสินค้าที่ตรวจพบเพิ่มหรือไม่?'))await printLabels(result.labels);}await refreshCounts();await refreshStock();['dashboard','reprint','reports','pr','settings'].forEach(tab=>state.stockViewsDirty.add(tab));toast('ยืนยันผลนับแล้ว');}catch(error){toast(error.message,true);}
 }));
}
async function refreshCountLots(){
 const itemId=$('#countForm').item_id.value,item=state.items.find(i=>i.item_id===itemId);
 $('#countUnit').textContent=item?.sub_unit||item?.main_unit||'หน่วย';
 if(!itemId){$('#countLotSelect').innerHTML='<option value="">ระบุ Lot / วันหมดอายุเอง</option>';return;}
 const result=await api(`/api/stock-counts/lots?item_id=${encodeURIComponent(itemId)}`);
 if($('#countForm').item_id.value!==itemId)return;
 $('#countLotSelect').innerHTML='<option value="">ระบุ Lot / วันหมดอายุเอง</option>'+result.rows.map((row,index)=>`<option value="${index}" data-lot="${esc(row.lot)}" data-expiry="${esc(row.expiry_date)}">${esc(row.lot)} · ${esc(row.expiry_date)} · ${row.quantity} ${esc(item?.sub_unit||'')}</option>`).join('');
 const form=$('#countForm');
 const option=[...$('#countLotSelect').options].find(o=>o.dataset.lot===form.lot.value && o.dataset.expiry===form.expiry_date.value);
 if(option)$('#countLotSelect').value=option.value;
}
function receiptMatches(itemId) {
 const item = state.items.find(row=>row.item_id===itemId);
 return workflowUi.prLines.filter(line=>line.item_id===itemId ||
  (!line.item_id && item && line.item_name.trim().toLowerCase()===item.reagent_name.trim().toLowerCase()));
}
async function refreshReceiptLines(itemId) {
 const item = state.items.find(row=>row.item_id===itemId);
 const params = new URLSearchParams({item_id:itemId || '',item_name:item?.reagent_name || ''});
 const result = await api('/api/pr-receiving?'+params);
 const form = $('#receiveForm');
 if (form.item_id.value!==itemId) return;
 workflowUi.prLines = result.rows;
 const previous = form.pr_line_id.value;
 form.pr_line_id.innerHTML='<option value="">รับเข้าทั่วไป</option>'+result.rows.filter(line=>!line.item_id||line.item_id===itemId).map(line=>`<option value="${esc(line.line_id)}">${esc(line.pr_no)} · ${esc(line.item_name)} · ค้าง ${prLineRemaining(line)} ${esc(line.unit)}</option>`).join('');
 if (result.rows.some(line=>line.line_id===previous)) form.pr_line_id.value=previous;
 updateReceiptHint();
}
function updateReceiptHint(){
 const form=$('#receiveForm'),line=workflowUi.prLines.find(l=>l.line_id===form.pr_line_id.value);
 $('#prReceiptHint').textContent=line
  ? `ขอซื้อ ${line.order_qty} ${line.unit} · รับแล้ว ${line.received_qty} · ค้างรับ ${prLineRemaining(line)} ${line.unit} — ตรวจหน่วยรับเข้าให้ตรงก่อนบันทึก`
  : receiptMatches(form.item_id.value).length ? 'สินค้านี้มี PO ค้างรับ หากรับของตาม PO กรุณาเลือกใบก่อนบันทึก' : '';
 const item=state.items.find(i=>i.item_id===form.item_id.value);
 if(line&&item)form.unit_mode.value=line.unit===item.main_unit?'main':'sub';
}
function prLineRemaining(line) {
 if (line.fulfillment === 'CANCELLED') return 0;
 const quantity = Number(line.order_qty)-Number(line.received_qty || 0);
 return quantity > 1e-9 ? quantity : 0;
}

async function openPrReceiving(prId){
 const row=state.prRequests.find(r=>r.pr_id===prId);if(!row)return;
 $('#prReceivingTitle').textContent=`รับของจาก ${row.pr_no}`;
 $('#prReceivingRows').innerHTML='<table id="prReceivingTable"></table>';
 const admin = canViewPrices();
 const lines = row.items.map(line => ({
  ...line, received_qty:Number(line.received_qty || 0), remaining_qty:prLineRemaining(line),
 }));
 renderTable($('#prReceivingTable'),[
  ['item_name','รายการ'],['order_qty','ขอซื้อ'],['received_qty','รับแล้ว'],['remaining_qty','ค้างรับ'],
  ['unit','หน่วย'],['receive_now','รับครั้งนี้'],['actions','จัดการ'],
 ],lines,{
  receive_now:(_,line)=>line.remaining_qty>0
   ? `<input type="number" min="0" max="${line.remaining_qty}" step="any" value="${line.remaining_qty}" data-pr-receive-qty="${esc(line.line_id)}" class="table-input" aria-label="จำนวนรับ ${esc(line.item_name)}">`
   : '—',
  actions:(_,line)=>{
   if (line.fulfillment === 'CANCELLED') return 'ยกเลิกยอดค้างแล้ว';
   if (!line.remaining_qty) return 'ครบแล้ว';
   const id = esc(line.line_id);
   const receive = `<button type="button" data-open-pr-line="${id}">รับเข้า</button>`;
   const backOrder = line.fulfillment === 'BACK_ORDER' ? '<span>Back Order</span>' :
    admin ? `<button type="button" class="warning" data-po-action="back_order" data-line-id="${id}">ติด Back Order</button>` : '';
   const cancel = admin ? `<button type="button" class="danger" data-po-action="cancel_line" data-line-id="${id}">ยกเลิกยอดค้าง</button>` : '';
   return `<div class="row-actions">${receive}${backOrder}${cancel}</div>`;
  },
 });
 const adminActions = $('#prReceivingAdmin');
 adminActions.innerHTML = admin && row.po_version && !row.has_receipt_history && !lines.some(line=>line.received_qty>0)
  ? '<button type="button" class="danger" data-po-action="cancel_po">ยกเลิก PO</button>' : '';
 const dialog = $('#prReceivingDialog');
 $$('[data-po-action]',dialog).forEach(button=>button.addEventListener('click',async()=>{
  const {poAction,lineId} = button.dataset;
  const line = lines.find(item=>item.line_id===lineId);
  const label = {cancel_po:'ยกเลิกทั้ง PO และกลับไปรออนุมัติ PR',cancel_line:'ยกเลิกยอดค้างของ '+line?.item_name,back_order:'ติด Back Order ให้ '+line?.item_name}[poAction];
  const reason = window.prompt(label+'\nระบุเหตุผล');
  if (!reason?.trim()) return;
  button.disabled = true;
  try {
   await api(`/api/purchase-requisitions/${encodeURIComponent(prId)}/po-resolution`,{method:'PUT',body:{
    action:poAction,line_id:lineId,po_version:row.po_version,reason:reason.trim(),
   }});
   state.stockViewsDirty.add('dashboard');
   if (poAction === 'cancel_po') dialog.close();
   await refreshPurchaseRequisitions();
   if (dialog.open) await openPrReceiving(prId);
   if (state.backOrders) await refreshBackOrders();
   toast(label+'แล้ว');
  } catch (error) { toast(error.message,true); }
  finally { button.disabled = false; }
 }));
 $('#prReceiptItem').closest('label').hidden=!lines.some(line=>!line.item_id && line.remaining_qty>0);
 if (!dialog.open) dialog.showModal();
 $$('[data-open-pr-line]').forEach(button=>button.addEventListener('click',async()=>{
  const line=row.items.find(l=>l.line_id===button.dataset.openPrLine);
  let itemId=line.item_id;
  if(!itemId){itemId=$('#prReceiptItem').value;if(!itemId)return toast('กรุณาเลือกสินค้าสำหรับรายการที่เพิ่มเอง',true);}
  try{const amount=Number($(`[data-pr-receive-qty="${CSS.escape(line.line_id)}"]`).value),item=state.items.find(i=>i.item_id===itemId),factor=Number(item.has_sub_unit)?Number(item.sub_per_main)||1:1;const sub=amount*(line.unit===item.main_unit?factor:1);if(!Number.isFinite(amount)||amount<=0||amount>Number(line.order_qty)-Number(line.received_qty)+1e-9||Math.abs(sub-Math.round(sub))>1e-9)throw new Error('จำนวนรับไม่ถูกต้อง ต้องไม่เกินค้างรับและแปลงเป็นหน่วยเล็กสุดได้ลงตัว');$('#prReceivingDialog').close();await openReceiveDialog(itemId);const form=$('#receiveForm');form.pr_line_id.value=line.line_id;updateReceiptHint();if(line.unit===item.main_unit&&Number.isInteger(amount)){form.unit_mode.value='main';form.quantity.value=amount;}else{form.unit_mode.value=factor>1?'sub':'main';form.quantity.value=Math.round(sub);}}catch(error){toast(error.message,true);}
 }));
 $('#prReceiptItem').innerHTML='<option value="">เลือกสินค้าเมื่อบรรทัด PR เพิ่มเอง</option>'+state.items.map(i=>`<option value="${esc(i.item_id)}">${esc(i.reagent_name)}</option>`).join('');
}

function stockValueChanges(list,filters={}){
 const rows=list.filter(row=>(!filters.machine||row.machine===filters.machine)&&(!filters.supplier||row.supplier===filters.supplier)).map(row=>({...row,change:Math.round((Number(row.closing_value||0)-Number(row.opening_value||0))*100)/100})).filter(row=>Number.isFinite(row.change)&&row.change!==0);
 const byName=(a,b)=>String(a.name||'').localeCompare(String(b.name||''),'th',{numeric:true,sensitivity:'base'});
 rows.sort(filters.sort==='name'?byName:filters.sort==='asc'?(a,b)=>a.change-b.change||byName(a,b):(a,b)=>b.change-a.change||byName(a,b));
 return {rows,max:Math.max(1,...rows.map(row=>Math.abs(row.change)))};
}
function renderInventoryVisual(a,rows,onDetails){
 const host=$('#executiveInventoryVisualBoard');if(!host)return;
 const list=a.inventory||[],sum=key=>list.reduce((total,row)=>total+Number(row[key]||0),0);
 const opening=sum('opening_value'),closing=sum('closing_value'),average=sum('average_value'),used=sum('used_value');
 const metric=(title,value,note,icon)=>`<article class="visual-kpi"><span>${title}<b aria-hidden="true">${icon}</b></span><strong>${value}</strong><small>${note}</small></article>`;
 const colors=['#1f6feb','#6c9fe6','#1757bd','#8192a8','#5a78a0','#a7bdd9'];
 const groups=new Map();for(const r of list)groups.set(r.machine,(groups.get(r.machine)||0)+Math.max(0,Number(r.closing_value)||0));
 const distribution=[...groups].filter(([,v])=>v>0).sort((a,b)=>b[1]-a[1]),total=distribution.reduce((s,[,v])=>s+v,0);
 let offset=0;const stops=distribution.map(([,v],i)=>{const start=offset;offset+=v/total*100;return `${colors[i%colors.length]} ${start}% ${offset}%`;});
 const chartFilters=state.executiveValueChartFilters||{sort:'desc',machine:'',supplier:''};
 const dashboardById=new Map(rows.map(row=>[row.item_id,row]));
 const chartList=list.map(row=>({...row,supplier:row.supplier||dashboardById.get(row.item_id)?.supplier||'ยังไม่ระบุ Supplier'}));
 const {rows:comparisons,max}=stockValueChanges(chartList.filter(row=>row.has_movement),chartFilters);
 const options=(key,label)=>`<option value="">${label}</option>`+[...new Set([...chartList.map(row=>row[key]),...(chartFilters[key]?[chartFilters[key]]:[])])].sort((a,b)=>a.localeCompare(b,'th',{numeric:true})).map(value=>`<option value="${esc(value)}"${chartFilters[key]===value?' selected':''}>${esc(value)}</option>`).join('');
 const chartControls=`<div class="visual-change-filters"><label>เรียงตาม<select data-change-filter="sort" aria-label="เรียงผลต่างมูลค่า">${[['desc','มากไปน้อย'],['asc','น้อยไปมาก'],['name','ตามตัวอักษร']].map(([value,label])=>`<option value="${value}"${(chartFilters.sort||'desc')===value?' selected':''}>${label}</option>`).join('')}</select></label><label>เครื่อง<select data-change-filter="machine" aria-label="กรองเครื่องในกราฟผลต่าง">${options('machine','ทุกเครื่อง')}</select></label><label>Supplier<select data-change-filter="supplier" aria-label="กรอง Supplier ในกราฟผลต่าง">${options('supplier','ทุก Supplier')}</select></label></div>`;
 const changeTotal=comparisons.reduce((total,row)=>total+row.change,0);
 const signed=value=>(value>0?'+':'')+money(value);
 const turnovers=list.filter(r=>r.turnover!==null&&Number.isFinite(r.turnover)).sort((a,b)=>b.turnover-a.turnover),maxTurn=Math.max(1,...turnovers.map(r=>r.turnover));
 const empty='<p class="visual-empty">ยังไม่มีมูลค่าสำหรับช่วงเวลานี้</p>';
 const itemButton=r=>`<button class="visual-name" data-visual-item="${esc(r.item_id)}" title="ดูรายละเอียด ${esc(r.name)}">${esc(r.name)}</button>`;
 host.innerHTML=`<div class="visual-kpis">${a.inventory?metric('Total Inventory Value',money(closing),'มูลค่าปลายงวด · บาท','◈'):''}${metric('Active Items',a.inventory?list.length:rows.length,'รายการที่เปิดใช้งานตามตัวกรอง','▤')}${a.inventory?metric('Inventory Turnover',average>0?(used/average).toFixed(2)+'×':'—','ใช้งานสุทธิ ÷ มูลค่าคงเหลือเฉลี่ย','↻')+metric('Total Usage (Net)',money(used),'มูลค่าใช้งานสุทธิในช่วง · บาท','↗'):''}</div>${a.inventory?`<div class="visual-charts"><article class="visual-panel visual-comparison"><h3>STOCK VALUE CHANGE</h3><p>มูลค่าปลายงวด − ต้นงวด · บาท · เฉพาะรายการที่มีผลต่างมูลค่าในงวด ไม่รวมผลต่างศูนย์</p>${chartControls}<div class="visual-change-summary">ผลต่างรวมตามตัวกรอง <strong>${signed(Math.round(changeTotal*100)/100)}</strong> บาท · ${comparisons.length} รายการ</div><div class="visual-change-axis"><span>−${money(max)}</span><span>0</span><span>+${money(max)}</span></div><div class="visual-scroll">${comparisons.length?comparisons.map(r=>`<div class="visual-change-row">${itemButton(r)}<div class="visual-change-track" role="img" aria-label="${esc(r.name)} ผลต่าง ${signed(r.change)} บาท"><i title="${esc(r.name)} · ต้นงวด ${money(r.opening_value)} บาท · ปลายงวด ${money(r.closing_value)} บาท · ผลต่าง ${signed(r.change)} บาท" class="${r.change<0?'negative':'positive'}" style="left:${r.change<0?50-Math.abs(r.change)/max*50:50}%;width:${Math.abs(r.change)/max*50}%"></i></div><b class="visual-change-value ${r.change<0?'negative':r.change>0?'positive':''}">${signed(r.change)}</b></div>`).join(''):'<p class="visual-empty">ไม่มีรายการที่ตรงกับตัวกรอง</p>'}</div><div class="visual-change-legend"><span>← ลดลง (ลบ)</span><span>เพิ่มขึ้น (บวก) →</span></div></article><article class="visual-panel"><h3>STOCK DISTRIBUTION BY ANALYZER</h3><p>สัดส่วนมูลค่าปลายงวดตามเครื่อง / ยี่ห้อ</p><div class="visual-distribution"><div class="visual-donut" role="img" aria-label="สัดส่วนมูลค่าปลายงวดตามเครื่อง ดูตัวเลขในรายการข้างเคียง" style="background:${total?'conic-gradient('+stops.join(',')+')':'#e7edf5'}"><span>${distribution.length}<small>เครื่อง / ยี่ห้อ</small></span></div><div class="visual-legend">${distribution.map(([name,v],i)=>`<button data-visual-machine="${esc(name)}"><i style="background:${colors[i%colors.length]}"></i><span>${esc(name)}</span><b>${(v/total*100).toFixed(1)}%</b></button>`).join('')||empty}</div></div></article><article class="visual-panel"><h3>ITEM TURNOVER RATE</h3><p>อัตราหมุนเวียนรายสินค้า · เท่าในช่วงที่เลือก</p><div class="visual-scroll visual-turnovers">${turnovers.length?turnovers.map(r=>`<div class="visual-pair">${itemButton(r)}<div class="visual-barline"><i class="turnover_value" style="width:${Math.max(0,r.turnover)/maxTurn*100}%"></i><b>${r.turnover.toFixed(2)}×</b></div></div>`).join(''):'<p class="visual-empty">คำนวณไม่ได้เมื่อมูลค่าคงเหลือเฉลี่ยเป็นศูนย์</p>'}</div></article></div>`:''}`;
 host.querySelectorAll('[data-change-filter]').forEach(select=>select.addEventListener('change',()=>{state.executiveValueChartFilters={...chartFilters,[select.dataset.changeFilter]:select.value};renderInventoryVisual(a,rows,onDetails);host.querySelector(`[data-change-filter="${select.dataset.changeFilter}"]`)?.focus();}));
 host.querySelectorAll('[data-visual-item]').forEach(button=>button.addEventListener('click',()=>onDetails({item:button.dataset.visualItem})));
 host.querySelectorAll('[data-visual-machine]').forEach(button=>button.addEventListener('click',()=>onDetails({machine:button.dataset.visualMachine})));
}

function availableDashboardViews(permissions) {
  const views = [];
  if (permissions?.stock || permissions?.near) views.push("stock");
  if (permissions?.finance && canViewPrices()) views.push("finance");
  if (permissions?.delivery) views.push("delivery");
  return views;
}

function renderAnalytics() {
  const a = state.analytics;
  if (!a) return;
  const permissions = state.dashboardPermissions;
  const views = availableDashboardViews(permissions);
  if (!views.includes(state.dashboardView)) state.dashboardView = views[0];
  const view = state.dashboardView;
  const host = $("#dashboardCharts");
  $(".dashboard-tools").hidden = !view;
  $(".dashboard-tabs").hidden = views.length < 2;
  $$("[data-dashboard-view]").forEach(button => {
    button.hidden = !views.includes(button.dataset.dashboardView);
    button.setAttribute("aria-pressed",String(button.dataset.dashboardView === view));
  });
  $("#analysisControls").hidden = !view || view === "stock";
  $("#dashboardPeriod").value = state.dashboardDates.period;
  const custom = state.dashboardDates.period === "custom";
  $("#dashboardStartLabel").hidden = $("#dashboardEndLabel").hidden = !custom;
  if (custom) {
    $("#dashboardStart").value = state.dashboardDates.start;
    $("#dashboardEnd").value = state.dashboardDates.end;
  }
  $("#setPurchaseTotalBtn").hidden = view !== "finance";
  $("#stockTiles").hidden = view !== "stock" || !permissions?.stock;
  $("#financeTiles").hidden = $("#financeNote").hidden = view !== "finance";
  $("#analyticsPeriodNote").textContent = `${formatDateOnly(a.range.start)} – ${formatDateOnly(a.range.end)} · ${a.range.days} วัน`;
  host.className = "analytics-grid " + (view || "restricted");
  if (!view) {
    host.innerHTML = '<p class="panel">ผู้ดูแลยังไม่ได้อนุญาตให้บัญชีนี้ดูข้อมูลภาพรวมคลัง</p>';
    return;
  }
  if (view === "stock") {
    host.innerHTML = (permissions.stock ? stockLevelChart() : "") + (permissions.near ? expiryOverview(a.near) : "");
    $$("[data-stock-level]", host).forEach(button =>
      button.addEventListener("click",()=>setDashboardCardFilter(button.dataset.stockLevel)));
    $$("[data-near-all], [data-near-machine]", host).forEach(button =>
      button.addEventListener("click",()=>openAnalyticsDetails("near",{
        machine:button.dataset.nearMachine, bucket:button.dataset.nearBucket,
      })));
    return;
  }
  host.innerHTML = periodCharts(a, view);
  $$("[data-analytic]",host).forEach(el=>{
    el.addEventListener("click",()=>openAnalyticsDetails(el.dataset.analytic));
    el.addEventListener("keydown",event=>{
      if(event.target===el && (event.key==="Enter" || event.key===" ")) {
        event.preventDefault();
        openAnalyticsDetails(el.dataset.analytic);
      }
    });
  });
}

function stockLevelChart() {
  // Partition by quantity only. Expiry and reorder alerts can overlap.
  const total = state.dashboard.length;
  const groups = [
    ["above","สูงกว่าจุดสั่งซื้อ","#139b86"],
    ["low","ถึงจุดสั่งซื้อ ยังมีของ","#f6ab36"],
    ["critical","หมดสต๊อก","#f36271"],
  ];
  let end = 0;
  const segments = [];
  const legend = groups.map(([filter,label,color])=>{
    const count = filteredDashboardRows(filter).length;
    const share = total ? count/total*100 : 0;
    if (count) {
      segments.push(`${color} ${end}% ${end + share}%`);
      end += share;
    }
    return `<button type="button" data-stock-level="${filter}">
      <i style="background:${color}"></i>${label}<b>${count}</b><small>${total ? share.toFixed(1)+"%" : "—"}</small></button>`;
  }).join("");
  const fill = total ? "conic-gradient("+segments.join(",")+")" : "var(--line)";
  return `<article class="analytics-card stock-levels">
    <header><h3>ระดับสต๊อก</h3><button class="link-action" data-stock-level="all">ดูทั้งหมด</button></header>
    <div class="levels-body">
      <div class="stock-ring" style="background:${fill}"><div><strong>${total}</strong>รายการสินค้า</div></div>
      <div class="level-key">${legend}</div>
    </div>
  </article>`;
}

function expiryOverview(rows) {
  const buckets = ["หมดอายุ","<30 วัน","30–59 วัน","60–89 วัน"];
  const colors = ["#e85566","#fa924c","#f5c54f","#6492ed"];
  const byMachine = new Map();
  for (const row of rows) {
    const machine = row.machine || "ไม่ระบุเครื่อง";
    if (!byMachine.has(machine)) byMachine.set(machine,{machine,total:0,counts:[0,0,0,0]});
    const group = byMachine.get(machine);
    group.total++;
    group.counts[buckets.indexOf(row.bucket)]++;
  }
  const groups = [...byMachine.values()].sort((a,b)=>b.total-a.total);
  const max = groups[0]?.total || 1;
  const bars = groups.map(({machine,total,counts})=>{
    const name = esc(machine);
    const segments = counts.map((count,i)=>{
      const title = `${name} · ${esc(buckets[i])} · ${count} Lot`;
      return count ? `<button class="near-segment" data-near-machine="${name}" data-near-bucket="${esc(buckets[i])}"
        title="${title}" aria-label="${title}" style="width:${count/max*100}%;background:${colors[i]}"></button>` : "";
    }).join("");
    return `<div class="analytics-bar">
      <button class="near-machine" data-near-machine="${name}">${name}</button>
      <div class="analytics-track">${segments}</div>
      <button class="near-machine" data-near-machine="${name}" aria-label="ดู ${name} ทั้ง ${total} Lot">${total} Lot</button>
    </div>`;
  }).join("");
  const legend = buckets.map((bucket,i)=>`<span><i style="background:${colors[i]}"></i>${esc(bucket)}</span>`).join("");
  const soonest = rows.slice(0,5).map(row=>{
    const days = row.days < 0 ? "หมดอายุแล้ว" : row.days === 0 ? "หมดอายุวันนี้" : `อีก ${Number(row.days)} วัน`;
    const badge = row.days <= 0 ? "EXPIRED" : row.days < 30 ? "EXPIRING" : "PO_ISSUED";
    return `<tr><td>${esc(row.name)}</td><td>${esc(row.machine || "ไม่ระบุเครื่อง")}</td><td>${esc(row.lot)}</td>
      <td>${esc(formatDateOnly(row.expiry_date))}</td><td>${esc(row.quantity)} ${esc(row.unit)}</td>
      <td><span class="badge ${badge}">${days}</span></td></tr>`;
  }).join("");
  return `<article class="analytics-card expiry-chart" data-analytic="near">
    <header><h3 title="Near-Expiry Alerts">Lot หมดอายุและใกล้หมดอายุ</h3><button class="link-action" data-near-all>ดูทั้งหมด</button></header>
    ${bars ? `<div class="expiry-key">${legend}</div><div class="expiry-bars">${bars}</div>` :
      '<p class="chart-empty">ไม่มี Lot หมดอายุหรือเหลืออายุน้อยกว่า 90 วัน</p>'}
  </article>` + (soonest ? `<article class="analytics-card expiry-priority">
    <header><h3>Lot ที่ต้องติดตาม <small>เรียงตามวันหมดอายุ</small></h3>
      <button class="link-action" data-near-all>ดูทั้งหมด ${rows.length} Lot</button></header>
    <div class="table-wrap"><table><thead><tr><th>สินค้า</th><th>เครื่อง</th><th>Lot</th><th>วันหมดอายุ</th><th>คงเหลือ</th><th>สถานะ</th></tr></thead>
      <tbody>${soonest}</tbody></table></div>
  </article>` : "");
}

function periodCharts(a, view) {
 const card=(key,title,sub,content)=>`<article class="analytics-card" tabindex="0" role="button" data-analytic="${key}"><h3>${title}</h3><p>${sub}</p>${content}</article>`;
 const pct=(n,d)=>d>0?(n/d*100).toFixed(1)+'%':'ไม่มีข้อมูล';
 const sum=(list,key)=>list.reduce((s,r)=>s+Number(r[key]||0),0);
 const bars=(list,suffix='',color='#3b82f6',scale=null)=>{const max=scale||Math.max(...list.map(r=>r.value||0),1);return list.length?list.map(r=>`<div class="analytics-bar"><span>${esc(r.name)}</span><div class="analytics-track"><i style="width:${Math.max(0,Math.min(100,(r.value||0)/max*100))}%;background:${color}"></i></div><b>${r.value===null?'—':Number(r.value).toFixed(2)+suffix}</b></div>`).join(''):'<p>ยังไม่มีข้อมูล</p>';};
 if (view==="finance") {
 const inventory=a.inventory||[],groups=new Map();for(const row of inventory){if(!groups.has(row.machine))groups.set(row.machine,[]);groups.get(row.machine).push(row);}
 const machines=[...groups].map(([name,list])=>{const average=sum(list,'average_value'),used=sum(list,'used_value');return {name,average,used,value:average>0?used/average:null};});
 const used=sum(inventory,'used_value'),closing=sum(inventory,'closing_value'),waste=sum(inventory,'wasted_value'),received=sum(inventory,'received_value');
 const reasons=['หมดอายุ','เสื่อมสภาพ / เสียหาย','อื่น ๆ'];
 const heatRows=[...groups].map(([name,list])=>({name,values:reasons.map(reason=>list.reduce((s,r)=>s+(r.reasons?.[reason]||0),0))}));
 const maxWaste=Math.max(...heatRows.flatMap(r=>r.values),1);
 const heat=`<span>เครื่อง / สาเหตุ</span>${reasons.map(r=>`<span>${esc(r)}</span>`).join('')}`+heatRows.map(r=>`<span>${esc(r.name)}</span>${r.values.map(v=>`<span style="background:rgba(239,68,68,${.08+.6*Math.min(1,Math.max(0,v)/maxWaste)})"><b>${money(v)}</b></span>`).join('')}`).join('');
 return card('turnover','อัตราหมุนเวียนสินค้า','มูลค่าใช้งานสุทธิ ÷ มูลค่าคงเหลือเฉลี่ย · แยกตามเครื่อง',bars(machines,' เท่า'))+
 card('doh','จำนวนวันที่สต๊อกเพียงพอ','มูลค่าปลายงวด ÷ มูลค่าใช้งานเฉลี่ยต่อวัน',`<strong class="metric">${used>0?(closing/(used/a.range.days)).toFixed(1)+' วัน':'คำนวณไม่ได้'}</strong><p>อ้างอิงการใช้ ${a.range.days} วัน • เป้าหมายตัวอย่าง 30–45 วัน ปรับตาม Lead Time</p>`)+
 card('wastage','อัตราการตัดทิ้ง','มูลค่าตัดทิ้งสุทธิ ÷ มูลค่าการสั่งซื้อในงบประมาณ',`<strong class="metric">${a.purchase_total===null?'รอระบุมูลค่าซื้อ':pct(waste,a.purchase_total)}</strong><p>เป้าหมาย &lt;1–2% • ฐานซื้อทั้งคลัง ${a.purchase_total===null?'ยังไม่ระบุ':money(a.purchase_total)+' บาท'} • มูลค่าตัดทิ้งตามตัวกรอง</p><div class="analytics-heat">${heat}</div><p>กำหนดฐานที่ปุ่ม “มูลค่าซื้อในงบประมาณ” • ยอดรับเข้าในช่วงนี้ ${money(received)} บาท</p>`);
 }
 const due=a.deliveries.filter(d=>d.eligible),vendors=[...new Set(due.map(d=>d.vendor))].map(name=>{const list=due.filter(d=>d.vendor===name);return {name,value:100*list.filter(d=>d.on_time).length/list.length};});
 const leads=a.deliveries.filter(d=>d.complete&&d.issued_date&&d.received_date>=a.range.start&&d.received_date<=a.range.end&&d.lead_days>=0);
 const trendGroups=new Map();for(const l of leads){const month=l.received_date.slice(0,7);if(!trendGroups.has(month))trendGroups.set(month,[]);trendGroups.get(month).push(l.lead_days);}
 const trend=[...trendGroups].sort().map(([name,v])=>({name,value:v.reduce((s,n)=>s+n,0)/v.length})),maxLead=Math.max(...trend.map(r=>r.value),1);
 const points=trend.map((r,i)=>`${trend.length===1?150:20+i*260/(trend.length-1)},${95-r.value/maxLead*75}`).join(' ');
 const line=trend.length?`<svg class="analytics-trend" viewBox="0 0 300 120" role="img" aria-label="แนวโน้ม Lead Time รายเดือน"><polyline points="${points}" fill="none" stroke="#2563eb" stroke-width="3"/>${trend.map((r,i)=>{const x=trend.length===1?150:20+i*260/(trend.length-1),y=95-r.value/maxLead*75;return `<circle cx="${x}" cy="${y}" r="4" fill="#2563eb"/><text x="${x}" y="115" text-anchor="middle" font-size="9">${esc(r.name)}</text><text x="${x}" y="${y-8}" text-anchor="middle" font-size="10">${r.value.toFixed(1)}</text>`;}).join('')}</svg>`:'<p>ยังไม่มีรายการรับครบที่ระบุวันออก PO</p>';
 return card('otif','ส่งครบตรงเวลา (OTIF)','สัดส่วนเอกสารที่รับครบภายในวันนัดส่ง · แยกตามผู้ขาย',bars(vendors,'%', '#10b981',100)+`<p>ฐาน ${due.length} คู่เอกสาร/Vendor ที่ออกในช่วงและถึงวันนัดส่งแล้ว • ไม่รวมเอกสารที่ยังไม่ได้ระบุวันที่</p>`)+
 card('lead','เวลารอรับสินค้าเฉลี่ย','วันรับครบจริง − วันออก PO · เฉลี่ยต่อเอกสาร/Vendor',`<strong class="metric">${leads.length?(sum(leads,'lead_days')/leads.length).toFixed(1)+' วัน':'ไม่มีข้อมูล'}</strong>${line}<p>จัดกลุ่มแนวโน้มตามเดือนที่รับครบ • คลิกเพื่อบันทึกวันออก PO / นัดส่ง</p>`);
}
function openAnalyticsDetails(key,filter={}){
 const a=state.analytics;let rows,columns,title;
 if(key==='near'){title='สินค้าใกล้หมดอายุ / หมดอายุ'+(filter.machine?' · '+filter.machine:' · ทุกเครื่อง / ยี่ห้อ')+(filter.bucket?' · '+filter.bucket:'')+' (FEFO)';rows=nearExpiryRows(a.near,filter);columns=[['name','สินค้า'],['machine','เครื่อง'],['lot','Lot'],['expiry_date','หมดอายุ'],['days','วันคงเหลือ'],['bucket','กลุ่ม'],['quantity','จำนวน'],['unit','หน่วย']];}
 else if(key==='otif'||key==='lead'){
  title='การส่งมอบและระยะเวลารอของ — เอกสารที่อนุมัติ';rows=a.deliveries.map(d=>({...d,complete:d.complete?'รับครบ':'ยังไม่ครบ',on_time:d.eligible?(d.on_time?'ตรงเวลาและครบ':'ไม่ผ่าน'):'ยังไม่เข้าเกณฑ์ / วันที่ไม่ครบ',lead_days:d.lead_days??'—',actions:state.user.role==='admin'?`<button data-delivery="${esc(d.pr_id)}">กำหนดวันที่</button>`:''}));
  columns=[['pr_no','เอกสาร PR ที่อ้างอิง PO'],['vendor','Vendor'],['issued_date','ออก PO'],['expected_date','นัดส่ง'],['received_date','รับครบ'],['complete','สถานะ'],['on_time','OTIF ในช่วงที่เลือก'],['lead_days','Lead Time (วัน)'],['actions','วันที่']];
 }else{title=key==='wastage'?'รายละเอียดมูลค่ารับเข้า / ใช้งาน / ตัดทิ้ง':'รายละเอียดการหมุนเวียนและมูลค่าคลัง';rows=(a.inventory||[]).filter(r=>(!filter.item||r.item_id===filter.item)&&(!filter.machine||r.machine===filter.machine));columns=[['name','สินค้า'],['machine','เครื่อง'],['opening_value','มูลค่าต้นงวด'],['closing_value','มูลค่าปลายงวด'],['average_value','มูลค่าเฉลี่ย'],['used_value','ใช้งานสุทธิ'],['received_value','รับเข้าสุทธิ'],['wasted_value','ตัดทิ้งสุทธิ'],['turnover','หมุนเวียน (เท่า)']];}
 if(key==='near'&&rows.some(row=>row.days<0)){columns.push(['dispose_action','ตัดทิ้ง']);rows=rows.map(row=>({...row,dispose_action:row.days<0?expiredDisposeButton(row.item_id,row.lot,row.expiry_date):''}));}
 $('#analyticsDetailsTitle').textContent=title;renderTable($('#analyticsDetailsTable'),columns,rows,{dispose_action:v=>v,actions:v=>v,opening_value:money,closing_value:money,average_value:money,used_value:money,received_value:money,wasted_value:money,turnover:v=>v===null?'—':Number(v).toFixed(2)});
 $$('[data-delivery]').forEach(button=>button.addEventListener('click',()=>{const row=a.deliveries.find(r=>r.pr_id===button.dataset.delivery),form=$('#deliveryTermsForm');form.pr_id.value=row.pr_id;form.issued_date.value=row.issued_date||'';form.expected_date.value=row.expected_date||'';$('#deliveryTermsDialog').showModal();}));
 $('#analyticsDetailsDialog').showModal();
}

function renderMachineOptions(selected=$('#itemForm').machine.value){
 const select=$('#itemForm').machine;
 select.innerHTML='<option value="">เลือกจากทะเบียนเครื่อง</option>'+state.machines.filter(row=>row.is_active||row.name===selected).map(row=>`<option value="${esc(row.name)}">${esc(row.name)}${row.is_active?'':' (ปิดใช้งาน)'}</option>`).join('');
 select.value=selected||'';
}
async function refreshMachineMaster(){const result=await api('/api/machines');state.machines=result.rows;renderMachineOptions();}
async function refreshMachineRegistry(){await refreshMachineMaster();renderMachineRegistry();}
function renderMachineRegistry(){
 const q=$('#machineSearch').value.trim().toLowerCase(),rows=state.machines.filter(row=>row.name.toLowerCase().includes(q));
 renderTable($('#machinesTable'),[['name','ชื่อเครื่อง'],['item_count','จำนวนสินค้า'],['is_active','สถานะ'],['actions','จัดการ']],rows,{is_active:value=>value?'เปิดใช้งาน':'ปิดใช้งาน',actions:(_,row)=>state.user.role==='admin'?(row.machine_id==='MCH-UNASSIGNED'||row.name==='ไม่กำหนดเครื่อง'?'กลุ่มระบบ':`<div class="row-actions"><button data-edit-machine="${esc(row.machine_id)}">แก้ไข</button><button class="danger" data-delete-machine="${esc(row.machine_id)}">ลบ</button></div>`):''});
 $$('[data-edit-machine]').forEach(button=>button.addEventListener('click',()=>openMachineForm(button.dataset.editMachine)));
 $$('[data-delete-machine]').forEach(button=>button.addEventListener('click',()=>deleteMachine(button.dataset.deleteMachine,button)));
}
async function deleteMachine(id,button){
 const row=state.machines.find(row=>row.machine_id===id);if(!row)return;
 if(!(await confirmBox('ลบเครื่อง',`ลบเครื่อง “${row.name}” และย้ายสินค้า/ข้อมูลสต๊อกทั้งหมดไปกลุ่ม “ไม่กำหนดเครื่อง” โดยจำนวนคงเหลือไม่เปลี่ยน ยืนยันหรือไม่?`)))return;
 button.disabled=true;
 try{await api('/api/machines/'+encodeURIComponent(id),{method:'DELETE'});await Promise.all([refreshMachineRegistry(),refreshItems(),refreshDashboard(),refreshPrSuggestions()]);['stock','reprint','reports','suppliers'].forEach(tab=>state.stockViewsDirty.add(tab));await refreshStock();toast('ลบเครื่องและย้ายข้อมูลไปไม่กำหนดเครื่องแล้ว');}catch(error){toast(error.message,true);}finally{button.disabled=false;}
}
function openMachineForm(id){
 const row=state.machines.find(row=>row.machine_id===id),form=$('#machineForm');form.reset();form.machine_id.value=id||'';form.name.value=row?.name||'';form.is_active.checked=row?Boolean(row.is_active):true;$('#machineFormError').textContent='';$('#machineDialog').showModal();
}
async function saveMachine(event){
 event.preventDefault();const form=event.target,button=form.querySelector('button[type="submit"],button.primary');button.disabled=true;
 try{await api('/api/machines'+(form.machine_id.value?'/'+encodeURIComponent(form.machine_id.value):''),{method:form.machine_id.value?'PUT':'POST',body:{name:form.name.value,is_active:form.is_active.checked?1:0}});$('#machineDialog').close();await Promise.all([refreshMachineRegistry(),refreshItems(),refreshDashboard(),refreshPrSuggestions()]);state.stockViewsDirty.add('reprint');toast('บันทึกทะเบียนเครื่องแล้ว');}catch(error){$('#machineFormError').textContent=error.message;}finally{button.disabled=false;}
}

function renderSupplierOptions(selected=$('#itemForm').supplier_id.value){
 const options=(state.suppliers||[]).filter(s=>!s.is_placeholder&&(Number(s.is_active)||s.supplier_id===selected));
 $('#itemForm').supplier_id.innerHTML='<option value="">เลือก Supplier จากทะเบียน</option>'+options.map(s=>`<option value="${esc(s.supplier_id)}">${esc(s.name)}${s.is_active?'':' (ปิดใช้งาน)'}</option>`).join('');
 $('#itemForm').supplier_id.value=selected||'';
}
async function refreshSupplierMaster(){const res=await api('/api/suppliers?master=1');state.suppliers=res.rows;renderSupplierOptions();}
async function refreshSuppliers(){
 // Fetch the small master once; search locally so item selectors always retain the full registry.
 const response=await api('/api/suppliers');state.suppliers=response.rows;renderSupplierOptions();
 const q=$('#supplierSearch').value.trim().toLowerCase();
 const rows=response.rows.filter(s=>[s.name,s.contact_name,s.phone,s.email].some(v=>String(v||'').toLowerCase().includes(q)));
 renderTable($('#suppliersTable'),[['name','Supplier'],...(canViewPrices()?[['contact_name','ผู้ติดต่อ'],['phone','โทรศัพท์'],['email','อีเมล']]:[]),['item_count','รายการสินค้าที่ผูก'],['stock_items','รายการที่มี Stock'],['stock_lots','Lot ใน Stock'],['is_active','สถานะ'],['actions','จัดการ']],rows,{
  is_active:(v,r)=>r.is_placeholder?'รอระบุผู้ขายจริง':v?'เปิดใช้งาน':'ปิดใช้งาน',
  actions:(_,r)=>`<button data-supplier-view="${esc(r.supplier_id)}">สินค้า / Stock</button> ${state.user.role==='admin'&&!r.is_placeholder?`<button data-supplier-edit="${esc(r.supplier_id)}">แก้ไข</button><button class="danger" data-supplier-delete="${esc(r.supplier_id)}">ลบ</button>`:''}`
 });
 $$('[data-supplier-view]').forEach(button=>button.addEventListener('click',()=>openSupplierDetails(button.dataset.supplierView).catch(e=>toast(e.message,true))));
 $$('[data-supplier-delete]').forEach(button=>button.addEventListener('click',async()=>{const row=state.suppliers.find(s=>s.supplier_id===button.dataset.supplierDelete);if(!await confirmBox('ลบ Supplier',`ลบ ${esc(row.name)} และย้ายรายการสินค้า สต๊อก และการอ้างอิงเอกสาร ไปยัง “ยังไม่ระบุ Supplier” อัตโนมัติ โดยจำนวนสต๊อกไม่เปลี่ยน ต้องการดำเนินการหรือไม่?`))return;try{await api('/api/suppliers/'+encodeURIComponent(row.supplier_id),{method:'DELETE'});await Promise.all([refreshSuppliers(),refreshItems(),refreshDashboard()]);toast('ลบ Supplier และย้ายข้อมูลไปยังยังไม่ระบุ Supplier แล้ว');}catch(e){toast(e.message,true);}}));
 $$('[data-supplier-edit]').forEach(button=>button.addEventListener('click',()=>openSupplierForm(button.dataset.supplierEdit)));
}
function openSupplierForm(id){
 const form=$('#supplierForm');form.reset();form.supplier_id.value='';
 if(id){const row=state.suppliers.find(s=>s.supplier_id===id);for(const [key,value] of Object.entries(row))if(form.elements.namedItem(key))form.elements.namedItem(key).value=value??'';}
 $('#supplierDialogTitle').textContent=id?'แก้ไข Supplier':'เพิ่ม Supplier';$('#supplierDialog').showModal();
}
async function openSupplierDetails(id){
 const res=await api('/api/suppliers/'+encodeURIComponent(id));
 $('#supplierDetailsTitle').textContent=res.supplier.name;
 $('#supplierDetailsContact').textContent=[res.supplier.contact_name,res.supplier.phone,res.supplier.email,res.supplier.address,res.supplier.note].filter(Boolean).join(' · ');
 renderTable($('#supplierItemsTable'),[['reagent_name','รายการสินค้า'],['machine','เครื่อง'],['main_unit','หน่วยหลัก'],['sub_unit','หน่วยตัดจริง'],['is_active','สถานะ'],['actions','จัดการ']],res.items,{is_active:v=>v?'เปิดใช้งาน':'ปิดใช้งาน',actions:(_,r)=>`<button data-supplier-item="${esc(r.item_id)}">แก้ไขสินค้า / Supplier</button>`});
 renderTable($('#supplierPurchasedTable'),[['reagent_name','รายการสินค้า'],['machine','เครื่อง'],['received_qty','จำนวนสะสมในประวัติ'],['sub_unit','หน่วย'],['verified','ที่มาผู้ขาย']],res.purchased,{verified:v=>v?'ระบุจากการรับเข้า':'อ้างอิงข้อมูลเดิม / ตรวจนับ'});
 renderTable($('#supplierStockTable'),[['reagent_name','รายการสินค้า'],['machine','เครื่อง'],['lot','Lot'],['expiry_date','หมดอายุ'],['quantity','จำนวนคงเหลือ'],['sub_unit','หน่วย'],['verified','ที่มาผู้ขาย']],res.stock,{verified:v=>v?'ระบุจากการรับเข้า':'อ้างอิงข้อมูลเดิม / ตรวจนับ'});
 $$('[data-supplier-item]').forEach(button=>button.addEventListener('click',async()=>{try{const res=await api('/api/items');state.items=res.rows;$('#supplierDetailsDialog').close();editItem(button.dataset.supplierItem);}catch(e){toast(e.message,true);}}));
 $('#supplierDetailsDialog').showModal();
}

async function openItemLots(itemId){
 const res=await api('/api/item-lots?item_id='+encodeURIComponent(itemId));state.managedLotItem=itemId;state.managedLots=res.rows;
 $('#itemLotsTitle').textContent=`จัดการ Lot: ${res.item.reagent_name} (${res.item.sub_unit||res.item.main_unit})`;
 renderTable($('#itemLotsTable'),[['lot','Lot'],['expiry_date','หมดอายุ'],['in_stock','คงเหลือ'],['used','ใช้แล้ว'],['disposed','ตัดทิ้ง'],['adjusted_out','ปรับออก'],['voided','ยกเลิก'],['total','หน่วยทั้งหมด'],['first_received','รับครั้งแรก'],['actions','จัดการ']],res.rows,{
  first_received:v=>esc(formatDateTime(v)),
  actions:(_,row)=>{const index=res.rows.indexOf(row);return `<button data-lot-units="${index}">ดู QR / พิมพ์</button>${row.in_stock&&res.item.is_active?`<button data-lot-count="${index}">ตรวจนับ</button>`:''}${state.user.role==='admin'&&row.in_stock===row.total&&row.total<=2000?`<button data-lot-edit="${index}">แก้ไข Lot / หมดอายุ</button>`:''}`;}
 });
 $$('[data-lot-units]').forEach(button=>button.addEventListener('click',async()=>{try{state.managedLot=res.rows[Number(button.dataset.lotUnits)];await loadLotUnits();$('#lotUnitsDialog').showModal();}catch(e){toast(e.message,true);}}));
 $$('[data-lot-edit]').forEach(button=>button.addEventListener('click',()=>{const row=res.rows[Number(button.dataset.lotEdit)];state.managedLot=row;const form=$('#editLotForm');form.reset();form.new_lot.value=row.lot;form.new_expiry_date.value=row.expiry_date;$('#editLotDialog').showModal();}));
 $$('[data-lot-count]').forEach(button=>button.addEventListener('click',async()=>{
  const row=res.rows[Number(button.dataset.lotCount)];
  $('#itemLotsDialog').close();
  switchTab('counts');
  try{await prepareRecount({...row,item_id:itemId});}catch(error){toast(error.message,true);}
 }));
 if(!$('#itemLotsDialog').open)$('#itemLotsDialog').showModal();
}
async function loadLotUnits(append=false){
 const row=state.managedLot,params=new URLSearchParams({item_id:state.managedLotItem,lot:row.lot,expiry_date:row.expiry_date,after:append?state.lotUnitsNext||'':''});
 const res=await api('/api/item-lots/units?'+params);state.lotUnitRows=append?[...state.lotUnitRows,...res.rows]:res.rows;state.lotUnitsNext=res.next;$('#moreLotUnitsBtn').hidden=!res.next;
 renderTable($('#lotUnitsTable'),[['barcode','QR'],['parent_barcode','QR หน่วยหลัก'],['lot','Lot'],['expiry_date','หมดอายุ'],['status','สถานะ'],['received_at','รับเข้า'],['actions','พิมพ์']],state.lotUnitRows,{actions:(_,r)=>r.status==='IN_STOCK'?`<button data-print-lot-qr="${esc(r.barcode)}">พิมพ์ฉลาก</button>`:''});
 $$('[data-print-lot-qr]').forEach(button=>button.addEventListener('click',()=>printLabels([stockRowToLabel(state.lotUnitRows.find(r=>r.barcode===button.dataset.printLotQr))])));
}

function nearExpiryRows(rows,filter={}){return rows.filter(row=>(!filter.machine||(row.machine||'ไม่ระบุเครื่อง')===filter.machine)&&(!filter.bucket||row.bucket===filter.bucket));}

function expiredDisposeButton(itemId,lot='',expiry=''){return `<button class="danger" data-expired-dispose="${esc(itemId)}" data-lot="${esc(lot)}" data-expiry="${esc(expiry)}">ตัดสินค้าทิ้ง</button>`;}
async function openExpiredDisposal(itemId,lot,expiry){
 const res=await api('/api/item-lots?item_id='+encodeURIComponent(itemId)),today=new Date().toISOString().slice(0,10);
 const rows=res.rows.filter(r=>r.in_stock>0&&r.expiry_date<today);
 if(!rows.length){toast('ไม่มีสินค้าหมดอายุคงเหลือแล้ว กรุณารีเฟรช Dashboard');await refreshDashboard();return;}
 state.expiredDisposal={item:res.item,rows};const form=$('#expiredDisposalForm');form.reset();
 $('#expiredDisposalItem').textContent=res.item.reagent_name;
 form.lot_index.innerHTML=rows.map((r,index)=>`<option value="${index}">${esc(r.lot)} · ${esc(formatDateOnly(r.expiry_date))} · คงเหลือ ${r.in_stock} ${esc(res.item.sub_unit||res.item.main_unit)}</option>`).join('');
 const match=rows.findIndex(r=>r.lot===lot&&r.expiry_date===expiry);form.lot_index.value=String(match>=0?match:0);updateExpiredDisposalBalance();$('#expiredDisposalDialog').showModal();
}
function updateExpiredDisposalBalance(){
 const {item,rows}=state.expiredDisposal,form=$('#expiredDisposalForm'),row=rows[Number(form.lot_index.value)];
 const unit=item.sub_unit||item.main_unit;$('#expiredDisposalUnit').textContent=unit;$('#expiredDisposalBalance').textContent=`คงเหลือ ${row.in_stock} ${unit} · บันทึกได้ครั้งละไม่เกิน 2,000 หน่วย`;
 form.quantity.max=String(Math.min(row.in_stock,2000));form.quantity.value=String(Math.min(row.in_stock,2000));
}
async function saveExpiredDisposal(event){
 event.preventDefault();const button=$('#saveExpiredDisposalBtn');if(button.disabled)return;button.disabled=true;
 try{
  const {item,rows}=state.expiredDisposal,form=event.target,row=rows[Number(form.lot_index.value)],quantity=Number(form.quantity.value),why=form.reason.value.trim();
  if(!await confirmBox('ยืนยันตัดสินค้าหมดอายุทิ้ง',`${esc(item.reagent_name)} · Lot ${esc(row.lot)} · หมดอายุ ${esc(formatDateOnly(row.expiry_date))}<br>จำนวน ${esc(quantity)} ${esc(item.sub_unit||item.main_unit)}<br>เหตุผล: ${esc(why)}<br>ต้องการบันทึกตัดทิ้งรายการนี้หรือไม่?`))return;
  const res=await stockWrite('/api/dispose-expired',{item_id:item.item_id,lot:row.lot,expiry_date:row.expiry_date,quantity,expected_count:row.in_stock,reason:why});
  $('#expiredDisposalDialog').close();if($('#analyticsDetailsDialog').open)$('#analyticsDetailsDialog').close();
  await refreshDashboard();await refreshStock();['reprint','reports','pr','settings'].forEach(tab=>state.stockViewsDirty.add(tab));toast(`ตัดทิ้งแล้ว ${res.quantity} ${res.unit} · Lot ${res.lot} · คงเหลือ ${res.remaining_sub} ${res.unit}`);
 }catch(e){toast(e.message,true);}finally{button.disabled=false;}
}

function openPrSuggestionDetails(itemId){
 const row=state.prSuggestionRows.find(r=>r.item_id===itemId);if(!row)return;
 const fields=[['สถานะ',row.status],['เครื่อง / ยี่ห้อ',row.machine],['Stock ปัจจุบัน',row.qty_main_display],['Lot',row.lot||'—'],['วันหมดอายุ',row.expiry?formatDateOnly(row.expiry):'—'],['จุดสั่งซื้อ ('+(row.sub_unit||'หน่วย')+')',row.reorder_point_sub],['Supplier',row.supplier||'ยังไม่ระบุ Supplier'],['หน่วยสั่งซื้อ',row.main_unit||row.sub_unit],['หน่วยตัดจริง',row.sub_unit],['อัตราแปลง',`${row.sub_per_main||1} ${row.sub_unit||''} / ${row.main_unit||''}`],['Lead Time',`${row.lead_time_days||0} วัน`],['เหตุผลแนะนำ',prReason(row)]];
 if(canViewPrices())fields.push(['ราคาต่อหน่วยหลัก',money(row.main_unit_price)],['ราคาต่อหน่วยย่อย',money(row.unit_price)]);
 $('#prSuggestionDetailsTitle').textContent=row.name;
 $('#prSuggestionDetailsBody').innerHTML=fields.map(([label,value])=>`<div><p class="muted">${esc(label)}</p><strong>${esc(value??'—')}</strong></div>`).join('');
 $('#prSuggestionDetailsDialog').showModal();
}

function prStatusLabel(status){return ({PENDING:'รออนุมัติ',APPROVED:'อนุมัติแล้ว / รอ PO',PO_ISSUED:'ออก PO แล้ว / รอรับ',PARTIALLY_RECEIVED:'รับบางส่วน / รอรับเพิ่ม',RECEIVED:'พร้อมจบกระบวนการ',COMPLETED:'จบกระบวนการ'})[status]||status;}
function poReference(row){if(!canViewPrices())return esc(row.po_no||'—');const link=/^https?:\/\//i.test(row.po_link||'')?row.po_link:'';return link||row.po_file_name?`<div class="stack"><strong>${esc(row.po_no||'PO')}</strong>${link?`<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">เปิด Link PO</a>`:''}${row.po_file_name?`<a href="/api/purchase-requisitions/${encodeURIComponent(row.pr_id)}/po-file">${esc(row.po_file_name)}</a>`:''}</div>`:'—';}
function bindProcurementUi(){
 $('#closePoDialog').addEventListener('click',()=>$('#poDialog').close());$('#poForm').addEventListener('submit',savePurchaseOrder);
 $('#backOrdersForm').addEventListener('submit',event=>{event.preventDefault();refreshBackOrders().catch(error=>toast(error.message,true));});
 $('#prBackOrdersBtn').addEventListener('click',()=>switchTab('back-orders'));
 $('#openBackOrdersReport').addEventListener('click',()=>switchTab('back-orders'));
 $('#printBackOrdersBtn').addEventListener('click',()=>{if(!state.backOrders)return;const win=window.open('','_blank');if(!win)return toast('กรุณาอนุญาตหน้าต่างพิมพ์',true);win.document.write(`<!doctype html><html lang="th"><meta charset="utf-8"><title>Back Order</title><style>body{font-family:Arial,sans-serif;padding:20px}table{border-collapse:collapse;width:100%;font-size:11px}td,th{border:1px solid #ccc;padding:6px}button{display:none}@media print{.bo-print{display:none!important}}</style><h1>${esc(state.branding.lab_name)} · Back Order</h1><p>${esc($('#backOrdersSummary').textContent)}</p>${$('#backOrdersTable').outerHTML}<button class="bo-print" onclick="window.print()" style="display:block">พิมพ์ / Save PDF</button></html>`);win.document.close();});
}
function openPoForm(id){const row=state.prRequests.find(pr=>pr.pr_id===id);if(!row)return;const form=$('#poForm');form.reset();form.pr_id.value=id;form.issued_date.value=todayText();$('#poTitle').textContent='ออก PO จาก '+row.pr_no;$('#poStatus').textContent='';$('#poDialog').showModal();}
async function savePurchaseOrder(event){
 event.preventDefault();const form=event.target,button=form.querySelector('button.primary');button.disabled=true;
 try{const body=formData(form),file=form.file.files[0];delete body.file;if(file){if(file.size>1048576)throw new Error('ไฟล์ PO ใหญ่เกิน 1 MB');const data=await fileToDataUrl(file);body.file_base64=data.split(',')[1];body.file_name=file.name;body.file_type=file.type;}await api(`/api/purchase-requisitions/${encodeURIComponent(body.pr_id)}/po`,{method:'PUT',body});$('#poDialog').close();await refreshPurchaseRequisitions();state.stockViewsDirty.add('dashboard');toast('ออก PO แล้ว สามารถรับสินค้าได้');}catch(error){$('#poStatus').textContent=error.message;}finally{button.disabled=false;}
}
async function refreshBackOrders(){
 const form=$('#backOrdersForm'),params=new URLSearchParams(formData(form));$('#printBackOrdersBtn').disabled=true;
 try{const result=await api('/api/reports/back-orders?'+params);state.backOrders=result.rows;
 const selected=form.supplier.value;form.supplier.innerHTML='<option value="">ทุก Supplier</option>'+[...new Set([...(state.suppliers||[]).map(row=>row.name),...result.rows.map(row=>row.supplier)])].map(name=>`<option value="${esc(name)}">${esc(name)}</option>`).join('');form.supplier.value=selected;
 const columns=[['pr_no','PR'],['po_no','PO'],['issued_date','วันที่ออก PO'],['supplier','Supplier'],['item_name','สินค้า'],['order_qty','ขอซื้อ'],['received_qty','รับแล้ว'],['remaining_qty','Back Order'],['unit','หน่วย'],['waiting_days','วันนับจากออก PO'],...(result.can_view_prices?[['outstanding_value','มูลค่าค้างรับ']]:[]),['actions','จัดการ']];
 renderTable($('#backOrdersTable'),columns,result.rows,{outstanding_value:money,actions:(_,row)=>`<div class="row-actions"><button data-back-order-receive="${esc(row.pr_id)}">รับเข้า</button>
  ${canViewPrices() ? `<button type="button" data-clear-back-order="${esc(row.line_id)}">ลบออกจาก Back Order</button>` : ''}</div>`});
 $$('[data-back-order-receive]').forEach(button=>button.addEventListener('click',async()=>{await refreshPurchaseRequisitions();await openPrReceiving(button.dataset.backOrderReceive);}));
 $$('[data-clear-back-order]',$('#backOrdersTable')).forEach(button=>button.addEventListener('click',async()=>{
  const row = result.rows.find(item=>item.line_id===button.dataset.clearBackOrder);
  const reason = window.prompt(`นำ ${row.item_name} กลับไปรอรับจาก PO เดิม\nระบุเหตุผล`);
  if (!reason?.trim()) return;
  button.disabled = true;
  try {
   await api(`/api/purchase-requisitions/${encodeURIComponent(row.pr_id)}/po-resolution`,{method:'PUT',body:{
    action:'clear_back_order',line_id:row.line_id,po_version:row.po_version,reason:reason.trim(),
   }});
   await refreshBackOrders();
   toast('ย้ายรายการกลับไปรอรับจาก PO แล้ว');
  } catch (error) { toast(error.message,true); }
  finally { button.disabled = false; }
 }));
 $('#backOrdersSummary').textContent=`ค้าง ${result.rows.length} รายการ ใน ${new Set(result.rows.map(row=>row.pr_id)).size} ใบ PR • Supplier: ${selected||'ทั้งหมด'} • ณ ${formatDateTime(new Date().toISOString())}`;$('#printBackOrdersBtn').disabled=false;
 }catch(error){state.backOrders=null;$('#backOrdersTable').innerHTML='';$('#backOrdersSummary').textContent=error.message;throw error;}
}

function bindPrArchiveUi(){
 $('#openPrArchiveBtn').addEventListener('click',()=>switchTab('pr-archive'));
 $('#backToActivePrBtn').addEventListener('click',()=>switchTab('pr-list'));
 $('#prArchiveForm').addEventListener('submit',event=>{event.preventDefault();refreshPrArchive(1).catch(error=>toast(error.message,true));});
 $('#prArchivePreviousBtn').addEventListener('click',()=>refreshPrArchive(Math.max(1,(state.prArchivePage||1)-1)).catch(error=>toast(error.message,true)));
 $('#prArchiveNextBtn').addEventListener('click',()=>refreshPrArchive((state.prArchivePage||1)+1).catch(error=>toast(error.message,true)));
}
async function refreshPrArchive(page=state.prArchivePage||1){
 const request=state.prArchiveRequest=(state.prArchiveRequest||0)+1,params=new URLSearchParams({scope:'archive',page:String(page),q:$('#prArchiveForm').q.value.trim()});
 state.prArchive=[];$('#prArchiveTable').innerHTML='';$('#prArchiveTableCards').innerHTML='';$('#prArchiveStatus').textContent='กำลังโหลด Archive…';$('#prArchivePreviousBtn').disabled=true;$('#prArchiveNextBtn').disabled=true;$('#prArchivePage').textContent='';
 if($('#prArchiveDetailsDialog').open)$('#prArchiveDetailsDialog').close();
 try{
  const result=await api('/api/purchase-requisitions?'+params);if(request!==state.prArchiveRequest)return;
  state.prArchive=(result.rows||[]).filter(row=>row.status==='COMPLETED');state.prArchivePage=result.page;
  const columns=[['pr_no','เลขที่ PR'],['request_date','วันที่ขอซื้อ'],['requester','ผู้ขอซื้อ'],['suppliers','Supplier'],['po','PO'],['completed_by','จบโดย'],['completed_at','จบเมื่อ'],...(canViewPrices()?[['total_value','มูลค่า']]:[]),['actions','ดูย้อนหลัง']];
  renderTable($('#prArchiveTable'),columns,state.prArchive.map(row=>({...row,suppliers:[...new Set((row.items||[]).map(item=>item.supplier||'ยังไม่ระบุ Supplier'))].join(', ')})),{pr_no:(value,row)=>`<button type="button" class="pr-number-link" data-view-archived-pr="${esc(row.pr_id)}" aria-label="ดูรายการ ${esc(value)}">${esc(value)}</button>`,po:(_,row)=>poReference(row),completed_at:v=>v?esc(formatDateTime(v)):'—',total_value:money,actions:(_,row)=>`<div class="row-actions"><button data-view-archived-pr="${esc(row.pr_id)}">ดูรายละเอียด</button>${canViewPrices()?`<button data-print-archived-pr="${esc(row.pr_id)}">พิมพ์</button>`:''}</div>`});
  $$('[data-view-archived-pr]').forEach(button=>button.addEventListener('click',()=>viewArchivedPr(button.dataset.viewArchivedPr)));
  $$('[data-print-archived-pr]').forEach(button=>button.addEventListener('click',()=>printSavedPurchaseRequisition(button.dataset.printArchivedPr,true)));
  const pages=Math.max(1,Math.ceil(result.total/result.page_size));$('#prArchivePage').textContent=`หน้า ${result.page} / ${pages}`;$('#prArchivePreviousBtn').disabled=result.page<=1;$('#prArchiveNextBtn').disabled=result.page>=pages;
  $('#prArchiveStatus').textContent=`พบ ${result.total} ใบที่จบกระบวนการแล้ว • แสดง ${state.prArchive.length} ใบในหน้านี้`;
 }catch(error){if(request===state.prArchiveRequest)$('#prArchiveStatus').textContent=error.message;throw error;}
}
function viewArchivedPr(id){viewPrDetails(id,true);}
function viewPrDetails(id,archived=false){
 const row=(archived?(state.prArchive||[]):state.prRequests).find(pr=>pr.pr_id===id);if(!row)return;
 $('#prArchiveDetailsTitle').textContent=`${row.pr_no} · ${prStatusLabel(row.status)}`;
 $('#prArchiveDetailsMeta').textContent=`วันที่ขอซื้อ ${formatDateOnly(row.request_date)} • ผู้ขอซื้อ ${row.requester}${row.status==='COMPLETED'?` • จบโดย ${row.completed_by||'—'} • ${row.completed_at?formatDateTime(row.completed_at):'ไม่ระบุเวลาปิดในข้อมูลเดิม'}`:''}`;
 $('#prArchiveDetailsPo').innerHTML=poReference(row);
 const columns=[['item_name','สินค้า'],['supplier','Supplier'],['current_stock','Stock ณ วันขอซื้อ'],['order_qty','จำนวนขอซื้อ'],['received_qty','รับจริง'],['remaining_qty',row.status==='COMPLETED'?'คงค้างตามประวัติ':'ค้างรับ'],['unit','หน่วย'],['fulfillment','สถานะรับ'],...(canViewPrices()?[['unit_price','ราคา/หน่วย'],['total_value','มูลค่า'],['reason','เหตุผล']]:[])];
 renderTable($('#prArchiveDetailsTable'),columns,(row.items||[]).map(item=>({...item,remaining_qty:prLineRemaining(item),total_value:Number(item.order_qty)*Number(item.unit_price||0)})),{unit_price:money,total_value:money,fulfillment:value=>({CANCELLED:'ยกเลิกยอดค้าง',BACK_ORDER:'Back Order'})[value]||'—'});$('#prArchiveDetailsDialog').showModal();
}
