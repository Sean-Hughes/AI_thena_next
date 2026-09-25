"use client";

import { useEffect, useRef, useState } from "react";

type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
type RecognitionEvent = { results: ArrayLike<SpeechResult> };
type RecognitionError = { error: string };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionError) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

function recognitionConstructor() {
  const browser = window as SpeechWindow;
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

function appendTranscript(draft: string, transcript: string) {
  const speech = transcript.trim();
  if (!speech) return draft;
  return `${draft.trimEnd()}${draft.trim() ? " " : ""}${speech}`;
}

export function useBrowserDictation(draft: string, onDraft: (value: string) => void, enabled: boolean) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const draftRef = useRef(draft);
  const onDraftRef = useRef(onDraft);

  useEffect(() => {
    draftRef.current = draft;
    onDraftRef.current = onDraft;
  }, [draft, onDraft]);

  useEffect(() => {
    setSupported(Boolean(recognitionConstructor()));
  }, []);

  function abort() {
    const recognition = recognitionRef.current;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.abort();
      recognitionRef.current = null;
    }
    setListening(false);
    setNotice(null);
  }

  useEffect(() => {
    if (!enabled) abort();
  }, [enabled]);

  useEffect(() => () => {
    const recognition = recognitionRef.current;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.abort();
    }
  }, []);

  function toggle() {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    if (!enabled) return;
    const Constructor = recognitionConstructor();
    if (!Constructor) {
      setNotice("Voice input is not available in this browser. You can still type your message.");
      return;
    }
    const recognition = new Constructor();
    const originalDraft = draftRef.current;
    let failed = false;
    recognition.lang = navigator.language || "en-US";
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const finalText = Array.from(event.results)
        .filter((result) => result.isFinal)
        .map((result) => result[0].transcript)
        .join(" ");
      onDraftRef.current(appendTranscript(originalDraft, finalText));
    };
    recognition.onerror = (event) => {
      failed = true;
      const messages: Record<string, string> = {
        "not-allowed": "Microphone access was blocked. Allow it in your browser settings, or type your message.",
        "audio-capture": "No microphone was found. You can type your message instead.",
        "no-speech": "I didn't hear anything. Try the microphone again, or type your message.",
        network: "Voice input could not connect. You can type your message instead.",
      };
      setNotice(messages[event.error] ?? "Voice input stopped. You can try again or type your message.");
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      setListening(false);
      if (!failed) setNotice("Dictation stopped. Review the text before sending.");
    };
    try {
      recognition.start();
      recognitionRef.current = recognition;
      setListening(true);
      setNotice("Listening… Stop when you’re done, then check the text before sending.");
    } catch {
      setNotice("The microphone could not start. You can try again or type your message.");
    }
  }

  return { supported, listening, notice, toggle, abort };
}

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
