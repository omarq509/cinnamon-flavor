// Run from repo root. With no file, only read the five named Workers via the Cloudflare API.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {parseMultipart} from '../build.mjs';
const {active}=JSON.parse(fs.readFileSync('recovery/ops/evidence.json'));
const {CF_ACCOUNT_ID:id,CF_READ_TOKEN:token}=process.env;
const observed=process.argv[2]?JSON.parse(fs.readFileSync(process.argv[2])):{};
if(!process.argv[2]){
 if(!/^[a-f0-9]{32}$/.test(id)||!token)throw Error('Use a read-only Cloudflare API token outside Git');
 for(const w of Object.keys(active)){
  async function get(path){
   const res=await fetch('https://api.cloudflare.com/client/v4/accounts/'+id+'/workers/scripts/menulak-'+w+path,{redirect:'error',headers:{Authorization:'Bearer '+token}});
   if(!res.ok)throw Error(w+' '+res.status);
   return path?(await res.json()).result:res.text()
  }
  const first=(await get('/deployments')).deployments[0];
  const entries=parseMultipart(await get(''));
  const hashes=Object.fromEntries(Object.entries(entries).map(([k,v])=>[k,createHash('sha256').update(v).digest('hex')]));
  const names=(await get('/settings')).bindings.map(x=>x.name);
  if((await get('/deployments')).deployments[0].id!==first.id)throw Error('deployment moved');
  observed[w]=[first.versions,hashes,names]
 }
}
const sort=o=>JSON.stringify(Object.entries(o).sort(([a],[b])=>a.localeCompare(b)));
for(const [w,[versions,hashes,names]] of Object.entries(active)){
 const [v,h,n]=observed[w]||[[],{},[]];
 const same=sort(hashes)===sort(h)&&names.slice().sort().join()===n.slice().sort().join()&&
  versions.length===v.length&&versions.every((x,i)=>x.version_id===v[i].version_id&&x.percentage===v[i].percentage);
 console.log(w,same?'MATCH':'BLOCK');
 if(!same)process.exitCode=1;
}
