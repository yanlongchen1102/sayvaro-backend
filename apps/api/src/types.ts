export interface Env {
  DB: D1Database; AUDIO: R2Bucket; JOBS: Workflow<{jobId:string}>;
  APPLE_CLIENT_ID: string; APPLE_TEAM_ID: string; APPLE_KEY_ID: string; APPLE_PRIVATE_KEY: string;
  TOKEN_ENCRYPTION_KEY: string; REVENUECAT_SECRET_API_KEY: string; REVENUECAT_ENTITLEMENT_ID: string;
  REVENUECAT_WEBHOOK_AUTH: string; PRODUCTS_JSON: string;
  ELEVENLABS_API_KEY: string; LLM_BASE_URL: string; LLM_API_KEY: string; LLM_MODEL: string;
  TTS_MODEL: string; EXAMPLE_VOICES_JSON: string; MAX_UPLOAD_BYTES: string;
  DAILY_UNIT_LIMIT: string; MAX_PERSONAL_VOICES: string; RESULT_RETENTION_HOURS: string;
  FREE_CREDITS: string; DISABLED_JOB_KINDS: string;
  TESTING_UNLIMITED?: string;
}
export const testingUnlimited = (env:Env) => env.TESTING_UNLIMITED === 'true';
export type User = {id:string; apple_sub:string; apple_refresh:string|null; status:string};
export type Asset = {id:string;user_id:string;object_key:string;mime:string;size:number;status:string;expires_at:number};
export type VoiceRow = {id:string;user_id:string;name:string;provider_id:string|null;status:string;consent_at:number};
export type Job = {id:string;user_id:string;kind:string;payload:string;status:string;phase:string;result:string|null;error_code:string|null;request_hash:string;created_at:number;updated_at:number;units:number;grant_id:string;access_mode:string};
export type Bindings = {Bindings:Env;Variables:{user:User;sessionHash:string}};
export class ApiError extends Error { constructor(public status:number, public code:string, message:string) {super(message)} }
export const now = () => Math.floor(Date.now()/1000);
export const uuid = () => crypto.randomUUID();
export async function hash(value:string) {return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,'0')).join('')}
export function required(value:string|undefined,name:string):string {if(!value || value.startsWith('REPLACE_'))throw new ApiError(503,'NOT_CONFIGURED',`${name} is not configured.`);return value}
export async function limit(env:Env,key:string,max:number,seconds=60) {
 const bucket=Math.floor(now()/seconds);const row=await env.DB.prepare('INSERT INTO rate_limits(key,count,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count').bind(`${key}:${bucket}`,now()+seconds*2).first<{count:number}>();
 if((row?.count??0)>max)throw new ApiError(429,'RATE_LIMITED','Too many requests. Please try again later.');
}
export function publicJob(job:Job){return {id:job.id,kind:job.kind,status:job.status,phase:job.phase,result:job.result?JSON.parse(job.result):null,errorCode:job.error_code}}
