import test from 'node:test';
import assert from 'node:assert/strict';
import {groupDrafts,checkBatch,unitFor} from '../src/utils/review131.ts';
const draft={code:'',mainImage:'/private-drafts/photo',categoryId:'blinds',name:'Zebra',sellingPrice:900,collection:'WD12-batch-1',status:'draft'};
test('colour groups stay separate and exclude published rows',()=>{
 const groups=groupDrafts([draft,draft,{...draft,collection:'WD12-batch-2'},{...draft,status:'published'}]);
 assert.deepEqual(groups.map(g=>g.length),[2,1]);
});
test('auto SKU allowed, missing images and invalid prices blocked',()=>{
 const rows=[draft,{...draft,sellingPrice:null},{...draft,sellingPrice:-15},{...draft,sellingPrice:Infinity},{...draft,mainImage:''}].map((d,id)=>({...d,id}));
 assert.deepEqual([...checkBatch(rows,[]).keys()],[1,2,3,4]);
});
test('reject duplicate store codes in batch and storefront',()=>{
 const rows=['wp1','WP1','p2','p3'].map((code,id)=>({...draft,id,code}));
 assert.deepEqual([...checkBatch(rows,['P2']).keys()],[0,1,2]);
});
test('category-specific units',()=>{
 assert.deepEqual(['Wallpaper','Wall panels','Blinds','UV marble sheet'].map(unitFor),['per roll','per panel','per sqft','per piece']);
});
import {readFileSync} from 'node:fs';
const html=readFileSync('public/importer-v12/index.html','utf8');
const pairs=Function(html.slice(html.indexOf('function roomColumns131'),html.indexOf('async function inspect('))+';return roomColumns131')();
test('match left codes to room previews and ignore a numeric brand in header',()=>{
 const photos=[{x:.04,y:.1,width:.40,height:.3},{x:.54,y:.1,width:.4,height:.3}];
 const header={x:.1,y:.02,field:'sku',value:'WALLDECOR99'},sku={x:.08,y:.42,field:'sku',value:'SW-501'};
 const text='WALLPAPER DESIGN  ROOM PREVIEW';
 const result=pairs(photos,[header,sku],text);
 assert.equal(result[0].sku,'SW-501');
 assert.equal(result[0].roomBox,photos[1]);
 assert.equal(pairs(photos,[sku],'no headings'),undefined);
 assert.equal(pairs(photos,[sku,sku],text),undefined);
 assert.equal(pairs([photos[0],{...photos[1],y:.3}],[sku],text),undefined);
});
