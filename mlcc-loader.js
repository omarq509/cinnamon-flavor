(async()=>{
 const script=document.currentScript,base=new URL(script.dataset.transport)
 if(!/^https:\/\/[a-z0-9-]+\.menulak\.site$/.test(base.origin))return
 const path=location.pathname
 const prior={'/':'/ml-prior.txt','/index.html':'/ml-prior.txt','/track.html':'/ml-prior-track.txt','/admin/':'/admin/ml-prior.txt','/admin/index.html':'/admin/ml-prior.txt'}
 try{
  const endpoint=new URL(base.origin)
  endpoint.pathname=path;endpoint.search=location.search
  let r=await fetch(endpoint,{cache:'no-store',credentials:'include',redirect:'error'})
  if(r.status===409&&r.headers.get('X-MenuLak-Previous')==='1'&&Object.hasOwn(prior,path))
    r=await fetch(prior[path],{cache:'no-store',redirect:'error'})
  if(!r.ok&&r.status!==410)throw Error()
  const html=await r.text()
  if(!/^\s*<!doctype html/i.test(html))throw Error()
  document.open();document.write(html);document.close()
 }catch{document.body.textContent='تعذّر تحميل الصفحة، حدّث الصفحة للمحاولة مرة أخرى.'}
})()
