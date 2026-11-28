import { NextRequest, NextResponse } from "next/server"; import { transcribe } from "@/lib/providers/elevenlabs"; import { apiError, AppError } from "@/lib/errors";
import { validateAudio } from "@/lib/audio";
export async function POST(req:NextRequest){try{const form=await req.formData(), file=form.get("file");if(!(file instanceof File))throw new AppError(400,"An audio file is required.");return NextResponse.json(await transcribe(validateAudio(file)));}catch(e){return apiError(e)}}
