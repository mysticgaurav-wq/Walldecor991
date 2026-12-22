import type {Product,ProductDraftRecord as Draft} from '../types/index';
import type {Design} from './universalDrafts';
const norm=(s?:string)=>s?.trim().toLowerCase()||'';
export function compareCatalogue(rows:Design[],drafts:Draft[],products:Product[]){
 const entries=rows.flatMap((r,index)=>r.colours.map((c,i)=>{
   const code=i?'':norm(r.code),sku=norm(c.sku);
   const prior=drafts.filter(d=>d.status!=='rejected'&&sku&&norm(d.supplierSku)===sku&&norm(d.sourceCatalogueName)===norm('WD12-'+r.file));
   const previous=prior[0];
   const keys=new Set([code,...prior.filter(d=>d.status==='published').map(d=>norm(d.code))].filter(Boolean));
   const matches=products.filter(p=>keys.has(norm(p.code)));
   const product=matches[0];
   const conflict=prior.length>1||keys.size>1||matches.length>1||
     (previous&&previous.status!=='published'&&matches.length>0)||
     (previous&&previous.status==='published'&&!previous.code)||
     (previous&&product&&previous.categoryId!==product.categoryId);
   const state=conflict?'Check match':product?.published?'Live':prior.length||product?'Previous':sku||code?'Unmatched':'No code';
   return {index,label:[r.file,'p.'+c.page,c.sku||r.code||c.name].join(' · '),state,
     product:state==='Live'?product:undefined};
 }));
 const ids=entries.map(e=>e.product?.id).filter(Boolean);
 for(const e of entries)if(e.product&&ids.filter(id=>id===e.product?.id).length>1){e.product=undefined;e.state='Check match'}
 return entries;
}
export function priceChange(p:Product,next:number){
 if(!p.published||!p.code||!Number.isFinite(next)||next<1||next>10000000||next===p.price||
    (p.mrp!=null&&p.mrp<next))return null;
 return {price:next,discountPercent:p.mrp?Math.min(95,Math.round(100*(1-next/p.mrp))):0};
}
export function checkCurrent(old:Product,now:Product){
 return now.published===true&&(['price','unit','code','name','categoryId','mrp'] as const).every(k=>now[k]===old[k]);
}
