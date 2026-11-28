import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
const db=vi.hoisted(()=>({userVoice:{upsert:vi.fn(),findMany:vi.fn()}}));
vi.mock('@/lib/db',()=>({db,localUserId:'local-user'}));
import {ensureConfiguredVoice,listVoices} from '@/lib/voices';
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('ELEVENLABS_DEFAULT_VOICE_ID',' provider-voice ')});
afterEach(()=>vi.unstubAllEnvs());
const configured={id:'internal-uuid',userId:'local-user',status:'READY',isDefault:false};
describe('configured voice import',()=>{
 it('does nothing without configuration',async()=>{
  vi.stubEnv('ELEVENLABS_DEFAULT_VOICE_ID',' ');
  expect(await ensureConfiguredVoice()).toBeUndefined();expect(db.userVoice.upsert).not.toHaveBeenCalled();
 });
 it('idempotently imports an existing provider voice without altering existing records',async()=>{
  db.userVoice.upsert.mockResolvedValue(configured);
  expect(await ensureConfiguredVoice()).toEqual(configured);
  expect(db.userVoice.upsert).toHaveBeenCalledWith({where:{providerVoiceId:'provider-voice'},update:{},create:expect.objectContaining({userId:'local-user',providerVoiceId:'provider-voice',source:'imported',status:'READY',cloneType:'existing'})});
 });
 it('does not adopt records belonging to another user',async()=>{
  db.userVoice.upsert.mockResolvedValue({...configured,userId:'other'});
  await expect(ensureConfiguredVoice()).rejects.toThrow('another local user');
 });
 it('does not resurrect deleted voices',async()=>{
  db.userVoice.upsert.mockResolvedValue({...configured,status:'DELETED'});
  await expect(ensureConfiguredVoice()).rejects.toThrow('not ready');
 });
 it('prefers the configured voice while respecting an explicit default',async()=>{
  db.userVoice.upsert.mockResolvedValue(configured);
  db.userVoice.findMany.mockResolvedValue([{id:'other',isDefault:false},configured,{id:'chosen',isDefault:true}]);
  expect((await listVoices(true)).map(v=>v.id)).toEqual(['chosen','internal-uuid','other']);
  expect(db.userVoice.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{userId:'local-user',status:'READY'}}));
 });
});
