import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks=vi.hoisted(()=>({
 findFirst:vi.fn(),update:vi.fn(),updateMany:vi.fn(),create:vi.fn(),clone:vi.fn(),remove:vi.fn(),
}));
vi.mock('@/lib/db',()=>{
 const tx={userVoice:{findFirst:mocks.findFirst,update:mocks.update,updateMany:mocks.updateMany,create:mocks.create}};
 return {db:{...tx,$transaction:async(fn:(value:typeof tx)=>unknown)=>fn(tx)},localUserId:'test-user'};
});
vi.mock('@/lib/providers/elevenlabs',()=>({cloneVoice:mocks.clone,deleteProviderVoice:mocks.remove}));
import { DELETE, PATCH } from '@/app/api/voices/[id]/route';
import { POST } from '@/app/api/voices/clone/route';
const params={params:Promise.resolve({id:'voice'})};
beforeEach(()=>{vi.resetAllMocks();mocks.update.mockResolvedValue({id:'voice'});mocks.updateMany.mockResolvedValue({count:1})});
describe('voice lifecycle',()=>{
 it('allows removing failed local records without a provider identifier',async()=>{
  mocks.findFirst.mockResolvedValue({id:'voice',status:'FAILED',source:'created',providerVoiceId:null});
  expect((await DELETE(new NextRequest('http://localhost'),params)).status).toBe(204);
  expect(mocks.remove).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:'DELETED'})}));
 });
 it('does not delete a voice while creation is in progress',async()=>{
  mocks.findFirst.mockResolvedValue({id:'voice',status:'CREATING',source:'created'});mocks.updateMany.mockResolvedValue({count:0});
  expect((await DELETE(new NextRequest('http://localhost'),params)).status).toBe(409);
  expect(mocks.remove).not.toHaveBeenCalled();
 });
 it('rejects setting an unavailable voice as default',async()=>{
  mocks.findFirst.mockResolvedValue(null);
  expect((await PATCH(new NextRequest('http://localhost',{method:'PATCH',body:JSON.stringify({isDefault:true})}),params)).status).toBe(422);
  expect(mocks.updateMany).not.toHaveBeenCalled();
 });
 it('accepts browser recording MIME parameters when cloning',async()=>{
  mocks.findFirst.mockResolvedValue(null);mocks.create.mockResolvedValue({id:'voice'});mocks.clone.mockResolvedValue({voice_id:'remote'});
  const form=new FormData();form.set('name','My voice');form.set('consent','true');form.append('files',new File(['audio'],'sample.webm',{type:'audio/webm;codecs=opus'}));
  expect((await POST(new NextRequest('http://localhost',{method:'POST',body:form}))).status).toBe(201);
  expect(mocks.clone.mock.calls[0][0].files[0].type).toBe('audio/webm');
 });
 it('rejects more than five samples before calling the provider',async()=>{
  const form=new FormData();form.set('name','My voice');form.set('consent','true');
  for(let i=0;i<6;i++)form.append('files',new File(['audio'],`${i}.wav`,{type:'audio/wav'}));
  expect((await POST(new NextRequest('http://localhost',{method:'POST',body:form}))).status).toBe(400);
  expect(mocks.clone).not.toHaveBeenCalled();
 });
 it('compensates a remote clone when database persistence fails',async()=>{
  mocks.findFirst.mockResolvedValue(null);mocks.create.mockResolvedValue({id:'voice'});mocks.clone.mockResolvedValue({voice_id:'remote'});
  mocks.update.mockRejectedValueOnce(new SyntaxError('persistence failed'));
  const form=new FormData();form.set('name','My voice');form.set('consent','true');form.append('files',new File(['audio'],'sample.wav',{type:'audio/wav'}));
  await POST(new NextRequest('http://localhost',{method:'POST',body:form}));
  expect(mocks.remove).toHaveBeenCalledWith('remote');
  expect(mocks.update).toHaveBeenLastCalledWith({where:{id:'voice'},data:{status:'FAILED'}});
 });
});
