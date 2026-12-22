import test from 'node:test';
import assert from 'node:assert/strict';
import {classify,cropWarnings} from '../public/importer-v12/catalogue136.mjs';
import {compareCatalogue,checkCurrent,priceChange} from '../src/utils/compare136.ts';
test('classify without guessing on mixed catalogues',()=>{
 assert.equal(classify('Zebra_Blinds.pdf','Wallpaper').sub,'Zebra');
 assert.equal(classify('fluted wall panels','Wallpaper').category,'Wall panels');
 assert.equal(classify('rose-wallpaper','Wallpaper').sub,'Floral');
 assert.equal(classify('Blinds Wallpaper','Flooring').ambiguous,true);
});
test('crop warnings',()=>assert.equal(cropWarnings({photoWidth:100,photoHeight:600,vision:{white:.8}}).length,3));
const row={file:'Melo.pdf',colours:[{sku:'pm1'}]},draft={sourceCatalogueName:'WD12-MELO.pdf',status:'published',supplierSku:'PM1',code:'wp1'},p={id:'1',code:'WP1',price:100,published:true,mrp:200};
test('prior records and conflicts',()=>{
 assert.equal(compareCatalogue([row],[draft],[p])[0].state,'Live');
 assert.equal(compareCatalogue([row],[],[p])[0].state,'Unmatched');
 assert.equal(compareCatalogue([{...row,code:'different'}],[draft],[p])[0].product,undefined);
 assert.ok(compareCatalogue([row,row],[draft],[p]).every(e=>!e.product));
});
test('live pricing bounds and race guard',()=>{
 assert.equal(priceChange(p,201),null);assert.equal(priceChange(p,150).discountPercent,25);
 assert.equal(checkCurrent(p,{...p,price:120}),false);
});
