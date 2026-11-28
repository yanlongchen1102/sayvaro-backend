import { describe, expect, it, vi } from "vitest";
import { recordingFile, validateAudio } from "@/lib/audio";
vi.mock("@/lib/providers/elevenlabs",()=>({transcribe:vi.fn(async()=>({text:"hello"}))}));
import { transcribe } from "@/lib/providers/elevenlabs";
import { POST } from "@/app/api/transcribe/route";
import { NextRequest } from "next/server";

describe("audio uploads and browser recordings",()=>{
  it.each([['audio/webm;codecs=opus','webm','audio/webm'],['audio/mp4;codecs=mp4a.40.2','m4a','audio/mp4'],['audio/ogg;codecs=opus','ogg','audio/ogg']])("accepts %s with correct extension",(type,ext,normalized)=>{
    const file=recordingFile([new Blob(['recording'])],type);
    expect(file.name).toBe(`recording.${ext}`);
    expect(validateAudio(file).type).toBe(normalized);
  });
  it("accepts a known extension when MIME is unavailable",()=>expect(validateAudio(new File(['a'],'sample.M4A')).type).toBe('audio/mp4'));
  it("rejects empty or unsupported files",()=>{
    expect(()=>validateAudio(new File([],'sample.webm',{type:'audio/webm'}))).toThrow('empty');
    expect(()=>validateAudio(new File(['a'],'sample.webm',{type:'text/plain'}))).toThrow('Unsupported');
    expect(()=>validateAudio(new File(['a'],'unknown.bin'))).toThrow('Unsupported');
  });
  it("rejects oversized files",()=>{
    const file=new File(['a'],'sample.wav',{type:'audio/wav'});
    Object.defineProperty(file,'size',{value:100*1024*1024+1});
    expect(()=>validateAudio(file)).toThrow('100 MB');
  });
  it("passes an actual multipart browser recording through the route",async()=>{
    const form=new FormData();form.set('file',recordingFile([new Blob(['recording'])],'audio/webm;codecs=opus'));
    const response=await POST(new NextRequest('http://localhost/api/transcribe',{method:'POST',body:form}));
    expect(response.status).toBe(200);expect(await response.json()).toEqual({text:'hello'});
    expect(vi.mocked(transcribe).mock.calls.at(-1)?.[0].type).toBe('audio/webm');
  });
  it("returns 400 for an empty recording",async()=>{
    const form=new FormData();form.set('file',new File([],'empty.webm',{type:'audio/webm'}));
    expect((await POST(new NextRequest('http://localhost/api/transcribe',{method:'POST',body:form}))).status).toBe(400);
  });
});
