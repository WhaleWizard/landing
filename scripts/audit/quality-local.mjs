// Local preview, bound only to loopback. All data and writes live in memory.
import {createServer} from 'vite';
import {build} from 'esbuild';
import {readFileSync,existsSync} from 'node:fs';
import {freshDatabase, D1Database} from '../../scripts/test-helpers/d1-memory.js';
const db=freshDatabase();
const insert=(t,d)=>db.prepare('INSERT INTO '+t+' ('+Object.keys(d).join(',')+') VALUES ('+Object.keys(d).map(()=>'?').join(',')+')').run(...Object.values(d));
const day=n=>{const d=new Date();d.setDate(d.getDate()+n);return new Date(d.getTime()-60000*d.getTimezoneOffset()).toISOString().slice(0,10)};
const period=day(0).slice(0,7);
const demoNames=['Студия Линия','Школа Орбита','Север','Атлас','Студия света','Точка роста','Галерея','Маяк','Терра','Спектр','Полюс','Ракурс','Грань','Альта','Эфир'];
const samples=['Контекстная реклама','Аудит Google Ads','Продвижение в Meta','Сайт и аналитика'];
const week=(new Date().getDay()+6)%7;
insert('planner_weeks',{week_start:day(-week),data_json:JSON.stringify({goals:[{id:'g1',text:'Подготовить отчёты за месяц',done:false}],days:Array.from({length:7},(_,i)=>({tasks:i===week?['Проверить расходы','Разобрать заявки','Аудит Google Ads','Созвон со студией','Подготовить статью'].map((text,j)=>({text,done:j<2,id:'t'+j})):[],notes:[]})),habits:[]})});
insert('admin_goals',{period,leads_target:90,revenue_target:15000,currency:'USD',qualified_target:60,spend_cap:3200});
let k=0;
for(let i=0;i<61;i++){
 const d=day(-i),v=100+Math.round(49*Math.cos(i*.65)+21*Math.sin(i*1.65))+((i*7)%13);
 for(const [idx,p] of ['/','/google-ads','/meta-ads','/blog'].entries())insert('page_stats_daily',{day:d,page_path:p,views:Math.round(v/(idx+1))});
 for(let j=0;j<v;j++)insert('visitor_hashes_daily',{day:d,visitor_hash:d+'v'+j});
 for(const [idx,source] of ['google','meta'].entries())insert('ad_spend',{day:d,source,amount:idx?22:36,currency:'USD',campaign:idx?'Лид-форма':'Поиск'});
 for(let j=0;j<Math.max(1,Math.round(v/26));j++){
   k++;const st=k<=3?'new':k%7===0?'won':k%5===0?'lost':k%4===0?'proposal':k%3===0?'discovery':'contacted';
   const stamp=d+' '+String((i===0?1:7)+j).padStart(2,'0')+':05:00';
   insert('leads',{name:demoNames[k%15]+' · '+String(k).padStart(2,'0'),event_id:'local-'+k,service:samples[k%4],utm_source:['google','meta','google','meta','telegram','google','organic'][k%7],utm_campaign:k%2?'Поиск':'Лид-форма',country:['UZ','KZ','UZ','RU','UZ','DE','AE','UZ','KZ','US','TR','UZ',''][k%13],status:st==='new'?'new':['lost','won'].includes(st)?'closed':'in_progress',pipeline_stage:st,quality:st==='won'||k%3===0?'qualified':st==='lost'?'unqualified':'',deal_value:st==='won'?1200:null,closed_at:st==='won'?stamp:null,created_at:stamp,updated_at:stamp,telegram_delivered:1,page_path:k%2?'/google-ads':'/meta-ads',device:k%2?'mobile':'desktop',first_response_at:st==='new'?null:stamp.slice(0,-5)+'24:00',message:'Демонстрационная заявка. Обсудить условия и бюджет.'});
 }
}
for(let i=1;i<=6;i++){
 insert('clients',{id:i,name:demoNames[i-1],company:demoNames[i-1],lead_id:i*7,started_at:day(-30-i),retainer_amount:1200,retainer_currency:'USD',services:'[{"name":"Google Ads","status":"active","since":""}]',next_touch_at:day(i)});
 insert('client_work',{client_id:i,kind:'project',title:samples[i%4],status:'active',amount:1200,due_at:day(i+1)});
 insert('invoices',{client_id:i,number:'WW-0'+i,period,work_id:i,amount:1200,currency:'USD',issued_at:day(-6),due_at:day(i),status:i<=4?'paid':'issued',paid_at:i<=4?day(-i):null});
 insert('client_tasks',{client_id:i,work_id:i,title:['Подготовить отчёт','Согласовать ставку','Сверить оплату'][i%3],due_at:day(i-1)});
}
const data=JSON.parse(readFileSync('data/articles.local.json','utf8')).articles;
const images=['931e6ececa3f','347e53fc6fae','c3454a30cdfc','2cf0a95a5d10','719badff95f8'];
for(const [i,r] of data.slice(0,18).entries()){
 const image='/images/articles/'+images[i%5]+'-768.webp';
 insert('articles',{id:i+1,slug:r.slug,title:r.title,category:r.category||'Meta Ads',read_time:'8 мин',description:r.description||'',content:r.content||'<p>Тестовый текст</p>',image:existsSync('public'+image)?image:'',date:'Декабрь 2026',status:(i===3||i===8)?'draft':'published',published_at:day(i===5?2:-i)+'T08:00:00.000Z'});
}
globalThis.caches={default:{match:async()=>undefined,put:async()=>{},delete:async()=>false}};
const env={ADMIN_PASSWORD:crypto.randomUUID(),DB:new D1Database(db),USE_D1_ARTICLES:'true'};
const endpoints=new Map();
const disabled=async(input)=>{
 const u=new URL(input.url||input);
 if(u.pathname==='/sitemap.xml'){
  const paths=['/','/meta-ads','/google-ads','/consult','/blog','/cases'];
  return new Response('<urlset>'+paths.map(p=>'<url><loc>'+u.origin+p+'</loc></url>').join('')+'</urlset>');
 }
 throw Error('Внешний запрос отключён в локальном режиме')
};
async function mod(key){
 if(!endpoints.has(key)){
 const b=await build({entryPoints:['functions/api/admin/'+key+'.ts'],format:'cjs',platform:'node',bundle:true,write:false,target:'node22',logLevel:'silent'});
 const out={};new Function('module','fetch',b.outputFiles[0].text)(out,disabled);endpoints.set(key,out.exports)}
 return endpoints.get(key)
}
const preview={name:'orbit-local',enforce:'pre',
 configureServer(server){server.middlewares.use(async(req,res,next)=>{
 const url=new URL(req.url,'http://127.0.0.1:4296');
 if(!url.pathname.startsWith('/api/'))return next();
 if (req.headers.host !== '127.0.0.1:4296' || (req.headers.origin && req.headers.origin !== 'http://127.0.0.1:4296')) { res.statusCode=403; res.end(); return; }
 const key=url.pathname.split('/').at(-1);
 const send=(data,status=200)=>{res.setHeader('Content-Type','application/json');res.statusCode=status;res.end(JSON.stringify(data))};
 if(!url.pathname.startsWith('/api/admin/'))return send({success:true,articles:data,sections:[]});
 if(key==='auth')return send({success:true,authenticated:true,twoFactor:{enabled:false}});
 if(!/^[a-z-]+$/.test(key)||!existsSync('functions/api/admin/'+key+'.ts'))return send({success:false,error:'Демо'},404);
 if(key==='media'&&req.method==='GET')return send({success:true,folders:[],files:images.map((id,i)=>({key:'uploads/'+id+'.webp',name:'Обложка '+(i+1),url:'/images/articles/'+id+'-768.webp',contentType:'image/webp',size:80420,uploaded:day(-i),references:[]}))});
 const allowed=['articles','clients','finance','goals','planner','planner-template','workspace','lead-crm','site-sections'];
 if(req.method!=='GET'&&!allowed.includes(key))return send({success:false,error:'Внешние действия в демо отключены.'},403);
 try{
 const m=await mod(key);const fn=m['onRequest'+req.method[0]+req.method.slice(1).toLowerCase()]||m.onRequest;
 if(!fn)return send({success:false,error:'Нет локального обработчика'},405);
 let buffer='';for await(const chunk of req)buffer+=chunk;
 const request=new Request(url,{method:req.method,headers:{'X-Admin-Password':env.ADMIN_PASSWORD,'Content-Type':'application/json'},body:buffer||undefined});
 const result=await fn({env,request,params:{},data:{},waitUntil:p=>Promise.resolve(p).catch(()=>{})});
 const body=await result.text();if(result.status>=400)console.log(key,result.status,body.slice(0,150));
 res.statusCode=result.status;res.setHeader('Content-Type','application/json');res.end(body)
 }catch(e){console.log(key,e.message);send({success:false,error:'Сервис недоступен в локальном режиме'},503)}
 })}};
const app=await createServer({cacheDir:'output/admin-quality/vite-cache',plugins:[preview],server:{hmr:false,host:'127.0.0.1',port:4296,strictPort:true,open:false,headers:{'Content-Security-Policy':"connect-src 'self' ws://127.0.0.1:4296; frame-src 'self'; img-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; font-src 'self' data:"}}});
await app.listen();app.printUrls();
