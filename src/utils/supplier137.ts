import type {ProductPrivateDetail as Detail,ImportJobRecord as Job} from '../types/index';
import {retail} from './listing135';

export const stockOptions=['Unknown','Available','Low stock','Out of stock','On order'];
const marker=/(?:^|\n)\[WD99-stock: (Available|Low stock|Out of stock|On order|Unknown)\]$/;
export function readStock(notes=''){return notes.match(marker)?.[1]||'Unknown'}
export function stockNotes(notes='',status:string){
 if(!stockOptions.includes(status))throw Error('Invalid stock');
 const base=notes.replace(marker,'');
 const result=base+(base?'\n':'')+'[WD99-stock: '+status+']';
 if(result.length>1000)throw Error('Shorten private notes before changing stock.');
 return result;
}
export function quote(cost:string,margin:string,d?:Detail){
 if(!retail(cost,'0')||Number(margin)>99.9)return null;
 const extras=d?Math.max(0,d.landedCost-d.purchasePrice,
  (d.handlingCost||0)+(d.freightCost||0)+(d.installationLabor||0)+(d.additionalCost||0)):0;
 const landed=Math.round((Number(cost)+extras)*100)/100;
 const result=retail(landed.toFixed(2),margin);
 return result&&{...result,landed};
}
export function sameDetail(before?:Detail,after?:Detail){
 return (!before||!after)?before===after:
 (['productId','supplierId','supplierName','purchasePrice','landedCost','grossMarginPercent','internalNotes','handlingCost','installationLabor','freightCost','additionalCost','supplierSku'] as const)
 .every(k=>(before[k]??null)===(after[k]??null));
}
export function versions(jobs:Job[],id:string){
 const result=new Map<string,Job[]>();
 for(const job of jobs){
  if(!id||job.supplierId!==id)continue;
  const name=job.fileName.replace(/^V\d+(?:\.\d+)* · /,'').trim();
  const list=result.get(name)||[];list.push(job);result.set(name,list);
 }
 return [...result];
}
