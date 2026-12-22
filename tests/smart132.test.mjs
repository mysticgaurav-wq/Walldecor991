import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {edgeBox,suggest,matchSupplier,validBoxes,signature,linkPlan,reuseLinks,referencePage} from '../public/importer-v12/smart132.mjs';
import {findPriorDrafts,unitFor} from '../src/utils/review131.ts';
import {makeDrafts} from '../src/utils/universalDrafts.ts';

test('category suggestions use explicit context',()=>{
 for(const [title,cat] of [['MELO-MELO','Wallpaper'],['Fluted wall panels','Wall panels'],['Zebra Blinds','Blinds'],['LVT Sample','Flooring'],['Custom wallpaper','Customized wallpaper'],['privacy-film','Glass film'],['PVC ceiling','Ceiling'],['UV Marble','UV marble sheet'],['artificial grass','Artificial grass'],['vertical garden','Green walls'],['Artificial Plants','Artificial plants'],['Curtain fabric','Curtains']]){
  assert.equal(suggest('volume.pdf',[title]),cat);
 }
 assert.equal(unitFor('Ceiling'),'per sqft');
 assert.equal(suggest('a.pdf',['wallpaper and wall panels']),'');
 assert.equal(suggest('a.pdf',['Blinds','Flooring']),'');
});
test('whole supplier tokens and no ambiguous reuse',()=>{
 const a={key:'Melo Melo'}, b={key:'Pearl'};
 assert.equal(matchSupplier([a],'MELO-MELO 2025.pdf',[]),a);
 assert.equal(matchSupplier([a,b],'MELO-MELO.pdf',['PEARL']),null);
 assert.equal(matchSupplier([b],'pearly.pdf',[]),null);
});
test('reject invalid saved crops',()=>{
 const b={x:.2,y:.2,width:.5,height:.7};
 assert.ok(validBoxes([b]));
 for(const a of [[],[null],[{...b,width:1}],[{...b,x:-1}],[{...b,height:NaN}]])assert.ok(!validBoxes(a));
});
test('restore links on exact shape only, preserve skipped selections',()=>{
 const pages=[{num:1,signature:'A',layout:{role:'room',split:true}},{num:2,signature:'B',detected:{boxes:[{},{}]},links:[1,1],separate:true}];
 const plan=linkPlan(pages,[1,2]);
 const fresh=structuredClone(pages);fresh[1].links=[0,0];fresh[1].include=false;
 assert.equal(reuseLinks(fresh,plan),true);assert.deepEqual(fresh[1].links,[1,1]);assert.equal(fresh[1].include,false);
 fresh[1].signature='changed';assert.equal(reuseLinks(fresh,plan),false);
 plan[1].links=[2,1];assert.equal(reuseLinks(pages,plan),false);
 assert.equal(reuseLinks(pages,[]),false);
});
test('different page ratios do not share a layout',()=>{
 assert.notEqual(signature([],{width:3,height:4}),signature([],{width:4,height:3}));
});
test('price pages without product photos are held aside',()=>{
 assert.equal(referencePage({text:'dealer rates'}),'Price list');
 assert.equal(referencePage({text:'price list',large:true}),undefined);
});
test('duplicate scan checks variants without blocking a different supplier file',()=>{
 const rows=[{file:'one.pdf',colours:[{sku:'A30'},{sku:'a30'},{sku:''},{sku:'B45'}]}];
 const old=[{sourceCatalogueName:'WD12-TWO.pdf',supplierSku:'a30'},{sourceCatalogueName:'WD12-One.pdf',supplierSku:'b45'}];
 assert.deepEqual(findPriorDrafts(rows,old),['a30','B45']);
});
test('photo inputs produce private image drafts',async()=>{
 const [d]=await makeDrafts([{file:'board.jpg',page:1,label:'Wall panels',name:'Board',price:450,code:'',colours:[{image:new Blob(['x']),sku:'S1'}]}],{'Wall panels':{id:'wall-panels',unit:'per panel'}},true,async()=>({mainImageRef:'/private-drafts/one',thumbnailRef:'/private-drafts/two'}),'test');
 assert.equal(d.sourceType,'images');assert.equal(d.status,'draft');assert.equal(d.rightsConfirmed,false);assert.equal(d.sellingPrice,450);
});
test('edge suggestion preserves a margin and leaves blank samples alone',()=>{
 const d=new Uint8ClampedArray(100*100*4).fill(255);
 assert.equal(edgeBox(d,100,100),null);
 for(let i=10;i<90;i++)for(let j=10;j<90;j++)d[(i*100+j)*4]=10;
 assert.deepEqual(edgeBox(d,100,100),{x:.09,y:.09,width:.82,height:.82});
});
test('multiple swatch rows keep one dominant design and six colours',()=>{
 const html=readFileSync('public/importer-v12/index.html','utf8');
 const fn=Function(html.slice(html.indexOf('function colourGroup('),html.indexOf('function colourGrid('))+';return colourGroup')();
 const boxes=[{x:.01,y:.01,width:.48,height:.9},...Array.from({length:6},(_,i)=>({x:.52+(i%3)*.16,y:.08+Math.floor(i/3)*.23,width:.14,height:.2}))];
 assert.equal(fn(boxes,[]).colourBoxes.length,6);
 assert.equal(fn(boxes.slice(0,-1),[]),undefined);
});
import {sizeHint} from '../public/importer-v12/smart132.mjs';
test('only suggest a single dimension with explicit units',()=>{
 assert.equal(sizeHint('Roll size 53 cm x 10 m'),'53 cm x 10 m');
 assert.equal(sizeHint('Panel size: 2800 × 160 × 8 mm'),'2800 × 160 × 8 mm');
 assert.equal(sizeHint('Size: 500x250 px'),'');
 assert.equal(sizeHint('Size 1x2 ft Size 2x3 ft'),'');
});
