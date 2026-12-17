// Run from repository root in an isolated checkout. No network or deployment.
import fs from 'node:fs';
import z from 'node:zlib';
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
const {ML_PUBLIC_URL:url,ML_PUBLIC_KEY:key}=process.env;
if(!/^https:\/\/[a-z]{20}\.supabase\.co$/.test(url)||!/^sb_publishable_[\w-]+$/.test(key))throw Error('Supply public client configuration at build time only');
const read=p=>fs.readFileSync('recovery/'+p,'utf8').replaceAll('__PROJECT_URL__',url).replaceAll('__PROJECT_WS__',url.replace('https:','wss:')).replaceAll('__PUBLIC_KEY__',key);
const {layers,endings,site}=JSON.parse(read('map.json')),expected=JSON.parse(read('sha256.json'));
const expand=x=>typeof x==='string'?read(x):Object.fromEntries(Object.entries(x).map(([k,v])=>[k,expand(v)]));
const modules={'tenant-router':{'worker.mjs':read('router/worker.mjs')},'platform-dashboard':{'worker.js':read('platform/worker.js')}};
for(const [i,p] of ['platform/index.html','platform/platform.js','platform/platform.css','platform/config.js','../vendor/supabase.js','../vendor/qrcode-generator.js'].entries())
 modules['platform-dashboard']['file-'+i+'.js']='export default '+JSON.stringify(read(p))+endings[i];
modules.landing={'worker.mjs':read('site/worker.mjs.in').replace('@@site@@',()=>JSON.stringify(Object.fromEntries(site.map(p=>[p,read('site'+p)]))))};
modules['shared-pilot']={'worker.mjs':read('shared/worker.mjs.in').replace(/@@(gzip|json):(\w+)@@/g,(_,type,name)=>{
 const raw=JSON.stringify(expand(layers[name]));
 if(type==='json')return raw;
 if(name==='workspaces'){
  const pinned=read('compressed/workspaces.b64');
  if(z.gunzipSync(Buffer.from(pinned,'base64')).toString()===raw)return pinned;
 }
 return z.gzipSync(raw,{level:6}).toString('base64');
})};
export function compare(candidate){
 const errors=[];
 for(const w of new Set([...Object.keys(expected),...Object.keys(candidate)]))
 for(const p of new Set([...Object.keys(expected[w]||{}),...Object.keys(candidate[w]||{})]))
 if(!candidate[w]?.[p]||hash(candidate[w][p])!==expected[w]?.[p])errors.push(w+'/'+p);
 return errors;
}
export function parseMultipart(text){
 const result={};
 for(const part of text.split('\r\n--'+text.split('\r\n')[0].slice(2))){
  const name=part.match(/Content-Disposition: form-data; name="([\w.-]+)"/)?.[1];
  if(!name)continue;
  if(Object.hasOwn(result,name))throw Error('duplicate part');
  result[name]=part.slice(part.indexOf('\r\n\r\n')+4);
 }
 return result;
}
export {modules};
const drift=compare(modules);
if(drift.length)throw Error('Source drift: '+drift.join(', '));
if(process.env.ML_EXPORT_DIR){
 const live=Object.fromEntries(Object.keys(expected).map(w=>[w,parseMultipart(fs.readFileSync(process.env.ML_EXPORT_DIR+'/'+w,'utf8'))]));
 const diff=compare(live);
 if(diff.length)throw Error('Deployment drift: '+diff.join(', '));
 console.log('MATCH: exported modules');
}
if(process.env.ML_OUT){
 const out=process.env.ML_OUT;
 if(!out.startsWith('/')||fs.existsSync(out))throw Error('Use a fresh absolute directory outside the repository');
 for(const [w,parts] of Object.entries(modules)){
  fs.mkdirSync(out+'/'+w,{recursive:true,mode:0o700});
  for(const [p,v] of Object.entries(parts))fs.writeFileSync(out+'/'+w+'/'+p,v,{mode:0o600,flag:'wx'});
 }
}
console.log('MATCH: 10 modules across four Workers');
