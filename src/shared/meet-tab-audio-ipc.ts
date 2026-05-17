export const MEET_TAB_AUDIO_GET_STATE_CHANNEL = "meet-tab-audio:get-state";
export const MEET_TAB_AUDIO_STATE_CHANNEL = "meet-tab-audio:state";
export const MEET_TAB_AUDIO_CHUNK_CHANNEL = "meet-tab-audio:chunk";

export interface MeetTabAudioRendererFormat {
  mimeType?: string;
  codec?: string;
  sampleRate?: number;
  channels?: number;
  sampleFormat?: string;
}

export interface MeetTabAudioRendererError {
  connectionId?: string;
  code?: string;
  message: string;
  recoverable?: boolean;
  timestampMs?: number;
  receivedAt: number;
}

export interface MeetTabAudioRendererState {
  connected: boolean;
  status: string;
  connectionId?: string;
  extensionId?: string;
  clientSessionId?: string;
  tabId?: number;
  meetingUrl?: string;
  format?: MeetTabAudioRendererFormat;
  connectedAt?: number;
  lastSeenAt?: number;
  lastError?: MeetTabAudioRendererError;
  chunkCount: number;
  totalBytes: number;
  bufferedChunkCount: number;
  bufferedBytes: number;
  droppedChunkCount: number;
}

export interface MeetTabAudioRendererChunk {
  connectionId: string;
  data: ArrayBuffer;
  sequence?: number;
  timestampMs?: number;
  receivedAt: number;
  sampleRate?: number;
  channels?: number;
  sampleFormat?: string;
}
