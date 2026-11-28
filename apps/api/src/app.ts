import {Hono} from 'hono';
import {z} from 'zod';
import {authenticate,revokeApple,signIn} from './auth';
import {deleteBillingCustomer,entitlement,products,syncPurchase} from './billing';
import {jobInput,magicMatches} from './contracts';
import {dispatch,examples,ownedAsset,publicVoice,submitJob} from './jobs';
import {removeVoice} from './providers';
import {ApiError,Asset,Bindings,Env,hash,Job,limit,now,publicJob,User,uuid,VoiceRow,testingUnlimited} from './types';
export const app=new Hono<Bindings>();
app.onError((error,c)=>{
 if(error instanceof z.ZodError)return c.json({error:{code:'INVALID_INPUT',message:error.issues.map(x=>x.message).join('; ')}},400);
 if(error instanceof ApiError)return c.json({error:{code:error.code,message:error.message}},error.status as 400);
 console.error('request_failed',{path:c.req.path,name:error.name});
 return c.json({error:{code:'INTERNAL_ERROR',message:'The service could not complete this request. Please retry with the same request key.'}},500);
});
app.use('/v1/*',async(c,next)=>{
 c.header('Cache-Control','no-store');
 if(c.req.method!=='GET'&&!c.req.path.match(/^\/v1\/uploads\/[\w-]+$/)){
  const length=Number(c.req.header('Content-Length')||0);
  if(length>32768)throw new ApiError(413,'REQUEST_TOO_LARGE','Request is too large.');
 }
 await next();
});
async function json(c:any){
 const reader=c.req.raw.body?.getReader();if(!reader)throw new ApiError(400,'INVALID_JSON','JSON body required.');
 const chunks:Uint8Array[]=[];let size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768){await reader.cancel();throw new ApiError(413,'REQUEST_TOO_LARGE','Request is too large.')}chunks.push(value)}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 try{return JSON.parse(new TextDecoder().decode(bytes))}catch{throw new ApiError(400,'INVALID_JSON','Invalid JSON request.')}
}
app.get('/health',c=>c.json({ok:true,version:1}));
app.get('/v1/config',c=>c.json({testingUnlimited:testingUnlimited(c.env),products:Object.entries(testingUnlimited(c.env)?{}:products(c.env)).map(([id,p])=>({id,...p})),model:c.env.TTS_MODEL,deliveryStyles:['Professional'],intensities:[1],maxUploadBytes:Number(c.env.MAX_UPLOAD_BYTES),voices:examples(c.env).map(publicVoice),features:['textVersions'],costs:{generatePerCharacter:1,textPer50Characters:1,textMinimum:10,transcribePerMinute:50,transcribeMinimum:10,freeCredits:Number(c.env.FREE_CREDITS)},resultRetentionHours:Number(c.env.RESULT_RETENTION_HOURS)}));
app.post('/v1/auth/challenge',async c=>{
 await limit(c.env,'challenge:'+await hash(c.req.header('CF-Connecting-IP')||'local'),10,600);
 const id=uuid(),nonce=await hash(uuid()+uuid());
 await c.env.DB.prepare('INSERT INTO challenges(id,nonce,expires_at) VALUES(?,?,?)').bind(id,nonce,now()+300).run();
 return c.json({id,nonce});
});
app.post('/v1/auth/apple',async c=>{
 await limit(c.env,'login:'+await hash(c.req.header('CF-Connecting-IP')||'local'),20,600);
 const input=z.object({challengeId:z.string().uuid(),identityToken:z.string().max(10000),authorizationCode:z.string().max(10000)}).parse(await json(c));
 return c.json(await signIn(c.env,input));
});
// Webhooks are authenticated lookup hints; current server-fetched state is authoritative.
app.post('/v1/billing/revenuecat',async c=>{
 if(!c.env.REVENUECAT_WEBHOOK_AUTH||await hash(c.req.header('Authorization')??'')!==await hash(c.env.REVENUECAT_WEBHOOK_AUTH))throw new ApiError(401,'INVALID_WEBHOOK','Unauthorized.');
 const body=z.object({event:z.object({id:z.string(),type:z.string(),app_user_id:z.string().optional(),aliases:z.array(z.string()).max(50).optional(),transferred_from:z.array(z.string()).max(50).optional(),transferred_to:z.array(z.string()).max(50).optional()})}).parse(await json(c));
 if(body.event.type==='TEST')return c.json({ok:true});
 const ids=new Set([body.event.app_user_id,...body.event.aliases??[],...body.event.transferred_from??[],...body.event.transferred_to??[]]);
 for(const id of ids){if(!id)continue;const user=await c.env.DB.prepare("SELECT id FROM users WHERE id=? AND status='ACTIVE'").bind(id).first();if(user)await syncPurchase(c.env,id)}
 return c.json({ok:true});
});
app.use('/v1/*',async(c,next)=>{
 const {user,tokenHash}=await authenticate(c.env,c.req.header('Authorization'));c.set('user',user);c.set('sessionHash',tokenHash);
 await limit(c.env,'user:'+user.id,180);await next();
});
app.get('/v1/me',async c=>c.json({id:c.get('user').id,entitlement:await entitlement(c.env,c.get('user').id)}));
app.post('/v1/auth/logout',async c=>{await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(c.get('sessionHash')).run();return c.json({ok:true})});
app.post('/v1/billing/sync',async c=>{
 await limit(c.env,'billing:'+c.get('user').id,10);
 z.object({}).strict().parse(await json(c));return c.json(await syncPurchase(c.env,c.get('user').id));
});
app.post('/v1/uploads',async c=>{
 await limit(c.env,'upload:'+c.get('user').id,20,3600);
 const access=await entitlement(c.env,c.get('user').id);if(!access.active)throw new ApiError(402,'SUBSCRIPTION_REQUIRED','Subscribe to upload audio for cloud processing.');
 const input=z.object({mime:z.enum(['audio/mp4','audio/mpeg','audio/wav']),size:z.number().int().min(12).max(Number(c.env.MAX_UPLOAD_BYTES))}).parse(await json(c));
 const id=uuid(),key=`users/${c.get('user').id}/uploads/${id}`;
 await c.env.DB.prepare("INSERT INTO assets(id,user_id,object_key,mime,size,status,created_at,expires_at) VALUES(?,?,?,?,?,'PENDING',?,?)").bind(id,c.get('user').id,key,input.mime,input.size,now(),now()+86400).run();
 return c.json({id,uploadPath:`/v1/uploads/${id}`},201);
});
app.put('/v1/uploads/:id',async c=>{
 const asset=await c.env.DB.prepare("UPDATE assets SET status='UPLOADING' WHERE id=? AND user_id=? AND status='PENDING' AND expires_at>? RETURNING *").bind(c.req.param('id'),c.get('user').id,now()).first<Asset>();
 if(!asset)throw new ApiError(409,'UPLOAD_UNAVAILABLE','Upload expired or already used.');
 try{
  if(!c.req.raw.body)throw new ApiError(400,'EMPTY_AUDIO','Empty upload.');
  let total=0;let prefix=new Uint8Array(0);let checked=false;
  const stream=c.req.raw.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,controller){
   total+=chunk.length;if(total>asset.size)throw new Error('UPLOAD_SIZE_MISMATCH');
   if(!checked){const next=new Uint8Array(prefix.length+chunk.length);next.set(prefix);next.set(chunk,prefix.length);prefix=next;if(prefix.length<12)return;if(!magicMatches(prefix,asset.mime))throw new Error('INVALID_AUDIO_FORMAT');checked=true;controller.enqueue(prefix);prefix=new Uint8Array(0)}else controller.enqueue(chunk);
  },flush(){if(total!==asset.size||!checked)throw new Error('UPLOAD_SIZE_MISMATCH')}}));
  // R2 requires a known-length stream; TransformStream alone loses that metadata.
  const fixed=new FixedLengthStream(asset.size);
  await Promise.all([stream.pipeTo(fixed.writable),c.env.AUDIO.put(asset.object_key,fixed.readable,{httpMetadata:{contentType:asset.mime}})]);
  await c.env.DB.prepare("UPDATE assets SET status='READY' WHERE id=?").bind(asset.id).run();return c.json({id:asset.id});
 }catch{
  await c.env.AUDIO.delete(asset.object_key);await c.env.DB.prepare("UPDATE assets SET status='FAILED' WHERE id=?").bind(asset.id).run();throw new ApiError(422,'UPLOAD_FAILED','Audio upload failed or the file format did not match. Please upload again.');
 }
});
app.get('/v1/assets/:id',async c=>{
 const asset=await ownedAsset(c.env,c.get('user').id,c.req.param('id'));const object=await c.env.AUDIO.get(asset.object_key,{range:c.req.raw.headers});
 if(!object)throw new ApiError(404,'AUDIO_UNAVAILABLE','The audio file has expired.');
 const headers=new Headers({'Content-Type':asset.mime,'Cache-Control':'private, no-store','Accept-Ranges':'bytes','Content-Disposition':`attachment; filename="${asset.id}.${asset.mime==='audio/mpeg'?'mp3':asset.mime==='audio/mp4'?'m4a':'wav'}"`});
 if(c.req.header('Range')&&object.range&&'offset'in object.range&&object.range.offset!==undefined&&object.range.length){headers.set('Content-Range',`bytes ${object.range.offset}-${object.range.offset+object.range.length-1}/${object.size}`);headers.set('Content-Length',String(object.range.length));return new Response(object.body,{status:206,headers})}
 headers.set('Content-Length',String(object.size));return new Response(object.body,{headers});
});
app.get('/v1/voices',async c=>{
 const personal=await c.env.DB.prepare("SELECT v.*, EXISTS(SELECT 1 FROM jobs j JOIN assets a ON a.id=json_extract(j.result,'$.assetId') WHERE j.user_id=v.user_id AND json_extract(j.payload,'$.voiceId')=v.id AND j.status='COMPLETED' AND a.expires_at>unixepoch()) AS has_preview FROM voices v WHERE user_id=? AND status!='DELETED' ORDER BY created_at DESC").bind(c.get('user').id).all<VoiceRow&{has_preview:number}>();
 return c.json({voices:[...personal.results.map(v=>({id:v.id,name:v.name,personal:true,status:v.status,previewAvailable:!!v.has_preview})),...examples(c.env).map(publicVoice)]});
});
app.get('/v1/voices/:id/preview',async c=>{
 const id=c.req.param('id'),owner=c.get('user').id;
 const example=examples(c.env).find(v=>v.id===id);
 if(example?.previewURL){
  const response=await fetch(example.previewURL);if(!response.ok)throw new ApiError(503,'PREVIEW_UNAVAILABLE','Voice preview is unavailable.');return new Response(response.body,{headers:{'Content-Type':'audio/mpeg','Cache-Control':'private, max-age=3600'}});
 }
 const asset=await c.env.DB.prepare("SELECT a.* FROM jobs j JOIN assets a ON a.id=json_extract(j.result,'$.assetId') JOIN voices v ON v.id=json_extract(j.payload,'$.voiceId') WHERE j.user_id=? AND v.user_id=? AND v.id=? AND v.status='READY' AND j.status='COMPLETED' AND a.expires_at>? ORDER BY j.created_at DESC LIMIT 1").bind(owner,owner,id,now()).first<Asset>();
 if(!asset)throw new ApiError(404,'PREVIEW_UNAVAILABLE','Generate a take to hear this voice.');
 const object=await c.env.AUDIO.get(asset.object_key);if(!object)throw new ApiError(404,'PREVIEW_UNAVAILABLE','This preview has expired.');
 return new Response(object.body,{headers:{'Content-Type':asset.mime,'Cache-Control':'private, no-store'}});
});
app.delete('/v1/voices/:id',async c=>{
 const voice=await c.env.DB.prepare("SELECT * FROM voices WHERE id=? AND user_id=? AND status!='DELETED'").bind(c.req.param('id'),c.get('user').id).first<VoiceRow>();
 if(!voice)throw new ApiError(404,'VOICE_UNAVAILABLE','Voice not found.');
 const busy=await c.env.DB.prepare("SELECT id FROM jobs WHERE user_id=? AND status IN ('QUEUED','RUNNING')").bind(c.get('user').id).first();if(busy)throw new ApiError(409,'JOB_IN_PROGRESS','Wait for your current operation to finish.');
 if(voice.status==='UNCERTAIN'||voice.status==='CREATING')throw new ApiError(409,'RECONCILIATION_REQUIRED','Voice creation needs support review before deletion.');
 if(voice.provider_id)await removeVoice(c.env,voice.provider_id);
 await c.env.DB.prepare("UPDATE voices SET status='DELETED' WHERE id=?").bind(voice.id).run();return c.json({ok:true});
});
app.post('/v1/jobs',async c=>{const input=jobInput.parse(await json(c));return c.json(await submitJob(c.env,c.get('user').id,c.req.header('Idempotency-Key')??'',input),202)});
app.get('/v1/jobs',async c=>{const rows=await c.env.DB.prepare('SELECT * FROM jobs WHERE user_id=? ORDER BY created_at DESC LIMIT 50').bind(c.get('user').id).all<Job>();return c.json({jobs:rows.results.map(publicJob)})});
app.get('/v1/jobs/:id',async c=>{const job=await c.env.DB.prepare('SELECT * FROM jobs WHERE id=? AND user_id=?').bind(c.req.param('id'),c.get('user').id).first<Job>();if(!job)throw new ApiError(404,'JOB_NOT_FOUND','Task not found.');return c.json(publicJob(job))});
app.delete('/v1/me',async c=>{
 const user=c.get('user');const busy=await c.env.DB.prepare("SELECT id FROM jobs WHERE user_id=? AND status IN ('QUEUED','RUNNING')").bind(user.id).first();
 if(busy)throw new ApiError(409,'JOB_IN_PROGRESS','Wait for your current cloud task to finish before deleting your account.');
 await c.env.DB.prepare("UPDATE users SET status='DELETING' WHERE id=?").bind(user.id).run();
 await c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(user.id).run();
 return c.json({status:'DELETING',message:'Cloud data deletion is queued. Your App Store subscription must be managed separately.'},202);
});
async function cleanup(env:Env) {
 const queued=await env.DB.prepare("SELECT id FROM jobs WHERE status='QUEUED' LIMIT 30").all<{id:string}>();for(const job of queued.results)await dispatch(env,job.id);
 await env.DB.prepare("UPDATE jobs SET status='UNCERTAIN',error_code='PROVIDER_OUTCOME_UNKNOWN',updated_at=? WHERE status='RUNNING' AND updated_at<?").bind(now(),now()-600).run();
 await env.DB.prepare("UPDATE voices SET status='UNCERTAIN' WHERE status='CREATING' AND id IN (SELECT id FROM jobs WHERE status='UNCERTAIN')").run();
 const assets=await env.DB.prepare('SELECT * FROM assets WHERE expires_at<? LIMIT 100').bind(now()).all<Asset>();for(const asset of assets.results){await env.AUDIO.delete(asset.object_key);await env.DB.prepare('DELETE FROM assets WHERE id=?').bind(asset.id).run()}
 await env.DB.batch([env.DB.prepare('DELETE FROM challenges WHERE expires_at<?').bind(now()),env.DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(now()),env.DB.prepare('DELETE FROM rate_limits WHERE expires_at<?').bind(now()),env.DB.prepare("UPDATE jobs SET payload='{}',result=NULL WHERE created_at<? AND status IN ('COMPLETED','FAILED')").bind(now()-Number(env.RESULT_RETENTION_HOURS)*3600)]);
 const deleting=await env.DB.prepare("SELECT * FROM users WHERE status='DELETING' LIMIT 10").all<User>();
 for(const user of deleting.results){try{
  const voices=await env.DB.prepare("SELECT * FROM voices WHERE user_id=? AND status!='DELETED'").bind(user.id).all<VoiceRow>();
  for(const voice of voices.results){if(voice.status==='UNCERTAIN'||voice.status==='CREATING')throw new Error('requires reconciliation');if(voice.provider_id)await removeVoice(env,voice.provider_id);await env.DB.prepare("UPDATE voices SET status='DELETED' WHERE id=?").bind(voice.id).run()}
  const objects=await env.AUDIO.list({prefix:`users/${user.id}/`,limit:1000});await env.AUDIO.delete(objects.objects.map(x=>x.key));if(objects.truncated)continue;
  await revokeApple(env,user);
  await deleteBillingCustomer(env,user.id);
  await env.DB.batch(['assets','voices','jobs','grants','subscriptions','sessions','billing_state'].map(table=>env.DB.prepare(`DELETE FROM ${table} WHERE user_id=?`).bind(user.id)));
  await env.DB.prepare("UPDATE users SET status='DELETED',apple_refresh=NULL,apple_sub=? WHERE id=?").bind('deleted:'+uuid(),user.id).run();
 }catch{console.error('account_cleanup_pending',{userId:user.id})}}
}
export default {fetch:app.fetch,async scheduled(_event:ScheduledController,env:Env,ctx:ExecutionContext){ctx.waitUntil(cleanup(env))}};
