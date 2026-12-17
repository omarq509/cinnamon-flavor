import vm from 'node:vm';
import lab from '/tmp/lab.mjs';
import assert from 'node:assert/strict';
const store=new Map();
const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
async function sandbox(path){
 const ctx={Event,dispatchEvent(){},crypto,localStorage:storage,sessionStorage:storage,console,location:new URL('https://lab.invalid'+path),navigator:{},URL,URLSearchParams,addEventListener(){},document:{addEventListener(){},querySelector:()=>null},setTimeout,clearTimeout};
 ctx.window=ctx;
 vm.createContext(ctx);
 for(const n of ['lab','menu-data','shared','site-settings','options','orders-core','orders-api','menu-growth','loyalty','premium']){
 const src=await (await lab.fetch(new Request('https://lab.invalid/'+n+'.js'))).text();
 vm.runInContext(src,ctx,{filename:n})
 }
 assert(!ctx.CF.client);await ctx.CFSettings.load();return ctx
}
let a=await sandbox('/admin/'),m=await sandbox('/'),b=await sandbox('/b/'),t=await sandbox('/track.html');
const rows=async c=>(await c.CF.loadMenu()).products;
const product=(await rows(m))[0];console.log(product.name,product.price);
let copy={...product,name:'منتج الاختبار',price:13};delete copy.id;
a.CF.changePreviewMenu('products',null,copy);
let inserted=(await rows(m)).find(x=>x.name===copy.name);assert(inserted);
assert(!(await rows(b)).find(x=>x.name===copy.name));
a.CF.changePreviewMenu('products',inserted.id,{price:17});
assert.equal((await rows(m)).find(x=>x.id===inserted.id).price,17);
const create=(id,qty=1,name='تجربة')=>m.CFOrders.place({customer_name:name,mode:'table',phone:'0500000000'},[{product_id:product.id,quantity:qty}],500*qty,id);
const id=crypto.randomUUID();const first=await create(id);assert.equal((await create(id)).number,first.number);
assert.equal(a.CFOrders.previewOrders().length,1);
assert.equal(b.CFOrders.previewOrders().length,0);
assert.equal(await b.CFOrders.track(first.token),null);
const status=async()=> (await t.CFOrders.track(first.token)).status;
assert.equal(await status(),'new');const original=await a.CFOrders.get(first.number);
await a.CFOrders.advance(original);assert.equal(await status(),'preparing');
await assert.rejects(a.CFOrders.advance(original),/CONFLICT/);
await a.CFOrders.advance(await a.CFOrders.get(first.number));assert.equal(await status(),'delivered');
console.log('PASS product add/edit, branch separation, replay, stale status, tracking');
for(let q of [0,-1,9999999])await assert.rejects(create(crypto.randomUUID(),q),/DETAILS/);
await assert.rejects(create(crypto.randomUUID(),1,''),/DETAILS/);
await a.CFSettings.save(false);await m.CFSettings.load();await assert.rejects(create(crypto.randomUUID()),/DISABLED/);
await a.CFSettings.save(true);await m.CFSettings.load();await create(crypto.randomUUID());
const service=a.Lab.client({menu:{orders:false,branch_limit:1},complete:{orders:true,branch_limit:3,loyalty:true,tables:true}});
await service.rpc('ml_set_store_access',{p_plan:'menu'});assert.equal(await m.CFSettings.load(),false);assert(a.Lab.locked('orders-panel'));
await service.rpc('ml_set_store_access',{p_plan:'complete'});assert.equal(await m.CFSettings.load(),true);
console.log('PASS ordering off/on, plan restriction and recovery')
await a.CFLoyalty.save(true,300);assert((await m.CFLoyalty.load()).enabled);assert(!(await b.CFLoyalty.load()).enabled);
await a.CFLoyalty.save(false,300);assert(!(await m.CFLoyalty.load()).enabled);
await service.rpc('ml_set_store_access',{p_plan:'custom',p_custom:{branch_limit:2,orders:true,tables:true,loyalty:true}});
await service.rpc('ml_set_dashboard_tools',{p_locked:['products-panel']});assert(a.Lab.locked('products-panel'));
await service.rpc('ml_set_dashboard_tools',{p_locked:[]});assert(!a.Lab.locked('products-panel'));
const table=await sandbox('/?src=seat-1-0000000000000001');assert.equal(await table.CFMenuGrowth.confirmedTable(),1);
console.log('PASS loyalty off/on isolation, custom tools, seat 1')
