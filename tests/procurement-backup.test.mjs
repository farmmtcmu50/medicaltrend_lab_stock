import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BACKUP_TABLES,validateBackup} from '../src/backup.js';
test('old version 2 backups remain valid without PO table; version 3 requires PO data',()=>{
 const tables=Object.fromEntries(BACKUP_TABLES.filter(t=>t!=='pr_purchase_orders').map(t=>[t,[]]));tables.users=[{role:'admin',is_active:1}];
 const data={format:'medical-trend-stock-backup',version:2,tables,counts:Object.fromEntries(Object.entries(tables).map(([key,rows])=>[key,rows.length]))};assert.equal(validateBackup(data),tables);
 assert.throws(()=>validateBackup({...data,version:3}),/pr_purchase_orders/);
});
