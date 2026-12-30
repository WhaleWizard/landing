import {test} from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { D1Database, freshDatabase } from './test-helpers/d1-memory.js';

globalThis.caches={default:{match:async()=>undefined,put:async()=>{}}};
async function bundle(path) {
  const result = await build({entryPoints:[path],platform:'node',format:'cjs',bundle:true,write:false});
  const m = {};
  new Function('module',result.outputFiles[0].text)(m);
  return m.exports;
}
const {onRequestGet,onRequestPost} = await bundle('functions/api/admin/workflow.ts');
const {placementLink,adTotals} = await bundle('shared/admin-workflow.ts');
const demo = {id:'demo',title:'Запуск',version:'A',source:'meta',medium:'paid',campaign:'new',content:'one',
  revision:0,scope:'own',work_id:null,landing:'/consult?type=a#top'};
function fixture(){
  const db = freshDatabase(), env = {DB:new D1Database(db),ADMIN_PASSWORD:crypto.randomUUID()};
  async function api(view,body,password=env.ADMIN_PASSWORD) {
    const request = new Request('https://example.test/api/admin/workflow?view='+view,{method:body?'POST':'GET',
      headers:{'X-Admin-Password':password,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const response=await (body?onRequestPost:onRequestGet)({request,env});
    return {status:response.status,...await response.json()};
  }
  return {api,db};
}
test('contract history only records actual changes and follows project/client deletion',async()=>{
  const {api,db}=fixture();
  db.exec("INSERT INTO clients(name,retainer_amount) VALUES('Demo',500); INSERT INTO client_work(client_id,kind,title,billing,amount) VALUES(1,'project','Test','monthly',200);");
  db.exec("UPDATE clients SET status=status; UPDATE client_work SET title='Another';");
  assert.deepEqual((await api('contracts')).entries,[]);
  db.exec("UPDATE clients SET status='paused'; UPDATE client_work SET amount=100; UPDATE client_work SET billing='one_off'; UPDATE client_work SET amount=999;");
  const {entries}=await api('contracts');
  assert.deepEqual(entries.map(r=>[r.old_amount,r.new_amount,r.new_status]),[[100,null,entries[0].new_status],[200,100,entries[1].new_status],[500,500,'paused']]);
  db.exec("DELETE FROM client_work");
  assert.equal((await api('contracts')).entries.length,1);
  db.exec('DELETE FROM clients');
  assert.deepEqual((await api('contracts')).entries,[]);
});
test('directory only returns identifying fields and works without the new tables', async()=>{
  const {db,api}=fixture();
  db.exec("INSERT INTO clients (name,company,contact_value) VALUES ('Test','Demo','private'); DROP TABLE ww_ad_days");
  assert.equal((await api('directory',undefined,'wrong')).status,401);
  assert.deepEqual((await api('directory')).entries,[{kind:'client',id:1,client_id:1,name:'Test',detail:'Demo'}]);
  assert.equal((await api('placements')).success,false);
});
test('placement validation and four-key uniqueness across owners',async()=>{
  const {db,api}=fixture();
  db.exec("INSERT INTO clients (name) VALUES ('Test'); INSERT INTO client_work(client_id,kind,title) VALUES(1,'project','Demo')");
  assert.equal((await api('placements',demo,'wrong')).status,401);
  assert.equal((await api('placements',{...demo,landing:'https://example.com'})).status,400);
  assert.equal((await api('placements',{...demo,asset_url:'javascript:bad'})).status,400);
  assert.equal((await api('placements',demo)).status,200);
  const p={...demo,id:'second',scope:'project',work_id:1};
  assert.equal((await api('placements',p)).status,409);
  assert.equal((await api('placements',{...p,content:'two'})).status,200);
  assert.equal((await api('placements')).entries.length,2);
  const linkFile={id:'demo',revision:1,previous:'',asset_url:'/uploads/example.webp'};
  assert.equal((await api('asset',linkFile)).status,200);
  assert.equal((await api('asset',linkFile)).status,409);
  assert.equal((await api('asset',{...linkFile,previous:linkFile.asset_url,asset_url:''})).status,200);
  assert.deepEqual({...db.prepare("SELECT asset_url,revision,content FROM ww_placements WHERE id='demo'").get()},
    {asset_url:'',revision:1,content:'one'});
  const link=new URL(placementLink(demo));
  assert.equal(link.searchParams.get('utm_content'),'one');
  assert.equal(link.searchParams.get('type'),'a');
  assert.equal(link.hash,'#top');
});
test('one day, one placement, optimistic updates and separation of unknown spend and currencies',async()=>{
  const {api}=fixture();
  await api('placements',demo);
  const day=(await api('placements')).today;
  const m={id:'demo',day,revision:0,impressions:33,clicks:4,spend_cents:null,currency:'USD'};
  assert.equal((await api('metrics',{...m,day:'2025-02-29'})).status,400);
  assert.equal((await api('metrics',m)).status,200);
  assert.equal((await api('metrics',m)).status,409);
  assert.equal((await api('metrics',{...m,revision:1,spend_cents:100})).status,200);
  assert.equal((await api('metrics',{...m,revision:1})).status,409);
  const {metrics}=await api('placements');
  assert.equal(metrics.length,1);
  assert.equal(adTotals(metrics).cents,100);
  assert.equal(adTotals([...metrics,m]).cents,null);
  assert.equal(adTotals([...metrics,{...m,currency:'EUR',spend_cents:100}]).cents,null);
});
test('change log excludes the change day, flags overlap and waits for completed days',async()=>{
  const {api,db}=fixture();
  const d = {id:'a',title:'Test',revision:0,day:'2025-05-10'};
  assert.equal((await api('experiments',d)).status,200);
  const {today}=await api('experiments');
  for (const [id,day] of [['b','2025-05-17'],['c',today]]) await api('experiments',{...d,id,day});
  for (const day of [2,3,9,10,17,18]) db.prepare("INSERT INTO leads(name,event_id,created_at) VALUES ('Test',?,?)").run('k'+day,'2025-05-'+String(day).padStart(2,'0'));
  const r=await api('experiments');
  const row=r.entries.find(e=>e.id==='a');
  assert.deepEqual([row.before,row.after,row.overlaps],[2,1,1]);
  assert.equal(r.entries.find(e=>e.id==='c').after,null);
  assert.equal((await api('experiments',{...d,revision:1,decision:'ok'})).status,200);
  assert.equal((await api('experiments',{...d,revision:1})).status,409);
});
