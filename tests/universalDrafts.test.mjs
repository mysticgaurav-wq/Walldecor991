import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDrafts, validateDesigns} from '../src/utils/universalDrafts.ts';
const photo = () => new Blob(['image'],{type:'image/jpeg'});
const sample = (length=7) => ({
  file:'sample.pdf', page:4, label:'Wallpaper', category:'wallpaper', name:'Demo',
  description:'Green', design:'Floral', code:'WD-10', price:1200, review:false,
  room:photo(), colours:Array.from({length},(_,i)=>({
    image:photo(), sku:'S-'+i, name:'Colour '+(i+1), page:4+Math.floor(i/3),
  })),
});
const map = {Wallpaper:{id:'wallpaper',unit:'per roll'}};
test('one room reused across seven colours from three pages', async()=>{
  let uploads=0;
  const rows=[sample()];
  assert.equal(validateDesigns(rows,[]),7);
  const drafts=await makeDrafts(rows,map,false,async()=>({
    mainImageRef:'/private-drafts/'+(++uploads), thumbnailRef:'/private-drafts/thumb',
  }),'group');
  assert.equal(uploads,8);
  assert.equal(new Set(drafts.map(d=>d.collection)).size,1);
  assert.equal(new Set(drafts.map(d=>d.mediaGallery.lifestyle)).size,1);
  assert.equal(new Set(drafts.map(d=>d.mainImage)).size,7);
  assert.equal(drafts[6].sourcePageNumber,6);
  assert.equal(drafts[6].supplierSku,'S-6');
  assert.equal(drafts[6].code,'');
  assert.ok(drafts.every(d=>d.sellingPrice===null && !d.rightsConfirmed && d.status==='draft'));
});
test('single colour still needs a room',()=>{
  assert.throws(()=>validateDesigns([{...sample(1),room:null}],[]),/room/);
  assert.equal(validateDesigns([sample(1)],[]),1);
});
test('reject conflicts, invalid photos and oversized rollback sets before upload',()=>{
  assert.throws(()=>validateDesigns([sample()],['wd-10']),/Duplicate/);
  assert.throws(()=>validateDesigns([sample(),sample()],[]),/Duplicate/);
  assert.throws(()=>validateDesigns([sample(501)],[]),/500/);
  assert.throws(()=>validateDesigns([{...sample(),room:new Blob()}],[]),/image/);
});
test('explicit price opt-in and second view',async()=>{
  const drafts=await makeDrafts([{...sample(1),room2:photo(),detail:photo()}],map,true,
    async()=>({mainImageRef:'/private-drafts/test',thumbnailRef:'/private-drafts/thumbnail'}),'group');
  assert.equal(drafts[0].sellingPrice,1200);
  assert.ok(drafts[0].mediaGallery.preview && drafts[0].mediaGallery.closeup);
});
