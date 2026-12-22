import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../../firebase/config';
import { fromPrivateDraftImageRef, isPrivateDraftImageRef, readPrivateBlobFromStorage } from '../../firebase/storageService';

interface ProtectedStorageImageProps {
  src: string | undefined | null;
  alt: string;
  className?: string;
}

// Keep private requests scoped to the active user and only share concurrent reads.
const inflight = new Map<string, Promise<Blob>>();
let active=0;
const queue: Array<()=>void>=[];
async function previewRead(path:string){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([
      readPrivateBlobFromStorage(path),
      new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(Object.assign(Error('Preview timed out'),{code:'storage/network-timeout'})),20000);
      })
    ]);
  }finally{clearTimeout(timer)}
}
async function request(path:string,uid:string){
  if(active>=4)await new Promise<void>(resolve=>queue.push(resolve));
  else active++;
  try{
    if(auth.currentUser?.uid!==uid)throw Error('Sign in again');
    const thumb=path.replace(/\/original\/([^/]+)$/, '/thumbnails/thumb-$1');
    try{return await previewRead(thumb)}
    catch(e){
      if(thumb===path||(e as {code?:string}).code!=='storage/object-not-found'||auth.currentUser?.uid!==uid)throw e;
      return await previewRead(path);
    }
  }finally{
    const next=queue.shift();
    if(next)next();else active--;
  }
}
function load(path:string,uid:string){
  const key=uid+'|'+path;
  let promise=inflight.get(key);
  if(!promise){
    promise=request(path,uid).finally(()=>inflight.delete(key));
    inflight.set(key,promise);
  }
  return promise;
}

export function ProtectedStorageImage({src,alt,className=''}:ProtectedStorageImageProps){
  if(!src)return <span className={className}>—</span>;
  if(!isPrivateDraftImageRef(src))return <img loading="lazy" src={src} alt={alt} className={className}/>;
  return <PrivatePreview key={src} src={src} alt={alt} className={className}/>;
}

function PrivatePreview({src,alt,className}:Required<ProtectedStorageImageProps>){
  const ref=useRef<HTMLSpanElement>(null);
  const [visible,setVisible]=useState(false);
  const [retry,setRetry]=useState(0);
  const [url,setUrl]=useState('');
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!ref.current||!window.IntersectionObserver){setVisible(true);return}
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect()}
    },{rootMargin:'120px'});
    observer.observe(ref.current);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(!visible)return;
    const path=fromPrivateDraftImageRef(src!);
    if(!path){setError('Invalid draft path');return}
    let generation=0,objectUrl='',timer:number;
    function clear(){
      generation++;
      window.clearTimeout(timer);
      if(objectUrl)URL.revokeObjectURL(objectUrl);
      objectUrl='';
    }
    const unsubscribe=onAuthStateChanged(auth,user=>{
      clear();setUrl('');setError('');
      if(!user){setError('Sign in again');return}
      const current=generation;
      timer=window.setTimeout(()=>{
        if(current===generation)setError('Waiting for photo…');
      },15000);
      load(path,user.uid).then(blob=>{
        if(current!==generation||auth.currentUser?.uid!==user.uid)return;
        window.clearTimeout(timer);
        objectUrl=URL.createObjectURL(blob);setError('');setUrl(objectUrl);
      }).catch(e=>{
        if(current!==generation)return;
        window.clearTimeout(timer);
        setError(({
          'storage/unauthorized':'Access denied',
          'storage/unauthenticated':'Sign in again',
          'storage/object-not-found':'Photo missing',
          'storage/network-timeout':'Timed out',
        } as Record<string,string>)[e?.code]||e?.code||'Preview unavailable');
      });
    });
    return ()=>{unsubscribe();clear()};
  },[visible,retry,src]);
  if(url&&!error)return <img className={className} src={url} alt={alt} onError={()=>setError('Invalid image')}/>;
  return <span ref={ref} className={'inline-flex items-center justify-center bg-stone-50 '+className}>
    {error==='Waiting for photo…'?<small>Waiting…</small>:error?<button type="button" title={error} aria-label={error+' · Retry '+alt} className="text-[10px] leading-tight break-words text-red-800" onClick={()=>{setError('');setRetry(n=>n+1)}}>{error} · Retry</button>:<span aria-label={'Loading '+alt}>…</span>}
  </span>;
}
