import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { useSpeech } from './useSpeech';

vi.mock('../lib/api', () => ({
  api: { transcribe: vi.fn(), speak: vi.fn() },
}));

class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = '';
  continuous = false;
  interimResults = false;
  onresult: ((event: any) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  abort = vi.fn();
  stop = vi.fn(() => this.onend?.());

  constructor() {
    FakeRecognition.last = this;
  }
}

class FakeUtterance {
  static last: FakeUtterance | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {
    FakeUtterance.last = this;
  }
}

class FakeAudio {
  static last: FakeAudio | null = null;
  onended: (() => void) | null = null;
  play = vi.fn().mockResolvedValue(undefined);
  pause = vi.fn();
  constructor(public src: string) {
    FakeAudio.last = this;
  }
}

const track = { stop: vi.fn() };

class FakeRecorder {
  static last: FakeRecorder | null = null;
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start = vi.fn(() => {
    this.state = 'recording';
  });
  stop = vi.fn(() => {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) });
    this.onstop?.();
  });
  constructor(_stream: unknown) {
    FakeRecorder.last = this;
  }
}

function installBrowserSpeech() {
  (window as any).SpeechRecognition = FakeRecognition;
  (window as any).speechSynthesis = { speak: vi.fn(), cancel: vi.fn() };
  (window as any).SpeechSynthesisUtterance = FakeUtterance;
}

function removeBrowserSpeech() {
  delete (window as any).SpeechRecognition;
  delete (window as any).webkitSpeechRecognition;
  delete (window as any).speechSynthesis;
  delete (window as any).SpeechSynthesisUtterance;
}

beforeEach(() => {
  vi.clearAllMocks();
  removeBrowserSpeech();
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }) },
  });
});

afterEach(() => {
  removeBrowserSpeech();
  vi.unstubAllGlobals();
});

const renderSpeech = (options: Partial<Parameters<typeof useSpeech>[0]> = {}) =>
  renderHook(() =>
    useSpeech({ serverStt: false, serverTts: false, onTranscript: vi.fn(), ...options }),
  );

describe('availability', () => {
  it('reports no speech support rather than pretending the mic works', () => {
    const { result } = renderSpeech();
    expect(result.current.sttAvailable).toBe(false);
    expect(result.current.ttsAvailable).toBe(false);
  });

  it('detects browser speech recognition and synthesis', () => {
    installBrowserSpeech();
    const { result } = renderSpeech();
    expect(result.current.sttAvailable).toBe(true);
    expect(result.current.ttsAvailable).toBe(true);
  });

  it('counts a configured server provider as available', () => {
    const { result } = renderSpeech({ serverStt: true, serverTts: true });
    expect(result.current.sttAvailable).toBe(true);
    expect(result.current.ttsAvailable).toBe(true);
  });
});

describe('dictation without a provider', () => {
  it('explains how to enable speech instead of silently doing nothing', async () => {
    const { result } = renderSpeech();
    await act(async () => {
      await result.current.startListening();
    });
    expect(result.current.listening).toBe(false);
    expect(result.current.error).toBe(
      'This browser has no speech recognition. Configure a server STT provider in Settings.',
    );
  });
});

describe('browser dictation', () => {
  beforeEach(() => installBrowserSpeech());

  it('passes a final transcript to the composer and clears interim text', async () => {
    const onTranscript = vi.fn();
    const { result } = renderSpeech({ onTranscript });
    await act(async () => {
      await result.current.startListening();
    });
    expect(result.current.listening).toBe(true);
    expect(FakeRecognition.last!.start).toHaveBeenCalled();
    expect(FakeRecognition.last!.interimResults).toBe(true);

    act(() => {
      FakeRecognition.last!.onresult?.({
        resultIndex: 0,
        results: { length: 1, 0: { isFinal: false, 0: { transcript: 'hello th' } } },
      });
    });
    expect(result.current.interim).toBe('hello th');
    expect(onTranscript).not.toHaveBeenCalled();

    act(() => {
      FakeRecognition.last!.onresult?.({
        resultIndex: 0,
        results: { length: 1, 0: { isFinal: true, 0: { transcript: '  hello there  ' } } },
      });
    });
    expect(onTranscript).toHaveBeenCalledWith('hello there');
  });

  it('reports a denied microphone', async () => {
    const { result } = renderSpeech();
    await act(async () => {
      await result.current.startListening();
    });
    act(() => {
      FakeRecognition.last!.onerror?.({ error: 'not-allowed' });
    });
    expect(result.current.error).toBe('Microphone access was denied.');
    expect(result.current.listening).toBe(false);
  });

  it('stops listening and releases the recogniser', async () => {
    const { result } = renderSpeech();
    await act(async () => {
      await result.current.startListening();
    });
    act(() => result.current.stopListening());
    expect(FakeRecognition.last!.stop).toHaveBeenCalled();
    expect(result.current.listening).toBe(false);
    expect(result.current.interim).toBe('');
  });
});

describe('server dictation', () => {
  it('records, uploads and returns the transcript', async () => {
    vi.mocked(api.transcribe).mockResolvedValue('transcribed text');
    const onTranscript = vi.fn();
    const { result } = renderSpeech({ serverStt: true, onTranscript });

    await act(async () => {
      await result.current.startListening();
    });
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(FakeRecorder.last!.start).toHaveBeenCalled();
    expect(result.current.listening).toBe(true);

    await act(async () => {
      result.current.stopListening();
    });
    expect(api.transcribe).toHaveBeenCalledTimes(1);
    expect(onTranscript).toHaveBeenCalledWith('transcribed text');
    expect(track.stop).toHaveBeenCalled();
    expect(result.current.listening).toBe(false);
  });

  it('surfaces a transcription failure', async () => {
    vi.mocked(api.transcribe).mockRejectedValue(new Error('STT provider not configured.'));
    const { result } = renderSpeech({ serverStt: true });
    await act(async () => {
      await result.current.startListening();
    });
    await act(async () => {
      result.current.stopListening();
    });
    expect(result.current.error).toBe('STT provider not configured.');
  });

  it('reports a denied microphone without leaving the mic open', async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(new Error('denied'));
    const { result } = renderSpeech({ serverStt: true });
    await act(async () => {
      await result.current.startListening();
    });
    expect(result.current.error).toBe('Microphone access was denied.');
    expect(result.current.listening).toBe(false);
  });
});

describe('read aloud', () => {
  it('uses browser synthesis when no server provider is configured', async () => {
    installBrowserSpeech();
    const { result } = renderSpeech();
    await act(async () => {
      await result.current.speak('  Hello world  ');
    });
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(1);
    expect(FakeUtterance.last!.text).toBe('Hello world');
    expect(result.current.speaking).toBe(true);
    act(() => FakeUtterance.last!.onend?.());
    expect(result.current.speaking).toBe(false);
  });

  it('caps the spoken text at 4000 characters', async () => {
    installBrowserSpeech();
    const { result } = renderSpeech();
    await act(async () => {
      await result.current.speak('x'.repeat(5000));
    });
    expect(FakeUtterance.last!.text).toHaveLength(4000);
  });

  it('plays audio from the server TTS provider', async () => {
    vi.mocked(api.speak).mockResolvedValue(new Blob(['mp3']));
    const { result } = renderSpeech({ serverTts: true });
    await act(async () => {
      await result.current.speak('Hello');
    });
    expect(api.speak).toHaveBeenCalledWith('Hello');
    expect(FakeAudio.last!.play).toHaveBeenCalled();
    expect(result.current.speaking).toBe(true);
    act(() => FakeAudio.last!.onended?.());
    expect(result.current.speaking).toBe(false);
  });

  it('reports a server TTS failure instead of failing silently', async () => {
    vi.mocked(api.speak).mockRejectedValue(new Error('No TTS provider configured.'));
    const { result } = renderSpeech({ serverTts: true });
    await act(async () => {
      await result.current.speak('Hello');
    });
    expect(result.current.error).toBe('No TTS provider configured.');
    expect(result.current.speaking).toBe(false);
  });

  it('explains that synthesis is unavailable', async () => {
    const { result } = renderSpeech();
    await act(async () => {
      await result.current.speak('Hello');
    });
    expect(result.current.error).toBe(
      'This browser has no speech synthesis. Configure a server TTS provider in Settings.',
    );
  });

  it('ignores empty text', async () => {
    installBrowserSpeech();
    const { result } = renderSpeech();
    await act(async () => {
      await result.current.speak('   ');
    });
    expect(window.speechSynthesis.speak).not.toHaveBeenCalled();
  });

  it('interrupts playback when asked to stop', async () => {
    installBrowserSpeech();
    const { result } = renderSpeech();
    await act(async () => {
      await result.current.speak('Hello');
    });
    act(() => result.current.stopSpeaking());
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
    expect(result.current.speaking).toBe(false);
  });

  it('stops speaking before it starts listening', async () => {
    installBrowserSpeech();
    const { result } = renderSpeech();
    await act(async () => {
      await result.current.speak('Hello');
    });
    await act(async () => {
      await result.current.startListening();
    });
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
    expect(result.current.speaking).toBe(false);
    expect(result.current.listening).toBe(true);
  });
});