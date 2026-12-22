import {edgeBox} from './smart132.mjs';

// Compare aligned patterns independently of their mean brightness and contrast.
export function patternScore(a,b){
 if(!a||!b||!a.grid?.length||a.grid.length!==b.grid?.length||Math.abs(Math.log(a.aspect/b.aspect))>.13)return null;
 const n=a.grid.length;
 const mean=g=>g.reduce((sum,x)=>sum+x,0)/n;
 const x=mean(a.grid),y=mean(b.grid);
 let xx=0,xy=0,yy=0;
 for(let i=0;i<n;i++){
   const l=a.grid[i]-x,r=b.grid[i]-y;
   xx+=l*l;xy+=l*r;yy+=r*r;
 }
 if(Math.min(xx,yy)<n*49)return null;
 return Math.max(0,Math.min(100,Math.round(100*xy/Math.sqrt(xx*yy))));
}

export function safeTrim(pixels,w,h){
 const box=edgeBox(pixels,w,h);
 if(!box||box.width*box.height<.62)return null;
 // Do not remove any edge if it contains a printed mark or a dark detail.
 const l=Math.floor(box.x*w),r=Math.ceil((box.x+box.width)*w);
 const t=Math.floor(box.y*h),b=Math.ceil((box.y+box.height)*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   if(x>=l&&x<r&&y>=t&&y<b)continue;
   const j=(y*w+x)*4;
   if(pixels[j+3]>100&&Math.min(pixels[j],pixels[j+1],pixels[j+2])<208)return null;
 }
 return box;
}

export function canMove(from,to,variant){
 return from!==to && from.doc===to.doc && from.category===to.category &&
   !to.index&&!to.hiddenPhoto&&!to.excludedLogo&&!!to.room&&
   Number(from.price||0)===Number(to.price||0)&&!!from.priceEntered===!!to.priceEntered&&
   ![to,...(to.variants||[])].some(item=>item.image===variant.image||item.design===variant.image||
     (variant.sku&&variant.sku.trim().toUpperCase()===item.sku?.trim().toUpperCase()));
}
export function matchingRooms(from,rows,variant,signature){
 return rows.filter(row=>canMove(from,row,variant)).map(row=>({
  row,score:patternScore(signature,row.vision&&{grid:row.vision.grid,aspect:row.photoWidth/row.photoHeight})
 })).sort((a,b)=>(b.score??-1)-(a.score??-1));
}
