import React, { useRef, useState } from 'react';
import type { Category, PriceUnit } from '../../types/index';
import type { AuditActor } from '../../firebase/firestoreService';
import { runChunkedDraftImport } from '../../firebase/catalogueImportService';
import { uploadPrivateDraftImagePair } from '../../firebase/storageService';
import { makeDrafts, validateDesigns, type Design, type Mapping } from '../../utils/universalDrafts';

type Props = {
  categories: Category[];
  codes: string[];
  actor: AuditActor;
  refresh: () => Promise<void>;
  open: (tab: 'draft-products' | 'import-history') => void;
};
const units: PriceUnit[] = ['per roll', 'per panel', 'per piece', 'per sqft'];
const control = 'rounded-xl border border-stone-300 px-3 py-2 bg-white text-sm disabled:opacity-50';
const primary = 'rounded-xl bg-emerald-900 text-white px-4 py-2 text-sm disabled:opacity-50';

export function UniversalImporter({categories,codes,actor,refresh,open}: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const [rows,setRows] = useState<Design[]>([]);
  const [mapping,setMapping] = useState<Mapping>({});
  const [prices,setPrices] = useState(false);
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState('');
  const [saved,setSaved] = useState('');
  const [error,setError] = useState('');

  function review(selected: boolean) {
    setError('');
    try {
      const child = frame.current?.contentWindow as (Window & {readV12?: (selected:boolean)=>Design[]}) | null;
      if (!child?.readV12) throw Error('PDF engine is loading. Try again in a moment.');
      const list = child.readV12(selected);
      validateDesigns(list,codes);
      const next: Mapping = {};
      for (const r of list) {
        const match = categories.find(c => c.id === r.category || c.slug === r.category || c.name.toLowerCase() === r.label.toLowerCase());
        next[r.label] = { id:match?.id || '', unit:r.label === 'Wallpaper' ? 'per roll' : r.label === 'Wall panels' ? 'per panel' : 'per sqft' };
      }
      setMapping(next);
      setRows(list);
      setPrices(false);
      modal.current?.showModal();
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to read products.'); }
  }

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      validateDesigns(rows,codes);
      if (rows.some(r => !categories.some(c => c.id === mapping[r.label]?.id))) throw Error('Choose a valid category for every group.');
      const batch = crypto.randomUUID().slice(0,12);
      let n = 0;
      const drafts = await makeDrafts(rows,mapping,prices,async image => {
        setStatus('Uploading private image ' + (++n));
        return uploadPrivateDraftImagePair('wd12-' + batch + '-' + n, new File([image], 'photo.' + image.type.split('/')[1], {type:image.type}));
      },batch);
      setStatus('Saving drafts…');
      const {job} = await runChunkedDraftImport({
        actor, jobType:'pdf', fileName:'V12 · ' + rows[0].file.slice(0,100) + (new Set(rows.map(r=>r.file)).size>1 ? ' + more' : ''),
        drafts, onProgress:p=>setStatus('Saved ' + p.processed + ' / ' + drafts.length),
      });
      setSaved(job.createdCount + ' private drafts saved · ' + job.id);
      modal.current?.close();
    } catch (e) {
      setError((e instanceof Error ? e.message : 'Save failed.') + ' Check Import History before retrying. Partial uploads may remain.');
    } finally {
      lock.current = false;
      setBusy(false);
      setStatus('');
      void refresh();
    }
  }

  return <section className="space-y-3">
    <div className="flex flex-wrap gap-2 items-center">
      <button className={primary} disabled={busy} onClick={()=>review(true)}>Upload selected</button>
      <button className={control} disabled={busy} onClick={()=>review(false)}>Save all as drafts</button>
      <button className={control} disabled={busy} onClick={()=>open('draft-products')}>Draft Products</button>
      <button className={control} disabled={busy} onClick={()=>open('import-history')}>Import History</button>
    </div>
    <p className="text-xs">PDF processing stays on this device. Confirm to upload private drafts. Leaving this page clears the editor.</p>
    {saved && <p role="status" className="text-emerald-900">{saved}</p>}
    {error && <p role="alert" className="text-red-800">{error}</p>}
    <iframe ref={frame} title="Local PDF review" className="w-full h-[76vh] rounded-2xl border border-stone-200" src="/importer-v12/index.html" />
    <dialog ref={modal} onCancel={e=>{if(lock.current)e.preventDefault();}} onClose={()=>setRows([])}
      className="m-auto max-w-[94vw] w-lg rounded-2xl p-6 backdrop:bg-black/50">
      <h2 className="text-xl font-semibold">Confirm private import</h2>
      <p className="my-3">{rows.length} designs · {rows.reduce((n,r)=>n+r.colours.length,0)} colour drafts · {rows.filter(r=>r.review).length} designs to review</p>
      <p className="text-sm">Each colour gets a draft in the same collection. Room photos are shared. Nothing goes live yet.</p>
      <fieldset disabled={busy}>
        {Object.entries(mapping).map(([label,m])=><div key={label} className="flex gap-2 flex-wrap my-3 items-center">
          <b>{label}</b>
          <select className={control} aria-label={label+' category'} value={m.id} onChange={e=>setMapping({...mapping,[label]:{...m,id:e.target.value}})}>
            <option value="">Choose category</option>
            {categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select className={control} aria-label={label+' unit'} value={m.unit} onChange={e=>setMapping({...mapping,[label]:{...m,unit:e.target.value as PriceUnit}})}>
            {units.map(u=><option key={u}>{u}</option>)}
          </select>
        </div>)}
        <label className="text-sm"><input type="checkbox" checked={prices} onChange={e=>setPrices(e.target.checked)} /> Use reviewed unit prices as selling prices for all colours</label>
        <details className="my-3"><summary>Review designs and supplier codes</summary>
          <div className="max-h-48 overflow-auto text-sm">{rows.map((r,i)=><p key={i} className="py-2 border-b">{r.file} · p.{r.page} · {r.name} · {r.colours.map(c=>c.sku || 'No SKU').join(', ')} {prices && r.price>0 ? '₹'+r.price : ''}</p>)}</div>
        </details>
        <div className="flex gap-2">
          <button className={control} onClick={()=>modal.current?.close()}>Back</button>
          <button className={primary} disabled={busy || Object.values(mapping).some(m=>!m.id)} onClick={save}>Save private drafts</button>
        </div>
      </fieldset>
      <p role="status">{status}</p>
      {error && <p role="alert" className="text-red-800">{error}</p>}
    </dialog>
  </section>;
}
