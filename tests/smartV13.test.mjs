import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {sanitizeExtractedProduct,parseCataloguePageWithGemini} from '../server/geminiPdfParser.ts';
const source=readFileSync('src/components/admin/UniversalImporter.tsx','utf8');
const code=stripTypeScriptTypes(source.slice(source.indexOf('async function cropBox'),source.indexOf('type HybridTarget')));
const fakeDocument={createElement(){let value=0;return {getContext:()=>({drawImage(img,x){value=img.value??(x>300?200:30)},getImageData:()=>({data:new Uint8ClampedArray(256).fill(value)})}),toBlob:cb=>cb({value})}}};
const suggest=Function('createImageBitmap','document',code+';return suggestPage')(async img=>({value:img.value,width:1000,height:1000,close(){}}),fakeDocument);
const page={category:'wallpaper',targets:[{image:{value:31},sku:'',name:'Colour 2',main:true,canWrite:true}]};
const item={supplierSku:'AA-32',categoryId:'wallpaper',confidence:.94,color:'Grey',description:'Grey lines',swatchBox:{xmin:0,ymin:0,xmax:300,ymax:800},roomPreviewBox:{xmin:310,ymin:0,xmax:990,ymax:990}};
const check=(products,p=page)=>suggest(p,{products},'data:image/jpeg;base64,AAAA');
test('unique visual match proposes SKU, room, crop and copy with no automatic approval',async()=>{
 const [a]=await check([item]);assert.equal(a.selected,false);assert.equal(a.changes.sku,'AA-32');assert.equal(a.changes.room.value,200);assert.equal(a.changes.swatch.value,30);assert.equal(a.changes.description,'Grey lines');assert.equal(page.targets[0].sku,'');
});
test('ambiguous, wrong category and low confidence matches stay manual',async()=>{
 for(const list of [[item,item],[{...item,categoryId:'flooring'}],[{...item,confidence:.84}]])assert.equal((await check(list)).length,0);
});
test('never overwrite saved room, colour or description',async()=>{
 const [a]=await check([item],{...page,targets:[{...page.targets[0],sku:'AA-32',name:'Ocean',hasRoom:true,canWrite:false}]});
 assert.deepEqual(Object.keys(a.changes),['swatch']);
});
test('hybrid blanks stay blank',()=>{
 const a=sanitizeExtractedProduct({},{mode:'v12-review'},1,0);
 for(const key of ['color','description','design','supplierSku'])assert.equal(a[key],'');
 assert.equal(a.confidence,0);
});
test('mocked usage includes reasoning tokens',async()=>{
 process.env.GEMINI_API_KEY='test-only';
 const before=globalThis.fetch;
 try{
 globalThis.fetch=async()=>Response.json({usageMetadata:{promptTokenCount:123,candidatesTokenCount:80,thoughtsTokenCount:5},candidates:[{content:{role:'model',parts:[{text:JSON.stringify({pageSummary:'Test',products:[item]})}]},finishReason:'STOP'}]});
 const r=await parseCataloguePageWithGemini({pageNumber:4,context:{mode:'v12-review'},imageBase64:'AAAA',mimeType:'image/jpeg'});
 assert.deepEqual(r.usage,{input:123,output:85});
 }finally{globalThis.fetch=before}
});
