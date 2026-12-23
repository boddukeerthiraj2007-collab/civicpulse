import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Mic,
  Play,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  SUPPORTED_LANGUAGES,
  getLanguagePack,
  type SupportedLangCode,
} from '../../shared/languages';
import { apiFetch } from '../lib/api';
import { speakText, stopSpeaking } from '../lib/speech';
import type { User, VoiceAnalysisResult } from '../types';

interface VoiceComplaintPanelProps {
  user: User | null;
  preferredLang: SupportedLangCode;
  onLangChange: (lang: SupportedLangCode) => void;
  fallbackArea: string;
  onRequestAuth: (tab?: 'demo' | 'login' | 'register') => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  onInterpreted: (result: VoiceAnalysisResult) => void;
  onSubmitDirectly?: (result: VoiceAnalysisResult) => Promise<void>;
  canSubmitDirectly?: boolean;
  submittingDirectly?: boolean;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function VoiceComplaintPanel({
  user,
  preferredLang,
  onLangChange,
  fallbackArea,
  onRequestAuth,
  onNotify,
  onInterpreted,
  onSubmitDirectly,
  canSubmitDirectly = true,
  submittingDirectly = false,
}: VoiceComplaintPanelProps) {
  const pack = getLanguagePack(preferredLang);

  const [consent, setConsent] = useState(true);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBase64, setAudioBase64] = useState<string | null>(null);
  const [audioMime, setAudioMime] = useState<string>('audio/webm');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [interpreted, setInterpreted] = useState<VoiceAnalysisResult | null>(null);
  const [speaking, setSpeaking] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const playbackRef = useRef<HTMLAudioElement | null>(null);
  const liveTranscriptRef = useRef('');

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      recognitionRef.current?.stop();
      stopSpeaking();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, []);

  const readOutLoud = async (text: string) => {
    setSpeaking(true);
    try {
      await speakText(text, preferredLang, { allowServerTts: Boolean(user) });
    } finally {
      window.setTimeout(() => setSpeaking(false), 1200);
    }
  };

  const resetRecording = () => {
    stopSpeaking();
    setRecording(false);
    setSeconds(0);
    setErrorMsg(null);
    setInterpreted(null);
    setLiveTranscript('');
    liveTranscriptRef.current = '';
    setAudioBase64(null);
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
    }
  };

  const analyzeAudioOrTranscript = async (
    base64: string | null,
    mime: string,
    transcriptText: string
  ) => {
    if (!user) {
      onRequestAuth('demo');
      return;
    }
    if (!consent) {
      setErrorMsg('Please enable consent to process your voice recording.');
      return;
    }
    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const result = await apiFetch<VoiceAnalysisResult>('/api/voice/analyze', {
        method: 'POST',
        body: JSON.stringify({
          audio_base64: base64 || undefined,
          mime_type: mime,
          transcript: transcriptText || undefined,
          preferred_language: preferredLang,
          fallback_area: fallbackArea || undefined,
          consent_confirmed: consent,
        }),
      });
      setInterpreted(result);
      onInterpreted(result);
      // Automatically read back summary in citizen's selected language
      const readback = result.location_unclear
        ? `${result.summary_in_language} ${pack.unclearLocationPrompt}`
        : `${result.summary_in_language} ${pack.confirmPrompt}`;
      void readOutLoud(readback);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not analyze voice recording.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  const startRecording = async () => {
    if (!user) {
      onRequestAuth('demo');
      return;
    }
    if (!consent) {
      setErrorMsg('Please check the consent box before recording.');
      return;
    }
    resetRecording();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Voice recording is not supported in this browser. Please use Chrome, Edge, or Safari, or type your complaint below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];
      setAudioMime(chosenMime || 'audio/webm');

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        recognitionRef.current?.stop();
        recognitionRef.current = null;

        const blob = new Blob(chunksRef.current, { type: chosenMime || 'audio/webm' });
        if (blob.size < 300 && !liveTranscriptRef.current.trim()) {
          setErrorMsg('Recording was too short or silent. Please hold steady and speak again.');
          return;
        }
        const url = URL.createObjectURL(blob);
        setAudioUrl(url);

        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          setAudioBase64(base64);
          void analyzeAudioOrTranscript(base64, chosenMime || 'audio/webm', liveTranscriptRef.current.trim());
        };
        reader.readAsDataURL(blob);
      };

      // Optional parallel Web Speech API preview transcript for instant visual feedback & backup
      const SpeechRec = (window as unknown as Record<string, new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        start: () => void;
        stop: () => void;
      }>).SpeechRecognition || (window as unknown as Record<string, new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        start: () => void;
        stop: () => void;
      }>).webkitSpeechRecognition;

      if (SpeechRec) {
        try {
          const rec = new SpeechRec();
          rec.lang = pack.speechCode;
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (ev) => {
            let text = '';
            for (let i = 0; i < ev.results.length; i++) {
              text += (ev.results[i][0]?.transcript || '') + ' ';
            }
            const clean = text.trim();
            liveTranscriptRef.current = clean;
            setLiveTranscript(clean);
          };
          rec.onerror = () => {};
          rec.start();
          recognitionRef.current = rec;
        } catch {
          // Silently rely on server Gemini transcription
        }
      }

      recorder.start(250);
      setRecording(true);
      setSeconds(0);
      timerRef.current = window.setInterval(() => {
        setSeconds((prev) => {
          if (prev >= 90) {
            stopRecording();
            return prev;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Please allow microphone access in your browser address bar, or type your complaint below.'
          : 'Could not start microphone. Check your audio device or use the text form below.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  const playRecording = () => {
    if (!audioUrl) return;
    if (playbackRef.current) {
      playbackRef.current.pause();
    }
    const audio = new Audio(audioUrl);
    playbackRef.current = audio;
    void audio.play();
  };

  return (
    <div className="bg-slate-900 text-white rounded-2xl p-5 sm:p-6 space-y-5">
      {/* Header + Language Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Mic className="w-5 h-5 text-teal-400" />
            <h3 className="text-base font-semibold">Speak Your Complaint (Voice Mode)</h3>
          </div>
          <p className="text-xs text-slate-300 mt-1">{pack.micInstruction}</p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (speaking) {
              stopSpeaking();
              setSpeaking(false);
            } else {
              void readOutLoud(pack.micInstruction);
            }
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700 cursor-pointer whitespace-nowrap self-start"
        >
          {speaking ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          {speaking ? 'Stop Audio' : 'Hear Instructions'}
        </button>
      </div>

      {/* 5 Supported Language Buttons */}
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
        {SUPPORTED_LANGUAGES.map((lang) => {
          const active = lang.code === preferredLang;
          return (
            <button
              key={lang.code}
              type="button"
              onClick={() => {
                onLangChange(lang.code);
                if (!recording) void readOutLoud(lang.micInstruction);
              }}
              className={`px-2.5 py-2.5 rounded-xl border text-center transition-colors cursor-pointer ${
                active
                  ? 'bg-teal-600 border-teal-400 text-white font-semibold'
                  : 'bg-slate-800/80 border-slate-700 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <div className="text-sm leading-tight">{lang.nativeName}</div>
              <div className="text-[10px] opacity-80 mt-0.5">{lang.name}</div>
            </button>
          );
        })}
      </div>

      {/* Consent checkbox */}
      <label className="flex items-start gap-2.5 text-[11px] text-slate-300 cursor-pointer bg-slate-800/60 border border-slate-700/80 rounded-lg px-3 py-2.5">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-0.5 accent-teal-500"
        />
        <span>
          I consent to processing my voice recording to transcribe and translate this civic complaint. Raw audio is not stored after processing.
        </span>
      </label>

      {/* Large Microphone Button & Controls */}
      <div className="flex flex-col sm:flex-row items-center gap-5 py-2">
        <button
          type="button"
          onClick={recording ? stopRecording : startRecording}
          disabled={analyzing}
          aria-label={recording ? 'Stop Recording' : 'Start Recording'}
          className={`w-24 h-24 rounded-full flex flex-col items-center justify-center gap-1 transition-all cursor-pointer shrink-0 border-4 shadow-lg disabled:opacity-60 ${
            recording
              ? 'bg-red-600 border-red-300 hover:bg-red-700'
              : 'bg-teal-600 border-teal-300 hover:bg-teal-500'
          }`}
        >
          {recording ? (
            <>
              <Square className="w-8 h-8 fill-white" />
              <span className="text-[11px] font-semibold tabular-nums">{formatTimer(seconds)}</span>
            </>
          ) : (
            <>
              <Mic className="w-9 h-9" />
              <span className="text-[10px] font-semibold">Speak</span>
            </>
          )}
        </button>

        <div className="flex-1 text-center sm:text-left space-y-2.5 min-w-0">
          <div className="text-sm font-medium text-white">
            {recording
              ? pack.recordingPrompt
              : analyzing
                ? pack.stopPrompt
                : interpreted
                  ? pack.confirmPrompt
                  : 'Tap the microphone to report without typing.'}
          </div>

          {liveTranscript && recording && (
            <div className="text-xs text-teal-200 bg-slate-800/80 rounded-lg px-3 py-2 border border-slate-700">
              “{liveTranscript}”
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            {!recording ? (
              <button
                type="button"
                onClick={startRecording}
                disabled={analyzing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-teal-600 hover:bg-teal-500 text-white cursor-pointer disabled:opacity-60"
              >
                <Mic className="w-3.5 h-3.5" />
                Start Recording
              </button>
            ) : (
              <button
                type="button"
                onClick={stopRecording}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-white" />
                Stop Recording ({formatTimer(seconds)})
              </button>
            )}

            {audioUrl && !recording && (
              <button
                type="button"
                onClick={playRecording}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-600 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                {pack.listenAgainLabel}
              </button>
            )}

            {(audioUrl || interpreted || errorMsg) && !recording && (
              <button
                type="button"
                onClick={resetRecording}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {pack.reRecordLabel}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Error Message */}
      {errorMsg && (
        <div className="rounded-xl bg-red-950/70 border border-red-700 px-4 py-3 text-xs text-red-100 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>{errorMsg}</div>
            {audioBase64 && (
              <button
                type="button"
                onClick={() => void analyzeAudioOrTranscript(audioBase64, audioMime, liveTranscript)}
                className="underline text-teal-300 cursor-pointer"
              >
                Retry analysis
              </button>
            )}
          </div>
        </div>
      )}

      {/* Interpreted Confirmation Card */}
      {interpreted && (
        <div className="bg-white text-slate-900 rounded-xl p-4 space-y-3 border border-teal-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-700">
              <CheckCircle2 className="w-4 h-4" />
              <span>Voice Interpreted ({interpreted.detected_language})</span>
            </div>
            <button
              type="button"
              onClick={() => void readOutLoud(interpreted.summary_in_language)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-teal-50 text-teal-800 hover:bg-teal-100 cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
              Read Back ({pack.nativeName})
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-semibold text-slate-500 uppercase mb-0.5">Original Transcript</div>
              <div className="text-slate-900">{interpreted.transcript}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-teal-50 border border-teal-200">
              <div className="text-[10px] font-semibold text-teal-700 uppercase mb-0.5">English Translation</div>
              <div className="text-slate-900">{interpreted.translated_text}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-200">
              <div className="text-[10px] text-slate-500">Category</div>
              <div className="font-semibold text-slate-900 truncate">{interpreted.category}</div>
            </div>
            <div className="bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-200">
              <div className="text-[10px] text-slate-500">Issue Type</div>
              <div className="font-semibold text-slate-900 truncate">{interpreted.issue_type}</div>
            </div>
            <div className="bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-200">
              <div className="text-[10px] text-slate-500">Area Detected</div>
              <div className="font-semibold text-slate-900 truncate">
                {interpreted.area || 'Not spoken'}
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-200">
              <div className="text-[10px] text-slate-500">Street / Landmark</div>
              <div className="font-semibold text-slate-900 truncate">
                {interpreted.landmark || interpreted.street || 'Select on map'}
              </div>
            </div>
          </div>

          {interpreted.safety_flag && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Urgent public safety hazard detected — will be flagged for immediate review.</span>
            </div>
          )}

          {(interpreted.location_unclear || interpreted.meaning_unclear) && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
              {interpreted.clarification_question || pack.unclearLocationPrompt}
            </div>
          )}

          {onSubmitDirectly && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={submittingDirectly || !canSubmitDirectly}
                onClick={() => void onSubmitDirectly(interpreted)}
                className="flex-1 py-2.5 px-4 text-xs font-semibold rounded-lg bg-teal-600 hover:bg-teal-700 text-white cursor-pointer disabled:opacity-60"
              >
                {submittingDirectly ? 'Submitting...' : pack.submitVoiceLabel}
              </button>
              <button
                type="button"
                onClick={resetRecording}
                className="py-2.5 px-3 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {pack.reRecordLabel}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
