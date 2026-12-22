import {doc,runTransaction,serverTimestamp} from 'firebase/firestore';
import {auth,db} from './config';
import type {AuditActor} from './firestoreService';
import type {Product,ProductPrivateDetail as Detail,SupplierRecord} from '../types/index';
import {sameDetail,quote,stockNotes} from '../utils/supplier137';
import {checkCurrent,priceChange} from '../utils/compare136';

export type Line137={p:Product;before?:Detail;cost:string;margin:string;stock:string};
export async function save137(s:SupplierRecord,lines:Line137[],actor:AuditActor,live:boolean){
 if(actor.role!=='super_admin'||!lines.length||lines.length>10||new Set(lines.map(x=>x.p.id)).size!==lines.length)throw Error('Select up to ten distinct products.');
 const batchId='supplier-'+crypto.randomUUID();
 return runTransaction(db,async tx=>{
   if(auth.currentUser?.uid!==actor.uid)throw Error('Sign in again.');
   const supplier=(await tx.get(doc(db,'suppliers',s.id))).data();
   if(supplier?.status!=='active'||supplier.supplierName!==s.supplierName)throw Error('Refresh the supplier directory.');
   const data=await Promise.all(lines.map(async line=>{
     const {p,before,cost,margin}=line;
     const ref=doc(db,'productPrivateDetails',p.id),pub=doc(db,'products',p.id);
     const [a,b]=await Promise.all([tx.get(ref),tx.get(pub)]);
     const prior=a.data() as Detail|undefined;
     if(!sameDetail(before,prior)||prior?.supplierId&&prior.supplierId!==s.id||!b.exists()||!checkCurrent(p,b.data() as Product))
       throw Error('Records changed. Refresh and review '+p.code+'.');
     const result=quote(cost,margin,prior);
     if(!result)throw Error('Check cost and margin for '+p.code);
     const patch=priceChange(p,result.price);
     if(live&&!patch)throw Error('Check MRP or unchanged price for '+p.code);
     return {line,ref,pub,prior,result,patch};
   }));
   return data.map(({line:{p,cost,stock,margin},ref,pub,prior,result,patch})=>{
     const detail:Detail={...prior,productId:p.id,supplierId:s.id,supplierName:s.supplierName,
       purchasePrice:Number(cost),landedCost:result.landed,grossMarginPercent:Number(margin),
       retailPrice:live?result.price:p.price,internalNotes:stockNotes(prior?.internalNotes,stock)};
     tx.set(ref,{...detail,updatedAt:serverTimestamp()},{merge:true});
     if(live&&patch){
       tx.update(pub,{...patch,updatedAt:serverTimestamp()});
       const history=doc(db,'priceHistory',crypto.randomUUID());
       tx.set(history,{id:history.id,batchId,productId:p.id,productName:p.name,productCode:p.code,
         oldPrice:p.price,newPrice:result.price,ruleSummary:'Supplier revision · '+s.id,
         actorUid:actor.uid,actorEmail:actor.email,createdAt:serverTimestamp()});
     }
     return {detail,product:live&&patch?{...p,...patch}:p};
   });
 });
}
