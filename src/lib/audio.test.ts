import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAudioMuted,
  getSentenceAudioKey,
  playGradeSelectSound,
  playSentenceAudio,
  playTone,
  playWordAudio,
  resetAudioContextForTesting,
  setAudioMuted,
  speakWord,
  stopWordAudio,
} from './audio';

describe('audio.ts — Web Audio API Synthesizer & Web Speech API TTS', () => {
  let lastOsc: {
    type: string;
    frequency: { setValueAtTime: ReturnType<typeof vi.fn> };
    connect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  };
  let lastGain: {
    gain: {
      setValueAtTime: ReturnType<typeof vi.fn>;
      exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
    };
    connect: ReturnType<typeof vi.fn>;
  };
  let resumeSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetAudioContextForTesting();
    resumeSpy = vi.fn();

    class MockAudioContext {
      state = 'suspended';
      currentTime = 1.0;
      destination = {};
      resume = resumeSpy;
      createOscillator() {
        lastOsc = {
          type: 'sine',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        return lastOsc;
      }
      createGain() {
        lastGain = {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
        return lastGain;
      }
    }

    Object.defineProperty(globalThis, 'AudioContext', {
      value: MockAudioContext,
      configurable: true,
      writable: true,
    });
  });

  it('resumes suspended AudioContext and ramps oscillator gain down to 0.001', () => {
    playTone(600, 'triangle', 0.2, 0.15);

    expect(resumeSpy).toHaveBeenCalledTimes(1);
    expect(lastOsc.type).toBe('triangle');
    expect(lastOsc.frequency.setValueAtTime).toHaveBeenCalledWith(600, 1.0);
    expect(lastGain.gain.setValueAtTime).toHaveBeenCalledWith(0.15, 1.0);
    expect(lastGain.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.001, 1.2);
    expect(lastOsc.start).toHaveBeenCalledTimes(1);
    expect(lastOsc.stop).toHaveBeenCalledWith(1.2);

    playGradeSelectSound();
    expect(lastOsc.frequency.setValueAtTime).toHaveBeenCalledWith(400, 1.0);
  });

  it('suppresses audio tones and speech when audio is muted', () => {
    setAudioMuted(true);
    expect(getAudioMuted()).toBe(true);

    playTone(600, 'triangle', 0.2, 0.15);
    expect(resumeSpy).not.toHaveBeenCalled();

    const speakSpy = vi.fn();
    Object.defineProperty(globalThis, 'speechSynthesis', {
      value: { speak: speakSpy, cancel: vi.fn(), getVoices: () => [] },
      configurable: true,
      writable: true,
    });
    speakWord('CAT');
    expect(speakSpy).not.toHaveBeenCalled();

    setAudioMuted(false);
    expect(getAudioMuted()).toBe(false);
  });

  it('cancels active speech and speaks lowercase utterance at rate 0.85, pitch 1.2 with Google English voice', () => {
    const cancelSpy = vi.fn();
    const speakSpy = vi.fn();
    const googleVoice = { lang: 'en-US', name: 'Google US English' } as SpeechSynthesisVoice;

    class MockUtterance {
      text: string;
      rate = 1;
      pitch = 1;
      voice: SpeechSynthesisVoice | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    Object.defineProperty(globalThis, 'speechSynthesis', {
      value: {
        cancel: cancelSpy,
        speak: speakSpy,
        getVoices: () => [
          { lang: 'fr-FR', name: 'Google Français' },
          googleVoice,
        ],
      },
      configurable: true,
      writable: true,
    });

    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
      value: MockUtterance,
      configurable: true,
      writable: true,
    });

    speakWord('ELEPHANT');

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(speakSpy).toHaveBeenCalledTimes(1);
    const spoken = speakSpy.mock.calls[0][0] as MockUtterance;
    expect(spoken.text).toBe('elephant');
    expect(spoken.rate).toBe(0.85);
    expect(spoken.pitch).toBe(1.2);
    expect(spoken.voice).toBe(googleVoice);
  });

  it('plays custom Audio when available and falls back to speakWord on error', async () => {
    const playSpy = vi.fn().mockRejectedValue(new Error('File not found'));
    const pauseSpy = vi.fn();
    const eventListeners: Record<string, Function[]> = {};

    class MockAudio {
      src: string;
      currentTime = 0;
      play = playSpy;
      pause = pauseSpy;
      constructor(src: string) {
        this.src = src;
      }
      addEventListener(event: string, handler: Function) {
        if (!eventListeners[event]) eventListeners[event] = [];
        eventListeners[event].push(handler);
      }
    }

    Object.defineProperty(globalThis, 'Audio', {
      value: MockAudio,
      configurable: true,
      writable: true,
    });

    const cancelSpy = vi.fn();
    const speakSpy = vi.fn();
    Object.defineProperty(globalThis, 'speechSynthesis', {
      value: {
        cancel: cancelSpy,
        speak: speakSpy,
        getVoices: () => [],
      },
      configurable: true,
      writable: true,
    });

    playWordAudio('CAT');
    expect(playSpy).toHaveBeenCalled();

    // Trigger error listener fallback
    if (eventListeners['error']) {
      eventListeners['error'].forEach((cb) => cb());
    }

    expect(speakSpy).toHaveBeenCalled();
    stopWordAudio();
  });

  it('unlocks audio context, primes speech synthesis, and sets iOS audioSession to playback', () => {
    const audioSessionObj = { type: 'ambient' };
    Object.defineProperty(globalThis, 'navigator', {
      value: { audioSession: audioSessionObj },
      configurable: true,
      writable: true,
    });

    const speakSpy = vi.fn();
    Object.defineProperty(globalThis, 'speechSynthesis', {
      value: {
        speak: speakSpy,
        cancel: vi.fn(),
        getVoices: () => [],
      },
      configurable: true,
      writable: true,
    });

    class MockUtterance {
      text: string;
      volume = 1;
      constructor(text: string) {
        this.text = text;
      }
    }
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
      value: MockUtterance,
      configurable: true,
      writable: true,
    });

    import('./audio').then(({ unlockAudio }) => {
      unlockAudio();
      expect(audioSessionObj.type).toBe('playback');
      expect(speakSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('skips new Audio network requests and speaks directly when manifest is loaded and word has no custom audio', () => {
    const playSpy = vi.fn();
    class MockAudio {
      src: string;
      play = playSpy;
      constructor(src: string) {
        this.src = src;
      }
      addEventListener() { }
    }
    Object.defineProperty(globalThis, 'Audio', {
      value: MockAudio,
      configurable: true,
      writable: true,
    });

    const speakSpy = vi.fn();
    Object.defineProperty(globalThis, 'speechSynthesis', {
      value: {
        cancel: vi.fn(),
        speak: speakSpy,
        getVoices: () => [],
      },
      configurable: true,
      writable: true,
    });

    import('./audio').then(({ registerCustomWordAudio, playWordAudio }) => {
      // Manifest loaded with only 'dog'
      registerCustomWordAudio(['dog']);

      // 'cat' is not in manifest -> should call speakWord directly without calling new Audio play
      playWordAudio('CAT');
      expect(playSpy).not.toHaveBeenCalled();
      expect(speakSpy).toHaveBeenCalled();
    });
  });

  it('plays /audio/sentences/<key>.mp3 and chains example sentence after word finishes', () => {
    vi.useFakeTimers();
    const createdAudios: Array<{ src: string; listeners: Record<string, Function[]> }> = [];

    class MockAudio {
      src: string;
      currentTime = 0;
      listeners: Record<string, Function[]> = {};
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      constructor(src: string) {
        this.src = src;
        createdAudios.push({ src, listeners: this.listeners });
      }
      addEventListener(event: string, handler: Function) {
        if (!this.listeners[event]) this.listeners[event] = [];
        this.listeners[event].push(handler);
      }
    }

    Object.defineProperty(globalThis, 'Audio', {
      value: MockAudio,
      configurable: true,
      writable: true,
    });

    const sentence = 'I see a big red dog.';
    const expectedKey = getSentenceAudioKey(sentence);
    expect(expectedKey).toBe('i_see_a_big_red_dog_35d8aa70');

    playWordAudio('DOG', undefined, sentence);
    expect(createdAudios).toHaveLength(1);
    expect(createdAudios[0].src).toBe('/audio/words/dog.mp3');

    // Simulate word audio finishing
    createdAudios[0].listeners['ended']?.forEach((cb) => cb());
    vi.advanceTimersByTime(250);

    expect(createdAudios).toHaveLength(2);
    expect(createdAudios[1].src).toBe(`/audio/sentences/${expectedKey}.mp3`);

    // Direct sentence tap
    playSentenceAudio(sentence);
    expect(createdAudios).toHaveLength(3);
    expect(createdAudios[2].src).toBe(`/audio/sentences/${expectedKey}.mp3`);

    vi.useRealTimers();
  });

  it('prioritizes /voices/grade1/<WORD>.mp3 and _example1/_example2.mp3 for grade 1 only, with fallback', async () => {
    vi.useFakeTimers();
    const createdAudios: Array<{ src: string; listeners: Record<string, Function[]> }> = [];

    class MockAudio {
      src: string;
      currentTime = 0;
      listeners: Record<string, Function[]> = {};
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      constructor(src: string) {
        this.src = src;
        createdAudios.push({ src, listeners: this.listeners });
      }
      addEventListener(event: string, handler: Function) {
        if (!this.listeners[event]) this.listeners[event] = [];
        this.listeners[event].push(handler);
      }
    }

    Object.defineProperty(globalThis, 'Audio', {
      value: MockAudio,
      configurable: true,
      writable: true,
    });

    const { registerGrade1VoiceAudio, registerCustomWordAudio, registerCustomSentenceAudio } =
      await import('./audio');
    registerGrade1VoiceAudio([
      'level1/A.mp3',
      'level1/ALL.mp3',
      'level1/ALL_example1.mp3',
      'level1/ALL_example2.mp3',
      'level2/ABOUT.mp3',
    ]);
    registerCustomWordAudio(['all']);
    registerCustomSentenceAudio([]);

    // Grade 1: plays /voices/grade1/level1/ALL.mp3 then chains /voices/grade1/level1/ALL_example1.mp3
    playWordAudio('ALL', undefined, 'All of my toys are here.', { grade: 1, exampleIndex: 0 });
    expect(createdAudios).toHaveLength(1);
    expect(createdAudios[0].src).toBe('/voices/grade1/level1/ALL.mp3');

    createdAudios[0].listeners['ended']?.forEach((cb) => cb());
    vi.advanceTimersByTime(250);

    expect(createdAudios).toHaveLength(2);
    expect(createdAudios[1].src).toBe('/voices/grade1/level1/ALL_example1.mp3');

    // Direct sentence tap for example2
    playSentenceAudio('We can eat all the cake.', { grade: 1, word: 'ALL', exampleIndex: 1 });
    expect(createdAudios).toHaveLength(3);
    expect(createdAudios[2].src).toBe('/voices/grade1/level1/ALL_example2.mp3');

    // Grade 1 level 2 word resolves to /voices/grade1/level2/ABOUT.mp3
    playWordAudio('ABOUT', undefined, undefined, { grade: 1 });
    expect(createdAudios).toHaveLength(4);
    expect(createdAudios[3].src).toBe('/voices/grade1/level2/ABOUT.mp3');

    // Grade 2: should NOT use /voices/grade1/, uses standard /audio/words/all.mp3
    playWordAudio('ALL', undefined, undefined, { grade: 2 });
    expect(createdAudios).toHaveLength(5);
    expect(createdAudios[4].src).toBe('/audio/words/all.mp3');

    vi.useRealTimers();
  });
});
