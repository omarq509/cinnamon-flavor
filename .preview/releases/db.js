"use strict";
globalThis.ReleaseDB=(()=>{
 const name='menulak-isolated-releases-v1';
 const db=new Promise((resolve,reject)=>{
  const open=indexedDB.open(name,1);
  open.onupgradeneeded=()=>{
   const stores=open.result.createObjectStore('versions',{keyPath:'id'});
   const data=open.result.createObjectStore('business',{keyPath:'id'});
   open.result.createObjectStore('audit',{keyPath:'key'}).createIndex('time','time');
   for(let id=1;id<=1000;id++){
    stores.add({...ReleaseEngine.seed(id),currentDigest:catalog.V2.digest});
    data.add({id,products:[['قهوة اليوم',6+id%5],['لاتيه',14],['كرواسون',10]],orders:[id*10+1,id*10+2],settings:{currency:'ر.س',orders:id%3!==0}})
   }
  };
  open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)
 });
 async function read(table,id){
  const d=await db;
  return new Promise((resolve,reject)=>{
   const s=d.transaction(table).objectStore(table);
   const r=id?s.get(id):s.getAll();
   r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
  })
 }
 async function write(commands,registry){
  const d=await db;
  if(!commands.length||commands.length>50)throw Error('size');
  return new Promise((resolve,reject)=>{
   const tx=d.transaction(['versions','audit'],'readwrite'),stores=tx.objectStore('versions'),audit=tx.objectStore('audit');
   let reason,result;
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(reason||tx.error||Error('abort'));
   const key=commands[0].key,old=audit.get(key);
   old.onsuccess=()=>{
    if(old.result){
     if(JSON.stringify(old.result.commands)!==JSON.stringify(commands)){reason=Error('duplicate');tx.abort();return}
     result=old.result;return
    }
    const reads=commands.map(c=>stores.get(c.id));
    reads.at(-1).onsuccess=()=>{
     try{
      const rows=new Map(reads.map(r=>[r.result.id,r.result]));
      const next=ReleaseEngine.transact(id=>rows.get(id),commands,registry);
      for(const row of next)stores.put(row);
      result={key,commands,time:commands[0].time,action:commands[0].action,count:commands.length};
      audit.add(result)
     }catch(e){reason=e;tx.abort()}
    }
   }
  })
 }
 return {read,write}
})();
