import {z} from 'zod';
import {ApiError, Env, hash, now, required, testingUnlimited} from './types';
const productSchema=z.record(z.object({units:z.number().int().min(1).max(100000),label:z.string().min(1)}));
export function products(env:Env){return productSchema.parse(JSON.parse(env.PRODUCTS_JSON||'{}'))}
const date=z.string().nullable().optional();
const customerSchema=z.object({request_date_ms:z.number(),subscriber:z.object({original_app_user_id:z.string(),entitlements:z.record(z.object({product_identifier:z.string(),expires_date:date})),subscriptions:z.record(z.object({expires_date:date,purchase_date:z.string(),store:z.string(),is_sandbox:z.boolean(),store_transaction_id:z.union([z.string(),z.number().safe()]).nullable().optional(),refunded_at:date,ownership_type:z.string().optional(),period_type:z.string().optional()}))})});
async function revenueCat(env:Env,userId:string,method='GET') {
 const response=await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`,{method,headers:{Authorization:`Bearer ${required(env.REVENUECAT_SECRET_API_KEY,'RevenueCat secret API key')}`},signal:AbortSignal.timeout(20000)});
 if(method==='DELETE'&&response.status===404)return response;
 if(!response.ok)throw new ApiError(503,'BILLING_VERIFICATION_UNAVAILABLE','Subscription verification is temporarily unavailable. Please retry.');
 return response;
}
export async function deleteBillingCustomer(env:Env,userId:string) {if(!testingUnlimited(env))await revenueCat(env,userId,'DELETE')}
export async function syncPurchase(env:Env,userId:string) {
 if(testingUnlimited(env))return entitlement(env,userId,false);
 const entitlementId=required(env.REVENUECAT_ENTITLEMENT_ID,'RevenueCat entitlement ID');
 const user=await env.DB.prepare("SELECT id FROM users WHERE id=? AND status='ACTIVE'").bind(userId).first();
 if(!user)throw new ApiError(404,'ACCOUNT_NOT_FOUND','Account is not active.');
 const parsed=customerSchema.safeParse(await(await revenueCat(env,userId)).json());
 if(!parsed.success)throw new ApiError(503,'BILLING_VERIFICATION_UNAVAILABLE','Subscription verification returned an incomplete response. Please retry.');
 const data=parsed.data;
 // This app never creates anonymous RC users or shares subscriptions between accounts.
 const identityMatches=data.subscriber.original_app_user_id===userId;
 const access=data.subscriber.entitlements[entitlementId];
 const product=access?.product_identifier;
 const sub=product?data.subscriber.subscriptions[product]:undefined;
 const expires=Math.floor(Math.min(Date.parse(access?.expires_date??''),Date.parse(sub?.expires_date??''))/1000);
 const active=identityMatches&&!!product&&!!products(env)[product]&&!!sub&&sub.store==='app_store'&&sub.ownership_type==='PURCHASED'&&sub.period_type==='normal'&&!sub.refunded_at&&expires>now()&&!!sub.store_transaction_id;
 const stamp=data.request_date_ms;
 const statements=[
  env.DB.prepare('INSERT INTO billing_state(user_id,snapshot_ms,checked_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET snapshot_ms=excluded.snapshot_ms,checked_at=excluded.checked_at WHERE excluded.snapshot_ms>=billing_state.snapshot_ms').bind(userId,stamp,now()),
  env.DB.prepare('UPDATE subscriptions SET active=0,checked_at=? WHERE user_id=? AND (SELECT snapshot_ms FROM billing_state WHERE user_id=?)=?').bind(now(),userId,userId,stamp),
  env.DB.prepare("UPDATE grants SET revoked=1 WHERE user_id=? AND transaction_id NOT LIKE 'free:%' AND (SELECT snapshot_ms FROM billing_state WHERE user_id=?)=?").bind(userId,userId,stamp)
 ];
 if(active&&sub&&product){
  // Store transaction identity, not webhook identity, gives one grant per renewal.
  const transaction=String(sub.store_transaction_id);
  const existing=await env.DB.prepare('SELECT user_id FROM grants WHERE transaction_id=?').bind(transaction).first<{user_id:string}>();
  if(existing&&existing.user_id!==userId)throw new ApiError(409,'PURCHASE_ACCOUNT_MISMATCH','Restore with the original app account.');
  statements.push(
   env.DB.prepare('INSERT INTO grants(transaction_id,user_id,units,expires_at,revoked) SELECT ?,?,?,?,0 WHERE (SELECT snapshot_ms FROM billing_state WHERE user_id=?)=? ON CONFLICT(transaction_id) DO UPDATE SET expires_at=excluded.expires_at,revoked=0 WHERE grants.user_id=excluded.user_id').bind(transaction,userId,products(env)[product].units,expires,userId,stamp),
   env.DB.prepare('INSERT INTO subscriptions(original_id,user_id,transaction_id,product_id,expires_at,active,checked_at) SELECT ?,?,?,?,?,1,? WHERE (SELECT snapshot_ms FROM billing_state WHERE user_id=?)=? AND EXISTS(SELECT 1 FROM grants WHERE transaction_id=? AND user_id=?) ON CONFLICT(original_id) DO UPDATE SET transaction_id=excluded.transaction_id,product_id=excluded.product_id,expires_at=excluded.expires_at,active=1,checked_at=excluded.checked_at').bind(`rc:${userId}:${entitlementId}`,userId,transaction,product,expires,now(),userId,stamp,transaction,userId)
  );
 }
 await env.DB.batch(statements);
 if(!identityMatches)throw new ApiError(409,'PURCHASE_ACCOUNT_MISMATCH','Sign in with the original app account to restore this purchase.');
 return entitlement(env,userId,false);
}
const subscriptionGrant=(env:Env,userId:string)=>env.DB.prepare('SELECT g.transaction_id,g.units,g.used,g.expires_at FROM grants g JOIN subscriptions s ON s.transaction_id=g.transaction_id WHERE g.user_id=? AND g.revoked=0 AND s.active=1 AND g.expires_at>? ORDER BY g.expires_at DESC LIMIT 1').bind(userId,now()).first<{transaction_id:string;units:number;used:number;expires_at:number}>();
const freeGrant=(env:Env,userId:string)=>env.DB.prepare('SELECT transaction_id,units,used FROM grants WHERE transaction_id=? AND user_id=? AND revoked=0').bind('free:'+userId,userId).first<{transaction_id:string;units:number;used:number}>();
// One free grant per Apple subject; the claim row has no user FK so account deletion cannot reuse it.
async function claimFreeCredits(env:Env,userId:string) {
 if(await freeGrant(env,userId))return;
 const user=await env.DB.prepare("SELECT apple_sub FROM users WHERE id=? AND status='ACTIVE'").bind(userId).first<{apple_sub:string}>();
 const units=Number(env.FREE_CREDITS||0);
 if(!user||units<=0)return;
 const subject=await hash(user.apple_sub);
 await env.DB.batch([
  env.DB.prepare('INSERT INTO free_claims(subject_hash,user_id,claimed_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(subject,userId,now()),
  env.DB.prepare("INSERT INTO grants(transaction_id,user_id,units,expires_at,revoked) SELECT 'free:'||?,?,?,4102444800,0 WHERE EXISTS(SELECT 1 FROM free_claims WHERE subject_hash=? AND user_id=?) ON CONFLICT(transaction_id) DO UPDATE SET revoked=0").bind(userId,userId,units,subject,userId)
 ]);
}
export async function spendableGrants(env:Env,userId:string) {
 const sub=await subscriptionGrant(env,userId),free=await freeGrant(env,userId);
 return [sub,free].flatMap(grant=>grant?[{id:grant.transaction_id,remaining:Math.max(0,grant.units-grant.used)}]:[]);
}
export async function entitlement(env:Env,userId:string,refresh=true) {
 if(testingUnlimited(env)){
  const user=await env.DB.prepare("SELECT id FROM users WHERE id=? AND status='ACTIVE'").bind(userId).first();
  if(!user)throw new ApiError(403,'ACCOUNT_UNAVAILABLE','Account is not active.');
  return {active:true,unlimited:true,subscribed:false,remainingUnits:0,subscriptionUnits:0,freeUnits:0,totalUnits:0,expiresAt:null,grantId:`beta:${userId}`};
 }
 const cached=await env.DB.prepare('SELECT checked_at FROM billing_state WHERE user_id=?').bind(userId).first<{checked_at:number}>();
 if(refresh&&(!cached||cached.checked_at<now()-300))await syncPurchase(env,userId);
 await claimFreeCredits(env,userId);
 const grant=await subscriptionGrant(env,userId),free=await freeGrant(env,userId);
 const subscriptionUnits=grant?Math.max(0,grant.units-grant.used):0,freeUnits=free?Math.max(0,free.units-free.used):0,remaining=subscriptionUnits+freeUnits;
 return {active:remaining>0,subscribed:!!grant,remainingUnits:remaining,subscriptionUnits,freeUnits,totalUnits:grant?.units??0,expiresAt:grant?.expires_at??null,grantId:subscriptionUnits>0?grant!.transaction_id:free?.transaction_id??null};
}
