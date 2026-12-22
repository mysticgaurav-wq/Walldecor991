import type { ProductDraftRecord as Draft, PriceUnit } from '../types/index';

export function unitFor(label:string):PriceUnit{
  if(label==='Wallpaper')return 'per roll';
  if(['Wall panels','Green walls'].includes(label))return 'per panel';
  return ['Ceiling','Customized wallpaper','Flooring','Blinds','Glass film','Artificial grass'].includes(label)?'per sqft':'per piece';
}

export function groupDrafts(rows:Draft[]){
  const groups=new Map<string,Draft[]>();
  for(const row of rows){
    if(row.status!=='draft') continue;
    const key=row.collection||row.id;
    const group=groups.get(key)||[];
    group.push(row);
    groups.set(key,group);
  }
  return [...groups.values()];
}

export function checkBatch(rows: Draft[], existing:string[]){
  const counts=new Map<string,number>();
  for(const value of [...existing,...rows.map(d=>d.code)]){
    const k=value?.trim().toUpperCase();
    if(k)counts.set(k,(counts.get(k)||0)+1);
  }
  const issues=new Map<string,string>();
  for(const d of rows){
    const price=Number(d.sellingPrice);
    const reasons=[
      !d.mainImage && 'Missing image',
      (!d.name.trim()||!d.categoryId)&&'Missing details',
      (!(price>0&&price<=10000000))&&'Set price',
      (counts.get(d.code?.trim().toUpperCase())||0)>1&&'Duplicate store code'
    ].filter(Boolean);
    if(reasons.length)issues.set(d.id,reasons.join(' · '));
  }
  return issues;
}

export function findPriorDrafts(rows:import('./universalDrafts').Design[],drafts:Draft[]){
  const key=(name:string,sku:string)=>JSON.stringify([name.trim().toLowerCase(),sku.trim().toLowerCase()]);
  const seen=new Set(drafts.filter(d=>d.sourceCatalogueName?.startsWith('WD12-')&&d.supplierSku&&d.status!=='rejected').map(d=>key(d.sourceCatalogueName!,d.supplierSku!)));
  const matches:string[]=[];
  for(const row of rows)for(const c of row.colours){
    if(!c.sku?.trim())continue;
    const k=key(('WD12-'+row.file).slice(0,140),c.sku);
    if(seen.has(k))matches.push(c.sku);
    seen.add(k);
  }
  return matches;
}
