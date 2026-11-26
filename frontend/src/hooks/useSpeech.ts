import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';

interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEvent {
  resultIndex: number;
  results: { length: number; [index: number]: RecognitionResult };
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export interface SpeechOptions {
  serverStt: boolean;
  serverTts: boolean;
  onTranscript: (text: string) => void;
}

export function useSpeech({ serverStt, serverTts, onTranscript }: SpeechOptions) {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<Recognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const transcriptRef = useRef(onTranscript);
  transcriptRef.current = onTranscript;

  const browserStt = recognitionCtor() !== null;
  const browserTts = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const sttAvailable = serverStt || browserStt;
  const ttsAvailable = serverTts || browserTts;

  const stopSpeaking = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (browserTts) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [browserTts]);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setListening(false);
    setInterim('');
  }, []);

  useEffect(() => () => stopListening(), [stopListening]);

  const startServerRecording = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      const parts: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) parts.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setListening(false);
        if (!parts.length) return;
        try {
          const text = await api.transcribe(new Blob(parts, { type: recorder.mimeType }));
          if (text.trim()) transcriptRef.current(text.trim());
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Transcription failed.');
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setListening(true);
    } catch {
      setError('Microphone access was denied.');
      setListening(false);
    }
  }, []);

  const startListening = useCallback(async () => {
    setError(null);
    stopSpeaking();
    if (serverStt) {
      await startServerRecording();
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setError('This browser has no speech recognition. Configure a server STT provider in Settings.');
      return;
    }
    const recognition = new Ctor();
    recognition.lang = navigator.language || 'en-US';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      let finalText = '';
      let partial = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalText += result[0].transcript;
        else partial += result[0].transcript;
      }
      setInterim(partial);
      if (finalText.trim()) transcriptRef.current(finalText.trim());
    };
    recognition.onerror = (event) => {
      setError(
        event.error === 'not-allowed'
          ? 'Microphone access was denied.'
          : `Speech recognition failed (${event.error}).`,
      );
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
      setInterim('');
      recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    recognition.start();
    setListening(true);
  }, [serverStt, startServerRecording, stopSpeaking]);

  const speak = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      stopSpeaking();
      setError(null);
      if (serverTts) {
        try {
          const blob = await api.speak(trimmed.slice(0, 4000));
          const audio = new Audio(URL.createObjectURL(blob));
          audioRef.current = audio;
          audio.onended = () => {
            URL.revokeObjectURL(audio.src);
            setSpeaking(false);
          };
          setSpeaking(true);
          await audio.play();
        } catch (cause) {
          setSpeaking(false);
          setError(cause instanceof Error ? cause.message : 'Speech synthesis failed.');
        }
        return;
      }
      if (!browserTts) {
        setError('This browser has no speech synthesis. Configure a server TTS provider in Settings.');
        return;
      }
      const utterance = new SpeechSynthesisUtterance(trimmed.slice(0, 4000));
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      setSpeaking(true);
      window.speechSynthesis.speak(utterance);
    },
    [browserTts, serverTts, stopSpeaking],
  );

  return {
    sttAvailable,
    ttsAvailable,
    listening,
    speaking,
    interim,
    error,
    startListening,
    stopListening,
    speak,
    stopSpeaking,
  };
}