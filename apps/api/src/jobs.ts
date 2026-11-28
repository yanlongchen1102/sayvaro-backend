import {ApiError, Asset, Env, hash, Job, limit, now, publicJob, uuid, VoiceRow, testingUnlimited} from './types';
import {canonical, JobInput, jobCost} from './contracts';
import {entitlement,spendableGrants} from './billing';
import {providerReady} from './providers';
export function examples(env:Env):{id:string;name:string;providerId:string;previewURL?:string;description?:string;gender?:string;accent?:string;tags?:string[]}[]{return JSON.parse(env.EXAMPLE_VOICES_JSON||'[]')}
export function publicVoice(v:ReturnType<typeof examples>[number]){return{id:v.id,name:v.name,personal:false,status:'READY',previewAvailable:!!v.previewURL,description:v.description,gender:v.gender,accent:v.accent,tags:v.tags}}
export async function resolveVoice(env:Env,userId:string,id:string) {
 const personal=await env.DB.prepare("SELECT * FROM voices WHERE id=? AND user_id=? AND status='READY'").bind(id,userId).first<VoiceRow>();
 if(personal?.provider_id)return {id:personal.id,name:personal.name,providerId:personal.provider_id};
 const example=examples(env).find(x=>x.id===id);if(example)return example;
 throw new ApiError(422,'VOICE_UNAVAILABLE','Select an available voice.');
}
export async function ownedAsset(env:Env,userId:string,id:string) {
 const asset=await env.DB.prepare("SELECT * FROM assets WHERE id=? AND user_id=? AND status='READY' AND expires_at>?").bind(id,userId,now()).first<Asset>();
 if(!asset)throw new ApiError(404,'AUDIO_UNAVAILABLE','The uploaded audio is missing or expired. Please upload it again.');return asset;
}
export async function dispatch(env:Env,id:string) {
 try{await env.JOBS.create({id,params:{jobId:id}})}catch {
   // An existing instance is safe; transient dispatch failures leave the durable outbox row queued.
 }
}
export async function submitJob(env:Env,userId:string,key:string,input:JobInput) {
 if(!/^[A-Za-z0-9_-]{16,100}$/.test(key))throw new ApiError(400,'IDEMPOTENCY_REQUIRED','Provide a unique Idempotency-Key.');
 const requestHash=await hash(canonical(input));
 const existing=await env.DB.prepare('SELECT * FROM jobs WHERE user_id=? AND idempotency_key=?').bind(userId,key).first<Job>();
 if(existing){if(existing.request_hash!==requestHash)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','This request key was already used for different content.');if(existing.status==='QUEUED')await dispatch(env,existing.id);return publicJob(existing)}
 if((env.DISABLED_JOB_KINDS||'').split(',').map(s=>s.trim()).includes(input.kind))throw new ApiError(403,'FEATURE_UNAVAILABLE','This feature is not available yet.');
 providerReady(env,input.kind);
 let asset:Asset|undefined;
 if(input.kind==='clone'||input.kind==='transcribe'||input.kind==='isolate')asset=await ownedAsset(env,userId,input.assetId);
 const access=await entitlement(env,userId);
 const units=jobCost(input,asset?.size);
 let grantId:string|null;
 if(testingUnlimited(env))grantId=access.grantId;
 else{
  const chosen=(await spendableGrants(env,userId)).find(g=>g.remaining>=units);
  if(!chosen){
   if(!access.subscribed)throw new ApiError(402,'SUBSCRIPTION_REQUIRED',`You need ${units} credits; you have ${access.remainingUnits}. Subscribe to continue.`);
   throw new ApiError(402,'INSUFFICIENT_CREDITS',`You need ${units} credits; you have ${access.remainingUnits}. Your weekly credits renew on ${access.expiresAt?new Date(access.expiresAt*1000).toISOString().slice(0,10):'your renewal date'}.`);
  }
  grantId=chosen.id;
 }
 if(input.kind==='generate') {
  await resolveVoice(env,userId,input.voiceId);
  if(input.settings.model!==env.TTS_MODEL)throw new ApiError(422,'UNSUPPORTED_MODEL','Refresh voice settings to use the configured model.');
  if(input.settings.model==='eleven_v4'&&Array.from(input.text).length>2000)throw new ApiError(422,'SCRIPT_TOO_LONG','Eleven v4 supports up to 2,000 characters per take. Please shorten your script.');
  // Delivery is an informational preset; avoid silently accepting unsupported stylistic controls.
  if(input.settings.delivery!=='Professional'||input.settings.intensity!==1)throw new ApiError(422,'UNSUPPORTED_SETTING','This model currently supports the Professional / Balanced preset only.');
 }
 if(input.kind==='clone'){
  const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM voices WHERE user_id=? AND status!='DELETED'").bind(userId).first<{n:number}>();
  if((count?.n??0)>=Number(env.MAX_PERSONAL_VOICES))throw new ApiError(422,'VOICE_LIMIT','Delete an existing personal voice before creating another.');
 }
 const jobId=uuid();
 if(testingUnlimited(env))await env.DB.prepare('INSERT INTO grants(transaction_id,user_id,units,expires_at) VALUES(?,?,0,?) ON CONFLICT(transaction_id) DO NOTHING').bind(grantId,userId,now()).run();
 await limit(env,'jobs:'+userId,300,86400);
 try {
  await env.DB.prepare('INSERT INTO jobs(id,user_id,idempotency_key,request_hash,kind,payload,grant_id,units,created_at,updated_at,daily_limit,access_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(jobId,userId,key,requestHash,input.kind,JSON.stringify(input),grantId,units,now(),now(),Number(env.DAILY_UNIT_LIMIT),testingUnlimited(env)?'beta':'metered').run();
 }catch(error){
  const concurrent=await env.DB.prepare('SELECT * FROM jobs WHERE user_id=? AND idempotency_key=?').bind(userId,key).first<Job>();
  if(concurrent){if(concurrent.request_hash!==requestHash)throw new ApiError(409,'IDEMPOTENCY_CONFLICT','Request key already used.');return publicJob(concurrent)}
  const message=String(error);
  if(message.includes('JOB_IN_PROGRESS'))throw new ApiError(409,'JOB_IN_PROGRESS','Another operation is still running. Open its result before starting a new one.');
  if(message.includes('INSUFFICIENT_CREDITS'))throw new ApiError(402,'INSUFFICIENT_CREDITS','Not enough remaining units.');
  if(message.includes('DAILY_LIMIT'))throw new ApiError(429,'DAILY_LIMIT','The studio has reached its daily AI budget. Please try again tomorrow.');
  throw error;
 }
 await dispatch(env,jobId);
 return publicJob((await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(jobId).first<Job>())!);
}
// Settles a metered transcribe reservation against the provider-reported duration.
// Guarded on units=<reserved> so a workflow retry cannot double-apply the delta.
export async function settleTranscription(env:Env,job:Job,duration:unknown) {
 if(job.access_mode!=='metered'||typeof duration!=='number'||!Number.isFinite(duration)||duration<=0)return;
 const actual=Math.max(10,Math.ceil(duration*50/60));
 if(actual===job.units)return;
 // One transaction: the grant moves only while the job still holds the reservation.
 await env.DB.batch([
  env.DB.prepare('UPDATE grants SET used=MAX(0,used+?) WHERE transaction_id=? AND EXISTS(SELECT 1 FROM jobs WHERE id=? AND units=?)').bind(actual-job.units,job.grant_id,job.id,job.units),
  env.DB.prepare('UPDATE jobs SET units=? WHERE id=? AND units=?').bind(actual,job.id,job.units)
 ]);
}
