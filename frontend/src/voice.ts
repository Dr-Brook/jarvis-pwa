/**
 * JARVIS — Voice Pipeline
 * Web Audio API for playback, mic capture, audio queue, interrupt handling.
 * Web Speech API for dictation (speech-to-text) — fallback mode.
 * MicRecorder for raw audio capture — backend Whisper transcription mode.
 *
 * Key iOS PWA fixes:
 * - Persistent Audio element (gesture permission persists across plays)
 * - AudioContext reuse (never close between recordings)
 * - Explicit unlock flow on first user gesture
 *
 * Built from CLAUDE.md by RJ - https://itsbrook.com
 */

import { MicRecorder } from './mic-recorder';

export class VoicePipeline {
  private audioContext: AudioContext | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private micStream: MediaStream | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private isPlaying = false;
  private interruptRequested = false;
  private audioQueue: ArrayBuffer[] = [];
  private processingQueue = false;

  // Speech-to-text (dictation — Web Speech API fallback)
  private recognition: any = null;
  private onTranscript: ((text: string) => void) | null = null;
  private onDictationEnd: (() => void) | null = null;

  // Raw mic capture (backend Whisper mode)
  private micRecorder: MicRecorder | null = null;
  private onAudioChunk: ((data: ArrayBuffer) => void) | null = null;

  async init(): Promise<void> {
    if (!this.audioContext) {
      this.audioContext = new AudioContext();
      // Expose for iOS PWA AudioContext unlock
      (window as any).__jarvisAudioContext = this.audioContext;
    }
    // iOS Safari requires resume() after user gesture
    if (this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
      } catch (e) {
        console.warn('[Voice] AudioContext resume failed on init:', e);
        // Don't throw — will retry on user gesture
      }
    }
    if (!this.gainNode) {
      this.gainNode = this.audioContext.createGain();
      this.gainNode.connect(this.audioContext.destination);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      this.gainNode.connect(this.analyser);
    }
  }

  // ---- Playback (HTML5 Audio — works on all mobile browsers) ----
  // iOS PWA fix: ONE persistent Audio element, never destroyed.
  // iOS Safari PWA (standalone mode) only allows play() on Audio elements
  // that were unlocked during a user gesture. New Audio() loses permission.
  // By reusing the same element, the gesture permission persists.
  private audioElement: HTMLAudioElement;
  private audioUnlocked = false;
  private currentBlobUrl: string | null = null;
  private playRetries = 0;
  private maxPlayRetries = 3;

  constructor() {
    // Create persistent Audio element at init time — never destroy it
    this.audioElement = new Audio();
    this.audioElement.volume = 1;
    this.audioElement.preload = 'auto';
    // Expose for iOS PWA gesture unlock
    (window as any).__jarvisAudioElement = this.audioElement;
  }

  /**
   * Unlock audio on iOS Safari PWA.
   * MUST be called during a user gesture (click/touch) chain.
   * Plays a tiny silent sound on the persistent Audio element to register
   * the gesture permission. After this, the element can play() without
   * a gesture for the rest of the session.
   */
  unlockAudio(): void {
    if (this.audioUnlocked) return;
    try {
      // Create a minimal valid WAV file (8-bit mono, 1 sample, 8000Hz)
      // 44-byte header + 1 byte of data
      const header = new ArrayBuffer(44 + 1);
      const view = new DataView(header);
      // RIFF header
      view.setUint32(0, 0x52494646, false); // 'RIFF'
      view.setUint32(4, 36 + 1, true);        // file size - 8
      view.setUint32(8, 0x57415645, false); // 'WAVE'
      // fmt chunk
      view.setUint32(12, 0x666d7420, false); // 'fmt '
      view.setUint32(16, 16, true);           // chunk size
      view.setUint16(20, 1, true);             // PCM format
      view.setUint16(22, 1, true);             // mono
      view.setUint32(24, 8000, true);          // sample rate
      view.setUint32(28, 8000, true);          // byte rate
      view.setUint16(32, 1, true);              // block align
      view.setUint16(34, 8, true);              // bits per sample
      // data chunk
      view.setUint32(36, 0x64617461, false); // 'data'
      view.setUint32(40, 1, true);              // data size
      view.setUint8(44, 128);                   // silence (midpoint for 8-bit)

      const blob = new Blob([header], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      this.audioElement.src = url;
      this.audioElement.volume = 0.01; // Nearly silent but not 0 (some browsers mute volume=0)
      const playPromise = this.audioElement.play();
      if (playPromise) {
        playPromise.then(() => {
          this.audioUnlocked = true;
          console.log('[Voice] Audio element unlocked for iOS PWA');
          // Pause immediately and reset
          this.audioElement.pause();
          this.audioElement.currentTime = 0;
          URL.revokeObjectURL(url);
        }).catch((err) => {
          console.warn('[Voice] Audio unlock play() rejected (may work later on gesture):', err);
          URL.revokeObjectURL(url);
        });
      }
    } catch (e) {
      console.warn('[Voice] Audio unlock failed:', e);
    }
  }

  async playAudio(audioData: ArrayBuffer): Promise<void> {
    this.interruptRequested = false;

    try {
      console.log('[Voice] Playing audio, bytes:', audioData.byteLength);

      // Revoke previous blob URL if any
      if (this.currentBlobUrl) {
        URL.revokeObjectURL(this.currentBlobUrl);
        this.currentBlobUrl = null;
      }

      // Convert WAV bytes to a blob URL — universally supported
      const blob = new Blob([audioData], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      this.currentBlobUrl = url;

      // Stop any current playback on the PERSISTENT element
      this.audioElement.pause();
      this.audioElement.onended = null;
      this.audioElement.onerror = null;

      // Load new audio into the SAME persistent Audio element
      this.audioElement.src = url;
      this.audioElement.volume = this.gainNode?.gain.value ?? 1;
      this.audioElement.currentTime = 0;

      // Ensure AudioContext is resumed (iOS PWA)
      if (this.audioContext && this.audioContext.state === 'suspended') {
        try { await this.audioContext.resume(); } catch {}
      }

      return new Promise<void>((resolve) => {
        let resolved = false;
        const done = () => {
          if (resolved) return;
          resolved = true;
          this.isPlaying = false;
        };

        this.audioElement.onended = () => {
          done();
          resolve();
        };
        this.audioElement.onerror = (e) => {
          console.error('[Voice] Audio element error:', e);
          done();
          resolve();
        };

        // iOS PWA: play() can fail if not unlocked. Retry up to maxPlayRetries times.
        const attemptPlay = (retriesLeft: number) => {
          this.audioElement.play().then(() => {
            this.isPlaying = true;
            this.audioUnlocked = true;
            this.playRetries = 0;
          }).catch((err) => {
            console.warn(`[Voice] play() failed (retries left: ${retriesLeft}):`, err);
            if (retriesLeft > 0 && !this.interruptRequested) {
              // Short delay before retry — sometimes iOS needs a moment
              setTimeout(() => attemptPlay(retriesLeft - 1), 150);
            } else {
              // Exhausted retries or interrupted
              this.audioUnlocked = false;
              done();
              resolve();
            }
          });
        };

        attemptPlay(this.maxPlayRetries);
      });
    } catch (e) {
      console.error('[Voice] Playback error:', e);
      this.isPlaying = false;
    }
  }

  async enqueueAudio(audioData: ArrayBuffer): Promise<void> {
    this.audioQueue.push(audioData);
    if (!this.processingQueue) {
      this.processQueue();
    }
  }

  private async processQueue(): Promise<void> {
    if (this.processingQueue) return;
    this.processingQueue = true;

    while (this.audioQueue.length > 0 && !this.interruptRequested) {
      const data = this.audioQueue.shift()!;
      await this.playAudio(data);
    }

    this.processingQueue = false;
  }

  interrupt(): void {
    this.interruptRequested = true;
    if (this.currentSource) {
      try { this.currentSource.stop(); } catch {}
      this.currentSource = null;
    }
    // Don't null out audioElement — it's persistent for iOS PWA
    this.audioElement.pause();
    this.audioElement.onended = null;
    this.audioElement.onerror = null;
    if (this.currentBlobUrl) {
      URL.revokeObjectURL(this.currentBlobUrl);
      this.currentBlobUrl = null;
    }
    this.isPlaying = false;
    this.audioQueue = [];
    this.processingQueue = false;
  }

  setVolume(level: number): void {
    if (this.gainNode) {
      this.gainNode.gain.value = Math.max(0, Math.min(1, level));
    }
  }

  getVolume(): number {
    return this.gainNode?.gain.value ?? 1;
  }

  getAudioLevel(): number {
    if (!this.analyser) return 0;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    const avg = data.reduce((sum, v) => sum + v, 0) / data.length;
    return avg / 255;
  }

  // ---- Microphone ----

  async startMicCapture(): Promise<void> {
    try {
      // Check if getUserMedia is available (requires HTTPS or localhost)
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        console.warn('[Voice] Microphone not available — requires HTTPS or localhost');
        return;
      }
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (!this.audioContext) await this.init();

      const source = this.audioContext!.createMediaStreamSource(this.micStream);
      this.micAnalyser = this.audioContext!.createAnalyser();
      this.micAnalyser.fftSize = 256;
      source.connect(this.micAnalyser);
    } catch (e) {
      console.error('[Voice] Mic access denied:', e);
      throw e;
    }
  }

  stopMicCapture(): void {
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
    this.micAnalyser = null;
  }

  getMicLevel(): number {
    if (!this.micAnalyser) return 0;
    const data = new Uint8Array(this.micAnalyser.frequencyBinCount);
    this.micAnalyser.getByteFrequencyData(data);
    const avg = data.reduce((sum, v) => sum + v, 0) / data.length;
    return avg / 255;
  }

  // ---- State ----

  get playing(): boolean {
    return this.isPlaying;
  }

  destroy(): void {
    this.interrupt();
    this.stopMicCapture();
    this.stopBackendSTT();
    // DON'T close AudioContext on iOS PWA — it breaks subsequent audio
    // Just suspend it. The persistent Audio element should outlive any single session.
    if (this.audioContext) {
      try { this.audioContext.suspend(); } catch {}
      // Don't null it — keep it for reuse
    }
  }

  // ---- Backend Whisper Mode (raw audio capture) ----

  /**
   * Check if backend Whisper mode is available (MediaRecorder + WebSocket).
   */
  static hasBackendSTT(): boolean {
    return MicRecorder.isSupported();
  }

  /**
   * Start raw mic capture for backend Whisper transcription.
   * Audio chunks are sent via onAudioChunk callback.
   */
  async startBackendSTT(
    onAudioChunk: (data: ArrayBuffer) => void,
    onLevel: (level: number) => void,
    onError: (err: string) => void
  ): Promise<void> {
    if (!this.micRecorder) {
      this.micRecorder = new MicRecorder();
    }
    this.onAudioChunk = onAudioChunk;

    // Ensure AudioContext is running before mic capture
    // iOS PWA: AudioContext starts suspended, must resume on user gesture
    if (this.audioContext && this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
      } catch (e) {
        console.warn('[Voice] AudioContext resume failed before STT:', e);
      }
    }

    await this.micRecorder.start(
      (data) => {
        if (this.onAudioChunk) this.onAudioChunk(data);
      },
      onLevel,
      onError
    );
  }

  /**
   * Stop backend STT capture.
   */
  stopBackendSTT(): void {
    if (this.micRecorder) {
      this.micRecorder.stop();
    }
    this.onAudioChunk = null;
  }

  /**
   * Get mic level from backend STT recorder.
   */
  getBackendSTTLevel(): number {
    return this.micRecorder?.getLevel() ?? 0;
  }

  /**
   * Whether backend STT is actively recording.
   */
  get backendSTTActive(): boolean {
    return this.micRecorder?.recording ?? false;
  }

  // ---- Dictation (Web Speech API — fallback) ----

  /**
   * Check if dictation is available in this browser.
   */
  static hasDictation(): boolean {
    return !!(window.SpeechRecognition || (window as any).webkitSpeechRecognition);
  }

  /**
   * Start dictation. Calls onResult with interim/final transcripts.
   */
  startDictation(
    onResult: (text: string, isFinal: boolean) => void,
    onEnd: () => void,
    onError: (err: string) => void
  ): void {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      onError('Speech recognition not supported in this browser');
      return;
    }

    // Stop any existing recognition
    this.stopDictation();

    this.recognition = new SpeechRecognition();
    this.recognition.continuous = true;
    this.recognition.interimResults = true;
    this.recognition.lang = 'en-US';

    this.recognition.onresult = (event: any) => {
      let finalText = '';
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalText += transcript;
        } else {
          interimText += transcript;
        }
      }
      if (finalText) {
        onResult(finalText, true);
      } else if (interimText) {
        onResult(interimText, false);
      }
    };

    this.recognition.onerror = (event: any) => {
      onError(event.error || 'Unknown error');
    };

    this.recognition.onend = () => {
      onEnd();
    };

    this.recognition.start();
  }

  /**
   * Stop dictation.
   */
  stopDictation(): void {
    if (this.recognition) {
      this.recognition.stop();
      this.recognition = null;
    }
  }
}