import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {attach} from './build.mjs'
import './engine.js'
const files={},R=attach(files,'a'.repeat(40)),E=ReleaseEngine;
const rows=new Map(),orders=new Map(),log=new Map(),sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
for(let i=1;i<=1000;i++){rows.set(i,{...E.seed(i),currentDigest:R.V2.digest});orders.set(i,{products:[['Coffee',i]],settings:{orders:true},orders:[i,i+1000]})}
const before=sha([...orders]),initial=sha([...rows].slice(1));
const cmd=(id,action='wave',v='V3',fault=0)=>E.command(rows.get(id),action,R,v,fault);
function run(commands,reg=R){
 if(log.has(commands[0].key)){
  assert.equal(log.get(commands[0].key),sha(commands));return
 }
 const next=E.transact(id=>rows.get(id),commands,reg);
 next.forEach(row=>rows.set(row.id,row));log.set(commands[0].key,sha(commands))
}
const go=c=>run([c]),reject=(c,msg,r)=>assert.throws(()=>run([c],r),new RegExp(msg));
go(cmd(1,'stage'));assert.equal(rows.get(1).current,'V2');go(cmd(1,'cancel'));assert.equal(rows.get(1).pending,null);
go(cmd(1,'stage'));const promotion=cmd(1,'approve'),stale=cmd(1,'approve');go(promotion);
assert.equal(rows.get(1).current,'V3');assert.equal(sha([...rows].slice(1)),initial);
const once=sha([...rows]);go(promotion);assert.equal(sha([...rows]),once);reject(stale,'stale');
console.log('single, cancel, lost acknowledgement retry, double-click PASS. Unchanged 999',initial);
go(cmd(1,'rollback'));assert.equal(rows.get(1).current,'V2');assert.equal(rows.get(1).currentDigest,R.V2.digest);
assert.equal(before,sha([...orders]));console.log('rollback PASS data before/after',before);
reject(cmd(2,'wave','V99'),'unknown');
for(const [patch,msg] of [[{complete:false},'incomplete'],[{tested:false},'incomplete'],[{mode:'production'},'unsafe'],[{config:'preview'},'unsafe'],[{bindings:['production']},'unsafe'],[{min:2},'schema'],[{max:0},'schema'],[{plans:['other']},'plan'],[{digest:'a'.repeat(64)},'drift']])reject(cmd(2),msg,{...R,V3:{...R.V3,...patch}});
const group=(start,n,fault=0)=>Array.from({length:n},(_,i)=>cmd(start+i,'wave','V3',fault));
run(group(1,1));run(group(2,9));const ten=sha([...rows]);
assert.throws(()=>run(group(11,40,31)),/health/);assert.equal(sha([...rows]),ten);
run(group(11,40));for(let i=51;i<=1000;i+=50)run(group(i,50));
assert([...rows.values()].every(r=>r.current==='V3'));assert.equal(before,sha([...orders]));
assert.throws(()=>run(group(1,51)),/size/);
console.log('fault #31: 10 retained, 40 aborted, resumed to 1000; validation and limits PASS');
for(const release of Object.values(R)){
 const prefix='/platform/releases/'+release.digest+'/';
 assert(files[prefix+'index.html'].includes(release.digest));assert(files[prefix+'view.js']);assert.equal(files[prefix+'index.html'].includes('اختيار اليوم'),release.id==='V3')
}
assert.notEqual(R.V2.digest,R.V3.digest);
console.log('distinct asset roots PASS',R.V2.digest,R.V3.digest)
