import {describe,expect,it} from "vitest";
import {generateInput,projectPatch} from "@/lib/validation";
import {apiError} from "@/lib/errors";
import {requestJson} from "@/lib/client-api";
import {vi,afterEach} from "vitest";
afterEach(()=>vi.unstubAllGlobals());
const input={projectId:'b5fe6736-8f0f-4caf-98a1-526ac7bc513a',userVoiceId:'e8b45788-3512-4d6b-a47e-f9f023482fa2',text:'Hello'};
describe('request boundaries',()=>{
 it('rejects paths and unsupported models',()=>{
  expect(generateInput.safeParse({...input,projectId:'../../outside'}).success).toBe(false);
  expect(generateInput.safeParse({...input,modelId:'unknown'}).success).toBe(false);
 });
 it('uses the selected model character limit',()=>{
  expect(generateInput.safeParse({...input,modelId:'eleven_v3',text:'a'.repeat(5001)}).success).toBe(false);
  expect(generateInput.safeParse({...input,text:'a'.repeat(5001)}).success).toBe(true);
 });
 it('rejects invalid project updates',()=>{
  for(const value of [null,{}, {name:'  '},{originalText:4},{originalText:'a',revisionKind:'original'}])expect(projectPatch.safeParse(value).success).toBe(false);
  expect(projectPatch.safeParse({originalText:''}).success).toBe(true);
 });
 it('maps malformed JSON to a client error',()=>expect(apiError(new SyntaxError()).status).toBe(400));
 it('reports a non-JSON failure and accepts an empty 204 response',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response('Bad gateway',{status:502})).mockResolvedValueOnce(new Response(null,{status:204})));
  await expect(requestJson('/api')).rejects.toThrow('502');await expect(requestJson('/api')).resolves.toBeNull();
 });
});
