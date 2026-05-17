export type PcmSampleFormat = "s16le" | "f32le";

export type PcmChunkData = ArrayBuffer | ArrayBufferView;

export interface TabAudioPcmFormat {
  sampleRate: number;
  channelCount?: number;
  sampleFormat?: PcmSampleFormat;
}

export interface TabAudioPcmChunk extends Partial<TabAudioPcmFormat> {
  data: PcmChunkData;
  timestampMs?: number;
}

export interface TabAudioPcmStreamOptions extends TabAudioPcmFormat {
  audioContext?: AudioContext;
  startDelayMs?: number;
  closeAudioContextOnClose?: boolean;
}

export interface TabAudioPcmStream {
  readonly stream: MediaStream;
  readonly audioContext: AudioContext;
  pushChunk(chunk: TabAudioPcmChunk): void;
  close(): Promise<void>;
}

interface NormalizedPcmFormat {
  sampleRate: number;
  channelCount: number;
  sampleFormat: PcmSampleFormat;
}

const DEFAULT_CHANNEL_COUNT = 1;
const DEFAULT_SAMPLE_FORMAT: PcmSampleFormat = "s16le";
const DEFAULT_START_DELAY_MS = 10;

/**
 * Builds a MediaStream from ordered, interleaved PCM chunks supplied by a tab-capture
 * extension/bridge. This uses scheduled AudioBufferSourceNodes so RealtimeWebRtcClient
 * can consume the destination stream as its microphoneStream.
 *
 * Use an AudioWorklet ring buffer instead when the bridge sends encoded audio, variable
 * sample rates, timestamp-driven drift correction, or needs tighter low-latency gapless
 * playback than main-thread scheduling can guarantee.
 */
export function createTabAudioPcmStream(options: TabAudioPcmStreamOptions): TabAudioPcmStream {
  return new ScheduledTabAudioPcmStream(options);
}

export class ScheduledTabAudioPcmStream implements TabAudioPcmStream {
  readonly audioContext: AudioContext;
  readonly stream: MediaStream;

  private readonly format: NormalizedPcmFormat;
  private readonly destination: MediaStreamAudioDestinationNode;
  private readonly ownsAudioContext: boolean;
  private readonly startDelaySeconds: number;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private closed = false;

  constructor(options: TabAudioPcmStreamOptions) {
    this.format = normalizeFormat(options);
    this.audioContext = options.audioContext ?? createAudioContext(this.format.sampleRate);
    this.ownsAudioContext = options.audioContext ? options.closeAudioContextOnClose === true : true;
    this.destination = this.audioContext.createMediaStreamDestination();
    this.stream = this.destination.stream;
    this.startDelaySeconds = Math.max(0, options.startDelayMs ?? DEFAULT_START_DELAY_MS) / 1000;
  }

  pushChunk(chunk: TabAudioPcmChunk): void {
    if (this.closed) {
      throw new Error("Cannot push tab audio PCM chunks after the stream has been closed.");
    }

    const chunkFormat = normalizeFormat({ ...this.format, ...chunk });
    assertCompatibleFormat(this.format, chunkFormat);

    const interleaved = decodePcmChunk(chunk.data, this.format.sampleFormat);
    if (interleaved.length === 0) {
      return;
    }

    if (interleaved.length % this.format.channelCount !== 0) {
      throw new Error(
        `PCM chunk contains ${interleaved.length} samples, which is not divisible by ${this.format.channelCount} channel(s).`,
      );
    }

    const buffer = createAudioBuffer(this.audioContext, interleaved, this.format);
    const source = this.audioContext.createBufferSource();
    const startAt = Math.max(
      this.nextStartTime,
      this.audioContext.currentTime + this.startDelaySeconds,
    );

    source.buffer = buffer;
    source.connect(this.destination);
    source.addEventListener(
      "ended",
      () => {
        source.disconnect();
        this.sources.delete(source);
      },
      { once: true },
    );
    source.start(startAt);

    this.sources.add(source);
    this.nextStartTime = startAt + buffer.duration;
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }

    this.closed = true;
    this.sources.forEach((source) => {
      try {
        source.stop();
      } catch {
        // The source may already have ended.
      }

      source.disconnect();
    });
    this.sources.clear();
    this.stream.getTracks().forEach((track) => track.stop());

    if (this.ownsAudioContext && this.audioContext.state !== "closed") {
      await this.audioContext.close();
    }
  }
}

function createAudioContext(sampleRate: number): AudioContext {
  if (typeof AudioContext !== "function") {
    throw new Error("AudioContext is required to convert tab PCM chunks into a MediaStream.");
  }

  return new AudioContext({ sampleRate });
}

function normalizeFormat(format: TabAudioPcmFormat): NormalizedPcmFormat {
  const sampleRate = Number(format.sampleRate);
  const channelCount = Number(format.channelCount ?? DEFAULT_CHANNEL_COUNT);
  const sampleFormat = format.sampleFormat ?? DEFAULT_SAMPLE_FORMAT;

  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new Error("Tab audio PCM sampleRate must be a positive number.");
  }

  if (!Number.isInteger(channelCount) || channelCount <= 0) {
    throw new Error("Tab audio PCM channelCount must be a positive integer.");
  }

  return {
    sampleRate,
    channelCount,
    sampleFormat,
  };
}

function assertCompatibleFormat(expected: NormalizedPcmFormat, actual: NormalizedPcmFormat): void {
  if (expected.sampleRate !== actual.sampleRate) {
    throw new Error(
      "Tab audio PCM sample-rate changes require a resampler or AudioWorklet bridge before creating the Realtime input stream.",
    );
  }

  if (expected.channelCount !== actual.channelCount) {
    throw new Error("Tab audio PCM channel count changed while building the Realtime input stream.");
  }

  if (expected.sampleFormat !== actual.sampleFormat) {
    throw new Error("Tab audio PCM sample format changed while building the Realtime input stream.");
  }
}

function decodePcmChunk(data: PcmChunkData, sampleFormat: PcmSampleFormat): Float32Array {
  if (sampleFormat === "f32le") {
    return decodeFloat32Pcm(data);
  }

  return decodeSigned16Pcm(data);
}

function decodeSigned16Pcm(data: PcmChunkData): Float32Array {
  if (data instanceof Int16Array) {
    return convertInt16Array(data);
  }

  const view = toDataView(data);
  if (view.byteLength % Int16Array.BYTES_PER_ELEMENT !== 0) {
    throw new Error("s16le PCM chunks must contain a whole number of 16-bit samples.");
  }

  const samples = new Float32Array(view.byteLength / Int16Array.BYTES_PER_ELEMENT);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = normalizeInt16(view.getInt16(index * Int16Array.BYTES_PER_ELEMENT, true));
  }

  return samples;
}

function decodeFloat32Pcm(data: PcmChunkData): Float32Array {
  if (data instanceof Float32Array) {
    return new Float32Array(data);
  }

  const view = toDataView(data);
  if (view.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0) {
    throw new Error("f32le PCM chunks must contain a whole number of 32-bit float samples.");
  }

  const samples = new Float32Array(view.byteLength / Float32Array.BYTES_PER_ELEMENT);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = clampAudioSample(
      view.getFloat32(index * Float32Array.BYTES_PER_ELEMENT, true),
    );
  }

  return samples;
}

function convertInt16Array(data: Int16Array): Float32Array {
  const samples = new Float32Array(data.length);
  for (let index = 0; index < data.length; index += 1) {
    samples[index] = normalizeInt16(data[index] ?? 0);
  }

  return samples;
}

function normalizeInt16(sample: number): number {
  return Math.max(-1, sample / 32768);
}

function clampAudioSample(sample: number): number {
  if (!Number.isFinite(sample)) {
    return 0;
  }

  return Math.max(-1, Math.min(1, sample));
}

function createAudioBuffer(
  audioContext: AudioContext,
  interleaved: Float32Array,
  format: NormalizedPcmFormat,
): AudioBuffer {
  const frameCount = interleaved.length / format.channelCount;
  const buffer = audioContext.createBuffer(format.channelCount, frameCount, format.sampleRate);

  for (let channel = 0; channel < format.channelCount; channel += 1) {
    const channelData = buffer.getChannelData(channel);

    for (let frame = 0; frame < frameCount; frame += 1) {
      channelData[frame] = interleaved[frame * format.channelCount + channel] ?? 0;
    }
  }

  return buffer;
}

function toDataView(data: PcmChunkData): DataView {
  if (data instanceof ArrayBuffer) {
    return new DataView(data);
  }

  if (ArrayBuffer.isView(data)) {
    return new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  throw new Error("PCM chunk data must be an ArrayBuffer or typed array.");
}
