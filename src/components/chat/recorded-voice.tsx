"use client";

import { useEffect, useRef, useState } from "react";

type VoiceState = "idle" | "requesting" | "recording" | "transcribing";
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
    let frame = 0;
    const draw = () => {
      analyser.getByteTimeDomainData(samples);
      const width = canvas.width;
      const height = canvas.height;
      context.clearRect(0, 0, width, height);
      context.strokeStyle = "#155f64";
      context.lineWidth = 2;
      context.lineCap = "round";
      context.beginPath();
      for (let index = 0; index < samples.length; index += 1) {
        const x = (index / (samples.length - 1)) * width;
        const y = (samples[index] / 128 - 1) * height * 0.43 + height / 2;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.stroke();
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [analyser]);

  return <canvas ref={canvasRef} width={420} height={48} aria-hidden="true" className="h-12 min-w-0 flex-1" />;
}

export function useRecordedVoiceInput({ draft, onDraft, enabled, studentSessionId, capabilityToken }: {
  draft: string;
  onDraft: (value: string) => void;
  enabled: boolean;
  studentSessionId: string | null;
  capabilityToken: string | null;
}) {
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<VoiceState>("idle");
  const [notice, setNotice] = useState<string | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  const draftRef = useRef(draft);
  const onDraftRef = useRef(onDraft);

  useEffect(() => { draftRef.current = draft; onDraftRef.current = onDraft; }, [draft, onDraft]);
  useEffect(() => {
    setSupported(Boolean(navigator.mediaDevices && "getUserMedia" in navigator.mediaDevices && "MediaRecorder" in window));
  }, []);

  function releaseMedia() {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (contextRef.current) void contextRef.current.close();
    contextRef.current = null;
    setAnalyser(null);
  }

  function cancel() {
    generationRef.current += 1;
    requestRef.current?.abort();
    requestRef.current = null;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recorderRef.current = null;
    releaseMedia();
    setState("idle");
    setNotice(null);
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
  }, []);

  async function start() {
    if (!enabled || state !== "idle" || !supported) return;
    const generation = ++generationRef.current;
    setNotice(null);
    setState("requesting");
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((mime) => MediaRecorder.isTypeSupported(mime));
      const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const context = new AudioContext();
      contextRef.current = context;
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
      const response = await fetch("/api/demo/transcribe", { method: "POST", body: form, signal: controller.signal });
      const payload = await response.json() as { text?: string; error?: string };
      if (!response.ok) throw new Error(payload.error || "Transcription was unavailable. Please try again.");
      if (generation !== generationRef.current) return;
      if (!payload.text?.trim()) throw new Error("I couldn't make out any words. Please try again or type your message.");
      onDraftRef.current(appendTranscript(draftRef.current, payload.text));
      setNotice("Transcription added. Review or edit it, then choose Send.");
    } catch (error) {
      if (generation !== generationRef.current || controller.signal.aborted) return;
      setNotice(error instanceof Error ? error.message : "Transcription was unavailable. Please try again.");
    } finally {
      if (generation === generationRef.current) {
        requestRef.current = null;
        setState("idle");
      }
    }
  }

  return { supported, state, notice, analyser, start, finish, cancel };
}
