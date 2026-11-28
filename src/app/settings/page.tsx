"use client";
import {useEffect,useState} from "react";
import {requestJson,errorMessage} from "@/lib/client-api";
type Settings={providers:{elevenlabs:boolean;llm:boolean}};
export default function Page(){
  const [data,setData]=useState<Settings>(),[error,setError]=useState("");
  useEffect(()=>{let active=true;requestJson<Settings>("/api/settings").then(value=>{if(active)setData(value)}).catch(error=>{if(active)setError(errorMessage(error))});return()=>{active=false}},[]);
  return <><h1 className="title">Settings</h1><p className="muted">Provider credentials stay server-side in <code>.env</code> and are never sent to the browser.</p><div className="card" style={{marginTop:20}}>{error?<p className="error">{error}</p>:!data?<p className="muted">Loading…</p>:<><p>ElevenLabs: <span className="pill">{data.providers.elevenlabs?"Configured":"Not configured"}</span></p><p>LLM: <span className="pill">{data.providers.llm?"Configured":"Not configured"}</span></p><p className="notice">Set missing keys in <code>.env</code>, then restart the local server. The app will return a clear configuration error for only the unavailable capability.</p></>}</div></>;
}
