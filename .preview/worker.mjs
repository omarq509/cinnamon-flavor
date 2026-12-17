// Deploy only to the independent preview Worker. Replace __GIT_SHA__ with the reviewed commit.
const sha="__GIT_SHA__";
const allowed=new Set(["/index.html","/style.css","/menu-theme.js","/config.js","/vendor/supabase.js","/menu-data.js","/shared.js","/branding.js","/site-settings.js","/options.js","/orders-core.js","/orders-api.js","/loyalty.js","/loyalty-balance.js","/menu-growth.js","/menu-management.js","/premium.js","/feedback.js","/checkout.js","/menu.js"]);
const types={html:"text/html; charset=utf-8",js:"text/javascript; charset=utf-8",css:"text/css; charset=utf-8",woff:"font/woff",woff2:"font/woff2",png:"image/png",webp:"image/webp",svg:"image/svg+xml",jpg:"image/jpeg"};
const policy="default-src 'none'; connect-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export default {async fetch(request){
  if(!["GET","HEAD"].includes(request.method))return new Response(null,{status:405});
  let path=new URL(request.url).pathname;
  if(path==="/")path="/index.html";
  if(!allowed.has(path)&&!/^\/assets\/(?:images\/|fonts\/)?[\w.-]+\.(woff2?|png|webp|svg|jpg)$/.test(path))return new Response(null,{status:404});
  const headers={"Content-Type":types[path.split(".").pop()],"Content-Security-Policy":policy,"X-Robots-Tag":"noindex, nofollow","Cache-Control":"no-store","X-Preview-Git":sha,"X-Content-Type-Options":"nosniff"};
  let body;
  if(path==="/config.js")body="window.CF_CONFIG={preview:true};";
  else if(path==="/vendor/supabase.js")body="// Offline";
  else if(path==="/checkout.js")body="window.CFCheckout={bind:()=>({updateDock(){},setEnabled(){},productAction(){return null}})};";
  else {
    const src=await fetch("https://raw.githubusercontent.com/omarq509/cinnamon-flavor/"+sha+path,{redirect:"error",cf:{cacheEverything:true,cacheTtlByStatus:{"200-299":86400,"400-599":0}}});
    if(!src.ok)return new Response("Preview asset unavailable",{status:502});
    if(path==="/index.html")body=(await src.text())
      .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,"")
      .replace(/<div id="preview-banner"[\s\S]*?<\/div>/,'<div id="preview-banner" class="wrap" style="padding:10px;text-align:center;background:#244636;color:white;border-radius:14px;margin:12px auto"><b>معاينة <bdi>v3</bdi></b> · للعرض فقط · بيانات تجريبية <small dir="ltr">'+sha.slice(0,8)+'</small></div>')
      .replace("</head>","<style>#order-dock,#quick-loyalty-open,#feedback-open,#footer-whatsapp,.menulak-credit,.order-dialog{display:none!important}</style></head>");
    else if(path==="/shared.js")body=(await src.text()).replace(/const preview = .*?;/,"const preview = true;");
    else body=src.body;
  }
  return new Response(request.method==="HEAD"?null:body,{headers});
}};