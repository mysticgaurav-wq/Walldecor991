import type {Quotation,QuotationItem,PriceUnit} from '../types/index';
export type Receipt={id:string;date:string;amount:number};
export type Item=QuotationItem & {measurement?:string;receipts138?:Receipt[]};
export const round=(v:number)=>Math.round((v+Number.EPSILON)*100)/100;
export const money=(v:number)=>'₹'+v.toLocaleString('en-IN',{maximumFractionDigits:2});
export function number138(s:string,max=1e7){
 if(!/^\d+(\.\d{1,2})?$/.test(s)||Number(s)>max)throw Error('Check amount or measurement.');
 return Number(s);
}
export function measure(unit:PriceUnit,w:number,h:number,b:number,len:number,repeat:number,trim:number){
 if(!(w>0&&h>0))throw Error('Enter wall width and height in feet.');
 const area=Math.ceil(w*h*100-1e-7)/100;
 if(unit==='per sqft')return {qty:area,note:w+' × '+h+' ft'};
 if(!(b>0&&len>0))throw Error('Enter usable width and length.');
 const strips=Math.ceil(w*12/b-1e-8);
 if(unit==='per panel'){
  if(len<h)throw Error('Select a panel at least as tall as this wall.');
  return {qty:strips,note:w+' × '+h+' ft · '+b+' in × '+len+' ft panels'};
 }
 const drop=h*12+trim;
 const cut=repeat?Math.ceil(drop/repeat-1e-8)*repeat:drop;
 const fit=Math.floor(len*12/cut+1e-8);
 if(fit<1)throw Error('Roll too short for a full drop.');
 return {qty:Math.ceil(strips/fit),note:w+' × '+h+' ft · '+strips+' drops at '+round(cut)+' in · '+fit+' per roll'};
}
export function totals(items:Item[],discount:number,gst:number){
 if(!items.length||items.length>30||!(discount>=0&&discount<=60&&gst>=0&&gst<=50))throw Error('Use 1–30 lines, discount 0–60% and GST 0–50%.');
 let subtotal=0;
 for(const i of items){
  if(!(i.unitPrice>=0&&i.quantity>0&&i.quantity<=1e7&&i.unitPrice<=1e7)||!i.productName.trim())throw Error('Check item quantity and price.');
  subtotal=round(subtotal+round(i.quantity*i.unitPrice));
 }
 const saving=round(subtotal*discount/100),gstAmount=round((subtotal-saving)*gst/100);
 const grandTotal=round(subtotal-saving+gstAmount);
 if(subtotal>1e8||grandTotal>1e8||grandTotal<=0)throw Error('Check quotation total.');
 return {subtotal,saving,gstAmount,grandTotal};
}
export function payments(q:Quotation){
 const entries=(q.items[0] as Item)?.receipts138||[];
 const paid=round(entries.reduce((a,b)=>a+b.amount,0));
 return {entries,paid,due:round(q.grandTotal-paid)};
}
export function addPayment(q:Quotation,r:Receipt){
 const {entries,due}=payments(q);
 if(entries.some(e=>e.id===r.id))return q;
 if(!(r.amount>0&&r.amount<=due)||q.status==='Archived'||entries.length>=100)throw Error('Check payment amount, quotation status and remaining balance.');
 return {...q,items:q.items.map((item,i)=>i?item:{...item,receipts138:[...entries,r]})};
}
export function phone138(s:string){
 const digits=s.replace(/[\s()+-]/g,'');
 if(!/^\d{10,15}$/.test(digits))throw Error('Use 10 digits or include the country code.');
 return digits.length===10?'91'+digits:digits;
}
export function message138(q:Quotation){
 const {paid,due}=payments(q);
 return ['WALLDECOR99 · '+q.quoteNumber,'Hello '+q.customerName+',',q.projectTitle,
 ...q.items.slice(0,8).map(i=>i.productName.slice(0,48)+' × '+i.quantity+' · '+money(round(i.unitPrice*i.quantity))),
 ...(q.items.length>8?['See the PDF for all '+q.items.length+' items.']:[]),
 'Discount '+q.discountPercent+'% · GST '+q.gstPercent+'%','Total '+money(q.grandTotal),'Received '+money(paid)+' · Balance '+money(due)].join('\n');
}
