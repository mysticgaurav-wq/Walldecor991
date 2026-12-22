import test from 'node:test';
import assert from 'node:assert/strict';
import {measure,totals,addPayment,payments,message138,phone138} from '../src/utils/sales138.ts';
test('full drops, repeat and trim',()=>{
 assert.equal(measure('per roll',12,10,21,33,0,0).qty,3);
 assert.equal(measure('per roll',12,10,21,33,25,6).qty,4);
 assert.throws(()=>measure('per roll',10,10,21,9,0,0));
});
test('panels and area',()=>{
 assert.equal(measure('per panel',10.5,10,10,10,0,0).qty,13);
 assert.throws(()=>measure('per panel',10,10,10,9,0,0));
 assert.equal(measure('per sqft',10.5,10,0,0,0,0).qty,105);
});
test('tax after discount',()=>{
 assert.deepEqual(totals([{productName:'A',quantity:2,unitPrice:1500}],10,18),{grandTotal:3186,gstAmount:486,saving:300,subtotal:3000});
});
test('payment and privacy',()=>{
 const q={grandTotal:1000,items:[{productName:'A',quantity:1,unitPrice:1000,cost:'PRIVATE'}]};
 const r={id:'1',amount:250};
 const saved=addPayment(addPayment(q,r),r);
 assert.equal(payments(saved).due,750);
 assert.throws(()=>addPayment(saved,{...r,id:'2',amount:751}));
 assert.ok(!message138(saved).includes('PRIVATE'));
 assert.equal(phone138('9876543210'),'919876543210');
});
