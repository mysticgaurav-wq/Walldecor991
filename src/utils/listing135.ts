import type {Design} from './universalDrafts';
import type {ProductDraftRecord as Draft} from '../types/index';

export function retail(cost:string,margin:string){
 if(!/^\d+(\.\d{1,2})?$/.test(cost)||!/^\d+(\.\d{1,2})?$/.test(margin))return null;
 const c=Math.round(Number(cost)*100), m=Math.round(Number(margin)*100);
 if(c<=0||c>1e9||m>=10000)return null;
 const amount=Math.ceil(c*10000/(10000-m));
 return amount<=1e9?{price:amount/100,profit:(amount-c)/100}:null;
}
export function supplierGroups(groups:Draft[][],names:Map<string,string>){
 return groups.flatMap(rows=>{
   const byName=new Map<string,Draft[]>();
   for(const row of rows){
     const name=names.get(row.id)||'';
     const list=byName.get(name)||[];
     list.push(row);byName.set(name,list);
   }
   return [...byName.values()];
 });
}
export function listing(d:Draft,category:string){
 const values=[d.color,d.design,category].map(x=>x?.trim()).filter((x):x is string=>!!x&&!/^(unknown|n\/a|other|colour \d+|undefined)$/i.test(x));
 const name=values.filter((x,i)=>!values.slice(0,i).some(y=>y.toLowerCase()===x.toLowerCase())).join(' ').slice(0,115);
 return {name,description:[name,d.material,d.dimensions].filter(Boolean).join(' · ')+'. Explore this design at WALLDECOR99.'};
}
export function searchSnippet(name:string,description?:string){
 return {title:name.trim().slice(0,46)+' | WALLDECOR99',summary:(description?.trim()||name+' curated for WALLDECOR99 interiors.').replace(/\s+/g,' ').slice(0,155)};
}
export async function repeatedPhotos(rows:Design[]){
 const seen=new Map<string,string>(),pairs:string[]=[];
 for(const row of rows)for(const c of row.colours){
   const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',await c.image.arrayBuffer()));
   const key=Array.from(bytes).join('.');
   const where=row.file+' · p.'+c.page+' · '+(c.sku||c.name);
   if(seen.has(key))pairs.push(seen.get(key)+' ↔ '+where);
   else seen.set(key,where);
 }
 return pairs;
}
