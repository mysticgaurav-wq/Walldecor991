import {money,round,payments,type Item} from './sales138';
import type {Quotation} from '../types/index';

// JPEG pages keep browser-rendered Indian scripts and the rupee glyph intact.
function pdf(pages:Uint8Array[]){
 const objects:BlobPart[]=[],offsets=[0];let length=0;
 function put(data:string|Uint8Array){
  const bytes=typeof data==='string'?new TextEncoder().encode(data):data;
  objects.push(new Uint8Array(bytes).buffer);length+=bytes.length;
 }
 function start(id:number){offsets[id]=length;put(id+' 0 obj\n')}
 put('%PDF-1.4\n');start(1);put('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');start(2);
 put('<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+3*i)+' 0 R').join(' ')+'] >>\nendobj\n');
 pages.forEach((bytes,i)=>{
  const id=3+3*i,draw='q 595 0 0 842 0 0 cm /Photo Do Q\n';
  start(id);put('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Photo '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R >>\nendobj\n');
  start(id+1);put('<< /Type /XObject /Subtype /Image /Width 1190 /Height 1684 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.length+' >>\nstream\n');
  put(bytes);put('\nendstream\nendobj\n');start(id+2);put('<< /Length '+draw.length+' >>\nstream\n'+draw+'endstream\nendobj\n');
 });
 const pos=length;
 put('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
 offsets.slice(1).forEach(o=>put(String(o).padStart(10,'0')+' 00000 n \n'));
 put('trailer\n<< /Root 1 0 R /Size '+offsets.length+' >>\nstartxref\n'+pos+'\n%%EOF\n');
 return new Blob(objects,{type:'application/pdf'});
}
export function download138(q:Quotation){
 const pages:Uint8Array[]=[],canvas=document.createElement('canvas');
 canvas.width=1190;canvas.height=1684;
 const g=canvas.getContext('2d')!,ink='#153f36',muted='#52645f';
 function text(value:string,x:number,y:number,size=24,bold=false,color=ink,width=1000,right=false){
  g.fillStyle=color;g.textAlign=right?'right':'left';g.font=(bold?'600 ':'400 ')+size+'px sans-serif';g.fillText(value,x,y,width);
 }
 const blocks=Math.ceil(q.items.length/9);
 for(let page=0;page<blocks;page++){
  g.fillStyle='#fcfbf7';g.fillRect(0,0,1190,1684);
  g.fillStyle=ink;g.fillRect(0,0,1190,180);
  text('WALLDECOR99',70,84,43,true,'white');text('INTERIOR SURFACES',72,133,20,false,'#eacb94');
  text('QUOTATION',1120,78,26,true,'white',380,true);text(q.quoteNumber+'   /   '+q.createdAt,1120,130,22,false,'white',540,true);
  text(q.customerName,70,254,34,true,ink,685);text(q.customerPhone,1120,252,25,false,ink,330,true);
  text(q.projectTitle,70,303,26,true);text(q.projectAddress,70,344,22,false,muted,1050);
  g.fillStyle='#e7ede7';g.fillRect(65,384,1060,58);
  text('PRODUCT / SERVICE',82,422,20,true);
  ['QTY','RATE','AMOUNT'].forEach((s,i)=>text(s,[708,895,1108][i],422,20,true,ink,170,true));
  let y=490;
  (q.items as Item[]).slice(page*9,page*9+9).forEach(i=>{
   text(i.productName,82,y,24,true,ink,530);
   text([i.productCode,i.unit,i.measurement].filter(Boolean).join(' · '),82,y+31,19,false,muted,620);
   text(String(i.quantity),708,y,23,false,ink,95,true);
   text(money(i.unitPrice),895,y,23,false,ink,175,true);
   text(money(round(i.unitPrice*i.quantity)),1108,y,23,true,ink,205,true);
   g.fillStyle='#dce2dc';g.fillRect(70,y+51,1050,1);y+=86;
  });
  if(page===blocks-1){
   const {paid,due}=payments(q);
   const lines:[string,number][]=[['Subtotal',q.subtotal],['Discount '+q.discountPercent+'%',round(q.subtotal*q.discountPercent/100)],['GST '+q.gstPercent+'%',q.gstAmount],['Total',q.grandTotal],['Received',paid],['Balance',due]];
   g.fillStyle='#e7ede7';g.fillRect(585,1260,540,299);
   lines.forEach(([label,n],i)=>{text(label,610,1303+i*46,24,i===5);text(money(n),1104,1303+i*46,25,true,ink,265,true)});
   text('Please confirm measurements, colours and',74,1324,22,false,muted);
   text('availability before ordering.',74,1357,22,false,muted);
   text('Quotation only · Not a tax invoice',74,1445,21,true,ink);
  }
  text('WALLDECOR99   /   '+q.quoteNumber,70,1620,19,true,muted);
  text((page+1)+' / '+blocks,1120,1620,20,false,muted,150,true);
  pages.push(Uint8Array.from(atob(canvas.toDataURL('image/jpeg',.94).split(',')[1]),c=>c.charCodeAt(0)));
 }
 const a=document.createElement('a');a.href=URL.createObjectURL(pdf(pages));a.download=q.quoteNumber+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
