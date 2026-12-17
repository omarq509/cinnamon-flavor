async function previewPass(request,env) {
  const reply=(status,body={})=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
  const origin="https://admin.menulak.site";
  if(request.method!=="POST"||new URL(request.url).origin!==origin||request.headers.get("Origin")!==origin)return reply(422);
  const auth=request.headers.get("Authorization");
  if(!auth?.startsWith("Bearer "))return reply(401);
  try {
    const {target}=await request.json();
    if(!["menu","store","branch","orders","platform","releases"].includes(target))return reply(400);
    const cfg=JSON.parse(file3.slice(file3.indexOf("{"),file3.lastIndexOf("}")+1));
    const date=new Date().toISOString().slice(0,10);
    const result=await fetch(cfg.supabaseUrl+"/rest/v1/rpc/ml_console_snapshot",{
      method:"POST",redirect:"error",headers:{Authorization:auth,apikey:cfg.supabaseKey,"Content-Type":"application/json"},
      body:JSON.stringify({p_from:date,p_to:date})
    });
    if(!result.ok)return reply(result.status===401?401:502);
    if((await result.json())?.admin!==true)return reply(403);
    const payload=Date.now()+":"+target+":"+crypto.randomUUID();
    const key=await crypto.subtle.importKey("jwk",JSON.parse(env.PREVIEW_SIGNING_JWK),{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
    const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,new TextEncoder().encode("menulak-preview-v3|"+payload));
    return reply(200,{proof:payload+":"+Array.from(new Uint8Array(sig),b=>b.toString(16).padStart(2,"0")).join("")});
  }catch{return reply(503)}
}
