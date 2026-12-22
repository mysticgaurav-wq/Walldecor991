import test from 'node:test';
import assert from 'node:assert/strict';
import {priceGroups,pricePatch,parseRate} from '../src/utils/pricing134.ts';
const d={status:'draft',categoryId:'wallpaper',unit:'per roll',sellingPrice:null,validationFlags:['Set selling price','Review extraction']};
test('price boundaries and decimal handling',()=>{
 for(const v of ['','0','-1','1e3','2.333','10000001','Infinity'])assert.equal(parseRate(v),null);
 for(const v of ['0.01','2500','10000000'])assert.equal(parseRate(v),Number(v));
});
test('separate catalogues, brands, categories and units',()=>{
 assert.deepEqual(priceGroups([d,{...d,sellingPrice:0},{...d,brand:'B'},{...d,categoryId:'panel'},{...d,unit:'per sqft'},{...d,sourceCatalogueName:'B'},{...d,sellingPrice:1500},{...d,status:'published'}]).map(x=>x.length),[2,1,1,1,1]);
});
test('retain review flags without touching other fields',()=>assert.deepEqual(pricePatch(d,d,2500),{sellingPrice:2500,validationFlags:['Review extraction']}));
test('reject changed records and invalid prices',()=>{
 for(const changes of [{sellingPrice:1500},{status:'published'},{unit:'per panel'},{code:'new'},{rightsConfirmed:true},{mainImage:'new'}])assert.throws(()=>pricePatch(d,{...d,...changes},100));
 assert.throws(()=>pricePatch(d,d,0));
});
test('combine photos only within the same import job',()=>{
 const a={...d,sourceType:'images',importJobId:'a',sourceCatalogueName:'1.jpg'};
 assert.deepEqual(priceGroups([a,{...a,sourceCatalogueName:'2.jpg'},{...a,importJobId:'b'}]).map(x=>x.length),[2,1]);
});
