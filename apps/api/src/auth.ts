import {createRemoteJWKSet, jwtVerify, SignJWT, importPKCS8} from 'jose';
import {ApiError, Env, hash, now, required, User, uuid} from './types';
const appleKeys=createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));
export async function appleSecret(env:Env) {
 const key=await importPKCS8(required(env.APPLE_PRIVATE_KEY,'Apple private key').replaceAll('\\n','\n'),'ES256');
 return new SignJWT({}).setProtectedHeader({alg:'ES256',kid:required(env.APPLE_KEY_ID,'Apple key ID')}).setIssuer(required(env.APPLE_TEAM_ID,'Apple team ID')).setSubject(required(env.APPLE_CLIENT_ID,'Bundle ID')).setAudience('https://appleid.apple.com').setIssuedAt().setExpirationTime('5m').sign(key);
}
async function encryptionKey(env:Env) {
 const secret=required(env.TOKEN_ENCRYPTION_KEY,'Token encryption key');
 if(!/^[a-f0-9]{64}$/i.test(secret))throw new ApiError(503,'NOT_CONFIGURED','Token encryption key must be 32 bytes encoded as hex.');
 return crypto.subtle.importKey('raw',Uint8Array.from(secret.match(/../g)!,x=>parseInt(x,16)), 'AES-GCM',false,['encrypt','decrypt']);
}
export async function seal(env:Env,value:string) {
 const iv=crypto.getRandomValues(new Uint8Array(12));const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await encryptionKey(env),new TextEncoder().encode(value)));
 return btoa(String.fromCharCode(...iv,...cipher));
}
export async function unseal(env:Env,value:string) {
 const bytes=Uint8Array.from(atob(value),x=>x.charCodeAt(0));return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await encryptionKey(env),bytes.slice(12)));
}
export async function signIn(env:Env,input:{challengeId:string;identityToken:string;authorizationCode:string}) {
 const challenge=await env.DB.prepare('SELECT nonce FROM challenges WHERE id=? AND expires_at>?').bind(input.challengeId,now()).first<{nonce:string}>();
 if(!challenge)throw new ApiError(401,'INVALID_CHALLENGE','Sign-in expired. Please try again.');
 const audience=required(env.APPLE_CLIENT_ID,'Bundle ID');
 let sub:string;
 try {
   const {payload}=await jwtVerify(input.identityToken,appleKeys,{issuer:'https://appleid.apple.com',audience,algorithms:['RS256'],maxTokenAge:'10m'});
   if(payload.nonce!==challenge.nonce || !payload.sub)throw new Error('nonce');sub=payload.sub;
 } catch {throw new ApiError(401,'INVALID_APPLE_TOKEN','Apple sign-in could not be verified.')}
 const consumed=await env.DB.prepare('DELETE FROM challenges WHERE id=? AND expires_at>?').bind(input.challengeId,now()).run();
 if(consumed.meta.changes!==1)throw new ApiError(401,'REPLAYED_CHALLENGE','Please start sign-in again.');
 const response=await fetch('https://appleid.apple.com/auth/token',{method:'POST',body:new URLSearchParams({client_id:env.APPLE_CLIENT_ID,client_secret:await appleSecret(env),code:input.authorizationCode,grant_type:'authorization_code'}),signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new ApiError(401,'APPLE_CODE_REJECTED','Apple authorization expired. Please sign in again.');
 const tokens=await response.json() as {id_token:string;refresh_token?:string};
 const verified=await jwtVerify(tokens.id_token,appleKeys,{issuer:'https://appleid.apple.com',audience:env.APPLE_CLIENT_ID,algorithms:['RS256']});
 if(verified.payload.sub!==sub)throw new ApiError(401,'IDENTITY_MISMATCH','Apple identities do not match.');
 const encrypted=tokens.refresh_token?await seal(env,tokens.refresh_token):null;
 await env.DB.prepare('INSERT INTO users(id,apple_sub,apple_refresh,created_at) VALUES(?,?,?,?) ON CONFLICT(apple_sub) DO UPDATE SET apple_refresh=COALESCE(excluded.apple_refresh,users.apple_refresh)').bind(uuid(),sub,encrypted,now()).run();
 const user=await env.DB.prepare('SELECT * FROM users WHERE apple_sub=?').bind(sub).first<User>();
 if(!user || user.status!=='ACTIVE')throw new ApiError(403,'ACCOUNT_UNAVAILABLE','Account deletion is in progress.');
 const token=uuid()+uuid(),expiresAt=now()+30*86400;
 await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await hash(token),user.id,expiresAt).run();
 return {token,userId:user.id,expiresAt};
}
export async function authenticate(env:Env,header:string|undefined) {
 if(!header?.startsWith('Bearer '))throw new ApiError(401,'SIGN_IN_REQUIRED','Sign in with Apple to use cloud features.');
 const tokenHash=await hash(header.slice(7));
 const user=await env.DB.prepare("SELECT users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE token_hash=? AND expires_at>? AND users.status='ACTIVE'").bind(tokenHash,now()).first<User>();
 if(!user)throw new ApiError(401,'SESSION_EXPIRED','Please sign in with Apple again.');
 return {user,tokenHash};
}
export async function revokeApple(env:Env,user:User) {
 if(!user.apple_refresh)return;
 const response=await fetch('https://appleid.apple.com/auth/revoke',{method:'POST',body:new URLSearchParams({client_id:env.APPLE_CLIENT_ID,client_secret:await appleSecret(env),token:await unseal(env,user.apple_refresh),token_type_hint:'refresh_token'}),signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new ApiError(503,'REVOCATION_PENDING','Could not revoke Apple authorization. Please retry deletion.');
}
