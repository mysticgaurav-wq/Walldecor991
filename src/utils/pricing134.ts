import type {ProductDraftRecord as Draft} from '../types/index';

export function parseRate(value:string){
 const amount=Number(value);
 return /^\d+(\.\d{1,2})?$/.test(value.trim())&&amount>0&&amount<=10000000?amount:null;
}
export function missingRate(d:Draft){
 return d.status==='draft' && (d.sellingPrice==null||d.sellingPrice===0);
}
function priceKey(d:Draft){
 return JSON.stringify([d.sourceType,d.sourceType==='images'?d.importJobId||d.sourceCatalogueName:d.sourceCatalogueName||'',d.brand||'',d.categoryId,d.unit]);
}
export function priceGroups(rows:Draft[]){
 const result=new Map<string,Draft[]>();
 for(const d of rows){
   if(!missingRate(d)||!d.categoryId||!d.unit)continue;
   const key=priceKey(d);
   result.set(key,[...(result.get(key)||[]),d]);
 }
 return [...result.values()];
}
export function pricePatch(original:Draft,current:Draft,price:number){
 if(!missingRate(original)||!missingRate(current)||priceKey(original)!==priceKey(current)||
    parseRate(String(price))!==price||current.rightsConfirmed||
    (['sourceCatalogueName','mainImage','code','supplierSku','name','collection','importJobId','color','dimensions'] as const)
      .some(k=>(original[k]??'')!==(current[k]??'')))
   throw Error('Draft changed. Check All drafts before continuing.');
 return {sellingPrice:price,validationFlags:(current.validationFlags||[]).filter(v=>v!=='Set selling price')};
}
