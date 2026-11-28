import {z} from 'zod';
export const languages = {
 en:'English','zh-Hans':'Chinese (Simplified)','zh-Hant':'Chinese (Traditional)',ja:'Japanese',ko:'Korean',
 es:'Spanish',fr:'French',de:'German',it:'Italian',pt:'Portuguese',ar:'Arabic',hi:'Hindi',ru:'Russian',
 nl:'Dutch',sv:'Swedish',da:'Danish',no:'Norwegian',fi:'Finnish',pl:'Polish',tr:'Turkish',uk:'Ukrainian',
 el:'Greek',he:'Hebrew',id:'Indonesian',ms:'Malay',vi:'Vietnamese',th:'Thai',ro:'Romanian',cs:'Czech',hu:'Hungarian'
} as const;
const languageSchema=z.string().refine(value=>Object.hasOwn(languages,value),'Unsupported target language');
export const settingsSchema=z.object({stability:z.number().min(0).max(1),similarity:z.number().min(0).max(1),intensity:z.number().min(0).max(2),delivery:z.enum(['Professional','Conversational','Calm','Confident','Energetic','Storytelling']),model:z.string().max(100)});
export const jobInput=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('polish'),text:z.string().trim().min(1).max(5000),style:z.enum(['Professional','Natural','Concise','Engaging','Educational']),removeFillers:z.boolean().optional(),removeRepetitions:z.boolean().optional()}).strict(),
 z.object({kind:z.literal('translate'),text:z.string().trim().min(1).max(5000),language:languageSchema}).strict(),
 z.object({kind:z.literal('summarize'),text:z.string().trim().min(1).max(5000),format:z.enum(['bullets','paragraph'])}).strict(),
 z.object({kind:z.literal('isolate'),assetId:z.string().uuid()}).strict(),
 z.object({kind:z.literal('transcribe'),assetId:z.string().uuid()}).strict(),
 z.object({kind:z.literal('clone'),assetId:z.string().uuid(),name:z.string().trim().min(1).max(100),consent:z.literal(true)}).strict(),
 z.object({kind:z.literal('generate'),text:z.string().trim().min(1).max(5000),voiceId:z.string().uuid(),settings:settingsSchema}).strict()
]);
export type JobInput=z.infer<typeof jobInput>;
export function jobCost(input:JobInput,assetSize=0){
 if(input.kind==='generate')return Array.from(input.text).length;
 if(input.kind==='transcribe')return Math.max(10,Math.ceil((assetSize/16000)*50/60));
 if(input.kind==='clone'||input.kind==='isolate')return 10;
 return Math.max(10,Math.ceil(Array.from(input.text).length/50));
}
export function canonical(value:unknown):string {
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value!==null&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
 return JSON.stringify(value);
}
export function magicMatches(bytes:Uint8Array,mime:string) {
 const ascii=(a:number,b:number)=>String.fromCharCode(...bytes.slice(a,b));
 if(mime==='audio/mp4')return ascii(4,8)==='ftyp';
 if(mime==='audio/wav')return ascii(0,4)==='RIFF'&&ascii(8,12)==='WAVE';
 return mime==='audio/mpeg'&&(ascii(0,3)==='ID3'||(bytes[0]===255&&(bytes[1]&224)===224));
}
