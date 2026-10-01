"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type VoiceConversationPhase = "idle" | "permission" | "listening" | "transcribing" | "thinking" | "preparingAudio" | "speaking" | "error";
export type VoiceTurnTiming = {
  audioMode: "full" | "chunked";
  transcriptionMs: number;
  coachReplyMs: number;
  speechGenerationMs: number;
  speechWaitAfterCoachMs: number;
  playbackStartMs: number;
  speechGapMs: number;
  totalToVoiceMs: number;
};
const MAX_TURN_MS = 30_000;

function speechText(markdown: string) {
  return markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_#>`~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 3900);
}

function speechChunks(text: string): string[] {
  // Use a complete opening thought, and avoid a tiny trailing audio request.
  for (const match of text.matchAll(/[.!?](?=\s|$)/g)) {
    const splitAt = match.index + 1;
    if (splitAt >= 60 && splitAt <= 260 && text.length - splitAt >= 40) {
      return [text.slice(0, splitAt).trim(), text.slice(splitAt).trim()];
    }
  }
  return [text];
}

async function requestSpeech(text: string, studentSessionId: string, capabilityToken: string, signal: AbortSignal): Promise<Blob> {
  const response = await fetch("/api/demo/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({ studentSessionId, capabilityToken, text }),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new Error(failure.error || "Voice replies are temporarily unavailable.");
  }
  return response.blob();
}

function startSpeechRequest(text: string, studentSessionId: string, capabilityToken: string, signal: AbortSignal) {
  const startedAt = performance.now();
  return requestSpeech(text, studentSessionId, capabilityToken, signal).then(
    (blob) => ({ ok: true as const, blob, startedAt, readyAt: performance.now() }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

async function requestTranscription(form: FormData, signal: AbortSignal): Promise<string> {
  const response = await fetch("/api/demo/transcribe", { method: "POST", body: form, signal });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Transcription failed.");
  return String(result.text || "").trim();
}

export function useVoiceConversation({ studentSessionId, capabilityToken, onSend, enabled }: {
  studentSessionId: string | null;
  capabilityToken: string | null;
  onSend: (text: string, onPartialReply: (partial: string) => void) => Promise<string | null | undefined>;
  enabled: boolean;
}) {
  const [phase, setPhase] = useState<VoiceConversationPhase>("idle");
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [error, setError] = useState("");
  const [noSignal, setNoSignal] = useState(false);
  const [timings, setTimings] = useState<VoiceTurnTiming[]>([]);
  const generationRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const finishTurnRef = useRef<(() => void) | null>(null);
  const monitorRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playbackResolveRef = useRef<(() => void) | null>(null);
  const skipSpeechRef = useRef(false);
  const objectUrlRef = useRef<string | null>(null);
  const onSendRef = useRef(onSend);
  useEffect(() => { onSendRef.current = onSend; }, [onSend]);

  const cleanup = useCallback(() => {
    generationRef.current += 1;
    if (monitorRef.current) clearInterval(monitorRef.current);
    monitorRef.current = null;
    requestRef.current?.abort();
    requestRef.current = null;
    if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    recorderRef.current = null;
    finishTurnRef.current = null;
    playbackResolveRef.current?.();
    playbackResolveRef.current = null;
    audioRef.current?.pause();
    audioRef.current = null;
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (contextRef.current) void contextRef.current.close();
    contextRef.current = null;
    analyserRef.current = null;
  }, []);

  const end = useCallback(() => {
    cleanup();
    setAnalyser(null);
    setNoSignal(false);
    setError("");
    setPhase("idle");
  }, [cleanup]);

  const stopSpeech = useCallback(() => {
    if (phase !== "speaking" || !audioRef.current) return;
    // Resolve only this playback wait. The conversation loop then starts listening again.
    skipSpeechRef.current = true;
    requestRef.current?.abort();
    audioRef.current.pause();
    const resolvePlayback = playbackResolveRef.current;
    playbackResolveRef.current = null;
    resolvePlayback?.();
  }, [phase]);

  useEffect(() => { if (!enabled) end(); }, [enabled, end]);
  useEffect(() => () => cleanup(), [cleanup]);
  useEffect(() => {
    if (phase === "idle") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        end();
        return;
      }
      if (phase !== "listening" || event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.repeat) return;
      if (event.target instanceof Element && event.target.closest("button, a, [role='button']")) return;
      event.preventDefault();
      finishTurnRef.current?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, end]);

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
      setNoSignal(false);
      setPhase("listening");
      monitorRef.current = setInterval(() => {
        if (session !== generationRef.current || recorder.state === "inactive") return;
        meter.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) { const value = (sample - 128) / 128; sum += value * value; }
        const rms = Math.sqrt(sum / samples.length);
        const now = Date.now();
        if (rms > 0.025) { started = true; setNoSignal(false); }
        else if (!started && now - turnStartedAt > 5000) setNoSignal(true);
        // Silence does not end a turn; the learner explicitly chooses Done speaking.
        // Keep the recording-length safety cap so an abandoned microphone cannot run indefinitely.
        if (now - turnStartedAt > MAX_TURN_MS) {
          if (started) recorder.stop();
          else reject(new Error("No speech was detected. Please try again or type your message."));
        }
      }, 70);
    });
  }

  async function runConversation(session: number) {
    try {
      while (session === generationRef.current) {
        const recording = await captureTurn(session);
        if (session !== generationRef.current) return;
        if (!recording) {
          if (!streamRef.current || !analyserRef.current) return;
          continue;
        }
        if (!recording.size) continue;
        const turnReadyAt = performance.now();
        streamRef.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
        setPhase("transcribing");
        const controller = new AbortController();
        requestRef.current = controller;
        const form = new FormData();
        form.set("audio", recording, recording.type.startsWith("audio/mp4") ? "message.mp4" : "message.webm");
        form.set("studentSessionId", studentSessionId!);
        form.set("capabilityToken", capabilityToken!);
        const text = await requestTranscription(form, controller.signal);
        if (session !== generationRef.current) return;
        if (!text) continue;
        const transcriptionReadyAt = performance.now();
        setPhase("thinking");
        const fullVoice = process.env.NODE_ENV === "development" && new URLSearchParams(window.location.search).has("fullVoice");
        const prefetchController = new AbortController();
        controller.signal.addEventListener("abort", () => prefetchController.abort(), { once: true });
        const prefetch: { current: { text: string; request: ReturnType<typeof startSpeechRequest> } | null } = { current: null };
        const onPartialReply = (partial: string) => {
          if (fullVoice || prefetch.current || controller.signal.aborted || session !== generationRef.current) return;
          const partialChunks = speechChunks(speechText(partial));
          if (partialChunks.length < 2) return;
          prefetch.current = {
            text: partialChunks[0],
            request: startSpeechRequest(partialChunks[0], studentSessionId!, capabilityToken!, prefetchController.signal),
          };
        };
        const answer = await onSendRef.current(text, onPartialReply);
        if (session !== generationRef.current) return;
        if (!answer) throw new Error("The coach could not reply. You can try again or type your message.");
        const coachReadyAt = performance.now();
        setPhase("preparingAudio");
        skipSpeechRef.current = false;
        const spokenText = speechText(answer);
        const chunks = fullVoice ? [spokenText] : speechChunks(spokenText);
        const audioMode = chunks.length > 1 ? "chunked" : "full";
        if (prefetch.current && prefetch.current.text !== chunks[0]) prefetchController.abort();
        // Reuse only an exact match; never speak a partial sentence that changed later in the stream.
        const speechRequests = chunks.map((chunk, index) =>
          index === 0 && prefetch.current?.text === chunk
            ? prefetch.current.request
            : startSpeechRequest(chunk, studentSessionId!, capabilityToken!, controller.signal));
        let previousEndedAt: number | null = null;
        let speechGapMs = 0;
        for (const [index, pending] of speechRequests.entries()) {
          const result = await pending;
          if (session !== generationRef.current) return;
          if (skipSpeechRef.current) break;
          if (!result.ok) throw result.error;
          const audioReadyAt = result.readyAt;
          const url = URL.createObjectURL(result.blob);
          objectUrlRef.current = url;
          const audio = new Audio(url);
          audioRef.current = audio;
          await new Promise<void>((resolve, reject) => {
            playbackResolveRef.current = resolve;
            audio.onended = () => resolve();
            audio.onerror = () => reject(new Error("Audio playback failed. You can read the coach’s reply in chat."));
            void audio.play().then(() => {
              if (session !== generationRef.current) return;
              const playbackStartedAt = performance.now();
              if (previousEndedAt !== null) speechGapMs += Math.max(0, playbackStartedAt - previousEndedAt);
              if (index === 0) {
                const timing: VoiceTurnTiming = {
                  audioMode,
                  transcriptionMs: Math.round(transcriptionReadyAt - turnReadyAt),
                  coachReplyMs: Math.round(coachReadyAt - transcriptionReadyAt),
                  speechGenerationMs: Math.round(audioReadyAt - result.startedAt),
                  speechWaitAfterCoachMs: Math.round(Math.max(0, audioReadyAt - coachReadyAt)),
                  playbackStartMs: Math.round(playbackStartedAt - Math.max(audioReadyAt, coachReadyAt)),
                  speechGapMs: 0,
                  totalToVoiceMs: Math.round(playbackStartedAt - turnReadyAt),
                };
                if (process.env.NODE_ENV === "development") {
                  setTimings((previous) => [...previous.slice(-2), timing]);
                  console.info("[Voice timing]", timing);
                }
                setPhase("speaking");
              }
            }).catch(reject);
          });
          playbackResolveRef.current = null;
          previousEndedAt = performance.now();
          URL.revokeObjectURL(url);
          objectUrlRef.current = null;
          audioRef.current = null;
        }
        if (process.env.NODE_ENV === "development" && audioMode === "chunked" && !skipSpeechRef.current) {
          setTimings((previous) => previous.map((timing, index) => index === previous.length - 1
            ? { ...timing, speechGapMs: Math.round(speechGapMs) } : timing));
        }
        requestRef.current = null;
        if (session !== generationRef.current) return;
      }
    } catch (reason) {
      if (session !== generationRef.current) return;
      cleanup();
      setAnalyser(null);
      setError(reason instanceof Error ? reason.message : "Voice conversation stopped. Please try again.");
      setPhase("error");
    }
  }

  async function start() {
    if (!enabled || !studentSessionId || !capabilityToken || (phase !== "idle" && phase !== "error")) return;
    cleanup();
    const session = generationRef.current;
    setError("");
    setNoSignal(false);
    setPhase("permission");
    try {
      const context = new AudioContext();
      contextRef.current = context;
      await context.resume();
      if (session !== generationRef.current) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      if (session !== generationRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      const source = context.createMediaStreamSource(stream);
      const meter = context.createAnalyser();
      meter.fftSize = 256;
      source.connect(meter);
      analyserRef.current = meter;
      setAnalyser(meter);
      void runConversation(session);
    } catch (reason) {
      if (session !== generationRef.current) return;
      cleanup();
      setAnalyser(null);
      setError(reason instanceof DOMException && reason.name === "NotAllowedError"
        ? "Microphone access was blocked. Allow it in your browser settings, or type your message."
        : "The microphone could not start. Please try again or type your message.");
      setPhase("error");
    }
  }

  return { phase, active: phase !== "idle", analyser, error, noSignal, timings, start, end, stopSpeech, finishTurn: () => finishTurnRef.current?.() };
}
