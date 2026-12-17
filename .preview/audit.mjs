import lab from '/tmp/lab.mjs';
import {readFileSync as read} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const base='https://lab.invalid';
const call=(p,opts={})=>lab.fetch(new Request(base+p,opts));
const post=(value,origin=base)=>({method:'POST',headers:{'Content-Length':String(value.length+7),'Content-Type':'application/x-www-form-urlencoded','Origin':origin},body:'access='+value});
const secret=process.env.PREVIEW_TEST_CODE;
const grant=await call('/admin/',post(secret));
assert.equal(grant.status,303);
const cookie=grant.headers.get('set-cookie').split(';')[0];
for(const p of ['/admin/','/b/admin/','/platform/','/admin/admin.js','/platform/platform.js','/admin/index.html','/platform/?login']){
 assert.equal((await call(p)).status,401);assert.equal((await call(p,{headers:{cookie}})).status,200)
}
for(const p of ['/rpc','/rest/v1','/auth/v1/otp','/config.js','/vendor/supabase.js','/.preview/server.mjs'])assert.equal((await call(p)).status,404);
for(const method of ['POST','PUT','PATCH','DELETE'])assert.equal((await call('/',{method})).status,405);
assert.equal((await call('/admin/',post('wrong'))).status,403);
assert.equal((await call('/admin/',post(secret,'https://example.invalid'))).status,403);
for(const path of ['/','/admin/','/b/','/b/admin/','/platform/','/site/','/track.html']){
 const r=await call(path,{headers:{cookie}}),html=await r.text();
 assert.match(r.headers.get('content-security-policy'),/connect-src 'none'/);assert.match(r.headers.get('x-robots-tag'),/noindex/);
 assert(html.includes('/lab.js'));assert(!html.includes('config.js'));
 for(const [,file] of html.matchAll(/(?:src|href)="([^"?]+\.(?:js|css|woff|webp|png|svg))\b/g)){
  const k=new URL(file,base+path).pathname;
  const res=await call(k,{headers:{cookie}});assert.equal(res.status,200,k);
  if(k.endsWith('.js'))new vm.Script(await res.text(),{filename:k});
 }
}
console.log('PASS gate, cross-site denial, no API, noindex, CSP, methods, script syntax and asset graph')
const hub='/platform/releases/';
assert.equal((await call(hub)).status,401);
const html=await (await call(hub,{headers:{cookie}})).text();
const app=html.match(/src="(app-[a-f0-9]+.js)"/)[1];
assert.equal((await call(hub+app)).status,401);
const code=await (await call(hub+app,{headers:{cookie}})).text();
new vm.Script(code);
const catalog=JSON.parse(code.split('\n')[0].slice(14,-1));
for(const pkg of Object.values(catalog)){
 const path=hub+pkg.digest+'/';
 assert.equal((await call(path)).status,401);
 const res=await call(path,{headers:{cookie}});
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
 assert((await res.text()).includes(pkg.digest));
 new vm.Script(await (await call(path+'view.js',{headers:{cookie}})).text());
}
assert.equal((await call(hub+'unknown/view.js',{headers:{cookie}})).status,404);
console.log('PASS protected release hub, both pinned views, cache policy and unknown version');
