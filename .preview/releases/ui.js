"use strict";
(()=>{
 const $=id=>document.getElementById(id),E=ReleaseEngine,D=ReleaseDB;
 const labels={stable:'مستقر',active:'تم التحديث',rolled:'تم الرجوع',ready:'جاهز للاعتماد',cancelled:'أُلغي التحديث',stage:'تجهيز التحديث',cancel:'إلغاء التحديث',approve:'اعتماد V3',rollback:'رجوع إلى V2',wave:'اعتماد دفعة'};
 const fmt=t=>t?new Date(t).toLocaleString('ar-SA-u-ca-gregory-nu-latn',{dateStyle:'short',timeStyle:'short'}):'نسخة البداية';
 const notice=(s,error=false)=>{$('msg').textContent=s;$('msg').className=error?'error':'';if(s)$('msg').scrollIntoView({block:'nearest'})};
 const node=(tag,text='')=>{const el=document.createElement(tag);el.textContent=text;return el};
 const button=(title,fn)=>{const b=node('button',title);b.onclick=fn;return b};
 let rows=[],history=[],page=0,planned=null,busy=false,paused=false,seq=0;
 const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('ml-release-events'):null;
 function confirm(title,message,commands){
  if(busy||$('confirm').open)return;
  planned=commands;$('title').textContent=title;$('explain').textContent=message;$('confirm').showModal()
 }
 function choose(row,action){
  const title=action==='rollback'?'الرجوع إلى '+row.previous:labels[action];
  confirm(title,row.name+' · '+(action==='stage'?'سيبقى الإصدار الحالي حتى الاعتماد.':action==='cancel'?'سيبقى المنيو على نسخته الحالية.':'سيتغير إصدار هذه المنشأة وحدها. لن تتغير بياناتها.'),[E.command(row,action,catalog)])
 }
 function draw(){
  const key=$('search').value.trim(),f=$('filter').value;
  const visible=rows.filter(r=>(!key||r.name.includes(key)||String(r.id)===key)&&(f==='all'||r.status===f||r.current===f));
  const pages=Math.max(1,Math.ceil(visible.length/10));page=Math.min(page,pages-1);
  $('page').textContent=(page+1)+' / '+pages+' · '+visible.length+' منشأة';
  $('prev').disabled=!page;$('next').disabled=page===pages-1;
  $('rows').replaceChildren();
  if(!visible.length)$('rows').append(node('p','لا توجد نتائج مطابقة.'));
  for(const row of visible.slice(page*10,page*10+10)){
   const a=node('article'),name=node('div'),state=node('div'),release=node('div'),actions=node('div');actions.className='actions';
   name.append(node('strong',row.name),node('small','#'+row.id+' · '+row.template));
   state.append(node('strong',labels[row.status]),node('small',fmt(row.updated)));
   release.append(node('bdi',row.current),node('small','السابق '+(row.previous||'—')+' · قاعدة '+row.schema));
   const link=node('a','فتح المنيو');link.href='./'+catalog[row.current].digest+'/?id='+row.id;link.target='_blank';link.rel='noopener';actions.append(link);
   const add=(label,action)=>actions.append(button(label,()=>choose(row,action)));
   if(row.pending){add('اعتماد','approve');add('إلغاء التحديث','cancel')}
   else if(row.current==='V2')add('تجهيز V3','stage');
   else if(row.previous)add('رجوع إلى '+row.previous,'rollback');
   a.append(name,release,state,actions);$('rows').append(a)
  }
 }
 function waves(){
  const count=rows.filter(r=>r.current==='V3').length;
  const candidates=rows.filter(r=>r.current==='V2'&&!r.pending);
  const size=count===0?1:count<10?9:count<50?40:50;
  return {count,list:candidates.slice(0,size)}
 }
 async function refresh(){
  const id=++seq;const [all,events]=await Promise.all([D.read('versions'),D.read('audit')]);
  if(id!==seq)return;
  rows=all;history=events.sort((a,b)=>b.time.localeCompare(a.time));
  const {count,list}=waves();
  $('old').textContent=rows.length-count;$('pending').textContent=rows.filter(r=>r.pending).length;
  $('active').textContent=count;$('progress').value=count;
  $('batch').disabled=!list.length;$('batch').textContent=paused?'استئناف بمراجعة الدفعة':count?'اعتماد الدفعة التالية':'بدء الاعتماد التدريجي';
  $('pause').disabled=paused||!list.length;
  $('undo').disabled=!history.some(x=>x.action==='wave'&&!x.reverted&&x.commands.every(c=>rows[c.id-1].revision===c.expected+1));
  $('wave').textContent=(paused?'الجولة متوقفة. ':'')+(list.length?'الدفعة التالية '+list.length+' من جميع المنشآت، بصرف النظر عن فلتر البحث. تُستثنى المعلّقة.':'لا توجد دفعات جاهزة.');
  $('log').replaceChildren(...history.slice(0,15).map(x=>node('p',fmt(x.time)+' · '+labels[x.action]+' · '+x.count+' · '+x.commands.slice(0,3).map(c=>'#'+c.id).join(' ')+(x.count>3?' …':''))));
  draw()
 }
 $('batch').onclick=()=>{
  const {list}=waves();if(!list.length)return;
  const fault=$('fault').checked?list[Math.floor(list.length/2)].id:0;
  confirm('اعتماد تدريجي','سيُحدّث '+list.length+' من المنشآت من رقم '+list[0].id+' إلى '+list.at(-1).id+' ضمن النطاق العام. '+(fault?'سيُحاكى خطأ للتحقق من إلغاء الدفعة كاملة.':'راجع المنيو بعد التنفيذ قبل متابعة الجولة.'),list.map(r=>E.command(r,'wave',catalog,'V3',fault)))
 };
 $('pause').onclick=()=>{paused=true;refresh();notice('توقفت الجولة دون تغيير أي منشأة. لا توجد دفعات تعمل في الخلفية.')};
 $('undo').onclick=()=>{
  const event=history.find(x=>x.action==='wave'&&x.commands.every(c=>rows[c.id-1].revision===c.expected+1));
  if(event)confirm('التراجع عن الدفعة','استعادة إصدار '+event.count+' منشأة من الدفعة التي تبدأ برقم '+event.commands[0].id+' بعد التحقق من عدم تغيرها.',event.commands.map(c=>E.command(rows[c.id-1],'rollback',catalog)))
 };
 $('accept').onclick=async()=>{
  if(!planned||busy)return;const cmds=planned;planned=null;busy=true;$('confirm').close();
  try{
   await D.write(cmds,catalog);channel?.postMessage('changed');
   if(cmds[0].action==='wave')paused=false;
   notice('تمت العملية على '+cmds.length+' من المنشآت. تحقق من المنيو وسجل العمليات.')
  }catch(e){
   paused=true;
   notice(({health:'فشل فحص السلامة التجريبي. أُلغيت الدفعة كاملة.',stale:'تغيرت النسخة في تبويب آخر. راجع الحالة المحدثة.',schema:'الإصدار غير متوافق مع البيانات.',drift:'تغير محتوى الإصدار. أعد المراجعة.'})[e.message]||'توقفت العملية. تحقق من السجل قبل إعادة المحاولة.',true)
  }finally{busy=false;$('fault').checked=false;await refresh()}
 };
 $('cancel').onclick=()=>{planned=null;$('confirm').close()};
 $('search').oninput=$('filter').onchange=()=>{page=0;draw()};
 $('prev').onclick=()=>{page--;draw()};$('next').onclick=()=>{page++;draw()};
 if(channel)channel.onmessage=refresh;
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
 refresh().catch(()=>notice('تعذر فتح التخزين المحلي. تأكد من السماح بتخزين بيانات الموقع.',true))
})();
