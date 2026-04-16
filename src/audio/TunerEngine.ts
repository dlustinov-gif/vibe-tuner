import type { PitchSample } from './pitch';

export type TunerStatus = 'idle' | 'starting' | 'running' | 'error';

export interface TunerEngineOptions {
  onSample: (sample: PitchSample) => void;
  onStatus: (status: TunerStatus, error?: string) => void;
}

/**
 * Owns the AudioContext, mic stream and AudioWorklet that runs YIN.
 * UI components should never touch the Web Audio API directly; they go
 * through this engine.
 */
export class TunerEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private readonly opts: TunerEngineOptions;

  constructor(opts: TunerEngineOptions) {
    this.opts = opts;
  }

  async start(): Promise<void> {
    if (this.ctx) return;
    this.opts.onStatus('starting');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone API is not available in this browser.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
        video: false,
      });
      this.stream = stream;

      const Ctx: typeof AudioContext =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctx) throw new Error('Web Audio API is not supported.');

      const ctx = new Ctx({ latencyHint: 'interactive' });
      this.ctx = ctx;
      if (ctx.state === 'suspended') await ctx.resume();

      await ctx.audioWorklet.addModule('pitch-processor.js');

      const source = ctx.createMediaStreamSource(stream);
      const worklet = new AudioWorkletNode(ctx, 'pitch-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
      });
      worklet.port.onmessage = (e: MessageEvent<PitchSample>) => {
        this.opts.onSample(e.data);
      };
      source.connect(worklet);

      this.source = source;
      this.worklet = worklet;
      this.opts.onStatus('running');
    } catch (err) {
      await this.stop();
      const message = err instanceof Error ? err.message : String(err);
      this.opts.onStatus('error', message);
      throw err;
    }
  }

  async stop(): Promise<void> {
    if (this.worklet) {
      try { this.worklet.port.onmessage = null; } catch { /* noop */ }
      try { this.worklet.disconnect(); } catch { /* noop */ }
      this.worklet = null;
    }
    if (this.source) {
      try { this.source.disconnect(); } catch { /* noop */ }
      this.source = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      try { await this.ctx.close(); } catch { /* noop */ }
      this.ctx = null;
    }
    this.opts.onStatus('idle');
  }
}
