import React,{useState} from 'react';
import type {Product,ProductPrivateDetail as Detail,ImportJobRecord,ProductDraftRecord,SupplierRecord,PriceHistoryRecord} from '../../types/index';
import type {AuditActor} from '../../firebase/firestoreService';
import {save137,type Line137} from '../../firebase/supplier137';
import {readStock,stockOptions,quote,versions} from '../../utils/supplier137';
import {priceChange} from '../../utils/compare136';
type Props={actor:AuditActor;suppliers:SupplierRecord[];products:Product[];details:Record<string,Detail>;jobs:ImportJobRecord[];drafts:ProductDraftRecord[];history:PriceHistoryRecord[];sync:(p:Product)=>void;refresh:()=>Promise<void>;saved:(d:Detail[])=>void};
const field='border rounded-xl px-3 py-2 min-w-0 max-w-full bg-white text-sm';
export function Supplier137({actor,suppliers,products,details,jobs,drafts,history,sync,refresh,saved}:Props){
 const [id,choose]=useState(''),[find,search]=useState(''),[lines,set]=useState<Line137[]>([]);
 const [busy,lock]=useState(false),[msg,tell]=useState(''),[margin,rule]=useState('');
 const supplier=suppliers.find(s=>s.id===id);
 if(actor.role!=='super_admin')return null;
 const groups=versions(jobs,id);
 const linked=new Set(jobs.filter(j=>j.supplierId===id).map(j=>j.id));
 const codes=new Set(drafts.filter(d=>d.status==='published'&&d.importJobId&&linked.has(d.importJobId)&&d.code).map(d=>d.code.toLowerCase()));
 const query=find.trim().toLowerCase();
 const matches=products.filter(p=>{
  if(!p.published)return false;
  const d=details[p.id];
  if(d?.supplierId&&d.supplierId!==id)return false;
  return query?[p.code,p.name,d?.supplierSku].some(x=>x?.toLowerCase().includes(query)):d?.supplierId===id||codes.has(p.code.toLowerCase());
 });
 const valid=lines.length>0&&lines.every(l=>quote(l.cost,l.margin,l.before));
 const canPublish=valid&&lines.every(l=>priceChange(l.p,quote(l.cost,l.margin,l.before)!.price));
 function edit(i:number,delta:Partial<Line137>){set(lines.map((x,j)=>j===i?{...x,...delta}:x))}
 async function submit(live:boolean){
  if(!supplier||busy||!valid||live&&!canPublish)return;
  const summary=lines.map(l=>l.p.code+' · '+l.p.unit+' · ₹'+l.p.price+' → ₹'+quote(l.cost,l.margin,l.before)!.price).join('\n');
  if(!window.confirm(supplier.supplierName+'\n'+(live?'Update these LIVE prices and private records?\n'+summary:'Save '+lines.length+' private supplier links, costs and stock? Customer prices stay unchanged.')))return;
  lock(true);tell('Saving…');
  try{
    const result=await save137(supplier,lines,actor,live);
    saved(result.map(r=>r.detail));if(live)result.forEach(r=>sync(r.product));
    set([]);rule('');tell(result.length+(live?' live prices updated.':' private records saved.'));
    await refresh();
  }catch(e){tell(e instanceof Error?e.message:'Check records before retrying.')}
  finally{lock(false)}
 }
 return <fieldset disabled={busy} className="rounded-2xl bg-white p-4 border space-y-3 min-w-0 mb-4 text-sm">
  <h2 className="font-semibold text-lg">Supplier catalogues &amp; prices · V13.7</h2>
  <p>Private · Super Admin only. Add a supplier in the directory below.</p>
  <select aria-label="Supplier library" className={field+' w-full'} value={id} onChange={e=>{choose(e.target.value);set([]);rule('');search('');tell('')}}>
    <option value="">Choose supplier</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.supplierName} · {s.city}</option>)}
  </select>
  {supplier&&<>
   <details><summary>Catalogue history ({groups.length})</summary>
    <p>Recent linked import batches grouped by filename. Multi-file imports share a batch.</p>
    {groups.map(([name,list])=><div className="border-t py-2 break-words" key={name}><b>{name}</b>{list.map(j=><p key={j.id}>{j.createdAt} · {j.status} · {j.createdCount} created · {j.id}</p>)}</div>)}
   </details>
   <details><summary>Previous live revisions</summary>
    {history.filter(h=>h.ruleSummary==='Supplier revision · '+id).map(h=><p key={h.id}>{h.createdAt} · {h.productCode} · ₹{h.oldPrice} → ₹{h.newPrice} {h.rolledBack?' · rolled back':''}</p>)}
   </details>
   {supplier.status==='active'?<>
    <input className={field+' w-full'} placeholder="Search name or SKU to link a product" value={find} onChange={e=>search(e.target.value)}/>
    <p>{matches.length} {query?'matches':'linked or imported products'} · select up to 10. Check supplier links before saving.</p>
    <div className="max-h-56 overflow-auto">{matches.slice(0,60).map(p=>{
     const d=details[p.id],checked=lines.some(l=>l.p.id===p.id);
     return <label key={p.id} className="block py-2 border-b break-words"><input type="checkbox" disabled={!checked&&lines.length>=10} checked={checked} onChange={()=>set(checked?lines.filter(l=>l.p.id!==p.id):[...lines,{p,before:d,cost:String(d?.purchasePrice||''),margin:String(d?.grossMarginPercent??''),stock:readStock(d?.internalNotes)}])}/> {p.code} · {p.name} · {readStock(d?.internalNotes)} · ₹{p.price} {p.unit} {!d?.supplierId&&' · Link to '+supplier.supplierName+(d?.supplierName?' (was '+d.supplierName+')':'')}</label>
    })}</div>
    {matches.length>60&&<p>Showing 60. Narrow your search.</p>}
    {!!lines.length&&<>
     <div className="flex flex-wrap gap-2"><input className={field} placeholder="Gross margin %" inputMode="decimal" value={margin} onChange={e=>rule(e.target.value)}/>
      <button className={field} disabled={!quote('1',margin)} onClick={()=>set(lines.map(l=>({...l,margin})))}>Apply margin to selected</button></div>
     {lines.map((l,i)=>{
       const q=quote(l.cost,l.margin,l.before);
       return <div key={l.p.id} className="bg-stone-50 rounded-xl p-3 space-y-2">
        <b>{l.p.code} · {l.p.name} · {l.p.unit}</b>
        <p>Previous purchase ₹{l.before?.purchasePrice??'—'} · selling ₹{l.p.price}</p>
        <div className="flex flex-wrap gap-2">
         <label>Purchase ₹ <input className={field+' w-28'} inputMode="decimal" value={l.cost} onChange={e=>edit(i,{cost:e.target.value})}/></label>
         <label>Margin % <input className={field+' w-24'} inputMode="decimal" value={l.margin} onChange={e=>edit(i,{margin:e.target.value})}/></label>
         <select className={field} aria-label={'Stock '+l.p.code} value={l.stock} onChange={e=>edit(i,{stock:e.target.value})}>{stockOptions.map(s=><option key={s}>{s}</option>)}</select>
        </div>
        {q?<p>Landed ₹{q.landed} · suggested ₹{q.price} · gross profit ₹{q.profit} {!priceChange(l.p,q.price)&&' · unchanged or outside price limits, check MRP'}</p>:<p>Enter purchase cost and margin (0–99.9%).</p>}
       </div>
     })}
     <p>Stock is manual and private. Existing extra costs are included. Saving privately does not change store prices.</p>
     <div className="flex gap-2 flex-wrap"><button className={field} disabled={!valid} onClick={()=>submit(false)}>Save private details</button>
      <button className="rounded-xl bg-emerald-900 text-white px-3 py-2 disabled:opacity-40" disabled={!canPublish} onClick={()=>submit(true)}>Review live revision ({lines.length})</button></div>
    </>}
   </>:<p>Inactive supplier · read only</p>}
  </>}
  <p role="status">{msg}</p>
 </fieldset>
}
