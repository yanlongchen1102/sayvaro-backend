import { z } from "zod"; import { scriptText } from "@/lib/validation";
import { NextRequest, NextResponse } from "next/server"; import { optimize } from "@/lib/providers/llm"; import { apiError } from "@/lib/errors";
export async function POST(req:NextRequest){try{const {text,mode,language}=z.object({text:scriptText,mode:z.enum(["light","standard","strong"]).default("standard"),language:z.string().trim().min(1).max(80).default("original")}).parse(await req.json());return NextResponse.json({text:await optimize(text,mode,language)});}catch(e){return apiError(e)}}
