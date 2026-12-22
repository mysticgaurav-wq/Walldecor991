import type {Design,Mapping} from './universalDrafts';
export type ImagePair={mainImageRef:string;thumbnailRef:string};
export type UploadPlan={
  supplierId?:string; rows:Design[]; mapping:Mapping; defaults:{brand:string;dimensions:string;material:string;price:number};
};
export type Checkpoint={
  batchId:string; created:number; designs:number; phase:'photos'|'committing'; done:ImagePair[];
};
export function verifyPair(pair:ImagePair,batch:string,index:number){
  const prefix='/private-drafts/wd12-'+batch+'-'+index+'/';
  return !!pair&&['original','thumbnails'].every((folder,i)=>{
    const path=i?pair.thumbnailRef:pair.mainImageRef;
    const start=prefix+folder+'/';
    return typeof path==='string'&&path.startsWith(start)&&/^[\w-]+\.(webp|jpe?g|png)$/i.test(path.slice(start.length));
  });
}
export function recoveryStatus(job:Checkpoint){
  if(job.phase!=='photos')return 'history';
  if(Date.now()-job.created>86400000)return 'expired';
  return 'resume';
}
export function makeQueue(scope:string){
 async function run<T>(mode:IDBTransactionMode,operate:(jobs:IDBObjectStore,plans:IDBObjectStore)=>IDBRequest<T>){
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('wd99-import-133',1);
    req.onupgradeneeded=()=>{req.result.createObjectStore('jobs');req.result.createObjectStore('plans')};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
    req.onblocked=()=>reject(Error('Close other importer tabs first.'));
  });
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(['jobs','plans'],mode);
      tx.onabort=()=>reject(tx.error||Error('Upload recovery unavailable.'));
      try{
        const result=operate(tx.objectStore('jobs'),tx.objectStore('plans'));
        tx.oncomplete=()=>resolve(result.result);
      }catch(e){tx.abort();reject(e)}
    });
  }finally{db.close()}
 }
 return {
   current:()=>run<Checkpoint|undefined>('readonly',j=>j.get(scope)),
   plan:()=>run<UploadPlan>('readonly',(_,p)=>p.get(scope)),
   begin:(job:Checkpoint,plan:UploadPlan)=>run('readwrite',(j,p)=>{p.add(plan,scope);return j.add(job,scope)}),
   record:(job:Checkpoint)=>run('readwrite',(j,p)=>{
     if(job.phase==='committing')p.delete(scope);
     return j.put(job,scope);
   }),
   clear:()=>run('readwrite',(j,p)=>{p.delete(scope);return j.delete(scope)}),
   exclusive:async(fn:()=>Promise<void>)=>{
     if(!navigator.locks)throw Error('Use a browser with Web Locks for upload recovery.');
     return navigator.locks.request('wd99-import-'+scope,{ifAvailable:true},async lock=>{
       if(!lock)throw Error('This upload is open in another tab.');
       await fn();
     });
   }
 };
}
