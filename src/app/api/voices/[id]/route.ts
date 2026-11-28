import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, localUserId } from "@/lib/db";
import { deleteProviderVoice } from "@/lib/providers/elevenlabs";
import { apiError, AppError } from "@/lib/errors";
async function owned(id:string){const v=await db.userVoice.findFirst({where:{id,userId:localUserId,status:{not:"DELETED"}}});if(!v)throw new AppError(404,"Voice not found.");return v;}
export async function GET(_:NextRequest,{params}:{params:Promise<{id:string}>}){try{return NextResponse.json(await owned((await params).id));}catch(e){return apiError(e)}}
export async function PATCH(req:NextRequest,{params}:{params:Promise<{id:string}>}) {
  try {
    const id=(await params).id;
    const {isDefault}=z.object({isDefault:z.boolean()}).parse(await req.json());
    const result=await db.$transaction(async tx=>{
      const voice=await tx.userVoice.findFirst({where:{id,userId:localUserId,status:"READY"}});
      if(!voice)throw new AppError(422,"Only a ready voice can be the default.");
      if(isDefault)await tx.userVoice.updateMany({where:{userId:localUserId},data:{isDefault:false}});
      return tx.userVoice.update({where:{id},data:{isDefault}});
    });
    return NextResponse.json(result);
  }catch(e){return apiError(e)}
}
export async function DELETE(_:NextRequest,{params}:{params:Promise<{id:string}>}) {
  try {
    const voice=await owned((await params).id);
    if(voice.source!=="created")throw new AppError(403,"Only VoxPolish-created voices can be deleted here.");
    const claimed=await db.userVoice.updateMany({where:{id:voice.id,status:{notIn:["CREATING","DELETING","DELETED"]}},data:{status:"DELETING",isDefault:false}});
    if(!claimed.count)throw new AppError(409,"Voice creation or deletion is still in progress.");
    try {
      if(voice.providerVoiceId)await deleteProviderVoice(voice.providerVoiceId);
      await db.userVoice.update({where:{id:voice.id},data:{status:"DELETED",deletedAt:new Date()}});
    }catch(e){await db.userVoice.update({where:{id:voice.id},data:{status:"DELETE_FAILED"}});throw e;}
    return new NextResponse(null,{status:204});
  }catch(e){return apiError(e)}
}
