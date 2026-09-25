"use client";

import { type RecordedVoiceState, VoiceWaveform } from "./recorded-voice";

export function RecordedVoiceControls({ state, analyser, noSignal, onCancel, onFinish }: {
  state: RecordedVoiceState;
  analyser: AnalyserNode | null;
  noSignal: boolean;
  onCancel: () => void;
  onFinish: () => void;
}) {
  const recording = state === "recording";
  const transcribing = state === "transcribing";
  const status = state === "requesting"
    ? "Waiting for microphone permission…"
    : recording
      ? "Recording"
      : transcribing
        ? "Turning speech into text…"
        : "";

  return (
    <div className="px-3 pb-2 pt-2" role="group" aria-label="Voice recording controls">
      <p key={state} className="voice-status-enter flex min-h-7 items-center gap-2 text-sm font-medium text-[#334a47]" role="status">
        <span className={`h-2.5 w-2.5 flex-none rounded-full ${recording ? "bg-[#d8705a]" : "bg-[#a8b9b5]"}`} aria-hidden="true" />
        {status}
      </p>
      <div className="mt-5 flex min-h-11 items-center gap-2.5">
        <div className="relative flex h-9 min-w-0 flex-1 items-center overflow-hidden">
          <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-[#a8b9b5]/65" aria-hidden="true" />
          <div className={`relative flex min-w-0 flex-1 origin-center transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none ${state === "requesting" ? "scale-y-100 opacity-0" : transcribing ? "scale-y-[0.18] opacity-45" : "scale-y-100 opacity-100"}`}>
            <VoiceWaveform analyser={analyser} />
          </div>
        </div>
        {recording ? <>
          <button type="button" onClick={onCancel} aria-label="Discard recording" title="Discard recording" className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-[#edf3f1] text-xl text-[#334a47] transition hover:bg-[#dceae6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">×</button>
          <button type="button" onClick={onFinish} aria-label="Finish recording and transcribe" title="Finish recording and transcribe" className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-[#155f64] text-lg text-white transition hover:bg-[#104f53] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">✓</button>
        </> : <button type="button" onClick={onCancel} className="flex h-11 flex-none items-center rounded-full px-3 text-xs font-semibold text-[#155f64] transition hover:bg-[#edf5f3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">Cancel</button>}
      </div>
      {recording && noSignal ? <p role="alert" className="pt-2 text-xs leading-5 text-[#955341]">No microphone sound detected. Check the selected input device in your browser or computer.</p> : null}
    </div>
  );
}
