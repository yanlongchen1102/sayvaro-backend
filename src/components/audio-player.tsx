"use client";

import { useId, useRef, useState } from "react";

export function AudioPlayer({ src }: { src: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [speed, setSpeed] = useState(1);
  const id = useId();

  function applySpeed(value: number) {
    setSpeed(value);
    if (audio.current) {
      audio.current.preservesPitch = true;
      audio.current.defaultPlaybackRate = value;
      audio.current.playbackRate = value;
    }
  }

  return <div>
    <audio
      ref={audio}
      className="audio"
      controls
      src={src}
      onLoadedMetadata={() => applySpeed(speed)}
      onRateChange={event => setSpeed(event.currentTarget.playbackRate)}
    />
    <div className="row" style={{ marginTop: 10 }}>
      <label htmlFor={id} className="muted">播放语速</label>
      <input
        id={id}
        type="range"
        min={0.5}
        max={2}
        step={0.05}
        value={speed}
        aria-valuetext={`${speed.toFixed(2)} 倍速`}
        onChange={event => applySpeed(Number(event.target.value))}
        style={{ flex: "1 1 120px", minWidth: 80, accentColor: "#8062ef" }}
      />
      <output htmlFor={id} className="pill">{speed.toFixed(2)}×</output>
      <button type="button" className="btn secondary" disabled={speed === 1} onClick={() => applySpeed(1)}>重置</button>
    </div>
    <p className="muted">仅调整试听语速，下载的 MP3 保持原速。</p>
  </div>;
}
