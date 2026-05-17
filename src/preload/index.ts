import { contextBridge, ipcRenderer } from "electron";

import {
  MEET_TAB_AUDIO_CHUNK_CHANNEL,
  MEET_TAB_AUDIO_GET_STATE_CHANNEL,
  MEET_TAB_AUDIO_STATE_CHANNEL,
  type MeetTabAudioRendererChunk,
  type MeetTabAudioRendererState,
} from "../shared/meet-tab-audio-ipc";

export type { MeetTabAudioRendererChunk, MeetTabAudioRendererState };

type Unsubscribe = () => void;

const bridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  },
  ping: () => "pong",
  meetTabAudio: {
    getState: () =>
      ipcRenderer.invoke(MEET_TAB_AUDIO_GET_STATE_CHANNEL) as Promise<MeetTabAudioRendererState>,
    onStateChange: (listener: (state: MeetTabAudioRendererState) => void): Unsubscribe => {
      const handler = (_event: Electron.IpcRendererEvent, state: MeetTabAudioRendererState) => {
        listener(state);
      };

      ipcRenderer.on(MEET_TAB_AUDIO_STATE_CHANNEL, handler);
      return () => {
        ipcRenderer.off(MEET_TAB_AUDIO_STATE_CHANNEL, handler);
      };
    },
    onChunk: (listener: (chunk: MeetTabAudioRendererChunk) => void): Unsubscribe => {
      const handler = (_event: Electron.IpcRendererEvent, chunk: MeetTabAudioRendererChunk) => {
        listener(chunk);
      };

      ipcRenderer.on(MEET_TAB_AUDIO_CHUNK_CHANNEL, handler);
      return () => {
        ipcRenderer.off(MEET_TAB_AUDIO_CHUNK_CHANNEL, handler);
      };
    },
  },
} as const;

contextBridge.exposeInMainWorld("otsMeetTranslate", bridge);

export type OtsMeetTranslateBridge = typeof bridge;
