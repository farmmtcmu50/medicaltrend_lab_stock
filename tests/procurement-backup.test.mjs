import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BACKUP_TABLES,validateBackup} from '../src/backup.js';
test('old version 2 backups remain valid without PO table; version 3 requires PO data',()=>{
 const tables=Object.fromEntries(BACKUP_TABLES.filter(t=>t!=='pr_purchase_orders').map(t=>[t,[]]));tables.users=[{role:'admin',is_active:1}];
 const data={format:'medical-trend-stock-backup',version:2,tables,counts:Object.fromEntries(Object.entries(tables).map(([key,rows])=>[key,rows.length]))};assert.equal(validateBackup(data),tables);
 assert.throws(()=>validateBackup({...data,version:3}),/pr_purchase_orders/);
});

test('backup v7 requires Lot evidence files while v6 remains readable before evidence exists',()=>{
 const tables=Object.fromEntries(BACKUP_TABLES.filter(table=>table!=='lot_verification_files').map(table=>[table,[]]));tables.users=[{role:'admin',is_active:1}];const data={format:'medical-trend-stock-backup',version:6,tables,counts:Object.fromEntries(Object.entries(tables).map(([key,rows])=>[key,rows.length]))};
 assert.equal(validateBackup(data),tables);assert.throws(()=>validateBackup({...data,version:7}),/lot_verification_files/);
});
