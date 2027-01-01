import {test,after,before} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest} from '../src/security.js';
const require=createRequire(import.meta.resolve('wrangler'));
const {Miniflare,convertV4MiniflareOptions}=require('miniflare'),esbuild=require('esbuild');
let mf,db,aDb,bDb;
// The real control plane lives in the medical-trend-subscriptions repository (its tests cover
// POST /internal/subscription). Here a stub with the same contract backs the SUBSCRIPTIONS binding
// so tenant isolation, expiry and suspension can be tested against the stock Worker alone.
const CONTROL_STUB=`const enc=new TextEncoder();
const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(v))),n=>n.toString(16).padStart(2,'0')).join('');
export default {async fetch(request,env){
 if(new URL(request.url).pathname!=='/internal/subscription'||request.method!=='POST')return Response.json({ok:false},{status:404});
 const b=await request.json(),t=await env.CONTROL_DB.prepare('SELECT * FROM tenants WHERE id=?').bind(String(b.tenant_id||'')).first();
 if(!t)return Response.json({ok:false},{status:404});
 const token=(request.headers.get('authorization')||'').replace(/^Bearer /,'');
 if(!t.service_token_hash||await sha(token)!==t.service_token_hash)return Response.json({ok:false},{status:401});
 const status=t.status==='suspended'?'suspended':new Date(t.expires_at)<=new Date()?'expired':t.status;
 return Response.json({ok:true,tenant_id:t.id,name:t.name,status,expires_at:t.expires_at,ready:t.provision_status==='ready'});
}};`;const password='a-secure-test-password-2026';
async function tenantRequest(name,path,{method='GET',body,cookie,from}={}){
 const url='https://'+name+'.example';
 const response=await mf.dispatchFetch(url+path,{method,headers:{...(cookie?{cookie}:{}),origin:from||url,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function sql(db,source){for(const statement of source.split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(statement).run();}
before(async()=>{
 await mkdir(resolve('work'),{recursive:true});
 const bundle=async file=>(await esbuild.build({entryPoints:[file],bundle:true,write:false,format:'esm',platform:'browser',mainFields:['browser','module','main'],conditions:['workerd','browser'],logLevel:'silent'})).outputFiles[0].text;
 const stock=await bundle('src/index.js');
 const tenant=(name,tid,serviceToken)=>({name,routes:[name+'.example/*'],modules:[{type:'ESModule',path:'worker.js',contents:stock}],compatibilityDate:'2026-08-31',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:name+'-db'},serviceBindings:{SUBSCRIPTIONS:'control'},bindings:{ISO_RECEIPT_CAPTURE:name==='tenant-a'?'1':'0',TENANT_ID:tid,SESSION_SECRET:'same-secret-for-explicit-tenant-boundary-test',SUBSCRIPTION_TOKEN:serviceToken,TENANT_SETUP_TOKEN:'setup-'+name,SESSION_COOKIE:'stock_session'}});
 mf=new Miniflare(convertV4MiniflareOptions({defaultPersistRoot:resolve('work/test-runtime-'+randomUUID()),workers:[{name:'control',routes:['control.example/*'],modules:[{type:'ESModule',path:'worker.js',contents:CONTROL_STUB}],compatibilityDate:'2026-08-31',d1Databases:{CONTROL_DB:'control-db'}},tenant('tenant-a','tenant-a','service-a'),tenant('tenant-b','tenant-b','service-b')]}));
 db=await mf.getD1Database('CONTROL_DB','control');aDb=await mf.getD1Database('DB','tenant-a');bDb=await mf.getD1Database('DB','tenant-b');
 await sql(db,'CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, expires_at TEXT NOT NULL, provision_status TEXT NOT NULL, service_token_hash TEXT)');
 for(const [tid,name,secret]of [['tenant-a','A','service-a'],['tenant-b','B','service-b']])
  await db.prepare("INSERT INTO tenants(id,name,status,expires_at,provision_status,service_token_hash) VALUES (?,?,'active','2099-12-31T00:00:00.000Z','ready',?)").bind(tid,name,await digest(secret)).run();
 for(const file of (await readdir('migrations')).sort()){const content=await readFile('migrations/'+file,'utf8');await sql(aDb,content);await sql(bDb,content);}
 for(const database of [aDb,bDb])await database.prepare("INSERT INTO suppliers(supplier_id,name,created_at,updated_at) VALUES('test-supplier','Test Supplier',datetime('now'),datetime('now'))").run();
});
after(async()=>{await mf?.dispose();});
test('customer passwords have no defaults and sessions are bound to their tenant',async()=>{
 assert.equal((await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'admin',password:'1111'}})).status,401);
 assert.equal((await aDb.prepare('SELECT COUNT(*) AS n FROM users').first()).n,0);
 for(const name of ['tenant-a','tenant-b'])assert.equal((await tenantRequest(name,'/api/tenant/setup',{method:'POST',body:{token:'setup-'+name,password}})).status,200);
 assert.equal((await tenantRequest('tenant-a','/api/tenant/setup',{method:'POST',body:{token:'setup-tenant-a',password}})).status,409);
 const login=await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'admin',password}});assert.equal(login.status,200);
 assert.equal((await tenantRequest('tenant-a','/api/me',{cookie:login.cookie})).status,200);
 assert.equal((await tenantRequest('tenant-b','/api/me',{cookie:login.cookie})).status,401);
});
test('items, prices, units and backups stay in the selected customer database',async()=>{
 const insert=async(db,name,price,main,sub)=>db.prepare(`INSERT INTO items(item_id,reagent_name,unit_price,main_unit,sub_unit,created_at,updated_at) VALUES ('shared-id',?,?,?,?,?,?)`).bind(name,price,main,sub,new Date().toISOString(),new Date().toISOString()).run();
 await insert(aDb,'A reagent',3000,'กล่อง','ขวด');await insert(bDb,'B reagent',800,'ชุด','แผ่น');
 for(const [name,expected,price,main]of [['tenant-a','A reagent',3000,'กล่อง'],['tenant-b','B reagent',800,'ชุด']]){
  const login=await tenantRequest(name,'/api/login',{method:'POST',body:{username:'admin',password}});
  const items=await tenantRequest(name,'/api/items',{cookie:login.cookie});assert.equal(items.status,200);assert.equal(items.data.rows[0].reagent_name,expected);assert.equal(items.data.rows[0].unit_price,price);assert.equal(items.data.rows[0].main_unit,main);
  const backup=await tenantRequest(name,'/api/backup',{cookie:login.cookie});assert.equal(backup.status,200);const serialized=JSON.stringify(backup.data);assert.ok(serialized.includes(expected));assert.ok(!serialized.includes(name==='tenant-a'?'B reagent':'A reagent'));
 }
});
test('expiry permits reading/export and blocks writes; suspension blocks access; control faults fail closed',async()=>{
 const login=await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'admin',password}});
 await db.prepare("UPDATE tenants SET expires_at='2020-01-01T00:00:00.000Z' WHERE id='tenant-a'").run();
 assert.equal((await tenantRequest('tenant-a','/api/items',{cookie:login.cookie})).status,200);
 assert.equal((await tenantRequest('tenant-a','/api/backup',{cookie:login.cookie})).status,200);
 assert.equal((await tenantRequest('tenant-a','/api/items',{method:'POST',cookie:login.cookie,body:{}})).status,402);
 assert.equal((await tenantRequest('tenant-a','/api/restore',{method:'POST',cookie:login.cookie,body:{}})).status,402);
 await db.prepare("UPDATE tenants SET status='suspended' WHERE id='tenant-a'").run();
 assert.equal((await tenantRequest('tenant-a','/api/me',{cookie:login.cookie})).status,403);
 await db.prepare("UPDATE tenants SET status='active',service_token_hash='wrong' WHERE id='tenant-a'").run();
 assert.equal((await tenantRequest('tenant-a','/api/me',{cookie:login.cookie})).status,503);
 await db.prepare("UPDATE tenants SET service_token_hash=? WHERE id='tenant-a'").bind(await digest('service-a')).run();
});

test('indexed QR scans preserve FEFO, mixed-case codes and partial packages', async () => {
 await db.prepare("UPDATE tenants SET expires_at='2099-01-01T00:00:00.000Z' WHERE id='tenant-a'").run();
 const login=await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'admin',password}});
 const cookie=login.cookie;
 const item=(await aDb.prepare('SELECT item_id FROM items LIMIT 1').first()).item_id;
 await aDb.prepare("INSERT INTO package_barcodes(package_barcode,item_id,reagent_name,expiry_date,received_at) VALUES ('SCAN-PACK',?,'Scan test','2028-02-01','2026-01-01')").bind(item).run();
 for(const [code,expiry,parent] of [['SCAN-OLD','2028-01-01',''],['SCAN-ONE','2028-02-01','SCAN-PACK'],['SCAN-TWO','2028-02-01','SCAN-PACK']]) {
  await aDb.prepare('INSERT INTO stock_units(barcode,item_id,reagent_name,expiry_date,received_at,parent_barcode) VALUES (?,?,?,?,?,?)').bind(code,item,'Scan test',expiry,'2026-01-01',parent).run();
 }
 const preview=await tenantRequest('tenant-a','/api/consume/preview',{method:'POST',cookie,body:{barcode:'scan-pack'}});
 assert.equal(preview.status,200);assert.equal(preview.data.target.quantity_sub,2);assert.ok(preview.data.warnings.length);
 assert.equal((await tenantRequest('tenant-a','/api/consume',{method:'POST',cookie,body:{barcode:'scan-pack',package_quantity:1}})).status,409);
 const partial=await tenantRequest('tenant-a','/api/consume',{method:'POST',cookie,body:{barcode:'scan-pack',package_quantity:1,confirm_fefo:true}});
 assert.equal(partial.status,200);assert.equal(partial.data.barcode,'SCAN-PACK');assert.equal(partial.data.remaining_sub,1);
 const child=await aDb.prepare("SELECT barcode FROM stock_units WHERE parent_barcode='SCAN-PACK' AND status='IN_STOCK'").first();
 const last=await tenantRequest('tenant-a','/api/consume',{method:'POST',cookie,body:{barcode:child.barcode.toLowerCase(),confirm_fefo:true}});
 assert.equal(last.status,200);assert.equal(last.data.parent_barcode,'SCAN-PACK');assert.equal(last.data.remaining_sub,0);
 const single=await tenantRequest('tenant-a','/api/consume',{method:'POST',cookie,body:{barcode:'scan-old'}});
 assert.equal(single.status,200);assert.equal(single.data.remaining_sub,0);
 const plan=await aDb.prepare("EXPLAIN QUERY PLAN SELECT * FROM stock_units WHERE lower(barcode)=lower(?) AND status='IN_STOCK'").bind('SCAN-OLD').all();
 assert.ok(plan.results.some(row=>row.detail.includes('idx_su_barcode_lower')));
});

test('QR query plan avoids a table scan with 10,000 historical rows', async () => {
 await aDb.prepare(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<10000)
 INSERT INTO stock_units(barcode,item_id,reagent_name,expiry_date,received_at,status)
 SELECT 'HISTORY-'||n,'history','History','2025-01-01','2024-01-01','USED' FROM seq`).run();
 const query="SELECT * FROM stock_units WHERE lower(barcode)=lower(?) AND status='IN_STOCK'";
 const before=await aDb.prepare('EXPLAIN QUERY PLAN '+query.replace('FROM stock_units','FROM stock_units NOT INDEXED')).bind('missing-code').all();
 const after=await aDb.prepare('EXPLAIN QUERY PLAN '+query).bind('missing-code').all();
 console.log('QR query plan:',JSON.stringify({before:before.results,after:after.results}));
 assert.ok(before.results.some(r=>r.detail.includes('SCAN stock_units')));
 assert.ok(after.results.some(r=>r.detail.includes('idx_su_barcode_lower')));
});

test('optional sub units preserve single-unit stock, conversion, backups and history',async()=>{
 const cookie=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;
 const send=(path,body,method='POST')=>tenantRequest('tenant-a',path,{method,cookie,body});
 const base={supplier_id:'test-supplier',reagent_name:'Single unit',main_unit:'ขวด',has_sub_unit:0,sub_unit:'ignored',sub_per_main:99,main_unit_price:120};
 const added=await send('/api/items',base);assert.equal(added.status,200);
 const id=added.data.item_id;
 let item=await aDb.prepare('SELECT * FROM items WHERE item_id=?').bind(id).first();
 assert.equal(item.has_sub_unit,0);assert.equal(item.sub_unit,'ขวด');assert.equal(item.sub_per_main,1);assert.equal(item.unit_price,120);
 let received=await send('/api/receive',{item_id:id,quantity:3,unit_mode:'main',sticker_mode:'main',lot:'SINGLE',expiry_date:'2028-12-31'});
 assert.equal(received.status,200);assert.equal(received.data.labels.length,3);assert.ok(received.data.labels.every(l=>l.type==='sub'));
 let stock=await aDb.prepare("SELECT COUNT(*) AS qty FROM stock_units WHERE item_id=? AND status='IN_STOCK'").bind(id).first();assert.equal(stock.qty,3);
 const consumed=await send('/api/consume',{barcode:received.data.labels[0].code});assert.equal(consumed.status,200);assert.equal(consumed.data.consumed,1);
 assert.equal((await send('/api/items/'+id,{...base,reagent_name:'Renamed'},'PUT')).status,200);
 assert.equal((await send('/api/items/'+id,{...base,has_sub_unit:1,sub_unit:'Test',sub_per_main:10},'PUT')).status,409);
 const converted=await send('/api/items',{...base,reagent_name:'Converted',has_sub_unit:1,main_unit:'กล่อง',sub_unit:'ขวด',sub_per_main:5,main_unit_price:500});assert.equal(converted.status,200);
 item=await aDb.prepare('SELECT * FROM items WHERE item_id=?').bind(converted.data.item_id).first();assert.equal(item.unit_price,100);
 received=await send('/api/receive',{item_id:item.item_id,quantity:2,unit_mode:'main',sticker_mode:'main',lot:'CONVERT',expiry_date:'2028-12-31'});assert.equal(received.status,200);assert.equal(received.data.labels.length,2);assert.equal(received.data.labels[0].sub_count,5);
 assert.equal((await send('/api/items',{...base,has_sub_unit:1,sub_unit:'ขวด',sub_per_main:1.5})).status,400);
 const backup=await tenantRequest('tenant-a','/api/backup',{cookie});assert.equal(backup.data.tables.items.find(i=>i.item_id===id).has_sub_unit,0);
});

let workflowItem,receiptOperation,receiptBarcode,workflowPrLine,workflowCookie;
async function wfAuth(){if(!workflowCookie)workflowCookie=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;return workflowCookie;}
async function wfPost(path,body={},cookie){
 // Existing receipt fixtures now explicitly acquire PO evidence before receiving.
 if(path==='/api/receive'&&body.pr_line_id){const pr=await aDb.prepare('SELECT p.pr_id,p.status FROM purchase_requisitions p JOIN purchase_requisition_items l ON l.pr_id=p.pr_id WHERE l.line_id=?').bind(body.pr_line_id).first();if(pr?.status==='APPROVED')await tenantRequest('tenant-a',`/api/purchase-requisitions/${pr.pr_id}/po`,{method:'PUT',cookie:await wfAuth(),body:{link:'https://example.com/fixture-po.pdf',issued_date:new Date().toISOString().slice(0,10)}});}
 return tenantRequest('tenant-a',path,{method:'POST',cookie:cookie||await wfAuth(),body:{request_id:randomUUID(),...body}});
}
test('stock operations commit once across parallel retries and reject reused payloads',async()=>{
 const cookie=await wfAuth();
 workflowItem=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{supplier_id:'test-supplier',reagent_name:'Workflow reagent',main_unit:'กล่อง',has_sub_unit:1,sub_unit:'ขวด',sub_per_main:5,main_unit_price:500}})).data.item_id;
 const body={request_id:randomUUID(),item_id:workflowItem,quantity:2,unit_mode:'main',sticker_mode:'main',lot:'WF',expiry_date:'2029-12-31'};
 const [a,b]=await Promise.all([wfPost('/api/receive',body,cookie),wfPost('/api/receive',body,cookie)]);
 assert.equal(a.status,200,JSON.stringify(a.data));assert.equal(b.status,200,JSON.stringify(b.data));assert.equal(a.data.operation_id,b.data.operation_id);
 assert.equal((await aDb.prepare("SELECT COUNT(*) AS n FROM stock_units WHERE item_id=?").bind(workflowItem).first()).n,10);
 const reused=await wfPost('/api/receive',{...body,quantity:3},cookie);assert.equal(reused.status,409);
 const status=await tenantRequest('tenant-a','/api/operations/status?request_id='+body.request_id,{cookie});assert.equal(status.data.result.total_sub,10);
 const old=await wfPost('/api/receive',body,cookie);assert.equal(old.data.labels[0].code,a.data.labels[0].code);
});
test('concurrent stock consumes never create duplicate movements; reversals preserve downstream work',async()=>{
 const pack=(await aDb.prepare('SELECT package_barcode FROM package_barcodes WHERE item_id=? LIMIT 1').bind(workflowItem).first()).package_barcode;
 const cookie=await wfAuth(),body={request_id:randomUUID(),barcode:pack,package_quantity:2};
 const [a,b]=await Promise.all([wfPost('/api/consume',body,cookie),wfPost('/api/consume',body,cookie)]);
 assert.equal(a.status,200,JSON.stringify(a.data));assert.equal(b.status,200);assert.equal(a.data.operation_id,b.data.operation_id);
 assert.equal(a.data.remaining_sub,3);
 assert.equal((await aDb.prepare('SELECT COUNT(*) AS n FROM movements WHERE movement_id=?').bind(a.data.operation_id).first()).n,1);
 const reversal=await wfPost('/api/operations/'+a.data.operation_id+'/reverse',{reason:'ตัดผิดรายการ'});assert.equal(reversal.status,200,JSON.stringify(reversal.data));
 assert.equal((await aDb.prepare("SELECT COUNT(*) AS n FROM stock_units WHERE parent_barcode=? AND status='IN_STOCK'").bind(pack).first()).n,5);
 assert.equal((await wfPost('/api/operations/'+a.data.operation_id+'/reverse',{reason:'ทำซ้ำ'})).status,409);
 const receive=(await aDb.prepare("SELECT operation_id FROM stock_operations WHERE item_id=? AND kind='RECEIVE' LIMIT 1").bind(workflowItem).first()).operation_id;
 assert.equal((await wfPost('/api/operations/'+receive+'/reverse',{reason:'ย้อนเกินรายการถัดไป'})).status,409);
});
test('write-offs require a reason and stay separate from consumption reports',async()=>{
 const code=(await aDb.prepare("SELECT barcode FROM stock_units WHERE item_id=? AND status='IN_STOCK' LIMIT 1").bind(workflowItem).first()).barcode;
 assert.equal((await wfPost('/api/consume',{barcode:code,kind:'DISPOSE'})).status,400);
 const disposed=await wfPost('/api/consume',{barcode:code,kind:'DISPOSE',reason:'ชำรุดจากการขนส่ง'});assert.equal(disposed.status,200);
 assert.equal((await aDb.prepare('SELECT status FROM stock_units WHERE barcode=?').bind(code).first()).status,'DISPOSED');
 const today=new Date().toISOString().slice(0,10),cookie=await wfAuth();
 const report=await tenantRequest('tenant-a',`/api/reports?type=dispose&from=${today}&to=${today}`,{cookie});assert.equal(report.status,200,JSON.stringify(report.data));assert.ok(report.data.rows.some(r=>r.movement_id===disposed.data.operation_id&&r.display_unit==='ขวด'));
 const used=await tenantRequest('tenant-a',`/api/reports?type=consume&from=${today}&to=${today}`,{cookie});assert.ok(!used.data.rows.some(r=>r.movement_id===disposed.data.operation_id));
 assert.equal((await wfPost('/api/operations/'+disposed.data.operation_id+'/reverse',{reason:'พบว่าไม่ชำรุด'})).status,200);
});
test('count approval detects stale snapshots and adds/reduces exact units with printable QR',async()=>{
 const count=await wfPost('/api/stock-counts',{item_id:workflowItem,lot:'COUNT',expiry_date:'2029-12-31',counted_qty:3,reason:'ตรวจนับพบเพิ่มเติม'});assert.equal(count.status,200,JSON.stringify(count.data));
 const approve=await wfPost('/api/stock-counts/'+count.data.count_id+'/approve');assert.equal(approve.status,200,JSON.stringify(approve.data));assert.equal(approve.data.labels.length,3);
 assert.equal((await wfPost('/api/stock-counts/'+count.data.count_id+'/approve')).status,409);
 const second=await wfPost('/api/stock-counts',{item_id:workflowItem,lot:'COUNT',expiry_date:'2029-12-31',counted_qty:1,reason:'ยอดนับจริงลดลง'});
 const reduced=await wfPost('/api/stock-counts/'+second.data.count_id+'/approve');assert.equal(reduced.status,200);assert.equal(reduced.data.difference,-2);
 const stale=await wfPost('/api/stock-counts',{item_id:workflowItem,lot:'COUNT',expiry_date:'2029-12-31',counted_qty:1,reason:'รอตรวจยืนยัน'});
 const code=(await aDb.prepare("SELECT barcode FROM stock_units WHERE item_id=? AND lot='COUNT' AND status='IN_STOCK'").bind(workflowItem).first()).barcode;
 assert.equal((await wfPost('/api/consume',{barcode:code,confirm_fefo:true})).status,200);
 assert.equal((await wfPost('/api/stock-counts/'+stale.data.count_id+'/approve')).status,409);
 assert.equal((await aDb.prepare('SELECT status FROM stock_counts WHERE count_id=?').bind(stale.data.count_id).first()).status,'PENDING');
});
test('PR partial receipts track outstanding quantities, reject overdelivery and reverse receipts',async()=>{
 const cookie=await wfAuth();
 const pr=await tenantRequest('tenant-a','/api/purchase-requisitions',{method:'POST',cookie,body:{requester:'Test',items:[{item_id:workflowItem,item_name:'Workflow reagent',order_qty:2,unit:'กล่อง'}]}});assert.equal(pr.status,200);
 const prId=pr.data.pr_id;
 await tenantRequest('tenant-a',`/api/purchase-requisitions/${prId}/approve`,{method:'PUT',cookie,body:{}});
 workflowPrLine=(await aDb.prepare('SELECT line_id FROM purchase_requisition_items WHERE pr_id=?').bind(prId).first()).line_id;
 const body={item_id:workflowItem,pr_line_id:workflowPrLine,quantity:1,unit_mode:'main',sticker_mode:'sub',lot:'PR',expiry_date:'2030-01-01'};
 const first=await wfPost('/api/receive',body);assert.equal(first.status,200,JSON.stringify(first.data));assert.equal(first.data.total_sub,5);receiptOperation=first.data.operation_id;receiptBarcode=first.data.labels[0].code;
 assert.equal((await aDb.prepare('SELECT received_qty FROM purchase_requisition_items WHERE line_id=?').bind(workflowPrLine).first()).received_qty,1);
 assert.equal((await wfPost('/api/receive',{...body,quantity:2})).status,409);
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${prId}/unapprove`,{method:'PUT',cookie,body:{}})).status,409);
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${prId}`,{method:'PUT',cookie,body:{items:[]}})).status,409);
 assert.equal((await wfPost('/api/operations/'+first.data.operation_id+'/reverse',{reason:'รับผิดเอกสาร'})).status,200);
 assert.equal((await aDb.prepare('SELECT received_qty FROM purchase_requisition_items WHERE line_id=?').bind(workflowPrLine).first()).received_qty,0);
 const all=await wfPost('/api/receive',{...body,quantity:2});assert.equal(all.status,200);
 const outstanding=await tenantRequest('tenant-a','/api/pr-receiving',{cookie});assert.ok(!outstanding.data.rows.some(l=>l.line_id===workflowPrLine));
});
test('staff can submit counts but cannot approve or reverse; full backup restores workflow history',async()=>{
 const time=new Date().toISOString();const staffSalt='workflow-staff-salt';
 const {passwordHash}=await import('../src/security.js');
 await aDb.prepare("INSERT INTO users(user_id,username,password_hash,salt,role,is_active,created_at,updated_at) VALUES ('wf-staff','wf-staff',?,?,'staff',1,?,?)").bind(await passwordHash(password,staffSalt),staffSalt,time,time).run();
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const submitted=await wfPost('/api/stock-counts',{item_id:workflowItem,lot:'STAFF',expiry_date:'2029-01-01',counted_qty:1,reason:'นับโดยเจ้าหน้าที่'},staff);assert.equal(submitted.status,200);
 assert.equal((await wfPost('/api/stock-counts/'+submitted.data.count_id+'/approve',{},staff)).status,403);
 assert.equal((await wfPost('/api/operations/'+receiptOperation+'/reverse',{reason:'เจ้าหน้าที่ลองย้อน'},staff)).status,403);
 const cancel='/api/stock-counts/'+submitted.data.count_id+'/cancel';
 assert.equal((await wfPost(cancel,{reason:'นับผิดหน่วย'},staff)).status,403);
 assert.equal((await wfPost(cancel,{reason:'นับผิดหน่วย'})).status,200);
 const list=await tenantRequest('tenant-a','/api/stock-counts',{cookie:staff});
 const draft=list.data.rows.find(r=>r.count_id===submitted.data.count_id);
 assert.equal(draft.status,'CANCELLED');
 assert.ok(!('reason' in draft || 'undo_reason' in draft || 'snapshot_signature' in draft));
 const cookie=await wfAuth(),backup=await tenantRequest('tenant-a','/api/backup',{cookie});assert.ok(backup.data.tables.stock_operations.length>0);
 const restore=await tenantRequest('tenant-a','/api/restore',{method:'POST',cookie,body:backup.data});assert.equal(restore.status,200,JSON.stringify(restore.data));
 assert.equal((await aDb.prepare('SELECT reversed_by FROM stock_operations WHERE operation_id=?').bind(receiptOperation).first()).reversed_by.length>0,true);
 const otherCookie=(await tenantRequest('tenant-b','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;
 const other=await tenantRequest('tenant-b','/api/operations',{cookie:otherCookie});assert.ok(!other.data.rows.some(o=>o.item_id===workflowItem));
});

test('different request IDs competing for one QR cannot both decrement stock',async()=>{
 const item=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie:await wfAuth(),body:{supplier_id:'test-supplier',reagent_name:'Race item',main_unit:'ขวด',has_sub_unit:0}})).data.item_id;
 const receipt=await wfPost('/api/receive',{item_id:item,quantity:1,lot:'RACE',expiry_date:'2030-01-01'});assert.equal(receipt.status,200);
 const barcode=receipt.data.labels[0].code;
 const results=await Promise.all([wfPost('/api/consume',{barcode}),wfPost('/api/consume',{barcode})]);
 assert.equal(results.filter(r=>r.status===200).length,1,JSON.stringify(results));
 assert.equal((await aDb.prepare("SELECT COUNT(*) AS n FROM movements WHERE item_id=? AND type='CONSUME'").bind(item).first()).n,1);
 assert.equal((await aDb.prepare("SELECT COUNT(*) AS n FROM stock_units WHERE item_id=? AND status='IN_STOCK'").bind(item).first()).n,0);
});
test('concurrent count approval commits once, unchanged counts are reversible and invalid dates fail safely',async()=>{
 const counted=await wfPost('/api/stock-counts',{item_id:workflowItem,lot:'RACE-COUNT',expiry_date:'2030-01-01',counted_qty:2,reason:'ตรวจนับพร้อมกัน'});
 const results=await Promise.all([wfPost('/api/stock-counts/'+counted.data.count_id+'/approve'),wfPost('/api/stock-counts/'+counted.data.count_id+'/approve')]);
 assert.equal(results.filter(r=>r.status===200).length,1,JSON.stringify(results));
 assert.equal((await aDb.prepare("SELECT COUNT(*) AS n FROM stock_units WHERE item_id=? AND lot='RACE-COUNT' AND status='IN_STOCK'").bind(workflowItem).first()).n,2);
 const same=await wfPost('/api/stock-counts',{item_id:workflowItem,lot:'RACE-COUNT',expiry_date:'2030-01-01',counted_qty:2,reason:'นับตรงกับระบบ'});
 const confirmed=await wfPost('/api/stock-counts/'+same.data.count_id+'/approve');assert.equal(confirmed.status,200);assert.equal(confirmed.data.difference,0);
 assert.equal((await wfPost('/api/operations/'+confirmed.data.operation_id+'/reverse',{reason:'ยืนยันผิดใบตรวจนับ'})).status,200);
 assert.equal((await wfPost('/api/receive',{item_id:workflowItem,quantity:1,lot:'INVALID',expiry_date:'2030-13-01'})).status,400);
});

test('admin cancels a pending 30 to 1 count without a movement and can submit a fresh count',async()=>{
 const cookie=await wfAuth(),base={item_id:workflowItem,lot:'COUNT-30',expiry_date:'2030-08-20'};
 const receive=await wfPost('/api/receive',{...base,quantity:6,unit_mode:'main',sticker_mode:'main'});
 assert.equal(receive.data.total_sub,30);
 const units=async()=> (await aDb.prepare('SELECT barcode,parent_barcode,status,last_operation FROM stock_units WHERE item_id=? AND lot=? ORDER BY barcode').bind(workflowItem,base.lot).all()).results;
 const before=await units();
 const draft=await wfPost('/api/stock-counts',{...base,counted_qty:1,reason:'นับประจำปี'});
 assert.equal(draft.data.difference,-29);
 const path='/api/stock-counts/'+draft.data.count_id;
 const body={request_id:randomUUID(),reason:'คีย์จำนวนผิด'};
 assert.equal((await wfPost(path+'/cancel',{reason:'   '})).status,400);
 const cancelled=await wfPost(path+'/cancel',body);
 assert.equal(cancelled.status,200,JSON.stringify(cancelled.data));
 assert.equal((await wfPost(path+'/cancel',body)).data.replayed,true);
 assert.equal((await wfPost(path+'/approve')).status,409);
 assert.equal((await wfPost(path+'/cancel',{reason:'ยกเลิกอีกครั้ง'})).status,409);
 const counts=await tenantRequest('tenant-a','/api/stock-counts',{cookie});
 const row=counts.data.rows.find(c=>c.count_id===draft.data.count_id);
 assert.equal(row.status,'CANCELLED');
 assert.equal(row.undone_by,'admin');
 assert.equal(row.undo_reason,body.reason);
 assert.equal(row.reason,'นับประจำปี');
 assert.equal(row.approved_by,'');
 assert.equal((await aDb.prepare('SELECT COUNT(*) n FROM movements WHERE item_id=? AND lot=?').bind(workflowItem,base.lot).first()).n,1);
 assert.deepEqual(await units(),before);
 const audit=await aDb.prepare("SELECT details FROM audit_logs WHERE target_id=? AND action='COUNT_CANCEL'").bind(cancelled.data.operation_id).first();
 assert.equal(JSON.parse(audit.details).countId,draft.data.count_id);
 const history=await tenantRequest('tenant-a','/api/operations',{cookie});
 assert.equal(history.data.rows.find(o=>o.operation_id===cancelled.data.operation_id).lot,base.lot);
 const corrected=await wfPost('/api/stock-counts',{...base,counted_qty:30,reason:'ตรวจนับซ้ำ'});
 assert.equal(corrected.data.difference,0);
 assert.equal((await wfPost('/api/stock-counts/'+corrected.data.count_id+'/cancel',body)).status,409);
 assert.equal((await wfPost('/api/stock-counts/'+corrected.data.count_id+'/approve')).status,200);
 assert.deepEqual(await units(),before);
});

test('undoing an approved 30 to 1 count restores the exact 29 QR codes only once',async()=>{
 const base={item_id:workflowItem,lot:'COUNT-RESTORE-29',expiry_date:'2030-08-20'};
 const receive=await wfPost('/api/receive',{...base,quantity:6,unit_mode:'main',sticker_mode:'main'});
 assert.equal(receive.data.total_sub,30);
 const units=async()=> (await aDb.prepare("SELECT barcode,parent_barcode FROM stock_units WHERE item_id=? AND lot=? AND status='IN_STOCK' ORDER BY barcode").bind(workflowItem,base.lot).all()).results;
 const before=await units();
 const draft=await wfPost('/api/stock-counts',{...base,counted_qty:1,reason:'ตรวจนับประจำปี'});
 const approved=await wfPost('/api/stock-counts/'+draft.data.count_id+'/approve');
 assert.equal(approved.data.difference,-29);
 assert.equal((await units()).length,1);
 const path='/api/operations/'+approved.data.operation_id+'/reverse';
 const body={reason:'บันทึกผิดหน่วย',request_id:randomUUID()};
 const undo=await wfPost(path,body);
 assert.equal(undo.status,200,JSON.stringify(undo.data));
 assert.equal((await wfPost(path,body)).data.replayed,true);
 assert.equal((await wfPost('/api/operations/'+receive.data.operation_id+'/reverse',body)).status,409);
 const movement=await aDb.prepare('SELECT lot,quantity_sub FROM movements WHERE movement_id=?').bind(undo.data.operation_id).first();
 assert.deepEqual(movement,{lot:base.lot,quantity_sub:29});
 assert.deepEqual(await units(),before);
});

test('stock count cancellation and approval are mutually exclusive even with concurrent requests',async()=>{
 const draft=await wfPost('/api/stock-counts',{item_id:workflowItem,lot:'COUNT-RACE-CANCEL',expiry_date:'2030-01-01',counted_qty:2,reason:'นับทดสอบ'});
 const path='/api/stock-counts/'+draft.data.count_id;
 const [cancel,approve]=await Promise.all([wfPost(path+'/cancel',{reason:'กรอกผิด'}),wfPost(path+'/approve')]);
 assert.deepEqual([cancel.status,approve.status].sort(),[200,409]);
 const row=await aDb.prepare('SELECT status,operation_id FROM stock_counts WHERE count_id=?').bind(draft.data.count_id).first();
 assert.equal(row.status,cancel.status===200?'CANCELLED':'APPROVED');
 assert.equal(row.operation_id,(cancel.status===200?cancel:approve).data.operation_id);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE lot='COUNT-RACE-CANCEL'").first()).n,cancel.status===200?0:2);
});

test('reversing a stock count restores the affected package and QR, but never overwrites a newer count or usage',async()=>{
 const cookie=await wfAuth(),base={item_id:workflowItem,lot:'COUNT-UNDO',expiry_date:'2030-03-20'};
 const adjust=async qty=>{
  const draft=await wfPost('/api/stock-counts',{...base,counted_qty:qty,reason:'ตรวจนับ'});
  const path='/api/stock-counts/'+draft.data.count_id;
  const approved=await wfPost(path+'/approve');
  assert.equal(approved.status,200,JSON.stringify(approved.data));
  assert.equal((await wfPost(path+'/cancel',{reason:'ยกเลิกผิดขั้นตอน'})).status,409);
  return approved.data;
 };
 const reverse=op=>wfPost('/api/operations/'+op.operation_id+'/reverse',{reason:'นับผิดจำนวน'});
 const receipt=await wfPost('/api/receive',{...base,quantity:1,unit_mode:'main',sticker_mode:'main'});
 const pack=receipt.data.labels[0].code;
 const packageStatus=async()=> (await aDb.prepare('SELECT status FROM package_barcodes WHERE package_barcode=?').bind(pack).first()).status;
 const removed=await adjust(0);
 assert.equal(await packageStatus(),'USED');
 const added=await adjust(2);
 assert.equal((await reverse(removed)).status,409);
 const reversed=await reverse(added);
 assert.equal(reversed.status,200);
 const movement=await aDb.prepare('SELECT lot,quantity_sub FROM movements WHERE movement_id=?').bind(reversed.data.operation_id).first();
 assert.deepEqual(movement,{lot:base.lot,quantity_sub:-2});
 assert.equal((await reverse(added)).status,409);
 assert.equal((await reverse(removed)).status,200);
 assert.equal(await packageStatus(),'IN_STOCK');
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE parent_barcode=? AND status='IN_STOCK'").bind(pack).first()).n,5);
 const rows=(await tenantRequest('tenant-a','/api/stock-counts',{cookie})).data.rows;
 assert.equal(rows.find(r=>r.count_id===added.count_id).reversed_by,reversed.data.operation_id);
 const more=await adjust(7);
 assert.equal((await wfPost('/api/consume',{barcode:more.labels[0].code,confirm_fefo:true})).status,200);
 assert.equal((await reverse(more)).status,409);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE lot=? AND status='IN_STOCK'").bind(base.lot).first()).n,6);
});

test('dashboard aggregates analytics, enforces delivery date permissions and preserves terms in backup',async()=>{
 const cookie=await wfAuth(),today=new Date().toISOString().slice(0,10);
 const pr=(await aDb.prepare("SELECT pr_id FROM purchase_requisitions WHERE approved_at IS NOT NULL LIMIT 1").first()).pr_id;
 const save=await tenantRequest('tenant-a','/api/dashboard/delivery',{method:'PUT',cookie,body:{pr_id:pr,issued_date:today,expected_date:today}});assert.equal(save.status,200,JSON.stringify(save.data));
 const dashboard=await tenantRequest('tenant-a','/api/dashboard?period=day',{cookie});assert.equal(dashboard.status,200,JSON.stringify(dashboard.data));assert.equal(dashboard.data.analytics.range.days,1);assert.ok(Array.isArray(dashboard.data.analytics.inventory));assert.ok(dashboard.data.analytics.deliveries.some(r=>r.pr_id===pr&&r.eligible));
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const publicData=await tenantRequest('tenant-a','/api/dashboard?period=day',{cookie:staff});assert.equal(publicData.data.analytics.inventory,null);
 assert.equal((await tenantRequest('tenant-a','/api/dashboard/delivery',{method:'PUT',cookie:staff,body:{pr_id:pr,issued_date:today,expected_date:today}})).status,403);
 assert.equal((await tenantRequest('tenant-a','/api/dashboard?period=custom&start=2026-02-30&end=2026-03-01',{cookie})).status,400);
 const budget=await tenantRequest('tenant-a','/api/dashboard/purchase-total',{method:'PUT',cookie,body:{start:today,end:today,total_value:5000}});assert.equal(budget.status,200);
 assert.equal((await tenantRequest('tenant-a','/api/dashboard?period=day',{cookie})).data.analytics.purchase_total,5000);
 assert.equal((await tenantRequest('tenant-a','/api/dashboard?period=day',{cookie:staff})).data.analytics.purchase_total,null);
 assert.equal((await tenantRequest('tenant-a','/api/dashboard/purchase-total',{method:'PUT',cookie:staff,body:{start:today,end:today,total_value:5000}})).status,403);
 const backup=await tenantRequest('tenant-a','/api/backup',{cookie});assert.ok(backup.data.tables.pr_delivery_terms.some(r=>r.pr_id===pr));assert.equal(backup.data.tables.analytics_purchase_totals[0].total_value,5000);
 assert.equal((await tenantRequest('tenant-a','/api/restore',{method:'POST',cookie,body:backup.data})).status,200);
 assert.equal((await aDb.prepare('SELECT issued_date FROM pr_delivery_terms WHERE pr_id=?').bind(pr).first()).issued_date,today);
});

test('supplier registry requires item links, protects master edits, and preserves receipt provenance',async()=>{
 const cookie=await wfAuth(),call=(path,body,method='POST')=>tenantRequest('tenant-a',path,{method,cookie,body});
 const created=await call('/api/suppliers',{name:' Supplier Alpha ',phone:'053000000'});assert.equal(created.status,200,JSON.stringify(created.data));const alpha=created.data.supplier_id;
 assert.equal((await call('/api/suppliers',{name:'supplier alpha'})).status,409);
 const beta=(await call('/api/suppliers',{name:'Supplier Beta'})).data.supplier_id;
 const itemBody={reagent_name:'Supplier tracking',main_unit:'ขวด',has_sub_unit:0,main_unit_price:20};
 assert.equal((await call('/api/items',itemBody)).status,400);
 assert.equal((await call('/api/items',{...itemBody,supplier_id:'missing'})).status,400);
 assert.equal((await call('/api/items',{...itemBody,supplier_id:'SUP-UNASSIGNED'})).status,400);
 const item=(await call('/api/items',{...itemBody,supplier_id:alpha})).data.item_id;assert.ok(item);
 const receive=await wfPost('/api/receive',{item_id:item,quantity:2,lot:'ALPHA',expiry_date:'2028-12-31'},cookie);assert.equal(receive.status,200,JSON.stringify(receive.data));
 const original=await aDb.prepare('SELECT supplier_id,supplier_verified FROM stock_units WHERE item_id=? LIMIT 1').bind(item).first();assert.equal(original.supplier_id,alpha);assert.equal(original.supplier_verified,1);
 assert.equal((await call('/api/items/'+item,{...itemBody,supplier_id:beta},'PUT')).status,200);
 const old=await tenantRequest('tenant-a','/api/suppliers/'+alpha,{cookie});assert.ok(old.data.stock.some(r=>r.item_id===item&&r.quantity===2));assert.ok(!old.data.items.some(r=>r.item_id===item));
 await wfPost('/api/receive',{item_id:item,quantity:1,lot:'BETA',expiry_date:'2028-12-31'},cookie);
 const latest=await tenantRequest('tenant-a','/api/suppliers/'+beta,{cookie});assert.ok(latest.data.items.some(r=>r.item_id===item));assert.ok(latest.data.stock.some(r=>r.item_id===item&&r.quantity===1));
 for(const row of (await aDb.prepare("SELECT barcode FROM stock_units WHERE item_id=? AND lot='ALPHA' AND status='IN_STOCK'").bind(item).all()).results)assert.equal((await wfPost('/api/consume',{barcode:row.barcode,confirm_fefo:true},cookie)).status,200);
 const history=await tenantRequest('tenant-a','/api/suppliers/'+alpha,{cookie});assert.ok(history.data.purchased.some(r=>r.item_id===item&&r.received_qty===2));assert.ok(!history.data.stock.some(r=>r.item_id===item));
 assert.equal((await call('/api/suppliers/'+beta,{name:'Supplier Beta Renamed',is_active:0},'PUT')).status,200);
 assert.equal((await aDb.prepare('SELECT supplier FROM items WHERE item_id=?').bind(item).first()).supplier,'Supplier Beta Renamed');
 assert.equal((await call('/api/items',{...itemBody,supplier_id:beta})).status,400);
 assert.equal((await call('/api/items/'+item,{...itemBody,supplier_id:beta},'PUT')).status,200);
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await tenantRequest('tenant-a','/api/suppliers',{method:'POST',cookie:staff,body:{name:'No permission'}})).status,403);
 const listing=await tenantRequest('tenant-a','/api/suppliers',{cookie:staff});assert.ok(listing.data.rows.some(r=>r.supplier_id===alpha));
 const pr=await call('/api/purchase-requisitions',{requester:'Supplier test',items:[{item_id:item,item_name:itemBody.reagent_name,supplier:'Supplier Alpha',order_qty:1,unit:'ขวด'}]});assert.equal(pr.status,200);
 await call('/api/purchase-requisitions/'+pr.data.pr_id+'/approve',{},'PUT');
 const line=await aDb.prepare('SELECT line_id,supplier_id FROM purchase_requisition_items WHERE pr_id=?').bind(pr.data.pr_id).first();assert.equal(line.supplier_id,alpha);
 await call('/api/suppliers/'+alpha,{name:'Supplier Alpha Renamed'},'PUT');
 const prReceipt=await wfPost('/api/receive',{item_id:item,quantity:1,lot:'ALPHA-PR',expiry_date:'2028-12-31',pr_line_id:line.line_id},cookie);assert.equal(prReceipt.status,200,JSON.stringify(prReceipt.data));
 assert.equal((await aDb.prepare("SELECT supplier_id FROM stock_units WHERE item_id=? AND lot='ALPHA-PR'").bind(item).first()).supplier_id,alpha);
 const otherCookie=(await tenantRequest('tenant-b','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;
 assert.equal((await tenantRequest('tenant-b','/api/suppliers/'+alpha,{cookie:otherCookie})).status,404);
 const backup=await tenantRequest('tenant-a','/api/backup',{cookie});assert.ok(backup.data.tables.suppliers.some(r=>r.supplier_id===alpha));
 assert.equal((await call('/api/restore',backup.data)).status,200);
 assert.equal((await aDb.prepare('SELECT supplier_id FROM stock_units WHERE item_id=? AND lot=? LIMIT 1').bind(item,'ALPHA').first()).supplier_id,alpha); const legacy=structuredClone(backup.data);delete legacy.version;delete legacy.format;delete legacy.counts;delete legacy.tables.suppliers;
 for(const row of legacy.tables.items)delete row.supplier_id;
 for(const row of legacy.tables.stock_units){delete row.supplier_id;delete row.supplier_verified;}
 for(const row of legacy.tables.purchase_requisition_items)delete row.supplier_id;
 const restored=await call('/api/restore',legacy);assert.equal(restored.status,200,JSON.stringify(restored.data));
 assert.equal((await aDb.prepare('PRAGMA foreign_key_check').all()).results.length,0);

});

test('supplier migration backfills populated legacy tables without inventing unknown suppliers',async()=>{
 const legacy=new Miniflare(convertV4MiniflareOptions({workers:[{name:'legacy',modules:[{type:'ESModule',path:'worker.js',contents:'export default {fetch(){return new Response("ok")}}'}],compatibilityDate:'2026-08-31',d1Databases:{DB:'legacy'}}]}));
 try{
 const database=await legacy.getD1Database('DB','legacy');
 for(const file of (await readdir('migrations')).sort().filter(f=>f<'0009'))await sql(database,await readFile('migrations/'+file,'utf8'));
 for(const [id,vendor]of [['one',' Vendor '],['two','vendor'],['unknown','']]){
 await database.prepare("INSERT INTO items(item_id,reagent_name,supplier,created_at,updated_at) VALUES(?,?,?,datetime('now'),datetime('now'))").bind(id,id,vendor).run();
 await database.prepare("INSERT INTO stock_units(barcode,item_id,reagent_name,expiry_date,received_at) VALUES(?,?,?,'2028-01-01',datetime('now'))").bind(id,id,id).run();
 }
 await sql(database,await readFile('migrations/0009_suppliers.sql','utf8'));
 const one=await database.prepare("SELECT supplier_id,supplier FROM items WHERE item_id='one'").first(),two=await database.prepare("SELECT supplier_id FROM items WHERE item_id='two'").first();assert.equal(one.supplier_id,two.supplier_id);
 assert.equal((await database.prepare("SELECT supplier_id FROM items WHERE item_id='unknown'").first()).supplier_id,'SUP-UNASSIGNED');
 const stock=await database.prepare("SELECT supplier_id,supplier_verified FROM stock_units WHERE barcode='one'").first();assert.equal(stock.supplier_id,one.supplier_id);assert.equal(stock.supplier_verified,0);
 assert.equal((await database.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 }finally{await legacy.dispose();}
});

test('lot management preserves QR and package identity, guards history and stale counts',async()=>{
 const cookie=await wfAuth(),vendor=await aDb.prepare('SELECT supplier_id FROM suppliers WHERE is_placeholder=0 AND is_active=1 LIMIT 1').first();
 const item=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{supplier_id:vendor.supplier_id,reagent_name:'Lot management',main_unit:'กล่อง',has_sub_unit:1,sub_unit:'ขวด',sub_per_main:2}})).data.item_id;
 const receipt=await wfPost('/api/receive',{item_id:item,quantity:2,unit_mode:'main',sticker_mode:'main',lot:'ORIGINAL',expiry_date:'2028-01-01'},cookie);assert.equal(receipt.status,200);
 await wfPost('/api/receive',{item_id:item,quantity:1,lot:'EXISTING',expiry_date:'2028-01-01'},cookie);
 const count=await wfPost('/api/stock-counts',{item_id:item,lot:'ORIGINAL',expiry_date:'2028-01-01',counted_qty:4,reason:'Before lot edit'},cookie);
 const original=(await aDb.prepare("SELECT barcode,parent_barcode,supplier_id FROM stock_units WHERE item_id=? AND lot='ORIGINAL' ORDER BY barcode").bind(item).all()).results;
 const body={item_id:item,lot:'ORIGINAL',expiry_date:'2028-01-01',new_lot:'CORRECTED',new_expiry_date:'2028-02-01',expected_count:4,reason:'Correct received lot',request_id:randomUUID()};
 assert.equal((await wfPost('/api/item-lots/edit',{...body,new_lot:'EXISTING',new_expiry_date:'2028-01-01',request_id:randomUUID()},cookie)).status,409);
 assert.equal((await wfPost('/api/item-lots/edit',{...body,expected_count:3,request_id:randomUUID()},cookie)).status,409);
 const edited=await wfPost('/api/item-lots/edit',body,cookie);assert.equal(edited.status,200,JSON.stringify(edited.data));assert.equal(edited.data.updated_units,4);
 const replay=await wfPost('/api/item-lots/edit',body,cookie);assert.equal(replay.status,200);assert.equal(replay.data.operation_id,edited.data.operation_id);
 assert.deepEqual((await aDb.prepare("SELECT barcode,parent_barcode,supplier_id FROM stock_units WHERE item_id=? AND lot='CORRECTED' ORDER BY barcode").bind(item).all()).results,original);
 assert.equal((await aDb.prepare('SELECT lot,expiry_date FROM package_barcodes WHERE package_barcode=?').bind(original[0].parent_barcode).first()).lot,'CORRECTED');
 assert.equal((await wfPost('/api/stock-counts/'+count.data.count_id+'/approve',{},cookie)).status,409);
 assert.equal((await wfPost('/api/operations/'+receipt.data.operation_id+'/reverse',{reason:'Cannot reverse after edit'},cookie)).status,409);
 const list=await tenantRequest('tenant-a','/api/item-lots?item_id='+item,{cookie});assert.equal(list.status,200);assert.ok(list.data.rows.some(r=>r.lot==='CORRECTED'&&r.in_stock===4));
 const units=await tenantRequest('tenant-a','/api/item-lots/units?'+new URLSearchParams({item_id:item,lot:'CORRECTED',expiry_date:'2028-02-01'}),{cookie});assert.equal(units.data.rows.length,4);
 await wfPost('/api/consume',{barcode:original[0].barcode,confirm_fefo:true},cookie);
 assert.equal((await wfPost('/api/item-lots/edit',{...body,lot:'CORRECTED',expiry_date:'2028-02-01',new_lot:'FORBIDDEN',request_id:randomUUID()},cookie)).status,409);
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await wfPost('/api/item-lots/edit',{...body,request_id:randomUUID()},staff)).status,403);
 const otherCookie=(await tenantRequest('tenant-b','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;
 assert.equal((await tenantRequest('tenant-b','/api/item-lots?item_id='+item,{cookie:otherCookie})).status,404);
});

test('deleting supplier moves item, stock and PR links atomically to unassigned and preserves stock',async()=>{
 const cookie=await wfAuth(),call=(path,body,method='POST')=>tenantRequest('tenant-a',path,{method,cookie,body});
 const supplier=(await call('/api/suppliers',{name:'Supplier to delete'})).data.supplier_id;
 const item=(await call('/api/items',{supplier_id:supplier,reagent_name:'Deletion test',main_unit:'ขวด',has_sub_unit:0})).data.item_id;
 await wfPost('/api/receive',{item_id:item,quantity:2,lot:'DELETE-SUPPLIER',expiry_date:'2028-01-01'},cookie);
 const pr=await call('/api/purchase-requisitions',{requester:'Delete test',items:[{item_id:item,item_name:'Deletion test',supplier:'Supplier to delete',order_qty:1,unit:'ขวด'}]});
 const before=(await aDb.prepare('SELECT barcode,status,lot,expiry_date FROM stock_units WHERE item_id=? ORDER BY barcode').bind(item).all()).results;
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await tenantRequest('tenant-a','/api/suppliers/'+supplier,{method:'DELETE',cookie:staff})).status,403);
 assert.equal((await call('/api/suppliers/SUP-UNASSIGNED',undefined,'DELETE')).status,400);
 assert.equal((await call('/api/suppliers/'+supplier,undefined,'DELETE')).status,200);
 assert.equal((await aDb.prepare('SELECT supplier_id FROM items WHERE item_id=?').bind(item).first()).supplier_id,'SUP-UNASSIGNED');
 assert.deepEqual((await aDb.prepare('SELECT barcode,status,lot,expiry_date FROM stock_units WHERE item_id=? ORDER BY barcode').bind(item).all()).results,before);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE item_id=? AND supplier_id='SUP-UNASSIGNED' AND supplier_verified=0").bind(item).first()).n,2);
 assert.equal((await aDb.prepare('SELECT supplier_id FROM purchase_requisition_items WHERE pr_id=?').bind(pr.data.pr_id).first()).supplier_id,'SUP-UNASSIGNED');
 assert.equal((await call('/api/suppliers/'+supplier,undefined,'DELETE')).status,200);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM audit_logs WHERE target_id=? AND action='DELETE_SUPPLIER'").bind(supplier).first()).n,1);
 assert.equal((await aDb.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 assert.equal((await tenantRequest('tenant-a','/api/suppliers/'+supplier,{cookie})).status,404);
});

test('dashboard expired disposal affects only selected expired lot and supports replay, audit and reversal',async()=>{
 const cookie=await wfAuth(),vendor=await aDb.prepare('SELECT supplier_id FROM suppliers WHERE is_placeholder=0 AND is_active=1 LIMIT 1').first();
 const item=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{supplier_id:vendor.supplier_id,reagent_name:'Expired disposal test',main_unit:'กล่อง',sub_unit:'ขวด',has_sub_unit:1,sub_per_main:3,main_unit_price:300}})).data.item_id;
 await wfPost('/api/receive',{item_id:item,quantity:2,unit_mode:'main',sticker_mode:'main',lot:'EXPIRED',expiry_date:'2020-01-01'},cookie);
 await wfPost('/api/receive',{item_id:item,quantity:1,lot:'FUTURE',expiry_date:'2099-01-01'},cookie);
 const body={request_id:randomUUID(),item_id:item,lot:'EXPIRED',expiry_date:'2020-01-01',quantity:2,expected_count:6,reason:'น้ำยาหมดอายุ ตรวจสอบแล้ว'};
 assert.equal((await wfPost('/api/dispose-expired',{...body,request_id:randomUUID(),expiry_date:'2099-01-01',lot:'FUTURE',expected_count:1,quantity:1},cookie)).status,400);
 assert.equal((await wfPost('/api/dispose-expired',{...body,request_id:randomUUID(),expected_count:5},cookie)).status,409);
 const result=await wfPost('/api/dispose-expired',body,cookie);assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.remaining_sub,4);
 const replay=await wfPost('/api/dispose-expired',body,cookie);assert.equal(replay.data.operation_id,result.data.operation_id);assert.equal(replay.data.replayed,true);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE item_id=? AND lot='EXPIRED' AND status='DISPOSED'").bind(item).first()).n,2);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE item_id=? AND lot='FUTURE' AND status='IN_STOCK'").bind(item).first()).n,1);
 const movement=await aDb.prepare('SELECT type,quantity_sub,operator_note FROM movements WHERE movement_id=?').bind(result.data.operation_id).first();assert.equal(movement.type,'DISPOSE');assert.equal(movement.quantity_sub,2);assert.match(movement.operator_note,/หมดอายุ/);
 assert.equal((await aDb.prepare('SELECT COUNT(*) n FROM stock_operation_units WHERE operation_id=?').bind(result.data.operation_id).first()).n,2);
 assert.equal((await wfPost('/api/operations/'+result.data.operation_id+'/reverse',{reason:'Reverse test disposal'},cookie)).status,200);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE item_id=? AND lot='EXPIRED' AND status='IN_STOCK'").bind(item).first()).n,6);
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await wfPost('/api/dispose-expired',{...body,request_id:randomUUID(),quantity:6},staff)).status,200);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM package_barcodes WHERE item_id=? AND status='IN_STOCK'").bind(item).first()).n,0);
 assert.equal((await wfPost('/api/dispose-expired',{...body,request_id:randomUUID()},cookie)).status,409);
});

test('split PR creates atomic supplier documents, validates all lines, and safely replays',async()=>{
 const cookie=await wfAuth(),call=(path,body)=>tenantRequest('tenant-a',path,{method:'POST',cookie,body});
 const s1=(await call('/api/suppliers',{name:'Split supplier A'})).data.supplier_id;
 const s2=(await call('/api/suppliers',{name:'Split supplier B'})).data.supplier_id;
 const i1=(await call('/api/items',{reagent_name:'Split reagent A',main_unit:'ขวด',has_sub_unit:0,main_unit_price:30,supplier_id:s1})).data.item_id;
 const i2=(await call('/api/items',{reagent_name:'Split reagent B',main_unit:'ขวด',has_sub_unit:0,main_unit_price:40,supplier_id:s2})).data.item_id;
 const body={request_id:randomUUID(),pr_no:'SPLIT-TEST',requester:'Requester',department:'Lab',request_date:'2026-10-23',items:[{item_id:i1,name:'Split reagent A',supplier:'Split supplier A',order_qty:2,unit:'ขวด',unit_price:30},{item_id:i2,name:'Split reagent B',supplier:'Split supplier B',order_qty:3,unit:'ขวด',unit_price:40}]};
 const result=await call('/api/purchase-requisitions/split',body);assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.rows.length,2);assert.deepEqual(result.data.rows.map(r=>r.pr_no),['SPLIT-TEST-01','SPLIT-TEST-02']);
 for(const r of result.data.rows){const pr=await aDb.prepare('SELECT * FROM purchase_requisitions WHERE pr_id=?').bind(r.pr_id).first();assert.equal(pr.status,'PENDING');assert.equal(pr.requester,'Requester');assert.equal(pr.department,'Lab');const lines=(await aDb.prepare('SELECT supplier FROM purchase_requisition_items WHERE pr_id=?').bind(r.pr_id).all()).results;assert.deepEqual(lines.map(l=>l.supplier),[r.supplier]);}
 assert.deepEqual((await call('/api/purchase-requisitions/split',body)).data,result.data);
 assert.equal((await call('/api/purchase-requisitions/split',{...body,department:'Changed'})).status,409);
 assert.equal((await call('/api/purchase-requisitions/split',{...body,request_id:randomUUID(),pr_no:'SPLIT-BAD',items:[body.items[0],{...body.items[1],supplier:'Unknown'}]})).status,400);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM purchase_requisitions WHERE pr_no LIKE 'SPLIT-BAD%'").first()).n,0);
 const failed=await call('/api/purchase-requisitions/split',{...body,request_id:randomUUID()});assert.notEqual(failed.status,200);assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM purchase_requisitions WHERE pr_no LIKE 'SPLIT-TEST%'").first()).n,2);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='CREATE_PR' AND target_id LIKE 'SPLIT-TEST%'").first()).n,2);
});

test('PR suggestions ignore dashboard search and analytics filters and protect staff prices',async()=>{
 const cookie=await wfAuth();
 const filtered=await tenantRequest('tenant-a','/api/dashboard?q=NO-MATCH-SEARCH-47',{cookie});assert.equal(filtered.status,200);assert.equal(filtered.data.rows.length,0);
 const suggestions=await tenantRequest('tenant-a','/api/pr-suggestions?q=NO-MATCH-SEARCH-47&machine=NO-MATCH&period=invalid',{cookie});assert.equal(suggestions.status,200,JSON.stringify(suggestions.data));assert.ok(suggestions.data.rows.length>0);assert.equal(suggestions.data.analytics,null);
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const publicRows=await tenantRequest('tenant-a','/api/pr-suggestions',{cookie:staff});assert.equal(publicRows.status,200);assert.ok(publicRows.data.rows.length>0);assert.equal(publicRows.data.analytics,null);assert.equal(publicRows.data.total_value,null);assert.equal(publicRows.data.rows[0].unit_price,undefined);
});

test('item live stock counts only IN_STOCK units and is available to staff without prices',async()=>{
 const cookie=await wfAuth();
 const result=await tenantRequest('tenant-a','/api/items?include_stock=1',{cookie});assert.equal(result.status,200);
 assert.ok(result.data.rows.length);
 for(const row of result.data.rows){const expected=await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE item_id=? AND status='IN_STOCK'").bind(row.item_id).first();assert.equal(row.stock_quantity,expected.n);}
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const visible=await tenantRequest('tenant-a','/api/items?include_stock=1',{cookie:staff});assert.equal(visible.status,200);assert.equal(typeof visible.data.rows[0].stock_quantity,'number');assert.equal(visible.data.rows[0].main_unit_price,undefined);
 const master=await tenantRequest('tenant-a','/api/items',{cookie});assert.equal(master.data.rows[0].stock_quantity,undefined);
});

test('item column preferences persist per user and enforce role restrictions',async()=>{
 const cookie=await wfAuth(),path='/api/preferences/item-columns';
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await tenantRequest('tenant-a',path,{cookie})).data.columns,null);
 const columns=['reagent_name','stock_quantity','main_unit_price'];
 assert.equal((await tenantRequest('tenant-a',path,{method:'PUT',cookie,body:{columns}})).status,200);
 assert.deepEqual((await tenantRequest('tenant-a',path,{cookie})).data.columns,columns);
 assert.equal((await tenantRequest('tenant-a',path,{cookie:staff})).data.columns,null);
 assert.equal((await tenantRequest('tenant-a',path,{method:'PUT',cookie:staff,body:{columns:['main_unit_price']}})).status,400);
 assert.equal((await tenantRequest('tenant-a',path,{method:'PUT',cookie:staff,body:{columns:[]}})).status,400);
 assert.equal((await tenantRequest('tenant-a',path,{method:'PUT',cookie:staff,body:{columns:['reagent_name']}})).status,200);
 assert.deepEqual((await tenantRequest('tenant-a',path,{cookie:staff})).data.columns,['reagent_name']);
 assert.deepEqual((await tenantRequest('tenant-a',path,{cookie})).data.columns,columns);
 const fresh=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;
 assert.deepEqual((await tenantRequest('tenant-a',path,{cookie:fresh})).data.columns,columns);
});

test('machine registry canonicalizes item selection, rejects typos, and propagates renames',async()=>{
 const cookie=await wfAuth(),call=(path,body,method='POST')=>tenantRequest('tenant-a',path,{method,cookie,body});
 const created=await call('/api/machines',{name:' Analyzer Registry ',is_active:1});assert.equal(created.status,200,JSON.stringify(created.data));const id=created.data.machine_id;
 assert.equal((await call('/api/machines',{name:'analyzer registry'})).status,409);
 const supplier=(await call('/api/suppliers',{name:'Machine test supplier'})).data.supplier_id;
 const body={reagent_name:'Machine reagent',machine:'analyzer registry',main_unit:'ขวด',has_sub_unit:0,main_unit_price:25,supplier_id:supplier};
 const added=await call('/api/items',body);assert.equal(added.status,200,JSON.stringify(added.data));const item=added.data.item_id;
 assert.equal((await aDb.prepare('SELECT machine FROM items WHERE item_id=?').bind(item).first()).machine,'Analyzer Registry');
 assert.equal((await call('/api/items',{...body,machine:'Analyzer Registr'})).status,400);
 const received=await wfPost('/api/receive',{request_id:randomUUID(),item_id:item,lot:'MACHINE-LOT',expiry_date:'2030-12-31',quantity:2},cookie);assert.equal(received.status,200,JSON.stringify(received.data));
 assert.equal((await call('/api/machines/'+id,{name:'Analyzer Renamed',is_active:1},'PUT')).status,200);
 assert.equal((await aDb.prepare('SELECT machine FROM items WHERE item_id=?').bind(item).first()).machine,'Analyzer Renamed');
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE item_id=? AND status='IN_STOCK' AND machine='Analyzer Renamed'").bind(item).first()).n,2);
 assert.equal((await call('/api/machines/'+id,{name:'Analyzer Renamed',is_active:0},'PUT')).status,200);
 assert.equal((await call('/api/items',{...body,machine:'Analyzer Renamed'})).status,400);
 assert.equal((await call('/api/items/'+item,{...body,machine:'Analyzer Renamed'},'PUT')).status,200);
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await tenantRequest('tenant-a','/api/machines',{cookie:staff})).status,200);
 assert.equal((await tenantRequest('tenant-a','/api/machines',{method:'POST',cookie:staff,body:{name:'Forbidden'}})).status,403);
 const backup=await tenantRequest('tenant-a','/api/backup',{cookie});assert.ok(backup.data.tables.machines.some(row=>row.machine_id===id));
 assert.equal((await call('/api/restore',backup.data)).status,200);
 assert.equal((await aDb.prepare('SELECT name FROM machines WHERE machine_id=?').bind(id).first()).name,'Analyzer Renamed');
});

test('XLSX import previews without writes and commits validated products atomically with replay protection',async()=>{
 const {default:ExcelJS}=await import('exceljs/dist/exceljs.min.js');
 const cookie=await wfAuth(),origin='https://tenant-a.example';
 const template=await mf.dispatchFetch(origin+'/api/items/template',{headers:{cookie}});assert.equal(template.status,200);assert.match(template.headers.get('content-type'),/spreadsheetml/);
 const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(new Uint8Array(await template.arrayBuffer()));
 const secondTemplate=await mf.dispatchFetch(origin+'/api/items/template',{headers:{cookie}});assert.equal(secondTemplate.status,200);assert.ok((await secondTemplate.arrayBuffer()).byteLength>1000);
 await tenantRequest('tenant-a','/api/suppliers',{method:'POST',cookie,body:{name:'Import supplier'}});
 const sheet=workbook.getWorksheet('สินค้า');sheet.getRow(2).values=['Import test product A','Manual','Import supplier','กล่อง',1,'ชิ้น',10,7,20,500];sheet.getRow(3).values=['Import test product B','Manual','Import supplier','ขวด',0,'','',0,1,30];
 const upload=async()=>{const response=await mf.dispatchFetch(origin+'/api/items/import/preview',{method:'POST',headers:{cookie,origin,'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'},body:await workbook.xlsx.writeBuffer()});const output=await response.text();assert.ok(output.startsWith('{'),output.slice(0,1800));return {status:response.status,data:JSON.parse(output)};};
 let preview=await upload();assert.equal(preview.status,200,JSON.stringify(preview.data));assert.equal(preview.data.valid,true);assert.equal(preview.data.rows.length,2);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM items WHERE reagent_name LIKE 'Import test product%'").first()).n,0);
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await tenantRequest('tenant-a','/api/items/import/commit',{method:'POST',cookie:staff,body:{import_id:preview.data.import_id}})).status,404);
 const send=()=>tenantRequest('tenant-a','/api/items/import/commit',{method:'POST',cookie,body:{import_id:preview.data.import_id}});
 const committed=await send();assert.equal(committed.status,200,JSON.stringify(committed.data));assert.equal(committed.data.count,2);assert.deepEqual((await send()).data,committed.data);
 const first=await aDb.prepare('SELECT * FROM items WHERE item_id=?').bind(committed.data.item_ids[0]).first();assert.equal(first.unit_price,50);assert.equal(first.sub_per_main,10);
 const second=await aDb.prepare('SELECT * FROM items WHERE item_id=?').bind(committed.data.item_ids[1]).first();assert.equal(second.sub_unit,'ขวด');assert.equal(second.sub_per_main,1);
 assert.equal((await aDb.prepare('SELECT COUNT(*) n FROM stock_units WHERE item_id=?').bind(first.item_id).first()).n,0);
 const originalPreview=preview;
 sheet.getCell('A2').value='Import atomic A';sheet.getCell('A3').value='Import atomic B';
 const atomic=await upload();assert.equal(atomic.data.valid,true);
 const stored=await aDb.prepare('SELECT rows_json FROM item_imports WHERE import_id=?').bind(atomic.data.import_id).first();const staged=JSON.parse(stored.rows_json);staged.ids[1]=first.item_id;
 await aDb.prepare('UPDATE item_imports SET rows_json=? WHERE import_id=?').bind(JSON.stringify(staged),atomic.data.import_id).run();
 const rolledBack=await tenantRequest('tenant-a','/api/items/import/commit',{method:'POST',cookie,body:{import_id:atomic.data.import_id}});assert.equal(rolledBack.status,409);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM items WHERE reagent_name LIKE 'Import atomic%'").first()).n,0);
 sheet.getCell('A2').value='Import expired A';sheet.getCell('A3').value='Import expired B';const expired=await upload();assert.equal(expired.data.valid,true);
 await aDb.prepare("UPDATE item_imports SET expires_at='2000-01-01' WHERE import_id=?").bind(expired.data.import_id).run();assert.equal((await tenantRequest('tenant-a','/api/items/import/commit',{method:'POST',cookie,body:{import_id:expired.data.import_id}})).status,409);
 sheet.getCell('A2').value='Import test product A';sheet.getCell('A3').value='Import test product B';preview=originalPreview;

 preview=await upload();assert.equal(preview.data.valid,false);assert.equal(preview.data.import_id,null);assert.match(preview.data.rows[0].errors.join(' '),/ซ้ำ/);
 sheet.getCell('A2').value='Import invalid product';sheet.getCell('C2').value='Missing Supplier';sheet.getRow(3).values=[];preview=await upload();assert.equal(preview.data.valid,false);assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM items WHERE reagent_name='Import invalid product'").first()).n,0);
});

test('admin controls staff dashboard datasets without granting permissions in other menus or tenants',async()=>{
 const cookie=await wfAuth(),staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const path='/api/settings/dashboard-permissions';
 assert.equal((await tenantRequest('tenant-a',path,{cookie:staff})).status,403);
 const permissions={stock:false,near:false,delivery:false,finance:false};
 assert.equal((await tenantRequest('tenant-a',path,{method:'PUT',cookie:staff,body:{role:'staff',permissions}})).status,403);
 assert.equal((await tenantRequest('tenant-a',path,{method:'PUT',cookie,body:{role:'admin',permissions}})).status,400);
 assert.equal((await tenantRequest('tenant-a',path,{method:'PUT',cookie,body:{role:'staff',permissions}})).status,200);
 const denied=await tenantRequest('tenant-a','/api/dashboard?period=day',{cookie:staff});
 assert.deepEqual(denied.data.rows,[]);assert.deepEqual(denied.data.analytics.near,[]);assert.deepEqual(denied.data.analytics.deliveries,[]);assert.equal(denied.data.analytics.inventory,null);
 assert.ok((await tenantRequest('tenant-a','/api/dashboard?period=day',{cookie})).data.rows.length>0);
 assert.ok((await tenantRequest('tenant-a','/api/pr-suggestions',{cookie:staff})).data.rows.length>0);
 assert.equal((await tenantRequest('tenant-a',path,{method:'PUT',cookie,body:{role:'staff',permissions:{...permissions,finance:true}}})).status,200);
 const granted=await tenantRequest('tenant-a','/api/dashboard?period=day',{cookie:staff});
 assert.equal(granted.data.analytics.inventory,null);assert.equal(granted.data.can_view_prices,false);
 assert.equal((await tenantRequest('tenant-a',path,{cookie})).data.permissions.finance,false);
 const items=await tenantRequest('tenant-a','/api/items',{cookie:staff});assert.ok(items.data.rows.every(row=>!('unit_price' in row)&&!('main_unit_price' in row)));
 const bCookie=(await tenantRequest('tenant-b','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;
 assert.equal((await tenantRequest('tenant-b',path,{cookie:bCookie})).data.permissions.finance,false);
 await tenantRequest('tenant-a',path,{method:'PUT',cookie,body:{role:'staff',permissions:{stock:true,near:true,delivery:true,finance:false}}});
});

test('full backups round-trip 21,000 stock rows; invalid backups leave the database unchanged',async()=>{
 const cookie=await wfAuth(),time=new Date().toISOString();
 const {restoreInserts}=await import('../src/backup.js');
 const rows=Array.from({length:21000},(_,i)=>({barcode:`BACKUP-LARGE-${i}`,item_id:'shared-id',reagent_name:'Backup test',lot:'BULK',expiry_date:'2030-12-31',received_at:time,sub_unit:'ขวด',status:'IN_STOCK'}));
 await aDb.batch(await restoreInserts({DB:aDb},{stock_units:rows}));
 const backup=await tenantRequest('tenant-a','/api/backup',{cookie});assert.equal(backup.status,200);assert.equal(backup.data.version,7);assert.ok(backup.data.counts.stock_units>=21000);assert.ok(Array.isArray(backup.data.tables.pr_split_requests));
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await tenantRequest('tenant-a','/api/backup',{cookie:staff})).status,403);
 for(const alter of [data=>delete data.tables.stock_units,data=>data.counts.items++,data=>data.tables.items[0]['invalid_column']=1]){
  const bad=structuredClone(backup.data);alter(bad);
  const response=await tenantRequest('tenant-a','/api/restore',{method:'POST',cookie,body:{...bad,return_safety_backup:false}});assert.equal(response.status,400,JSON.stringify(response.data));
  assert.equal((await aDb.prepare('SELECT COUNT(*) n FROM stock_units').first()).n,backup.data.counts.stock_units);
 }
 const duplicate=structuredClone(backup.data);duplicate.tables.items.push({...duplicate.tables.items[0]});duplicate.counts.items++;
 const failed=await tenantRequest('tenant-a','/api/restore',{method:'POST',cookie,body:{...duplicate,return_safety_backup:false}});assert.equal(failed.status,500);
 assert.equal((await aDb.prepare('SELECT COUNT(*) n FROM stock_units').first()).n,backup.data.counts.stock_units);
 const restored=await tenantRequest('tenant-a','/api/restore',{method:'POST',cookie,body:{...backup.data,return_safety_backup:false}});assert.equal(restored.status,200,JSON.stringify(restored.data));
 for(const [table,count] of Object.entries(backup.data.counts))if(table!=='audit_logs')assert.equal((await aDb.prepare(`SELECT COUNT(*) n FROM ${table}`).first()).n,count,table);
 assert.equal((await aDb.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 const excel=await mf.dispatchFetch('https://tenant-a.example/api/export/excel',{headers:{cookie}});assert.equal(excel.status,200);assert.match(excel.headers.get('content-disposition'),/\.xlsx/);
 const {unzipSync,strFromU8}=await import('fflate'),archive=unzipSync(new Uint8Array(await excel.arrayBuffer()));
 const stockSheet=strFromU8(archive['xl/worksheets/sheet3.xml']);assert.equal((stockSheet.match(/<row r=/g)||[]).length,backup.data.counts.stock_units+1);
});

test('deleting a machine moves all product and stock records to a protected unassigned group',async()=>{
 const cookie=await wfAuth(),call=(path,body,method='POST')=>tenantRequest('tenant-a',path,{method,cookie,body});
 const created=await call('/api/machines',{name:'Machine to delete'});assert.equal(created.status,200);const id=created.data.machine_id;
 const supplier=(await aDb.prepare('SELECT supplier_id FROM suppliers WHERE is_active=1 AND is_placeholder=0 LIMIT 1').first()).supplier_id;
 const added=await call('/api/items',{reagent_name:'Machine deletion item',machine:'Machine to delete',main_unit:'BOX',sub_unit:'TEST',sub_per_main:2,has_sub_unit:1,supplier_id:supplier,main_unit_price:40});assert.equal(added.status,200,JSON.stringify(added.data));const item=added.data.item_id;
 const received=await wfPost('/api/receive',{item_id:item,quantity:2,unit_mode:'main',sticker_mode:'main',lot:'DELETE-MACHINE',expiry_date:'2030-12-31'},cookie);assert.equal(received.status,200);
 assert.equal((await wfPost('/api/consume',{barcode:received.data.labels[0].code,package_quantity:2},cookie)).status,200);
 const before=(await aDb.prepare('SELECT status,COUNT(*) n FROM stock_units WHERE item_id=? GROUP BY status ORDER BY status').bind(item).all()).results;
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await tenantRequest('tenant-a','/api/machines/'+id,{method:'DELETE',cookie:staff})).status,403);
 assert.equal((await call('/api/machines/'+id,{},'DELETE')).status,200);
 assert.equal(await aDb.prepare('SELECT machine_id FROM machines WHERE machine_id=?').bind(id).first(),null);
 assert.equal((await aDb.prepare('SELECT machine FROM items WHERE item_id=?').bind(item).first()).machine,'ไม่กำหนดเครื่อง');
 for(const table of ['stock_units','package_barcodes'])assert.equal((await aDb.prepare(`SELECT COUNT(*) n FROM ${table} WHERE item_id=? AND machine<>'ไม่กำหนดเครื่อง'`).bind(item).first()).n,0);
 assert.deepEqual((await aDb.prepare('SELECT status,COUNT(*) n FROM stock_units WHERE item_id=? GROUP BY status ORDER BY status').bind(item).all()).results,before);
 assert.equal((await call('/api/machines/'+id,{},'DELETE')).status,200);
 const target=await aDb.prepare("SELECT machine_id FROM machines WHERE name='ไม่กำหนดเครื่อง'").first();
 assert.equal((await call('/api/machines/'+target.machine_id,{},'DELETE')).status,400);
 assert.equal((await call('/api/machines/'+target.machine_id,{name:'Renamed',is_active:0},'PUT')).status,400);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='DELETE_MACHINE' AND target_id=?").bind(id).first()).n,1);
});

test('executive report is admin-only, tenant isolated and independent from Dashboard filters',async()=>{
 const cookie=await wfAuth(),staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 assert.equal((await tenantRequest('tenant-a','/api/reports/executive?period=month',{cookie:staff})).status,403);
 const response=await tenantRequest('tenant-a','/api/reports/executive?period=month',{cookie});assert.equal(response.status,200,JSON.stringify(response.data));
 const d=response.data;assert.ok(d.stock.items>0);assert.equal(d.previous_range.days,d.range.days);assert.ok(d.previous_range.end<d.range.start);assert.ok(d.details.every(row=>row.name!=='B reagent'));
 const none=await tenantRequest('tenant-a','/api/reports/executive?period=week&machine=NO-SUCH-MACHINE&supplier=NO-SUCH-SUPPLIER',{cookie});assert.equal(none.status,200);assert.equal(none.data.stock.items,0);assert.equal(none.data.metrics.doh,null);assert.deepEqual(none.data.near,[]);assert.deepEqual(none.data.procurement.deliveries,[]);
 const dashboard=await tenantRequest('tenant-a','/api/dashboard?period=day',{cookie});assert.ok(dashboard.data.rows.length>0);
 const again=await tenantRequest('tenant-a','/api/reports/executive?period=month',{cookie});assert.equal(again.data.stock.items,d.stock.items);
 assert.equal((await tenantRequest('tenant-a','/api/reports/executive?period=custom&start=2026-02-30&end=2026-03-01',{cookie})).status,400);
 const bCookie=(await tenantRequest('tenant-b','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;
 const b=await tenantRequest('tenant-b','/api/reports/executive?period=month',{cookie:bCookie});assert.equal(b.status,200);assert.ok(!b.data.details.some(row=>row.name==='A reagent'));
});

test('manually added PR lines snapshot fresh stock in main and sub units without trusting the browser value',async()=>{
 const cookie=await wfAuth(),vendor=(await aDb.prepare('SELECT supplier_id,name FROM suppliers WHERE is_active=1 AND is_placeholder=0 LIMIT 1').first());
 const item=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{reagent_name:'Manual PR balance',machine:'Manual',supplier_id:vendor.supplier_id,main_unit:'BOX',sub_unit:'TEST',has_sub_unit:1,sub_per_main:5}})).data.item_id;
 const received=await wfPost('/api/receive',{item_id:item,quantity:7,unit_mode:'sub',sticker_mode:'sub',lot:'PR-BALANCE',expiry_date:'2030-12-31'},cookie);assert.equal(received.status,200);
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const balance=await tenantRequest('tenant-a',`/api/items/${item}/stock`,{cookie:staff});assert.equal(balance.status,200);assert.equal(balance.data.current_stock,'1 BOX + 2 TEST');assert.ok(!('unit_price' in balance.data));
 assert.equal((await wfPost('/api/consume',{barcode:received.data.labels[0].code},cookie)).status,200);
 const pr=await tenantRequest('tenant-a','/api/purchase-requisitions',{method:'POST',cookie,body:{items:[{item_id:item,name:'Manual PR balance',supplier:vendor.name,source:'manual',current_stock:'stale browser value',order_qty:1,unit:'BOX'}]}});assert.equal(pr.status,200,JSON.stringify(pr.data));
 const line=await aDb.prepare('SELECT current_stock FROM purchase_requisition_items WHERE pr_id=?').bind(pr.data.pr_id).first();assert.equal(line.current_stock,'1 BOX + 1 TEST');
 assert.equal((await wfPost('/api/consume',{barcode:received.data.labels[1].code},cookie)).status,200);
 assert.equal((await aDb.prepare('SELECT current_stock FROM purchase_requisition_items WHERE pr_id=?').bind(pr.data.pr_id).first()).current_stock,'1 BOX + 1 TEST');
 const other=(await tenantRequest('tenant-b','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;assert.equal((await tenantRequest('tenant-b',`/api/items/${item}/stock`,{cookie:other})).status,404);
 const single=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{reagent_name:'Single PR balance',machine:'Manual',supplier_id:vendor.supplier_id,main_unit:'TANK',has_sub_unit:0}})).data.item_id;
 assert.equal((await tenantRequest('tenant-a',`/api/items/${single}/stock`,{cookie})).data.current_stock,'0 TANK');
 await wfPost('/api/receive',{item_id:single,quantity:2,lot:'SINGLE',expiry_date:'2030-12-31'},cookie);
 assert.equal((await tenantRequest('tenant-a',`/api/items/${single}/stock`,{cookie})).data.current_stock,'2 TANK');
});

test('only admins can complete PRs, preserving quantities and preventing further receiving or reopening',async()=>{
 const cookie=await wfAuth(),staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const vendor=await aDb.prepare('SELECT supplier_id,name FROM suppliers WHERE is_active=1 AND is_placeholder=0 LIMIT 1').first();
 const item=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{reagent_name:'Complete PR item',machine:'Manual',supplier_id:vendor.supplier_id,main_unit:'BOX',has_sub_unit:0}})).data.item_id;
 const make=async()=>tenantRequest('tenant-a','/api/purchase-requisitions',{method:'POST',cookie,body:{items:[{item_id:item,name:'Complete PR item',supplier:vendor.name,order_qty:2,unit:'BOX',source:'manual'}]}});
 const pending=(await make()).data.pr_id;
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${pending}/complete`,{method:'PUT',cookie:staff,body:{}})).status,403);
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${pending}/complete`,{method:'PUT',cookie,body:{}})).status,409);
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${pending}/approve`,{method:'PUT',cookie,body:{}})).status,200);
 const pr=(await make()).data.pr_id;
 await tenantRequest('tenant-a',`/api/purchase-requisitions/${pr}/approve`,{method:'PUT',cookie,body:{}});
 const line=await aDb.prepare('SELECT line_id FROM purchase_requisition_items WHERE pr_id=?').bind(pr).first();
 const received=await wfPost('/api/receive',{item_id:item,pr_line_id:line.line_id,quantity:1,unit_mode:'main',lot:'CLOSE',expiry_date:'2030-12-31'},cookie);assert.equal(received.status,200);
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${pr}/complete`,{method:'PUT',cookie,body:{}})).status,409);
 assert.equal((await wfPost('/api/receive',{item_id:item,pr_line_id:line.line_id,quantity:1,lot:'CLOSE-REST',expiry_date:'2030-12-31'},cookie)).status,200);
 const before=(await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE item_id=? AND status='IN_STOCK'").bind(item).first()).n;
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${pr}/complete`,{method:'PUT',cookie,body:{}})).status,200);
 const completed=await aDb.prepare('SELECT * FROM purchase_requisitions WHERE pr_id=?').bind(pr).first();assert.equal(completed.status,'COMPLETED');assert.equal(completed.completed_by,'admin');assert.ok(completed.completed_at);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE item_id=? AND status='IN_STOCK'").bind(item).first()).n,before);
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${pr}/complete`,{method:'PUT',cookie,body:{}})).status,200);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='COMPLETE_PR' AND json_extract(details,'$.pr_id')=?").bind(pr).first()).n,1);
 assert.equal((await wfPost('/api/receive',{item_id:item,pr_line_id:line.line_id,quantity:1,lot:'CLOSE',expiry_date:'2030-12-31'},cookie)).status,409);
 assert.equal((await wfPost(`/api/operations/${received.data.operation_id}/reverse`,{reason:'try closed receipt'},cookie)).status,409);
 assert.ok(!(await tenantRequest('tenant-a','/api/pr-receiving',{cookie})).data.rows.some(row=>row.line_id===line.line_id));
 assert.ok((await tenantRequest('tenant-a','/api/dashboard?period=day',{cookie})).data.analytics.deliveries.some(row=>row.pr_id===pr));
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${pr}/unapprove`,{method:'PUT',cookie,body:{}})).status,409);
});

test('PO evidence gates receiving, partial deliveries create Back Orders and closing requires full delivery',async()=>{
 const cookie=await wfAuth(),staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie,call=(path,body={},method='PUT',as=cookie)=>tenantRequest('tenant-a',path,{method,cookie:as,body});
 const vendor=await aDb.prepare('SELECT supplier_id,name FROM suppliers WHERE is_active=1 AND is_placeholder=0 LIMIT 1').first();
 const item=(await call('/api/items',{reagent_name:'PO staged product',machine:'Manual',supplier_id:vendor.supplier_id,main_unit:'BOX',has_sub_unit:0},'POST')).data.item_id;
 const pr=(await call('/api/purchase-requisitions',{items:[{item_id:item,name:'PO staged product A',supplier:vendor.name,order_qty:4,unit:'BOX',unit_price:50},{item_id:item,name:'PO staged product B',supplier:vendor.name,order_qty:3,unit:'BOX',unit_price:50}]},'POST')).data.pr_id;
 const lines=(await aDb.prepare('SELECT * FROM purchase_requisition_items WHERE pr_id=? ORDER BY rowid').bind(pr).all()).results;
 const today=new Date().toISOString().slice(0,10),po={po_no:'PO-STAGES',issued_date:today,expected_date:today,link:'https://example.com/po-stages.pdf'};
 assert.equal((await call(`/api/purchase-requisitions/${pr}/po`,po)).status,409);
 await call(`/api/purchase-requisitions/${pr}/approve`);
 const receipt={request_id:randomUUID(),item_id:item,pr_line_id:lines[0].line_id,quantity:2,unit_mode:'main',lot:'PO-PARTIAL',expiry_date:'2030-12-31'};
 assert.equal((await call('/api/receive',receipt,'POST')).status,409);
 assert.equal((await call(`/api/purchase-requisitions/${pr}/po`,po,'PUT',staff)).status,403);
 assert.equal((await call(`/api/purchase-requisitions/${pr}/po`,{issued_date:today})).status,400);
 assert.equal((await call(`/api/purchase-requisitions/${pr}/po`,{...po,link:'javascript:alert(1)'})).status,400);
 const file=Buffer.from('%PDF-1.4\nTest PO document\n%%EOF').toString('base64');
 assert.equal((await call(`/api/purchase-requisitions/${pr}/po`,{...po,file_base64:file,file_name:'vendor-po.pdf',file_type:'image/png'})).status,400);
 assert.equal((await call(`/api/purchase-requisitions/${pr}/po`,{...po,file_base64:file,file_name:'vendor-po.pdf',file_type:'application/pdf'})).status,200);
 const getStage=async()=>(await aDb.prepare('SELECT status FROM purchase_requisitions WHERE pr_id=?').bind(pr).first()).status;
 assert.equal(await getStage(),'PO_ISSUED');
 const pdf=await mf.dispatchFetch(`https://tenant-a.example/api/purchase-requisitions/${pr}/po-file`,{headers:{cookie}});assert.equal(pdf.status,200);assert.match(await pdf.text(),/^%PDF-/);assert.match(pdf.headers.get('content-disposition'),/attachment/);
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${pr}/po-file`,{cookie:staff})).status,403);
 const list=await tenantRequest('tenant-a','/api/purchase-requisitions',{cookie});assert.equal(list.data.rows.find(row=>row.pr_id===pr).po_no,'PO-STAGES');assert.ok(!JSON.stringify(list.data).includes(file));
 const first=await call('/api/receive',{...receipt,request_id:randomUUID()},'POST');assert.equal(first.status,200,JSON.stringify(first.data));assert.equal(await getStage(),'PARTIALLY_RECEIVED');
 const report=await tenantRequest('tenant-a','/api/reports/back-orders?q=PO-STAGES',{cookie});assert.equal(report.data.rows.length,2);assert.equal(report.data.rows.find(row=>row.line_id===lines[0].line_id).remaining_qty,2);assert.equal(report.data.rows.find(row=>row.line_id===lines[1].line_id).remaining_qty,3);
 const publicReport=await tenantRequest('tenant-a','/api/reports/back-orders?q=PO-STAGES',{cookie:staff});assert.equal(publicReport.data.rows.length,0);assert.ok(publicReport.data.rows.every(row=>!('unit_price' in row)&&!('outstanding_value' in row)));
 assert.equal((await call(`/api/purchase-requisitions/${pr}/complete`)).status,409);
 await aDb.prepare("UPDATE purchase_requisitions SET status='RECEIVED' WHERE pr_id=?").bind(pr).run();
 assert.equal((await call(`/api/purchase-requisitions/${pr}/complete`)).status,409);
 await aDb.prepare("UPDATE purchase_requisitions SET status='PARTIALLY_RECEIVED' WHERE pr_id=?").bind(pr).run();
 assert.equal((await call('/api/receive',{...receipt,request_id:randomUUID(),quantity:3},'POST')).status,409);
 assert.equal((await call('/api/receive',{...receipt,request_id:randomUUID(),quantity:2},'POST')).status,200);
 const last=await call('/api/receive',{...receipt,request_id:randomUUID(),pr_line_id:lines[1].line_id,quantity:3},'POST');assert.equal(last.status,200);assert.equal(await getStage(),'RECEIVED');
 assert.equal((await tenantRequest('tenant-a','/api/reports/back-orders?q=PO-STAGES',{cookie})).data.rows.length,0);
 assert.equal((await wfPost(`/api/operations/${last.data.operation_id}/reverse`,{reason:'wrong vendor shipment'},cookie)).status,200);assert.equal(await getStage(),'PARTIALLY_RECEIVED');assert.equal((await call(`/api/purchase-requisitions/${pr}/complete`)).status,409);
 assert.equal((await call('/api/receive',{...receipt,request_id:randomUUID(),pr_line_id:lines[1].line_id,quantity:3},'POST')).status,200);
 assert.equal((await call(`/api/purchase-requisitions/${pr}/complete`)).status,200);assert.equal(await getStage(),'COMPLETED');
 const owned=(await call('/api/purchase-requisitions',{items:[{item_id:item,name:'Staff Back Order',supplier:vendor.name,order_qty:2,unit:'BOX'}]},'POST',staff)).data.pr_id;
 await call(`/api/purchase-requisitions/${owned}/approve`);await call(`/api/purchase-requisitions/${owned}/po`,{...po,po_no:'STAFF-BO'});
 const ownedLine=await aDb.prepare('SELECT line_id FROM purchase_requisition_items WHERE pr_id=?').bind(owned).first();
 assert.equal((await wfPost('/api/receive',{item_id:item,pr_line_id:ownedLine.line_id,quantity:1,lot:'STAFF-BO',expiry_date:'2030-12-31'},staff)).status,200);
 const staffBo=await tenantRequest('tenant-a','/api/reports/back-orders?q=STAFF-BO',{cookie:staff});assert.equal(staffBo.data.rows.length,1);assert.ok(!('unit_price' in staffBo.data.rows[0]));assert.ok(!('outstanding_value' in staffBo.data.rows[0]));
 const backup=await tenantRequest('tenant-a','/api/backup',{cookie});assert.ok(backup.data.tables.pr_purchase_orders.some(row=>row.pr_id===pr&&row.file_base64===file));
 assert.equal((await call('/api/restore',{...backup.data,return_safety_backup:false},'POST')).status,200);
 assert.equal((await aDb.prepare('SELECT file_base64 FROM pr_purchase_orders WHERE pr_id=?').bind(pr).first()).file_base64,file);
});

test('completed PRs are separated into searchable paginated archives with unchanged role restrictions',async()=>{
 const cookie=await wfAuth(),staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const active=await tenantRequest('tenant-a','/api/purchase-requisitions',{cookie});assert.ok(active.data.rows.every(row=>row.status!=='COMPLETED'));
 const archive=await tenantRequest('tenant-a','/api/purchase-requisitions?scope=archive',{cookie});assert.equal(archive.status,200);assert.ok(archive.data.rows.length>0);assert.ok(archive.data.rows.every(row=>row.status==='COMPLETED'));assert.ok(archive.data.rows.every(row=>!active.data.rows.some(open=>open.pr_id===row.pr_id)));
 const po=await tenantRequest('tenant-a','/api/purchase-requisitions?scope=archive&q=PO-STAGES',{cookie});assert.equal(po.data.rows.length,1);assert.equal(po.data.rows[0].po_no,'PO-STAGES');assert.equal(po.data.rows[0].items.length,2);
 const vendor=await aDb.prepare('SELECT supplier_id,name FROM suppliers WHERE is_active=1 AND is_placeholder=0 LIMIT 1').first(),item=await aDb.prepare('SELECT item_id,main_unit FROM items WHERE is_deleted=0 AND is_active=1 AND has_sub_unit=0 AND supplier_id IS NOT NULL LIMIT 1').first();
 const owned=(await tenantRequest('tenant-a','/api/purchase-requisitions',{method:'POST',cookie:staff,body:{items:[{item_id:item.item_id,name:'Staff archived item',supplier:vendor.name,order_qty:1,unit:item.main_unit}]}})).data.pr_id;
 await tenantRequest('tenant-a',`/api/purchase-requisitions/${owned}/approve`,{method:'PUT',cookie,body:{}});
 const line=await aDb.prepare('SELECT line_id FROM purchase_requisition_items WHERE pr_id=?').bind(owned).first();
 assert.equal((await wfPost('/api/receive',{item_id:item.item_id,pr_line_id:line.line_id,quantity:1,unit_mode:'main',lot:'ARCHIVE',expiry_date:'2030-12-31'},cookie)).status,200);
 assert.equal((await tenantRequest('tenant-a',`/api/purchase-requisitions/${owned}/complete`,{method:'PUT',cookie,body:{}})).status,200);
 const ownArchive=await tenantRequest('tenant-a','/api/purchase-requisitions?scope=archive',{cookie:staff});assert.ok(ownArchive.data.rows.some(row=>row.pr_id===owned));assert.ok(ownArchive.data.rows.every(row=>row.requested_by==='wf-staff'&&row.total_value===null&&row.items.every(item=>!('unit_price' in item))));
 const time=new Date().toISOString();await aDb.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<55) INSERT INTO purchase_requisitions(pr_id,pr_no,request_date,status,requested_by,created_at,updated_at,completed_at,completed_by) SELECT 'ARCH-PAGE-'||printf('%03d',n),'ARCH-PAGE-'||printf('%03d',n),date('now'),'COMPLETED','admin',?,?,?,'admin' FROM seq`).bind(time,time,time).run();
 const first=(await tenantRequest('tenant-a','/api/purchase-requisitions?scope=archive&q=ARCH-PAGE&page=1',{cookie})).data,second=(await tenantRequest('tenant-a','/api/purchase-requisitions?scope=archive&q=ARCH-PAGE&page=2',{cookie})).data;assert.equal(first.total,55);assert.equal(first.rows.length,50);assert.equal(second.rows.length,5);assert.ok(second.rows.every(row=>!first.rows.some(other=>other.pr_id===row.pr_id)));
 const bCookie=(await tenantRequest('tenant-b','/api/login',{method:'POST',body:{username:'admin',password}})).cookie;assert.equal((await tenantRequest('tenant-b','/api/purchase-requisitions?scope=archive&q=ARCH-PAGE',{cookie:bCookie})).data.total,0);
});

test('annual supplier review uses delivery history, locks approved evidence and enforces approval rights', async () => {
  const admin = await wfAuth();
  const staff = (await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
  const supplier = 'annual-review-vendor';
  const issued = '2025-01-01';
  await aDb.prepare('INSERT INTO suppliers(supplier_id,name,created_at,updated_at) VALUES(?,?,?,?)').bind(supplier,'Annual Review Vendor',issued,issued).run();
  for (const [suffix,due,received,events] of [
    ['on-time','2025-01-10',4, [['2025-01-08T08:00:00Z',2,''],['2025-01-10T10:00:00Z',2,'']]],
    ['partial','2025-01-10',2, [['2025-01-08T08:00:00Z',2,''],['2025-01-09T08:00:00Z',2,'reversed']]],
    ['late','2025-01-10',4, [['2025-01-10T19:00:00Z',4,'']]],
    ['undated',null,0, []],
    ['no-history','2025-01-10',4, []],
  ]) {
    const id = 'review-'+suffix;
    await aDb.prepare('INSERT INTO purchase_requisitions(pr_id,pr_no,request_date,created_at,updated_at) VALUES(?,?,?,?,?)').bind(id,id,issued,issued,issued).run();
    await aDb.prepare('INSERT INTO pr_purchase_orders(pr_id,po_no,link,issued_date,issued_by,created_at) VALUES(?,?,?,?,?,?)').bind(id,'PO-'+suffix,'https://example.com/po',issued,'admin',issued).run();
    if (due) await aDb.prepare('INSERT INTO pr_delivery_terms VALUES(?,?,?,?,?)').bind(id,issued,due,'admin',issued).run();
    await aDb.prepare('INSERT INTO purchase_requisition_items(line_id,pr_id,supplier_id,order_qty,received_qty) VALUES(?,?,?,?,?)').bind(id,id,supplier,4,received).run();
    for (const [index,[time,qty,reversed]] of events.entries()) {
      const op = id+'-'+index;
      await aDb.prepare(`INSERT INTO stock_operations(operation_id,request_id,username,kind,created_at,payload_hash,response_json,pr_line_id,pr_quantity,reversed_by)
        VALUES(?,?,'admin','RECEIVE',?,'','{}',?,?,?)`).bind(op,op,time,id,qty,reversed).run();
    }
  }
  const base='/api/supplier-reviews?year=2025';
  const path=base+'&supplier_id='+supplier;
  const get=(url=path,cookie=staff)=>tenantRequest('tenant-a',url,{cookie});
  const put=(body,cookie=staff)=>tenantRequest('tenant-a',path,{method:'PUT',cookie,body});
  const overview=await get(base);
  assert.equal(overview.data.rows.find(row=>row.supplier_id===supplier).po_count,5);
  const preview=await get();
  assert.equal(preview.status,200);
  assert.equal(preview.data.metrics.eligible,3);
  assert.equal(preview.data.metrics.on_time,1);
  assert.equal(preview.data.metrics.no_due_date,1);
  assert.equal(preview.data.metrics.missing_history,1);
  assert.equal(preview.data.metrics.orders.find(row=>row.po_no==='PO-late').received_date,'2025-01-11');
  assert.equal(preview.data.metrics.orders.find(row=>row.po_no==='PO-partial').result,'OUTSTANDING');
  const form={
    scores:{quality:{score:90},service:{score:100,note:'Support log'}},
    recommendation:'CONTINUE',summary:'Keep the vendor',
  };
  assert.equal((await put({action:'submit',revision:0,form:{}})).status,400);
  const commercial={score:80,link:'https://example.com/quote'};
  assert.equal((await put({action:'save',revision:0,form:{...form,scores:{...form.scores,commercial}}})).status,403);
  assert.equal((await put({action:'save',revision:0,form,attachments:{commercial:null}})).status,403);
  const pdf={name:'หลักฐานคุณภาพ.pdf',type:'application/pdf',base64:btoa('%PDF-1.4\n%%EOF')};
  const image={name:'delivery.png',type:'image/png',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX2cAAAAASUVORK5CYII='};
  assert.equal((await put({action:'save',revision:0,form,attachments:{quality:{...pdf,type:'image/png'}}})).status,400);
  const draft=await put({action:'save',revision:0,form,attachments:{quality:pdf,delivery:image}});
  assert.equal(draft.data.review.status,'DRAFT');
  assert.equal((await put({action:'save',revision:0,form})).status,409);
  assert.equal((await put({action:'submit',revision:1,form,attachments:{quality:null}})).status,400);
  assert.equal((await put({action:'submit',revision:1,form,attachments:{delivery:null}})).data.review.status,'SUBMITTED');
  assert.equal((await put({action:'approve',revision:2})).status,403);
  assert.equal((await put({action:'approve',revision:2},admin)).status,400);
  await aDb.prepare("UPDATE pr_delivery_terms SET expected_date='2025-01-12' WHERE pr_id='review-late'").run();
  assert.equal((await put({action:'approve',revision:2,form:{scores:{commercial}}},admin)).status,409);
  assert.equal((await put({action:'return',revision:2,note:'Recheck date'},admin)).data.review.status,'DRAFT');
  assert.equal((await put({action:'submit',revision:3,form})).status,200);
  const commercialFile={...pdf,name:'Pricing.pdf'};
  const approved=await put({action:'approve',revision:4,form:{scores:{commercial}},attachments:{commercial:commercialFile}},admin);
  assert.equal(approved.data.review.status,'APPROVED');
  assert.equal(approved.data.review.final_score,81.33);
  assert.equal((await put({action:'save',revision:5,form,attachments:{quality:null}},admin)).status,409);
  const download='https://tenant-a.example/api/supplier-reviews/file?year=2025&supplier_id='+supplier;
  const file=await mf.dispatchFetch(download+'&criterion=quality',{headers:{cookie:admin}});
  assert.equal(file.status,200);
  assert.equal(file.headers.get('content-type'),'application/pdf');
  assert.match(file.headers.get('content-disposition'),/^attachment;/);
  assert.equal(await file.text(),atob(pdf.base64));
  assert.equal((await mf.dispatchFetch(download+'&criterion=delivery',{headers:{cookie:admin}})).status,404);
  for (const criterion of ['quality','commercial']) {
    assert.equal((await tenantRequest('tenant-a',new URL(download+'&criterion='+criterion).pathname+new URL(download+'&criterion='+criterion).search,{cookie:staff})).status,403);
  }
  assert.equal((await mf.dispatchFetch(download+'&criterion=quality')).status,401);
  await aDb.prepare("UPDATE suppliers SET name='Vendor Renamed' WHERE supplier_id=?").bind(supplier).run();
  await aDb.prepare("UPDATE pr_delivery_terms SET expected_date='2025-01-02' WHERE pr_id='review-late'").run();
  const historic=await get();
  assert.equal(historic.data.supplier_name,'Annual Review Vendor');
  assert.equal(historic.data.metrics.on_time,2);
  assert.deepEqual(historic.data.attachments,[{criterion:'quality'}]);
  assert.ok(!('final_score' in historic.data.review));
  assert.ok(!('commercial' in historic.data.review.form.scores));
  assert.ok(!JSON.stringify(historic.data).includes('example.com/quote'));
  assert.ok(!JSON.stringify(historic.data).includes('Support log'));
  assert.ok(!('final_score' in (await get(base)).data.rows.find(row=>row.supplier_id===supplier)));
  const adminView=await get(path,admin);
  assert.deepEqual(adminView.data.review.form.scores.commercial,{...commercial,note:''});
  assert.ok(adminView.data.attachments.some(file=>file.criterion==='commercial' && file.file_name==='Pricing.pdf'));
  assert.equal((await get(base.replace('2025','2024'))).data.rows.find(row=>row.supplier_id===supplier).status,null);
  assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM audit_logs WHERE target_id=? AND action='SUPPLIER_REVIEW_APPROVE'").bind('2025/'+supplier).first()).n,1);
  const backup=await tenantRequest('tenant-a','/api/backup',{cookie:admin});
  assert.equal(backup.data.tables.supplier_reviews.find(row=>row.supplier_id===supplier).status,'APPROVED');
  assert.equal(backup.data.tables.supplier_review_files.find(row=>row.supplier_id===supplier&&row.criterion==='quality').file_base64,pdf.base64);
});

test('staff can read operational stock while sensitive reports, exports and direct PO files are protected',async()=>{
 const admin=await wfAuth();
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const call=(path,cookie=staff,method='GET',body)=>tenantRequest('tenant-a',path,{cookie,method,body});
 for (const route of ['/api/backup','/api/export/excel','/api/export/audit','/api/audit','/api/users','/api/reports/executive']) {
   assert.equal((await call(route)).status,403,route);
 }
 for (const route of ['/api/settings/branding','/api/settings/expiring-days']) assert.equal((await call(route,staff,'PUT',{})).status,403);
 assert.equal((await call('/api/optimize',staff,'POST',{})).status,403);
 const settings=(await call('/api/settings')).data;
 assert.ok(!('active_users' in settings.info) && !('audit_logs' in settings.info));
 const stock=(await call('/api/stock/available')).data.rows;
 assert.ok(stock.some(row=>row.barcode&&row.expiry_date&&'quantity_sub' in row&&'lot' in row));
 const vendor='annual-review-vendor';
 await aDb.prepare('UPDATE suppliers SET note=?,contact_name=? WHERE supplier_id=?').bind('internal-price-notes','Private contact',vendor).run();
 const supplierPath='/api/suppliers/'+vendor;
 assert.equal((await call(supplierPath,admin)).data.supplier.note,'internal-price-notes');
 assert.ok(!('note' in (await call(supplierPath)).data.supplier));
 assert.ok(!(await call('/api/suppliers?q=Private%20contact')).data.rows.some(row=>row.supplier_id===vendor));
 const pr='review-on-time';
 await aDb.prepare("UPDATE purchase_requisitions SET requested_by='wf-staff',status='RECEIVED' WHERE pr_id=?").bind(pr).run();
 await aDb.prepare("UPDATE pr_purchase_orders SET file_name='pricing.pdf',file_type='application/pdf',file_base64=? WHERE pr_id=?").bind(btoa('%PDF-1.4'),pr).run();
 const active=(await call('/api/purchase-requisitions')).data.rows.find(row=>row.pr_id===pr);
 assert.equal(active.po_no,'PO-on-time');
 assert.ok(!('po_link' in active) && !('po_file_name' in active) && !('unit_price' in active.items[0]));
 assert.equal(active.items[0].received_qty,4);
 assert.equal((await call('/api/purchase-requisitions/'+pr+'/po-file')).status,403);
 assert.equal((await call('/api/purchase-requisitions',admin)).data.rows.find(row=>row.pr_id===pr).po_file_name,'pricing.pdf');
 const movement='/api/reports?type=all&from=2020-01-01&to=2099-01-01';
 assert.ok((await call(movement)).data.rows.every(row=>!('operator_note' in row)));
 assert.ok((await call(movement,admin)).data.rows.some(row=>'operator_note' in row));
});

test('Admin can mark Back Order, cancel outstanding quantities and reset an unreceived PO',async()=>{
 const cookie=await wfAuth();
 const staff=(await tenantRequest('tenant-a','/api/login',{method:'POST',body:{username:'wf-staff',password}})).cookie;
 const put=(path,body={},as=cookie)=>tenantRequest('tenant-a',path,{method:'PUT',cookie:as,body});
 const vendor=await aDb.prepare('SELECT supplier_id,name FROM suppliers WHERE is_active=1 AND is_placeholder=0 LIMIT 1').first();
 const item=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{
  reagent_name:'PO resolution item',machine:'Manual',supplier_id:vendor.supplier_id,main_unit:'BOX',has_sub_unit:0,
 }})).data.item_id;
 async function issue(suffix){
  const {data}=await tenantRequest('tenant-a','/api/purchase-requisitions',{method:'POST',cookie,body:{items:[
   {item_id:item,name:'First '+suffix,supplier:vendor.name,order_qty:3,unit:'BOX'},
   {item_id:item,name:'Second '+suffix,supplier:vendor.name,order_qty:2,unit:'BOX'},
  ]}});
  const path='/api/purchase-requisitions/'+data.pr_id;
  assert.equal((await put(path+'/approve')).status,200);
  assert.equal((await put(path+'/po',{po_no:'RESOLVE-'+suffix,issued_date:'2025-12-01',expected_date:'2025-12-02',link:'https://example.com/po'})).status,200);
  const po=await aDb.prepare('SELECT created_at FROM pr_purchase_orders WHERE pr_id=?').bind(data.pr_id).first();
  const {results:lines}=await aDb.prepare('SELECT * FROM purchase_requisition_items WHERE pr_id=? ORDER BY rowid').bind(data.pr_id).all();
  const change=(action,line_id,as=cookie)=>put(path+'/po-resolution',{action,line_id,po_version:po.created_at,reason:'Supplier update'},as);
  return {id:data.pr_id,path,lines,change};
 }
 const first=await issue('PARTIAL');
 assert.equal((await first.change('back_order',first.lines[0].line_id,staff)).status,403);
 assert.equal((await first.change('back_order',first.lines[0].line_id)).status,200);
 const report=async()=>(await tenantRequest('tenant-a','/api/reports/back-orders?q=RESOLVE-PARTIAL',{cookie})).data.rows;
 assert.equal((await report()).length,1);
 assert.equal((await report())[0].remaining_qty,3);
 assert.equal((await first.change('clear_back_order',first.lines[0].line_id,staff)).status,403);
 assert.equal((await first.change('clear_back_order',first.lines[0].line_id)).status,200);
 assert.equal((await report()).length,0);
 const waiting=(await tenantRequest('tenant-a','/api/pr-receiving',{cookie})).data.rows;
 assert.ok(waiting.some(line=>line.line_id===first.lines[0].line_id && line.order_qty===3 && line.received_qty===0));
 const receive={item_id:item,pr_line_id:first.lines[0].line_id,quantity:1,unit_mode:'main',lot:'PO-RESOLUTION',expiry_date:'2030-12-31'};
 const {pr_line_id,...manualReceipt}=receive;
 const blocked=await wfPost('/api/receive',manualReceipt,staff);
 assert.equal(blocked.status,409);
 assert.match(blocked.data.error,/PO ค้างรับ/);
 assert.equal((await wfPost('/api/receive',{...manualReceipt,confirm_manual_receipt:true},staff)).status,200);
 const unchanged=await aDb.prepare('SELECT received_qty FROM purchase_requisition_items WHERE line_id=?').bind(pr_line_id).first();
 assert.equal(unchanged.received_qty,0);
 assert.equal((await wfPost('/api/receive',receive,cookie)).status,200);
 assert.deepEqual((await report()).map(row=>row.line_id),[first.lines[1].line_id]);
 assert.equal((await first.change('clear_back_order',first.lines[1].line_id)).status,200);
 assert.equal((await report()).length,0);
 assert.equal((await first.change('back_order',first.lines[0].line_id)).status,200);
 assert.equal((await report())[0].remaining_qty,2);
 assert.equal((await first.change('cancel_po')).status,409);
 assert.equal((await first.change('cancel_line',first.lines[0].line_id)).status,200);
 assert.equal((await wfPost('/api/receive',receive,cookie)).status,409);
 assert.ok((await report()).every(row=>row.line_id!==first.lines[0].line_id));
 assert.equal((await put(first.path+'/complete')).status,409);
 assert.equal((await first.change('cancel_line',first.lines[1].line_id)).status,200);
 assert.equal((await put(first.path+'/complete')).status,200);
 const preserved=await aDb.prepare('SELECT received_qty,order_qty,fulfillment FROM purchase_requisition_items WHERE line_id=?').bind(first.lines[0].line_id).first();
 assert.deepEqual(preserved,{received_qty:1,order_qty:3,fulfillment:'CANCELLED'});
 const second=await issue('RESET');
 assert.equal((await second.change('cancel_line',second.lines[0].line_id)).status,200);
 assert.equal((await second.change('cancel_po')).status,200);
 const reopened=await aDb.prepare('SELECT status,approved_at FROM purchase_requisitions WHERE pr_id=?').bind(second.id).first();
 assert.deepEqual(reopened,{status:'PENDING',approved_at:null});
 assert.equal(await aDb.prepare('SELECT pr_id FROM pr_purchase_orders WHERE pr_id=?').bind(second.id).first(),null);
 assert.equal(await aDb.prepare('SELECT pr_id FROM pr_delivery_terms WHERE pr_id=?').bind(second.id).first(),null);
 assert.equal((await aDb.prepare('SELECT fulfillment FROM purchase_requisition_items WHERE line_id=?').bind(second.lines[0].line_id).first()).fulfillment,'');
 assert.equal((await second.change('cancel_po')).status,409);
 assert.equal((await put(second.path+'/approve')).status,200);
 assert.equal((await put(second.path+'/po',{issued_date:'2025-12-03',link:'https://example.com/reissued'})).status,200);
 assert.equal((await second.change('cancel_po')).status,409);
});

test('annual Shelf life uses original receipt evidence, Thai dates and original suppliers',async()=>{
 const cookie=await wfAuth();
 const vendor='shelf-life-vendor',other='shelf-life-other';
 for(const [id,name] of [[vendor,'Shelf life vendor'],[other,'Shelf life other']])await aDb.prepare(
  'INSERT INTO suppliers(supplier_id,name,created_at,updated_at) VALUES(?,?,?,?)'
 ).bind(id,name,'2025-01-01','2025-01-01').run();
 for (const [id,time,expiry,reversed,supplier] of [
  ['shelf-A','2025-12-31T18:00:00.000Z','2026-06-30','',vendor],
  ['shelf-B','2026-01-01T01:00:00.000Z','2026-05-01','',vendor],
  ['shelf-C','2026-01-02T01:00:00.000Z','2026-03-03','',vendor],
  ['shelf-reversed','2026-01-02T01:00:00.000Z','2029-01-01','reversed',vendor],
  ['shelf-other','2026-01-02T01:00:00.000Z','2029-01-01','',other],
  ['shelf-missing','2026-01-02T01:00:00.000Z',null,'',vendor],
 ]) {
  const response={item_name:'Original item',total_sub:id==='shelf-A'?100:1,unit:'TEST',
   labels:[{item:{supplier_id:supplier},lot:id,expiry}]};
  await aDb.prepare(`INSERT INTO stock_operations(operation_id,request_id,username,kind,created_at,item_id,payload_hash,response_json,reversed_by)
   VALUES(?,?,'admin','RECEIVE',?,'shelf-item','',?,?)`).bind(id,id,time,JSON.stringify(response),reversed).run();
 }
 const invalidReceipt=await wfPost('/api/receive',{item_id:workflowItem,quantity:1,lot:'INVALID-BE',expiry_date:'2572-06-23'},cookie);
 assert.equal(invalidReceipt.status,400);
 assert.match(invalidReceipt.data.error,/ค.ศ./);
 const path='/api/supplier-reviews?year=2026&supplier_id='+vendor;
 const detail=await tenantRequest('tenant-a',path,{cookie});
 assert.equal(detail.status,200,JSON.stringify(detail.data));
 assert.equal(detail.data.shelf_life.summary.samples,3);
 assert.equal(detail.data.shelf_life.summary.unknown,1);
 assert.deepEqual(detail.data.shelf_life.summary.grades,{A:1,B:1,C:1});
 assert.equal(detail.data.shelf_life.summary.average_days,120);
 assert.equal(detail.data.shelf_life.rows.find(row=>row.operation_id==='shelf-A').received_date,'2026-01-01');
 const cards=await tenantRequest('tenant-a','/api/supplier-reviews?year=2026',{cookie});
 assert.equal(cards.data.rows.find(row=>row.supplier_id===vendor).shelf_life.average_days,120);
 const login=await mf.dispatchFetch('https://tenant-a.example/api/login',{
  method:'POST',headers:{origin:'https://tenant-a.example','content-type':'application/json','cf-connecting-ip':'192.0.2.200'},
  body:JSON.stringify({username:'wf-staff',password}),
 });
 assert.equal(login.status,200);
 const staff=login.headers.get('set-cookie').split(';')[0];
 const safe=await tenantRequest('tenant-a',path,{cookie:staff});
 assert.equal(safe.status,200,JSON.stringify(safe.data));
 assert.equal(safe.data.shelf_life.summary.average_days,120);
 assert.ok(!JSON.stringify(safe.data.shelf_life).includes('unit_price'));
 const reportPath='/api/reports/shelf-life?from=2026-01-01&to=2026-01-02&supplier='+vendor;
 const report=await tenantRequest('tenant-a',reportPath,{cookie:staff});
 assert.equal(report.status,200,JSON.stringify(report.data));
 assert.equal(report.data.summary.average_days,120);
 assert.equal(report.data.rows.length,4);
 assert.equal(report.data.suppliers[0].supplier_name,'Shelf life vendor');
 const low=await tenantRequest('tenant-a',reportPath+'&grade=C',{cookie:staff});
 assert.equal(low.data.rows.length,1);
 assert.equal(low.data.rows[0].days,60);
 assert.equal(low.data.summary.average_days,60);
 const search=await tenantRequest('tenant-a',reportPath+'&q=shelf-A',{cookie});
 assert.equal(search.data.rows.length,1);
 const unknown=await tenantRequest('tenant-a',reportPath+'&grade=UNKNOWN',{cookie});
 assert.equal(unknown.data.summary.samples,0);
 assert.equal(unknown.data.summary.unknown,1);
 assert.equal((await tenantRequest('tenant-a','/api/reports/shelf-life?from=2026-02-30&to=2026-03-01',{cookie})).status,400);
 assert.equal((await tenantRequest('tenant-a','/api/reports/shelf-life?from=2026-02-01&to=2026-01-01',{cookie})).status,400);
 const previous=await tenantRequest('tenant-a','/api/supplier-reviews?year=2025&supplier_id='+vendor,{cookie});
 assert.equal(previous.data.shelf_life.summary.samples,0);
});

test('current inventory report exports the filtered balance with role-safe numeric XLSX columns',async()=>{
 const cookie=await wfAuth();
 const supplier=await aDb.prepare('SELECT supplier_id,name FROM suppliers WHERE is_active=1 AND is_placeholder=0 LIMIT 1').first();
 const item=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{
  reagent_name:'Inventory Report Test',machine:'Manual',supplier_id:supplier.supplier_id,
  main_unit:'BOX',sub_unit:'TEST',has_sub_unit:1,sub_per_main:10,main_unit_price:100,
 }})).data.item_id;
 const received=await wfPost('/api/receive',{item_id:item,quantity:4,unit_mode:'sub',lot:'REPORT-LOT',expiry_date:'2030-12-31'},cookie);
 assert.equal(received.status,200);
 await wfPost('/api/consume',{barcode:received.data.labels[0].code},cookie);
 const path='/api/reports/inventory?q=Inventory%20Report%20Test&supplier='+supplier.supplier_id;
 const admin=await tenantRequest('tenant-a',path,{cookie});
 assert.equal(admin.status,200,JSON.stringify(admin.data));
 assert.equal(admin.data.rows.length,1);
 assert.equal(admin.data.rows[0].quantity,3);
 assert.equal(admin.data.rows[0].unit,'TEST');
 assert.equal(admin.data.summary.stock_value,30);
 assert.deepEqual(admin.data.summary.quantities,[{unit:'TEST',quantity:3}]);
 const login=await mf.dispatchFetch('https://tenant-a.example/api/login',{
  method:'POST',headers:{origin:'https://tenant-a.example','content-type':'application/json','cf-connecting-ip':'192.0.2.201'},
  body:JSON.stringify({username:'wf-staff',password}),
 });
 assert.equal(login.status,200);
 const staff=login.headers.get('set-cookie').split(';')[0];
 const safe=await tenantRequest('tenant-a',path,{cookie:staff});
 assert.equal(safe.data.rows[0].quantity,3);
 assert.ok(!('unit_price' in safe.data.rows[0]) && !('stock_value' in safe.data.rows[0]));
 assert.ok(!('stock_value' in safe.data.summary));
 const {unzipSync,strFromU8}=await import('fflate');
 for(const [as,hasCost] of [[cookie,true],[staff,false]]) {
  const response=await mf.dispatchFetch('https://tenant-a.example'+path+'&format=xlsx',{headers:{cookie:as}});
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/spreadsheetml/);
  const files=unzipSync(new Uint8Array(await response.arrayBuffer()));
  const sheet=strFromU8(files['xl/worksheets/sheet1.xml']);
  assert.match(sheet,/REPORT-LOT/);
  assert.match(sheet,/t="n"><v>3<\/v>/);
  assert.equal(sheet.includes('ราคาต้นทุน'),hasCost);
  assert.equal(sheet.includes('มูลค่าคงเหลือ'),hasCost);
 }
 for (const label of received.data.labels.slice(1)) {
  assert.equal((await wfPost('/api/consume',{barcode:label.code},cookie)).status,200);
 }
 const zero=await tenantRequest('tenant-a',path+'&status=OUT_OF_STOCK',{cookie:staff});
 assert.equal(zero.status,200,JSON.stringify(zero.data));
 assert.equal(zero.data.rows.length,1);
 assert.equal(zero.data.rows[0].quantity,0);
 assert.equal(zero.data.rows[0].unit,'TEST');
 assert.equal(zero.data.rows[0].lot,'');
 assert.equal(zero.data.summary.items,1);
 assert.equal(zero.data.summary.lots,0);
 const emptyItem=(await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{
  reagent_name:'Inventory Never Received',machine:'Manual',supplier_id:supplier.supplier_id,main_unit:'PACK',has_sub_unit:0,
 }})).data.item_id;
 const never=await tenantRequest('tenant-a','/api/reports/inventory?q=Inventory%20Never%20Received',{cookie});
 assert.equal(never.data.rows[0].item_id,emptyItem);
 assert.equal(never.data.rows[0].quantity,0);
 assert.equal(never.data.rows[0].unit,'PACK');
 const response=await mf.dispatchFetch('https://tenant-a.example'+path+'&format=xlsx',{headers:{cookie:staff}});
 const files=unzipSync(new Uint8Array(await response.arrayBuffer()));
 assert.match(strFromU8(files['xl/worksheets/sheet1.xml']),/หมดสต๊อก/);
 assert.match(strFromU8(files['xl/worksheets/sheet1.xml']),/t="n"><v>0<\/v>/);
 const none=await tenantRequest('tenant-a',path+'&status=EXPIRED',{cookie});
 assert.equal(none.data.rows.length,0);
 assert.equal((await tenantRequest('tenant-a','/api/reports/inventory?status=invalid',{cookie})).status,400);
});

test('ISO receipt capture isolates same-lot shipments, replays safely and survives backup without changing quantities',async()=>{
 const cookie=await wfAuth();
 const supplier=await aDb.prepare('SELECT supplier_id FROM suppliers WHERE is_active=1 AND is_placeholder=0 LIMIT 1').first();
 const created=await tenantRequest('tenant-a','/api/items',{method:'POST',cookie,body:{supplier_id:supplier.supplier_id,machine:'Manual',reagent_name:'Synthetic shipment reagent',main_unit:'BOX',has_sub_unit:0,main_unit_price:10}});assert.equal(created.status,200,JSON.stringify(created.data));const item=created.data.item_id;
 const base={item_id:item,quantity:2,unit_mode:'main',sticker_mode:'main',lot:'SAME-LOT',expiry_date:'2029-12-31',packaging_condition:'INTACT',transport_temperature_c:'0',delivery_reference:'SYNTHETIC-DELIVERY',receipt_observation:'Synthetic internal note'};
 const first=await wfPost('/api/receive',{...base,request_id:randomUUID()},cookie);assert.equal(first.status,200,JSON.stringify(first.data));
 const secondBody={...base,request_id:randomUUID()};const second=await wfPost('/api/receive',secondBody,cookie);assert.equal(second.status,200);
 assert.notEqual(first.data.shipment.shipment_id,second.data.shipment.shipment_id);assert.equal(first.data.shipment.inspection.quality_assessment,'NOT_ASSESSED');assert.equal(first.data.shipment.inspection.transport_temperature_c,0);
 assert.equal((await wfPost('/api/receive',secondBody,cookie)).data.shipment.shipment_id,second.data.shipment.shipment_id);
 assert.equal((await aDb.prepare("SELECT COUNT(*) n FROM stock_units WHERE item_id=? AND status='IN_STOCK'").bind(item).first()).n,4);
 const detail=await tenantRequest('tenant-a','/api/operations/'+first.data.operation_id+'/units',{cookie});assert.equal(detail.data.rows.length,2);assert.equal(detail.data.shipment.inspection.observation,base.receipt_observation);
 const invalid=await wfPost('/api/receive',{...base,request_id:randomUUID(),transport_temperature_c:'invalid'},cookie);assert.equal(invalid.status,400);assert.equal((await aDb.prepare('SELECT COUNT(*) n FROM stock_units WHERE item_id=?').bind(item).first()).n,4);
 const staffLogin=await mf.dispatchFetch('https://tenant-a.example/api/login',{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'192.0.2.205',origin:'https://tenant-a.example'},body:JSON.stringify({username:'wf-staff',password})});const staffCookie=staffLogin.headers.get('set-cookie')?.split(';')[0];assert.equal(staffLogin.status,200);
 const staff=await tenantRequest('tenant-a','/api/operations/'+first.data.operation_id+'/units',{cookie:staffCookie});assert.equal(staff.status,200);assert.equal(staff.data.shipment.inspection.has_observation,true);assert.ok(!JSON.stringify(staff.data).includes(base.receipt_observation));
 const staffBody={...base,request_id:randomUUID(),quantity:1};const staffReceive=await wfPost('/api/receive',staffBody,staffCookie);assert.equal(staffReceive.status,200);assert.ok(!JSON.stringify(staffReceive.data).includes(base.receipt_observation));assert.ok(!JSON.stringify((await wfPost('/api/receive',staffBody,staffCookie)).data).includes(base.receipt_observation));
 const recovered=await tenantRequest('tenant-a','/api/operations/status?request_id='+staffBody.request_id,{cookie:staffCookie});assert.equal(recovered.data.result.shipment.shipment_id,staffReceive.data.shipment.shipment_id);assert.ok(!JSON.stringify(recovered.data).includes(base.receipt_observation));
 const backup=await tenantRequest('tenant-a','/api/backup',{cookie});const stored=backup.data.tables.stock_operations.find(row=>row.operation_id===first.data.operation_id);assert.equal(JSON.parse(stored.response_json).shipment.shipment_id,first.data.operation_id);
 const restore=await tenantRequest('tenant-a','/api/restore',{method:'POST',cookie,body:backup.data});assert.equal(restore.status,200,JSON.stringify(restore.data));assert.equal((await tenantRequest('tenant-a','/api/operations/'+first.data.operation_id+'/units',{cookie})).data.shipment.shipment_id,first.data.operation_id);
 const other=await tenantRequest('tenant-b','/api/login',{method:'POST',body:{username:'admin',password}});assert.equal((await tenantRequest('tenant-b','/api/me',{cookie:other.cookie})).data.features.iso_receipt_capture,false);assert.equal((await tenantRequest('tenant-b','/api/receive',{method:'POST',cookie:other.cookie,body:{request_id:randomUUID(),item_id:'not-needed',packaging_condition:'INTACT'}})).status,400);assert.equal((await tenantRequest('tenant-b','/api/operations/'+first.data.operation_id+'/units',{cookie:other.cookie})).status,404);
});
