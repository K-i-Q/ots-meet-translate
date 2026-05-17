import { LOCAL_REALTIME_API_HOST } from "./realtime";

export const MEET_TAB_AUDIO_PROTOCOL_VERSION = 1;

export const LOCAL_MEET_TAB_AUDIO_PORT = 45433;
export const LOCAL_MEET_TAB_AUDIO_WS_PATH = "/meet-tab-audio";
export const LOCAL_MEET_TAB_AUDIO_HEALTH_PATH = "/meet-tab-audio/health";
export const LOCAL_MEET_TAB_AUDIO_CONTROL_PATH = "/meet-tab-audio/control";
export const LOCAL_MEET_TAB_AUDIO_CHUNKS_PATH = "/meet-tab-audio/chunks";
export const LEGACY_MEET_TAB_AUDIO_WS_PATH = "/api/meet-tab-audio/ws";

export const LOCAL_MEET_TAB_AUDIO_WS_ENDPOINT =
  `ws://${LOCAL_REALTIME_API_HOST}:${LOCAL_MEET_TAB_AUDIO_PORT}${LOCAL_MEET_TAB_AUDIO_WS_PATH}`;
export const LOCAL_MEET_TAB_AUDIO_HEALTH_ENDPOINT =
  `http://${LOCAL_REALTIME_API_HOST}:${LOCAL_MEET_TAB_AUDIO_PORT}${LOCAL_MEET_TAB_AUDIO_HEALTH_PATH}`;
export const LOCAL_MEET_TAB_AUDIO_CONTROL_ENDPOINT =
  `http://${LOCAL_REALTIME_API_HOST}:${LOCAL_MEET_TAB_AUDIO_PORT}${LOCAL_MEET_TAB_AUDIO_CONTROL_PATH}`;
export const LOCAL_MEET_TAB_AUDIO_CHUNKS_ENDPOINT =
  `http://${LOCAL_REALTIME_API_HOST}:${LOCAL_MEET_TAB_AUDIO_PORT}${LOCAL_MEET_TAB_AUDIO_CHUNKS_PATH}`;

export const DEFAULT_MEET_TAB_AUDIO_SAMPLE_RATE = 48_000;
export const DEFAULT_MEET_TAB_AUDIO_CHANNEL_COUNT = 1;
export const DEFAULT_MEET_TAB_AUDIO_CHUNK_DURATION_MS = 20;

export type MeetTabAudioFlowId = "outbound-pt-en" | "meet-tab-en-pt";

export type MeetTabAudioBridgeRole = "chrome-extension" | "electron-app";

export type MeetTabAudioConnectionState =
  | "idle"
  | "connecting"
  | "handshaking"
  | "ready"
  | "streaming"
  | "paused"
  | "stopping"
  | "stopped"
  | "closed"
  | "error";

export type MeetTabAudioCaptureState =
  | "idle"
  | "requesting-permission"
  | "capturing"
  | "muted"
  | "ended"
  | "denied"
  | "error";

export type MeetTabAudioTranslationState =
  | "idle"
  | "requesting-session"
  | "connecting"
  | "connected"
  | "translating"
  | "closing"
  | "closed"
  | "error";

export type MeetTabAudioPlaybackState =
  | "idle"
  | "routing"
  | "playing-local"
  | "muted"
  | "stopped"
  | "error";

export type MeetTabAudioControlAction = "start" | "stop" | "pause" | "resume";

export type MeetTabAudioEncoding = "pcm_s16le" | "pcm_f32le";

export type MeetTabAudioPayloadEncoding = "base64" | "binary-frame";

export type MeetTabAudioChannelLayout = "mono" | "stereo";

export type MeetTabAudioErrorCode =
  | "unsupported-protocol"
  | "unauthorized-extension"
  | "invalid-handshake"
  | "capture-permission-denied"
  | "capture-not-available"
  | "capture-ended"
  | "audio-format-unsupported"
  | "audio-chunk-invalid"
  | "bridge-disconnected"
  | "realtime-session-failed"
  | "local-playback-route-unsafe"
  | "internal-error";

export interface MeetTabAudioFormat {
  sampleRate: number;
  channelCount: number;
  channelLayout: MeetTabAudioChannelLayout;
  encoding: MeetTabAudioEncoding;
  chunkDurationMs?: number;
}

export interface MeetTabAudioTabInfo {
  tabId?: number;
  windowId?: number;
  url?: string;
  title?: string;
  origin?: string;
}

export interface MeetTabAudioExtensionInfo {
  extensionId?: string;
  extensionVersion?: string;
  browserName?: string;
  browserVersion?: string;
}

export interface MeetTabAudioAppInfo {
  appName: "ots-meet-translate";
  appVersion?: string;
}

export interface MeetTabAudioCaptureMetadata {
  source: "google-meet-tab";
  format: MeetTabAudioFormat;
  tab?: MeetTabAudioTabInfo;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
}

export interface MeetTabAudioBridgeState {
  connection: MeetTabAudioConnectionState;
  capture: MeetTabAudioCaptureState;
  translation: MeetTabAudioTranslationState;
  playback: MeetTabAudioPlaybackState;
}

export interface MeetTabAudioStreamStats {
  chunksReceived: number;
  chunksDropped: number;
  bytesReceived: number;
  lastSequence?: number;
  jitterMs?: number;
  bufferedMs?: number;
  rms?: number;
  peak?: number;
}

export interface MeetTabAudioErrorPayload {
  code: MeetTabAudioErrorCode;
  message: string;
  recoverable: boolean;
  details?: Record<string, unknown>;
}

export interface MeetTabAudioMessageBase<Type extends string> {
  type: Type;
  protocolVersion: typeof MEET_TAB_AUDIO_PROTOCOL_VERSION;
  sessionId: string;
  sentAt: number;
}

export interface MeetTabAudioHandshakeRequestMessage
  extends MeetTabAudioMessageBase<"meet-tab-audio.handshake.request"> {
  role: "chrome-extension";
  extension: MeetTabAudioExtensionInfo;
  capture: MeetTabAudioCaptureMetadata;
  supportedFormats: MeetTabAudioFormat[];
}

export interface MeetTabAudioHandshakeAcceptedMessage
  extends MeetTabAudioMessageBase<"meet-tab-audio.handshake.accepted"> {
  role: "electron-app";
  app: MeetTabAudioAppInfo;
  acceptedFormat: MeetTabAudioFormat;
  flowId: "meet-tab-en-pt";
}

export interface MeetTabAudioHandshakeRejectedMessage
  extends MeetTabAudioMessageBase<"meet-tab-audio.handshake.rejected"> {
  role: "electron-app";
  error: MeetTabAudioErrorPayload;
}

export interface MeetTabAudioControlMessage
  extends MeetTabAudioMessageBase<"meet-tab-audio.control"> {
  role: MeetTabAudioBridgeRole;
  controlId: string;
  action: MeetTabAudioControlAction;
  requestedFormat?: MeetTabAudioFormat;
  reason?: string;
}

export interface MeetTabAudioControlAckMessage
  extends MeetTabAudioMessageBase<"meet-tab-audio.control.ack"> {
  role: MeetTabAudioBridgeRole;
  controlId: string;
  action: MeetTabAudioControlAction;
  accepted: boolean;
  state: MeetTabAudioBridgeState;
  error?: MeetTabAudioErrorPayload;
}

export interface MeetTabAudioChunkPayload {
  encoding: MeetTabAudioPayloadEncoding;
  data?: string;
  byteLength: number;
  binaryFrameId?: string;
}

export interface MeetTabAudioChunkMessage
  extends MeetTabAudioMessageBase<"meet-tab-audio.chunk"> {
  role: "chrome-extension";
  streamId: string;
  sequence: number;
  capturedAt: number;
  durationMs: number;
  format: MeetTabAudioFormat;
  payload: MeetTabAudioChunkPayload;
}

export interface MeetTabAudioStatusMessage
  extends MeetTabAudioMessageBase<"meet-tab-audio.status"> {
  role: MeetTabAudioBridgeRole;
  state: MeetTabAudioBridgeState;
  stats?: MeetTabAudioStreamStats;
  message?: string;
}

export interface MeetTabAudioErrorMessage
  extends MeetTabAudioMessageBase<"meet-tab-audio.error"> {
  role: MeetTabAudioBridgeRole;
  error: MeetTabAudioErrorPayload;
  state?: MeetTabAudioBridgeState;
}

export interface MeetTabAudioHeartbeatMessage
  extends MeetTabAudioMessageBase<"meet-tab-audio.heartbeat"> {
  role: MeetTabAudioBridgeRole;
  connection: MeetTabAudioConnectionState;
}

export type MeetTabAudioExtensionToAppMessage =
  | MeetTabAudioHandshakeRequestMessage
  | MeetTabAudioControlAckMessage
  | MeetTabAudioChunkMessage
  | MeetTabAudioStatusMessage
  | MeetTabAudioErrorMessage
  | MeetTabAudioHeartbeatMessage;

export type MeetTabAudioAppToExtensionMessage =
  | MeetTabAudioHandshakeAcceptedMessage
  | MeetTabAudioHandshakeRejectedMessage
  | MeetTabAudioControlMessage
  | MeetTabAudioStatusMessage
  | MeetTabAudioErrorMessage
  | MeetTabAudioHeartbeatMessage;

export type MeetTabAudioBridgeMessage =
  | MeetTabAudioExtensionToAppMessage
  | MeetTabAudioAppToExtensionMessage;
