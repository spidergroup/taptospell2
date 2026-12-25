type OscillatorWaveType = OscillatorType;

export const AUDIO_MUTED_KEY = 't2s_audio_muted';

let sharedAudioCtx: AudioContext | null = null;
let memoryMuted = false;
let isAudioUnlocked = false;
let unlockListenersAttached = false;
let manifestLoaded = false;
let customAudioWords = new Set<string>();
let sentenceManifestLoaded = false;
let customAudioSentences = new Set<string>();
let grade1VoiceManifestLoaded = false;
let grade1VoiceFiles = new Map<string, string>();
let activeUtterance: SpeechSynthesisUtterance | null = null;
let activeAudio: HTMLAudioElement | null = null;
let pendingSentenceTimeout: ReturnType<typeof setTimeout> | null = null;

// Silent 1-sample WAV data URI to switch iOS Safari's audio session to Media/Playback
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export function getAudioMuted(): boolean {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const val = window.localStorage.getItem(AUDIO_MUTED_KEY);
      if (val !== null) return val === 'true';
    } catch {
      // ignore
    }
  }
  return memoryMuted;
}

export function setAudioMuted(muted: boolean): void {
  memoryMuted = muted;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(AUDIO_MUTED_KEY, String(muted));
    } catch {
      // ignore
    }
  }
  if (muted) {
    stopWordAudio();
  }
}

export function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' && typeof globalThis === 'undefined') {
    return null;
  }
  const g = (typeof window !== 'undefined' ? window : globalThis) as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const AudioCtxCtor = g.AudioContext || g.webkitAudioContext;
  if (!AudioCtxCtor) return null;

  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtxCtor();
  }
  return sharedAudioCtx;
}

export function registerCustomWordAudio(words: string[]): void {
  manifestLoaded = true;
  for (const w of words) {
    if (w) customAudioWords.add(w.toLowerCase());
  }
}

export function hasCustomAudio(word: string, customAudioUrl?: string): boolean {
  if (customAudioUrl) return true;
  return customAudioWords.has(word.toLowerCase());
}

export function getSentenceAudioKey(sentence: string): string {
  const clean = sentence
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  let h = 0x811c9dc5;
  for (let i = 0; i < clean.length; i++) {
    h ^= clean.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const prefix = clean.slice(0, 24).replace(/_+$/, '');
  return `${prefix}_${h.toString(16).padStart(8, '0')}`;
}

export function registerCustomSentenceAudio(keys: string[]): void {
  sentenceManifestLoaded = true;
  for (const k of keys) {
    if (k) customAudioSentences.add(k.toLowerCase());
  }
}

export function hasCustomSentenceAudio(sentence: string): boolean {
  if (!sentence) return false;
  return customAudioSentences.has(getSentenceAudioKey(sentence));
}

export function registerGrade1VoiceAudio(files: string[], subDir = 'level1'): void {
  grade1VoiceManifestLoaded = true;
  for (const file of files) {
    if (!file) continue;
    const clean = file.replace(/\\/g, '/').replace(/^\/+/, '');
    const normalized = clean.toLowerCase().endsWith('.mp3') ? clean : `${clean}.mp3`;
    const hasSlash = normalized.includes('/');
    const relPath = hasSlash ? normalized : subDir ? `${subDir}/${normalized}` : normalized;
    const baseName = normalized.split('/').pop() ?? normalized;
    const key = baseName.toLowerCase();
    if (!grade1VoiceFiles.has(key)) {
      grade1VoiceFiles.set(key, relPath);
    }
  }
}

export function getGrade1VoiceAudioUrl(
  word: string,
  exampleIndex?: number
): string | null {
  if (!word) return null;
  const suffix = exampleIndex !== undefined ? `_example${exampleIndex + 1}` : '';
  const targetLower = `${word.toLowerCase()}${suffix}.mp3`;
  if (grade1VoiceManifestLoaded) {
    const actual = grade1VoiceFiles.get(targetLower);
    return actual ? `/voices/grade1/${actual}` : null;
  }
  return `/voices/grade1/level1/${word.toUpperCase()}${suffix}.mp3`;
}

/**
 * Unlocks iOS/iPadOS Safari Web Audio and Web Speech engines.
 * Must be triggered by a user interaction (touchstart, touchend, click, keydown).
 */
export function unlockAudio(): void {
  if (typeof window === 'undefined') return;

  // 1. Tell iOS WebKit to use 'playback' session so hardware silent switch does not mute Web Audio
  if (typeof navigator !== 'undefined' && 'audioSession' in navigator) {
    try {
      (navigator as unknown as { audioSession: { type: string } }).audioSession.type = 'playback';
    } catch {
      // ignore
    }
  }

  // 2. Play a brief inaudible HTML5 audio element to force iOS into AVAudioSessionCategoryPlayback
  try {
    const silentAudio = new Audio(SILENT_WAV_DATA_URI);
    silentAudio.volume = 0.01;
    const p = silentAudio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => { });
    }
  } catch {
    // ignore
  }

  // 3. Unlock Web Audio Context by playing a 1-sample silent buffer
  const ctx = getAudioContext();
  if (ctx) {
    if (ctx.state === 'suspended') {
      const resumePromise = ctx.resume();
      if (resumePromise && typeof resumePromise.catch === 'function') {
        resumePromise.catch(() => { });
      }
    }
    try {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    } catch {
      // ignore
    }
  }

  // 4. Prime the Web Speech API on iOS Safari with an empty utterance
  if ('speechSynthesis' in window) {
    try {
      const empty = new SpeechSynthesisUtterance('');
      empty.volume = 0;
      window.speechSynthesis.speak(empty);
    } catch {
      // ignore
    }
  }

  isAudioUnlocked = true;
}

/**
 * Sets up global one-time interaction listeners to unlock audio on mobile devices (iOS/iPad/Android).
 */
export function setupAudioUnlockListeners(): void {
  if (typeof window === 'undefined' || unlockListenersAttached) return;
  unlockListenersAttached = true;

  const events = ['touchstart', 'touchend', 'pointerdown', 'mousedown', 'keydown'];
  const handler = () => {
    unlockAudio();
    if (isAudioUnlocked) {
      events.forEach((evt) => {
        window.removeEventListener(evt, handler, true);
        document.removeEventListener(evt, handler, true);
      });
    }
  };

  events.forEach((evt) => {
    window.addEventListener(evt, handler, { capture: true, passive: true });
    document.addEventListener(evt, handler, { capture: true, passive: true });
  });

  // Automatically fetch custom audio manifest if available
  if (typeof fetch === 'function') {
    fetch('/audio/words/manifest.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((list) => {
        if (Array.isArray(list)) {
          registerCustomWordAudio(list);
        }
      })
      .catch(() => { });

    fetch('/audio/sentences/manifest.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((list) => {
        if (Array.isArray(list)) {
          registerCustomSentenceAudio(list);
        }
      })
      .catch(() => { });

    fetch('/voices/grade1/manifest.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((list) => {
        if (Array.isArray(list)) {
          registerGrade1VoiceAudio(list);
        }
      })
      .catch(() => { });
  }
}

export function resetAudioContextForTesting(): void {
  if (pendingSentenceTimeout) {
    clearTimeout(pendingSentenceTimeout);
    pendingSentenceTimeout = null;
  }
  sharedAudioCtx = null;
  memoryMuted = false;
  isAudioUnlocked = false;
  unlockListenersAttached = false;
  manifestLoaded = false;
  customAudioWords = new Set<string>();
  sentenceManifestLoaded = false;
  customAudioSentences = new Set<string>();
  grade1VoiceManifestLoaded = false;
  grade1VoiceFiles = new Map<string, string>();
  activeUtterance = null;
  activeAudio = null;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(AUDIO_MUTED_KEY);
    } catch {
      // ignore
    }
  }
}

export function playTone(
  freq: number,
  type: OscillatorWaveType,
  duration = 0.1,
  vol = 0.1
): void {
  if (getAudioMuted()) return;

  const audioCtx = getAudioContext();
  if (!audioCtx) return;

  const executeTone = () => {
    try {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const startTime = audioCtx.currentTime;

      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);

      gain.gain.setValueAtTime(vol, startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      gain.connect(audioCtx.destination);

      osc.start(startTime);
      osc.stop(startTime + duration);
    } catch {
      // ignore
    }
  };

  if (audioCtx.state === 'suspended') {
    const resumePromise = audioCtx.resume();
    if (resumePromise && typeof resumePromise.then === 'function') {
      resumePromise.then(executeTone).catch(() => { });
    } else {
      executeTone();
    }
  } else {
    executeTone();
  }
}

export function playGradeSelectSound(): void {
  playTone(400, 'sine', 0.1, 0.1);
}

export function playStartGameSound(): void {
  playTone(600, 'triangle', 0.2, 0.1);
}

export function playContinueGameSound(): void {
  playTone(500, 'square', 0.2, 0.1);
}

export function playExitHomeSound(): void {
  playTone(300, 'sawtooth', 0.2, 0.1);
}

export function playTypeLetterSound(slotIndex: number): void {
  playTone(400 + slotIndex * 50, 'sine', 0.1, 0.1);
}

export function playRemoveLetterSound(): void {
  playTone(300, 'triangle', 0.1, 0.1);
}

export function playUseHintSound(): void {
  playTone(800, 'sine', 0.15, 0.1);
}

export function playWordWrongSound(): void {
  playTone(200, 'sawtooth', 0.3, 0.2);
}

export function playWordCorrectFanfare(): ReturnType<typeof setTimeout>[] {
  if (getAudioMuted()) return [];

  playTone(523.25, 'triangle', 0.1, 0.2); // C5
  const t1 = setTimeout(() => playTone(659.25, 'triangle', 0.1, 0.2), 100); // E5
  const t2 = setTimeout(() => playTone(783.99, 'triangle', 0.2, 0.2), 200); // G5
  return [t1, t2];
}

export function speakWord(word: string, onComplete?: () => void): void {
  if (!word || getAudioMuted()) return;
  const g = (typeof window !== 'undefined' ? window : globalThis) as unknown as {
    speechSynthesis?: SpeechSynthesis;
    SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  };
  const synth = g.speechSynthesis;
  const UtteranceCtor = g.SpeechSynthesisUtterance;
  if (!synth || !UtteranceCtor) return;

  // On iOS Safari, wake up the audio context if suspended
  if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
    const p = sharedAudioCtx.resume();
    if (p && typeof p.catch === 'function') {
      p.catch(() => { });
    }
  }

  if (typeof synth.cancel === 'function') {
    try {
      synth.cancel();
    } catch {
      // ignore
    }
  }

  try {
    const utterance = new UtteranceCtor(word.toLowerCase());
    utterance.lang = 'en-US';
    utterance.rate = 0.85;
    utterance.pitch = 1.2;

    const voices = synth.getVoices ? synth.getVoices() : [];
    const chosenVoice =
      voices.find((v) => v.lang.startsWith('en-') && v.name.includes('Google')) ||
      voices.find(
        (v) =>
          v.lang.startsWith('en-') &&
          (v.name.includes('Natural') || v.name.includes('Online') || v.name.includes('Samantha'))
      ) ||
      voices.find((v) => v.lang === 'en-US' && !v.name.toLowerCase().includes('compact')) ||
      voices.find((v) => v.lang === 'en-US') ||
      voices.find((v) => v.lang.startsWith('en'));

    if (chosenVoice) {
      utterance.voice = chosenVoice;
    }

    // Store in activeUtterance and window to prevent WebKit premature GC bug
    activeUtterance = utterance;
    if (typeof window !== 'undefined') {
      (window as unknown as { __t2s_utterance?: SpeechSynthesisUtterance | null }).__t2s_utterance = utterance;
    }

    utterance.onend = () => {
      if (activeUtterance === utterance) {
        activeUtterance = null;
        onComplete?.();
      }
    };
    utterance.onerror = () => {
      if (activeUtterance === utterance) activeUtterance = null;
    };

    synth.speak(utterance);
  } catch {
    // ignore
  }
}

export function speakSentence(sentence: string): void {
  if (!sentence || getAudioMuted()) return;
  const g = (typeof window !== 'undefined' ? window : globalThis) as unknown as {
    speechSynthesis?: SpeechSynthesis;
    SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  };
  const synth = g.speechSynthesis;
  const UtteranceCtor = g.SpeechSynthesisUtterance;
  if (!synth || !UtteranceCtor) return;

  if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
    const p = sharedAudioCtx.resume();
    if (p && typeof p.catch === 'function') {
      p.catch(() => { });
    }
  }

  if (typeof synth.cancel === 'function') {
    try {
      synth.cancel();
    } catch {
      // ignore
    }
  }

  try {
    const utterance = new UtteranceCtor(sentence.trim());
    utterance.lang = 'en-US';
    utterance.rate = 0.92;
    utterance.pitch = 1.05;

    const voices = synth.getVoices ? synth.getVoices() : [];
    const chosenVoice =
      voices.find(
        (v) =>
          v.lang.startsWith('en-') &&
          (v.name.includes('Natural') || v.name.includes('Online'))
      ) ||
      voices.find((v) => v.lang.startsWith('en-') && v.name.includes('Google')) ||
      voices.find(
        (v) =>
          v.lang.startsWith('en-') &&
          (v.name.includes('Samantha') || v.name.includes('Ava'))
      ) ||
      voices.find((v) => v.lang === 'en-US' && !v.name.toLowerCase().includes('compact')) ||
      voices.find((v) => v.lang === 'en-US') ||
      voices.find((v) => v.lang.startsWith('en'));

    if (chosenVoice) {
      utterance.voice = chosenVoice;
    }

    activeUtterance = utterance;
    if (typeof window !== 'undefined') {
      (window as unknown as { __t2s_utterance?: SpeechSynthesisUtterance | null }).__t2s_utterance = utterance;
    }

    utterance.onend = () => {
      if (activeUtterance === utterance) activeUtterance = null;
    };
    utterance.onerror = () => {
      if (activeUtterance === utterance) activeUtterance = null;
    };

    synth.speak(utterance);
  } catch {
    // ignore
  }
}

export function stopWordAudio(): void {
  if (pendingSentenceTimeout) {
    clearTimeout(pendingSentenceTimeout);
    pendingSentenceTimeout = null;
  }
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  activeUtterance = null;
  const g = (typeof window !== 'undefined' ? window : globalThis) as unknown as {
    speechSynthesis?: SpeechSynthesis;
  };
  if (g.speechSynthesis && typeof g.speechSynthesis.cancel === 'function') {
    try {
      g.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export interface AudioPlayOptions {
  grade?: number | string;
  word?: string;
  exampleIndex?: number;
}

function isGrade1(grade?: number | string): boolean {
  return grade === 1 || grade === '1' || grade === 'grade_1';
}

function playAudioCandidates(
  sources: string[],
  onEnded: (() => void) | undefined,
  onAllFailed: () => void
): void {
  const g = (typeof window !== 'undefined' ? window : globalThis) as unknown as {
    Audio?: typeof Audio;
  };

  if (!g.Audio || sources.length === 0) {
    onAllFailed();
    return;
  }

  const tryIndex = (index: number): void => {
    if (index >= sources.length) {
      onAllFailed();
      return;
    }

    try {
      const audio = new g.Audio!(sources[index]);
      activeAudio = audio;

      let fallbackTriggered = false;
      const triggerNext = () => {
        if (!fallbackTriggered) {
          fallbackTriggered = true;
          if (activeAudio === audio) {
            activeAudio = null;
          }
          tryIndex(index + 1);
        }
      };

      audio.addEventListener('error', triggerNext, { once: true });
      if (onEnded) {
        audio.addEventListener(
          'ended',
          () => {
            if (activeAudio === audio) {
              activeAudio = null;
            }
            onEnded();
          },
          { once: true }
        );
      }

      const playPromise = audio.play();
      if (playPromise !== undefined && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          triggerNext();
        });
      }
    } catch {
      tryIndex(index + 1);
    }
  };

  tryIndex(0);
}

export function playSentenceAudio(sentence: string, options?: AudioPlayOptions): void {
  if (!sentence || getAudioMuted()) return;
  stopWordAudio();

  const sources: string[] = [];
  if (isGrade1(options?.grade) && options?.word) {
    const grade1Url = getGrade1VoiceAudioUrl(options.word, options.exampleIndex ?? 0);
    if (grade1Url) {
      sources.push(grade1Url);
    }
  }

  if (!sentenceManifestLoaded || hasCustomSentenceAudio(sentence)) {
    const key = getSentenceAudioKey(sentence);
    sources.push(`/audio/sentences/${key}.mp3`);
  }

  playAudioCandidates(sources, undefined, () => speakSentence(sentence));
}

export function playWordAudio(
  word: string,
  customAudioUrl?: string,
  exampleSentence?: string,
  options?: AudioPlayOptions
): void {
  if (!word || getAudioMuted()) return;
  stopWordAudio();

  const scheduleExampleSentence = () => {
    if (!exampleSentence || getAudioMuted()) return;
    if (pendingSentenceTimeout) {
      clearTimeout(pendingSentenceTimeout);
    }
    pendingSentenceTimeout = setTimeout(() => {
      pendingSentenceTimeout = null;
      playSentenceAudio(exampleSentence, {
        grade: options?.grade,
        word,
        exampleIndex: options?.exampleIndex ?? 0,
      });
    }, 220);
  };

  const sources: string[] = [];
  if (isGrade1(options?.grade)) {
    const grade1Url = getGrade1VoiceAudioUrl(word);
    if (grade1Url) {
      sources.push(grade1Url);
    }
  }

  // If manifest is loaded and we know this word has no custom audio, skip the 404 request.
  const hasCustom = hasCustomAudio(word, customAudioUrl);
  if (!manifestLoaded || hasCustom) {
    sources.push(customAudioUrl || `/audio/words/${word.toLowerCase()}.mp3`);
  }

  playAudioCandidates(sources, scheduleExampleSentence, () =>
    speakWord(word, scheduleExampleSentence)
  );
}

export function initSpeechVoices(): void {
  setupAudioUnlockListeners();
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    window.speechSynthesis.onvoiceschanged = () => {
      window.speechSynthesis.getVoices();
    };
  }
}
