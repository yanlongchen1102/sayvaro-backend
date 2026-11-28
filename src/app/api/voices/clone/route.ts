import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, localUserId } from "@/lib/db";
import { cloneVoice, deleteProviderVoice } from "@/lib/providers/elevenlabs";
import { apiError, AppError } from "@/lib/errors";
import { validateAudio } from "@/lib/audio";
export async function POST(req:NextRequest){
  let voiceId:string|undefined, providerVoiceId:string|undefined;
  try {
    const form=await req.formData();
    const name=z.string().trim().min(1).max(200).parse(form.get("name"));
    const description=z.string().trim().max(2000).parse(form.get("description")||"");
    if(form.get("consent")!=="true")throw new AppError(400,"Voice-use authorization must be confirmed.");
    const samples=form.getAll("files");
    if(!samples.length||samples.length>5||samples.some(x=>!(x instanceof File)))throw new AppError(400,"Provide between one and five audio samples.");
    const files=(samples as File[]).map(validateAudio);
    const voice=await db.$transaction(async tx=>{
      const active=await tx.userVoice.findFirst({where:{userId:localUserId,status:"CREATING"}});
      if(active)throw new AppError(409,"A voice creation is already in progress. Resolve it before submitting another.");
      return tx.userVoice.create({data:{userId:localUserId,name,description:description||null,consentAt:new Date(),consentVersion:"v1",status:"CREATING"}});
    });
    voiceId=voice.id;
    const result=await cloneVoice({name,description:description||undefined,files,removeBackgroundNoise:form.get("removeBackgroundNoise")==="true"});
    providerVoiceId=result.voice_id;
    if(!providerVoiceId)throw new AppError(502,"The provider returned no voice identifier.");
    return NextResponse.json(await db.userVoice.update({where:{id:voice.id},data:{providerVoiceId,requiresVerification:Boolean(result.requires_verification),status:result.requires_verification?"VERIFICATION_REQUIRED":"READY"}}),{status:201});
  }catch(error){
    // Compensate a completed remote clone if persisting it failed.
    let orphaned=false;
    if(providerVoiceId){try{await deleteProviderVoice(providerVoiceId)}catch{orphaned=true}}
    if(voiceId)await db.userVoice.update({where:{id:voiceId},data:{status:orphaned?"DELETE_FAILED":"FAILED",...(orphaned?{providerVoiceId}: {})}}).catch(()=>undefined);
    return apiError(error);
  }
}
