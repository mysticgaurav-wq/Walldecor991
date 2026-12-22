import test from 'node:test';
import assert from 'node:assert/strict';
import {readStock,stockNotes,sameDetail,quote,versions} from '../src/utils/supplier137.ts';
test('stock marker preserves notes and is replaceable',()=>{
 const notes=stockNotes('ABC\nXYZ','Available');
 assert.equal(readStock(notes),'Available');
 assert.equal(stockNotes(notes,'Low stock'),'ABC\nXYZ\n[WD99-stock: Low stock]');
 assert.throws(()=>stockNotes('x'.repeat(1000),'Available'));
});
test('preserve extras without double counting',()=>{
 const old={purchasePrice:950,landedCost:1000,freightCost:50};
 assert.deepEqual(quote('1450','25',old),{landed:1500,price:2000,profit:500});
 assert.equal(quote('100','100'),null);assert.equal(quote('0','20'),null);
});
test('protect competing updates',()=>{
 assert.ok(!sameDetail({supplierId:'a'},{supplierId:'b'}));
 assert.ok(!sameDetail(undefined,{purchasePrice:1}));
 assert.ok(!sameDetail({purchasePrice:1},{purchasePrice:2}));
});
test('catalogue history isolates suppliers and groups filenames across releases',()=>{
 const jobs=['a','b','a'].map((supplierId,i)=>({supplierId,fileName:'V13.'+i+' · Melo.pdf'}));
 assert.equal(versions(jobs,'a')[0][1].length,2);
 assert.equal(versions(jobs,'b')[0][1].length,1);
});
