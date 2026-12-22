import {reviewCategory} from '../../utils/reviewCategories';
import {Compare136} from './Compare136';
import {listing,repeatedPhotos,supplierGroups} from '../../utils/listing135';
import {Margin,CustomerCard} from './Listing135';
import {fillMissingRate} from '../../firebase/catalogueImportService';
import {parseRate,missingRate,priceGroups} from '../../utils/pricing134';
import { parsePdfPageViaServer, type GeminiPageParseResult } from '../../services/geminiPdfClient';
import React, { useRef, useState } from 'react';
import type { Category } from '../../types/index';
import type { AuditActor } from '../../firebase/firestoreService';
import { runChunkedDraftImport } from '../../firebase/catalogueImportService';
import { uploadPrivateDraftImagePair } from '../../firebase/storageService';
import { makeDrafts, validateDesigns, type Design, type Mapping } from '../../utils/universalDrafts';

type Props = {
  directory?:import("../../types/index").SupplierRecord[];
  categories: Category[];
  codes: string[];
  drafts:DraftRow[]; products:LiveProduct[]; onPublished:(product:LiveProduct)=>void;
  actor: AuditActor;
  refresh: () => Promise<void>;
  open: (tab: 'draft-products' | 'import-history' | 'excel-csv') => void;
};

const control = 'rounded-xl border border-stone-300 px-3 py-2 bg-white text-sm disabled:opacity-50';
const primary = 'rounded-xl bg-emerald-900 text-white px-4 py-2 text-sm disabled:opacity-50';

import {ProtectedStorageImage} from './ProtectedStorageImage';
import {publishDraftToProductInFirestore,saveProductDraftInFirestore} from '../../firebase/catalogueImportService';
import {groupDrafts,checkBatch,unitFor,findPriorDrafts} from '../../utils/review131';
import type {ProductDraftRecord as DraftRow, Product as LiveProduct} from '../../types/index';

import {auth,FIREBASE_META} from '../../firebase/config';
import {makeQueue,verifyPair,recoveryStatus,type Checkpoint,type UploadPlan} from '../../utils/uploadRecovery133';
type StudioWindow=Window & {
  readV12:(selected:boolean)=>Design[];
  defaults131:()=>{price:number;dimensions:string;brand:string;material:string};
};

export function UniversalImporter({directory=[],categories,codes,actor,refresh,open,products,drafts,onPublished}: Props){
 const [vendor,assignVendor]=useState('');
 const frame=useRef<HTMLIFrameElement>(null);
 const lock=useRef(false);
 const [busy,setBusy]=useState(false);
 const [status,setStatus]=useState('');
 const [error,setError]=useState('');
 const [batch,setBatch]=useState<DraftRow[]|null>(null);
 const [chosen,select]=useState<string[]>([]);
 const [issuesOnly,filter]=useState(false);
 const [confirmed,confirmRights]=useState(false);
 const [assigned,assign]=useState<Record<string,string>>({});
 const [missing,ask]=useState<string[]>([]);
 const [attempted,markAttempt]=useState(false);
 const [session,restart]=useState(0);
 const [editing,edit]=useState('');
 const area=useRef<HTMLElement>(null);
 React.useEffect(()=>{
   if(!busy)return;
   const guard=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''};
   window.addEventListener('beforeunload',guard);
   return ()=>window.removeEventListener('beforeunload',guard);
 },[busy]);
 const [form,fill]=useState({name:'',description:'',price:'',code:'',dimensions:''});
 const readyRows=(batch||[]).filter(d=>d.status==='draft');
 const issues=checkBatch(readyRows,products.map(p=>p.code));
 const flagged=readyRows.filter(d=>d.validationFlags?.includes('Review extraction')||!d.supplierSku);
 const attention=new Set([...issues.keys(),...flagged.map(d=>d.id)]);
 const eligible=readyRows.filter(d=>!issues.has(d.id));
 const targets=eligible.filter(d=>chosen.includes(d.id));
 const [onlyMissing,showMissing]=useState(false);
 const [rates,setRates]=useState<Record<string,string>>({});
 const unpriced=readyRows.filter(missingRate);
 const [suppliers,setSuppliers]=useState(new Map<string,string>());
 const buckets=supplierGroups(priceGroups(unpriced),suppliers);
 const groups=groupDrafts(readyRows);
 async function applyRate(rows:DraftRow[],price:number,label:string){
   if(lock.current||editing||!window.confirm('Save ₹'+price+' '+label+' for '+rows.length+' unpriced colours? Existing prices stay unchanged. Nothing will be published.'))return;
   start();select([]);let count=0;
   try{
     for(const d of rows){
       sameUser();
       setStatus('Saving prices · '+(count+1)+' / '+rows.length);
       const updated=await fillMissingRate(d,price);
       setBatch(prev=>prev?.map(x=>x.id===d.id?updated:x)||null);
       count++;
     }
     setStatus(count+' prices saved. Verify colours before selecting.');
   }catch(e){setStatus(count+' prices confirmed. Stopped before continuing.');setError(warn(e))}
   finally{setRates({});finish();void refresh();top()}
 }
 const [search136,searchFor]=useState('');
 const [limit136,expand]=useState(8);
 const visible136=groups.map(g=>g.filter(d=>(onlyMissing?missingRate(d):!issuesOnly||attention.has(d.id))&&
   [d.name,d.color,d.supplierSku,d.code,d.subcategory].some(v=>v?.toLowerCase().includes(search136.trim().toLowerCase())))).filter(g=>g.length);
 const working=React.useRef<()=>void>(()=>{});
 const warn=(e:unknown)=>e instanceof Error?e.message:'Please try again.';
 function top(){area.current?.scrollIntoView({block:'start'})}
 function start(){lock.current=true;setBusy(true);setError('');setStatus('');confirmRights(false)}
 function finish(){lock.current=false;setBusy(false)}
 function showBatch(rows:DraftRow[]|null){
   searchFor('');expand(8);setSuppliers(new Map());setRates({});showMissing(false);setBatch(rows);select([]);filter(false);confirmRights(false);edit('');top();
 }
 function reset(){
   if(busy)return;
   assignVendor('');showBatch(null);restart(n=>n+1);assign({});ask([]);markAttempt(false);setError('');setStatus('');
 }
 const queue=React.useMemo(()=>makeQueue(JSON.stringify([FIREBASE_META.projectId,FIREBASE_META.firestoreDatabaseId,actor.uid])),[actor.uid]);
 const [checkpoint,setCheckpoint]=useState<Checkpoint>();
 const [recoverable,allowRecovery]=useState(false);
 const [available,allowLocal]=useState(false);
 const [loading,checking]=useState(true);
 React.useEffect(()=>{
   let alive=true;
   async function load(){
     try{
       if(!window.indexedDB||!navigator.locks)return;
       const pending=await queue.current();
       if(alive){allowLocal(true);setCheckpoint(pending)}
     }catch{if(alive)allowLocal(false)}
     finally{if(alive)checking(false)}
   }
   void load();
   return ()=>{alive=false};
 },[queue]);
 function sameUser(){
   if(auth.currentUser?.uid!==actor.uid)throw Error('Sign back in with the original account.');
 }
 async function forget(){
   if(lock.current||!checkpoint||!window.confirm('Remove this local recovery copy? Firebase records will stay unchanged.'))return;
   start();
   try{
     await queue.exclusive(async()=>{
       if((await queue.current())?.batchId===checkpoint.batchId)await queue.clear();
       setCheckpoint(await queue.current());markAttempt(false);
     });
   }catch(e){setError(warn(e))}finally{finish()}
 }
 async function transfer(job:Checkpoint,plan:UploadPlan,persist:boolean){
   sameUser();
   const {rows,mapping,defaults}=plan;
   const selectedSupplier=directory.find(s=>s.id===plan.supplierId&&s.status==='active');
   if(plan.supplierId&&(!selectedSupplier||actor.role!=='super_admin'))throw Error('Supplier unavailable. Check the directory before resuming.');
   validateDesigns(rows,codes);
   if(!rows.every(row=>categories.some(c=>c.id===mapping[row.label]?.id)))throw Error('The category changed. Check the import before retrying.');
   const {batchId}=job;
   let i=0;
   const data=await makeDrafts(rows,mapping,true,async image=>{
     sameUser();
     const index=++i;
     const existing=job.done[index-1];
     if(existing){
       if(!verifyPair(existing,batchId,index))throw Error('Invalid saved photo reference.');
       return existing;
     }
     setStatus('Saving private photo '+index+'…');
     const {mainImageRef,thumbnailRef}=await uploadPrivateDraftImagePair('wd12-'+batchId+'-'+index,new File([image],'photo.'+image.type.split('/')[1],{type:image.type}));
     const pair={mainImageRef,thumbnailRef};
     if(persist){
       sameUser();job.done.push(pair);await queue.record(job);
     }
     return pair;
   },batchId);
   sameUser();
   if(persist)await queue.record({...job,phase:'committing'});
   markAttempt(true);
   const result=await runChunkedDraftImport({actor,supplierId:plan.supplierId,jobType:data.every(d=>d.sourceType==='images')?'images':'pdf',fileName:'V14 · '+rows[0].file.slice(0,100)+(new Set(rows.map(r=>r.file)).size>1?' + more':''),
     drafts:data.map(d=>({...d,brand:defaults.brand||undefined,dimensions:defaults.dimensions||undefined,material:defaults.material||undefined})),
     onProgress:p=>setStatus('Saving '+p.processed+' / '+data.length)});
   if(result.job.failedCount||result.savedDrafts.length!==data.length)throw Error('Some rows were not saved.');
   showBatch(result.savedDrafts);setCheckpoint(undefined);
   const byDesign=new Map(rows.map((r,i)=>['WD12-'+batchId+'-'+(i+1),r.supplier||selectedSupplier?.supplierName||'']));
   setSuppliers(new Map(result.savedDrafts.map(d=>[d.id,byDesign.get(d.collection||'')||''])));
   setStatus(result.savedDrafts.length+' private drafts saved. Check photos, codes and prices before publishing.');
   if(persist)try{await queue.clear()}catch{setError('Drafts saved. Remove the local history marker next time.')}
   void refresh();
 }
 async function resume(){
   if(lock.current||!checkpoint)return;
   start();top();
   try{
     await queue.exclusive(async()=>{
       const job=await queue.current();
       if(!job||job.batchId!==checkpoint.batchId||recoveryStatus(job)!=='resume')throw Error('Recovery has changed. Check Import History.');
       const plan=await queue.plan();
       if(!plan)throw Error('Recovery data missing. Check Import History.');
       await transfer(job,plan,true);
     });
   }catch(e){setStatus('');setError(warn(e));setCheckpoint(await queue.current().catch(()=>checkpoint));void refresh()}
   finally{finish()}
 }
 async function review(){
   if(lock.current||batch||attempted)return;
   start();top();

   try{
     const engine=frame.current?.contentWindow as StudioWindow|null;
     if(!engine?.defaults131)throw Error('Wait for the scanner to load.');
     const defaults=engine.defaults131();
     const rows=engine.readV12(true);
     validateDesigns(rows,codes);
     setStatus('Checking selected colour photos…');
     const repeats=await repeatedPhotos(rows);
     setStatus('');
     if(repeats.length&&!window.confirm(repeats.length+' identical colour photos found.\n'+repeats.slice(0,6).join('\n')+'\nContinue with all copies? Cancel to review.'))return;
     const possible=findPriorDrafts(rows,drafts);
     if(possible.length&&!window.confirm(possible.length+' colour codes already occur in this file or an earlier import of the same filename. Create additional private drafts anyway? Cancel to change selection.'))return;
     if(defaults.price&&new Set(rows.map(r=>r.label)).size>1)throw Error('Select one category at a time for a common price.');
     const mapping:Mapping={};
     for(const row of rows){
       const id=assigned[row.label]||row.category;
       const category=categories.find(c=>c.id===id||c.slug===id||c.name.toLowerCase()===row.label.toLowerCase());
       mapping[row.label]={id:category?.id||'',unit:unitFor(row.label)};
       if(!row.price&&!row.resetPrice)row.price=defaults.price;
     }
     const missingLabels=Object.keys(mapping).filter(k=>!mapping[k].id);
     ask(missingLabels);
     if(missingLabels.length)return;
     const job:Checkpoint={batchId:crypto.randomUUID().slice(0,12),created:Date.now(),designs:rows.length,done:[],phase:'photos'};
     const supplier=directory.find(s=>s.id===vendor&&s.status==='active');
     if(vendor&&(!supplier||rows.some(r=>r.supplier&&r.supplier.trim().toLowerCase()!==supplier.supplierName.trim().toLowerCase())))throw Error('Mixed supplier names. Check the batch supplier or leave it unlinked.');
     const plan={rows,mapping,defaults,supplierId:vendor||undefined};
     if(recoverable){
       await queue.exclusive(async()=>{
         sameUser();await queue.begin(job,plan);await transfer(job,plan,true);
       });
     }else await transfer(job,plan,false);
   }catch(e){
     setStatus('');
     if(recoverable)setCheckpoint(await queue.current().catch(()=>undefined));
     setError(warn(e)+' Check Import History if a write was interrupted.');
     void refresh();
   }finally{finish()}
 }
 working.current=review;
 function attach(){
   const w=frame.current?.contentWindow;
   if(!w)return;
   (w as Window & {wdUser132?:string}).wdUser132=actor.uid;
   w.dispatchEvent(new Event('wd-user-ready'));
   w.addEventListener('wd-review',()=>working.current());
 }
 async function saveRow(d:DraftRow){
   if(lock.current)return;
   const price=Number(form.price),code=form.code.trim().toUpperCase();
   if(!(price>0&&price<=10000000)||!form.name.trim())return setError('Enter a name and positive selling price.');
   if(code&&[...products,...drafts,...readyRows].some(x=>x.id!==d.id&&x.code?.trim().toUpperCase()===code))return setError('Store code in use.');
   start();
   try{
     const updated=await saveProductDraftInFirestore({...d,code,description:form.description.trim()||d.description,name:form.name.trim(),dimensions:form.dimensions.trim()||d.dimensions,sellingPrice:price,
       validationFlags:d.validationFlags?.filter(v=>v!=='Set selling price')},actor);
     setBatch(prev=>prev?.map(x=>x.id===d.id?updated:x)||null);
     select(ids=>ids.filter(x=>x!==d.id));edit('');void refresh();
   }catch(e){setError(warn(e))}finally{finish()}
 }
 async function publish(){
   if(lock.current||!confirmed||editing||!targets.length)return;
   if(!window.confirm('Publish '+targets.length+' colour products to the live catalogue?'))return;
   start();top();
   const known=products.slice(),failures:string[]=[];
   let count=0;
   try{
    for(const d of targets){
      setStatus('Publishing '+(count+failures.length+1)+' / '+targets.length);
      try{
        const product=await publishDraftToProductInFirestore(d,actor,known,true);
        known.push(product);count++;
        setBatch(prev=>prev?.filter(x=>x.id!==d.id)||[]);
        onPublished(product);
      }catch(e){failures.push(d.name+' · '+warn(e))}
    }
    select([]);filter(false);setStatus(count+' published. Other drafts remain private.');
    if(failures.length)setError(failures.length+' failed. Check live products before retrying. '+failures[0]);
    void refresh();
   }finally{finish()}
 }
 const recent=[...new Set(drafts.filter(d=>d.status==='draft'&&(d.sourceType==='pdf'||d.sourceType==='images')&&d.sourceCatalogueName?.startsWith('WD12-')&&d.importJobId).map(d=>d.importJobId!))];
 return <section ref={area} className="space-y-3 text-stone-800">
   <ol className="flex text-sm gap-2 rounded-2xl bg-white p-2 border border-stone-200">
    {['Upload','Review','Publish'].map((s,i)=><li key={s} className={'flex-1 text-center py-3 rounded-xl '+(i===(!batch?0:confirmed||!readyRows.length?2:1)?'bg-emerald-900 text-white':'text-stone-600')}>{i+1} · {s}</li>)}
   </ol>
   {status&&<p role="status" className="text-sm text-emerald-900">{status}</p>}
   {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
   {!batch&&checkpoint&&<div className="rounded-2xl bg-white border border-stone-200 p-4 space-y-3">
     <h3 className="font-semibold">Previous upload · {checkpoint.designs} designs</h3>
     <p className="text-sm">{checkpoint.done.length} photo pairs saved · {new Date(checkpoint.created).toLocaleString()}</p>
     {recoveryStatus(checkpoint)==='resume'?
       <button className={primary} disabled={busy} onClick={resume}>Resume upload</button>:
       <p>{checkpoint.phase==='committing'?'Drafts may already be saved. Check Import History before starting again.':'The 24-hour recovery window ended. Clear the saved copy to restart.'}</p>}
     <button className={control} disabled={busy} onClick={()=>open('import-history')}>Import History</button>
     <button className={control} disabled={busy} onClick={forget}>Clear local copy</button>
   </div>}
   {!batch&&!checkpoint&&!loading&&!attempted&&<>
     {available?<label className="flex items-start gap-2 text-xs text-stone-600">
       <input type="checkbox" checked={recoverable} disabled={busy} onChange={e=>allowRecovery(e.target.checked)}/>
       <span>Resume interrupted uploads on this trusted device. Review stores selected photos and details locally until the draft write starts or you clear them. Resume within 24 hours.</span>
     </label>:<p className="text-xs">Recovery unavailable here. Keep this tab open during upload.</p>}

     {missing.length>0&&<div className="space-y-2">
       {missing.map(label=><label key={label} className="block">{label} · choose store category
        <select className={control} value={assigned[label]||''} onChange={e=>assign({...assigned,[label]:e.target.value})}>
         <option value="">Choose…</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>)}
       <button className={primary} disabled={busy||missing.some(x=>!assigned[x])} onClick={review}>Review</button>
     </div>}
     {actor.role==='super_admin'&&directory.length>0&&<label className="block text-sm">Supplier for this batch
      <select className={control+' w-full'} value={vendor} disabled={busy} onChange={e=>assignVendor(e.target.value)}>
       <option value="">No directory link</option>
       {directory.filter(s=>s.status==='active').map(s=><option key={s.id} value={s.id}>{s.supplierName} · {s.city}</option>)}
      </select></label>}
     <Compare136 sync={onPublished} products={products} drafts={drafts} actor={actor} busy={busy} refresh={refresh} toggle={v=>{lock.current=v;setBusy(v)}} read={()=>(frame.current!.contentWindow as StudioWindow).readV12(true)}/>
     <iframe key={session} ref={frame} onLoad={attach} inert={busy} title="Upload and check designs" className="w-full h-[76vh] rounded-2xl border border-stone-200" src="/importer-v12/index.html" />
     <details><summary>Advanced · Gemini review and previous imports</summary>
       <HybridReview frame={frame} disabled={busy}/>
       {recent.map(id=><button key={id} className={control} disabled={busy} onClick={()=>showBatch(drafts.filter(d=>d.importJobId===id&&d.status==='draft'))}>Resume {drafts.find(d=>d.importJobId===id)?.sourceCatalogueName?.slice(5)} · {id}</button>)}
       <button disabled={busy} className={control} onClick={()=>{if(window.confirm('Open spreadsheet importer? Unsaved scans on this screen will close.'))open('excel-csv')}}>Excel / CSV import</button>
       <button disabled={busy} className={control} onClick={()=>open('draft-products')}>All drafts</button>
       <button disabled={busy} className={control} onClick={()=>open('import-history')}>Import history</button>
     </details>
   </>}
   {attempted&&!batch&&!checkpoint&&<button className={control} onClick={()=>open('import-history')}>Check Import History</button>}
   {batch&&readyRows.length>0&&<fieldset disabled={busy} className="space-y-4 min-w-0">
    <h2 className="text-xl font-semibold">{groups.length} designs · {readyRows.length} colours</h2>
    <p className="text-sm">{issues.size} blocked · {eligible.length} eligible for selection. Verify flagged colours before confirming.</p>
    {(unpriced.length>0||onlyMissing)&&<section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-3">
     <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{unpriced.length} missing prices</strong>
      <button className={control} disabled={!!editing} onClick={()=>{showMissing(!onlyMissing);filter(false);select([]);confirmRights(false)}}>{onlyMissing?'Back to all colours':'Show unpriced only'}</button>
     </div>
     {unpriced.length>0&&!suppliers.size&&<p className="text-sm text-amber-900">Reopened batch · supplier labels are unavailable. Check each group for mixed suppliers before filling prices.</p>}
     {buckets.map(rows=>{
       const d=rows[0],key=d.id,label=[d.unit,categories.find(c=>c.id===d.categoryId)?.name||d.categoryId,suppliers.get(d.id)||"Supplier not set",d.brand,d.sourceType==='images'?'Uploaded photos':d.sourceCatalogueName].filter(Boolean).join(' · ');
       const price=parseRate(rates[key]||'');
       return <div key={key} className="space-y-2 text-sm break-words">
         <p>{rows.length} {rows.length===1?'colour':'colours'} · {label}</p>
         <details><summary>Preview affected colours ({rows.length})</summary>
           <ul className="max-h-48 overflow-auto">{rows.map(r=><li className="py-1" key={r.id}>{[r.name,r.color,r.supplierSku,r.dimensions].filter(Boolean).join(' · ')}</li>)}</ul>
         </details>
         <div className="flex flex-wrap gap-2">
           {actor.role==='super_admin'&&<div className="w-full"><Margin unit={d.unit||''} apply={v=>{setRates({...rates,[key]:v});confirmRights(false)}}/></div>}
           <input className={control+' w-36'} disabled={!!editing} aria-label={'Selling price '+label} inputMode="decimal" placeholder="₹ Selling price" value={rates[key]||''} onChange={e=>{setRates({...rates,[key]:e.target.value});confirmRights(false)}}/>
           <button className={primary} disabled={!!editing||!price} onClick={()=>price&&applyRate(rows,price,label)}>Fill missing ({rows.length})</button>
         </div>
         {rates[key]&&!price&&<p>Enter ₹0.01 to ₹1,00,00,000 with up to two decimal places.</p>}
       </div>
     })}
     {unpriced.length>0&&<p className="text-xs">Only empty or zero prices in this batch will change. Existing positive prices stay unchanged.</p>}
    </section>}
    <div className="flex flex-wrap items-center gap-2">
     <button className={control} disabled={!!editing} onClick={()=>{showMissing(false);filter(!issuesOnly);select([]);confirmRights(false)}}>{issuesOnly?'Show all':'Check details ('+attention.size+')'}</button>
     {!search136&&!onlyMissing&&!issuesOnly&&<button className={control} disabled={!!editing||!eligible.length} onClick={()=>{select(targets.length===eligible.length?[]:eligible.map(d=>d.id));confirmRights(false)}}>{targets.length===eligible.length&&eligible.length?'Clear selection':'Select all eligible colours ('+eligible.length+')'}</button>}
    </div>
    <input className={control+' w-full'} placeholder="Find colour, SKU or pattern" disabled={!!editing} value={search136} onChange={e=>{searchFor(e.target.value);expand(8);select([]);confirmRights(false)}}/>
    <p className="text-xs">{visible136.length} matching designs · showing {Math.min(limit136,visible136.length)}</p>
    {visible136.slice(0,limit136).map(group=>{
     const rows=group.filter(d=>onlyMissing?missingRate(d):!issuesOnly||attention.has(d.id)),main=group[0];
     if(!rows.length)return null;
     return <article key={main.collection||main.id} className="rounded-2xl bg-white p-4 space-y-3 border border-stone-200">
      <div className="flex flex-wrap gap-3 items-center">
       <div className="flex-1 min-w-32 break-words"><h3 className="font-semibold">{main.name}</h3><p className="text-xs">{group.length} {group.length===1?'colour':'colours'} · {main.unit}{main.dimensions?' · '+main.dimensions:''}</p></div>
       {[main.mediaGallery?.lifestyle,main.mediaGallery?.preview].map((src,i)=>src&&<ProtectedStorageImage key={i} src={src} alt={'Room '+(i+1)} className="w-24 h-20 object-contain rounded-lg"/>)}
      </div>
      {rows.map(d=><div className="flex flex-wrap gap-3 items-center border-t border-stone-100 pt-3" key={d.id}>
        <input aria-label={'Select '+d.name} type="checkbox" checked={chosen.includes(d.id)} disabled={!!editing||issues.has(d.id)} onChange={e=>{select(e.target.checked?[...chosen,d.id]:chosen.filter(id=>id!==d.id));confirmRights(false)}}/>
        <ProtectedStorageImage src={d.mainImage} alt={d.name} className="w-16 h-20 object-contain rounded-lg"/>
        <div className="flex-1 min-w-28 text-sm break-words"><b>{d.color||d.name}</b><p>{d.supplierSku||'Check supplier code'} · {d.code||'Auto SKU'}</p>
        {d.sellingPrice&&d.sellingPrice>0?<span>₹{d.sellingPrice}</span>:null}
        {issues.has(d.id)&&<p className="text-red-800">{issues.get(d.id)}</p>}
        {d.validationFlags?.includes('Review extraction')&&<p className="text-amber-800">Check crop and colour</p>}</div>
        {editing===d.id?<div className="w-full space-y-2">
         {(['name','price','code','dimensions'] as const).map((k,i)=><label key={k} className="block text-sm">{['Product name','Selling price ₹','Store code · optional','Size'][i]}
         <input type={k==='price'?'number':'text'} className={control+' w-full'} maxLength={k==='code'?40:115} value={form[k]} onChange={e=>fill({...form,[k]:e.target.value})}/></label>)}
         <label className="block text-sm">Customer description
          <textarea className={control+' w-full'} maxLength={2000} value={form.description} onChange={e=>fill({...form,description:e.target.value})}/>
         </label>
         <p className="text-xs">Review Gemini text from Smart Review or use a local suggestion. Leaving this blank retains the existing description.</p>
         <button className={control} onClick={()=>{
           const idea=listing(d,categories.find(c=>c.id===d.categoryId)?.name||'');
           fill({...form,name:idea.name||form.name,description:form.description||idea.description});
         }}>Suggest name &amp; fill blank description</button>
         <button className={primary} onClick={()=>saveRow(d)}>Apply changes</button> <button className={control} onClick={()=>edit('')}>Cancel</button>
         {error&&<p className="text-red-800">{error}</p>}
        </div>:<button className={control} disabled={!!editing} onClick={()=>{edit(d.id);confirmRights(false);setError('');fill({name:d.name,description:d.description||'',price:String(d.sellingPrice||''),code:d.code||'',dimensions:d.dimensions||''})}}>Edit</button>}
        <CustomerCard d={editing===d.id?{...d,name:form.name,description:form.description||d.description,dimensions:form.dimensions,sellingPrice:parseRate(form.price)}:d}/>
      </div>)}
     </article>
    })}
    {visible136.length>limit136&&<button className={control} onClick={()=>expand(n=>n+8)}>Show more designs</button>}
    {issuesOnly&&!attention.size&&<button className={primary} disabled={!!editing} onClick={()=>filter(false)}>All fixed · Show designs</button>}
    {!onlyMissing&&!issuesOnly&&<div className="sticky bottom-0 rounded-xl bg-white shadow-lg p-3 space-y-2 border border-stone-200">
      <label className="block text-sm"><input type="checkbox" disabled={!targets.length||!!editing} checked={confirmed} onChange={e=>confirmRights(e.target.checked)}/> I verified the selected photos, codes and prices and have permission to publish them.</label>
      <button className={primary+' w-full'} disabled={!targets.length||!confirmed||!!editing} onClick={publish}>Publish selected ({targets.length})</button>
    </div>}
   </fieldset>}
   {(batch||attempted)&&!checkpoint&&<button className={control} disabled={busy||!!editing} onClick={reset}>New upload</button>}
 </section>
}

type Product = GeminiPageParseResult['products'][number];
type Changes = {sku?:string;colour?:string;description?:string;design?:string;room?:Blob;swatch?:Blob};
type Suggestion = {page:HybridPage;target:HybridTarget;changes:Changes;selected:boolean};

async function cropBox(source:ImageBitmap,b:Product['swatchBox']){
  if(!b || ![b.xmin,b.xmax,b.ymin,b.ymax].every(n=>Number.isFinite(n)&&n>=0&&n<=1000))return;
  const x=b.xmin*source.width/1000,y=b.ymin*source.height/1000;
  const w=(b.xmax-b.xmin)*source.width/1000,h=(b.ymax-b.ymin)*source.height/1000;
  if(w<90||h<90||w*h>source.width*source.height*.96)return;
  const c=document.createElement('canvas');
  c.width=Math.round(w);c.height=Math.round(h);
  c.getContext('2d')!.drawImage(source,x,y,w,h,0,0,c.width,c.height);
  return new Promise<Blob|undefined>(resolve=>c.toBlob(blob=>resolve(blob||undefined),'image/jpeg',.94));
}

async function signature(blob:Blob){
  const img=await createImageBitmap(blob);
  try{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
    const ctx=canvas.getContext('2d')!;
    ctx.drawImage(img,img.width*.15,img.height*.15,img.width*.7,img.height*.7,0,0,8,8);
    return ctx.getImageData(0,0,8,8).data;
  }finally{img.close()}
}

function distance(a:Uint8ClampedArray,b:Uint8ClampedArray){
  return a.reduce((sum,x,i)=>sum+Math.abs(x-b[i]),0)/192;
}

async function suggestPage(page:HybridPage,result:GeminiPageParseResult,jpeg:string){
  const changes:Suggestion[]=[];
  const bitmap=await createImageBitmap(await (await fetch(jpeg)).blob());
  try{
    const category = reviewCategory(page.category);
    if (!category) return [];
    const items=result.products.filter(s=>reviewCategory(s.categoryId)===category && s.confidence>=.85);
    const samples=await Promise.all(items.map(async s=>{
      const crop=await cropBox(bitmap,s.swatchBox);
      return {s,crop,pixels:crop&&await signature(crop)};
    }));
    const local=await Promise.all(page.targets.map(t=>signature(t.image)));
    for(const [index,t] of page.targets.entries()){
      const matches=samples.filter(({s})=>t.sku&&s.supplierSku===t.sku);
      const ranked=samples.filter(x=>x.pixels).map(x=>({...x,d:distance(local[index],x.pixels!)})).sort((a,b)=>a.d-b.d);
      const best=ranked[0];
      const visual=best&&best.d<19&&(!ranked[1]||ranked[1].d-best.d>7)
        &&local.every((v,j)=>j===index||distance(v,best.pixels!)>best.d+7);
      const chosen=t.sku?(matches.length===1?matches[0]:null):visual?best:null;
      if(!chosen)continue;
      const {s,crop}=chosen;
      const c:Changes={};
      if(!t.sku&&s.supplierSku&&/\d/.test(s.supplierSku)&&
        items.filter(x=>x.supplierSku===s.supplierSku).length===1&&
        !page.targets.some(x=>x.sku===s.supplierSku))c.sku=s.supplierSku;
      if((!t.name||/^Colour \d+$/i.test(t.name))&&s.color)c.colour=s.color;
      if(t.canWrite&&s.description){c.description=s.description;c.design=s.design}
      if(t.main&&!t.hasRoom&&s.roomPreviewBox&&s.swatchBox){
        const a=s.roomPreviewBox,b=s.swatchBox;
        if(a.xmax<=b.xmin||a.xmin>=b.xmax||a.ymax<=b.ymin||a.ymin>=b.ymax)
          c.room=await cropBox(bitmap,a);
      }
      if(crop&&(t.needsCrop||t.sku||visual))c.swatch=crop;
      if(Object.values(c).some(Boolean))changes.push({page,target:t,changes:c,selected:!c.room&&!c.swatch});
    }
    return changes;
  }finally{bitmap.close()}
}

type HybridTarget = {
  main:boolean; hasRoom:boolean; canWrite:boolean; needsCrop:boolean;
  improve(changes:Changes):Promise<void>;
  image: Blob; name: string; sku: string; label: string;
  valid(): boolean;
  apply(code: string, colour: string): void;
};
type HybridPage = {
  file: File; key: string; page: number; category: string; review: boolean;
  targets: HybridTarget[];
  jpeg(): Promise<string>;
};

function Swatch({image}: {image: Blob}) {
  const [url,setUrl]=useState('');
  React.useEffect(()=>{
    const src=URL.createObjectURL(image);
    setUrl(src);
    return ()=>URL.revokeObjectURL(src);
  },[image]);
  return url ? <img src={url} alt="Local swatch" className="w-14 h-16 object-contain" /> : null;
}

function HybridReview({frame,disabled}: {frame:React.RefObject<HTMLIFrameElement|null>;disabled:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const cache=useRef(new WeakMap<File,Map<string,GeminiPageParseResult>>());
  const pending=useRef<AbortController|null>(null);
  const [plan,setPlan]=useState<Suggestion[]>([]);
  const [meter,setMeter]=useState({calls:0,input:0,output:0,unknown:0});
  const [rates,setRates]=useState(['','']);
  function countUsage(r:GeminiPageParseResult){
    setMeter(m=>({calls:m.calls+1,input:m.input+(r.usage?.input||0),output:m.output+(r.usage?.output||0),unknown:m.unknown+Number(!r.usage)}));
  }
  function cached(x:HybridPage){return cache.current.get(x.file)?.get(x.key)}
  async function prepare(list:HybridPage[]){
    if(pending.current||!list.length)return;
    const ctrl=new AbortController();
    pending.current=ctrl;
    setPlan([]);setMessage('');setError('');
    const output:Suggestion[]=[];
    let total=0;
    try{
      for(const [j,x] of list.entries()){
        ctrl.signal.throwIfAborted();
        setWorking('Checking '+(j+1)+' / '+list.length+' · p. '+x.page);
        const jpeg=await x.jpeg();
        ctrl.signal.throwIfAborted();
        let r=cached(x);
        if(!r){
          r=await parsePdfPageViaServer({pageNumber:x.page,imageDataUrl:jpeg,hybridCategory:x.category,pageText:'',signal:ctrl.signal});
          ctrl.signal.throwIfAborted();
          countUsage(r);
          if(r.pageNumber!==x.page||!r.pageSummary)throw Error('Incomplete response');
          const map=cache.current.get(x.file)||new Map<string,GeminiPageParseResult>();
          map.set(x.key,r);cache.current.set(x.file,map);
        }
        const proposals=await suggestPage(x,r,jpeg);
        ctrl.signal.throwIfAborted();
        output.push(...proposals);total+=x.targets.length;
        setPlan([...output]);
        setMessage(output.length+' proposed · '+(total-output.length)+' without automatic changes. Check unmatched colours individually.');
      }
    }catch(e){
      if(!ctrl.signal.aborted)setError(String(e)+' Stopped. Previous results retained.');
    }finally{
      if(pending.current===ctrl){pending.current=null;setWorking('')}
    }
  }
  async function accept(){
    if(working)return;
    setWorking('Applying…');setError('');
    let done=0;
    const failed:string[]=[];
    try{
      for(const {target,changes,selected} of plan)if(selected&&Object.values(changes).some(Boolean)){
        try{await target.improve(changes);done++}catch(e){failed.push(target.label+' '+String(e))}
      }
      setPlan([]);setImage('');setIndex(0);setPages(read());
      setMessage(done+' local edits applied. Verify before saving drafts.');
      setError(failed.join(' · '));
    }catch(e){setError(String(e))}finally{setWorking('')}
  }
  const [pages,setPages]=useState<HybridPage[]>([]);
  const [index,setIndex]=useState(0);
  const [image,setImage]=useState('');
  const [working,setWorking]=useState('');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const p=pages[index];
  const result=p && cache.current.get(p.file)?.get(p.key);
  const flagged=pages.filter(x=>x.review||x.targets.some(t=>!t.sku||t.needsCrop));
  const queue=flagged.filter(x=>!cached(x)).slice(0,3);
  React.useEffect(()=>()=>pending.current?.abort(),[]);

  function read(){
    const w=frame.current?.contentWindow as (Window & {hybridV12?:()=>HybridPage[]})|null;
    if(!w?.hybridV12)throw Error('Wait for the importer to load or refresh before adding a PDF.');
    return w.hybridV12();
  }
  function open(){
    setMessage('');setError('');setImage('');setIndex(0);
    dialog.current?.showModal();
    try{
      const list=read();
      setPages(list);
      if(!list.length)setMessage('Scan a PDF and tick the designs to review first.');
    }catch(e){setError(String(e))}
  }
  async function run(){
    if(!p||pending.current||result)return;
    const controller=new AbortController();
    pending.current=controller;
    setError('');setMessage('');
    setWorking(image?'Checking with Gemini…':'Rendering locally…');
    try{
      if(!image){
        const jpeg=await p.jpeg();
        if(!controller.signal.aborted)setImage(jpeg);
        return;
      }
      if(!p.targets.every(t=>t.valid()))throw Error('Reopen review to refresh the selection.');
      const response=await parsePdfPageViaServer({pageNumber:p.page,imageDataUrl:image,
        hybridCategory:p.category,pageText:'',signal:controller.signal});
      if(controller.signal.aborted)return;
      if(response.pageNumber!==p.page||!response.model||!response.pageSummary)
        throw Error('Invalid Gemini response. Check server settings.');
      countUsage(response);
      const seen=cache.current.get(p.file) || new Map<string,GeminiPageParseResult>();
      seen.set(p.key,response);
      cache.current.set(p.file,seen);
      setMessage('Review each match before applying. No automatic changes.');
    }catch(e){
      if(!controller.signal.aborted)setError(String(e)+' Local scan is still available.');
    }finally{
      if(pending.current===controller){pending.current=null;setWorking('')}
    }
  }
  function apply(t:HybridTarget,code:string,colour:string){
    try{
      setError('');
      setPlan([]);t.apply(code,colour);
      const next=read(), at=next.findIndex(x=>x.key===p.key&&x.file===p.file);
      setPages(next);setIndex(Math.max(0,at));
      if(at<0)setImage('');
      setMessage(t.label+' updated locally. Verify before saving drafts.');
    }catch(e){setError(String(e))}
  }
  return <div className="flex gap-3 items-center flex-wrap">
    <button className={primary} disabled={disabled} onClick={open}>✦ Gemini Smart Review</button>
    <span className="text-xs text-stone-600">Optional · स्कैन के बाद छूटे हुए कोड जाँचें</span>
    <dialog onCancel={e=>{if(working==="Applying…")e.preventDefault()}} ref={dialog} className="m-auto rounded-2xl p-4 w-xl max-w-[95vw] max-h-[90vh] overflow-auto backdrop:bg-black/50"
      onClose={()=>{pending.current?.abort();pending.current=null;setWorking('');setPlan([]);setPages([]);setImage('')}}>
      <div className="flex justify-between items-center mb-3">
        <h2 className="text-lg font-bold">V14 · Smart Review</h2>
        <button className={control} disabled={working==="Applying…"} onClick={()=>dialog.current?.close()}>{working?'Stop & close':'Close'}</button>
      </div>
      <details className="rounded-xl border p-3 my-2 text-xs">
        <summary>Session · {meter.calls} responses · {meter.input} input + {meter.output} output tokens</summary>
        <p className="my-2">Enter your model rates in ₹ per million tokens. Excludes failed requests, taxes and unreported usage ({meter.unknown} responses).</p>
        {rates.map((v,i)=><input key={i} type="number" min="0" placeholder={i?'Output rate':'Input rate'} className="border p-2 w-1/2" value={v} onChange={e=>setRates(rates.map((n,j)=>j===i?e.target.value:n))}/>)}
        {rates.every(x=>x!==''&&+x>=0)&&<p>Estimated ₹{((meter.input*+rates[0]+meter.output*+rates[1])/1e6).toFixed(4)}</p>}
      </details>
      {queue.length>0 && <div className="bg-stone-50 p-3 my-3 rounded-xl text-sm">
        <b>Smart batch · {flagged.length} pages need review</b>
        <p>Send these full page images to Gemini, including any supplier details. Charges may apply.</p>
        {queue.map(x=><div className="break-all text-xs my-1" key={x.key}>{x.file.name} · p. {x.page} · {x.category}</div>)}
        <button className={primary} disabled={!!working} onClick={()=>prepare(queue)}>Check next {queue.length} with Gemini</button>
      </div>}
      {working&&<p role="status">{working}</p>}
      {result && <button className={control} disabled={!!working} onClick={()=>prepare([p])}>Suggest corrections · cached page</button>}
      {plan.length>0&&<section className="border rounded-xl p-3 my-2">
        <b>Review proposed edits</b>
        <p className="text-xs">Check the original and proposed crop. Image changes require your tick.</p>
        {plan.map(({page,target,changes:c,selected},i)=><div key={i} className="border-t py-2 text-sm">
          <label><input type="checkbox" disabled={!!working} checked={selected} onChange={()=>setPlan(plan.map((a,j)=>j===i?{...a,selected:!selected}:a))}/> {page.file.name} · p. {page.page} · {target.label} · {target.sku||c.sku} {c.colour}</label>
          <div className="flex gap-4 text-xs"><span>Original<Swatch image={target.image}/></span>
          {c.swatch&&<span>AI crop<Swatch image={c.swatch}/></span>}{c.room&&<span>Room<Swatch image={c.room}/></span>}</div>
          <p>{c.design} {c.description}</p>
          {(['swatch','room','description'] as const).map(k=>c[k]&&<button key={k} disabled={!!working} className={control} onClick={()=>setPlan(plan.map((a,j)=>j===i?{...a,changes:{...c,[k]:undefined,...(k==='description'?{design:undefined}:{})}}:a))}>Skip {k}</button>)}
        </div>)}
        <button className={primary} disabled={!!working||!plan.some(a=>a.selected&&Object.values(a.changes).some(Boolean))} onClick={accept}>Apply selected locally</button>
      </section>}
      {p && <>
        <label className="text-sm">Selected design pages · missing codes first
          <select className="block w-full border rounded-lg my-2 p-2" disabled={!!working} value={index}
            onChange={e=>{setPlan([]);setIndex(+e.target.value);setImage('');setError('');setMessage('')}}>
            {pages.map((x,i)=>{
              const missing=x.targets.filter(t=>!t.sku).length;
              return <option key={x.key} value={i}>P{x.page} · {missing?missing+' missing SKU':x.review?'Review':'Checked'} · {x.file.name} · {x.category}</option>
            })}
          </select>
        </label>
        {image && <img className="w-full max-h-72 object-contain" src={image} alt="Entire page to send" />}
        {!result && <div className="my-3 space-y-2">
          <p className="text-sm">{image?'Gemini receives this entire page image, including any supplier details. API charges may apply.':'Preview this page locally first. No API call.'}</p>
          <button disabled={!!working} className={primary} onClick={run}>{working||(image?'Send page '+p.page+' to Gemini · 1 request':'Preview locally')}</button>
        </div>}
        {result && <div className="p-3 my-2 rounded-xl bg-emerald-50 text-sm">
          <strong>{result.model} · {result.products.length} suggestions · saved in this session</strong>
          <p>{result.pageSummary}</p>
          {result.products.length!==p.targets.length && <p className="text-amber-900">Count differs. Verify swatches manually.</p>}
          {result.products.map((s,i)=><p key={i}>{i+1}. {s.supplierSku||'No SKU'} · {s.color} · {s.design}</p>)}
        </div>}
      </>}
      <div aria-live="polite" className="text-sm my-2">{message}<p className="text-red-800">{error}</p></div>
      {p?.targets.map((t,i)=><div key={[p.key,i,t.sku,t.name].join(':')} className="flex gap-3 border-t py-3 items-center">
        <Swatch image={t.image}/>
        <div className="min-w-0 flex-1 text-sm">
          <strong>{t.label}</strong> · {t.name} · {t.sku||'Missing SKU'}
          {result && !working && <Match target={t} result={result} apply={apply}/>}
        </div>
      </div>)}
    </dialog>
  </div>;
}

function Match({target:t,result,apply}:{target:HybridTarget;result:GeminiPageParseResult;apply:(t:HybridTarget,sku:string,colour:string)=>void}){
  const [choice,setChoice]=useState(-1);
  const item=result.products[choice];
  if(!result.products.length)return null;
  return <div className="space-y-1">
    <select className="w-full border rounded-lg p-2" aria-label={'Match '+t.label} value={choice} onChange={e=>setChoice(+e.target.value)}>
      <option value={-1}>Choose matching swatch</option>
      {result.products.map((s,i)=><option key={i} value={i}>{i+1}. {s.supplierSku||'—'} · {s.color}</option>)}
    </select>
    {item?.swatchBox && <p className="text-xs">Crop available in correction preview for a verified match.</p>}
    {item && !t.sku && item.supplierSku && <button className={control} onClick={()=>apply(t,item.supplierSku,'')}>Fill {item.supplierSku}</button>}
    {item?.color && t.name!==item.color && <button className={control} onClick={()=>apply(t,'',item.color)}>Rename colour to {item.color}</button>}
  </div>;
}
