import { listVoices } from "@/lib/voices"; import Voices from "@/components/voices"; export default async function Page(){const voices=await listVoices();return <Voices initial={JSON.parse(JSON.stringify(voices))}/>}
export const dynamic = "force-dynamic";
