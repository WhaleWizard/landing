import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { D1Database, freshDatabase } from './test-helpers/d1-memory.js';

async function load(entry) {
  const built = await build({entryPoints:[entry],platform:'node',format:'esm',bundle:true,write:false,logLevel:'silent'});
  return import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
}
const url='https://example.test';
const session=await load('functions/_lib/admin-session.ts');
const middleware=await load('functions/api/admin/_middleware.ts');
const edgeMiddleware=await load('functions/_middleware.ts');
const auth=await load('functions/api/admin/auth.ts');
const contracts=await load('functions/api/admin/contract-document.ts');
const rate=await load('functions/_lib/rate-limit.ts');
const twofa=await load('functions/_lib/admin-2fa.ts');
const redaction=await load('functions/_lib/redact.ts');
const turnstile=await load('functions/_lib/turnstile.ts');
const {boundedMultipart}=await load('functions/_lib/bounded-multipart.ts');
function fixture(){const sqlite=freshDatabase(); return {sqlite,env:{DB:new D1Database(sqlite),ADMIN_PASSWORD:'local-fixture',SITE_URL:url}};}
function request(token,path,init={}) {return new Request(url+path,{...init,headers:{...init.headers,...(token?{Cookie:'ww_admin_session='+token}:{})}});}
test('sessions: each login gets a new ID, logout revokes only that device, policy change revokes all',async()=>{
  const {sqlite,env}=fixture();
  const tokens=await Promise.all([1,2].map(()=>session.createAdminSessionToken(env,Date.now(),false)));
  assert.notEqual(tokens[0],tokens[1]); assert.ok(await session.verifyAdminSessionToken(env,tokens[0]));
  const res=await auth.onRequestPost({env,waitUntil:()=>{},request:request(tokens[0],'/api/admin/auth',{method:'POST',body:JSON.stringify({action:'logout'})})});
  assert.equal(res.status,200);assert.equal(await session.verifyAdminSessionToken(env,tokens[0]),false);
  assert.ok(await session.verifyAdminSessionToken(env,tokens[1]));
  sqlite.prepare("INSERT INTO admin_2fa(id,totp_secret,enabled_at,backup_codes,last_step,updated_at) VALUES(1,'fixture',100,'[]',0,100)").run();
  assert.equal(await session.verifyAdminSessionToken(env,tokens[1]),false);
  assert.equal(await session.createAdminSessionToken(env,Date.now(),false),null);
});
test('authorization storage outage never falls back to an old negative 2FA setting',async()=>{
  const {env}=fixture();assert.equal(await twofa.isAdmin2faEnabled(env),false);
  const unavailable={...env,DB:{prepare(){throw new Error('storage unavailable');}}};
  const response=await middleware.onRequest({request:request(null,'/api/admin/planner'),env:unavailable,next(){assert.fail('must not forward');}});
  assert.equal(response.status,503);
});
test('authenticated forwarding calls a failing downstream exactly once',async()=>{
  const {env}=fixture(); const token=await session.createAdminSessionToken(env);
  let calls=0;
  await assert.rejects(middleware.onRequest({request:request(token,'/api/admin/planner',{method:'POST',body:'{}'}),env,next:async()=>{calls++;throw new Error('fixture unavailable');}}));
  assert.equal(calls,1);
});
test('the D1 limiter reserves available slots atomically and emits retryable responses',async()=>{
  assert.equal(rate.getRateLimitProfile('articles_detail').maxRequests,90);
  assert.equal(rate.getRateLimitProfile('articles_uncached').maxRequests,20);
  const {env,sqlite}=fixture();const req=request(null,'/api/admin/auth');
  await rate.enforceRateLimit(req,'admin_login',env);
  sqlite.prepare('UPDATE security_rate_windows SET hits=14').run();
  const statuses=(await Promise.all([0,1].map(()=>rate.enforceRateLimit(req,'admin_login',env)))).map(x=>x?.status||200);
  assert.deepEqual(statuses.sort(),[200,429]);
});
test('private document round trip: signed-in only, neutral URL, independent bucket, never public fallback',async()=>{
  const {env}=fixture();const files=new Map();let publicWrites=0;
  env.BUCKET={put(){publicWrites++;throw new Error('no public writes');}};
  const form=()=>{const f=new FormData();f.append('file',new File(['%PDF-1.4 synthetic'],'test.pdf',{type:'application/pdf'}));return f;};
  const token=await session.createAdminSessionToken(env);
  const path='/api/admin/contract-document';
  const put=()=>contracts.onRequestPost({request:request(token,path,{method:'POST',body:form()}),env});
  assert.equal((await put()).status,503);
  env.PRIVATE_DOCUMENTS={async put(k,v,o){files.set(k,{bytes:await new Response(v).arrayBuffer(),httpMetadata:o.httpMetadata});},async get(k){const o=files.get(k);return o?{body:new Response(o.bytes).body,httpMetadata:o.httpMetadata}:null;}};
  assert.equal((await contracts.onRequestPost({request:request(null,path,{method:'POST',body:form()}),env})).status,401);
  const upload=await put();assert.equal(upload.status,200);const {url:downloadUrl}=await upload.json();
  assert.ok(downloadUrl.startsWith(path+'?id='));assert.ok(!downloadUrl.includes('test.pdf'));
  // Run both production middleware layers, not just the endpoint function.
  const get=t=>{
    const req=request(t,downloadUrl);
    return edgeMiddleware.onRequest({request:req,env,waitUntil:()=>{},next:()=>middleware.onRequest({request:req,env,next:(forwarded=req)=>contracts.onRequestGet({request:forwarded,env})})});
  };
  assert.equal((await get(null)).status,401);
  const download=await get(token);assert.equal(download.status,200);assert.equal(download.headers.get('cache-control'),'private, no-store');
  assert.match(download.headers.get('content-disposition'),/^attachment/);
  assert.equal(download.headers.get('referrer-policy'),'no-referrer');
  assert.equal(download.headers.get('x-frame-options'),'DENY');
  assert.equal(download.headers.get('x-content-type-options'),'nosniff');
  assert.match(download.headers.get('strict-transport-security'),/max-age=31536000/);
  assert.equal(download.headers.get('content-security-policy'),"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox");
  assert.equal(await download.text(),'%PDF-1.4 synthetic');
  assert.equal(publicWrites,0);assert.equal(files.size,1);
});
test('configured site verification requires a matching provider hostname; provider is local mock',async(t)=>{
 const saved=globalThis.fetch;t.after(()=>{globalThis.fetch=saved;});let hostname='example.test';
 globalThis.fetch=async()=>Response.json({success:true,hostname});
 const req=request(null,'/form');const env={TURNSTILE_SECRET_KEY:'fixture',SITE_URL:url};
 assert.deepEqual(await turnstile.verifyTurnstileToken(env,'fixture',req),{ok:true});
 hostname=undefined;assert.equal((await turnstile.verifyTurnstileToken(env,'fixture',req)).ok,false);
 assert.equal((await turnstile.verifyTurnstileToken({TURNSTILE_REQUIRED:'true'},'fixture',req)).ok,false);
});
test('multipart stream cap also applies without a declared length; quoted synthetic credentials are fully redacted',async()=>{
 const f=new FormData();f.append('sample','x'.repeat(200));
 const req=request(null,'/upload',{method:'POST',body:f});assert.equal(req.headers.has('Content-Length'),false);
 assert.equal(await boundedMultipart(req,32),413);
 assert.ok(!redaction.redactSensitiveText('password="synthetic two words"').includes('two words'));
});
