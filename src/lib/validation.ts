import { z } from "zod";
export const scriptText = z.string().trim().min(1,"Text is required.").max(10000);
export const generateInput = z.object({
  projectId:z.string().uuid(), userVoiceId:z.string().uuid(), text:scriptText,
  modelId:z.enum(["eleven_v4","eleven_v4_turbo","eleven_v3"]).default("eleven_v4"),
  emotionEnabled:z.boolean().default(false),
}).superRefine((value,ctx)=>{if(value.modelId==="eleven_v3"&&value.text.length>5000)ctx.addIssue({code:z.ZodIssueCode.custom,path:["text"],message:"Eleven v3 accepts at most 5,000 characters."})});
export const projectPatch = z.object({
  name:z.string().trim().min(1).max(200).optional(),
  originalText:z.string().max(100000).optional(),optimizedText:z.string().max(100000).optional(),emotionText:z.string().max(100000).optional(),
  revisionKind:z.enum(["original","optimized","emotion"]).optional(),revisionContent:z.string().max(100000).optional(),
}).refine(value=>[value.name,value.originalText,value.optimizedText,value.emotionText].some(x=>x!==undefined),"No editable fields supplied.")
.refine(value=>(value.revisionKind===undefined)===(value.revisionContent===undefined),"Revision kind and content must be supplied together.");
