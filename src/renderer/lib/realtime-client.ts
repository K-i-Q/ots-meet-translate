import {
  buildRealtimeSessionUpdateEvent,
  LOCAL_REALTIME_SESSION_ENDPOINT,
  OPENAI_REALTIME_TRANSLATIONS_URL,
  type RealtimeSessionRequest,
  type RealtimeSessionResponse,
} from "../../shared/realtime";
import type {
  RealtimeClientOptions,
  RealtimeClientStatus,
  RealtimeConnectOptions,
  RealtimeConnection,
} from "./realtime-types";

export interface RemoteAudioTrackDiagnostics {
  track: MediaStreamTrack;
  trackId: string;
  kind: string;
  label: string;
  enabled: boolean;
  muted: boolean;
  readyState: MediaStreamTrackState;
  remoteStreamTrackCount: number;
  eventStreamTrackCount: number;
}

export interface RealtimeWebRtcClientOptions extends RealtimeClientOptions {
  onRemoteAudioTrack?: (diagnostics: RemoteAudioTrackDiagnostics) => void;
}

export class RealtimeWebRtcClient {
  private status: RealtimeClientStatus = "idle";
  private connection: RealtimeConnection | null = null;

  constructor(private readonly options: RealtimeWebRtcClientOptions = {}) {}

  get currentStatus(): RealtimeClientStatus {
    return this.status;
  }

  get currentConnection(): RealtimeConnection | null {
    return this.connection;
  }

  async connect(connectOptions: RealtimeConnectOptions): Promise<RealtimeConnection> {
    if (this.connection) {
      await this.disconnect();
    }

    try {
      this.setStatus("requesting-session");
      const session = await this.requestSession(connectOptions);

      this.setStatus("connecting");
      const peerConnection = new RTCPeerConnection();
      const remoteStream = new MediaStream();
      const dataChannel = peerConnection.createDataChannel("oai-events");

      sendSessionUpdateWhenOpen(dataChannel, stripMicrophoneStream(connectOptions));

      connectOptions.microphoneStream
        .getAudioTracks()
        .forEach((track) => peerConnection.addTrack(track, connectOptions.microphoneStream));
      ensureRemoteAudioReceiver(peerConnection);

      peerConnection.addEventListener("track", (event) => {
        addTrackToRemoteStream(remoteStream, event.track);

        event.streams[0]?.getTracks().forEach((track) => {
          addTrackToRemoteStream(remoteStream, track);
        });

        this.options.onRemoteStream?.(remoteStream);

        if (event.track.kind === "audio") {
          this.options.onRemoteAudioTrack?.(
            buildRemoteAudioTrackDiagnostics(event.track, remoteStream, event.streams),
          );
        }
      });

      peerConnection.addEventListener("connectionstatechange", () => {
        if (peerConnection.connectionState === "connected") {
          this.setStatus("connected");
        }

        if (["failed", "disconnected"].includes(peerConnection.connectionState)) {
          this.reportError(new Error(`Realtime peer connection ${peerConnection.connectionState}.`));
        }
      });

      dataChannel.addEventListener("message", (event) => {
        this.options.onEvent?.(parseDataChannelEvent(event.data));
      });

      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);

      const sdpResponse = await fetch(
        this.options.translationEndpoint || OPENAI_REALTIME_TRANSLATIONS_URL,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.clientSecret}`,
            "Content-Type": "application/sdp",
          },
          body: offer.sdp,
        },
      );

      if (!sdpResponse.ok) {
        const responseText = await sdpResponse.text();
        const suffix = responseText ? `: ${responseText}` : "";
        throw new Error(`OpenAI Realtime translation failed with ${sdpResponse.status}${suffix}`);
      }

      await peerConnection.setRemoteDescription({
        type: "answer",
        sdp: await sdpResponse.text(),
      });

      this.connection = {
        peerConnection,
        dataChannel,
        session,
        remoteStream,
      };

      return this.connection;
    } catch (error) {
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      this.reportError(normalizedError);
      await this.disconnect();
      throw normalizedError;
    }
  }

  async disconnect(): Promise<void> {
    if (!this.connection) {
      this.setStatus("closed");
      return;
    }

    this.setStatus("closing");
    this.connection.dataChannel.close();
    this.connection.peerConnection.getSenders().forEach((sender) => sender.track?.stop());
    this.connection.peerConnection.close();
    this.connection = null;
    this.setStatus("closed");
  }

  private async requestSession(
    request: Omit<RealtimeConnectOptions, "microphoneStream">,
  ): Promise<RealtimeSessionResponse> {
    const response = await fetch(this.options.sessionEndpoint || LOCAL_REALTIME_SESSION_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(stripMicrophoneStream(request)),
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || `Realtime session request failed with ${response.status}.`);
    }

    return payload as RealtimeSessionResponse;
  }

  private setStatus(status: RealtimeClientStatus): void {
    this.status = status;
    this.options.onStatusChange?.(status);
  }

  private reportError(error: Error): void {
    this.setStatus("error");
    this.options.onError?.(error);
  }
}

function stripMicrophoneStream(
  request: Omit<RealtimeConnectOptions, "microphoneStream">,
): RealtimeSessionRequest {
  return {
    voice: request.voice,
    sourceLanguage: request.sourceLanguage,
    targetLanguage: request.targetLanguage,
    instructions: request.instructions,
  };
}

function sendSessionUpdateWhenOpen(
  dataChannel: RTCDataChannel,
  request: RealtimeSessionRequest,
): void {
  const sendSessionUpdate = () => {
    dataChannel.send(JSON.stringify(buildRealtimeSessionUpdateEvent(request)));
  };

  if (dataChannel.readyState === "open") {
    sendSessionUpdate();
    return;
  }

  dataChannel.addEventListener("open", sendSessionUpdate, { once: true });
}

function parseDataChannelEvent(data: unknown): unknown {
  if (typeof data !== "string") {
    return data;
  }

  try {
    return JSON.parse(data);
  } catch {
    return data;
  }
}

function addTrackToRemoteStream(remoteStream: MediaStream, track: MediaStreamTrack): void {
  if (!remoteStream.getTracks().includes(track)) {
    remoteStream.addTrack(track);
  }
}

function ensureRemoteAudioReceiver(peerConnection: RTCPeerConnection): void {
  if (hasReceiveCapableAudioTransceiver(peerConnection)) {
    return;
  }

  peerConnection.addTransceiver?.("audio", { direction: "recvonly" });
}

function hasReceiveCapableAudioTransceiver(peerConnection: RTCPeerConnection): boolean {
  const transceivers = peerConnection.getTransceivers?.() ?? [];

  return transceivers.some((transceiver) => {
    const direction = transceiver.direction;
    const isAudio = transceiver.receiver.track?.kind === "audio";

    return isAudio && (direction === "recvonly" || direction === "sendrecv");
  });
}

function buildRemoteAudioTrackDiagnostics(
  track: MediaStreamTrack,
  remoteStream: MediaStream,
  eventStreams: readonly MediaStream[],
): RemoteAudioTrackDiagnostics {
  return {
    track,
    trackId: track.id,
    kind: track.kind,
    label: track.label,
    enabled: track.enabled,
    muted: track.muted,
    readyState: track.readyState,
    remoteStreamTrackCount: remoteStream.getAudioTracks().length,
    eventStreamTrackCount: eventStreams.reduce(
      (count, stream) => count + stream.getAudioTracks().length,
      0,
    ),
  };
}
