import { describe, expect, it, vi } from "vitest";

import type { AudioRouteDirection } from "../audio-routing";
import {
  BidirectionalTranslationEngine,
  OUTBOUND_TRANSLATION_DIRECTION,
  RETURN_TRANSLATION_DIRECTION,
  validateBidirectionalTranslationPlan,
  validateReturnPlaybackSinkIsolation,
  type BidirectionalRealtimeClientFactory,
  type BidirectionalTranslationPlan,
  type RealtimeTranslationClient,
} from "../bidirectional-translation-engine";
import type { RealtimeConnectOptions, RealtimeConnection } from "../realtime-types";

class FakeRealtimeClient implements RealtimeTranslationClient {
  readonly connect = vi.fn(async (options: RealtimeConnectOptions) => {
    this.lastConnectOptions = options;
    return makeConnection(makeStream(`${this.direction}-remote`));
  });
  readonly disconnect = vi.fn(async () => undefined);
  lastConnectOptions: RealtimeConnectOptions | null = null;

  constructor(
    readonly direction: AudioRouteDirection,
    readonly callbacks: Parameters<BidirectionalRealtimeClientFactory>[1],
  ) {}
}

describe("bidirectional translation engine", () => {
  it("allows an isolated outbound mic route and return tab-audio route", () => {
    const validation = validateBidirectionalTranslationPlan(makePlan());

    expect(validation.valid).toBe(true);
    expect(validation.errors).toEqual([]);
  });

  it("blocks return playback from using the same sink as the Meet microphone output", () => {
    const validation = validateReturnPlaybackSinkIsolation({
      outboundMeetMicSinkId: "blackhole-out",
      returnPlaybackSinkId: "blackhole-out",
      returnPlaybackLabel: "USB Headset",
    });

    expect(validation.valid).toBe(false);
    expect(validation.errors).toContain(
      "Return playback cannot use the same sink as the virtual Meet microphone output.",
    );
  });

  it("blocks virtual or loopback labels for return playback", () => {
    const validation = validateReturnPlaybackSinkIsolation({
      outboundMeetMicSinkId: "blackhole-out",
      returnPlaybackSinkId: "other-sink",
      returnPlaybackLabel: "OTS Meet Mic",
    });

    expect(validation.valid).toBe(false);
    expect(validation.errors).toContain(
      "Return playback must use local headphones/headset, not a virtual Meet or loopback device.",
    );
  });

  it("blocks shared input streams between outbound and return engines", () => {
    const sharedStream = makeStream("shared");
    const plan = makePlan();
    plan.outbound.source.stream = sharedStream;
    plan.return.source.stream = sharedStream;

    const validation = validateBidirectionalTranslationPlan(plan);

    expect(validation.valid).toBe(false);
    expect(validation.errors).toContain("Outbound and return engines cannot share the same input MediaStream.");
  });

  it("starts separate realtime clients and routes remote streams to their own sinks", async () => {
    const plan = makePlan();
    const clients = new Map<AudioRouteDirection, FakeRealtimeClient>();
    const createRealtimeClient = vi.fn<BidirectionalRealtimeClientFactory>((direction, callbacks) => {
      const client = new FakeRealtimeClient(direction, callbacks);
      clients.set(direction, client);
      return client;
    });
    const routeTranslatedAudio = vi.fn(async () => ({ ok: true }));
    const onRoutingResult = vi.fn();
    const engine = new BidirectionalTranslationEngine({
      createRealtimeClient,
      routeTranslatedAudio,
      onRoutingResult,
    });

    await engine.start(plan);

    const outboundClient = clients.get(OUTBOUND_TRANSLATION_DIRECTION);
    const returnClient = clients.get(RETURN_TRANSLATION_DIRECTION);
    expect(outboundClient?.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        microphoneStream: plan.outbound.source.stream,
        sourceLanguage: "Portuguese",
        targetLanguage: "English",
      }),
    );
    expect(returnClient?.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        microphoneStream: plan.return.source.stream,
        sourceLanguage: "English",
        targetLanguage: "Portuguese",
      }),
    );

    const outboundRemoteStream = makeStream("outbound-remote");
    const returnRemoteStream = makeStream("return-remote");
    outboundClient?.callbacks.onRemoteStream?.(outboundRemoteStream);
    returnClient?.callbacks.onRemoteStream?.(returnRemoteStream);
    await Promise.resolve();
    await Promise.resolve();

    expect(routeTranslatedAudio).toHaveBeenCalledWith(
      plan.outbound.translatedOutput.element,
      outboundRemoteStream,
      "blackhole-out",
      expect.objectContaining({
        direction: OUTBOUND_TRANSLATION_DIRECTION,
        deviceLabel: "BlackHole 2ch",
      }),
    );
    expect(routeTranslatedAudio).toHaveBeenCalledWith(
      plan.return.translatedOutput.element,
      returnRemoteStream,
      "headset-out",
      expect.objectContaining({
        direction: RETURN_TRANSLATION_DIRECTION,
        deviceLabel: "USB Headset",
      }),
    );
    expect(onRoutingResult).toHaveBeenCalledWith(OUTBOUND_TRANSLATION_DIRECTION, { ok: true });
    expect(onRoutingResult).toHaveBeenCalledWith(RETURN_TRANSLATION_DIRECTION, { ok: true });
  });

  it("refuses unsafe plans before creating realtime clients", async () => {
    const plan = makePlan();
    plan.return.translatedOutput.sinkId = "blackhole-out";
    const createRealtimeClient = vi.fn<BidirectionalRealtimeClientFactory>();
    const engine = new BidirectionalTranslationEngine({ createRealtimeClient });

    await expect(engine.start(plan)).rejects.toThrow(/same sink/);
    expect(createRealtimeClient).not.toHaveBeenCalled();
  });
});

function makePlan(): BidirectionalTranslationPlan {
  return {
    outbound: {
      source: {
        kind: "local-microphone",
        id: "real-mic",
        label: "USB Microphone",
        stream: makeStream("real-mic-stream"),
      },
      translatedOutput: {
        kind: "virtual-meet-mic",
        sinkId: "blackhole-out",
        label: "BlackHole 2ch",
        element: makeAudioElement("outbound-audio"),
      },
      sourceLanguage: "Portuguese",
      targetLanguage: "English",
    },
    return: {
      source: {
        kind: "meet-tab-audio",
        id: "meet-tab-capture",
        label: "Meet tab capture bridge",
        stream: makeStream("meet-tab-stream"),
      },
      translatedOutput: {
        kind: "local-headphones",
        sinkId: "headset-out",
        label: "USB Headset",
        element: makeAudioElement("return-audio"),
      },
      sourceLanguage: "English",
      targetLanguage: "Portuguese",
    },
  };
}

function makeStream(id: string): MediaStream {
  return {
    id,
    getTracks: () => [],
    getAudioTracks: () => [],
  } as unknown as MediaStream;
}

function makeAudioElement(id: string): HTMLAudioElement {
  return { id } as unknown as HTMLAudioElement;
}

function makeConnection(remoteStream: MediaStream): RealtimeConnection {
  return {
    peerConnection: {} as RTCPeerConnection,
    dataChannel: {} as RTCDataChannel,
    session: {
      clientSecret: "secret",
      expiresAt: Date.now() + 60_000,
      model: "gpt-realtime-translate",
    },
    remoteStream,
  };
}
