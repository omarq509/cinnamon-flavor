"use strict";
// Pure transition engine. Business data is never an argument or a write target.
globalThis.ReleaseEngine=(()=>{
 const fail=reason=>{throw Error(reason)};
 const seed=id=>({id,name:id===1?'مقهى التجربة':id===2?'مخبز الغيم':id===3?'مقهى الساحة':'منشأة تجريبية '+id,
 template:'cinnamon-v1',schema:1,plan:id%3===0?'menu':'complete',current:'V2',previous:null,pending:null,revision:0,updated:null,status:'stable'});
 function checked(registry,id,row){
  if(!Object.hasOwn(registry,id))fail('unknown');
  const item=registry[id];
  if(item.id!==id||!item.complete||!item.tested||!item.stable||!/^([a-f0-9]{64})$/.test(item.digest)||item.template!==row.template)fail('incomplete');
  if(item.mode!=='isolated'||item.bindings.length||item.config!=='fixtures')fail('unsafe');
  if(!Number.isInteger(row.schema)||row.schema<item.min||row.schema>item.max)fail('schema');
  if(item.plans&&!item.plans.includes(row.plan))fail('plan');
  return item
 }
 function change(row,cmd,registry){
  if(!row||cmd.id!==row.id||row.revision!==cmd.expected)fail('stale');
  if(row.currentDigest!==registry[row.current]?.digest)fail('drift');
  if(!cmd.key||!cmd.time)fail('invalid');
  let next={...row,revision:row.revision+1};
  if(cmd.action==='cancel'){
    if(!row.pending)fail('nothing');
    return {...next,pending:null,status:'cancelled'}
  }
  const back=cmd.action==='rollback';
  if(back&&(!row.previous||row.pending))fail('nothing');
  const target=back?row.previous:cmd.target;
  const artifact=checked(registry,target,row);
  if(back&&row.previousDigest!==artifact.digest)fail('drift');
  if(artifact.digest!==cmd.digest)fail('drift');
  if(row.current===target)fail('duplicate');
  if(cmd.action==='stage'){
   if(row.pending)fail('pending');
   return {...next,status:'ready',pending:{target,digest:cmd.digest}}
  }
  if(cmd.action==='approve'){
   if(row.pending?.target!==target||row.pending.digest!==cmd.digest)fail('drift');
  }else if(!back&&cmd.action!=='wave')fail('invalid');
  else if(row.pending)fail('pending');
  if(cmd.action==='wave'&&cmd.from!==row.current)fail('stale');
  checked(registry,row.current,row);
  if(cmd.fault===row.id)fail('health');
  return {...next,current:target,currentDigest:artifact.digest,previous:row.current,previousDigest:row.currentDigest,pending:null,updated:cmd.time,status:back?'rolled':'active'}
 }
 function transact(read,commands,registry){
  if(!commands.length||commands.length>50)fail('size');
  const next=[],seen=new Set();
  for(const cmd of commands){
   if(seen.has(cmd.id))fail('duplicate');seen.add(cmd.id);
   next.push(change(read(cmd.id),cmd,registry))
  }
  return next
 }
 function command(row,action,registry,target='V3',fault=0){
  if(action==='rollback')target=row.previous;
  return {id:row.id,action,target,from:row.current,expected:row.revision,key:crypto.randomUUID(),time:new Date().toISOString(),digest:registry[target]?.digest,fault}
 }
 return {seed,change,transact,command,checked}
})();
