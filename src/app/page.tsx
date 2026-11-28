import { db } from "@/lib/db"; import Dashboard from "@/components/dashboard";
export const dynamic = "force-dynamic";
export default async function Page(){const projects=await db.project.findMany({orderBy:{updatedAt:"desc"},include:{_count:{select:{generations:true}}}});return <Dashboard initial={JSON.parse(JSON.stringify(projects))}/>}
