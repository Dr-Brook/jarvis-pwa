/**
 * JARVIS — Mic Recorder
 * Raw audio capture via MediaRecorder → WebSocket binary frames.
 * Replaces Web Speech API with backend Whisper transcription.
 *
 * Built from CLAUDE.md by RJ - https://itsbrook.com
 */

export class MicRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private onChunk: ((data: ArrayBuffer) => void) | null = null;
  private onLevel: ((level: number) => void) | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private isRecording = false;
  private levelRAF: number | null = null;

  static isSupported(): boolean {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && !!window['MediaRecorder'];
  }

  async start(
    onChunk: (data: ArrayBuffer) => void,
    onLevel: (level: number) => void,
    onError: (err: string) => void
  ): Promise<void> {
    if (this.isRecording) {
      this.stop();
    }

    this.onChunk = onChunk;
    this.onLevel = onLevel;

    try {
      // Stop any existing stream tracks first
      if (this.stream) {
        this.stream.getTracks().forEach((track) => track.stop());
        this.stream = null;
      }

      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      // Reuse AudioContext — don't create new one each time (iOS PWA fix)
      if (!this.audioContext || this.audioContext.state === 'closed') {
        this.audioContext = new AudioContext();
      }
      // iOS requires resume() on user gesture
      if (this.audioContext.state === 'suspended') {
        await this.audioContext.resume();
      }

      const source = this.audioContext.createMediaStreamSource(this.stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      source.connect(this.analyser);

      this._monitorLevel();

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';

      this.mediaRecorder = mimeType
        ? new MediaRecorder(this.stream, { mimeType })
        : new MediaRecorder(this.stream);

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0 && this.onChunk) {
          event.data.arrayBuffer().then((buffer) => {
            this.onChunk!(buffer);
          });
        }
      };

      this.mediaRecorder.start(250);
      this.isRecording = true;
    } catch (e) {
      console.error('[MicRecorder] Mic access denied:', e);
      this.isRecording = false;
      onError('Microphone access denied');
    }
  }

  stop(): void {
    this.isRecording = false;

    if (this.levelRAF !== null) {
      cancelAnimationFrame(this.levelRAF);
      this.levelRAF = null;
    }

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try { this.mediaRecorder.stop(); } catch {}
    }
    this.mediaRecorder = null;

    // Release mic stream
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }

    this.analyser = null;
    this.onChunk = null;
    this.onLevel = null;

    // DO NOT close AudioContext — reuse it for next recording
    // iOS PWA requires keeping it alive
  }

  /**
   * Get current mic level (0-1).
   */
  getLevel(): number {
    if (!this.analyser) return 0;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    const avg = data.reduce((sum, v) => sum + v, 0) / data.length;
    return avg / 255;
  }

  /**
   * Monitor audio level continuously.
   */
  private _monitorLevel(): void {
    const check = () => {
      if (!this.isRecording || !this.onLevel) return;
      this.onLevel(this.getLevel());
      this.levelRAF = requestAnimationFrame(check);
    };
    this.levelRAF = requestAnimationFrame(check);
  }

  get recording(): boolean {
    return this.isRecording;
  }
}