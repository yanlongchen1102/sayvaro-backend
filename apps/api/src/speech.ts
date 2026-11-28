import type {JobInput} from './contracts';

// Use the model saved with the job: a deployment must not change a queued take.
export function speechRequest(input:Extract<JobInput,{kind:'generate'}>,voiceId:string) {
 const {model,stability,similarity}=input.settings;
 if(model==='eleven_v4')return {
  path:'/text-to-dialogue?output_format=mp3_44100_128',
  body:{model_id:model,inputs:[{text:input.text,voice_id:voiceId}],settings:{stability,similarity}},
 };
 // Previously accepted jobs can still complete with their original model.
 return {
  path:`/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
  body:{model_id:model,text:input.text,voice_settings:{stability,similarity_boost:similarity}},
 };
}
