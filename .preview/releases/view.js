"use strict";
(async()=>{
 const query=new URLSearchParams(location.search),id=Number(query.get('id'));
 if(!Number.isInteger(id)||id<1||id>1000)throw Error();
 const row=await ReleaseDB.read('versions',id),data=await ReleaseDB.read('business',id);
 const info=catalog[row.current];
 if(!info||row.currentDigest!==info.digest||info.digest!==document.body.dataset.hash){
  document.querySelector('h1').textContent='تغيّر الإصدار. افتح المنيو مجددًا من الإدارة.';document.querySelector('.feature')?.remove();return
 }
 document.querySelector('h1').textContent=row.name;
 document.querySelector('#info').textContent='المنشأة '+id+' · '+row.current+' · '+row.template;
 for(const [label,price] of data.products){
  const el=document.createElement('article'),v=document.createElement('b');
  v.textContent=price+' '+data.settings.currency;el.append(label,v);document.querySelector('main').append(el)
 }
 document.querySelector('footer').textContent='طلبات محفوظة '+data.orders.length+' · '+(data.settings.orders?'استقبال الطلبات متاح':'عرض فقط');
})().catch(()=>document.querySelector('h1').textContent='تعذّر التحقق من الإصدار. ارجع إلى الإدارة.');
