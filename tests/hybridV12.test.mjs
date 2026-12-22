import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync('public/importer-v12/index.html','utf8');
const bridge=html.slice(html.indexOf('window.hybridV12 ='),html.indexOf('window.readV12 ='));
const make=(rows,docs,openFile=()=>{throw Error('unexpected render')})=>Function('window','data','docs','categoryKeys','busy','colourOf','render','flagRows','openFile','raster',bridge+';return window.hybridV12')({},rows,docs,{Wallpaper:'wallpaper'},false,r=>r.colourEdit||'grey',()=>{},()=>{},openFile,p=>({toDataURL:()=>p}));
const row=()=>({category:'Wallpaper',doc:0,checked:true,room:{},design:{},sku:'PM25-134',page:7,variants:Array.from({length:11},(_,i)=>({image:{},page:7+Math.floor((i+1)/3),name:'Colour '+(i+2),sku:i===6?'':'PM25-'+(135+i)}))});
test('twelve linked colours on four pages, isolated files and exclusions',()=>{
 const a=row(),b={...row(),doc:1},rows=[a,b,...['hiddenPhoto','index','excludedLogo'].map(k=>({...row(),[k]:true})),{...row(),checked:false}];
 const read=make(rows,[{file:{}},{file:{}}]);
 const pages=read();
 assert.equal(pages.length,8);assert.equal(pages[0].page,9);
 const t=pages[0].targets[1];
 assert.throws(()=>t.apply('PM25-134',''));
 t.apply('PM25-141','Black');
 assert.equal(a.variants[6].sku,'PM25-141');assert.equal(b.variants[6].sku,'');
 assert.equal(a.sku,'PM25-134');assert.equal(a.variants[6].name,'Black');
 assert.throws(()=>t.apply('PM25-142',''));
 assert.equal(a.checked,true);assert.equal(a.review,true);
});
test('only requested source page rendered and stale changes rejected',async()=>{
 const a=row(), file={},docs=[{file}],seen=[];
 const read=make([a],docs,f=>{assert.equal(f,file);return {getPage:n=>{seen.push(n);return n},destroy:()=>seen.push('closed')}});
 const p=read()[0];assert.deepEqual(seen,[]);assert.equal(await p.jpeg(),9);assert.deepEqual(seen,[9,'closed']);
 docs[0].file={};assert.throws(()=>p.targets[1].apply('CODE',''));await assert.rejects(p.jpeg());
});
test('single main colour retains room and price, SKU protected',()=>{
 const a={...row(),variants:[],price:1500},room=a.room;
 const t=make([a],[{file:{}}])()[0].targets[0];
 assert.throws(()=>t.apply('NEW',''));t.apply('','Silver');
 assert.equal(a.colourEdit,'Silver');assert.equal(a.price,1500);assert.equal(a.room,room);
});
