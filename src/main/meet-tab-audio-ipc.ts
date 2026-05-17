import { BrowserWindow, ipcMain } from "electron";

import type {
  MeetTabAudioBridge,
  MeetTabAudioChunk,
  MeetTabAudioConnectionState,
} from "./meet-tab-audio-server";
import {
  MEET_TAB_AUDIO_CHUNK_CHANNEL,
  MEET_TAB_AUDIO_GET_STATE_CHANNEL,
  MEET_TAB_AUDIO_STATE_CHANNEL,
  type MeetTabAudioRendererChunk,
  type MeetTabAudioRendererState,
} from "../shared/meet-tab-audio-ipc";

export interface MeetTabAudioIpcRegistration {
  unregister: () => void;
}

export function registerMeetTabAudioIpc(bridge: MeetTabAudioBridge): MeetTabAudioIpcRegistration {
  ipcMain.handle(MEET_TAB_AUDIO_GET_STATE_CHANNEL, () => bridge.getState());

  const unsubscribe = bridge.subscribe((event) => {
    const state = bridge.getState();
    broadcast(MEET_TAB_AUDIO_STATE_CHANNEL, state);

    if (event.type === "audio") {
      broadcast(MEET_TAB_AUDIO_CHUNK_CHANNEL, serializeChunk(event.chunk));
    }
  });

  return {
    unregister: () => {
      unsubscribe();
      ipcMain.removeHandler(MEET_TAB_AUDIO_GET_STATE_CHANNEL);
    },
  };
}

function broadcast(channel: string, payload: MeetTabAudioRendererState | MeetTabAudioRendererChunk): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed()) {
      window.webContents.send(channel, payload);
    }
  }
}

function serializeChunk(chunk: MeetTabAudioChunk): MeetTabAudioRendererChunk {
  return {
    connectionId: chunk.connectionId,
    data: toArrayBuffer(chunk.data),
    sequence: chunk.sequence,
    timestampMs: chunk.timestampMs,
    receivedAt: chunk.receivedAt,
    sampleRate: chunk.format?.sampleRate,
    channels: chunk.format?.channels,
    sampleFormat: chunk.format?.sampleFormat,
  };
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  const arrayBuffer = new ArrayBuffer(buffer.byteLength);
  new Uint8Array(arrayBuffer).set(buffer);
  return arrayBuffer;
}
