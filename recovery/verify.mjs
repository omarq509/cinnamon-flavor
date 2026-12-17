import {modules,compare} from './build.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
const altered=structuredClone(modules);
altered.landing['worker.mjs']+=' ';
assert.deepEqual(compare(altered),['landing/worker.mjs']);
const fixture={slug:'fixture',schema:'ml_menu_01',imageBucket:'ml_menu_01-images',name:'Demo',published:true,templateRelease:'cinnamon-v1'};
globalThis.fetch=async url=>{assert.equal(url,'https://local.invalid/rest/v1/rpc/ml_menu_runtime');return Response.json(fixture)};
const load=async s=>(await import('data:text/javascript;base64,'+Buffer.from(s).toString('base64'))).default;
const app=await load(modules['shared-pilot']['worker.mjs']);
const request=url=>app.fetch(new Request(url),{SUPABASE_URL:'https://local.invalid',SUPABASE_PUBLISHABLE_KEY:'demo'});
let assets={};
for(const page of ['/','/admin/','/track.html']){
 const url='https://fixture.menulak.site'+page;
 const r=await request(url);assert.equal(r.status,200);
 assert.equal(r.headers.get('X-Menu-Template'),'cinnamon-v1');
 const html=await r.text();
 for(const [,src] of html.matchAll(/(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]+)?)"/g)){
  const asset=new URL(src.replaceAll('&amp;','&'),url);
  if(asset.pathname==='/config.js')continue;
  const response=await request(asset.href);
  assert.equal(response.status,200,src);
  assets[asset.pathname+asset.search]=hash(Buffer.from(await response.arrayBuffer()));
 }
}
assert(Object.keys(assets).length>25);
fixture.templateRelease='cinnamon-v1-workspaces1';
assert.equal((await request('https://fixture.menulak.site/')).status,503);
console.log('Resolved static assets',Object.keys(assets).length,hash(JSON.stringify(assets)),'unsupported shell blocked. Drift test passed.');
