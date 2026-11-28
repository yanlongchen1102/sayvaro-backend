"use client";
import { useEffect, useRef, useState } from "react";
import { Download, Mic, Sparkles, Upload, Volume2, WandSparkles } from "lucide-react";

import { useRecorder } from "@/hooks/use-recorder";
import { AudioPlayer } from "@/components/audio-player";
import { requestJson, errorMessage } from "@/lib/client-api";

import type {GenerationSummary} from "@/lib/client-types";
type Project = { id:string; name:string; originalText:string; optimizedText:string; emotionText:string; generations:GenerationSummary[] };
type Voice = { id:string; name:string; source:string };

export default function Workspace({ project, voices }: { project:Project; voices:Voice[] }) {
  const [item,setItem]=useState(project), [voice,setVoice]=useState(voices[0]?.id || ""), [model,setModel]=useState("eleven_v4");
  const [tags,setTags]=useState(true), [busy,setBusy]=useState(""), [message,setMessage]=useState("");
  const latest = useRef(item);
  latest.current = item;
  const {recording, starting, record} = useRecorder(file => { void upload(file); }, setMessage);
  const queue = useRef(Promise.resolve());
  const saved = useRef(JSON.stringify({originalText:project.originalText, optimizedText:project.optimizedText, emotionText:project.emotionText}));
  const saving = useRef(0);
  const [saveStatus,setSaveStatus] = useState("Saved");
  const [saveRetry,setSaveRetry] = useState(0);
  const script = JSON.stringify({originalText:item.originalText,optimizedText:item.optimizedText,emotionText:item.emotionText});
  useEffect(() => {
    if (script === saved.current && saving.current === 0) { setSaveStatus("Saved"); return; }
    setSaveStatus("Unsaved changes");
    const timeout = setTimeout(() => {
      saving.current += 1;
      setSaveStatus("Saving…");
      queue.current = queue.current.then(async () => {
        try {
          await requestJson(`/api/projects/${project.id}`, {method:"PATCH", headers:{"Content-Type":"application/json"}, body:script});
          saved.current = script;
          const current=latest.current;
          setSaveStatus(JSON.stringify({originalText:current.originalText,optimizedText:current.optimizedText,emotionText:current.emotionText})===script?"Saved":"Unsaved changes");
        } catch(error) { setSaveStatus("Save failed"); setMessage(errorMessage(error)); }
      }).finally(() => { saving.current -= 1; });
    }, 750);
    return () => clearTimeout(timeout);
  }, [script, project.id, saveRetry]);
  useEffect(() => {
    const warn = (event:BeforeUnloadEvent) => {
      const current = latest.current;
      if (saving.current || JSON.stringify({originalText:current.originalText,optimizedText:current.optimizedText,emotionText:current.emotionText}) !== saved.current) {
        event.preventDefault(); event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload",warn);
    const guard = (event:MouseEvent) => {
      if ((event.target as Element).closest("a[href]") && (saving.current || script !== saved.current) && !confirm("Changes are not saved yet. Leave this page?")) { event.preventDefault(); event.stopPropagation(); }
    };
    document.addEventListener("click",guard,true);
    return () => { window.removeEventListener("beforeunload",warn); document.removeEventListener("click",guard,true); };
  }, [script]);
  const operation = useRef(false);
  async function perform(kind:string, task:()=>Promise<void>) {
    if (operation.current) return;
    operation.current = true; setBusy(kind); setMessage("");
    try { await task(); } catch(error) { setMessage(errorMessage(error)); }
    finally { operation.current = false; setBusy(""); }
  }
  async function upload(file:File) {
    await perform("transcribe", async () => {
      const form = new FormData(); form.set("file",file);
      const data = await requestJson<{text:string}>("/api/transcribe",{method:"POST",body:form});
      if (latest.current.originalText && !confirm("Replace the current original script?")) return;
      setItem(current=>({...current,originalText:data.text}));
    });
  }
  async function runAi(kind:"optimize"|"emotion") {
    const field = kind === "optimize" ? "optimizedText" : "emotionText";
    const sourceField = kind === "optimize" ? "originalText" : "optimizedText";
    const text = item[sourceField], previous = item[field];
    if (!text.trim()) { setMessage("Write or transcribe a script first."); return; }
    await perform(kind, async () => {
      const data = await requestJson<{text:string}>(`/api/${kind}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(kind==="optimize"?{text,mode:"strong",language:"original"}:{text,intensity:"natural"})});
      if ((latest.current[sourceField] !== text || latest.current[field] !== previous) && !confirm("The script changed while AI was working. Apply this result anyway?")) return;
      setItem(current=>({...current,[field]:data.text}));
    });
  }
  async function generate(emotion=tags) {
    const emotionEnabled = Boolean(emotion && item.emotionText.trim());
    const text = emotionEnabled ? item.emotionText : item.optimizedText || item.originalText;
    if (!voice) { setMessage("Create or select a ready voice first."); return; }
    if (!text.trim()) { setMessage("No script is available."); return; }
    await perform("audio", async () => {
      const generation = await requestJson<GenerationSummary>("/api/generate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({projectId:item.id,userVoiceId:voice,text,modelId:model,emotionEnabled})});
      setItem(current=>({...current,generations:[generation,...current.generations]}));
    });
  }
  return <>
    <div className="row" style={{justifyContent:"space-between"}}><div><h1 className="title">{item.name}</h1><p className="muted">{saveStatus} · Auto-saves locally after each edit.</p></div><span className="pill">LOCAL MVP</span></div>
    {message&&<p className="error">{message}</p>}{saveStatus==="Save failed"&&<button className="btn secondary" onClick={()=>setSaveRetry(x=>x+1)}>Retry save</button>}
    <div className="workspace">
      <section className="card"><h2 className="section-title">1. Original input</h2><textarea className="textarea" value={item.originalText} placeholder="Paste or write your rough script…" onChange={e=>setItem({...item,originalText:e.target.value})}/><div className="row" style={{marginTop:10}}><label className="btn secondary"><Upload size={14}/> Upload audio<input disabled={!!busy||recording||starting} hidden type="file" accept="audio/*" onChange={e=>e.target.files?.[0]&&upload(e.target.files[0])}/></label><button className="btn secondary" disabled={!!busy||starting} onClick={record}><Mic size={14}/>{recording?" Stop":" Record"}</button><span className="muted">{busy==="transcribe"?"Transcribing…":"Scribe v2"}</span></div></section>
      <section className="card"><h2 className="section-title">2. AI rewrite</h2><textarea className="textarea" value={item.optimizedText} placeholder="Your polished script will appear here." onChange={e=>setItem({...item,optimizedText:e.target.value})}/><button className="btn" disabled={!!busy||recording||starting} onClick={()=>runAi("optimize")}><WandSparkles size={14}/>{busy==="optimize"?" 深度重写中…":" 深度重写"}</button></section>
      <section className="card"><h2 className="section-title">3. Emotion direction</h2><textarea className="textarea" value={item.emotionText} placeholder="Sparse audio tags appear here." onChange={e=>setItem({...item,emotionText:e.target.value})}/><button className="btn" disabled={!!busy||recording||starting} onClick={()=>runAi("emotion")}><Sparkles size={14}/>{busy==="emotion"?" Directing…":" Add emotion tags"}</button><p className="muted">Script word integrity is validated server-side.</p></section>
      <section className="card"><h2 className="section-title">4. Generate audio</h2><label className="label">Voice</label><select className="select" value={voice} onChange={e=>setVoice(e.target.value)}><option value="">Select a voice</option>{voices.map(v=><option key={v.id} value={v.id}>{v.name} · {v.source==="created"?"Personal Clone":"Existing Voice"}</option>)}</select><label className="label">Model</label><select className="select" value={model} onChange={e=>setModel(e.target.value)}><option>eleven_v4</option><option>eleven_v4_turbo</option><option>eleven_v3</option></select><label className="row muted" style={{margin:"12px 0"}}><input type="checkbox" checked={tags} onChange={e=>setTags(e.target.checked)}/> Use emotion tags</label><div className="row"><button className="btn" disabled={!!busy||recording||starting} onClick={()=>generate()}><Volume2 size={14}/>{busy==="audio"?"Generating…":" Generate audio"}</button><button className="btn secondary" disabled={!!busy||recording||starting} onClick={()=>generate(false)}>Without tags</button></div></section>
      <section className="card full"><h2 className="section-title">Generation history · A/B comparison</h2>{!item.generations.length&&<p className="muted">Finished voiceovers appear here.</p>}<div className="grid">{item.generations.map(g=><div key={g.id} className="card"><div className="row" style={{justifyContent:"space-between"}}><strong>{g.emotionEnabled?"B · Emotion tags":"A · No tags"}</strong><span className="pill">{g.modelId}</span></div><p className="muted">{g.voiceName} · {new Date(g.createdAt).toLocaleString()}</p>{g.status==="READY"?<><AudioPlayer src={`/api/generations/${g.id}/audio`}/><a className="btn secondary" download href={`/api/generations/${g.id}/audio`}><Download size={14}/> Download MP3</a></>:<p className="error">{g.errorMessage||g.status}</p>}</div>)}</div></section>
    </div>
  </>;
}
