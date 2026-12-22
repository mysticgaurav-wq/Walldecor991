import {reviewCategory,reviewCategories} from '../src/utils/reviewCategories.ts';
import {productGallery} from '../src/utils/productGallery.ts';
import {normalizeCategoryId} from '../server/geminiPdfParser.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {sanitizeExtractedProduct,parseCataloguePageWithGemini} from '../server/geminiPdfParser.ts';
const source=readFileSync('src/components/admin/UniversalImporter.tsx','utf8');
const code=stripTypeScriptTypes(source.slice(source.indexOf('async function cropBox'),source.indexOf('type HybridTarget')));
const fakeDocument={createElement(){let value=0;return {getContext:()=>({drawImage(img,x){value=img.value??(x>300?200:30)},getImageData:()=>({data:new Uint8ClampedArray(256).fill(value)})}),toBlob:cb=>cb({value})}}};
const suggest=Function('reviewCategory','createImageBitmap','document',code+';return suggestPage')(reviewCategory,async img=>({value:img.value,width:1000,height:1000,close(){}}),fakeDocument);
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

test('all importer category IDs map to supported Gemini categories',()=>{
 const html=readFileSync('public/importer-v12/index.html','utf8');
 const keys=JSON.parse(html.match(/const categoryKeys=(\{[^;]+\});/)[1].replaceAll("'",'"'));
 assert.deepEqual(Object.values(keys).map(reviewCategory).sort(),[...reviewCategories].sort());
 assert.equal(reviewCategory('unknown'),undefined);
});
test('Green walls, Curtains and Mosaic tiles accept valid matches only',async()=>{
 for(const [category,raw] of [['artificial-plants-green-walls','green-walls'],['curtains','Curtains'],['mosaic-tiles','Mosaic tiles']]){
   const categoryId=normalizeCategoryId(raw);
   assert.equal(categoryId,reviewCategory(category));
   const suggestions=await check([{...item,categoryId}],{...page,category});
   assert.equal(suggestions.length,1);assert.equal(suggestions[0].selected,false);
   assert.equal((await check([item],{...page,category})).length,0);
 }
});
test('publish all four customer photos and restore old galleries without duplicates',()=>{
 const media={lifestyle:'/room1',preview:'https://example.org/room2',closeup:'/detail',thumbnail:'/thumb',texture:'/texture'};
 const expected=['/main','/room1','https://example.org/room2','/detail'];
 for(const a of [['/main'],['/main','/room1'],expected])assert.deepEqual(productGallery(a,media),expected);
 assert.deepEqual(productGallery(['/main'],{preview:'/main',closeup:'/room',lifestyle:'/room'}),['/main','/room']);
});
test('exclude private, malformed and non-public extra photo references',()=>{
 for(const ref of ['/private-drafts/x','https://example.org/o/private-drafts%2Fx','//host/x','data:image/png,abcd','/private-catalogues/file','javascript:x','/%zz'])
   assert.deepEqual(productGallery(['/main'],{preview:ref}),['/main']);
});
