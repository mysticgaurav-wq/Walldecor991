import React,{useState} from 'react';
import {retail,searchSnippet} from '../../utils/listing135';
import type {ProductDraftRecord as Draft} from '../../types/index';
import {ProtectedStorageImage} from './ProtectedStorageImage';

export function Margin({unit,apply}:{unit:string;apply:(price:string)=>void}){
 const [cost,setCost]=useState(''),[margin,setMargin]=useState('');
 const result=retail(cost,margin);
 return <details className="bg-white rounded-xl p-3">
  <summary>Calculate from cost · {unit}</summary>
  <div className="flex gap-2 flex-wrap py-2">
   <input className="border rounded-lg p-2 w-32" placeholder="Unit cost ₹" inputMode="decimal" value={cost} onChange={e=>setCost(e.target.value)}/>
   <input className="border rounded-lg p-2 w-32" placeholder="Margin %" inputMode="decimal" value={margin} onChange={e=>setMargin(e.target.value)}/>
  </div>
  <p>Gross margin on selling price · cost stays on this screen.</p>
  {result?<button className="mt-2 rounded-lg p-2 bg-emerald-900 text-white" onClick={()=>apply(String(result.price))}>Use ₹{result.price} · profit ₹{result.profit}</button>:<p>Enter a positive cost and margin from 0 to 99.99%.</p>}
 </details>
}
export function CustomerCard({d}:{d:Draft}){
 const [open,toggle]=useState(false);
 const snippet=searchSnippet(d.name,d.description);
 return <details onToggle={e=>toggle(e.currentTarget.open)} className="w-full text-sm">
  <summary className="cursor-pointer text-emerald-900 font-semibold">Customer preview</summary>
  {open&&<section className="mx-auto max-w-sm rounded-2xl border bg-white p-3 mt-2 space-y-2 break-words">
   <div className="text-xs tracking-widest">WALLDECOR99</div>
   <ProtectedStorageImage src={d.mainImage} alt={d.name} className="w-full h-48 object-contain rounded-xl"/>
   <h3 className="text-lg font-semibold">{d.name}</h3>
   <p>{[d.color,d.dimensions,d.material].filter(Boolean).join(' · ')}</p>
   <strong>{d.sellingPrice?'₹'+d.sellingPrice+' '+d.unit:'Price pending'}</strong>
   <p>{d.description||d.name+' curated for WALLDECOR99 interiors.'}</p>
   {d.mediaGallery?.lifestyle&&<ProtectedStorageImage src={d.mediaGallery.lifestyle} alt="Room preview" className="w-full h-36 object-contain rounded-lg"/>}
   <div className="border-t pt-2 text-xs">Search preview</div>
   <div className="text-blue-800">{snippet.title}</div><p>{snippet.summary}</p>
  </section>}
 </details>
}
