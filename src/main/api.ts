import { startRealtimeApiServer } from "./server";
import { registerMeetTabAudioIpc, type MeetTabAudioIpcRegistration } from "./meet-tab-audio-ipc";
import { startMeetTabAudioServer, type StartedMeetTabAudioServer } from "./meet-tab-audio-server";

export interface LocalApiServer {
  meetTabAudio: StartedMeetTabAudioServer;
  meetTabAudioIpc: MeetTabAudioIpcRegistration;
  close: () => Promise<void>;
}

export async function startLocalApi(): Promise<LocalApiServer> {
  const realtimeApi = await startRealtimeApiServer();

  try {
    const meetTabAudio = await startMeetTabAudioServer();

    let meetTabAudioIpc: MeetTabAudioIpcRegistration;
    try {
      meetTabAudioIpc = registerMeetTabAudioIpc(meetTabAudio.bridge);
    } catch (error) {
      await meetTabAudio.close();
      throw error;
    }

    return {
      meetTabAudio,
      meetTabAudioIpc,
      close: async () => {
        meetTabAudioIpc.unregister();
        await Promise.all([meetTabAudio.close(), realtimeApi.close()]);
      },
    };
  } catch (error) {
    await realtimeApi.close();
    throw error;
  }
}
