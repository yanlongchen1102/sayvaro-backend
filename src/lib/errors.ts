import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { AppError } from "@/lib/app-error";
export { AppError };
export function apiError(error: unknown) {
  if (error instanceof AppError) return NextResponse.json({error:error.message},{status:error.status});
  if (error instanceof ZodError) return NextResponse.json({error:error.issues.map(issue=>`${issue.path.join(".") || "Request"}: ${issue.message}`).join("; ")},{status:400});
  if (error instanceof SyntaxError) return NextResponse.json({error:"Invalid request body."},{status:400});
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2025") return NextResponse.json({error:"Record not found."},{status:404});
    if (error.code === "P2003" || error.code === "P2002") return NextResponse.json({error:"The request conflicts with existing records."},{status:409});
  }
  if (error instanceof Error && ["TimeoutError","AbortError"].includes(error.name)) return NextResponse.json({error:"The provider request timed out. Check its status before retrying."},{status:504});
  console.error("API request failed", error);
  return NextResponse.json({error:"Unexpected server error. Check the server logs."},{status:500});
}
