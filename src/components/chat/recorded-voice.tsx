"use client";

import { useEffect, useRef, useState } from "react";

export type RecordedVoiceState = "idle" | "requesting" | "recording" | "transcribing";
const MAX_RECORDING_MS = 90_000;

function appendTranscript(draft: string, transcript: string) {
  const speech = transcript.trim();
  return speech ? `${draft.trimEnd()}${draft.trim() ? " " : ""}${speech}` : draft;
}

export function VoiceWaveform({ analyser }: { analyser: AnalyserNode | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !analyser) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const samples = new Uint8Array(analyser.frequencyBinCount);
    const levels: number[] = [];
    let frame = 0;
    let lastSample = 0;
    const draw = () => {
      analyser.getByteTimeDomainData(samples);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const pixelRatio = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * pixelRatio) || canvas.height !== Math.round(height * pixelRatio)) {
        canvas.width = Math.round(width * pixelRatio);
        canvas.height = Math.round(height * pixelRatio);
      }
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, width, height);
      if (performance.now() - lastSample >= 42) {
        const rms = Math.sqrt(samples.reduce((sum, sample) => {
          const value = (sample - 128) / 128;
          return sum + value * value;
        }, 0) / samples.length);
        levels.push(Math.min(1, Math.max(0, (rms - 0.008) * 11)));
        lastSample = performance.now();
      }
      const step = 7;
      const count = Math.ceil(width / step);
      if (levels.length > count) levels.splice(0, levels.length - count);
      const start = count - levels.length;
      for (let index = 0; index < count; index += 1) {
        const level = index < start ? 0 : levels[index - start];
        const barHeight = level > 0.035 ? 4 + level * (height - 10) : 2;
        const x = index * step + 2;
        context.fillStyle = level > 0.035 ? "#426663" : "#a8b9b5";
        context.beginPath();
        context.roundRect(x, (height - barHeight) / 2, 2.4, barHeight, 1.2);
        context.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [analyser]);

  return <canvas ref={canvasRef} aria-hidden="true" className="h-9 min-w-0 flex-1" />;
}

export function useRecordedVoiceInput({ draft, onDraft, onSend, enabled, studentSessionId, capabilityToken }: {
  draft: string;
  onDraft: (value: string) => void;
  onSend: (value: string) => Promise<string | null | undefined>;
  enabled: boolean;
  studentSessionId: string | null;
  capabilityToken: string | null;
}) {
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<RecordedVoiceState>("idle");
  const [notice, setNotice] = useState<string | null>(null);
  const [noSignal, setNoSignal] = useState(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const monitorRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  const draftRef = useRef(draft);
  const onDraftRef = useRef(onDraft);
  const onSendRef = useRef(onSend);
  const sendAfterTranscriptionRef = useRef(false);

  useEffect(() => { draftRef.current = draft; onDraftRef.current = onDraft; onSendRef.current = onSend; }, [draft, onDraft, onSend]);
  useEffect(() => {
    setSupported(Boolean(navigator.mediaDevices && "getUserMedia" in navigator.mediaDevices && "MediaRecorder" in window && "AudioContext" in window));
  }, []);

  function releaseMedia() {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    if (monitorRef.current) clearInterval(monitorRef.current);
    monitorRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (contextRef.current) void contextRef.current.close();
    contextRef.current = null;
    setAnalyser(null);
  }

  function cancel() {
    generationRef.current += 1;
    sendAfterTranscriptionRef.current = false;
    requestRef.current?.abort();
    requestRef.current = null;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recorderRef.current = null;
    releaseMedia();
    setState("idle");
    setNotice(null);
    setNoSignal(false);
  }

  useEffect(() => {
    if (!enabled) cancel();
    // Only react to availability changes; callback refs are updated separately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  useEffect(() => () => {
    generationRef.current += 1;
    requestRef.current?.abort();
    if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (contextRef.current) void contextRef.current.close();
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (monitorRef.current) clearInterval(monitorRef.current);
  }, []);

  useEffect(() => {
    if (state !== "recording") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.repeat) return;
      if (event.target instanceof Element && event.target.closest("button, a, [role='button']")) return;
      event.preventDefault();
      const recorder = recorderRef.current;
      if (recorder?.state === "recording") {
        sendAfterTranscriptionRef.current = true;
        setState("transcribing");
        recorder.stop();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state]);

  async function start() {
    if (!enabled || state !== "idle" || !supported) return;
    const generation = ++generationRef.current;
    sendAfterTranscriptionRef.current = false;
    setNotice(null);
    setNoSignal(false);
    setState("requesting");
    let stream: MediaStream | null = null;
    try {
      // Create and resume audio analysis within the microphone click gesture.
      // Creating it after the permission prompt can leave it suspended in browsers.
      const context = new AudioContext();
      contextRef.current = context;
      await context.resume();
      if (generation !== generationRef.current) return;
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((mime) => MediaRecorder.isTypeSupported(mime));
      const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const source = context.createMediaStreamSource(stream);
      const analysis = context.createAnalyser();
      analysis.fftSize = 1024;
      source.connect(analysis);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        releaseMedia();
        recorderRef.current = null;
        if (generation !== generationRef.current) return;
        void upload(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }), generation);
      };
      recorder.onerror = () => {
        cancel();
        setNotice("Recording stopped unexpectedly. Please try again or type your message.");
      };
      recorderRef.current = recorder;
      recorder.start();
      setAnalyser(analysis);
      setState("recording");
      let signalChecks = 0;
      let heardSignal = false;
      const levels = new Uint8Array(analysis.frequencyBinCount);
      monitorRef.current = setInterval(() => {
        signalChecks += 1;
        analysis.getByteTimeDomainData(levels);
        const rms = Math.sqrt(levels.reduce((sum, sample) => {
          const value = (sample - 128) / 128;
          return sum + value * value;
        }, 0) / levels.length);
        if (rms > 0.004) {
          heardSignal = true;
          setNoSignal(false);
        } else if (!heardSignal && signalChecks >= 16) {
          setNoSignal(true);
        }
      }, 250);
      timeoutRef.current = setTimeout(() => {
        if (recorder.state === "recording") {
          setState("transcribing");
          recorder.stop();
        }
      }, MAX_RECORDING_MS);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      releaseMedia();
      if (generation !== generationRef.current) return;
      setState("idle");
      setNotice(error instanceof DOMException && error.name === "NotAllowedError"
        ? "Microphone access was blocked. Allow it in your browser settings, or type your message."
        : "The microphone could not start. Please try again or type your message.");
    }
  }

  function finish() {
    if (state !== "recording") return;
    if (recorderRef.current?.state === "recording") {
      sendAfterTranscriptionRef.current = false;
      setState("transcribing");
      recorderRef.current.stop();
    }
  }

  async function upload(audio: Blob, generation: number) {
    if (!studentSessionId || !capabilityToken || !audio.size) {
      setState("idle");
      setNotice(audio.size ? "This conversation is not ready for voice input." : "No audio was captured. Please try again.");
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const form = new FormData();
      form.append("audio", audio, audio.type.includes("mp4") ? "message.mp4" : "message.webm");
      form.append("studentSessionId", studentSessionId);
      form.append("capabilityToken", capabilityToken);
      const timeout = setTimeout(() => controller.abort(), 45_000);
      let response: Response;
      try {
        response = await fetch("/api/demo/transcribe", { method: "POST", body: form, signal: controller.signal });
      } finally {
        clearTimeout(timeout);
      }
      const payload = await response.json().catch(() => ({})) as { text?: string; error?: string };
      if (!response.ok) throw new Error(payload.error || "Transcription was unavailable. Please try again.");
      if (generation !== generationRef.current) return;
      if (!payload.text?.trim()) throw new Error("I couldn't make out any words. Please try again or type your message.");
      const nextDraft = appendTranscript(draftRef.current, payload.text);
      onDraftRef.current(nextDraft);
      if (sendAfterTranscriptionRef.current) {
        sendAfterTranscriptionRef.current = false;
        setNotice(null);
        void onSendRef.current(nextDraft);
      } else {
        setNotice("Transcription added. Review or edit it, then use the send arrow.");
      }
    } catch (error) {
      if (generation !== generationRef.current) return;
      setNotice(controller.signal.aborted
        ? "Transcription took too long. Please try again or type your message."
        : error instanceof Error ? error.message : "Transcription was unavailable. Please try again.");
    } finally {
      if (generation === generationRef.current) {
        sendAfterTranscriptionRef.current = false;
        requestRef.current = null;
        setState("idle");
      }
    }
  }

  return { supported, state, notice, noSignal, analyser, start, finish, cancel };
}
