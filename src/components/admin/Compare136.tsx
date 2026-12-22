import React,{useState} from 'react';
import type {Product,ProductDraftRecord} from '../../types/index';
import type {AuditActor} from '../../firebase/firestoreService';
import type {Design} from '../../utils/universalDrafts';
import {compareCatalogue,priceChange} from '../../utils/compare136';
import {parseRate} from '../../utils/pricing134';
import {updateMatchedPrices} from '../../firebase/catalogueImportService';

type Props={sync:(p:Product)=>void;read:()=>Design[];products:Product[];drafts:ProductDraftRecord[];actor:AuditActor;refresh:()=>Promise<void>;busy:boolean;toggle:(v:boolean)=>void};
export function Compare136({sync,read,products,drafts,actor,refresh,busy,toggle}:Props){
 const [list,set]=useState<ReturnType<typeof compareCatalogue>>([]);
 const [ids,pick]=useState<string[]>([]),[rate,change]=useState(''),[msg,say]=useState(''),[filter,view]=useState('');
 const selected=list.flatMap(e=>e.product&&ids.includes(e.product.id)?[e.product]:[]);
 const first=selected[0],price=parseRate(rate);
 const eligible=!!price&&selected.length>0&&selected.every(p=>priceChange(p,price));
 function scan(){
   set([]);pick([]);change('');view('');
   try{
     const rows=read();
     set(compareCatalogue(rows,drafts,products));say(rows.length?'Snapshot of selected colours. Compare again after edits.':'Select designs in Upload first.');
   }catch(e){say(e instanceof Error?e.message:'Wait for Upload.')}
 }
 async function update(){
   if(busy||!eligible||!price)return;
   if(!window.confirm('Change LIVE selling prices to ₹'+price+' '+first.unit+'?\n'+selected.map(p=>p.code+' · ₹'+p.price+' → ₹'+price).join('\n')))return;
   toggle(true);say('Updating…');
   try{
     const audited=await updateMatchedPrices(selected,price,actor);
     selected.forEach(p=>sync({...p,...priceChange(p,price)!}));
     set([]);pick([]);change('');
     say('Updated '+selected.length+' live products.'+(audited?'':' Check the audit log.'));
     await refresh().catch(()=>say('Prices saved. Refresh the catalogue.'));
   }catch(e){say(e instanceof Error?e.message:'Check live prices before retrying.')}
   finally{toggle(false)}
 }
 return <details className="border rounded-xl p-3 text-sm bg-white">
  <summary>Compare previous imports · live prices</summary>
  <fieldset disabled={busy} className="space-y-2 pt-3 min-w-0">
   <p>Checks loaded records by store code or PDF filename and supplier SKU. Unmatched colours may already exist. Confirm identity before changing prices.</p>
   <button className="rounded-xl bg-emerald-900 p-3 text-white" onClick={scan}>Compare selected</button>
   <p role="status">{msg}</p>
   {!!list.length&&<>
    <select aria-label="Match status" className="border rounded-xl p-2" value={filter} onChange={e=>{view(e.target.value);pick([]);change('')}}>
     <option value="">All ({list.length})</option>
     {['Live','Previous','Check match','Unmatched','No code'].map(s=><option key={s} value={s}>{s} ({list.filter(x=>x.state===s).length})</option>)}
    </select>
    <div className="max-h-72 overflow-auto">{list.filter(e=>!filter||filter===e.state).map((e,i)=>{
     const p=e.product,checked=!!p&&ids.includes(p.id);
     return <label key={i} className="block border-b py-2 break-words">
      {p&&actor.role==='super_admin'&&<input type="checkbox" disabled={!checked&&(ids.length>=20||!!first&&(first.unit!==p.unit||first.categoryId!==p.categoryId))} checked={checked} onChange={()=>pick(checked?ids.filter(x=>x!==p.id):[...ids,p.id])}/>}
      <strong> {e.state}</strong> · {e.label}
      {p&&<div>{p.code} · {p.name} · ₹{p.price} {p.unit} {p.mrp?' · MRP ₹'+p.mrp:''}</div>}
     </label>;
    })}</div>
    {first&&<><p>Live edits · up to 20 in one category and unit. MRP stays unchanged. Choose a different price within each MRP.</p>
    <input className="border rounded-xl w-full p-2" placeholder="New live price ₹" inputMode="decimal" value={rate} onChange={e=>change(e.target.value)}/>
    <button disabled={!eligible} className="bg-emerald-900 text-white rounded-xl p-3 disabled:opacity-40" onClick={update}>Review live price changes ({ids.length})</button></>}
   </>}
  </fieldset>
 </details>
}
