import { listVoices } from "@/lib/voices";
import { db } from "@/lib/db"; import { notFound } from "next/navigation"; import Workspace from "@/components/workspace";
export const dynamic = "force-dynamic";
export default async function Page({params}:{params:Promise<{id:string}>}){const project=await db.project.findUnique({where:{id:(await params).id},include:{generations:{orderBy:{createdAt:"desc"}}}});if(!project)notFound();const voices=await listVoices(true);return <Workspace project={JSON.parse(JSON.stringify(project))} voices={JSON.parse(JSON.stringify(voices))}/>}
