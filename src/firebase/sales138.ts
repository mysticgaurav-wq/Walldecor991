import {doc,runTransaction,serverTimestamp} from 'firebase/firestore';
import {auth,db} from './config';
import {addPayment,payments,type Receipt} from '../utils/sales138';
import type {Quotation} from '../types/index';
export async function persist138(q:Quotation,uid:string,receipt?:Receipt){
 const ref=doc(db,'quotations',q.id);
 return runTransaction(db,async tx=>{
  if(auth.currentUser?.uid!==uid||!auth.currentUser.emailVerified||q.userId!==uid||!q.id.startsWith('qt138-'))throw Error('Check signed-in account.');
  const snapshot=await tx.get(ref);
  if(!receipt){
    if(snapshot.exists())throw Error('Quotation already exists. Refresh to check.');
    tx.set(ref,{...q,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    return q;
  }
  const current=snapshot.data() as Quotation|undefined;
  if(!current||current.userId!==uid||current.quoteNumber!==q.quoteNumber||current.grandTotal!==q.grandTotal||current.status!==q.status||
    payments(current).paid!==payments(q).paid||payments(current).entries.length!==payments(q).entries.length)
     throw Error('Quotation changed. Refresh before recording payment.');
  const next=addPayment(current,receipt);
  tx.update(ref,{items:next.items,updatedAt:serverTimestamp()});
  return {...q,items:next.items};
 });
}

import {orderFromQuote} from '../utils/unified14';
export async function convertApprovedQuote(q:Quotation,uid:string){
 const preview=orderFromQuote(q,uid);
 return runTransaction(db,async tx=>{
   if(auth.currentUser?.uid!==uid||!auth.currentUser.emailVerified)throw Error('Sign in again.');
   const quote=await tx.get(doc(db,'quotations',q.id));
   const ref=doc(db,'orders',preview.id);
   const existing=await tx.get(ref);
   if(existing.exists())throw Error('An order already exists for this quotation. Check Orders.');
   if(!quote.exists())throw Error('Quotation missing. Refresh before continuing.');
   const order=orderFromQuote(quote.data() as Quotation,uid);
   if(order.id!==preview.id||order.reference!==preview.reference||order.totalValue!==preview.totalValue||
     order.customerName!==preview.customerName||order.customerPhone!==preview.customerPhone||
     order.itemsSummary!==preview.itemsSummary)throw Error('Quotation changed. Refresh and review it again.');
   tx.set(ref,{...order,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
   return order;
 });
}
