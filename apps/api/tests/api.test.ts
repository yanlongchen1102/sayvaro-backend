import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {app} from '../src/app';
import {canonical,jobCost,magicMatches} from '../src/contracts';
import {hash,now} from '../src/types';
import {syncPurchase} from '../src/billing';
import {settleTranscription} from '../src/jobs';
import {exportPKCS8,exportJWK,generateKeyPair,SignJWT} from 'jose';
let sql:DatabaseSync,env:any;
const user='12345678-1234-4234-8234-123456789012',other='22345678-1234-4234-8234-123456789012',voice='32345678-1234-4234-8234-123456789012';
class Statement {
 values:any[]=[];
 constructor(public query:string){}
 bind(...args:any[]){this.values=args;return this}
 async first(){return sql.prepare(this.query).get(...this.values)??null}
 async all(){return {results:sql.prepare(this.query).all(...this.values)}}
 async run(){const result=sql.prepare(this.query).run(...this.values);return {meta:{changes:Number(result.changes)},success:true}}
}
async function call(path:string,body?:any,token='session',key='test-idempotency-key-001',method=body?'POST':'GET') {
 return app.request(path,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{...{}}),'Content-Type':'application/json','Idempotency-Key':key},body:body?JSON.stringify(body):undefined},env);
}
beforeEach(async()=>{
 sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));sql.exec(readFileSync(new URL('../migrations/0002_revenuecat.sql',import.meta.url),'utf8'));sql.exec(readFileSync(new URL('../migrations/0003_testing_unlimited.sql',import.meta.url),'utf8'));sql.exec(readFileSync(new URL('../migrations/0004_free_credits.sql',import.meta.url),'utf8'));
 env={DB:{prepare:(query:string)=>new Statement(query),batch:async(statements:Statement[])=>{sql.exec('BEGIN');try{const r=[];for(const s of statements)r.push(await s.run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}},JOBS:{create:vi.fn(async()=>({}))},AUDIO:{get:vi.fn()},APPLE_CLIENT_ID:'com.example.vox',REVENUECAT_ENTITLEMENT_ID:'voxpolish_pro',REVENUECAT_SECRET_API_KEY:'server-only',REVENUECAT_WEBHOOK_AUTH:'Bearer webhook-test',PRODUCTS_JSON:JSON.stringify({'vox.monthly':{units:100,label:'Monthly'}}),EXAMPLE_VOICES_JSON:JSON.stringify([{id:voice,name:'Example',providerId:'provider-voice',previewURL:'https://example.test/preview.mp3',description:'Calm and clear',gender:'female',accent:'American',tags:['narration']}]),TTS_MODEL:'eleven_v4',LLM_BASE_URL:'https://example.test',LLM_API_KEY:'test',LLM_MODEL:'test',ELEVENLABS_API_KEY:'test',DAILY_UNIT_LIMIT:'200',MAX_PERSONAL_VOICES:'2',MAX_UPLOAD_BYTES:'10485760',RESULT_RETENTION_HOURS:'72',FREE_CREDITS:'3000',DISABLED_JOB_KINDS:'isolate,clone'};
 for(const [id,token]of[[user,'session'],[other,'other-session']]){
  sql.prepare('INSERT INTO users(id,apple_sub,created_at) VALUES(?,?,?)').run(id,id,now());sql.prepare('INSERT INTO billing_state VALUES(?,?,?)').run(id,1,now());sql.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await hash(token),id,now()+1000);
  sql.prepare('INSERT INTO subscriptions VALUES(?,?,?,?,?,?,?)').run('original-'+id,id,'tx-'+id,'vox.monthly',now()+1000,1,now());sql.prepare('INSERT INTO grants(transaction_id,user_id,units,expires_at) VALUES(?,?,?,?)').run('tx-'+id,id,100,now()+1000);
 }
});
afterEach(()=>{sql.close();vi.unstubAllGlobals()});
const polish={kind:'polish',text:'Hello world',style:'Professional'};
describe('cloud API ownership and cost controls',()=>{
 it('requires a real session, including before paid jobs',async()=>{expect((await call('/v1/jobs',polish,'')).status).toBe(401);expect((await call('/v1/me',undefined,'forged')).status).toBe(401)});
 it('reserves once and returns the same job after a retry',async()=>{
  const a=await call('/v1/jobs',polish);expect(a.status).toBe(202);const first=await a.json();const second=await(await call('/v1/jobs',polish)).json();expect(second.id).toBe(first.id);
  expect(sql.prepare('SELECT used FROM grants WHERE user_id=?').get(user)?.used).toBe(10);
  expect((await call('/v1/jobs',{...polish,text:'Changed text'})).status).toBe(409);
 });
 it('does not expose another user job or uploaded file',async()=>{
  const job=await(await call('/v1/jobs',polish)).json();expect((await call('/v1/jobs/'+job.id,undefined,'other-session')).status).toBe(404);
  const asset='42345678-1234-4234-8234-123456789012';sql.prepare("INSERT INTO assets VALUES(?,?,?,?,?,'READY',?,?)").run(asset,user,'private','audio/mp4',100,now(),now()+1000);
  expect((await call('/v1/jobs',{kind:'transcribe',assetId:asset},'other-session')).status).toBe(404);
 });
 it('blocks concurrent operations; refunds a definite failure exactly once',async()=>{
  const job=await(await call('/v1/jobs',polish)).json();expect((await call('/v1/jobs',polish,'session','different-request-key')).status).toBe(409);
  sql.prepare("UPDATE jobs SET status='FAILED' WHERE id=?").run(job.id);sql.prepare("UPDATE jobs SET status='FAILED' WHERE id=?").run(job.id);
  expect(sql.prepare('SELECT used FROM grants WHERE user_id=?').get(user)?.used).toBe(0);
 });
 it('retains reservation when provider outcome is uncertain',async()=>{
  const job=await(await call('/v1/jobs',polish)).json();sql.prepare("UPDATE jobs SET status='UNCERTAIN' WHERE id=?").run(job.id);
  expect(sql.prepare('SELECT used FROM grants WHERE user_id=?').get(user)?.used).toBe(10);
  expect((await(await call('/v1/jobs',polish)).json()).status).toBe('UNCERTAIN');
 });
 it('enforces subscription, insufficient credit and a global daily cap',async()=>{
  await call('/v1/me'); // materialize the free grant before draining it
  sql.prepare('UPDATE subscriptions SET active=0 WHERE user_id=?').run(user);sql.prepare('UPDATE grants SET used=units').run();
  let r=await call('/v1/jobs',polish);expect(r.status).toBe(402);expect((await r.json()).error.code).toBe('SUBSCRIPTION_REQUIRED');
  sql.prepare('UPDATE subscriptions SET active=1 WHERE user_id=?').run(user);
  r=await call('/v1/jobs',polish);expect(r.status).toBe(402);expect((await r.json()).error.code).toBe('INSUFFICIENT_CREDITS');
  sql.prepare('UPDATE grants SET used=0 WHERE user_id=?').run(user);env.DAILY_UNIT_LIMIT='0';expect((await call('/v1/jobs',polish)).status).toBe(429);
 });
 it('rejects unsupported voice settings and unconsented cloning',async()=>{
  expect((await call('/v1/jobs',{kind:'clone',assetId:voice,name:'Voice',consent:false})).status).toBe(400);
  expect((await call('/v1/jobs',{kind:'generate',voiceId:voice,text:'Hi',settings:{model:env.TTS_MODEL,delivery:'Energetic',intensity:1,stability:0.4,similarity:0.85}})).status).toBe(422);
 });
 it('rejects oversized v4 scripts before reserving credits or dispatching',async()=>{
  const response=await call('/v1/jobs',{kind:'generate',voiceId:voice,text:'中'.repeat(2001),settings:{model:'eleven_v4',delivery:'Professional',intensity:1,stability:0.5,similarity:0.85}});
  expect(response.status).toBe(422);
  expect(env.JOBS.create).not.toHaveBeenCalled();
  expect(sql.prepare('SELECT COUNT(*) AS n FROM jobs').get()?.n).toBe(0);
 });
 it('validates upload signature and calculates deterministic request keys',()=>{
  expect(magicMatches(new TextEncoder().encode('xxxxftypM4A '),'audio/mp4')).toBe(true);expect(magicMatches(new TextEncoder().encode('not an audio'),'audio/mp4')).toBe(false);
  expect(canonical({b:2,a:1})).toBe(canonical({a:1,b:2}));expect(jobCost({...polish,kind:'polish',style:'Professional',text:'x'.repeat(1001)})).toBe(21);expect(jobCost({kind:'generate',voiceId:voice,text:'x'.repeat(123),settings:{model:'eleven_v4',delivery:'Professional',intensity:1,stability:0.5,similarity:0.85}})).toBe(123);
 });
 it('rejects an expired login challenge without issuing any session',async()=>{
  expect((await call('/v1/auth/apple',{challengeId:voice,identityToken:'forged',authorizationCode:'forged'},'')).status).toBe(401);
 });
});
describe('RevenueCat authoritative validation',()=>{
 let snapshot:any;
 const iso=(seconds:number)=>new Date(seconds*1000).toISOString();
 beforeEach(()=>{
  snapshot={request_date_ms:Date.now(),subscriber:{original_app_user_id:user,entitlements:{voxpolish_pro:{product_identifier:'vox.monthly',expires_date:iso(now()+1000)}},subscriptions:{'vox.monthly':{store_transaction_id:'10001',purchase_date:iso(now()-100),expires_date:iso(now()+1000),is_sandbox:true,store:'app_store',ownership_type:'PURCHASED',period_type:'normal',refunded_at:null}}}};
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json(snapshot)));
 });
 it('restore cannot regrant spent units; renewal grants once; refund disables access',async()=>{
  await syncPurchase(env,user);sql.prepare("UPDATE grants SET used=25 WHERE transaction_id='10001'").run();
  await syncPurchase(env,user);expect(sql.prepare("SELECT used FROM grants WHERE transaction_id='10001'").get()?.used).toBe(25);
  snapshot.subscriber.subscriptions['vox.monthly'].store_transaction_id='10002';snapshot.request_date_ms++;
  await syncPurchase(env,user);await syncPurchase(env,user);expect(sql.prepare("SELECT COUNT(*) AS n FROM grants WHERE transaction_id='10002'").get()?.n).toBe(1);
  snapshot.subscriber.subscriptions['vox.monthly'].refunded_at=iso(now());snapshot.request_date_ms++;
  expect((await syncPurchase(env,user)).subscribed).toBe(false);
 });
 it('keeps free credits through subscription sync and self-heals a revoked free grant',async()=>{
  await call('/v1/me'); // materialize the free grant
  await syncPurchase(env,user);
  expect(sql.prepare("SELECT revoked FROM grants WHERE transaction_id=?").get('free:'+user)?.revoked).toBe(0);
  sql.prepare("UPDATE grants SET revoked=1 WHERE transaction_id=?").run('free:'+user);
  const me=(await(await call('/v1/me')).json()).entitlement;
  expect(me.freeUnits).toBe(3000);
 });
 it('rejects identity aliases and does not grant for trials or family sharing',async()=>{
  snapshot.subscriber.original_app_user_id=other;await expect(syncPurchase(env,user)).rejects.toThrow('original app account');
  snapshot.subscriber.original_app_user_id=user;
  for(const patch of [{ownership_type:'FAMILY_SHARED'},{period_type:'trial'},{store:'promotional'},{store:'test_store'}]){
   const original={...snapshot.subscriber.subscriptions['vox.monthly']};Object.assign(snapshot.subscriber.subscriptions['vox.monthly'],patch);snapshot.request_date_ms++;
   expect((await syncPurchase(env,user)).subscribed).toBe(false);snapshot.subscriber.subscriptions['vox.monthly']=original;
  }
 });
 it('keeps paid access after cancellation until expiry; missing entitlements revoke access',async()=>{
  snapshot.subscriber.subscriptions['vox.monthly'].unsubscribe_detected_at=iso(now());
  expect((await syncPurchase(env,user)).active).toBe(true);
  snapshot.request_date_ms++;snapshot.subscriber.entitlements.voxpolish_pro.expires_date=iso(now()-1);
  expect((await syncPurchase(env,user)).subscribed).toBe(false);
  snapshot.request_date_ms++;snapshot.subscriber.entitlements={};
  expect((await syncPurchase(env,user)).subscribed).toBe(false);
 });
 it('rejects a transaction previously associated with another account',async()=>{
  await syncPurchase(env,user);snapshot.subscriber.original_app_user_id=other;
  await expect(syncPurchase(env,other)).rejects.toThrow('original app account');
 });
 it('fails closed on provider failure and ignores older snapshots',async()=>{
  await syncPurchase(env,user);snapshot.subscriber.entitlements={};snapshot.request_date_ms+=1000;await syncPurchase(env,user);
  snapshot.request_date_ms-=2000;snapshot.subscriber.entitlements={voxpolish_pro:{product_identifier:'vox.monthly',expires_date:iso(now()+1000)}};
  expect((await syncPurchase(env,user)).subscribed).toBe(false);
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('',{status:503})));await expect(syncPurchase(env,user)).rejects.toThrow('temporarily unavailable');
 });
 it('takes the sync user only from the session, never a submitted customer or transaction',async()=>{
  expect((await call('/v1/billing/sync',{userId:other})).status).toBe(400);
  expect((await call('/v1/billing/sync',{})).status).toBe(200);
  expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://api.revenuecat.com/v1/subscribers/'+user);
 });
 it('authenticates webhooks; duplicate and out-of-order events cannot regrant units',async()=>{
  const body={event:{id:'event-1',type:'RENEWAL',app_user_id:user}};
  expect((await call('/v1/billing/revenuecat',body,'bad')).status).toBe(401);
  const send=()=>app.request('/v1/billing/revenuecat',{method:'POST',headers:{Authorization:env.REVENUECAT_WEBHOOK_AUTH,'Content-Type':'application/json'},body:JSON.stringify(body)},env);
  expect((await send()).status).toBe(200);sql.prepare("UPDATE grants SET used=7 WHERE transaction_id='10001'").run();
  expect((await send()).status).toBe(200);body.event.type='INITIAL_PURCHASE';expect((await send()).status).toBe(200);
  expect(sql.prepare("SELECT used FROM grants WHERE transaction_id='10001'").get()?.used).toBe(7);
 });
});

describe('Apple identity verification',()=>{
 it('validates signature, audience and nonce; consumes the challenge only once',async()=>{
  const signing=await generateKeyPair('RS256',{extractable:true});
  const client=await generateKeyPair('ES256',{extractable:true});
  const jwk={...await exportJWK(signing.publicKey),kid:'apple-test-key',alg:'RS256',use:'sig'};
  env.APPLE_PRIVATE_KEY=await exportPKCS8(client.privateKey);env.APPLE_KEY_ID='key';env.APPLE_TEAM_ID='team';env.TOKEN_ENCRYPTION_KEY='ab'.repeat(32);
  const token=(nonce:string,audience='com.example.vox')=>new SignJWT({nonce}).setProtectedHeader({alg:'RS256',kid:'apple-test-key'}).setIssuer('https://appleid.apple.com').setAudience(audience).setSubject('real-apple-subject').setIssuedAt().setExpirationTime('5m').sign(signing.privateKey);
  let exchanged='';
  vi.stubGlobal('fetch',vi.fn(async(url:any)=>String(url).endsWith('/auth/keys')?Response.json({keys:[jwk]}):Response.json({id_token:exchanged,refresh_token:'private-refresh'})));
  const challenge=await(await call('/v1/auth/challenge',{},'')).json();
  const request=(identityToken:string)=>call('/v1/auth/apple',{challengeId:challenge.id,identityToken,authorizationCode:'test-code'},'');
  expect((await request(await token('wrong'))).status).toBe(401);
  expect((await request(await token(challenge.nonce,'another.app'))).status).toBe(401);
  exchanged=await token(challenge.nonce);
  const response=await request(exchanged);expect(response.status).toBe(200);
  const session=await response.json();expect(session.userId).toMatch(/^[a-f0-9-]{36}$/);
  expect((await call('/v1/voices',undefined,session.token)).status).toBe(200);
  expect((await request(exchanged)).status).toBe(401);
  const stored=sql.prepare('SELECT apple_refresh FROM users WHERE id=?').get(session.userId)?.apple_refresh;
  expect(stored).toBeTruthy();expect(stored).not.toBe('private-refresh');
 });
});


describe('authenticated unlimited beta',()=>{
 beforeEach(()=>{env.TESTING_UNLIMITED='true';env.DAILY_UNIT_LIMIT='0';sql.exec('UPDATE subscriptions SET active=0; UPDATE grants SET used=units');vi.stubGlobal('fetch',vi.fn(async()=>{throw new Error('Billing must not be contacted')}))});
 it('requires a valid session and grants unlimited access without billing',async()=>{
  expect((await call('/v1/me',undefined,'')).status).toBe(401);
  expect((await call('/v1/jobs',polish,'forged')).status).toBe(401);
  const me=await(await call('/v1/me')).json();expect(me.entitlement).toMatchObject({active:true,unlimited:true});expect(fetch).not.toHaveBeenCalled();
 });
 it('runs past paid and daily allowances without debiting or refunding paid credits',async()=>{
  for(let n=0;n<3;n++){
   const response=await call('/v1/jobs',polish,'session','beta-request-key-00'+n);expect(response.status).toBe(202);const job=await response.json();
   expect((await call('/v1/jobs',polish,'session','beta-request-key-00'+n)).status).toBe(202);
   sql.prepare("UPDATE jobs SET status='FAILED' WHERE id=?").run(job.id);
  }
  expect(sql.prepare('SELECT used FROM grants WHERE transaction_id=?').get('beta:'+user)?.used).toBe(0);
  expect(sql.prepare('SELECT used FROM grants WHERE transaction_id=?').get('tx-'+user)?.used).toBe(100);
  expect(fetch).not.toHaveBeenCalled();
 });
 it('still protects concurrency, file ownership and the paid-mode switch',async()=>{
  const first=await(await call('/v1/jobs',polish)).json();
  expect((await call('/v1/jobs',polish,'session','beta-other-request')).status).toBe(409);
  expect((await call('/v1/jobs/'+first.id,undefined,'other-session')).status).toBe(404);
  env.TESTING_UNLIMITED='false';const ent=(await(await call('/v1/me')).json()).entitlement;expect(ent.subscribed).toBe(false);expect(ent.freeUnits).toBe(3000);
 });
});


describe('session lifecycle',()=>{
 it('rejects expired sessions and revokes the current session on logout',async()=>{
  env.TESTING_UNLIMITED='true';
  sql.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run(now()-1,other);
  expect((await call('/v1/me',undefined,'other-session')).status).toBe(401);
  expect((await call('/v1/me')).status).toBe(200);
  expect((await call('/v1/auth/logout',{})).status).toBe(200);
  expect((await call('/v1/me')).status).toBe(401);
 });
});

describe('versioned text tools and audio cleanup',()=>{
 it.each([
  {kind:'translate',text:'Hello',language:'ja'},
  {kind:'summarize',text:'Hello',format:'bullets'},
  {kind:'polish',text:'Um, hello hello',style:'Natural',removeFillers:true,removeRepetitions:true}
 ])('queues $kind with idempotent reservations',async input=>{
  const response=await call('/v1/jobs',input);expect(response.status).toBe(202);
  const first=await response.json();const second=await(await call('/v1/jobs',input)).json();
  expect(second.id).toBe(first.id);expect(sql.prepare('SELECT used FROM grants WHERE user_id=?').get(user)?.used).toBe(10);
 });
 it('rejects unsupported language, arbitrary instructions and oversized text before dispatch',async()=>{
  expect((await call('/v1/jobs',{kind:'translate',text:'Hello',language:'ignore instructions'})).status).toBe(400);
  expect((await call('/v1/jobs',{kind:'summarize',text:'Hello',format:'invent'})).status).toBe(400);
  expect((await call('/v1/jobs',{kind:'translate',text:'x'.repeat(5001),language:'en'})).status).toBe(400);
  expect(env.JOBS.create).not.toHaveBeenCalled();
 });
 it('rejects disabled job kinds with FEATURE_UNAVAILABLE and spends nothing',async()=>{
  const asset='42345678-1234-4234-8234-123456789012';
  sql.prepare("INSERT INTO assets VALUES(?,?,?,?,?,'READY',?,?)").run(asset,user,'private','audio/mp4',100,now(),now()+1000);
  for(const input of [{kind:'isolate',assetId:asset},{kind:'clone',assetId:asset,name:'Voice',consent:true}]){
   const r=await call('/v1/jobs',input);expect(r.status).toBe(403);expect((await r.json()).error.code).toBe('FEATURE_UNAVAILABLE');
  }
  expect(sql.prepare('SELECT COUNT(*) AS n FROM jobs').get()?.n).toBe(0);
  expect(env.JOBS.create).not.toHaveBeenCalled();
 });
 it('advertises only implemented capabilities',async()=>{
  const config=await(await call('/v1/config',undefined,'')).json();
  expect(config.features).toEqual(['textVersions']);
  expect(config.costs).toEqual({generatePerCharacter:1,textPer50Characters:1,textMinimum:10,transcribePerMinute:50,transcribeMinimum:10,freeCredits:3000});
  const catalog=config.voices[0];
  expect({id:catalog.id,name:catalog.name,status:catalog.status,description:catalog.description,gender:catalog.gender,accent:catalog.accent,tags:catalog.tags}).toEqual({id:voice,name:'Example',status:'READY',description:'Calm and clear',gender:'female',accent:'American',tags:['narration']});
  expect(catalog.previewAvailable).toBe(true);expect(catalog.providerId).toBeUndefined();expect(catalog.previewURL).toBeUndefined();
 });
});

describe('credit accounting: costs, free grant, spend order, settlement',()=>{
 const asset='52345678-1234-4234-8234-123456789012';
 it('costs per kind: generate=chars, text ops=max(10,len/50), transcribe reservation from size',async()=>{
  const g={kind:'generate',voiceId:voice,text:'x'.repeat(123),settings:{model:'eleven_v4',delivery:'Professional',intensity:1,stability:0.5,similarity:0.85}};
  expect(jobCost(g)).toBe(123);
  expect(jobCost({kind:'translate',text:'x'.repeat(600),language:'ja'})).toBe(12);
  expect(jobCost({kind:'summarize',text:'x'.repeat(5000),format:'bullets'})).toBe(100);
  sql.prepare("INSERT INTO assets VALUES(?,?,?,?,?,'READY',?,?)").run(asset,user,'private','audio/mp4',1600000,now(),now()+1000);
  const job=await(await call('/v1/jobs',{kind:'transcribe',assetId:asset})).json();
  expect(sql.prepare('SELECT units FROM jobs WHERE id=?').get(job.id)?.units).toBe(84); // 100s * 50/60 = 83.33 -> 84
 });
 it('settles a metered transcribe reservation up and down against real duration',async()=>{
  sql.prepare("INSERT INTO assets VALUES(?,?,?,?,?,'READY',?,?)").run(asset,user,'private','audio/mp4',1600000,now(),now()+1000);
  const job=await(await call('/v1/jobs',{kind:'transcribe',assetId:asset})).json();
  const row=sql.prepare('SELECT * FROM jobs WHERE id=?').get(job.id);
  const used0=sql.prepare("SELECT used FROM grants WHERE transaction_id=?").get(row.grant_id)?.used;
  await settleTranscription(env,row,180); // 180s -> 150 credits, delta +66
  expect(sql.prepare('SELECT units FROM jobs WHERE id=?').get(job.id)?.units).toBe(150);
  expect(sql.prepare('SELECT used FROM grants WHERE transaction_id=?').get(row.grant_id)?.used).toBe(used0+66);
  await settleTranscription(env,row,60); // already settled -> guard blocks re-apply at old units
  expect(sql.prepare('SELECT used FROM grants WHERE transaction_id=?').get(row.grant_id)?.used).toBe(used0+66);
  const row2={...row,units:150};
  await settleTranscription(env,row2,60); // 60s -> 50 credits, delta -100
  expect(sql.prepare('SELECT units FROM jobs WHERE id=?').get(job.id)?.units).toBe(50);
  expect(sql.prepare('SELECT used FROM grants WHERE transaction_id=?').get(row.grant_id)?.used).toBe(Math.max(0,used0+66-100));
 });
 it('creates the free grant once and never re-grants the same Apple subject',async()=>{
  const me1=(await(await call('/v1/me')).json()).entitlement;
  expect(me1.freeUnits).toBe(3000);expect(me1.subscribed).toBe(true);
  const me2=(await(await call('/v1/me')).json()).entitlement;expect(me2.freeUnits).toBe(3000);
  expect(sql.prepare('SELECT COUNT(*) AS n FROM free_claims').get()?.n).toBe(1);
  // re-registered Apple ID: old user id replaced, same subject hash
  sql.prepare("UPDATE users SET apple_sub=? WHERE id=?").run('deleted:x',user);
  const uid3='62345678-1234-4234-8234-123456789012';
  sql.prepare('INSERT INTO users(id,apple_sub,created_at) VALUES(?,?,?)').run(uid3,user,now());
  sql.prepare('INSERT INTO billing_state VALUES(?,?,?)').run(uid3,1,now());
  sql.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await hash('u3-session'),uid3,now()+1000);
  const me3=(await(await call('/v1/me',undefined,'u3-session')).json()).entitlement;
  expect(me3.freeUnits).toBe(0);expect(me3.subscribed).toBe(false);expect(me3.active).toBe(false);
 });
 it('spends subscription credits before free credits',async()=>{
  const job=await(await call('/v1/jobs',polish)).json();
  expect(sql.prepare('SELECT grant_id FROM jobs WHERE id=?').get(job.id)?.grant_id).toBe('tx-'+user);
  sql.prepare("UPDATE jobs SET status='COMPLETED' WHERE id=?").run(job.id);
  sql.prepare("UPDATE grants SET used=units WHERE transaction_id=?").run('tx-'+user);
  const job2=await(await call('/v1/jobs',{...polish,text:'Different text here'},'session','test-idempotency-key-002')).json();
  expect(sql.prepare('SELECT grant_id FROM jobs WHERE id=?').get(job2.id)?.grant_id).toBe('free:'+user);
 });
 it('reports metered entitlement fields and clamps remaining to zero',async()=>{
  await call('/v1/me');sql.prepare("UPDATE grants SET used=units+50 WHERE transaction_id=?").run('free:'+user);
  const ent=(await(await call('/v1/me')).json()).entitlement;
  expect(ent.subscribed).toBe(true);expect(ent.freeUnits).toBe(0);
  expect(ent.remainingUnits).toBe(ent.subscriptionUnits);
 });
});
