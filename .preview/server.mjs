const platformOrigin='https://admin.menulak.site';
const issuer={"kty":"EC","key_ops":["verify"],"ext":true,"crv":"P-256","x":"T19pM-tRMR7-IK22dz9OYxNAbF0zED_B09eWQdaTBHM","y":"XnnmGF4jfC4STnSvTwP5XRZ9bN_NxnZZVvcdyNNvDhI"};
const previewTargets={menu:'/',store:'/admin/',branch:'/b/admin/',orders:'/admin/?view=orders-panel',platform:'/platform/',releases:'/platform/releases/'};
async function validPreviewPass(raw,initial=false){
 try {
  if(!/^\d{13}:[a-z]+:[a-f0-9-]{36}:[a-f0-9]{128}$/.test(raw))return null;
  const [issued,target,nonce,hex]=raw.split(':'),age=Date.now()-Number(issued);
  if(age< -5000||age>(initial?60000:1800000)||!Object.hasOwn(previewTargets,target))return null;
  const key=await crypto.subtle.importKey('jwk',issuer,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const message='menulak-preview-v3|'+issued+':'+target+':'+nonce;
  const ok=await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,Uint8Array.from(hex.match(/../g),v=>parseInt(v,16)),new TextEncoder().encode(message));
  return ok?previewTargets[target]:null
 }catch{return null}
}
const mime={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml',woff:'font/woff',png:'image/png',webp:'image/webp'};
const policy="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
export default {async fetch(req){
 const url=new URL(req.url),path=url.pathname.replace(/^\/b\//,'/');
 const headers={'Content-Security-Policy':policy,'Cache-Control':'no-store','X-Preview-Git':revision,'X-Robots-Tag':'noindex, nofollow, noarchive','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Type':mime.html};
 const reply=(body,status=200)=>new Response(req.method==='HEAD'?null:body,{headers,status});
 const gate=(err=false)=>{
  headers['Referrer-Policy']='same-origin';headers['Content-Security-Policy']=policy.replace("form-action 'none'","form-action 'self'");
  return reply('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>دخول المعاينة</title><body style="background:#f6f3eb;color:#183f33;font:17px/1.8 system-ui;padding:8vw"><form autocomplete="off" method="post" style="max-width:380px;margin:auto;background:white;border-radius:24px;padding:28px"><b>منيو لك · '+version+'</b><h2>دخول المعاينة الخاصة</h2><label>رمز المعاينة فقط<input required name="access" type="password" autocomplete="off" dir="ltr" style="display:block;box-sizing:border-box;width:100%;padding:12px;border:1px solid #aaa;border-radius:9px"></label><p>'+(err?'الرمز غير صحيح. حاول مرة ثانية.':'لا تستخدم بيانات حسابك الحقيقي.')+'</p><button style="width:100%;padding:12px;background:#174232;color:white;font:inherit;border:0;border-radius:9px">دخول المعاينة</button></form></body></html>',err?403:401)
 };
 const restricted=path.startsWith('/admin/')||path.startsWith('/platform/');
 const page=path.endsWith('/')||path.endsWith('/index.html');
 const cookie='__Host-mlpreview';
 if(path==='/session'&&req.method==='POST'){
   if(url.origin!=='https://menulak-preview-v3.rgqr-42.workers.dev'||req.headers.get('origin')!==platformOrigin||!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')||Number(req.headers.get('content-length'))>512)return reply(null,403);
   const value=new URLSearchParams(await req.text()).get('proof')||'';
   const target=await validPreviewPass(value,true);
   if(!target)return reply('انتهت صلاحية الرابط. افتح المعاينة مجددًا من لوحة منيو لك.',403);
   headers['Set-Cookie']=cookie+'='+value+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=1800';
   headers.Location=target;return reply(null,303)
 }
 if(req.method==='POST'&&restricted&&page&&Object.hasOwn(files,path.endsWith('/')?path+'index.html':path)){
   if(req.headers.get('Origin')!==url.origin||!req.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')||Number(req.headers.get('Content-Length')||0)>256)return reply(null,403);
   const value=new URLSearchParams(await req.text()).get('access')||'';
   if(!/^[\w-]{24}$/.test(value)||await digest(value)!==verifier)return gate(true);
   headers['Set-Cookie']=cookie+'='+value+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800';
   headers.Location=url.pathname+url.search;return reply(null,303)
 }
 if(!['GET','HEAD'].includes(req.method))return reply(null,405);
 if(path==='/exit'){headers['Set-Cookie']=cookie+'=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0';headers.Location='/';return reply(null,303)}
 if(['/admin','/platform','/site','/b','/platform/releases'].includes(path)){headers.Location=url.pathname+'/';return reply(null,302)}
 const key=path.endsWith('/')?path+'index.html':path;
 if(!Object.hasOwn(files,key))return reply('المسار غير متاح',404);
 if(restricted){
   const token=(req.headers.get('Cookie')||'').split(/; */).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
   if(!token||(await digest(token)!==verifier&&!await validPreviewPass(token)))return page?gate():reply(null,401)
 }
 headers['Content-Type']=mime[key.split('.').pop()];
 const raw=files[key];return reply(typeof raw==='string'?raw:Uint8Array.from(atob(raw.b64),c=>c.charCodeAt(0)))
}};
