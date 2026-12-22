import test from 'node:test';
import assert from 'node:assert/strict';
import {canMove,patternScore,safeTrim,matchingRooms} from '../public/importer-v12/vision133.mjs';
import {verifyPair,recoveryStatus} from '../src/utils/uploadRecovery133.ts';

test('remove only a safe white border',()=>{
 const pixels=new Uint8ClampedArray(192*192*4).fill(255);
 assert.equal(safeTrim(pixels,192,192),null);
 for(let y=14;y<178;y++)for(let x=14;x<178;x++)pixels[4*(192*y+x)]=31;
 const box=safeTrim(pixels,192,192);
 assert.equal(box.x,13/192);
 pixels[4*(192*3+4)]=10;
 assert.equal(safeTrim(pixels,192,192),null);
});
const a={aspect:1,grid:[10,90,50,175]},b={aspect:1,grid:[50,130,90,215]};
test('pattern comparison ignores brightness but rejects flat or mismatched shapes',()=>{
 assert.equal(patternScore(a,b),100);
 assert.equal(patternScore(a,{...a,aspect:2}),null);
 assert.equal(patternScore(a,{...a,grid:[75,75,75,75]}),null);
 assert.equal(patternScore(a,{...a,grid:[190,110,150,25]}),0);
});
test('move only within same catalogue, compatible price and distinct code',()=>{
 const source={doc:1,category:'Wallpaper',price:'99'}, target={...source,room:{},vision:b,photoWidth:100,photoHeight:100};
 const v={sku:'PX1',image:{}};
 assert.equal(canMove(source,target,v),true);
 for(const patch of [{doc:2},{category:'Blinds'},{price:199},{sku:'px1'},{index:true},{room:null},{hiddenPhoto:true},{variants:[v]}])
   assert.equal(canMove(source,{...target,...patch},v),false);
 assert.equal(matchingRooms(source,[target,{...target,vision:{grid:[11,11,11,11]}}],v,a)[0].score,100);
});
test('saved photos must belong to this exact batch and position',()=>{
 const pair={mainImageRef:'/private-drafts/wd12-abc-1/original/1.webp',thumbnailRef:'/private-drafts/wd12-abc-1/thumbnails/thumb-1.webp'};
 assert.ok(verifyPair(pair,'abc',1));assert.ok(!verifyPair(pair,'abc',2));assert.ok(!verifyPair(pair,'other',1));
 assert.ok(!verifyPair({...pair,mainImageRef:'https://example.org/1.webp'},'abc',1));
});
test('never replay a Firestore write after an ambiguous response',()=>{
 const j={phase:'photos',created:Date.now()};
 assert.equal(recoveryStatus(j),'resume');
 assert.equal(recoveryStatus({...j,phase:'committing'}),'history');
 assert.equal(recoveryStatus({...j,created:Date.now()-86400001}),'expired');
});
