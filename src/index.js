import {qualityApi,qualityEnabled,qualityEnforced,qualityPermissions,qualityIssueGuards,usableUnitSql,qualityEnvironment} from './quality.js';
import {inventoryReport} from './inventory-report.js';
import {shelfLifeReport} from './shelf-life.js';
import { supplierReviewApi, supplierReviewFile } from './supplier-reviews.js';
import { issuePurchaseOrder, purchaseOrderFile, backOrders, resolvePurchaseOrder } from './procurement.js';
import { executiveSummary } from './executive.js';
import { exportWorkbook } from './export-xlsx.js';
import { snapshot, validateBackup, restoreInserts } from './backup.js';
import { DASHBOARD_DEFAULTS, dashboardPermissions, dashboardProjection } from './dashboard-permissions.js';
import { itemTemplate, previewItemImport, commitItemImport } from './item-import.js';
import { resolveMachine, machineApi } from './machines.js';
import { resolveSupplier, supplierApi } from "./suppliers.js";
import { analytics, period } from "./analytics.js";
import { makeLabelHtml } from "./labels.js";
import { stockWorkflow } from "./workflows.js";
import { subscriptionGate, tenantSetup } from "./subscription.js";
import { accessEmail } from "./access.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const COOKIE_MAX_AGE = 60 * 60 * 12;
const CLEAR_PASSWORD = "medicaltrend@2023";
const PASSWORD_ITERATIONS = 100000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      // Medical Trend's own Worker (no TENANT_ID) authenticates only via Cloudflare Access.
      // Customer tenant Workers keep their own username/password login.
      if (!env.TENANT_ID) env = { ...env, ACCESS_EMAIL: await accessEmail(request, env) };
      const subscription = await subscriptionGate(request, env);
      if (subscription) env = { ...env, SUBSCRIPTION_INFO: subscription };
      // Every Worker (tenant or Access) rejects cross-site writes; the Access cookie's SameSite setting is not relied on.
      if (url.pathname.startsWith('/api/') && !['GET','HEAD','OPTIONS'].includes(request.method) && request.headers.get('origin') !== url.origin) {
        throw httpError('Origin ไม่ถูกต้อง', 403);
      }
      if (url.pathname === '/api/tenant/setup') return await tenantSetup(request, env);
      if (url.pathname === '/api/subscription' && env.TENANT_ID) {
        if (request.method !== 'GET') throw httpError('Method not allowed', 405);
        await requireUser(request, env);
        return json({ ok: true, subscription });
      }
      await ensureBootstrap(env);
      if (url.pathname.startsWith("/api/")) {
        return await api(request, env);
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error(error);
      return json({ ok: false, error: error.message || "Server error", ...(env.TENANT_ID ? {} : { auth: "access" }) }, error.status || 500);
    }
  },
};

async function api(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, "") || "/";
  const method = request.method.toUpperCase();

  if (env.TENANT_ID && method === "POST" && path === "/login") return login(request, env);
  if (env.TENANT_ID && method === "POST" && path === "/logout") return logout(env, request);

  const user = await requireUser(request, env);
  env=await qualityEnvironment(env);
  if(path==='/settings/dashboard-permissions'){
    await requireAdmin(user);
    if(method==='GET')return json({ok:true,role:'staff',permissions:await loadDashboardPermissions(env,'staff')});
    if(method==='PUT'){
      const body=await readBody(request);
      if(body.role!=='staff'||!body.permissions||Object.keys(body.permissions).length!==Object.keys(DASHBOARD_DEFAULTS).length||Object.keys(DASHBOARD_DEFAULTS).some(k=>typeof body.permissions[k]!=='boolean')||Object.keys(body.permissions).some(k=>!(k in DASHBOARD_DEFAULTS)))throw httpError('ข้อมูลสิทธิ์ Dashboard ไม่ถูกต้อง');
      const before=await loadDashboardPermissions(env,'staff');
      await env.DB.batch([
        env.DB.prepare("INSERT OR REPLACE INTO settings(key,value,updated_at) VALUES('dashboard_permissions:staff',?,?)").bind(JSON.stringify(dashboardPermissions('staff',body.permissions)),now()),
        env.DB.prepare("INSERT INTO audit_logs(audit_id,timestamp,username,action,target_type,target_id,result,details) VALUES(?,?,?,'UPDATE_DASHBOARD_PERMISSIONS','role','staff','SUCCESS',?)").bind(nextId('AUD'),now(),user.username,JSON.stringify({before,after:dashboardPermissions('staff',body.permissions)}))
      ]);
      return json({ok:true,permissions:dashboardPermissions('staff',body.permissions)});
    }
    throw httpError('Method not allowed',405);
  }
  if (method === 'GET' && path === '/supplier-reviews/file') return supplierReviewFile(env,user,url.searchParams);
  if (path === '/supplier-reviews') return json(await supplierReviewApi(request,env,user,readBody),200,{'cache-control':'no-store'});
  if(method==='GET'&&path==='/reports/executive'){await requireAdmin(user);return json(await executiveSummary(env,url.searchParams),200,{"cache-control":"no-store"});}
  if (method === 'PUT' && /^\/purchase-requisitions\/[^/]+\/po-resolution$/.test(path)) {
    return json(await resolvePurchaseOrder(env,user,decodeURIComponent(path.split('/')[2]),await readBody(request)));
  }
  if(method==='PUT'&&/^\/purchase-requisitions\/[^/]+\/po$/.test(path))return json(await issuePurchaseOrder(request,env,user,readBody));
  if(method==='GET'&&/^\/purchase-requisitions\/[^/]+\/po-file$/.test(path))return purchaseOrderFile(env,user,decodeURIComponent(path.split('/')[2]));
  if (method==='GET' && path==='/reports/inventory') {
    const result=await inventoryReport(env,user,url.searchParams);
    return result instanceof Response ? result : json(result);
  }
  if (method==='GET' && path==='/reports/shelf-life') return json(await shelfLifeReport(env,url.searchParams));
  if(method==='GET'&&path==='/reports/back-orders')return json(await backOrders(env,user,url.searchParams),200,{'cache-control':'no-store'});
  const flow = workflows(env,user);
  if(path==='/quality/sample'&&method==='POST')return json(await flow.consume({...await readBody(request),kind:'VERIFY_SAMPLE'}));
  if(path.startsWith('/quality/')){const result=await qualityApi(request,env,user,readBody);return result instanceof Response?result:json(result);}
  if (method === "GET" && path === "/operations/status") return json(await flow.status(request));
  if (method === "GET" && /^\/operations\/[^/]+\/units$/.test(path)) return json(await flow.details(path.split('/')[2]));
  if (method === "GET" && path === "/operations") return json(await flow.history(request));
  if (method === "POST" && /^\/operations\/[^/]+\/reverse$/.test(path)) return json(await flow.reverse(await readBody(request),path.split('/')[2]));
  if (method === "GET" && path === "/pr-receiving") return json({ok:true,rows:(await env.DB.prepare("SELECT l.line_id,l.item_id,l.item_name,l.unit,l.order_qty,l.received_qty,p.pr_no,p.pr_id FROM purchase_requisition_items l JOIN purchase_requisitions p ON p.pr_id=l.pr_id WHERE p.status IN ('PO_ISSUED','PARTIALLY_RECEIVED') AND EXISTS(SELECT 1 FROM pr_purchase_orders po WHERE po.pr_id=p.pr_id) AND l.fulfillment<>'CANCELLED' AND l.received_qty<l.order_qty-0.000000001 AND (?='' OR l.item_id=? OR COALESCE(l.item_id,'')='') ORDER BY CASE WHEN l.item_id=? OR (COALESCE(l.item_id,'')='' AND l.item_name=? COLLATE NOCASE) THEN 0 ELSE 1 END,p.created_at DESC LIMIT 500")
   .bind(url.searchParams.get('item_id')||'',url.searchParams.get('item_id')||'',url.searchParams.get('item_id')||'',url.searchParams.get('item_name')||'').all()).results});
  if (method === "GET" && path === "/stock-counts") return json(await flow.counts());
  if(method==='GET'&&path==='/item-lots')return json(await flow.itemLots(url.searchParams));
  if(method==='GET'&&path==='/item-lots/units')return json(await flow.lotUnits(url.searchParams));
  if(method==='POST'&&path==='/dispose-expired')return json(await flow.disposeExpired(await readBody(request)));
  if(method==='POST'&&path==='/item-lots/edit')return json(await flow.editLot(await readBody(request)));
  if (method === "GET" && path === "/stock-counts/lots") return json(await flow.lots(url.searchParams.get('item_id')||''));
  if (method === "POST" && path === "/stock-counts") return json(await flow.createCount(await readBody(request)));
  if (method === "POST" && /^\/stock-counts\/[^/]+\/cancel$/.test(path)) return json(await flow.cancelCount(await readBody(request),path.split('/')[2]));
  if (method === "POST" && /^\/stock-counts\/[^/]+\/approve$/.test(path)) return json(await flow.approveCount(await readBody(request),path.split('/')[2]));
  if (method === "GET" && path === "/me") return json({ ok: true, user: publicUser(user), features: {iso_receipt_capture:env.ISO_RECEIPT_CAPTURE==='1'||qualityEnabled(env),iso_quality:qualityEnabled(env),iso_quality_enforced:qualityEnforced(env)},quality_permissions:await qualityPermissions(env,user), auth: env.ACCESS_EMAIL ? "access" : "password" });
  if (env.TENANT_ID && method === "PUT" && path === "/me/password") return changeOwnPassword(request, env, user);
  if(method==='PUT'&&path==='/dashboard/purchase-total'){
    if(user.role!=='admin')throw httpError('ต้องใช้สิทธิ์ผู้ดูแล',403);
    const body=await readBody(request),range=period(new URLSearchParams({period:'custom',start:body.start,end:body.end}));
    if(typeof body.total_value!=='number'||!Number.isFinite(body.total_value)||body.total_value<0||body.total_value>1e12)throw httpError('มูลค่าไม่ถูกต้อง',400);
    await env.DB.prepare('INSERT INTO analytics_purchase_totals(start_date,end_date,total_value,updated_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(start_date,end_date) DO UPDATE SET total_value=excluded.total_value,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(range.start,range.end,body.total_value,user.username,now()).run();
    await logAudit(env,user.username,'ANALYTICS_PURCHASE_TOTAL','period',range.start+'/'+range.end,'SUCCESS',body);
    return json({ok:true});
  }
  if (method === "PUT" && path === "/dashboard/delivery") {
    if(user.role!=='admin')throw httpError('ต้องใช้สิทธิ์ผู้ดูแล',403);
    const body=await readBody(request);
    const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&!isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    if(!valid(body.issued_date)||!valid(body.expected_date)||body.expected_date<body.issued_date||body.issued_date>dateOnly(new Date()))throw httpError('วันออก PO / วันนัดส่งไม่ถูกต้อง',400);
    const pr=await env.DB.prepare("SELECT pr_id FROM purchase_requisitions WHERE pr_id=? AND status IN ('APPROVED','PO_ISSUED','PARTIALLY_RECEIVED','RECEIVED')").bind(body.pr_id||'').first();
    if(!pr)throw httpError('ไม่พบเอกสารที่อนุมัติ',404);
    await env.DB.prepare('INSERT INTO pr_delivery_terms(pr_id,issued_date,expected_date,updated_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(pr_id) DO UPDATE SET issued_date=excluded.issued_date,expected_date=excluded.expected_date,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(body.pr_id,body.issued_date,body.expected_date,user.username,now()).run();
    await logAudit(env,user.username,'DELIVERY_TERMS','pr',body.pr_id,'SUCCESS',body);
    return json({ok:true});
  }
  if (method === "GET" && path === "/dashboard") return dashboard(request, env, user);
  if (path === '/machines' || path.startsWith('/machines/')) return json(await machineApi(request,env,user,{readBody}));
  if (path === '/suppliers' || path.startsWith('/suppliers/')) return json(await supplierApi(request,env,user,{readBody,logAudit}));
  if(method==='GET'&&path==='/items/template')return itemTemplate(env,user);
  if(method==='POST'&&path==='/items/import/preview')return json(await previewItemImport(request,env,user));
  if(method==='POST'&&path==='/items/import/commit')return json(await commitItemImport(request,env,user));
  if(method==='GET'&&/^\/items\/[^/]+\/stock$/.test(path)){
    const itemId=decodeURIComponent(path.split('/')[2]);
    const balance=await env.DB.prepare(STOCK_BALANCE_SQL).bind(itemId).first();
    if(!balance)throw httpError('ไม่พบรายการสินค้า',404);
    return json({ok:true,item_id:itemId,current_stock:balance.current_stock},200,{'cache-control':'no-store'});
  }
  if (method === "GET" && path === "/items") return listItems(request, env, user);
  if (method === "POST" && path === "/items") return addItem(request, env, user);
  if (method === "PUT" && path.startsWith("/items/") && path.endsWith("/active")) return setItemActive(request, env, user, path.split("/")[2]);
  if (method === "PUT" && path.startsWith("/items/")) return updateItem(request, env, user, path.split("/")[2]);
  if (method === "DELETE" && path.startsWith("/items/")) return deleteItem(env, user, path.split("/")[2]);
  if (method === "GET" && path === "/lots") return listLots(request, env);
  if (method === "GET" && path === "/stock/available") return availableStock(request, env);
  if (method === "POST" && path === "/receive") return receiveStock(request, env, user);
  if (method === "POST" && path === "/consume/preview") return consumePreview(request, env, user);
  if (method === "POST" && path === "/consume") return consumeStock(request, env, user);
  if (method === "POST" && path === "/labels") return labelPdf(request, env);
  if (method === "GET" && path === "/reports") return movementReport(request, env, user);
  if (method === "GET" && path === "/pr-suggestions") return dashboard(new Request(new URL("/api/pr-suggestions",request.url)), env, user, false);
  if (path === '/preferences/item-columns' && ['GET','PUT'].includes(method)) return itemColumnPreferences(request,env,user);
  if (method === "GET" && path === "/purchase-requisitions") return listPurchaseRequisitions(request, env, user);
  if (method === "POST" && path === "/purchase-requisitions/split") return splitPurchaseRequisitions(request, env, user);
  if (method === "POST" && path === "/purchase-requisitions") return createPurchaseRequisition(request, env, user);
  if(method==='PUT'&&/^\/purchase-requisitions\/[^/]+\/complete$/.test(path)){await requireAdmin(user);return completePurchaseRequisition(env,user,path.split('/')[2]);}
  if (method === "PUT" && path.startsWith("/purchase-requisitions/") && !path.endsWith("/approve") && !path.endsWith("/unapprove")) return updatePurchaseRequisition(request, env, user, path.split("/")[2]);
  if (method === "DELETE" && path.startsWith("/purchase-requisitions/")) return deletePurchaseRequisition(env, user, path.split("/")[2]);
  if (method === "GET" && path === "/settings") return getSettings(env,user);
  if (method === "PUT" && path === "/settings/expiring-days") { await requireAdmin(user); return setExpiringDays(request, env, user); }
  if (method === "PUT" && path === "/settings/branding") { await requireAdmin(user); return setBranding(request, env, user); }
  if (method === "GET" && path === "/export/excel") { await requireAdmin(user); return exportExcel(env, user, false); }
  if (method === "GET" && path === "/backup") { await requireAdmin(user); return backup(env, user); }
  if (method === "POST" && path === "/optimize") { await requireAdmin(user); return optimize(env, user); }

  const admin = await requireAdmin(user);
  if (method === "GET" && path === "/users") return listUsers(env, admin);
  if (method === "POST" && path === "/users") return addUser(request, env, admin);
  if (method === "PUT" && path.startsWith("/users/")) return updateUser(request, env, admin, path.split("/")[2]);
  if (method === "DELETE" && path.startsWith("/users/")) return deleteUser(env, admin, path.split("/")[2]);
  if (method === "PUT" && path.startsWith("/purchase-requisitions/") && path.endsWith("/approve")) {
    return approvePurchaseRequisition(request, env, admin, path.split("/")[2]);
  }
  if (method === "PUT" && path.startsWith("/purchase-requisitions/") && path.endsWith("/unapprove")) {
    return unapprovePurchaseRequisition(request, env, admin, path.split("/")[2]);
  }
  if (method === "GET" && path === "/audit") return auditLogs(env, admin);
  if (method === "GET" && path === "/export/audit") return exportExcel(env, admin, true);
  if (method === "POST" && path === "/restore") return restore(request, env, admin);
  if (method === "POST" && path === "/clear") return clearDatabase(request, env, admin);

  return json({ ok: false, error: "Not found" }, 404);
}

async function ensureBootstrap(env) {
  const setting = await env.DB.prepare("SELECT value FROM settings WHERE key = 'expiring_days'").first();
  if (!setting) {
    await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES ('expiring_days', '90', ?)").bind(now()).run();
  }
  if (env.TENANT_ID) return; // New customers set their own password using a one-time setup link.
  if (env.ACCESS_EMAIL) return; // Access users are matched by email; no default password account.
  const userCount = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE is_active = 1").first();
  const admin = await env.DB.prepare("SELECT * FROM users WHERE lower(username) = 'admin'").first();
  if (!userCount?.n || !admin || admin.password_hash === "AUTO_CREATE_ON_FIRST_LOGIN") {
    const hp = await hashPassword("1111");
    await env.DB.prepare(
      `INSERT OR REPLACE INTO users
       (user_id, username, password_hash, salt, role, is_active, created_at, updated_at)
       VALUES (?, 'admin', ?, ?, 'admin', 1, ?, ?)`
    ).bind(admin?.user_id || nextId("USR"), hp.hash, hp.salt, now(), now()).run();
  }
}

async function login(request, env) {
  const body = await readBody(request);
  const username = String(body.username || "").trim();
  const password = String(body.password || "");
  const user = await env.DB.prepare("SELECT * FROM users WHERE lower(username) = lower(?) AND is_active = 1").bind(username).first();
  if (!user || !(await verifyPassword(password, user.salt, user.password_hash))) {
    await logAudit(env, username || "unknown", "LOGIN_FAILED", "user", username, "FAIL");
    return json({ ok: false, error: "username หรือ password ไม่ถูกต้อง" }, 401);
  }
  await logAudit(env, user.username, "LOGIN_SUCCESS", "user", user.username);
  const token = await signSession(env, { user_id: user.user_id, username: user.username, role: user.role, tenant_id: env.TENANT_ID || null, exp: unixNow() + COOKIE_MAX_AGE });
  return json({ ok: true, user: publicUser(user) }, 200, { "set-cookie": cookie(env, token, request) });
}

async function logout(env, request) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return json({ ok: true }, 200, { "set-cookie": `${env.SESSION_COOKIE || "mt_stock_session"}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}` });
}

async function loadDashboardPermissions(env,role){
 let saved={};try{saved=JSON.parse(await settingValue(env,'dashboard_permissions:staff','{}'));}catch{}
 return dashboardPermissions(role,saved);
}
async function dashboard(request, env, user, includeAnalytics=true) {
  const permissions=includeAnalytics?await loadDashboardPermissions(env,user.role):null;
  const showPrices=canViewPrices(user);
  const url = new URL(request.url);
  const q = `%${(url.searchParams.get("q") || "").trim().toLowerCase()}%`;
  const machine = (url.searchParams.get("machine") || "").trim().toLowerCase();
  const expiringDays = await expiringDaysSetting(env);
  const rows = await env.DB.prepare(
    `SELECT i.item_id, i.reagent_name AS name, i.machine, i.main_unit, i.sub_unit, i.sub_per_main,
            i.supplier, i.unit_price, i.main_unit_price, i.lead_time_days, i.reorder_point_sub,
            COUNT(s.barcode) AS qty_sub,
            MIN(CASE WHEN s.status = 'IN_STOCK' THEN s.expiry_date END) AS expiry,
            GROUP_CONCAT(DISTINCT CASE WHEN s.status = 'IN_STOCK' THEN s.lot END) AS lots
     FROM items i
     LEFT JOIN stock_units s ON s.item_id = i.item_id AND s.status = 'IN_STOCK'
     WHERE i.is_deleted = 0 AND i.is_active = 1
       AND (? = '' OR lower(i.machine) = ?)
       AND (? = '%%' OR lower(i.reagent_name) LIKE ? OR lower(i.machine) LIKE ? OR lower(i.supplier) LIKE ?)
     GROUP BY i.item_id
     ORDER BY lower(i.reagent_name)`
  ).bind(machine, machine, q, q, q, q).all();
  const machines = await machineOptions(env, true);

  const today = dateOnly(new Date());
  const data = (rows.results || []).map((row) => {
    const qtySub = Number(row.qty_sub || 0);
    const subPerMain = Math.max(1, Number(row.sub_per_main || 1));
    const unitPrice = Number(row.unit_price || 0);
    const expiry = row.expiry || "";
    const diff = expiry ? daysBetween(today, expiry) : null;
    let status = "OK";
    if (qtySub <= 0) status = "CRITICAL";
    else if (diff !== null && diff < 0) status = "EXPIRED";
    else if (qtySub <= Number(row.reorder_point_sub || 0)) status = "REORDER";
    else if (diff !== null && diff <= expiringDays) status = "EXPIRING";
    return {
      ...row,
      qty_sub: qtySub,
      qty_main: Math.floor(qtySub / subPerMain),
      qty_main_display: `${Math.floor(qtySub / subPerMain)} ${row.main_unit || ""}${qtySub % subPerMain ? ` + ${qtySub % subPerMain} ${row.sub_unit || ""}` : ""}`.trim(),
      lot: row.lots || "",
      expiry,
      status,
      stock_value: round(qtySub * unitPrice),
    };
  });
  const totalValue = round(data.reduce((sum, row) => sum + row.stock_value, 0));
  const payload = {
    ok: true,
    rows: showPrices ? data : data.map(stripPriceFields),
    machines,
    analytics: includeAnalytics ? await analytics(env,url.searchParams,data,showPrices) : null,
    expiring_days: expiringDays,
    total_value: showPrices ? totalValue : null,
    can_view_prices: showPrices,
  };
  return json(includeAnalytics?dashboardProjection(payload,permissions):payload);
}

const ITEM_COLUMN_KEYS=['active_label','reagent_name','machine','main_unit','sub_unit','sub_per_main','stock_quantity','supplier','lead_time_days','reorder_point_sub','main_unit_price','actions'];
async function itemColumnPreferences(request,env,user){
 const key='user_item_columns:'+user.user_id;
 const allowed=ITEM_COLUMN_KEYS.filter(column=>canViewPrices(user)||column!=='main_unit_price');
 if(request.method==='GET'){
  const saved=await settingValue(env,key,'');let columns=null;
  try{const parsed=JSON.parse(saved);if(Array.isArray(parsed))columns=parsed.filter(column=>allowed.includes(column));}catch{}
  return json({ok:true,columns:columns?.length?columns:null});
 }
 const body=await readBody(request);
 if(!Array.isArray(body.columns)||!body.columns.length||body.columns.some(column=>!allowed.includes(column)))throw httpError('เลือกอย่างน้อยหนึ่งคอลัมน์ที่มีสิทธิ์แสดง');
 const columns=[...new Set(body.columns)];
 await env.DB.prepare('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').bind(key,JSON.stringify(columns),now()).run();
 return json({ok:true,columns});
}

async function listItems(request, env, user) {
  const url = new URL(request.url);
  const q = `%${(url.searchParams.get("q") || "").trim().toLowerCase()}%`;
  const machine = (url.searchParams.get("machine") || "").trim().toLowerCase();
  const stockColumn=url.searchParams.get('include_stock')==='1'
    ? ", (SELECT COUNT(*) FROM stock_units s WHERE s.item_id=items.item_id AND s.status='IN_STOCK') AS stock_quantity"
    : '';
  const rows = await env.DB.prepare(
    `SELECT items.*${stockColumn} FROM items
     WHERE is_deleted = 0
       AND (? = '' OR lower(machine) = ?)
       AND (? = '%%' OR lower(reagent_name) LIKE ? OR lower(machine) LIKE ? OR lower(supplier) LIKE ?)
     ORDER BY lower(reagent_name)`
  ).bind(machine, machine, q, q, q, q).all();
  const data = rows.results || [];
  return json({ ok: true, rows: canViewPrices(user) ? data : data.map(stripPriceFields), machines: await machineOptions(env, false), can_view_prices: canViewPrices(user) });
}

async function machineOptions(env, activeOnly = false) {
  const rows = await env.DB.prepare(
    `SELECT DISTINCT machine
     FROM items
     WHERE is_deleted = 0 ${activeOnly ? "AND is_active = 1" : ""} AND machine IS NOT NULL AND trim(machine) <> ''
     ORDER BY lower(machine)`
  ).all();
  return (rows.results || []).map((row) => row.machine);
}

async function addItem(request, env, user) {
  const body=await readBody(request);
  const data = {...cleanItem(body),...await resolveSupplier(env,body),...await resolveMachine(env,body)};
  if (!canViewPrices(user)) { data.unit_price = 0; data.main_unit_price = 0; }
  const itemId = nextId("ITM");
  await env.DB.prepare(
    `INSERT INTO items
     (item_id, reagent_name, machine, main_unit, sub_unit, sub_per_main, supplier, unit_price, main_unit_price,
      lead_time_days, reorder_point_sub, created_at, updated_at, created_by, updated_by, has_sub_unit, supplier_id, is_active, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`
  ).bind(itemId, data.reagent_name, data.machine, data.main_unit, data.sub_unit, data.sub_per_main, data.supplier,
    data.unit_price, data.main_unit_price, data.lead_time_days, data.reorder_point_sub, now(), now(), user.username, user.username, data.has_sub_unit, data.supplier_id).run();
  await logAudit(env, user.username, "ADD_ITEM", "item", itemId, "SUCCESS", data);
  return json({ ok: true, item_id: itemId });
}

async function updateItem(request, env, user, itemId) {
  const before = await getExistingItem(env, itemId);
  const body=await readBody(request);
  const data = {...cleanItem(body),...await resolveSupplier(env,body,before.supplier_id),...await resolveMachine(env,body,before.machine)};
  const unitsChanged = data.main_unit !== before.main_unit || data.sub_unit !== before.sub_unit
    || data.sub_per_main !== Number(before.sub_per_main) || data.has_sub_unit !== Number(before.has_sub_unit ?? 1);
  if (unitsChanged) {
    const history = await env.DB.prepare("SELECT 1 AS found FROM stock_units WHERE item_id = ? LIMIT 1").bind(itemId).first();
    if (history) throw httpError("รายการนี้มีประวัติสต๊อกแล้ว ไม่สามารถเปลี่ยนหน่วยหรืออัตราแปลงได้ กรุณาสร้างรายการใหม่", 409);
  }
  if (!canViewPrices(user)) {
    data.unit_price = Number(before.unit_price || 0);
    data.main_unit_price = Number(before.main_unit_price || 0);
  }
  await env.DB.prepare(
    `UPDATE items SET reagent_name = ?, machine = ?, main_unit = ?, sub_unit = ?, sub_per_main = ?, supplier = ?,
      unit_price = ?, main_unit_price = ?, lead_time_days = ?, reorder_point_sub = ?, updated_at = ?, updated_by = ?, has_sub_unit = ?, supplier_id = ?
     WHERE item_id = ? AND is_deleted = 0`
  ).bind(data.reagent_name, data.machine, data.main_unit, data.sub_unit, data.sub_per_main, data.supplier,
    data.unit_price, data.main_unit_price, data.lead_time_days, data.reorder_point_sub, now(), user.username, data.has_sub_unit, data.supplier_id, itemId).run();
  await env.DB.prepare(
    `UPDATE stock_units SET reagent_name = ?, machine = ?, sub_unit = ? WHERE item_id = ? AND status = 'IN_STOCK'`
  ).bind(data.reagent_name, data.machine, data.sub_unit, itemId).run();
  await env.DB.prepare(
    `UPDATE package_barcodes SET reagent_name = ?, machine = ?, main_unit = ?, sub_unit = ? WHERE item_id = ? AND status = 'IN_STOCK'`
  ).bind(data.reagent_name, data.machine, data.main_unit, data.sub_unit, itemId).run();
  if(!before.supplier_id||before.supplier_id==='SUP-UNASSIGNED')await env.DB.prepare("UPDATE stock_units SET supplier_id=? WHERE item_id=? AND (supplier_id='SUP-UNASSIGNED' OR supplier_id IS NULL) AND supplier_verified=0").bind(data.supplier_id,itemId).run();
  await logAudit(env, user.username, "UPDATE_ITEM", "item", itemId, "SUCCESS", { before, after: data });
  return json({ ok: true });
}

async function deleteItem(env, user, itemId) {
  const item = await getExistingItem(env, itemId);
  await env.DB.prepare("UPDATE items SET is_deleted = 1, updated_at = ?, updated_by = ? WHERE item_id = ?").bind(now(), user.username, itemId).run();
  await logAudit(env, user.username, "DELETE_ITEM", "item", itemId, "SUCCESS", { name: item.reagent_name });
  return json({ ok: true });
}

async function setItemActive(request, env, user, itemId) {
  const item = await getExistingItem(env, itemId);
  const body = await readBody(request);
  const isActive = body.is_active === false || body.is_active === 0 || body.is_active === "0" ? 0 : 1;
  await env.DB.prepare("UPDATE items SET is_active = ?, updated_at = ?, updated_by = ? WHERE item_id = ? AND is_deleted = 0").bind(isActive, now(), user.username, itemId).run();
  await logAudit(env, user.username, isActive ? "ACTIVATE_ITEM" : "INACTIVATE_ITEM", "item", itemId, "SUCCESS", { name: item.reagent_name });
  return json({ ok: true, is_active: isActive });
}

async function listLots(request, env) {
  const url = new URL(request.url);
  const itemId = String(url.searchParams.get("item_id") || "").trim();
  if (!itemId) return json({ ok: true, rows: [] });
  const rows = await env.DB.prepare(
    `SELECT lot, MIN(expiry_date) AS expiry_date,
            SUM(CASE WHEN status = 'IN_STOCK' THEN 1 ELSE 0 END) AS qty_in_stock,
            MAX(received_at) AS last_received_at
     FROM stock_units
     WHERE item_id = ? AND lot <> '' AND expiry_date >= ?
     GROUP BY lot
     ORDER BY expiry_date ASC, lower(lot) ASC
     LIMIT 100`
  ).bind(itemId, dateOnly(new Date())).all();
  return json({ ok: true, rows: rows.results || [] });
}

async function availableStock(request, env) {
  const url = new URL(request.url);
  const q = `%${(url.searchParams.get("q") || "").trim().toLowerCase()}%`;
  const units = await env.DB.prepare(
    `SELECT barcode, item_id, reagent_name, lot, expiry_date, machine, '' AS main_unit, sub_unit, 1 AS quantity_sub, 0 AS is_package, received_at
     FROM stock_units
     WHERE status = 'IN_STOCK' AND parent_barcode = '' AND (? = '%%' OR lower(barcode) LIKE ? OR lower(reagent_name) LIKE ? OR lower(lot) LIKE ?)
     UNION ALL
     SELECT p.package_barcode AS barcode, p.item_id, p.reagent_name, p.lot, p.expiry_date, p.machine, p.main_unit, p.sub_unit,
            COUNT(s.barcode) AS quantity_sub, 1 AS is_package, p.received_at
     FROM package_barcodes p
     LEFT JOIN stock_units s ON s.parent_barcode = p.package_barcode AND s.status = 'IN_STOCK'
     WHERE p.status = 'IN_STOCK' AND (? = '%%' OR lower(p.package_barcode) LIKE ? OR lower(p.reagent_name) LIKE ? OR lower(p.lot) LIKE ?)
     GROUP BY p.package_barcode
     ORDER BY expiry_date, reagent_name
     LIMIT 500`
  ).bind(q, q, q, q, q, q, q, q).all();
  if(qualityEnforced(env)){
    const codes=JSON.stringify((units.results||[]).map(row=>row.barcode));
    const {results}=await env.DB.prepare(`SELECT COALESCE(NULLIF(s.parent_barcode,''),s.barcode) code,SUM(CASE WHEN ${usableUnitSql('s')} THEN 1 ELSE 0 END) usable FROM stock_units s WHERE s.status='IN_STOCK' AND (s.barcode IN (SELECT value FROM json_each(?)) OR s.parent_barcode IN (SELECT value FROM json_each(?))) GROUP BY COALESCE(NULLIF(s.parent_barcode,''),s.barcode)`).bind(codes,codes).all();
    const usable=new Map(results.map(row=>[row.code,Number(row.usable)]));
    return json({ok:true,quality_enforced:true,rows:(units.results||[]).map(row=>({...row,usable_quantity:usable.get(row.barcode)||0,quality_status:(usable.get(row.barcode)||0)===Number(row.quantity_sub)?'ปล่อยใช้แล้ว':'ห้ามใช้ / รอทวนสอบ / หมดอายุ'}))});
  }
  return json({ ok: true, rows: units.results || [] });
}

async function receiveStock(request, env, user) {
 return json(await workflows(env,user).receive(await readBody(request)));
}

function insertStockUnit(env, code, item, lot, expiry, note, username, parent) {
  return env.DB.prepare(
    `INSERT INTO stock_units
     (barcode, item_id, reagent_name, lot, expiry_date, machine, sub_unit, status, received_at, note, parent_barcode, received_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'IN_STOCK', ?, ?, ?, ?)`
  ).bind(code, item.item_id, item.reagent_name, lot, expiry, item.machine, item.sub_unit, now(), note, parent, username);
}

async function consumePreview(request, env, user) {
  const body = await readBody(request);
  const barcode = String(body.barcode || "").trim();
  if (!barcode) throw httpError("กรุณาระบุ QR code");
  const target = await findStockTarget(env, barcode);
  if(qualityEnforced(env)&&body.kind!=='DISPOSE'){
   const count=target.is_package?int(body.package_quantity,target.quantity_sub):1;
   const units=target.is_package?(await env.DB.prepare("SELECT * FROM stock_units WHERE parent_barcode=? AND status='IN_STOCK' ORDER BY expiry_date,received_at,barcode LIMIT ?").bind(target.barcode,count).all()).results:[target];
   await qualityIssueGuards(env,user,units,{sampling:false,guard:()=>null,id:'preview'});
  }
  const warnings = await fefoWarnings(env, target, int(body.package_quantity, target.quantity_sub));
  const {note,...operational} = target;
  return json({ ok: true, target:canViewPrices(user)?target:operational, warnings });
}

async function consumeStock(request, env, user) {
 return json(await workflows(env,user).consume(await readBody(request)));
}

async function movementReport(request, env, user) {
  const url = new URL(request.url);
  const requestedType=url.searchParams.get("type");
  const reportType=["receive","consume","dispose","verification","adjustment","all"].includes(requestedType)?requestedType:"receive";
  const today = dateOnly(new Date());
  const from = validDate(url.searchParams.get("from")) || today;
  const to = validDate(url.searchParams.get("to")) || from;
  const start = from <= to ? from : to;
  const end = from <= to ? to : from;
  const q = `%${(url.searchParams.get("q") || "").trim().toLowerCase()}%`;
  const typeSql = {receive:"m.type='RECEIVE'",consume:"m.type IN ('CONSUME','CONSUME_PACKAGE')",dispose:"m.type='DISPOSE'",verification:"m.type='VERIFY_SAMPLE'",adjustment:"m.type='ADJUSTMENT'",all:"1=1"}[reportType];
  const rows = await env.DB.prepare(
    `SELECT m.*,COALESCE(NULLIF(m.unit,''),i.sub_unit,i.main_unit,'') AS display_unit,
            COALESCE(o.reversed_by,'') AS reversed_by
     FROM movements m LEFT JOIN items i ON i.item_id=m.item_id
     LEFT JOIN stock_operations o ON o.operation_id=m.movement_id
     WHERE ${typeSql}
       AND date(m.timestamp) BETWEEN ? AND ?
       AND (? = '%%' OR lower(m.reagent_name) LIKE ? OR lower(m.lot) LIKE ? OR lower(m.barcode) LIKE ? OR lower(m.operator_username) LIKE ?)
     ORDER BY m.timestamp DESC
     LIMIT 2000`
  ).bind(start, end, q, q, q, q, q).all();
  const data = rows.results || [];
  const totalsByUnit = {};
  for (const row of data) if (!row.reversed_by && !row.type.startsWith('REVERSAL_')) totalsByUnit[row.display_unit]=(totalsByUnit[row.display_unit]||0)+Number(row.quantity_sub||0)*(reportType==='all'&&['CONSUME','CONSUME_PACKAGE','DISPOSE','VERIFY_SAMPLE'].includes(row.type)?-1:1);
  const totalQty = Object.values(totalsByUnit).reduce((a,b)=>a+b,0);
  const items = new Set(data.map((row) => row.item_id).filter(Boolean)).size;
  return json({ ok: true, report_type: reportType, from: start, to: end, rows: canViewPrices(user) ? data : data.map(({operator_note,...row})=>row), summary: { rows: data.length, quantity_sub: totalQty, totals_by_unit: totalsByUnit, items }, can_view_prices: canViewPrices(user) });
}

async function listPurchaseRequisitions(request,env,user){
 const params=new URL(request.url).searchParams,scope=params.get('scope')||'active';
 if(!['active','archive'].includes(scope))throw httpError('ประเภทใบ PR ไม่ถูกต้อง');
 const page=scope==='archive'?Math.max(1,Math.min(100000,parseInt(params.get('page'),10)||1)):1,pageSize=scope==='archive'?50:300,q='%'+String(params.get('q')||'').trim()+'%';
 const where=`p.status${scope==='archive'?"='COMPLETED'":"<>'COMPLETED'"} AND (?='admin' OR p.requested_by=?) AND (p.pr_no LIKE ? OR p.requester LIKE ? OR po.po_no LIKE ? OR EXISTS(SELECT 1 FROM purchase_requisition_items l WHERE l.pr_id=p.pr_id AND (l.supplier LIKE ? OR l.item_name LIKE ?)))`;
 const values=[user.role,user.username,q,q,q,q,q],join='FROM purchase_requisitions p LEFT JOIN pr_purchase_orders po ON po.pr_id=p.pr_id';
 const results=await env.DB.batch([
  env.DB.prepare(`SELECT p.*,po.po_no,po.link po_link,po.file_name po_file_name,po.issued_date po_issued_date,po.created_at po_version,EXISTS(SELECT 1 FROM stock_operations o JOIN purchase_requisition_items l ON l.line_id=o.pr_line_id WHERE l.pr_id=p.pr_id) AS has_receipt_history ${join} WHERE ${where} ORDER BY ${scope==='archive'?'COALESCE(p.completed_at,p.updated_at,p.created_at)':'p.created_at'} DESC,p.pr_id DESC LIMIT ? OFFSET ?`).bind(...values,pageSize,(page-1)*pageSize),
  env.DB.prepare(`SELECT COUNT(*) total ${join} WHERE ${where}`).bind(...values)
 ]);
 const rows=results[0].results||[],lines=[];
 for(let offset=0;offset<rows.length;offset+=90){const ids=rows.slice(offset,offset+90).map(row=>row.pr_id);const result=await env.DB.prepare(`SELECT * FROM purchase_requisition_items WHERE pr_id IN (${ids.map(()=>'?').join(',')}) ORDER BY rowid`).bind(...ids).all();lines.push(...result.results);}
 for(const row of rows){
  if (!canViewPrices(user)) {
    delete row.po_link;
    delete row.po_file_name;
    delete row.note;
  }
  const items=lines.filter(item=>item.pr_id===row.pr_id);row.items=canViewPrices(user)?items:items.map(({reason,...item})=>stripPriceFields(item));row.total_value=canViewPrices(user)?round(items.reduce((sum,item)=>sum+Number(item.order_qty||0)*Number(item.unit_price||0),0)):null;}
 return json({ok:true,rows,scope,page,page_size:pageSize,total:results[1].results[0].total,can_view_prices:canViewPrices(user),can_approve_pr:canViewPrices(user)},200,{'cache-control':'no-store'});
}

const STOCK_BALANCE_SQL=`SELECT CASE WHEN has_sub_unit=0 THEN qty||' '||main_unit ELSE CAST(qty/factor AS INTEGER)||' '||main_unit||CASE WHEN qty%factor>0 THEN ' + '||(qty%factor)||' '||sub_unit ELSE '' END END AS current_stock FROM (SELECT main_unit,sub_unit,has_sub_unit,MAX(1,sub_per_main) factor,(SELECT COUNT(*) FROM stock_units s WHERE s.item_id=i.item_id AND s.status='IN_STOCK') qty FROM items i WHERE item_id=? AND is_deleted=0)`;

function purchaseRequisitionBatch(body,env,user) {
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw httpError("กรุณาเพิ่มรายการในใบ PR ก่อนส่งอนุมัติ");
  const prId = nextId("PRQ");
  const prNo = String(body.pr_no || "").trim() || `PR-${compactDate()}-${prId.slice(-4)}`;
  const requestDate = validDate(body.request_date) || dateOnly(new Date());
  const requester = String(body.requester || user.username).trim() || user.username;
  const department = String(body.department || "").trim();
  const approver = "";
  const note = "";
  const nowText = now();
  const batch = [
    env.DB.prepare(
      `INSERT INTO purchase_requisitions
       (pr_id, pr_no, request_date, requester, department, approver, note, status, requested_by, approved_by, approved_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, '', NULL, ?, ?)`
    ).bind(prId, prNo, requestDate, requester, department, approver, note, user.username, nowText, nowText),
  ];
  items.forEach((item) => {
    const itemName = String(item.name || item.item_name || "").trim();
    if (!itemName) return;
    const manualStock=item.source==='manual'&&String(item.item_id||'').trim();
    batch.push(env.DB.prepare(
      `INSERT INTO purchase_requisition_items
       (line_id, pr_id, item_id, item_name, supplier, current_stock, lot, expiry, order_qty, unit, unit_price, reason, source, supplier_id)
       VALUES (?, ?, ?, ?, ?, ${manualStock?`COALESCE((${STOCK_BALANCE_SQL}),?)`:"?"}, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT supplier_id FROM suppliers WHERE name=? COLLATE NOCASE),(SELECT supplier_id FROM items WHERE item_id=? AND ?='')))`
    ).bind(
      nextId("PRI"), prId, String(item.item_id || ""), itemName, String(item.supplier || ""),
      ...(manualStock?[String(item.item_id),String(item.current_stock||'')]:[String(item.current_stock||'')]), String(item.lot || ""), String(item.expiry || ""),
      Math.max(0, Number(item.order_qty || 0)), String(item.unit || ""),
      canViewPrices(user) ? Number(item.unit_price || 0) : 0,
      String(item.reason || ""), String(item.source || ""), String(item.supplier||'').trim(), String(item.item_id||''), String(item.supplier||'').trim()
    ));
  });
  if (batch.length < 2) throw httpError("กรุณาเพิ่มรายการในใบ PR ก่อนส่งอนุมัติ");
  return {batch,pr_id:prId,pr_no:prNo};
}
async function createPurchaseRequisition(request,env,user){
 const body=await readBody(request),result=purchaseRequisitionBatch(body,env,user);
 await env.DB.batch(result.batch);
 await logAudit(env,user.username,'CREATE_PR','purchase_requisition',result.pr_no,'SUCCESS',{pr_id:result.pr_id,lines:result.batch.length-1});
 return json({ok:true,pr_id:result.pr_id,pr_no:result.pr_no});
}
async function splitPurchaseRequisitions(request,env,user){
 const body=await readBody(request),items=body.items;
 if(!Array.isArray(items)||!items.length||items.length>200)throw httpError('เลือกสินค้า 1–200 รายการก่อนสร้าง PR แยก Supplier');
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(body.request_id||''))throw httpError('รหัสคำขอไม่ถูกต้อง');
 const fingerprint=hex(await crypto.subtle.digest('SHA-256',enc(JSON.stringify(body))));
 const replay=async()=>{
  const row=await env.DB.prepare('SELECT * FROM pr_split_requests WHERE request_id=? AND username=?').bind(body.request_id,user.username).first();
  if(!row)return null;
  if(row.payload_hash!==fingerprint)throw httpError('คำขอนี้ถูกใช้กับข้อมูลอื่นแล้ว กรุณาเริ่มใหม่',409);
  return json(JSON.parse(row.result_json));
 };
 const previous=await replay();if(previous)return previous;
 const suppliers=(await env.DB.prepare('SELECT supplier_id,name FROM suppliers WHERE is_active=1 AND is_placeholder=0').all()).results||[];
 const itemIds=[...new Set(items.map(item=>String(item.item_id||'')))];
 const knownItems=new Set(((await env.DB.prepare(`SELECT item_id FROM items WHERE is_active=1 AND item_id IN (${itemIds.map(()=>'?').join(',')})`).bind(...itemIds).all()).results||[]).map(row=>row.item_id));
 const groups=new Map();
 for(const item of items){
  if(!knownItems.has(String(item.item_id||'')))throw httpError('รายการสินค้าไม่พบหรือถูกปิดใช้งาน กรุณารีเฟรช');
  const supplier=suppliers.find(s=>s.name.toLowerCase()===String(item.supplier||'').trim().toLowerCase());
  if(!supplier)throw httpError('กรุณากำหนด Supplier ที่เปิดใช้งานให้ทุกรายการก่อนสร้าง PR');
  if(!String(item.name||item.item_name||'').trim()||!String(item.item_id||'').trim()||!Number.isFinite(Number(item.order_qty))||Number(item.order_qty)<=0||!String(item.unit||'').trim()||!Number.isFinite(Number(item.unit_price||0))||Number(item.unit_price||0)<0)throw httpError('ชื่อรายการ จำนวน หน่วย หรือราคาไม่ถูกต้อง');
  if(!groups.has(supplier.supplier_id))groups.set(supplier.supplier_id,{supplier,items:[]});
  groups.get(supplier.supplier_id).items.push({...item,supplier:supplier.name});
 }
 const results=[],statements=[];let sequence=0;
 for(const {supplier,items:lines} of groups.values()){
  sequence++;
  const pr=purchaseRequisitionBatch({...body,pr_no:body.pr_no?String(body.pr_no).trim()+'-'+String(sequence).padStart(2,'0'):'',items:lines},env,user);
  results.push({pr_id:pr.pr_id,pr_no:pr.pr_no,supplier:supplier.name,lines:lines.length});statements.push(...pr.batch);
  statements.push(env.DB.prepare("INSERT INTO audit_logs (audit_id,timestamp,username,action,target_type,target_id,result,details) VALUES (?,?,?,?,?,?,?,?)").bind(nextId('AUD'),now(),user.username,'CREATE_PR','purchase_requisition',pr.pr_no,'SUCCESS',JSON.stringify({pr_id:pr.pr_id,lines:lines.length,split_request:body.request_id,supplier_id:supplier.supplier_id})));
 }
 const response={ok:true,rows:results};
 statements.unshift(env.DB.prepare('INSERT INTO pr_split_requests(request_id,username,payload_hash,result_json,created_at) VALUES(?,?,?,?,?)').bind(body.request_id,user.username,fingerprint,JSON.stringify(response),now()));
 try{await env.DB.batch(statements);}catch(error){const saved=await replay();if(saved)return saved;throw error;}
 return json(response);
}

async function completePurchaseRequisition(env,admin,prId){
 const pr=await env.DB.prepare('SELECT * FROM purchase_requisitions WHERE pr_id=?').bind(prId).first();
 if(!pr)throw httpError('ไม่พบใบ PR',404);
 if(pr.status==='COMPLETED')return json({ok:true,already_completed:true});
 if(pr.status!=='RECEIVED')throw httpError('ต้องออก PO และรับสินค้าครบทุกบรรทัดก่อนจบกระบวนการ ไม่สามารถปิดขณะมี Back Order',409);
 const stamp=now(),auditId=nextId('AUD');
 const results=await env.DB.batch([
  env.DB.prepare("UPDATE purchase_requisitions SET status='COMPLETED',completed_by=?,completed_at=?,updated_at=? WHERE pr_id=? AND status=? AND EXISTS(SELECT 1 FROM pr_purchase_orders po WHERE po.pr_id=purchase_requisitions.pr_id) AND NOT EXISTS(SELECT 1 FROM purchase_requisition_items l WHERE l.pr_id=purchase_requisitions.pr_id AND l.fulfillment<>'CANCELLED' AND l.received_qty<l.order_qty-0.000000001)").bind(admin.username,stamp,stamp,prId,pr.status),
  env.DB.prepare("INSERT INTO audit_logs(audit_id,timestamp,username,action,target_type,target_id,result,details) SELECT ?,?,?,'COMPLETE_PR','purchase_requisition',pr_no,'SUCCESS',json_object('pr_id',pr_id,'previous_status',?,'outstanding_lines',(SELECT COUNT(*) FROM purchase_requisition_items WHERE pr_id=? AND fulfillment<>'CANCELLED' AND received_qty<order_qty-0.000000001)) FROM purchase_requisitions WHERE pr_id=? AND completed_by=? AND completed_at=? AND changes()=1").bind(auditId,stamp,admin.username,pr.status,prId,prId,admin.username,stamp)
 ]);
 if(!results[0].meta.changes)throw httpError('สถานะใบ PR เปลี่ยนแล้ว กรุณารีเฟรช',409);
 return json({ok:true});
}

async function approvePurchaseRequisition(request, env, admin, prId) {
  const pr = await env.DB.prepare("SELECT * FROM purchase_requisitions WHERE pr_id = ?").bind(prId).first();
  if (!pr) throw httpError("ไม่พบใบ PR", 404);
  if (pr.status !== "PENDING") throw httpError("อนุมัติได้เฉพาะใบ PR ที่รออนุมัติ", 409);
  await readBody(request);
  const approver = admin.username;
  const changed=await env.DB.prepare(
    "UPDATE purchase_requisitions SET status = 'APPROVED', approver = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE pr_id = ? AND status='PENDING'"
  ).bind(approver, admin.username, now(), now(), prId).run();
  if(!changed.meta.changes)throw httpError("สถานะใบ PR เปลี่ยนแล้ว กรุณารีเฟรช",409);
  await logAudit(env, admin.username, "APPROVE_PR", "purchase_requisition", pr.pr_no, "SUCCESS", { pr_id: prId, approver });
  return json({ ok: true });
}

async function unapprovePurchaseRequisition(request, env, admin, prId) {
  const pr = await env.DB.prepare("SELECT * FROM purchase_requisitions WHERE pr_id = ?").bind(prId).first();
  if (!pr) throw httpError("ไม่พบใบ PR", 404);
  const receipts = await env.DB.prepare("SELECT 1 AS found FROM stock_operations o JOIN purchase_requisition_items l ON l.line_id=o.pr_line_id WHERE l.pr_id=? LIMIT 1").bind(prId).first();
  if (receipts) throw httpError("ใบ PR นี้มีประวัติรับของแล้ว ต้องเก็บเอกสารเดิมไว้ตรวจสอบ",409);
  if (pr.status !== "APPROVED") throw httpError("ถอยอนุมัติได้เฉพาะใบ PR ที่อนุมัติแล้วเท่านั้น", 409);
  await readBody(request);
  const changed = await env.DB.prepare(
    "UPDATE purchase_requisitions SET status = 'PENDING', approver = '', approved_by = '', approved_at = NULL, updated_at = ? WHERE pr_id = ? AND status='APPROVED' AND NOT EXISTS (SELECT 1 FROM stock_operations o JOIN purchase_requisition_items l ON l.line_id=o.pr_line_id WHERE l.pr_id=purchase_requisitions.pr_id)"
  ).bind(now(), prId).run();
  if (!changed.meta.changes) throw httpError("ใบ PR มีรายการรับของระหว่างทำงาน กรุณารีเฟรช",409);
  await logAudit(env, admin.username, "UNAPPROVE_PR", "purchase_requisition", pr.pr_no, "SUCCESS", { pr_id: prId, previous_approved_by: pr.approved_by, previous_approved_at: pr.approved_at });
  return json({ ok: true });
}

async function updatePurchaseRequisition(request, env, user, prId) {
  const pr = await env.DB.prepare("SELECT * FROM purchase_requisitions WHERE pr_id = ?").bind(prId).first();
  if (!pr) throw httpError("ไม่พบใบ PR", 404);
  const receipts = await env.DB.prepare("SELECT 1 AS found FROM stock_operations o JOIN purchase_requisition_items l ON l.line_id=o.pr_line_id WHERE l.pr_id=? LIMIT 1").bind(prId).first();
  if (receipts) throw httpError("ใบ PR นี้มีประวัติรับของแล้ว ต้องเก็บเอกสารเดิมไว้ตรวจสอบ",409);
  if (pr.status !== "PENDING") throw httpError("แก้ไขได้เฉพาะใบ PR ที่ยังไม่ได้รับอนุมัติเท่านั้น", 409);
  if (user.role !== "admin" && pr.requested_by !== user.username) throw httpError("แก้ไขได้เฉพาะใบ PR ที่ตัวเอง submit เท่านั้น", 403);
  const body = await readBody(request);
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw httpError("กรุณาเพิ่มรายการในใบ PR ก่อนบันทึกแก้ไข");
  const prNo = String(body.pr_no || pr.pr_no || "").trim();
  const duplicate = await env.DB.prepare("SELECT pr_id FROM purchase_requisitions WHERE pr_no = ? AND pr_id <> ?").bind(prNo, prId).first();
  if (duplicate) throw httpError("เลขที่ PR นี้มีอยู่แล้ว");
  const requestDate = validDate(body.request_date) || pr.request_date || dateOnly(new Date());
  const requester = String(body.requester || pr.requester || user.username).trim() || user.username;
  const department = String(body.department || pr.department || "").trim();
  const previousLines = canViewPrices(user) ? [] : (await env.DB.prepare(
    'SELECT line_id,item_id,unit,unit_price,reason FROM purchase_requisition_items WHERE pr_id=?'
  ).bind(prId).all()).results;
  const guardId=nextId('PRGUARD');
  const batch = [env.DB.prepare("INSERT INTO workflow_guards(operation_id,ok) VALUES (?,CASE WHEN EXISTS(SELECT 1 FROM purchase_requisitions WHERE pr_id=? AND status='PENDING') THEN 1 ELSE 0 END)").bind(guardId,prId),
    env.DB.prepare(
      `UPDATE purchase_requisitions
       SET pr_no = ?, request_date = ?, requester = ?, department = ?, updated_at = ?
       WHERE pr_id = ?`
    ).bind(prNo, requestDate, requester, department, now(), prId),
    env.DB.prepare("DELETE FROM purchase_requisition_items WHERE pr_id = ?").bind(prId),
  ];
  items.forEach((item) => {
    const itemName = String(item.name || item.item_name || "").trim();
    if (!itemName) return;
    const previous = previousLines.find(line=>
      line.line_id===item.line_id && line.item_id===item.item_id && line.unit===item.unit
    );
    batch.push(env.DB.prepare(
      `INSERT INTO purchase_requisition_items
       (line_id, pr_id, item_id, item_name, supplier, current_stock, lot, expiry, order_qty, unit, unit_price, reason, source, supplier_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT supplier_id FROM suppliers WHERE name=? COLLATE NOCASE),(SELECT supplier_id FROM items WHERE item_id=? AND ?='')))`
    ).bind(
      nextId("PRI"), prId, String(item.item_id || ""), itemName, String(item.supplier || ""),
      String(item.current_stock || ""), String(item.lot || ""), String(item.expiry || ""),
      Math.max(0, Number(item.order_qty || 0)), String(item.unit || ""),
      canViewPrices(user) ? Number(item.unit_price || 0) : (previous?.unit_price || 0),
      String(item.reason || previous?.reason || ""), String(item.source || ""), String(item.supplier||'').trim(), String(item.item_id||''), String(item.supplier||'').trim()
    ));
  });
  const lineCount=batch.length-3;
  if (lineCount < 1) throw httpError("กรุณาเพิ่มรายการในใบ PR ก่อนบันทึกแก้ไข");
  batch.push(env.DB.prepare("DELETE FROM workflow_guards WHERE operation_id=?").bind(guardId));
  try { await env.DB.batch(batch); } catch(error) { if(/CHECK|FOREIGN KEY/.test(error.message)) throw httpError('ใบ PR เปลี่ยนระหว่างทำงาน กรุณารีเฟรช',409); throw error; }
  await logAudit(env, user.username, "UPDATE_PR", "purchase_requisition", prNo, "SUCCESS", { pr_id: prId, lines: lineCount });
  return json({ ok: true, pr_id: prId, pr_no: prNo });
}

async function deletePurchaseRequisition(env, user, prId) {
  const pr = await env.DB.prepare("SELECT * FROM purchase_requisitions WHERE pr_id = ?").bind(prId).first();
  if (!pr) throw httpError("ไม่พบใบ PR", 404);
  const receipts = await env.DB.prepare("SELECT 1 AS found FROM stock_operations o JOIN purchase_requisition_items l ON l.line_id=o.pr_line_id WHERE l.pr_id=? LIMIT 1").bind(prId).first();
  if (receipts) throw httpError("ใบ PR นี้มีประวัติรับของแล้ว ต้องเก็บเอกสารเดิมไว้ตรวจสอบ",409);
  if (pr.status !== "PENDING") throw httpError("ลบได้เฉพาะใบ PR ที่ยังไม่ได้รับอนุมัติเท่านั้น", 409);
  if (pr.requested_by !== user.username && user.role !== "admin") throw httpError("ลบได้เฉพาะใบ PR ที่ตัวเอง submit เท่านั้น", 403);
  const guardId=nextId('PRGUARD');
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workflow_guards(operation_id,ok) VALUES (?,CASE WHEN EXISTS(SELECT 1 FROM purchase_requisitions WHERE pr_id=? AND status='PENDING') THEN 1 ELSE 0 END)").bind(guardId,prId),
    env.DB.prepare("DELETE FROM purchase_requisition_items WHERE pr_id = ?").bind(prId),
    env.DB.prepare("DELETE FROM purchase_requisitions WHERE pr_id = ?").bind(prId),
    env.DB.prepare("DELETE FROM workflow_guards WHERE operation_id=?").bind(guardId),
  ]);
  await logAudit(env, user.username, "DELETE_PR", "purchase_requisition", pr.pr_no, "SUCCESS", { pr_id: prId, requested_by: pr.requested_by });
  return json({ ok: true });
}

async function findStockTarget(env, barcode) {
  const unit = await env.DB.prepare("SELECT *, 0 AS is_package, 1 AS quantity_sub FROM stock_units WHERE lower(barcode) = lower(?) AND status = 'IN_STOCK'").bind(barcode).first();
  if (unit) return unit;
  const pack = await env.DB.prepare(
    `SELECT p.*, p.package_barcode AS barcode, 1 AS is_package, COUNT(s.barcode) AS quantity_sub
     FROM package_barcodes p
     LEFT JOIN stock_units s ON s.parent_barcode = p.package_barcode AND s.status = 'IN_STOCK'
     WHERE lower(p.package_barcode) = lower(?) AND p.status = 'IN_STOCK'
     GROUP BY p.package_barcode`
  ).bind(barcode).first();
  if (pack && Number(pack.quantity_sub || 0) > 0) return pack;
  throw httpError("ไม่พบ QR code ที่ยังอยู่ใน stock", 404);
}

async function fefoWarnings(env, target, qty) {
  const older = await env.DB.prepare(
    `SELECT barcode, lot, expiry_date FROM stock_units
     WHERE item_id = ? AND status = 'IN_STOCK' AND expiry_date < ? ${qualityEnforced(env)?'AND '+usableUnitSql('stock_units'):''}
     ORDER BY expiry_date, received_at LIMIT 10`
  ).bind(target.item_id, target.expiry_date).all();
  return (older.results || []).map((row) => `มี Lot ${row.lot} Exp ${row.expiry_date} ควรถูกใช้ก่อน QR นี้`);
}

async function labelPdf(request, env) {
  const body = await readBody(request);
  const labels = Array.isArray(body.labels) ? body.labels : [];
  if (!labels.length) throw httpError("ไม่มีรายการ QR สำหรับพิมพ์");
  if (body.size && !["50x20", "50x25", "50x30"].includes(body.size)) throw httpError("ขนาดสติกเกอร์ไม่ถูกต้อง");
  const html = await makeLabelHtml(labels, { size: body.size });
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

async function getSettings(env,user) {
  const expiringDays = await expiringDaysSetting(env);
  const labName = await settingValue(env, "lab_name", env.TENANT_ID ? env.APP_NAME : "Medical Trend");
  const logoDataUrl = await settingValue(env, "logo_data_url", "");
  const info = await Promise.all([
    count(env, "items", "is_deleted = 0 AND is_active = 1"),
    count(env, "stock_units", "status = 'IN_STOCK'"),
    count(env, "package_barcodes", "status = 'IN_STOCK'"),
    ...(canViewPrices(user) ? [count(env, "users", "is_active = 1"), count(env, "audit_logs", "1 = 1")] : []),
  ]);
  return json({
    ok: true,
    expiring_days: expiringDays,
    branding: { lab_name: labName, logo_data_url: logoDataUrl },
    subscription: canViewPrices(user) ? env.SUBSCRIPTION_INFO || null : null,
    info: { items: info[0], stock_units: info[1], packages: info[2], ...(canViewPrices(user) ? {active_users:info[3],audit_logs:info[4]} : {}) },
  });
}

async function setExpiringDays(request, env, user) {
  const body = await readBody(request);
  const value = String(int(body.value, 90));
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('expiring_days', ?, ?)").bind(value, now()).run();
  await logAudit(env, user.username, "UPDATE_SETTING", "setting", "expiring_days", "SUCCESS", { value });
  return json({ ok: true });
}

async function setBranding(request, env, user) {
  const body = await readBody(request);
  const labName = String(body.lab_name || "").trim();
  const logoDataUrl = String(body.logo_data_url || "").trim();
  if (!labName) throw httpError("กรุณาระบุชื่อแล็บ");
  if (labName.length > 120) throw httpError("ชื่อแล็บยาวเกินไป");
  if (logoDataUrl && !/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(logoDataUrl)) throw httpError("ไฟล์โลโก้ต้องเป็นรูปภาพ PNG/JPG/WebP");
  if (logoDataUrl.length > 700000) throw httpError("ไฟล์โลโก้ใหญ่เกินไป กรุณาใช้ไฟล์ไม่เกินประมาณ 500 KB");
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('lab_name', ?, ?)").bind(labName, now()),
    env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('logo_data_url', ?, ?)").bind(logoDataUrl, now()),
  ]);
  await logAudit(env, user.username, "UPDATE_BRANDING", "setting", "branding", "SUCCESS", { lab_name: labName, has_logo: Boolean(logoDataUrl) });
  return json({ ok: true, branding: { lab_name: labName, logo_data_url: logoDataUrl } });
}

async function changeOwnPassword(request, env, user) {
  const body = await readBody(request);
  const currentPassword = String(body.current_password || "");
  const newPassword = String(body.new_password || "");
  const confirmPassword = String(body.confirm_password || "");
  if (!currentPassword || !newPassword || !confirmPassword) throw httpError("กรุณากรอกรหัสผ่านให้ครบ");
  if (newPassword !== confirmPassword) throw httpError("รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน");
  if (newPassword.length < 4) throw httpError("รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร");
  if (!(await verifyPassword(currentPassword, user.salt, user.password_hash))) {
    await logAudit(env, user.username, "CHANGE_OWN_PASSWORD_FAILED", "user", user.username, "FAIL");
    throw httpError("รหัสผ่านเดิมไม่ถูกต้อง", 403);
  }
  const hp = await hashPassword(newPassword);
  await env.DB.prepare("UPDATE users SET password_hash = ?, salt = ?, updated_at = ? WHERE user_id = ?")
    .bind(hp.hash, hp.salt, now(), user.user_id).run();
  await logAudit(env, user.username, "CHANGE_OWN_PASSWORD", "user", user.username);
  return json({ ok: true });
}

async function listUsers(env) {
  const rows = await env.DB.prepare("SELECT user_id, username, email, role, is_active, created_at, updated_at FROM users WHERE is_active = 1 ORDER BY lower(username)").all();
  return json({ ok: true, rows: rows.results || [] });
}

async function addUser(request, env, admin) {
  const body = await readBody(request);
  const username = String(body.username || "").trim();
  const password = String(body.password || "").trim();
  const email = cleanEmail(body.email, Boolean(env.ACCESS_EMAIL));
  const role = body.role === "admin" ? "admin" : "staff";
  if (!username || (!password && !env.ACCESS_EMAIL)) throw httpError("กรุณากรอก username และ password");
  const existing = await env.DB.prepare("SELECT * FROM users WHERE lower(username) = lower(?)").bind(username).first();
  if (existing?.is_active) throw httpError("username นี้มีอยู่แล้ว");
  await assertEmailFree(env, email, existing?.user_id || "");
  // Access users never sign in with a password; store a value no password hash can match.
  const hp = env.ACCESS_EMAIL ? { hash: "ACCESS_ONLY", salt: "" } : await hashPassword(password);
  if (existing) {
    await env.DB.prepare(
      `UPDATE users
       SET username = ?, email = ?, password_hash = ?, salt = ?, role = ?, is_active = 1, updated_at = ?
       WHERE user_id = ?`
    ).bind(username, email, hp.hash, hp.salt, role, now(), existing.user_id).run();
  } else {
    await env.DB.prepare(
      `INSERT INTO users (user_id, username, email, password_hash, salt, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).bind(nextId("USR"), username, email, hp.hash, hp.salt, role, now(), now()).run();
  }
  await logAudit(env, admin.username, "ADD_USER", "user", username, "SUCCESS", { role, email });
  return json({ ok: true });
}

async function updateUser(request, env, admin, userId) {
  const body = await readBody(request);
  const target = await env.DB.prepare("SELECT * FROM users WHERE user_id = ? AND is_active = 1").bind(userId).first();
  if (!target) throw httpError("ไม่พบผู้ใช้งาน", 404);
  const username = String(body.username || "").trim();
  const email = cleanEmail(body.email, Boolean(env.ACCESS_EMAIL));
  const role = body.role === "admin" ? "admin" : "staff";
  if (!username) throw httpError("กรุณากรอก username");
  await assertEmailFree(env, email, userId);
  const duplicate = await env.DB.prepare("SELECT user_id FROM users WHERE lower(username) = lower(?) AND user_id <> ? AND is_active = 1").bind(username, userId).first();
  if (duplicate) throw httpError("username นี้มีอยู่แล้ว");
  if (target.role === "admin" && role !== "admin") {
    const admins = await count(env, "users", "role = 'admin' AND is_active = 1");
    if (admins <= 1) throw httpError("ไม่สามารถเปลี่ยน admin คนสุดท้ายเป็น staff");
  }
  const password = env.ACCESS_EMAIL ? "" : String(body.password || "").trim();
  if (password) {
    const hp = await hashPassword(password);
    await env.DB.prepare("UPDATE users SET username = ?, email = ?, role = ?, password_hash = ?, salt = ?, updated_at = ? WHERE user_id = ?")
      .bind(username, email, role, hp.hash, hp.salt, now(), userId).run();
  } else {
    await env.DB.prepare("UPDATE users SET username = ?, email = ?, role = ?, updated_at = ? WHERE user_id = ?").bind(username, email, role, now(), userId).run();
  }
  await logAudit(env, admin.username, "UPDATE_USER", "user", username, "SUCCESS", { role, email, before_email: target.email || null, password_changed: Boolean(password) });
  return json({ ok: true });
}

function cleanEmail(value, required) {
  const email = String(value || "").trim().toLowerCase();
  if (!email) {
    if (required) throw httpError("กรุณากรอกอีเมลที่ใช้รับรหัส One-time PIN");
    return null;
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw httpError("อีเมลไม่ถูกต้อง");
  return email;
}

async function assertEmailFree(env, email, userId) {
  if (!email) return;
  const duplicate = await env.DB.prepare("SELECT user_id FROM users WHERE lower(email) = ? AND user_id <> ? AND is_active = 1").bind(email, userId).first();
  if (duplicate) throw httpError("อีเมลนี้ถูกใช้กับผู้ใช้งานอื่นแล้ว");
}

async function deleteUser(env, admin, userId) {
  const target = await env.DB.prepare("SELECT * FROM users WHERE user_id = ? AND is_active = 1").bind(userId).first();
  if (!target) throw httpError("ไม่พบผู้ใช้งาน", 404);
  if (target.username.toLowerCase() === "admin") throw httpError("ไม่สามารถลบผู้ใช้งาน admin ได้");
  await env.DB.prepare("UPDATE users SET is_active = 0, updated_at = ? WHERE user_id = ?").bind(now(), userId).run();
  await logAudit(env, admin.username, "DELETE_USER", "user", target.username);
  return json({ ok: true });
}

async function auditLogs(env) {
  const rows = await env.DB.prepare("SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 500").all();
  return json({ ok: true, rows: rows.results || [] });
}

async function exportExcel(env, user, auditOnly) {
  const sheets = auditOnly
    ? { AuditTrail: await tableRows(env, "audit_logs", "ORDER BY timestamp DESC") }
    : {
        Suppliers: await tableRows(env, "suppliers", "ORDER BY name"),
        Items: await tableRows(env, "items", "ORDER BY reagent_name"),
        StockUnits: await tableRows(env, "stock_units", "ORDER BY received_at DESC"),
        PackageBarcodes: await tableRows(env, "package_barcodes", "ORDER BY received_at DESC"),
        Movements: await tableRows(env, "movements", "ORDER BY timestamp DESC"),
        PurchaseRequisitions: await tableRows(env, "purchase_requisitions", "ORDER BY created_at DESC"),
        PurchaseRequisitionItems: await tableRows(env, "purchase_requisition_items"),
        AuditTrail: await tableRows(env, "audit_logs", "ORDER BY timestamp DESC"),
      };
  await logAudit(env, user.username, auditOnly ? "EXPORT_AUDIT_EXCEL" : "EXPORT_EXCEL", "file", auditOnly ? "audit.xlsx" : "lab_stock.xlsx");
  const workbook = exportWorkbook(sheets);
  return new Response(workbook, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="${auditOnly ? "audit_trail_export" : "lab_stock_export"}.xlsx"`,
    },
  });
}

async function backup(env, user) {
  const data=await snapshot(env);
  await logAudit(env,user.username,'BACKUP_DATABASE','database','json','SUCCESS',{counts:data.counts});
  return new Response(JSON.stringify(data),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','content-disposition':`attachment; filename="lab_stock_backup_${compactDate()}.json"`}});
}

async function restore(request, env, admin) {
  const body = await readBody(request);
  validateBackup(body);
  if(Number(body.version||0)<7&&await env.DB.prepare('SELECT 1 present FROM lot_verification_files LIMIT 1').first())throw httpError('มีหลักฐานใบทวนสอบแล้ว ต้องใช้ Backup รุ่น 7 ขึ้นไปเพื่อรักษาไฟล์หลักฐาน',400);
  if(qualityEnabled(env)&&Number(body.version||0)<6)throw httpError("ระบบคุณภาพต้อง Restore Backup รุ่น 6 ขึ้นไป เพื่อป้องกันหลักฐานการปล่อยใช้สูญหาย",400);
  // Restore replaces the users table; refuse a backup that would lock the restoring admin out of Access.
  if (env.ACCESS_EMAIL && !(body.tables.users || []).some((u) => Number(u.is_active) === 1 && u.role === "admin" && String(u.email || "").trim().toLowerCase() === env.ACCESS_EMAIL)) {
    throw httpError(`ไฟล์ backup ไม่มี admin ที่ใช้อีเมล ${env.ACCESS_EMAIL} การ restore จะทำให้เข้าระบบไม่ได้`, 400);
  }
  if(qualityEnabled(env)){body.tables.settings=(body.tables.settings||[]).filter(row=>row.key!=='iso_quality_enforced');body.tables.settings.push({key:'iso_quality_enforced',value:qualityEnforced(env)?'1':'0',updated_at:now()});}
  const safety = body.return_safety_backup===false ? null : await snapshot(env);
  await replaceTables(env, body.tables);
  await logAudit(env, admin.username, "RESTORE_DATABASE", "database", "json", "SUCCESS", { safety_backup_created_in_browser: true });
  return json({ ok: true, safety_backup: safety });
}

async function clearDatabase(request, env, admin) {
  const body = await readBody(request);
  if (String(body.password || "") !== CLEAR_PASSWORD) throw httpError("password สำหรับลบข้อมูลไม่ถูกต้อง", 403);
  await env.DB.batch([
    ...["lot_verification_files","lot_verifications","quality_units","quality_shipments","quality_criteria","quality_permissions"].map(table=>env.DB.prepare(`DELETE FROM ${table}`)),
    env.DB.prepare("DELETE FROM pr_purchase_orders"),
    env.DB.prepare("DELETE FROM analytics_purchase_totals"),
    env.DB.prepare("DELETE FROM pr_delivery_terms"),
    env.DB.prepare("DELETE FROM stock_operation_units"),
    env.DB.prepare("DELETE FROM stock_counts"),
    env.DB.prepare("DELETE FROM stock_operations"),
    env.DB.prepare("DELETE FROM workflow_guards"),
    env.DB.prepare("DELETE FROM stock_units"),
    env.DB.prepare("DELETE FROM package_barcodes"),
    env.DB.prepare("DELETE FROM movements"),
    env.DB.prepare("DELETE FROM purchase_requisition_items"),
    env.DB.prepare("DELETE FROM purchase_requisitions"),
    env.DB.prepare("UPDATE items SET is_deleted = 1, updated_at = ?").bind(now()),
  ]);
  await logAudit(env, admin.username, "CLEAR_DATABASE", "database", "d1");
  return json({ ok: true });
}

async function optimize(env, user) {
  const integrity = await env.DB.prepare("PRAGMA quick_check").first();
  await env.DB.prepare("PRAGMA optimize").run();
  await logAudit(env, user.username, "OPTIMIZE_DATABASE", "database", "d1", "SUCCESS", integrity);
  return json({ ok: true, integrity });
}

async function replaceTables(env, tables) {
  if(!tables.suppliers){
    const stamp=now(),registry=new Map();
    const add=name=>{const cleaned=String(name||'').trim()==='ยังไม่ระบุ Supplier (ข้อมูลเดิม)'?'':String(name||'').trim(),key=cleaned.toLowerCase();if(!registry.has(key))registry.set(key,{supplier_id:cleaned?crypto.randomUUID():'SUP-UNASSIGNED',name:cleaned||'ยังไม่ระบุ Supplier (ข้อมูลเดิม)',is_placeholder:cleaned?0:1,created_at:stamp,updated_at:stamp});return registry.get(key);};
    add('');for(const item of tables.items||[]){const vendor=add(item.supplier);item.supplier_id=vendor.supplier_id;item.supplier=vendor.name;}
    const itemMap=new Map((tables.items||[]).map(i=>[i.item_id,i]));
    for(const unit of tables.stock_units||[]){unit.supplier_id=itemMap.get(unit.item_id)?.supplier_id||'SUP-UNASSIGNED';unit.supplier_verified=0;}
    for(const line of tables.purchase_requisition_items||[])line.supplier_id=String(line.supplier||'').trim()?add(line.supplier).supplier_id:itemMap.get(line.item_id)?.supplier_id||null;
    tables={...tables,suppliers:[...registry.values()]};
  }

  if(!tables.machines){
    const names=new Map([['manual','Manual']]);for(const item of tables.items||[]){const name=String(item.machine||'Manual').trim()||'Manual';names.set(name.toLowerCase(),name);}
    tables.machines=[...names.values()].map(name=>({machine_id:crypto.randomUUID(),name,is_active:1,created_at:now(),updated_at:now()}));
  }
  const inserts=await restoreInserts(env,tables);
  const stmts = ["lot_verification_files","lot_verifications","quality_units","quality_shipments","quality_criteria","quality_permissions","supplier_review_files","supplier_reviews","pr_purchase_orders","item_imports","pr_split_requests","analytics_purchase_totals","pr_delivery_terms","stock_operation_units","stock_counts","stock_operations","workflow_guards","audit_logs","purchase_requisition_items","purchase_requisitions","movements","stock_units","package_barcodes","items","suppliers","machines","settings","users"].map(table=>env.DB.prepare(`DELETE FROM ${table}`));
  stmts.push(...inserts);
  await env.DB.batch(stmts);
}

async function requireUser(request, env) {
  if (env.ACCESS_EMAIL) {
    const user = await env.DB.prepare("SELECT * FROM users WHERE lower(email) = ? AND is_active = 1").bind(env.ACCESS_EMAIL).first();
    if (!user) throw httpError(`อีเมล ${env.ACCESS_EMAIL} ยังไม่ได้ลงทะเบียนเป็นผู้ใช้งาน กรุณาติดต่อผู้ดูแล`, 403);
    return user;
  }
  const token = readCookie(request, env.SESSION_COOKIE || "mt_stock_session");
  const session = token ? await verifySession(env, token) : null;
  if (!session?.user_id || session.exp < unixNow()) throw httpError("กรุณา login ก่อน", 401);
  if (env.TENANT_ID && session.tenant_id !== env.TENANT_ID) throw httpError('Session ไม่ตรงกับองค์กร กรุณา login ใหม่', 401);
  const user = await env.DB.prepare("SELECT * FROM users WHERE user_id = ? AND is_active = 1").bind(session.user_id).first();
  if (!user) throw httpError("กรุณา login ก่อน", 401);
  return user;
}

async function requireAdmin(user) {
  if (user.role !== "admin") throw httpError("ต้องเป็น admin เท่านั้น", 403);
  return user;
}

function canViewPrices(user) {
  return user?.role === "admin";
}

function stripPriceFields(row) {
  const { unit_price, main_unit_price, stock_value, ...rest } = row;
  return rest;
}

async function getActiveItem(env, itemId) {
  const item = await env.DB.prepare("SELECT * FROM items WHERE item_id = ? AND is_deleted = 0 AND is_active = 1").bind(itemId).first();
  if (!item) throw httpError("ไม่พบรายการสินค้าที่ active", 404);
  return item;
}

async function getExistingItem(env, itemId) {
  const item = await env.DB.prepare("SELECT * FROM items WHERE item_id = ? AND is_deleted = 0").bind(itemId).first();
  if (!item) throw httpError("ไม่พบรายการสินค้า", 404);
  return item;
}

function cleanItem(body) {
  const hasSubUnit = body.has_sub_unit === undefined ? 1 : Number(body.has_sub_unit);
  if (![0, 1].includes(hasSubUnit)) throw httpError("สถานะหน่วยย่อยไม่ถูกต้อง");
  const subPerMain = hasSubUnit ? Number(body.sub_per_main ?? 1) : 1;
  if (!Number.isSafeInteger(subPerMain) || subPerMain < 1) throw httpError("อัตราแปลงต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป");
  const mainUnit = String(body.main_unit || "").trim();
  const subUnit = hasSubUnit ? String(body.sub_unit || "").trim() : mainUnit;
  if (!mainUnit || !subUnit) throw httpError("กรุณาระบุหน่วยนับให้ครบ");
  let unitPrice = money(body.unit_price);
  let mainUnitPrice = money(body.main_unit_price);
  if (!hasSubUnit) unitPrice = mainUnitPrice;
  if (unitPrice && !mainUnitPrice) mainUnitPrice = round(unitPrice * subPerMain);
  if (mainUnitPrice && !unitPrice) unitPrice = round(mainUnitPrice / subPerMain);
  return {
    reagent_name: String(body.reagent_name || "").trim(),
    machine: String(body.machine || "").trim() || "Manual",
    has_sub_unit: hasSubUnit,
    main_unit: mainUnit,
    sub_unit: subUnit,
    sub_per_main: subPerMain,
    supplier: String(body.supplier || "").trim(),
    unit_price: unitPrice,
    main_unit_price: mainUnitPrice,
    lead_time_days: int(body.lead_time_days, 0),
    reorder_point_sub: int(body.reorder_point_sub, 0),
  };
}

async function expiringDaysSetting(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'expiring_days'").first();
  return int(row?.value, 90);
}

async function settingValue(env, key, fallback = "") {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row?.value ?? fallback;
}

async function logAudit(env, username, action, targetType = "", targetId = "", result = "SUCCESS", details = null) {
  await env.DB.prepare(
    `INSERT INTO audit_logs (audit_id, timestamp, username, action, target_type, target_id, result, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(nextId("AUD"), now(), username || "", action, targetType, targetId || "", result, details ? JSON.stringify(details) : "").run();
}

async function tableRows(env, table, suffix = "") {
  const rows = await env.DB.prepare(`SELECT * FROM ${table} ${suffix}`).all();
  return rows.results || [];
}

async function count(env, table, where) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first();
  return Number(row?.n || 0);
}

async function readBody(request) {
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) return request.json();
  if (type.includes("form")) return Object.fromEntries(await request.formData());
  return {};
}

async function hashPassword(password, salt = crypto.randomUUID().replaceAll("-", "")) {
  const key = await crypto.subtle.importKey("raw", enc(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc(salt), iterations: PASSWORD_ITERATIONS, hash: "SHA-256" }, key, 256);
  return { salt, hash: hex(bits) };
}

async function verifyPassword(password, salt, expected) {
  const hp = await hashPassword(password, salt);
  return hp.hash === expected;
}

async function signSession(env, payload) {
  const data = b64url(JSON.stringify(payload));
  const sig = await hmac(env, data);
  return `${data}.${sig}`;
}

async function verifySession(env, token) {
  const [data, sig] = String(token).split(".");
  if (!data || !sig || (await hmac(env, data)) !== sig) return null;
  try {
    return JSON.parse(atob(data.replaceAll("-", "+").replaceAll("_", "/")));
  } catch {
    return null;
  }
}

async function hmac(env, data) {
  const secret = env.SESSION_SECRET || "change-this-session-secret";
  const key = await crypto.subtle.importKey("raw", enc(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc(data)));
}

function cookie(env, token, request) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${env.SESSION_COOKIE || "mt_stock_session"}=${token}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`;
}

function readCookie(request, name) {
  const cookieHeader = request.headers.get("cookie") || "";
  return cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) || "";
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function enc(text) { return new TextEncoder().encode(String(text)); }
function hex(buffer) { return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
function b64url(value) {
  const bytes = typeof value === "string" ? enc(value) : new Uint8Array(value);
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function now() { return new Date().toISOString(); }
function unixNow() { return Math.floor(Date.now() / 1000); }
function compactDate() { return new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14); }
function validDate(value) {
  const text = String(value || "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}
function nextId(prefix) { return `${prefix}-${crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`; }
function nextQr() { return `MT${compactDate().slice(2)}${crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`; }
function int(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
function money(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? round(n) : 0;
}
function round(value) { return Math.round(Number(value || 0) * 100) / 100; }
function dateOnly(d) { return d.toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.floor((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000); }
function publicUser(user) { return { user_id: user.user_id, username: user.username, email: user.email || null, role: user.role }; }
function xml(text) { return String(text).replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c])); }
function escapeHtml(text) { return xml(text); }

function workflows(env,user) { return stockWorkflow(env,user,{getActiveItem,findStockTarget,fefoWarnings}); }
