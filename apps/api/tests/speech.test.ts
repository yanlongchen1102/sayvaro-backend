import {describe,expect,it} from 'vitest';
import {speechRequest} from '../src/speech';
import type {JobInput} from '../src/contracts';
const input:Extract<JobInput,{kind:'generate'}>={kind:'generate',text:'你好，欢迎使用 VoxPolish。',voiceId:'internal-id',settings:{model:'eleven_v4',stability:0.5,similarity:0.85,delivery:'Professional',intensity:1}};
describe('ElevenLabs model routing',()=>{
 it('sends v4 through dialogue with the resolved clone and dialogue settings',()=>{
  expect(speechRequest(input,'cloned-voice')).toEqual({path:'/text-to-dialogue?output_format=mp3_44100_128',body:{model_id:'eleven_v4',inputs:[{text:input.text,voice_id:'cloned-voice'}],settings:{stability:0.5,similarity:0.85}}});
 });
 it('preserves the endpoint and parameters of queued v2 jobs',()=>{
  const request=speechRequest({...input,settings:{...input.settings,model:'eleven_multilingual_v2'}},'old/voice');
  expect(request.path).toBe('/text-to-speech/old%2Fvoice?output_format=mp3_44100_128');
  expect(request.body).toEqual({model_id:'eleven_multilingual_v2',text:input.text,voice_settings:{stability:0.5,similarity_boost:0.85}});
 });
});
