import { afterEach, describe, expect, it, vi } from "vitest";

import { buildTranslationInstructions } from "../../../shared/realtime";
import { RealtimeWebRtcClient } from "../realtime-client";

interface FakeTrack {
  id: string;
  kind: string;
  label: string;
  enabled: boolean;
  muted: boolean;
  readyState: MediaStreamTrackState;
  stop: ReturnType<typeof vi.fn>;
}

class FakeMediaStream {
  private readonly tracks: MediaStreamTrack[] = [];

  constructor(tracks: MediaStreamTrack[] = []) {
    this.tracks = [...tracks];
  }

  addTrack(track: MediaStreamTrack): void {
    this.tracks.push(track);
  }

  getTracks(): MediaStreamTrack[] {
    return [...this.tracks];
  }

  getAudioTracks(): MediaStreamTrack[] {
    return this.tracks.filter((track) => track.kind === "audio");
  }
}

class FakeDataChannel {
  readonly close = vi.fn();
  readonly send = vi.fn();
  readyState: RTCDataChannelState = "connecting";
  private readonly listeners = new Map<string, Array<(event: Event | MessageEvent) => void>>();

  addEventListener(type: string, listener: (event: Event | MessageEvent) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  dispatchOpen(): void {
    this.readyState = "open";
    this.listeners.get("open")?.forEach((listener) => listener(new Event("open")));
  }
}

class FakePeerConnection {
  readonly addTrack = vi.fn();
  readonly addTransceiver = vi.fn((kind: string, init: RTCRtpTransceiverInit) => {
    this.transceivers.push(makeTransceiver(kind, init.direction ?? "sendrecv"));
  });
  readonly close = vi.fn();
  readonly dataChannel = new FakeDataChannel();
  readonly createDataChannel = vi.fn(() => this.dataChannel);
  readonly createOffer = vi.fn(async () => ({ type: "offer", sdp: "offer-sdp" }) as RTCSessionDescriptionInit);
  readonly getSenders = vi.fn(() => []);
  readonly getTransceivers = vi.fn(() => this.transceivers);
  readonly setLocalDescription = vi.fn(async () => undefined);
  readonly setRemoteDescription = vi.fn(async () => undefined);

  connectionState: RTCPeerConnectionState = "new";
  transceivers: RTCRtpTransceiver[] = [];
  private readonly listeners = new Map<string, Array<(event: RTCTrackEvent) => void>>();

  addEventListener(type: string, listener: (event: RTCTrackEvent) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  dispatchTrack(event: RTCTrackEvent): void {
    this.listeners.get("track")?.forEach((listener) => listener(event));
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Realtime renderer defaults", () => {
  it("builds language-specific translation instructions", () => {
    expect(
      buildTranslationInstructions({
        sourceLanguage: "Portuguese",
        targetLanguage: "English",
      }),
    ).toContain("Only speak the English translation");
  });

  it("adds a recvonly audio transceiver when no receive-capable audio transceiver exists", async () => {
    const peerConnection = setupRealtimeEnvironment();
    const client = new RealtimeWebRtcClient({ sessionEndpoint: "/session" });

    await client.connect({
      microphoneStream: new FakeMediaStream([makeTrack("local-audio")]) as unknown as MediaStream,
      sourceLanguage: "Portuguese",
      targetLanguage: "English",
    });

    expect(peerConnection.addTransceiver).toHaveBeenCalledWith("audio", { direction: "recvonly" });
    expect(peerConnection.createOffer).toHaveBeenCalled();
  });

  it("does not add a duplicate recvonly transceiver when local audio is already sendrecv", async () => {
    const peerConnection = setupRealtimeEnvironment();
    peerConnection.addTrack.mockImplementation((track: MediaStreamTrack) => {
      peerConnection.transceivers.push(makeTransceiver(track.kind, "sendrecv"));
    });
    const client = new RealtimeWebRtcClient({ sessionEndpoint: "/session" });

    await client.connect({
      microphoneStream: new FakeMediaStream([makeTrack("local-audio")]) as unknown as MediaStream,
      sourceLanguage: "Portuguese",
      targetLanguage: "English",
    });

    expect(peerConnection.addTransceiver).not.toHaveBeenCalled();
  });

  it("sends the translation session update after the data channel opens", async () => {
    const peerConnection = setupRealtimeEnvironment();
    const client = new RealtimeWebRtcClient({ sessionEndpoint: "/session" });

    await client.connect({
      microphoneStream: new FakeMediaStream([makeTrack("local-audio")]) as unknown as MediaStream,
      sourceLanguage: "Portuguese",
      targetLanguage: "English",
    });

    peerConnection.dataChannel.dispatchOpen();

    expect(peerConnection.dataChannel.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "session.update",
        session: {
          audio: {
            output: {
              language: "en",
            },
          },
        },
      }),
    );
  });

  it("always captures event.track and reports audio track diagnostics", async () => {
    const peerConnection = setupRealtimeEnvironment();
    const onRemoteStream = vi.fn();
    const onRemoteAudioTrack = vi.fn();
    const client = new RealtimeWebRtcClient({
      sessionEndpoint: "/session",
      onRemoteStream,
      onRemoteAudioTrack,
    });

    const connection = await client.connect({
      microphoneStream: new FakeMediaStream([makeTrack("local-audio")]) as unknown as MediaStream,
      sourceLanguage: "English",
      targetLanguage: "Portuguese",
    });

    const eventTrack = makeTrack("remote-audio", "audio", "translated output");
    const streamTrack = makeTrack("remote-stream-audio");
    peerConnection.dispatchTrack({
      track: eventTrack,
      streams: [new FakeMediaStream([streamTrack]) as unknown as MediaStream],
    } as unknown as RTCTrackEvent);

    expect(connection.remoteStream.getTracks()).toEqual([eventTrack, streamTrack]);
    expect(onRemoteStream).toHaveBeenCalledWith(connection.remoteStream);
    expect(onRemoteAudioTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        track: eventTrack,
        trackId: "remote-audio",
        kind: "audio",
        label: "translated output",
        remoteStreamTrackCount: 2,
        eventStreamTrackCount: 1,
      }),
    );
  });
});

function setupRealtimeEnvironment(): FakePeerConnection {
  const peerConnection = new FakePeerConnection();

  vi.stubGlobal("MediaStream", FakeMediaStream);
  vi.stubGlobal("RTCPeerConnection", vi.fn(() => peerConnection));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url === "/session") {
        return {
          ok: true,
          json: async () => ({
            clientSecret: "secret",
            expiresAt: Date.now() + 60_000,
            model: "gpt-realtime-translate",
          }),
        } as Response;
      }

      return {
        ok: true,
        text: async () => "answer-sdp",
      } as Response;
    }),
  );

  return peerConnection;
}

function makeTrack(
  id: string,
  kind = "audio",
  label = id,
): MediaStreamTrack {
  return {
    id,
    kind,
    label,
    enabled: true,
    muted: false,
    readyState: "live",
    stop: vi.fn(),
  } as FakeTrack as unknown as MediaStreamTrack;
}

function makeTransceiver(kind: string, direction: RTCRtpTransceiverDirection): RTCRtpTransceiver {
  return {
    direction,
    receiver: {
      track: makeTrack(`${kind}-receiver`, kind),
    },
  } as RTCRtpTransceiver;
}
