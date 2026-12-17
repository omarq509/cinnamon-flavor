import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8')
const hash=text=>createHash('sha256').update(text).digest('hex')
export function attach(files,revision){
 const prefix='/platform/releases/',base=read('engine.js')+'\n'+read('db.js')+'\n';
 const catalog={},views={};
 for(const id of ['V2','V3']){
  const mark=id==='V3'?'<p class="feature">اختيار اليوم · قهوة اليوم</p>':'';
  const html='<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تجربة منيو المنشأة</title><style>body{font:17px/1.75 system-ui;background:#f5f0e7;color:#14392e;margin:5vh auto;padding:18px;max-width:570px}header{background:#123e35;color:#fff;border-radius:22px;padding:22px;margin:16px 0}a{color:#185449}article,footer,.feature{border-radius:15px;padding:16px;margin:10px 0;background:white}b{float:left}.feature{background:#f6dfad}footer{font-size:14px}</style><script src="./view.js" defer></script></head><body data-hash="DIGEST"><a href="../">إدارة الإصدارات</a><header>منيو اختباري · '+id+'<h1>جاري التحقق</h1><div id="info"></div></header>'+mark+'<main></main><footer></footer></body></html>';
  const meta={id,template:'cinnamon-v1',min:1,max:1,mode:'isolated',bindings:[],config:'fixtures'};
  const js=base+read('view.js');
  const digest=hash(JSON.stringify({html,js,meta}));
  catalog[id]={...meta,digest,complete:true,tested:true,stable:true};views[id]=html;
 }
 const pair=hash(JSON.stringify(catalog));
 for(const item of Object.values(catalog))item.digest=hash(item.digest+pair);
 const payload='const catalog='+JSON.stringify(catalog)+';\n'+base;

 for(const [id,item] of Object.entries(catalog)){
  const path=prefix+item.digest+'/';
  files[path+'index.html']=views[id].replace('DIGEST',item.digest);
  files[path+'view.js']=payload+read('view.js')
 }
 const app=payload+read('ui.js'),script='app-'+hash(app).slice(0,20)+'.js';
 files[prefix+'index.html']=read('index.html').replace('GIT_ID',revision.slice(0,8)).replace('src="app.js"','src="'+script+'"');
 files[prefix+script]=app;
 return catalog
}
