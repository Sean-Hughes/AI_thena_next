"use client";

import { useEffect, useRef, useState } from "react";
import { VoiceWaveform } from "@/components/chat/recorded-voice";

type Phase = "ready" | "permission" | "listening" | "transcribing" | "thinking" | "speaking" | "error";

function speechText(markdown: string) {
  return markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_#>`~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 3900);
}

export function VoiceConversation({ studentSessionId, capabilityToken, onSend, onClose }: {
  studentSessionId: string;
  capabilityToken: string;
  onSend: (text: string) => Promise<string | null | undefined>;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [heard, setHeard] = useState("");
  const [reply, setReply] = useState("");
  const [error, setError] = useState("");
  const generationRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const finishTurnRef = useRef<(() => void) | null>(null);
  const monitorRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const onSendRef = useRef(onSend);
  useEffect(() => { onSendRef.current = onSend; }, [onSend]);

  function cleanup() {
    generationRef.current += 1;
    if (monitorRef.current) clearInterval(monitorRef.current);
    monitorRef.current = null;
    requestRef.current?.abort();
    requestRef.current = null;
    if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    recorderRef.current = null;
    finishTurnRef.current = null;
    audioRef.current?.pause();
    audioRef.current = null;
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (contextRef.current) void contextRef.current.close();
    contextRef.current = null;
    analyserRef.current = null;
  }

  useEffect(() => () => { cleanup(); }, []);

  function captureTurn(session: number): Promise<Blob | null> {
    return new Promise((resolve, reject) => {
      const stream = streamRef.current;
      const meter = analyserRef.current;
      if (!stream || !meter || session !== generationRef.current) return resolve(null);
      stream.getAudioTracks().forEach((track) => { track.enabled = true; });
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      const chunks: Blob[] = [];
      let started = false;
      let speechAt = 0;
      const turnStartedAt = Date.now();
      const samples = new Uint8Array(meter.frequencyBinCount);
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => reject(new Error("The microphone stopped unexpectedly."));
      recorder.onstop = () => {
        if (monitorRef.current) clearInterval(monitorRef.current);
        monitorRef.current = null;
        recorderRef.current = null;
        finishTurnRef.current = null;
        if (session !== generationRef.current || !started) return resolve(null);
        resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
      };
      recorder.start(250);
      finishTurnRef.current = () => { started = true; if (recorder.state !== "inactive") recorder.stop(); };
      setPhase("listening");
      monitorRef.current = setInterval(() => {
        if (session !== generationRef.current || recorder.state === "inactive") return;
        meter.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) { const value = (sample - 128) / 128; sum += value * value; }
        const rms = Math.sqrt(sum / samples.length);
        const now = Date.now();
        if (rms > 0.025) { started = true; speechAt = now; }
        if ((started && now - speechAt > 1800 && now - turnStartedAt > 900) || now - turnStartedAt > 45_000) recorder.stop();
      }, 70);
    });
  }

  async function runConversation(session: number) {
    try {
      while (session === generationRef.current) {
        const recording = await captureTurn(session);
        if (session !== generationRef.current) return;
        if (!recording?.size) continue;
        streamRef.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
        setPhase("transcribing");
        const controller = new AbortController();
        requestRef.current = controller;
        const form = new FormData();
        form.set("audio", recording, recording.type.startsWith("audio/mp4") ? "message.mp4" : "message.webm");
        form.set("studentSessionId", studentSessionId);
        form.set("capabilityToken", capabilityToken);
        const transcriptResponse = await fetch("/api/demo/transcribe", { method: "POST", body: form, signal: controller.signal });
        const transcriptResult = await transcriptResponse.json();
        if (!transcriptResponse.ok) throw new Error(transcriptResult.error || "Transcription failed.");
        const text = String(transcriptResult.text || "").trim();
        if (session !== generationRef.current) return;
        if (!text) continue;
        setHeard(text);
        setPhase("thinking");
        const answer = await onSendRef.current(text);
        if (session !== generationRef.current) return;
        if (!answer) throw new Error("The coach could not reply. End the conversation and try again.");
        setReply(answer);
        setPhase("speaking");
        const speechResponse = await fetch("/api/demo/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ studentSessionId, capabilityToken, text: speechText(answer) }),
        });
        if (!speechResponse.ok) {
          const failure = await speechResponse.json().catch(() => ({}));
          throw new Error(failure.error || "The Fish voice is unavailable.");
        }
        const audioBlob = await speechResponse.blob();
        if (session !== generationRef.current) return;
        const url = URL.createObjectURL(audioBlob);
        objectUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error("Audio playback failed."));
          void audio.play().catch(reject);
        });
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
        audioRef.current = null;
        requestRef.current = null;
        if (session !== generationRef.current) return;
      }
    } catch (reason) {
      if (session !== generationRef.current) return;
      setError(reason instanceof Error ? reason.message : "Voice conversation stopped. Please try again.");
      setPhase("error");
      streamRef.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
    }
  }

  async function start() {
    cleanup();
    const session = generationRef.current;
    setError("");
    setHeard("");
    setReply("");
    setPhase("permission");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      if (session !== generationRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      const context = new AudioContext();
      contextRef.current = context;
      const source = context.createMediaStreamSource(stream);
      const meter = context.createAnalyser();
      meter.fftSize = 256;
      source.connect(meter);
      analyserRef.current = meter;
      setAnalyser(meter);
      void runConversation(session);
    } catch (reason) {
      if (session !== generationRef.current) return;
      setError(reason instanceof Error ? reason.message : "Microphone access was not available.");
      setPhase("error");
    }
  }

  function end() { cleanup(); onClose(); }

  const status = {
    ready: "Speak naturally with the coach. Your words and the coach’s replies will also appear in the chat.",
    permission: "Waiting for microphone permission…",
    listening: "Listening… Pause when you’re done speaking.",
    transcribing: "Turning your speech into text…",
    thinking: "The coach is thinking…",
    speaking: "The coach is speaking…",
    error: error,
  }[phase];

  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#173a3a]/40 p-4" role="presentation">
    <section role="dialog" aria-modal="true" aria-labelledby="voice-conversation-title" className="w-full max-w-xl rounded-3xl border border-[#d6e5e1] bg-[#fbfaf7] p-6 shadow-[0_24px_80px_rgba(19,55,52,0.2)] sm:p-8">
      <div className="flex items-start justify-between gap-4"><div><h2 id="voice-conversation-title" className="text-xl font-semibold text-[#263d3a]">Voice conversation</h2><p className="mt-2 text-sm leading-6 text-[#526560]">Speak with the AI coach and hear its replies in a Fish voice.</p></div><button type="button" onClick={end} aria-label="End voice conversation" className="rounded-full px-3 py-1 text-xl text-[#526560] hover:bg-[#edf5f3]">×</button></div>
      <div className="mt-7 flex min-h-28 flex-col justify-center rounded-2xl border border-[#d6e5e1] bg-white px-5 py-4"><div className="flex items-center gap-3"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${phase === "listening" ? "bg-[#d8705a]" : "bg-[#a8b9b5]"}`} />{phase === "listening" && analyser ? <VoiceWaveform analyser={analyser} /> : <span aria-hidden="true" className="h-9 flex-1" />}</div><p role="status" className="mt-3 text-sm text-[#526560]">{status}</p></div>
      {heard ? <p className="mt-5 text-sm leading-6 text-[#343530]"><span className="font-semibold">You:</span> {heard}</p> : null}
      {reply ? <p className="mt-3 max-h-36 overflow-auto text-sm leading-6 text-[#343530]"><span className="font-semibold">Coach:</span> {reply}</p> : null}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><p className="max-w-xs text-xs leading-5 text-[#667b78]">Speech is sent for transcription; coach text is sent to Fish for playback. Recordings are not saved by this app.</p><div className="flex gap-2">{phase === "ready" || phase === "error" ? <button type="button" onClick={() => void start()} className="rounded-full bg-[#155f64] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#104f53]">{phase === "error" ? "Try again" : "Start conversation"}</button> : null}{phase === "listening" ? <button type="button" onClick={() => finishTurnRef.current?.()} className="rounded-full bg-[#155f64] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#104f53]">Done speaking</button> : null}<button type="button" onClick={end} className="rounded-full border border-[#d6e5e1] bg-white px-5 py-2.5 text-sm font-semibold text-[#263d3a] hover:bg-[#edf5f3]">End</button></div></div>
    </section>
  </div>;
}
