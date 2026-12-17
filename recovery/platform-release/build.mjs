import {modules} from '../build.mjs';
import fs from 'node:fs';
const read=p=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
const parts={...modules['platform-dashboard']};
function change(name,edits){
  let s=parts[name];
  for(const [a,b] of edits){
    if(s.split(a).length!==2)throw Error("Mismatch "+a);
    s=s.replace(a,()=>b);
  }
  parts[name]=s;
}
const literal=s=>JSON.stringify(s).slice(1,-1);
change('file-0.js',[
 ["form-action 'self'","form-action 'self' https://menulak-preview-v3.rgqr-42.workers.dev"],
 ["package-access-1","platform-releases-1"],
 [literal('<button type="button" data-page="history">'),literal('<button type="button" data-page="releases" id="nav-releases" hidden><span class="nav-icon nav-history" aria-hidden="true"></span>إدارة الإصدارات</button><button type="button" data-page="history">')]
]);
change('file-1.js',[
 ["const names = {",literal('const names = {releases:"إدارة الإصدارات",')],
 [literal('["requests","feedback"].includes(current.page)'),literal('["requests","feedback","releases"].includes(current.page)')],
 [literal('$("nav-access").hidden ='),literal('$("nav-releases").hidden = $("nav-access").hidden =')],
 ["const pages = {","const pages = {releases:viewReleases,"],
 ["  function render() {",literal(read("dashboard.js"))+"  function render() {"]
]);
change('worker.js',[
 ["  fetch(request) {",'  fetch(request,env) {\n    if(new URL(request.url).pathname==="/api/preview-pass")return previewPass(request,env);'],
 ['"no-referrer"','"strict-origin"']
]);
parts['worker.js']+='\n'+read('endpoint.js');
export default parts;
