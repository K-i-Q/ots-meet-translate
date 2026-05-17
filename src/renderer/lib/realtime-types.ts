import type { RealtimeSessionRequest, RealtimeSessionResponse } from "../../shared/realtime";

export type RealtimeClientStatus =
  | "idle"
  | "requesting-session"
  | "connecting"
  | "connected"
  | "closing"
  | "closed"
  | "error";

export interface RealtimeClientCallbacks {
  onStatusChange?: (status: RealtimeClientStatus) => void;
  onError?: (error: Error) => void;
  onRemoteStream?: (stream: MediaStream) => void;
  onEvent?: (event: unknown) => void;
}

export interface RealtimeClientOptions extends RealtimeClientCallbacks {
  sessionEndpoint?: string;
  translationEndpoint?: string;
}

export interface RealtimeConnectOptions extends RealtimeSessionRequest {
  microphoneStream: MediaStream;
}

export interface RealtimeConnection {
  peerConnection: RTCPeerConnection;
  dataChannel: RTCDataChannel;
  session: RealtimeSessionResponse;
  remoteStream: MediaStream;
}
