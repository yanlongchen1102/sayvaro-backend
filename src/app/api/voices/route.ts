import { NextResponse } from "next/server"; import { listVoices } from "@/lib/voices"; import { apiError } from "@/lib/errors";
export async function GET(){try{return NextResponse.json(await listVoices());}catch(e){return apiError(e)}}
