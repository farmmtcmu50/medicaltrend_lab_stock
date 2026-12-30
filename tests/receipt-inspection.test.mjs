import {test} from 'node:test';
import assert from 'node:assert/strict';
import {receiptInspection,publicShipment} from '../src/receipt-inspection.js';
test('receipt observations preserve unknown temperature and never imply release',()=>{
 assert.equal(receiptInspection({},false),null);
 assert.throws(()=>receiptInspection({packaging_condition:'INTACT'},false));
 const unknown=receiptInspection({},true);assert.equal(unknown.transport_temperature_c,null);assert.equal(unknown.quality_assessment,'NOT_ASSESSED');
 assert.equal(receiptInspection({transport_temperature_c:'0'},true).transport_temperature_c,0);
 assert.equal(receiptInspection({transport_temperature_c:'-20.5'},true).transport_temperature_c,-20.5);
 for(const value of ['NaN','Infinity',' ',{},[]])assert.throws(()=>receiptInspection({transport_temperature_c:value},true));
 assert.throws(()=>receiptInspection({packaging_condition:'RELEASED'},true));
 assert.throws(()=>receiptInspection({packaging_condition:'DAMAGED'},true));
 assert.throws(()=>receiptInspection({delivery_reference:'x'.repeat(201)},true));
});
test('staff shipment projection retains operational facts without private observations',()=>{
 const shipment={shipment_id:'synthetic',inspection:receiptInspection({receipt_observation:'private note'},true)};
 assert.equal(publicShipment(shipment,true).inspection.observation,'private note');
 const safe=publicShipment(shipment,false);assert.equal(safe.inspection.has_observation,true);assert.ok(!JSON.stringify(safe).includes('private note'));assert.equal(publicShipment(null,false),null);
});
