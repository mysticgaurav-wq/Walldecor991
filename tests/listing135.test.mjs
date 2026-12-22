import test from 'node:test';
import assert from 'node:assert/strict';
import {listing,retail,searchSnippet,supplierGroups,repeatedPhotos} from '../src/utils/listing135.ts';
test('gross margin and rounding',()=>{
 assert.deepEqual(retail('1500','25'),{price:2000,profit:500});
 assert.equal(retail('100','30').price,142.86);
 for(const m of ['100','-5','10%',''])assert.equal(retail('100',m),null);
});
test('separate supplier buckets',()=>{
 assert.deepEqual(supplierGroups([[{id:'1'},{id:'2'},{id:'3'}]],new Map([['1','A'],['2','B'],['3','A']])).map(g=>g.length),[2,1]);
});
test('description excludes supplier records',()=>{
 const d=listing({color:'Grey',design:'Floral',supplierSku:'SECRET',purchasePrice:500},'Wallpaper');
 assert.equal(d.name,'Grey Floral Wallpaper');assert.ok(!d.description.includes('SECRET'));
 assert.equal(searchSnippet(d.name,'x'.repeat(300)).summary.length,155);
});
test('match exact swatches, ignore shared rooms',async()=>{
 const rows=['a','b','a'].map((s,i)=>({file:'P',room:new Blob(['shared']),colours:[{page:i+1,image:new Blob([s]),sku:s}]}));
 assert.deepEqual(await repeatedPhotos(rows),['P · p.1 · a ↔ P · p.3 · a']);
});
