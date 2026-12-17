"use strict";
window.Lab=(()=>{
  const second=location.pathname.startsWith('/b/'), root=second?'/b/':'/';
  const prefix='ml-sandbox-2:'+root;
  const scope=store=>({
    getItem(key){
      if(key==='cf-ordering-preview'&&!rights().orders || key==='cf-car-orders-enabled-preview'&&!rights().car)return 'false';
      if(key==='cf-loyalty-settings-preview'&&!rights().loyalty)return '{"enabled":false,"selfService":false}';
      return store.getItem(prefix+key);
    },
    setItem:(key,value)=>store.setItem(prefix+key,value),
    removeItem:key=>store.removeItem(prefix+key)
  });
  const local=scope(localStorage), sessionStore=scope(sessionStorage);
  const get=(k,d)=>JSON.parse(localStorage.getItem(k)||'null')??d;
  const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
  const packageKey='ml-sandbox-plan', plan=()=>get(packageKey,{name:'complete',rights:{branch_limit:3,orders:true,car:true,tables:true,loyalty:true}});
  const rights=()=>plan().rights;
  const locked=view=>(plan().name==='custom'&&plan().locked?.includes(view))||((['orders-panel','invoices-panel'].includes(view)&&!rights().orders)||
    (view==='table-qr-page'&&!rights().tables)||(view==='loyalty-panel'&&!rights().loyalty));
  window.addEventListener('storage',event=>{
    if(!event.isTrusted)return;
    event.stopImmediatePropagation();
    if(event.key==='ml-exit'&&/\/(admin|platform)\//.test(location.pathname)){location.reload();return}
    if(event.key===packageKey){location.reload();return}
    if(event.key?.startsWith(prefix))window.dispatchEvent(new StorageEvent('storage',{key:event.key.slice(prefix.length),newValue:event.newValue,oldValue:event.oldValue}));
  },true);
  const session={user:{email:'demo@example.invalid'}};
  function client(defaults){
    const inbox='ml-lab-inbox';
    return {
      auth:{signInWithPassword:async()=>({data:{session}}),signOut:async()=>{location.href='/exit';return {}}},
      from(table){
        if(table!=='ml_platform_inbox')throw Error('محاكاة غير متاحة');
        let items=get(inbox,[]),patch;
        return {select(){return this},eq(k,v){items=items.filter(x=>x[k]===v);return this},order(){return this},
          update(x){patch=x;return this},range(a,b){items=items.slice(a,b+1);return this},
          is(k){items=items.filter(x=>!x[k]);return this},not(k){items=items.filter(x=>x[k]);return this},
          then(resolve){if(patch)put(inbox,get(inbox,[]).map(x=>items.some(y=>y.id===x.id)?{...x,...patch}:x));resolve({data:items})}};
      },
      async rpc(action,p={}){
        const config=plan(), access=rights();
        const branches=[{id:'main',name:'الفرع الرئيسي',is_default:true,active:true,tables:[]}];
        if(access.branch_limit>1)branches.push({id:'b',name:'الفرع الثاني',independent:true,active:true,tables:[]});
        const store={id:'demo',name:'مقهى التجربة',slug:'demo',kind:'cafe',plan:config.name,status:'live',created_at:'2026-01-01',permissions:['catalog','reports','activity'],features:{},series:[],members:[]};
        switch(action){
          case 'ml_console_snapshot':return {data:{admin:true,stores:[store],activity:get('ml-log',[]),web_stores:['demo'],members:[]}};
          case 'ml_template_inventory':return {data:null};
          case 'ml_dashboard_tools_admin':return {data:{locked:config.locked||[],requests:[]}};
          case 'ml_set_dashboard_tools':
            if(config.name!=='custom')throw Error('الباقة غير مخصصة');
            put(packageKey,{...config,locked:p.p_locked});return {data:true};
          case 'ml_independent_branch_report':return {data:[]};
          case 'ml_store_access':return {data:{plan:config.name,access:{...access,tables_enabled:access.tables},branches}};
          case 'ml_set_store_access':{
            const values=defaults[p.p_plan]||p.p_custom;
            if(!values||values.branch_limit<1||values.branch_limit>50)throw Error('الباقة غير صالحة');
            put(packageKey,{name:p.p_plan,rights:values,locked:config.locked||[]});
            return {data:true};
          }
          default:throw Error('خارج نطاق المعاينة');
        }
      }
    }
  }
  const demoLogin=new URLSearchParams(location.search).has('login');
  if(second&&rights().branch_limit<2)location.replace('/?limited=1');
  if(!local.getItem('cf-menu-sources-preview'))local.setItem('cf-menu-sources-preview',JSON.stringify([
    {code:'tables',name:'الطاولات',kind:'table'},{code:'instagram',name:'إنستغرام',kind:'other'},
    {code:'counter',name:'الكاونتر',kind:'counter'},{code:'seat-1-0000000000000001',name:'طاولة 1',kind:'table',active:true}]));
  document.addEventListener('click',e=>{
    const a=e.target.closest('a');
    if(a?.pathname==='/exit')localStorage.setItem('ml-exit',String(Date.now()));
    if(a&&a.href&&!a.download&&new URL(a.href).origin!==location.origin){e.preventDefault();e.stopImmediatePropagation();alert('الروابط الخارجية مغلقة في المعاينة');return}
    const item=e.target.closest('[data-manager-view]');
    if(item&&locked(item.dataset.managerView)){e.preventDefault();e.stopImmediatePropagation();alert('غير متاح في باقة التجربة الحالية')}
  },true);
  document.addEventListener('submit',e=>{
    if(e.target.matches('#login-form,#login')){
      e.preventDefault();e.stopImmediatePropagation();location.assign(location.pathname);return;
    }
  },true);
  document.addEventListener('DOMContentLoaded',()=>{
    const $=id=>document.getElementById(id);
    const label=$('lab-label');
    if(label)label.textContent+=(second?' · الفرع الثاني':'')+' · '+({menu:'أساسية',orders:'متقدمة',complete:'احترافية',custom:'مخصصة'})[plan().name];
    if(location.search.includes('limited=1'))label.textContent+=' · الفرع الثاني مغلق حسب الباقة';
    if($('auth-switch'))$('auth-switch').hidden=true;
    if(demoLogin)label.textContent+=' · دخول صوري ببيانات جاهزة';
    if(demoLogin)for(const input of document.querySelectorAll('#login-form input,#login input')){
      input.value=input.type==='email'?session.user.email:'preview-only';input.readOnly=true;
    }
    for(const input of document.querySelectorAll('input[type=tel]'))input.placeholder='0500000000';
    for(const el of document.querySelectorAll('[data-manager-view]'))if(locked(el.dataset.managerView))el.title='مقفل حسب الباقة';
    for(const [id,enabled] of [['quick-ordering',rights().orders],['quick-car-orders',rights().car],['ordering-enabled',rights().orders],['car-orders-enabled',rights().car],['loyalty-enabled',rights().loyalty]]){
      const box=$(id);if(!enabled&&box){box.addEventListener('click',e=>{e.preventDefault();alert('مقفل حسب الباقة')},true);box.title='مقفل حسب الباقة'}
    }
    if($('dashboard')&&!demoLogin){
      const view=new URLSearchParams(location.search).get('view');
      if(view&&/^[a-z-]+$/.test(view)){
        const target=document.querySelector('.dashboard-tile[data-manager-view="'+view+'"]');
        if(locked(view))label.textContent+=' · القسم مقفل حسب الباقة';
        if(target&&!locked(view)){
          const launch=()=>{if($('dashboard').hidden)return;obs.disconnect();target.click()};
          const obs=new MutationObserver(launch);obs.observe($('dashboard'),{attributes:true,attributeFilter:['hidden']});launch();
        }
      }
    }
    if($('tracking-status')&&!location.hash){
      const last=JSON.parse(local.getItem('cinnamon-orders-preview-v1')||'[]').find(o=>o.tracking_token);
      if(last)history.replaceState(null,'','#'+last.tracking_token);
      else $('lab-label').textContent+=' · أنشئ طلبًا من المنيو أولًا';
    }
  });
  return {local,sessionStore,client,session,demoLogin,rights,locked};
})();
