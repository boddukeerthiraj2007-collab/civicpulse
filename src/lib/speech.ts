import { getLanguagePack, type SupportedLangCode } from '../../shared/languages';
import { apiFetch } from './api';

let activeAudio: HTMLAudioElement | null = null;

export function stopSpeaking(): void {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function speakText(
  text: string,
  lang: SupportedLangCode,
  options?: { allowServerTts?: boolean }
): Promise<'server_tts' | 'browser_tts' | 'unavailable'> {
  stopSpeaking();
  const clean = text.trim();
  if (!clean) return 'unavailable';
  const pack = getLanguagePack(lang);

  // Try server-side Gemini TTS (gemini-3.8-flash-lite-tts) first when signed in
  if (options?.allowServerTts !== false) {
    try {
      const res = await apiFetch<{ audio_base64: string; mime_type: string; source: string }>('/api/tts', {
        method: 'POST',
        body: JSON.stringify({ text: clean.slice(0, 600), lang }),
      });
      if (res.source === 'gemini' && res.audio_base64) {
        const audio = new Audio(`data:${res.mime_type || 'audio/wav'};base64,${res.audio_base64}`);
        activeAudio = audio;
        await audio.play();
        return 'server_tts';
      }
    } catch {
      // Fallback smoothly to browser SpeechSynthesis
    }
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = pack.speechCode;
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
    return 'browser_tts';
  }
  return 'unavailable';
}
