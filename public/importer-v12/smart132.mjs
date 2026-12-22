// Catalogue context stays in the browser. No prices or page text in stored profiles.
export const rules=[
 ['Customized wallpaper', /\b(?:custom(?:ised|ized)? wall ?papers?|wall murals?)\b/],
 ['Wallpaper', /\b(?:wall ?papers?|wall ?coverings?|melo melo)\b|वॉलपेपर/],
 ['Wall panels',/\b(?:(?:fluted|slat|louver|wpc|wall|grooved) (?:wall )?panels?|louvers?)\b|वॉल पैनल/],
 ['Blinds',/\b(?:blinds?|roller shades?|zebra shades?|venetian shades?)\b|ब्लाइंड/],
 ['Flooring',/\b(?:flooring|lvt|spc tiles?|floor (?:tiles?|planks?)|vinyl floors?)\b|फ्लोरिंग/],
 ['Glass film',/\b(?:(?:glass|window|privacy|frosted|solar) films?)\b/],
 ['UV marble sheet',/\b(?:uv marble|marble sheets?|uv sheets?)\b/],
 ['Artificial grass',/\b(?:(?:artificial|synthetic) (?:grass|turf)|astro turf)\b/],
 ['Artificial plants',/\b(?:artificial|faux) plants?\b/],
 ['Green walls',/\b(?:green walls?|vertical gardens?|artificial gardens?)\b/],
 ['Mosaic tiles',/\bmosaic tiles?\b/],
 ['Curtains',/\b(?:curtains?|drapery)\b|पर्दे/],
 ['Ceiling',/\b(?:false ceiling|ceiling (?:panels?|tiles?)|pvc ceiling)\b/]
];
export const normal=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
export function suggest(file,pages){
 const score=new Map();
 [file,...pages.slice(0,4)].forEach((s,i)=>{
  const t=normal(s);
  let hits=rules.filter(([,rx])=>rx.test(t)).map(([k])=>k);
  if(hits.includes('Customized wallpaper'))hits=hits.filter(k=>k!=='Wallpaper');
  if(hits.length!==1)return;
  const k=hits[0];score.set(k,(score.get(k)||0)+(i===0?3:1));
 });
 const sorted=[...score].sort((a,b)=>b[1]-a[1]);
 return sorted.length===1||sorted.length>1&&sorted[0][1]-sorted[1][1]>=2?sorted[0][0]:'';
}
export function matchSupplier(profiles,file,pages){
 const input=[file,...pages.slice(0,2)].map(s=>' '+normal(s)+' ');
 const found=profiles.filter(p=>normal(p.key).length>=3&&input.some(t=>t.includes(' '+normal(p.key)+' ')));
 return found.length===1?found[0]:null;
}
export function validBoxes(a){
 return Array.isArray(a)&&a.length>0&&a.length<=40&&a.every(b=>b&&
  [b.x,b.y,b.width,b.height].every(n=>Number.isFinite(n)&&n>=0&&n<=1)&&b.width>.01&&b.height>.01&&b.x+b.width<=1.0001&&b.y+b.height<=1.0001);
}
export function signature(photos,view){
 const q=n=>Math.round(n*40);
 return [Math.round(100*view.width/view.height),...photos.map(p=>[q(p.x),q(p.y),q(p.width),q(p.height)].join(',')).sort()].join('|');
}
// Store the pattern of links only for an exact repeat of the same page structures.
export function linkPlan(pages,nums){
 const selected=new Set(nums);
 return pages.map(p=>{
  const room=p.layout?.role==='room';
  return {shape:p.signature||'',kind:room?'room':p.detected?'samples':'other',n:p.detected?.boxes?.length||0,
    links:p.detected?.boxes.map((_,i)=>p.links?.[i]??p.from??0)||[],split:room&&!!p.layout.split,
    separate:!!p.separate,selected:selected.has(p.num)};
 });
}
export function reuseLinks(pages,plan){
 if(!Array.isArray(plan)||!plan.length||plan.length!==pages.length)return false;
 const now=linkPlan(pages,[]);
 if(!plan.some(a=>a?.kind==='samples'&&a.selected))return false;
 for(const [i,p] of now.entries()){
  const s=plan[i];
  if(!s||!p.shape||s.shape!==p.shape||s.kind!==p.kind||s.n!==p.n||!Array.isArray(s.links)||s.links.length!==p.n)return false;
  if(s.kind==='samples'&&s.selected&&s.links.some(n=>!Number.isInteger(n)||plan[n-1]?.kind!=='room'||!plan[n-1]?.selected))return false;
 }
 // Never restore skips or change which new pages are included.
 for(const [i,s] of plan.entries()){
  if(!s.selected)continue;
  if(s.kind==='room')pages[i].layout.split=!!s.split;
  if(s.kind==='samples'){pages[i].links=s.links.slice();pages[i].from=s.links[0];pages[i].separate=!!s.separate}
 }
 return true;
}
export function referencePage(p){
 if(p.error||p.count>1||p.large||p.nativeCode)return;
 if(/\b(?:price list|rate card|dealer rates)\b/i.test(p.text))return 'Price list';
 if(/\b(?:advertisement|limited time offer|special promotion)\b/i.test(p.text))return 'Promotion';
}
// Only remove near-white borders with a strong, continuous content edge.
export function edgeBox(rgba,w,h){
 if(w<90||h<90)return null;
 const rows=new Uint32Array(h),cols=new Uint32Array(w);
 for(let i=0;i<w*h;i++){
  if(rgba[i*4+3]>128&&Math.min(rgba[i*4],rgba[i*4+1],rgba[i*4+2])<238){rows[Math.floor(i/w)]++;cols[i%w]++}
 }
 function edge(a,size,reverse){
  const i=reverse?a.findLastIndex(n=>n>size*.42):a.findIndex(n=>n>size*.42);
  if(i<0)return 0;
  const n=reverse?a.length-i-1:i;
  if(n<3||n>a.length*.22)return 0;
  const band=reverse?a.slice(i+1):a.slice(0,i);
  return band.some(v=>v>size*.025)?0:n-1;
 }
 const x=edge(cols,h,false),y=edge(rows,w,false),r=edge(cols,h,true),b=edge(rows,w,true);
 if(!x&&!y&&!r&&!b)return null;
 return {x:x/w,y:y/h,width:(w-x-r)/w,height:(h-y-b)/h};
}

// Only suggest dimensions with an explicit field label and a physical unit.
export function sizeHint(text){
 const found=[...String(text).matchAll(/\b(?:roll size|sheet size|panel size|plank size|tile size|dimensions?|size)\s*[:=–-]?\s*(\d{1,4}(?:\.\d+)?\s*(?:mm|cm|m|ft|in|inch|inches)?\s*[×x*]\s*\d{1,4}(?:\.\d+)?\s*(?:(?:mm|cm|m|ft|in|inch|inches)?\s*[×x*]\s*\d{1,4}(?:\.\d+)?\s*)?(?:mm|cm|m|ft|inches|inch|in))\b/gi)];
 const unique=[...new Set(found.map(x=>x[1].toLowerCase().replace(/\s+/g,' ').trim()))];
 return unique.length===1?unique[0]:'';
}
