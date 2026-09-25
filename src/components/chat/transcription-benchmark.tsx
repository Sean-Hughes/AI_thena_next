"use client";

import { useEffect, useRef, useState } from "react";

const MODELS = [
  { id: "spacexai/grok-stt", name: "Grok STT (current app)" },
  { id: "openai/gpt-4o-mini-transcribe", name: "GPT-4o mini" },
  { id: "fish-audio/transcribe-1", name: "Fish Transcribe-1" },
] as const;

type Result = { ms: number; text: string; error?: never } | { ms: number; error: string; text?: never };

async function asMonoWav(recording: Blob): Promise<Blob> {
  const context = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(await recording.arrayBuffer());
  } finally {
    await context.close();
  }
  const sampleRate = 16_000;
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * sampleRate), sampleRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0);
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const wav = new DataView(bytes);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) wav.setUint8(offset + index, value.charCodeAt(index));
  };
  writeText(0, "RIFF");
  wav.setUint32(4, bytes.byteLength - 8, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, sampleRate, true);
  wav.setUint32(28, sampleRate * 2, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  writeText(36, "data");
  wav.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    wav.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Blob([bytes], { type: "audio/wav" });
}

export function TranscriptionBenchmark({ studentSessionId, capabilityToken }: {
  studentSessionId: string | null;
  capabilityToken: string | null;
}) {
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState<"idle" | "recording" | "running">("idle");
  const [recording, setRecording] = useState<Blob | null>(null);
  const [conversionMs, setConversionMs] = useState<number | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [message, setMessage] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const capRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setVisible(new URLSearchParams(window.location.search).has("transcriptionBenchmark"));
    return () => {
      if (capRef.current) clearTimeout(capRef.current);
      abortRef.current?.abort();
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  if (!visible || process.env.NODE_ENV !== "development") return null;

  async function startRecording() {
    if (!studentSessionId || !capabilityToken || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setMessage("Microphone or live demo session unavailable.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      streamRef.current = stream;
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        if (capRef.current) clearTimeout(capRef.current);
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (blob.size) setRecording(blob);
        else setMessage("Nothing was recorded. Please try again.");
        setStatus("idle");
      };
      recorder.onerror = () => { setMessage("Recording failed. Please try again."); stopRecording(); };
      setResults({});
      setRecording(null);
      setConversionMs(null);
      setMessage("");
      recorder.start(250);
      setStatus("recording");
      capRef.current = setTimeout(() => recorder.state === "recording" && recorder.stop(), 30_000);
    } catch {
      setMessage("Microphone access was blocked or unavailable.");
      setStatus("idle");
    }
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  async function compare() {
    if (!recording || !studentSessionId || !capabilityToken || status !== "idle") return;
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("running");
    setMessage("");
    setResults({});
    let wav: Blob;
    try {
      const conversionStarted = performance.now();
      wav = await asMonoWav(recording);
      setConversionMs(Math.round(performance.now() - conversionStarted));
    } catch {
      setMessage("This recording could not be prepared for comparison. Please record another clip.");
      setStatus("idle");
      abortRef.current = null;
      return;
    }
    await Promise.all(MODELS.map(async (model) => {
      const form = new FormData();
      form.set("audio", wav, "comparison.wav");
      form.set("studentSessionId", studentSessionId);
      form.set("capabilityToken", capabilityToken);
      form.set("benchmarkModel", model.id);
      const started = performance.now();
      let result: Result;
      try {
        const response = await fetch("/api/demo/transcribe", { method: "POST", body: form, signal: controller.signal });
        const body = await response.json();
        const ms = Math.round(performance.now() - started);
        result = response.ok ? { ms, text: String(body.text || "").trim() } : { ms, error: String(body.error || `Request failed (${response.status})`) };
      } catch (error) {
        result = { ms: Math.round(performance.now() - started), error: error instanceof Error ? error.message : "Request failed" };
      }
      if (!controller.signal.aborted) setResults((previous) => ({ ...previous, [model.id]: result }));
    }));
    if (!controller.signal.aborted) setStatus("idle");
    abortRef.current = null;
  }

  return <section aria-label="Local transcription comparison" className="mb-4 rounded-2xl border border-[#cbdedb] bg-[#f5faf8] p-4 text-sm text-[#263d3a]">
    <h3 className="font-semibold">Transcription comparison · local test</h3>
    <p className="mt-1 text-xs leading-5 text-[#526560]">Record once, then send the same standard WAV audio to three models. This does not send a message to the coach or generate a voice reply. Each comparison makes three billable transcription requests. The recording stays in this browser tab until you record again or close it.</p>
    <div className="mt-3 flex flex-wrap gap-2">
      {status === "recording"
        ? <button type="button" onClick={stopRecording} className="rounded-full bg-[#155f64] px-4 py-2 font-semibold text-white">Stop recording</button>
        : <button type="button" onClick={() => void startRecording()} disabled={status === "running"} className="rounded-full border border-[#155f64] px-4 py-2 font-semibold text-[#155f64] disabled:opacity-50">{recording ? "Record another clip" : "Record a clip"}</button>}
      <button type="button" onClick={() => void compare()} disabled={!recording || status !== "idle"} className="rounded-full bg-[#155f64] px-4 py-2 font-semibold text-white disabled:opacity-40">Compare three models</button>
    </div>
    {status === "recording" ? <p className="mt-2 text-xs" role="status">Recording… Stops automatically after 30 seconds.</p> : null}
    {status === "running" ? <p className="mt-2 text-xs" role="status">Comparing transcripts…</p> : null}
    {recording && status !== "recording" ? <p className="mt-2 text-xs">Recording ready. You can compare it again, but that incurs three more requests.</p> : null}
    {conversionMs !== null ? <p className="mt-1 text-xs text-[#526560]">Audio preparation: {(conversionMs / 1000).toFixed(2)} seconds (not included in each model’s time).</p> : null}
    {message ? <p className="mt-2 text-xs text-amber-800" role="alert">{message}</p> : null}
    {Object.keys(results).length ? <div className="mt-4 grid gap-3 sm:grid-cols-3">
      {MODELS.map((model) => <div key={model.id} className="min-w-0 rounded-xl border border-[#d6e5e1] bg-white p-3">
        <p className="font-semibold">{model.name}</p>
        {results[model.id] ? <><p className="mt-1 text-xs text-[#526560]">{(results[model.id].ms / 1000).toFixed(2)} seconds</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5">{results[model.id].error || results[model.id].text || "No words returned."}</p></> : <p className="mt-2 text-xs">Waiting…</p>}
      </div>)}
    </div> : null}
  </section>;
}
