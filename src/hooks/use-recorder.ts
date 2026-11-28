"use client";
import { useEffect, useRef, useState } from "react";
import { recordingFile } from "@/lib/audio";

export function useRecorder(onFile: (file: File) => void, onError: (message: string) => void) {
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const active = useRef(false);
  const pending = useRef(false);
  const callbacks = useRef({ onFile, onError });
  callbacks.current = { onFile, onError };
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (recorder.current) {
        recorder.current.onstop = null;
        if (recorder.current.state !== "inactive") recorder.current.stop();
      }
      stream.current?.getTracks().forEach(track => track.stop());
    };
  }, []);
  async function record() {
    if (recorder.current?.state === "recording") { recorder.current.stop(); return; }
    if (pending.current) return;
    pending.current = true;
    setStarting(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("Recording is unavailable. Use HTTPS or localhost and a browser with microphone support.");
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active.current) { input.getTracks().forEach(track => track.stop()); return; }
      stream.current = input;
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find(type => MediaRecorder.isTypeSupported(type));
      const media = new MediaRecorder(input, mimeType ? { mimeType } : undefined);
      recorder.current = media;
      const chunks: Blob[] = [];
      media.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      media.onerror = () => {
        media.onstop = null;
        input.getTracks().forEach(track => track.stop());
        setRecording(false);
        callbacks.current.onError("Recording failed. Please try again.");
      };
      media.onstop = () => {
        input.getTracks().forEach(track => track.stop());
        setRecording(false);
        if (!active.current) return;
        try {
          const file = recordingFile(chunks, media.mimeType);
          if (!file.size) throw new Error("The recording is empty. Please record again.");
          callbacks.current.onFile(file);
        } catch (error) { callbacks.current.onError(error instanceof Error ? error.message : "Recording failed."); }
      };
      media.start();
      setRecording(true);
    } catch (error) {
      stream.current?.getTracks().forEach(track => track.stop());
      if (active.current) callbacks.current.onError(error instanceof Error ? error.message : "Microphone access failed.");
    } finally { pending.current = false; if (active.current) setStarting(false); }
  }
  return { recording, starting, record };
}
