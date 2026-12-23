import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shelfLifeGrade,summarizeShelfLife,receiptShelfLife} from '../src/shelf-life.js';

test('shelf life grades cover boundaries and ignore unknown dates in the mean',()=>{
 for (const [days,grade] of [[181,'A'],[180,'A'],[179,'B'],[120,'B'],[119,'C'],[0,'C'],[-1,'C'],[null,null]]) {
  assert.equal(shelfLifeGrade(days),grade);
 }
 const result=summarizeShelfLife([180,120,60,null].map(days=>({days,grade:shelfLifeGrade(days)})));
 assert.equal(result.average_days,120);
 assert.equal(result.samples,3);
 assert.equal(result.unknown,1);
 assert.deepEqual(result.grades,{A:1,B:1,C:1});
 assert.equal(summarizeShelfLife([]).average_days,null);
});

test('Buddhist Era year is flagged and excluded instead of producing a 199253-day shelf life',()=>{
 const invalid=receiptShelfLife('2572-06-23','2026-12-10');
 assert.equal(invalid.days,null);
 assert.match(invalid.date_issue,/ค.ศ./);
 const good=receiptShelfLife('2028-06-02','2026-12-07');
 assert.equal(good.days,543);
 assert.equal(summarizeShelfLife([invalid,good]).average_days,543);
 assert.equal(summarizeShelfLife([invalid,good]).unknown,1);
});
