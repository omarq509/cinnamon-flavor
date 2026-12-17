// PREVIEW_SHA and PREVIEW_HASH are build inputs. Deploy only to an isolated workers.dev script.
import {readFileSync as read} from 'node:fs';
const revision=process.env.PREVIEW_SHA,verifier=process.env.PREVIEW_HASH,version=process.env.PREVIEW_VERSION||'v3';
if(!/^[a-f0-9]{40}$/.test(revision)||!/^[a-f0-9]{64}$/.test(verifier)||!/^v[0-9]+$/.test(version))throw Error('Invalid release inputs');
const files={};
function replace(s,from,to){if(!s.includes(from))throw Error('Check preview hook: '+from);return s.replace(from,to)}
const sources=['index.html','track.html','admin/index.html','platform/index.html','site/index.html'];
const overlay=p=>/^(platform|site)\//.test(p)?'.preview/'+p:p;
for(const path of sources){
 let html=read(overlay(path),'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/gi,'').replace(/<script[^>]+src="[^"]*(config|vendor\/supabase)\.js[^"]*"><\/script>/g,'').replace(/<div id="preview-banner"[\s\S]*?<\/div>/,'<div hidden id="preview-banner" style="display:none"></div>').replace('https://menulak.site/','/site/');
 for(const match of html.matchAll(/(?:src|href)="([^"?]+\.(?:js|css))\b/g)){
   const key=new URL(match[1],'https://preview.invalid/'+path).pathname;
   files[key]=read(overlay(key.slice(1)),'utf8')
 }
 const privatePage=/^(admin|platform)/.test(path);
 const banner='<div style="position:relative;z-index:10;text-align:center;padding:8px;background:#163d32;color:#fff;font:14px/1.7 system-ui;overflow-wrap:anywhere"><b id="lab-label">معاينة '+version+' · '+revision.slice(0,8)+'</b> · بيانات وهمية على هذا المتصفح فقط '+(privatePage?'<a style="color:white" href="/exit">قفل المعاينة</a>':' · استخدم بيانات وهمية فقط')+'</div>';
 files['/'+path]=html.replace('<head>','<head><script src="/lab.js"></script>').replace(/<body[^>]*>/,m=>m+banner).replaceAll('autocomplete="current-password"','autocomplete="off"')
}
for(const p of Object.keys(files)){
 if(!p.endsWith('.js')||p.startsWith('/vendor/')||p.startsWith('/site/')||p.startsWith('/platform/'))continue;
 files[p]=files[p].replace(/\blocalStorage\b/g,'Lab.local').replace(/\bsessionStorage\b/g,'Lab.sessionStore')
}
files['/shared.js']=replace(files['/shared.js'],'config.preview === true && ["localhost", "127.0.0.1", "::1"].includes(location.hostname)','true');
files['/admin/admin.js']=replace(files['/admin/admin.js'],'if(preview){\n    $("admin-preview-banner")','if(preview && Lab.demoLogin){showLogin()}else if(preview){\n    $("admin-preview-banner")');
files['/menu-growth.js']=replace(files['/menu-growth.js'],'function previewSourceActive(code) {','function previewSourceActive(code) { if(tableNumber(code)&&!Lab.rights().tables)return false;');
files['/orders-api.js']=replace(files['/orders-api.js'],'const orders = localOrders();\n      const existing = orders.find(order => order.request_id === requestId);',
  'if(!items.length||items.length>30||items.some(i=>!Number.isInteger(i.quantity)||i.quantity<1||i.quantity>20)||items.reduce((n,i)=>n+i.quantity,0)>50)throw Error("CF_ORDER_DETAILS");\n      const orders = localOrders();\n      const existing = orders.find(order => order.request_id === requestId);');
files['/tracking.js']=replace(files['/tracking.js'],'const token = location.hash.slice(1);','const token = location.hash.slice(1)||CFOrders.previewOrders().find(o=>o.tracking_token)?.tracking_token;');
files['/lab.js']=read('.preview/runtime.js','utf8');
for(const name of JSON.parse(read('.preview/assets.json','utf8')))files[name]={b64:read('.'+name).toString('base64')};
files["/site/saudi-riyal.svg"]=read(".preview/site/saudi-riyal.svg","utf8");
import {attach} from './releases/build.mjs';
attach(files,revision);
const bundle=JSON.stringify(files);
if(/sb_publishable_|shocujuravtryqqqtrkv|TRUNCATED|service_role/.test(bundle))throw Error('Rejected preview bundle');
process.stdout.write('const revision="'+revision+'",version="'+version+'",verifier="'+verifier+'",files='+bundle+';\n'+read('.preview/server.mjs','utf8'));
