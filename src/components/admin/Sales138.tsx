import React,{useState} from 'react';
import type {Product,ProductPrivateDetail,PriceUnit,Quotation} from '../../types/index';
import {addPayment,measure,money,message138,number138,payments,phone138,round,totals,type Item} from '../../utils/sales138';
import {download138} from '../../utils/quotePdf138';
import {convertApprovedQuote,persist138} from '../../firebase/sales138';

type Props={orders:import('../../types/index').OrderEnquiry[];ordered:(o:import('../../types/index').OrderEnquiry)=>void;uid:string;products:Product[];details:Record<string,ProductPrivateDetail>;quotes:Quotation[];sync:(q:Quotation)=>void};
const field='min-w-0 w-full rounded-xl border p-2 text-sm bg-white';
const btn='px-3 py-2 border rounded-xl text-sm disabled:opacity-40';
const primary=btn+' bg-emerald-900 text-white';
const empty={id:'',code:'',name:'',unit:'per roll' as PriceUnit,price:'',cost:'',qty:'1',w:'',h:'',width:'',length:'',repeat:'0',trim:'0'};
const initial={name:'',phone:'',title:'Interior work',address:'',discount:'0',gst:'0',advance:'0'};
function date(){return new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})}
function receipt(amount:number){return {id:crypto.randomUUID(),amount,date:date()}}
export function Sales138({orders,ordered,uid,products,details,quotes,sync}:Props){
 const [form,F]=useState(initial),[line,L]=useState(empty),[auto,A]=useState(false);
 const [cart,C]=useState<{item:Item;cost:number|null}[]>([]);
 const [error,E]=useState(''),[busy,B]=useState(false),[amount,M]=useState(''),[opened,O]=useState(''),[query,Q]=useState('');
 const items=cart.map(c=>c.item);
 const saved=quotes.filter(q=>q.userId===uid&&q.id.startsWith('qt138-'));
 const show=saved.find(q=>q.id===opened);
 const matches=products.filter(p=>p.published&&(p.name+' '+p.code).toLowerCase().includes(query.toLowerCase())).slice(0,60);
 function calc(){
   return totals(items,number138(form.discount,60),number138(form.gst,50));
 }
 function quantity(){
   const num=(s:string)=>number138(s,100000);
   if(!auto||line.unit==='per piece')return {qty:num(line.qty),note:''};
   const area=line.unit==='per sqft',roll=line.unit==='per roll';
   return measure(line.unit,num(line.w),num(line.h),area?0:num(line.width),area?0:num(line.length),roll?num(line.repeat):0,roll?num(line.trim):0);
 }
 let estimate,summary,problem='';
 try{estimate=quantity()}catch{}
 try{summary=calc()}catch(e){if(items.length)problem=(e as Error).message}
 function add(){
  try{
   const {qty,note}=quantity(),cost=line.cost===''?null:number138(line.cost);
   if(!line.name.trim()||qty<=0||line.unit!=='per sqft'&&!Number.isInteger(qty))throw Error('Enter an item and a valid quantity. Use whole units except for area.');
   const item:Item={productId:line.id||'custom',productName:line.name.trim(),productCode:line.code,unit:line.unit,unitPrice:number138(line.price),quantity:qty,measurement:note};
   if(items.length>=30)throw Error('Maximum 30 lines.');
   C([...cart,{item,cost}]);L(empty);A(false);Q('');E('');
  }catch(e){E((e as Error).message)}
 }
 async function save(){
  if(busy)return;
  try{
   const {subtotal,gstAmount,grandTotal}=calc();
   if(!form.name.trim()||!form.title.trim())throw Error('Enter customer and project names.');
   const phone=phone138(form.phone);
   const id=crypto.randomUUID(),advance=number138(form.advance,1e8);
   let q:Quotation={id:'qt138-'+id,userId:uid,quoteNumber:'WD99-'+id.slice(0,8).toUpperCase(),customerName:form.name.trim(),customerPhone:phone,projectTitle:form.title.trim(),projectAddress:form.address.trim(),items,includeInstallation:false,installationRatePercent:0,installationCost:0,gstPercent:Number(form.gst),discountPercent:Number(form.discount),subtotal,gstAmount,grandTotal,status:'Draft',createdAt:date()};
   if(advance)q=addPayment(q,receipt(advance));
   if(!window.confirm('Save '+money(grandTotal)+' quotation for '+q.customerName+' with '+money(advance)+' received?'))return;
   B(true);E('');const result=await persist138(q,uid);sync(result);O(result.id);M('');C([]);F(initial);L(empty);A(false);
  }catch(e){E((e as Error).message)}finally{B(false)}
 }
 async function convert(q:Quotation){
  if(busy||!window.confirm('Create one confirmed order for '+q.customerName+' · '+money(q.grandTotal)+'? No payment or message will be sent.'))return;
  B(true);E('');
  try{ordered(await convertApprovedQuote(q,uid))}
  catch(e){E((e as Error).message)}finally{B(false)}
 }
 async function pay(q:Quotation){
  if(busy)return;
  try{
   const r=receipt(number138(amount,1e8));addPayment(q,r);
   if(!window.confirm('Record '+money(r.amount)+' already received for '+q.quoteNumber+'?'))return;
   B(true);E('');sync(await persist138(q,uid,r));M('');
  }catch(e){E((e as Error).message)}finally{B(false)}
 }
 function customer(k:keyof typeof form,label:string,max=12){
  return <label>{label}<input className={field} value={form[k]} maxLength={max} onChange={e=>F({...form,[k]:e.target.value})}/></label>
 }
 function input(k:keyof typeof empty,label:string){
  return <label>{label}<input className={field} inputMode={k==='name'?'text':'decimal'} maxLength={k==='name'?120:12} value={line[k]} onChange={e=>L({...line,[k]:e.target.value})}/></label>
 }
 const grid='grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';
 const costs=cart.reduce((a,c)=>a+round((c.cost||0)*c.item.quantity),0);
 return <fieldset disabled={busy} className="bg-white rounded-2xl border p-4 space-y-4 text-sm min-w-0 mb-4">
  <h2 className="text-lg font-semibold">WALLDECOR99 · Sales V14</h2>
  <select aria-label="Saved quotations" className={field} value={opened} onChange={e=>{O(e.target.value);M('');E('')}}>
    <option value="">New quotation</option>{saved.map(q=><option key={q.id} value={q.id}>{q.quoteNumber} · {q.customerName} · {money(q.grandTotal)}</option>)}
  </select>
  {show?<div className="space-y-3 break-words">
    <b>{show.projectTitle} · {show.status} · {show.createdAt}</b>
    <p className="whitespace-pre-line">{message138(show)}</p>
    <div className="flex flex-wrap gap-2">
     <button className={primary} onClick={()=>download138(show)}>Download PDF</button>
     <a target="_blank" rel="noopener noreferrer" className={btn} href={'https://wa.me/'+phone138(show.customerPhone)+'?text='+encodeURIComponent(message138(show))}>Open WhatsApp</a>
    </div>
    <p>WhatsApp opens a summary. Attach the downloaded PDF yourself.</p>
    {orders.some(o=>o.id==='ord-'+show.id)?<p>Linked order · {orders.find(o=>o.id==='ord-'+show.id)?.status}</p>:
     show.status==='Approved'?<button className={primary} onClick={()=>convert(show)}>Create confirmed order</button>:<p>Approve this quotation below to create an order.</p>}
    <h3 className="font-semibold">Payment history</h3>
    {payments(show).entries.map((r,i)=><p key={r.id}>{i+1} · {r.date} · {money(r.amount)}</p>)}
    {payments(show).due>0&&show.status!=='Archived'&&<div className="flex flex-wrap gap-2">
     <input className={field} inputMode="decimal" placeholder="Amount received ₹" value={amount} onChange={e=>M(e.target.value)}/>
     <button className={btn} onClick={()=>pay(show)}>Record payment</button>
    </div>}
    <button className={btn} onClick={()=>{O('');E('')}}>Back to editor</button>
  </div>:<>
   <div className={grid}>{customer('name','Customer',120)}{customer('phone','WhatsApp number',32)}{customer('title','Project',160)}{customer('address','Site address',240)}</div>
   <div className="bg-stone-50 p-3 rounded-xl space-y-3">
    <input className={field} value={query} placeholder="Find catalogue name or code" onChange={e=>Q(e.target.value)}/>
    <select className={field} aria-label="Product or service" value={line.id} onChange={e=>{
      const id=e.target.value,p=products.find(x=>x.id===id);A(false);
      L(p?{...empty,id,code:p.code,name:p.name,price:String(p.price),cost:String(details[id]?.landedCost??''),unit:p.unit}:
        {...empty,id,name:id==='labour'?'Labour':id==='transport'?'Transport':'',unit:'per piece'});
    }}>
     <option value="">Custom item</option><option value="labour">Labour</option><option value="transport">Transport</option>
     {matches.map(p=><option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
    </select>
    <div className={grid}>
     {input('name','Item name')}
     <label>Unit<select className={field} disabled={products.some(p=>p.id===line.id)} value={line.unit} onChange={e=>{L({...line,unit:e.target.value as PriceUnit});A(false)}}>
      {['per roll','per panel','per sqft','per piece'].map(v=><option key={v}>{v}</option>)}
     </select></label>
     {input('price','Selling ₹ / unit')}{input('cost','Private cost ₹ / unit')}
    </div>
    {line.unit!=='per piece'&&<label className="block"><input type="checkbox" checked={auto} onChange={e=>A(e.target.checked)}/> Calculate from wall size</label>}
    {auto?<><div className={grid}>
     {input('w','Wall width (ft)')}{input('h','Wall height (ft)')}
     {line.unit!=='per sqft'&&<>{input('width','Usable width (in)')}{input('length','Roll or panel length (ft)')}</>}
     {line.unit==='per roll'&&<>{input('repeat','Straight repeat (in)')}{input('trim','Total trim per drop (in)')}</>}
    </div>
    <p>{estimate?estimate.note+' · Quantity '+estimate.qty:'Check dimensions'} · One wall, full vertical drops. Allow separately for extra waste and offset patterns.</p></>:input('qty','Quantity')}
    <button className={btn} onClick={add}>Add line</button>
   </div>
   {cart.map(({item},i)=><div key={i} className="flex gap-2 items-center justify-between border-b pb-2 break-words">
    <span className="min-w-0">{item.productName} · {item.quantity} × {money(item.unitPrice)} · {money(round(item.unitPrice*item.quantity))}<br/>{item.measurement}</span>
    <button className={btn} onClick={()=>C(cart.filter((_,j)=>j!==i))}>Remove</button>
   </div>)}
   <div className={grid}>{customer('discount','Discount % on all lines')}{customer('gst','GST % after discount')}{customer('advance','Advance received ₹')}</div>
   {problem&&<p>{problem}</p>}
   {summary&&<div className="bg-emerald-50 rounded-xl p-3 space-y-2">
    <p>Subtotal {money(summary.subtotal)} · Discount {money(summary.saving)} · GST {money(summary.gstAmount)}</p>
    <strong>Total {money(summary.grandTotal)} · Balance {Number.isFinite(Number(form.advance))?money(round(summary.grandTotal-Number(form.advance))):'Check advance'}</strong>
    <p>{cart.every(c=>c.cost!==null)?'Private estimated gross profit before GST · '+money(round(summary.subtotal-summary.saving-costs)):'Add all unit costs to estimate profit.'}</p>
    <p>Private costs and profit stay in this editor. Only added lines are saved.</p>
    <button className={primary} onClick={save}>Save quotation</button>
   </div>}
  </>}
  {error&&<p role="alert" className="text-red-800">{error}</p>}
 </fieldset>
}
