import { projectPatch } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server"; import { db } from "@/lib/db"; import { apiError, AppError } from "@/lib/errors";
export async function GET(_:NextRequest,{params}:{params:Promise<{id:string}>}) {try {const item=await db.project.findUnique({where:{id:(await params).id},include:{revisions:{orderBy:{createdAt:"desc"}},generations:{orderBy:{createdAt:"desc"}}}});if(!item)throw new AppError(404,"Project not found.");return NextResponse.json(item);}catch(e){return apiError(e)}}
export async function PATCH(req:NextRequest,{params}:{params:Promise<{id:string}>}) {
  try {
    const id=(await params).id;
    const {revisionKind,revisionContent,...data}=projectPatch.parse(await req.json());
    const result=await db.$transaction(async tx=>{
      const project=await tx.project.update({where:{id},data});
      if(revisionKind!==undefined&&revisionContent!==undefined)await tx.textRevision.create({data:{projectId:id,kind:revisionKind,content:revisionContent}});
      return project;
    });
    return NextResponse.json(result);
  }catch(e){return apiError(e)}
}
export async function DELETE(_:NextRequest,{params}:{params:Promise<{id:string}>}) {try {await db.project.delete({where:{id:(await params).id}});return new NextResponse(null,{status:204});}catch(e){return apiError(e)}}
