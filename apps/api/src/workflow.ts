import {WorkflowEntrypoint,WorkflowEvent,WorkflowStep} from 'cloudflare:workers';
import {ApiError, Env, Job, now, uuid} from './types';
import {speechRequest} from './speech';
import {JobInput} from './contracts';
import {ownedAsset,resolveVoice,settleTranscription} from './jobs';
import {eleven,transformText,ProviderFailure,isolateAudio,boundedAudio,generateTitle} from './providers';
export class AudioWorkflow extends WorkflowEntrypoint<Env,{jobId:string}> {
 async run(event:WorkflowEvent<{jobId:string}>,step:WorkflowStep) {
  const id=event.payload.jobId;
  // This step must NEVER automatically repeat a paid provider request.
  await step.do('execute once',{retries:{limit:0,delay:'1 second'},timeout:'3 minutes'},async()=>{
   const claim=await this.env.DB.prepare("UPDATE jobs SET status='RUNNING',phase='Processing',updated_at=? WHERE id=? AND status='QUEUED' RETURNING *").bind(now(),id).first<Job>();
   if(!claim){await this.env.DB.prepare("UPDATE jobs SET status='UNCERTAIN',error_code='PROVIDER_OUTCOME_UNKNOWN',updated_at=? WHERE id=? AND status='RUNNING'").bind(now(),id).run();return}
   let providerStarted=false;
   try {
    const user=await this.env.DB.prepare("SELECT id FROM users WHERE id=? AND status='ACTIVE'").bind(claim.user_id).first();
    if(!user)throw new ApiError(403,'ACCOUNT_UNAVAILABLE','Account unavailable');
    const input=JSON.parse(claim.payload) as JobInput;let result:Record<string,unknown>;
    if(input.kind==='polish'||input.kind==='translate'||input.kind==='summarize'){
     providerStarted=true;result={text:await transformText(this.env,input)};
    }else if(input.kind==='generate'){
     const voice=await resolveVoice(this.env,claim.user_id,input.voiceId);
     providerStarted=true;
     const request=speechRequest(input,voice.providerId);
     const response=await eleven(this.env,request.path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request.body)});
     const assetId=uuid(),key=`users/${claim.user_id}/generated/${id}.mp3`;
     if(!response.body)throw new ProviderFailure(false,'INVALID_PROVIDER_RESPONSE');
     const audio=await boundedAudio(response.body);
     const object=await this.env.AUDIO.put(key,audio,{httpMetadata:{contentType:'audio/mpeg'}});
     if(!object||object.size===0)throw new ProviderFailure(false,'INVALID_PROVIDER_RESPONSE');
     await this.env.DB.prepare("INSERT INTO assets(id,user_id,object_key,mime,size,status,created_at,expires_at) VALUES(?,?,?,?,?,'READY',?,?)").bind(assetId,claim.user_id,key,'audio/mpeg',object.size,now(),now()+Number(this.env.RESULT_RETENTION_HOURS)*3600).run();
     result={assetId,voiceId:voice.id,voiceName:voice.name};
    }else{
     const asset=await ownedAsset(this.env,claim.user_id,input.assetId);
     const object=await this.env.AUDIO.get(asset.object_key);if(!object)throw new ApiError(404,'AUDIO_UNAVAILABLE','Audio missing');
     if(object.size>Number(this.env.MAX_UPLOAD_BYTES))throw new ApiError(413,'UPLOAD_TOO_LARGE','Audio too large');
     const form=new FormData();const sample=new File([await object.arrayBuffer()],`sample.${asset.mime==='audio/mp4'?'m4a':asset.mime==='audio/wav'?'wav':'mp3'}`,{type:asset.mime});
     if(input.kind==='isolate'){
      providerStarted=true;
      const {audio,mime,audioExtension}=await isolateAudio(this.env,sample);
      const assetId=uuid(),key=`users/${claim.user_id}/cleaned/${id}.${audioExtension}`;
      const output=await this.env.AUDIO.put(key,audio,{httpMetadata:{contentType:mime}});
      if(!output||!output.size)throw new ProviderFailure(false,'INVALID_PROVIDER_RESPONSE');
      await this.env.DB.prepare("INSERT INTO assets(id,user_id,object_key,mime,size,status,created_at,expires_at) VALUES(?,?,?,?,?,'READY',?,?)").bind(assetId,claim.user_id,key,mime,output.size,now(),now()+Number(this.env.RESULT_RETENTION_HOURS)*3600).run();
      result={assetId,audioExtension};
     }else if(input.kind==='transcribe'){
      form.set('file',sample);form.set('model_id','scribe_v2');providerStarted=true;
      const response=await eleven(this.env,'/speech-to-text',{method:'POST',body:form});const data=await response.json() as {text:string;audio_duration_secs?:number};
      if(!data.text?.trim())throw new ProviderFailure(false,'EMPTY_TRANSCRIPTION');result={text:data.text};
      try{result.title=await generateTitle(this.env,data.text)}catch{}
      await settleTranscription(this.env,claim,data.audio_duration_secs);
     }else{
      await this.env.DB.prepare("INSERT INTO voices(id,user_id,name,status,consent_at,consent_version,created_at) VALUES(?,?,?,'CREATING',?,'v1',?)").bind(id,claim.user_id,input.name,now(),now()).run();
      form.set('files',sample);form.set('name',input.name);form.set('description',`Sayvaro task ${id}`);providerStarted=true;
      const response=await eleven(this.env,'/voices/add',{method:'POST',body:form});const data=await response.json() as {voice_id?:string;requires_verification?:boolean};
      if(!data.voice_id)throw new ProviderFailure(false,'INVALID_PROVIDER_RESPONSE');
      const status=data.requires_verification?'VERIFICATION_REQUIRED':'READY';
      await this.env.DB.prepare('UPDATE voices SET provider_id=?,status=? WHERE id=?').bind(data.voice_id,status,id).run();result={voiceId:id,status};
     }
    }
    await this.env.DB.prepare("UPDATE jobs SET status='COMPLETED',phase='Completed',result=?,updated_at=? WHERE id=?").bind(JSON.stringify(result),now(),id).run();
   }catch(error){
    const definite=!providerStarted||(error instanceof ProviderFailure&&error.definite);
    const code=error instanceof ApiError||error instanceof ProviderFailure?error.code:'PROVIDER_OUTCOME_UNKNOWN';
    await this.env.DB.prepare('UPDATE jobs SET status=?,error_code=?,updated_at=? WHERE id=?').bind(definite?'FAILED':'UNCERTAIN',code,now(),id).run();
    await this.env.DB.prepare("UPDATE voices SET status=? WHERE id=? AND status='CREATING'").bind(definite?'FAILED':'UNCERTAIN',id).run();
   }
  });
 }
}

