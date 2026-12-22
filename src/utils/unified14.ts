import type {OrderEnquiry, Quotation} from '../types/index';

export function confirmedValue(orders:OrderEnquiry[]){
  return orders.filter(o=>['Confirmed','Dispatched','Delivered'].includes(o.status))
    .reduce((total,o)=>total+Math.round(o.totalValue*100),0)/100;
}

export function orderFromQuote(q:Quotation,uid:string):OrderEnquiry{
  if(!uid || q.userId!==uid || !/^qt138-[a-z0-9-]{1,100}$/i.test(q.id) ||
    q.status!=='Approved' || !q.items.length || !(q.grandTotal>0 && q.grandTotal<=1e8))
    throw Error('Choose an approved quotation from your account.');
  return {
    id:'ord-'+q.id, userId:uid, reference:q.quoteNumber, channel:'Quotation',
    customerName:q.customerName, customerPhone:q.customerPhone,
    itemsSummary:q.items.map(i=>i.productName+' × '+i.quantity).join(' · ').slice(0,1000),
    totalValue:q.grandTotal, status:'Confirmed',createdAt:new Date().toISOString().slice(0,10)
  };
}
