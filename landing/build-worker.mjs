import {readFile,writeFile} from "node:fs/promises";
const types = {"/index.html":"text/html; charset=utf-8","/styles.css":"text/css; charset=utf-8","/app.js":"application/javascript; charset=utf-8","/saudi-riyal.svg":"image/svg+xml"};
const files = Object.fromEntries(await Promise.all(Object.keys(types).map(async path=>[path,await readFile(new URL("."+path,import.meta.url),"utf8")])));
const output = `const files = ${JSON.stringify(files)};
const types = ${JSON.stringify(types)};
export default {fetch(request) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", {status:405,headers:{allow:"GET, HEAD"}});
  const url = new URL(request.url);
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!Object.hasOwn(files,path)) return new Response("الصفحة غير موجودة.", {status:404,headers:{"Content-Type":"text/plain; charset=utf-8"}});
  return new Response(request.method === "HEAD" ? null : files[path], {headers:{
    "Content-Type":types[path],
    "Cache-Control":path === "/index.html" ? "no-cache" : "public, max-age=300",
    "Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://shocujuravtryqqqtrkv.supabase.co; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"strict-origin-when-cross-origin"
  }});
}};`;
if(!process.argv[2]) throw Error("Provide the output Worker path.");
await writeFile(process.argv[2],output);
