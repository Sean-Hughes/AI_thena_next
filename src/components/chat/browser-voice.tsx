"use client";

import { useEffect, useRef, useState } from "react";

function textForSpeech(markdown: string) {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function ListenToReply({ content }: { content: string }) {
  const [supported, setSupported] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    setSupported("speechSynthesis" in window && "SpeechSynthesisUtterance" in window);
    return () => {
      if (utteranceRef.current && window.speechSynthesis?.speaking) window.speechSynthesis.cancel();
    };
  }, []);

  if (!supported) return null;

  function toggle() {
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(textForSpeech(content));
    utterance.lang = navigator.language || "en-US";
    utterance.rate = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
    setSpeaking(true);
  }

  return (
    <button type="button" onClick={toggle} aria-label={speaking ? "Stop reading AI reply" : "Listen to AI reply"} aria-pressed={speaking}
      className="mt-3 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs font-medium text-[#61736f] transition hover:bg-[#f0f7f5] hover:text-[#155f64] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#155f64]">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><path d="M11 5 6.5 9H3v6h3.5l4.5 4V5Z" /><path d="M15 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12" /></svg>
      {speaking ? "Stop reading" : "Listen"}
    </button>
  );
}
