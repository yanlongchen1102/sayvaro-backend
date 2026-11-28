import { z } from "zod";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db"; import { apiError } from "@/lib/errors";
export async function GET() { try { return NextResponse.json(await db.project.findMany({orderBy:{updatedAt:"desc"}, include:{_count:{select:{generations:true}}}})); } catch(e){return apiError(e);} }
export async function POST(req:NextRequest) { try { const {name}=z.object({name:z.string().trim().min(1).max(200)}).parse(await req.json()); return NextResponse.json(await db.project.create({data:{name}}),{status:201}); } catch(e){return apiError(e);} }
