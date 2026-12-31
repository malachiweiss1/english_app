"use client";

import { base64ToBytes, bytesToBase64, downsampleToRate, floatToPcm16, pcm16ToFloat } from "./audio";
import { TranscriptBuilder, type TranscriptTurn } from "./transcript";

/**
 * Browser side of a Gemini Live voice session. Connects directly to Google
 * with the server-minted ephemeral token (the API key never reaches here),
 * streams microphone PCM up and plays the model's PCM back.
 */

export type LiveErrorCode = "unsupported" | "mic" | "connection";

export class LiveError extends Error {
  readonly code: LiveErrorCode;
  constructor(code: LiveErrorCode, message: string) {
    super(message);
    this.name = "LiveError";
    this.code = code;
  }
}

export interface LiveTokenInfo {
  wsUrl: string;
  model: string;
}

export interface LiveCallbacks {
  /** "live" once the session setup completed; "closed" when the socket ends. */
  onStatus: (status: "live" | "closed") => void;
  onTranscript: (turns: TranscriptTurn[]) => void;
  /** The server is about to close the connection (session lifetime): end gracefully. */
  onGoAway: () => void;
  onError: (error: LiveError) => void;
}

const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;
const SETUP_TIMEOUT_MS = 15000;

interface ServerMessage {
  setupComplete?: unknown;
  goAway?: unknown;
  serverContent?: {
    interrupted?: boolean;
    turnComplete?: boolean;
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: { parts?: { inlineData?: { data?: string } }[] };
  };
}

export class LiveConversation {
  private ws: WebSocket | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private readonly transcript = new TranscriptBuilder();
  private scheduled: AudioBufferSourceNode[] = [];
  private nextPlayTime = 0;
  private muted = false;
  private stopped = false;
  private messageChain: Promise<void> = Promise.resolve();

  constructor(private readonly callbacks: LiveCallbacks) {}

  async start(token: LiveTokenInfo, audioContext?: AudioContext): Promise<void> {
    if (typeof WebSocket === "undefined" || typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new LiveError("unsupported", "This browser cannot do live voice conversations.");
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch {
      throw new LiveError("mic", "Microphone access was denied or is unavailable.");
    }

    const Ctx: typeof AudioContext | undefined =
      audioContext ? undefined : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
    this.ctx = audioContext ?? (Ctx ? new Ctx() : null);
    if (!this.ctx) {
      this.teardown();
      throw new LiveError("unsupported", "This browser has no Web Audio support.");
    }
    await this.ctx.resume().catch(() => undefined);

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new LiveError("connection", "The voice service did not answer in time.")), SETUP_TIMEOUT_MS);
      const ws = new WebSocket(token.wsUrl);
      this.ws = ws;
      ws.onopen = () => {
        // The full setup (voice, system prompt) is locked into the token server-side;
        // the client only names the same model.
        ws.send(JSON.stringify({ setup: { model: `models/${token.model}` } }));
      };
      ws.onmessage = (event) => {
        if (this.stopped || event.data === undefined) return;
        // Serialised: Blob reads are async, and fragments must land in arrival order.
        const data = event.data as string | Blob;
        this.messageChain = this.messageChain.then(() => this.handleMessage(data)).catch(() => undefined);
      };
      ws.onerror = () => {
        clearTimeout(timer);
        if (!this.setupDone) reject(new LiveError("connection", "The voice connection failed."));
        else this.callbacks.onError(new LiveError("connection", "The voice connection failed."));
      };
      ws.onclose = () => {
        clearTimeout(timer);
        if (!this.setupDone && !this.stopped) reject(new LiveError("connection", "The voice connection closed."));
        else if (!this.stopped) this.callbacks.onStatus("closed");
      };
      this.onSetupComplete = () => {
        clearTimeout(timer);
        resolve();
      };
    }).catch((error) => {
      this.teardown();
      throw error;
    });

    this.startCapture();
    this.callbacks.onStatus("live");
  }

  private setupDone = false;
  private onSetupComplete: (() => void) | null = null;

  private async handleMessage(data: string | Blob): Promise<void> {
    const text = typeof data === "string" ? data : await data.text();
    let message: ServerMessage;
    try {
      message = JSON.parse(text) as ServerMessage;
    } catch {
      return;
    }
    if (message.setupComplete !== undefined) {
      this.setupDone = true;
      this.onSetupComplete?.();
      return;
    }
    if (message.goAway !== undefined) {
      this.callbacks.onGoAway();
      return;
    }
    const content = message.serverContent;
    if (!content) return;
    if (content.interrupted) this.flushPlayback();
    if (content.modelTurn?.parts) {
      for (const part of content.modelTurn.parts) {
        if (part.inlineData?.data) this.playAudio(part.inlineData.data);
      }
    }
    let changed = false;
    if (content.inputTranscription?.text) {
      this.transcript.addUserText(content.inputTranscription.text);
      changed = true;
    }
    if (content.outputTranscription?.text) {
      this.transcript.addModelText(content.outputTranscription.text);
      changed = true;
    }
    if (changed) this.callbacks.onTranscript(this.transcript.list());
  }

  private startCapture(): void {
    if (!this.ctx || !this.stream) return;
    const ctx = this.ctx;
    this.sourceNode = ctx.createMediaStreamSource(this.stream);
    // ScriptProcessor is deprecated but is the one capture path that works in every
    // browser this app targets (including iOS Safari, which lacks worklet modules
    // from blob URLs); the buffer is small and the work per chunk is trivial.
    this.processor = ctx.createScriptProcessor(4096, 1, 1);
    const silent = ctx.createGain();
    silent.gain.value = 0;
    this.processor.onaudioprocess = (event) => {
      if (this.muted || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const input = event.inputBuffer.getChannelData(0);
      const pcm = floatToPcm16(downsampleToRate(new Float32Array(input), ctx.sampleRate, INPUT_RATE));
      this.ws.send(
        JSON.stringify({
          realtimeInput: { audio: { data: bytesToBase64(pcm), mimeType: `audio/pcm;rate=${INPUT_RATE}` } },
        }),
      );
    };
    this.sourceNode.connect(this.processor);
    this.processor.connect(silent);
    silent.connect(ctx.destination);
  }

  private playAudio(base64: string): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const samples = pcm16ToFloat(base64ToBytes(base64));
    if (!samples.length) return;
    const buffer = ctx.createBuffer(1, samples.length, OUTPUT_RATE);
    buffer.getChannelData(0).set(samples);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.02, this.nextPlayTime);
    source.start(startAt);
    this.nextPlayTime = startAt + buffer.duration;
    this.scheduled.push(source);
    source.onended = () => {
      this.scheduled = this.scheduled.filter((s) => s !== source);
    };
  }

  /** The learner barged in: the model's remaining audio is dropped. */
  private flushPlayback(): void {
    for (const source of this.scheduled) {
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
    this.scheduled = [];
    if (this.ctx) this.nextPlayTime = this.ctx.currentTime;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  /** Ends the session and returns the transcript for the end-of-session summary. */
  stop(): TranscriptTurn[] {
    this.stopped = true;
    this.teardown();
    return this.transcript.list();
  }

  private teardown(): void {
    try {
      this.processor?.disconnect();
    } catch { /* already gone */ }
    try {
      this.sourceNode?.disconnect();
    } catch { /* already gone */ }
    this.processor = null;
    this.sourceNode = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.ws && this.ws.readyState < WebSocket.CLOSING) this.ws.close(1000, "Session ended");
    this.ws = null;
    this.flushPlayback();
    // The context may be shared with the page (created on the Start tap); leave it open.
  }
}
