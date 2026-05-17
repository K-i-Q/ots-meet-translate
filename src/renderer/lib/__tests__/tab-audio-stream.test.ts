import { afterEach, describe, expect, it, vi } from "vitest";

import { createTabAudioPcmStream } from "../tab-audio-stream";

class FakeMediaStream {
  constructor(private readonly tracks: MediaStreamTrack[] = []) {}

  getTracks(): MediaStreamTrack[] {
    return [...this.tracks];
  }

  getAudioTracks(): MediaStreamTrack[] {
    return this.tracks.filter((track) => track.kind === "audio");
  }
}

class FakeAudioBuffer {
  readonly duration: number;
  private readonly channels: Float32Array[];

  constructor(channelCount: number, frameCount: number, sampleRate: number) {
    this.duration = frameCount / sampleRate;
    this.channels = Array.from({ length: channelCount }, () => new Float32Array(frameCount));
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel] ?? new Float32Array();
  }
}

class FakeBufferSource {
  buffer: AudioBuffer | null = null;
  readonly connect = vi.fn();
  readonly disconnect = vi.fn();
  readonly start = vi.fn();
  readonly stop = vi.fn();
  readonly addEventListener = vi.fn();
}

class FakeAudioContext {
  readonly createdBuffers: FakeAudioBuffer[] = [];
  readonly createdSources: FakeBufferSource[] = [];
  readonly destination: MediaStreamAudioDestinationNode;
  readonly close = vi.fn(async () => {
    this.state = "closed";
  });

  currentTime = 2.5;
  state: AudioContextState = "running";

  constructor(private readonly destinationStream: MediaStream) {
    this.destination = { stream: destinationStream } as MediaStreamAudioDestinationNode;
  }

  createMediaStreamDestination(): MediaStreamAudioDestinationNode {
    return this.destination;
  }

  createBuffer(channelCount: number, frameCount: number, sampleRate: number): AudioBuffer {
    const buffer = new FakeAudioBuffer(channelCount, frameCount, sampleRate);
    this.createdBuffers.push(buffer);
    return buffer as unknown as AudioBuffer;
  }

  createBufferSource(): AudioBufferSourceNode {
    const source = new FakeBufferSource();
    this.createdSources.push(source);
    return source as unknown as AudioBufferSourceNode;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("tab audio PCM stream", () => {
  it("turns interleaved s16le PCM chunks into a MediaStream-backed audio buffer", () => {
    const track = makeTrack();
    const mediaStream = new FakeMediaStream([track]) as unknown as MediaStream;
    const audioContext = new FakeAudioContext(mediaStream);
    const pcmStream = createTabAudioPcmStream({
      audioContext: audioContext as unknown as AudioContext,
      channelCount: 2,
      sampleFormat: "s16le",
      sampleRate: 48_000,
      startDelayMs: 0,
    });

    pcmStream.pushChunk({
      data: new Int16Array([32767, -32768, 0, 16384]),
    });

    expect(pcmStream.stream.getAudioTracks()).toHaveLength(1);
    expect(audioContext.createdBuffers).toHaveLength(1);
    expect(audioContext.createdSources).toHaveLength(1);
    expect(audioContext.createdSources[0]?.connect).toHaveBeenCalledWith(audioContext.destination);
    expect(audioContext.createdSources[0]?.start).toHaveBeenCalledWith(2.5);

    const buffer = audioContext.createdBuffers[0];
    expect(buffer?.duration).toBeCloseTo(2 / 48_000);
    expect(buffer?.getChannelData(0)[0]).toBeCloseTo(32767 / 32768);
    expect(buffer?.getChannelData(0)[1]).toBe(0);
    expect(buffer?.getChannelData(1)[0]).toBe(-1);
    expect(buffer?.getChannelData(1)[1]).toBeCloseTo(0.5);
  });

  it("documents sample-rate changes as a resampler or AudioWorklet concern", () => {
    const mediaStream = new FakeMediaStream([makeTrack()]) as unknown as MediaStream;
    const audioContext = new FakeAudioContext(mediaStream);
    const pcmStream = createTabAudioPcmStream({
      audioContext: audioContext as unknown as AudioContext,
      sampleFormat: "s16le",
      sampleRate: 48_000,
      startDelayMs: 0,
    });

    expect(() =>
      pcmStream.pushChunk({
        data: new Int16Array([0, 1]),
        sampleRate: 44_100,
      }),
    ).toThrow(/resampler or AudioWorklet/);
  });

  it("stops scheduled sources, stream tracks, and owned audio context on close", async () => {
    const track = makeTrack();
    const mediaStream = new FakeMediaStream([track]) as unknown as MediaStream;
    const audioContext = new FakeAudioContext(mediaStream);
    const pcmStream = createTabAudioPcmStream({
      audioContext: audioContext as unknown as AudioContext,
      channelCount: 1,
      closeAudioContextOnClose: true,
      sampleFormat: "s16le",
      sampleRate: 48_000,
      startDelayMs: 0,
    });

    pcmStream.pushChunk({ data: new Int16Array([0, 1]) });
    await pcmStream.close();

    expect(audioContext.createdSources[0]?.stop).toHaveBeenCalledTimes(1);
    expect(audioContext.createdSources[0]?.disconnect).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(audioContext.close).toHaveBeenCalledTimes(1);
    expect(() => pcmStream.pushChunk({ data: new Int16Array([0]) })).toThrow(/closed/);
  });
});

function makeTrack(): MediaStreamTrack {
  return {
    id: "tab-audio-track",
    kind: "audio",
    label: "Meet tab audio",
    enabled: true,
    muted: false,
    readyState: "live",
    stop: vi.fn(),
  } as unknown as MediaStreamTrack;
}
