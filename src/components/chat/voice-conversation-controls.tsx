"use client";

import { VoiceWaveform } from "./recorded-voice";
import type { VoiceConversationPhase } from "./voice-conversation";

const phaseLabel: Record<Exclude<VoiceConversationPhase, "idle" | "error" | "thinking" | "preparingAudio" | "speaking">, string> = {
  permission: "Waiting for microphone permission…",
  listening: "Listening… Press Enter or tap Done speaking.",
  transcribing: "Turning speech into text…",
};

export function VoiceConversationControls({ phase, analyser, noSignal, error, onFinishTurn, onRetry, onEnd }: {
  phase: Exclude<VoiceConversationPhase, "idle">;
  analyser: AnalyserNode | null;
  noSignal: boolean;
  error: string;
  onFinishTurn: () => void;
  onRetry: () => void;
  onEnd: () => void;
}) {
  const listening = phase === "listening";
  const coachTurn = phase === "thinking" || phase === "preparingAudio" || phase === "speaking";

  if (coachTurn) {
    return (
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-3 px-3 py-2" role="group" aria-label="Voice conversation controls">
        <button type="button" onClick={onEnd} className="rounded-full border border-[#d6e5e1] bg-white px-4 py-2 text-xs font-semibold text-[#263d3a] transition hover:bg-[#edf5f3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">End voice conversation</button>
        <span className="ml-auto flex items-center gap-2 text-sm text-[#526560]">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 text-[#155f64]"><path d="M3 10v4m3-7v10m3-13v16m3-11v6m3-9v12m3-14v20m3-11v2" /></svg>
          Voice conversation on
        </span>
      </div>
    );
  }

  const status = phase === "error" ? "Voice conversation paused" : phaseLabel[phase];
  return (
    <div className="px-3 pb-2 pt-2" role="group" aria-label="Voice conversation controls">
      <p key={phase} className="voice-status-enter flex min-h-7 items-center gap-2 text-sm font-medium text-[#334a47]" role={phase === "error" ? "alert" : "status"}>
        <span className={`h-2.5 w-2.5 flex-none rounded-full ${listening ? "bg-[#d8705a]" : phase === "error" ? "bg-[#c56a57]" : "bg-[#a8b9b5]"}`} aria-hidden="true" />
        {status}
      </p>
      <div className="relative mt-5 flex h-9 min-w-0 items-center overflow-hidden" aria-hidden="true">
        <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-[#a8b9b5]/65" />
        {analyser ? <div className={`relative flex min-w-0 flex-1 origin-center transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none ${listening ? "scale-y-100 opacity-100" : "scale-y-[0.18] opacity-35"}`}><VoiceWaveform analyser={analyser} /></div> : null}
      </div>
      {listening && noSignal ? <p className="pt-2 text-xs leading-5 text-[#955341]" role="alert">No sound detected. Check your microphone or end the conversation and type instead.</p> : null}
      {phase === "error" ? <p className="pt-2 text-xs leading-5 text-[#955341]">{error}</p> : null}
      <div className="mt-3 flex min-h-11 flex-wrap items-center justify-between gap-3 border-t border-black/6 pt-3">
        <button type="button" onClick={onEnd} className="rounded-full border border-[#d6e5e1] bg-white px-4 py-2 text-xs font-semibold text-[#263d3a] transition hover:bg-[#edf5f3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">End voice conversation</button>
        <div className="ml-auto">
          {listening ? <button type="button" onClick={onFinishTurn} className="rounded-full bg-[#155f64] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#104f53] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">Done speaking</button> : null}
          {phase === "error" ? <button type="button" onClick={onRetry} className="rounded-full bg-[#155f64] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#104f53] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">Try again</button> : null}
        </div>
      </div>
    </div>
  );
}
