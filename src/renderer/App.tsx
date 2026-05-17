import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type AudioDeviceOption,
  type AudioDeviceList,
  BUILT_IN_SPEAKER_PATTERN,
  captureMicrophone,
  chooseLocalMicrophoneDeviceId,
  chooseLocalOutputDeviceId,
  chooseInitialOutputDeviceId,
  DEFAULT_SOURCE_LANGUAGE,
  DEFAULT_TARGET_LANGUAGE,
  describeDeviceForLog,
  listAudioDevices,
  requestMicrophoneLabels,
  validateOutboundDeviceRoute,
  VIRTUAL_AUDIO_DEVICE_PATTERN,
} from "./lib/audio-devices";
import {
  attachTranslatedAudioStream,
  detachAudioElement,
  playOutputTestTone,
  stopMediaStream,
  supportsOutputRouting,
} from "./lib/audio-routing";
import {
  createTabAudioPcmStream,
  type PcmSampleFormat,
  type TabAudioPcmStream,
} from "./lib/tab-audio-stream";
import { validateReturnPlaybackSinkIsolation } from "./lib/bidirectional-translation-engine";
import { RealtimeWebRtcClient } from "./lib/realtime-client";
import type { RealtimeClientStatus } from "./lib/realtime-types";
import type { AudioRoutingState, ConnectionState } from "./lib/status-copy";
import type {
  MeetTabAudioRendererChunk,
  MeetTabAudioRendererState,
} from "../shared/meet-tab-audio-ipc";
import {
  LOCAL_MEET_TAB_AUDIO_CHUNKS_ENDPOINT,
  LOCAL_MEET_TAB_AUDIO_HEALTH_ENDPOINT,
} from "../shared/meet-tab-audio";

const OUTBOUND_DIRECTION = "outbound-pt-en";
const RETURN_DIRECTION = "return-en-pt";
type StopLevelMonitor = () => void;
const MAX_TRANSCRIPT_ENTRIES = 20;
const MAX_TRANSCRIPT_CHARS = 600;
const LANGUAGE_OPTIONS = ["Portuguese", "English", "Spanish", "French", "German", "Italian"] as const;
const DEFAULT_TAB_AUDIO_SAMPLE_RATE = 48_000;
const DEFAULT_TAB_AUDIO_CHANNELS = 1;
const DEFAULT_TAB_AUDIO_START_DELAY_MS = 40;
const MEET_TAB_AUDIO_HTTP_POLL_MS = 500;
const MAX_SEEN_TAB_AUDIO_CHUNKS = 2_048;

type TranscriptField = "original" | "translation";

type TranscriptEntry = {
  id: string;
  time: string;
  original: string;
  translation: string;
};

type MeetTabAudioHttpChunk = Omit<MeetTabAudioRendererChunk, "data"> & {
  dataBase64: string;
  format?: MeetTabAudioRendererState["format"];
};

type MeetTabAudioChunksResponse = {
  ok?: boolean;
  state?: MeetTabAudioRendererState;
  chunks?: MeetTabAudioHttpChunk[];
};

type MeetTabAudioHealthResponse = {
  ok?: boolean;
  state?: MeetTabAudioRendererState;
};

type DirectionConfig = {
  sourceLanguage: string;
  targetLanguage: string;
  routeLabel: string;
  invalidOutputWarning: string;
};

const OUTBOUND_CONFIG: DirectionConfig = {
  sourceLanguage: DEFAULT_SOURCE_LANGUAGE,
  targetLanguage: DEFAULT_TARGET_LANGUAGE,
  routeLabel: "BlackHole/virtual Meet microphone",
  invalidOutputWarning:
    "Outbound translated audio is stopped. Choose BlackHole or another virtual Meet microphone output so it is not heard locally.",
};

const RETURN_CONFIG: DirectionConfig = {
  sourceLanguage: "English",
  targetLanguage: "Portuguese",
  routeLabel: "Chrome Meet tab capture",
  invalidOutputWarning:
    "Return Portuguese is stopped. Choose a physical headset or headphones so it is not sent to BlackHole or Meet.",
};

function createInitialMeetTabAudioState(): MeetTabAudioRendererState {
  return {
    connected: false,
    status: "idle",
    chunkCount: 0,
    totalBytes: 0,
    bufferedChunkCount: 0,
    bufferedBytes: 0,
    droppedChunkCount: 0,
  };
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toConnectionState(status: RealtimeClientStatus): ConnectionState {
  if (status === "requesting-session") {
    return "requesting-session";
  }

  if (status === "connecting") {
    return "connecting";
  }

  if (status === "connected") {
    return "connected";
  }

  if (status === "closing") {
    return "stopping";
  }

  if (status === "error") {
    return "error";
  }

  return "idle";
}

function startAudioLevelMonitor(
  stream: MediaStream,
  onLevel: (level: number) => void,
): StopLevelMonitor {
  const audioContext = new AudioContext();
  const source = audioContext.createMediaStreamSource(stream);
  const analyser = audioContext.createAnalyser();
  const data = new Uint8Array(analyser.fftSize);
  let frame = 0;

  source.connect(analyser);

  const readLevel = () => {
    analyser.getByteTimeDomainData(data);

    let sum = 0;
    for (const sample of data) {
      const centered = sample - 128;
      sum += centered * centered;
    }

    const rms = Math.sqrt(sum / data.length) / 128;
    onLevel(Math.round(Math.min(1, rms * 8) * 100));
    frame = window.setTimeout(readLevel, 150);
  };

  readLevel();

  return () => {
    window.clearTimeout(frame);
    source.disconnect();
    void audioContext.close();
  };
}

function setStreamAudioEnabled(stream: MediaStream | null, enabled: boolean): void {
  stream?.getAudioTracks().forEach((track) => {
    track.enabled = enabled;
  });
}

function deviceLabel(device: AudioDeviceOption | null, fallback: string): string {
  return device?.label?.trim() || fallback;
}

function isVirtualMeetOutput(device: AudioDeviceOption | null): boolean {
  return Boolean(device?.label && VIRTUAL_AUDIO_DEVICE_PATTERN.test(device.label));
}

function validateOutboundOutput(device: AudioDeviceOption | null): string {
  if (!device?.deviceId) {
    return "Select BlackHole or another virtual Meet microphone output before starting outbound translation.";
  }

  return isVirtualMeetOutput(device) ? "" : OUTBOUND_CONFIG.invalidOutputWarning;
}

function validateReturnOutput(device: AudioDeviceOption | null): string {
  if (!device?.deviceId) {
    return "Select your physical headset or headphones before starting return translation.";
  }

  if (device.isDefault || device.deviceId === "default") {
    return "Return Portuguese cannot use the system default output. Select your headset or headphones explicitly.";
  }

  if (BUILT_IN_SPEAKER_PATTERN.test(device.label)) {
    return "Guaranteed return requires a headset or headphones. MacBook speakers can leak Portuguese back into the microphone.";
  }

  return isVirtualMeetOutput(device) ? RETURN_CONFIG.invalidOutputWarning : "";
}

function toTabAudioSampleFormat(sampleFormat?: string): PcmSampleFormat {
  return /f32|float/i.test(sampleFormat ?? "") ? "f32le" : "s16le";
}

function tabAudioStatusLabel(state: MeetTabAudioRendererState): string {
  if (state.status === "error") {
    return "Extensão com erro";
  }

  if (state.connected) {
    return state.status === "translating" ? "Retorno traduzindo" : "Extensão conectada";
  }

  return "Aguardando extensão";
}

function tabAudioStatusDetail(state: MeetTabAudioRendererState): string {
  if (state.lastError?.message) {
    return state.lastError.message;
  }

  if (state.status === "translating") {
    return "Meet em 0%, português tocando localmente";
  }

  if (state.connected) {
    return "Retorno roda dentro da extensão Chrome";
  }

  return "Clique na extensão em uma aba do Google Meet";
}

function decodeBase64ToArrayBuffer(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes.buffer;
}

function toRendererChunk(chunk: MeetTabAudioHttpChunk): MeetTabAudioRendererChunk {
  const { dataBase64, format, ...rest } = chunk;

  return {
    ...rest,
    data: decodeBase64ToArrayBuffer(dataBase64),
    sampleRate: chunk.sampleRate ?? format?.sampleRate,
    channels: chunk.channels ?? format?.channels,
    sampleFormat: chunk.sampleFormat ?? format?.sampleFormat,
  };
}

function getTabAudioChunkKey(chunk: MeetTabAudioRendererChunk): string {
  return [
    chunk.connectionId,
    chunk.sequence ?? "no-sequence",
    chunk.timestampMs ?? "no-timestamp",
    chunk.receivedAt,
  ].join(":");
}

function rememberTabAudioChunk(seenChunks: Set<string>, chunk: MeetTabAudioRendererChunk): boolean {
  const key = getTabAudioChunkKey(chunk);
  if (seenChunks.has(key)) {
    return false;
  }

  seenChunks.add(key);
  if (seenChunks.size > MAX_SEEN_TAB_AUDIO_CHUNKS) {
    const [oldest] = seenChunks;
    if (oldest) {
      seenChunks.delete(oldest);
    }
  }

  return true;
}

export default function App() {
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const incomingAudioElementRef = useRef<HTMLAudioElement | null>(null);
  const outboundOriginalAudioElementRef = useRef<HTMLAudioElement | null>(null);
  const incomingOriginalAudioElementRef = useRef<HTMLAudioElement | null>(null);
  const microphoneStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const incomingInputStreamRef = useRef<MediaStream | null>(null);
  const incomingRemoteStreamRef = useRef<MediaStream | null>(null);
  const meetTabAudioStateRef = useRef<MeetTabAudioRendererState>(createInitialMeetTabAudioState());
  const seenTabAudioChunksRef = useRef<Set<string>>(new Set());
  const lastPolledTabAudioChunkAtRef = useRef(0);
  const tabAudioPcmStreamRef = useRef<TabAudioPcmStream | null>(null);
  const realtimeClientRef = useRef<RealtimeWebRtcClient | null>(null);
  const incomingRealtimeClientRef = useRef<RealtimeWebRtcClient | null>(null);
  const stopMicrophoneLevelRef = useRef<StopLevelMonitor | null>(null);
  const stopTranslatedLevelRef = useRef<StopLevelMonitor | null>(null);
  const stopIncomingInputLevelRef = useRef<StopLevelMonitor | null>(null);
  const stopIncomingTranslatedLevelRef = useRef<StopLevelMonitor | null>(null);

  const [devices, setDevices] = useState<AudioDeviceList>({ inputs: [], outputs: [] });
  const [selectedInputId, setSelectedInputId] = useState("");
  const [selectedOutputId, setSelectedOutputId] = useState("");
  const [sourceLanguage, setSourceLanguage] = useState(OUTBOUND_CONFIG.sourceLanguage);
  const [targetLanguage, setTargetLanguage] = useState(OUTBOUND_CONFIG.targetLanguage);
  const [incomingOutputId, setIncomingOutputId] = useState("");
  const [mixOriginalMicrophoneToMeet, setMixOriginalMicrophoneToMeet] = useState(true);
  const [playOriginalMeetAudioLocally, setPlayOriginalMeetAudioLocally] = useState(true);
  const [connectionState, setConnectionState] = useState<ConnectionState>("idle");
  const [incomingConnectionState, setIncomingConnectionState] = useState<ConnectionState>("idle");
  const [routingState, setRoutingState] = useState<AudioRoutingState>("unknown");
  const [incomingRoutingState, setIncomingRoutingState] = useState<AudioRoutingState>("unknown");
  const [routingWarning, setRoutingWarning] = useState("");
  const [incomingRoutingWarning, setIncomingRoutingWarning] = useState("");
  const [originalMixWarning, setOriginalMixWarning] = useState("");
  const [incomingOriginalWarning, setIncomingOriginalWarning] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [incomingErrorMessage, setIncomingErrorMessage] = useState("");
  const [clientStatus, setClientStatus] = useState("");
  const [incomingClientStatus, setIncomingClientStatus] = useState("");
  const [outputTestStatus, setOutputTestStatus] = useState("");
  const [microphoneLevel, setMicrophoneLevel] = useState(0);
  const [translatedLevel, setTranslatedLevel] = useState(0);
  const [incomingInputLevel, setIncomingInputLevel] = useState(0);
  const [incomingTranslatedLevel, setIncomingTranslatedLevel] = useState(0);
  const [lastRealtimeEvent, setLastRealtimeEvent] = useState("");
  const [incomingLastRealtimeEvent, setIncomingLastRealtimeEvent] = useState("");
  const [inputTranscriptPreview, setInputTranscriptPreview] = useState("");
  const [outputTranscriptPreview, setOutputTranscriptPreview] = useState("");
  const [incomingInputTranscriptPreview, setIncomingInputTranscriptPreview] = useState("");
  const [incomingOutputTranscriptPreview, setIncomingOutputTranscriptPreview] = useState("");
  const [isSendingOriginalAudio, setIsSendingOriginalAudio] = useState(false);
  const [isSendingTranslatedAudio, setIsSendingTranslatedAudio] = useState(false);
  const [isPlayingIncomingOriginalAudio, setIsPlayingIncomingOriginalAudio] = useState(false);
  const [isReceivingTranslatedAudio, setIsReceivingTranslatedAudio] = useState(false);
  const [loopGuardStatus, setLoopGuardStatus] = useState("idle");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [outboundTranscriptHistory, setOutboundTranscriptHistory] = useState<TranscriptEntry[]>([]);
  const [incomingTranscriptHistory, setIncomingTranscriptHistory] = useState<TranscriptEntry[]>([]);
  const [meetTabAudioState, setMeetTabAudioState] = useState<MeetTabAudioRendererState>(() =>
    createInitialMeetTabAudioState(),
  );
  const [meetTabAudioWarning, setMeetTabAudioWarning] = useState("");

  const selectedInput = useMemo(
    () => devices.inputs.find((device) => device.deviceId === selectedInputId) ?? null,
    [devices.inputs, selectedInputId],
  );

  const selectedOutput = useMemo(
    () => devices.outputs.find((device) => device.deviceId === selectedOutputId) ?? null,
    [devices.outputs, selectedOutputId],
  );

  const incomingOutput = useMemo(
    () => devices.outputs.find((device) => device.deviceId === incomingOutputId) ?? null,
    [devices.outputs, incomingOutputId],
  );

  const outboundOutputWarning = useMemo(
    () => validateOutboundOutput(selectedOutput),
    [selectedOutput],
  );

  const outboundRouteValidation = useMemo(
    () =>
      validateOutboundDeviceRoute({
        microphoneId: selectedInputId,
        outputDeviceId: selectedOutputId,
        devices,
      }),
    [devices, selectedInputId, selectedOutputId],
  );

  const returnOutputWarning = useMemo(
    () => validateReturnOutput(incomingOutput),
    [incomingOutput],
  );

  const returnSinkValidation = useMemo(
    () =>
      validateReturnPlaybackSinkIsolation({
        outboundMeetMicSinkId: selectedOutputId,
        returnPlaybackSinkId: incomingOutputId,
        returnPlaybackLabel: incomingOutput?.label,
      }),
    [incomingOutput, incomingOutputId, selectedOutputId],
  );

  const returnSinkValidationMessage = returnSinkValidation.errors.join(" ");
  const returnSinkValidationWarning = returnSinkValidation.warnings.join(" ");
  const outboundRouteValidationMessage = outboundRouteValidation.errors.join(" ");
  const outboundRouteValidationWarning = outboundRouteValidation.warnings.join(" ");
  const meetTabAudioConnected = meetTabAudioState.connected;
  const meetTabAudioReady = meetTabAudioConnected && meetTabAudioState.status !== "error";
  const extensionReturnActive =
    meetTabAudioReady && !["idle", "stopped", "disconnected"].includes(meetTabAudioState.status);
  const meetTabAudioError =
    meetTabAudioState.status === "error"
      ? meetTabAudioState.lastError?.message || "Extensão Chrome com erro."
      : "";
  const meetTabAudioLabel = tabAudioStatusLabel(meetTabAudioState);
  const meetTabAudioDetail = tabAudioStatusDetail(meetTabAudioState);

  const refreshDevices = useCallback(async () => {
    setErrorMessage("");

    try {
      const nextDevices = await listAudioDevices();

      setDevices(nextDevices);
      setSelectedInputId((current) => chooseLocalMicrophoneDeviceId(nextDevices.inputs, current));
      setSelectedOutputId((current) => chooseInitialOutputDeviceId(nextDevices.outputs, current));
      setIncomingOutputId((current) => chooseLocalOutputDeviceId(nextDevices.outputs, current));
    } catch (error) {
      setConnectionState("error");
      setErrorMessage(getErrorMessage(error));
    }
  }, []);

  const closeTabAudioPcmStream = useCallback(async () => {
    const stream = tabAudioPcmStreamRef.current;
    tabAudioPcmStreamRef.current = null;

    if (stream && incomingInputStreamRef.current === stream.stream) {
      incomingInputStreamRef.current = null;
    }

    stopIncomingInputLevelRef.current?.();
    stopIncomingInputLevelRef.current = null;

    if (stream) {
      await stream.close().catch(() => undefined);
    }
  }, []);

  const handleMeetTabAudioChunk = useCallback((chunk: MeetTabAudioRendererChunk) => {
    if (!rememberTabAudioChunk(seenTabAudioChunksRef.current, chunk)) {
      return;
    }

    lastPolledTabAudioChunkAtRef.current = Math.max(
      lastPolledTabAudioChunkAtRef.current,
      chunk.receivedAt,
    );

    const currentState = meetTabAudioStateRef.current;
    const sampleRate =
      chunk.sampleRate ?? currentState.format?.sampleRate ?? DEFAULT_TAB_AUDIO_SAMPLE_RATE;
    const channelCount =
      chunk.channels ?? currentState.format?.channels ?? DEFAULT_TAB_AUDIO_CHANNELS;
    const sampleFormat = toTabAudioSampleFormat(chunk.sampleFormat ?? currentState.format?.sampleFormat);

    try {
      let tabAudioStream = tabAudioPcmStreamRef.current;

      if (!tabAudioStream) {
        tabAudioStream = createTabAudioPcmStream({
          sampleRate,
          channelCount,
          sampleFormat,
          startDelayMs: DEFAULT_TAB_AUDIO_START_DELAY_MS,
        });
        tabAudioPcmStreamRef.current = tabAudioStream;
        incomingInputStreamRef.current = tabAudioStream.stream;
        stopIncomingInputLevelRef.current?.();
        stopIncomingInputLevelRef.current = startAudioLevelMonitor(
          tabAudioStream.stream,
          setIncomingInputLevel,
        );
      }

      tabAudioStream.pushChunk({
        data: chunk.data,
        sampleRate,
        channelCount,
        sampleFormat,
        timestampMs: chunk.timestampMs,
      });
      setMeetTabAudioWarning("");
      setIncomingInputLevel((current) => (current === 0 && chunk.data.byteLength > 0 ? 1 : current));
    } catch (error) {
      setMeetTabAudioWarning(getErrorMessage(error));
      void closeTabAudioPcmStream();
    }
  }, [closeTabAudioPcmStream]);

  useEffect(() => {
    const meetTabAudio = window.otsMeetTranslate?.meetTabAudio;
    let mounted = true;

    const applyState = (state: MeetTabAudioRendererState) => {
      if (!mounted) {
        return;
      }

      meetTabAudioStateRef.current = state;
      setMeetTabAudioState(state);

      if (state.lastError?.message) {
        setMeetTabAudioWarning(state.lastError.message);
      }
    };

    const pollHttpBridge = async () => {
      try {
        const [healthResponse, chunksResponse] = await Promise.all([
          fetch(LOCAL_MEET_TAB_AUDIO_HEALTH_ENDPOINT, { cache: "no-store" }),
          fetch(
            `${LOCAL_MEET_TAB_AUDIO_CHUNKS_ENDPOINT}?afterReceivedAt=${lastPolledTabAudioChunkAtRef.current}`,
            { cache: "no-store" },
          ),
        ]);

        if (!mounted) {
          return;
        }

        if (healthResponse.ok) {
          const health = (await healthResponse.json()) as MeetTabAudioHealthResponse;
          if (health.state) {
            applyState(health.state);
          }
        }

        if (chunksResponse.ok) {
          const payload = (await chunksResponse.json()) as MeetTabAudioChunksResponse;
          if (payload.state) {
            applyState(payload.state);
          }

          for (const chunk of payload.chunks ?? []) {
            handleMeetTabAudioChunk(toRendererChunk(chunk));
          }
        }
      } catch (error) {
        if (mounted && !meetTabAudio) {
          setMeetTabAudioWarning(`Bridge local da extensão indisponível: ${getErrorMessage(error)}`);
        }
      }
    };

    if (!meetTabAudio) {
      setMeetTabAudioWarning("Bridge local da extensão indisponível. Tentando fallback HTTP local.");
    } else {
      void meetTabAudio
        .getState()
        .then(applyState)
        .catch((error) => {
          if (mounted) {
            setMeetTabAudioWarning(getErrorMessage(error));
          }
        });
    }

    const unsubscribeState = meetTabAudio?.onStateChange(applyState) ?? (() => undefined);
    const unsubscribeChunks = meetTabAudio?.onChunk(handleMeetTabAudioChunk) ?? (() => undefined);
    const pollTimer = window.setInterval(() => {
      void pollHttpBridge();
    }, MEET_TAB_AUDIO_HTTP_POLL_MS);

    void pollHttpBridge();

    return () => {
      mounted = false;
      window.clearInterval(pollTimer);
      unsubscribeState();
      unsubscribeChunks();
      void closeTabAudioPcmStream();
    };
  }, [closeTabAudioPcmStream, handleMeetTabAudioChunk]);

  useEffect(() => {
    void refreshDevices();

    const mediaDevices = navigator.mediaDevices;
    mediaDevices?.addEventListener?.("devicechange", refreshDevices);

    return () => {
      mediaDevices?.removeEventListener?.("devicechange", refreshDevices);
    };
  }, [refreshDevices]);

  useEffect(() => {
    const audioElement = audioElementRef.current;
    const incomingAudioElement = incomingAudioElementRef.current;

    if (!audioElement) {
      return;
    }

    setRoutingState(supportsOutputRouting(audioElement) ? "supported" : "unsupported");
    if (incomingAudioElement) {
      setIncomingRoutingState(supportsOutputRouting(incomingAudioElement) ? "supported" : "unsupported");
    }
  }, []);

  useEffect(() => {
    const audioElement = audioElementRef.current;
    const remoteStream = remoteStreamRef.current;

    if (!audioElement || connectionState !== "connected" || !remoteStream) {
      return;
    }

    if (!outboundRouteValidation.valid) {
      detachAudioElement(audioElement);
      setIsSendingTranslatedAudio(false);
      setRoutingState("error");
      setRoutingWarning(`Configuração de áudio insegura: ${outboundRouteValidationMessage}`);
      return;
    }

    if (outboundOutputWarning) {
      detachAudioElement(audioElement);
      setIsSendingTranslatedAudio(false);
      setRoutingState("error");
      setRoutingWarning(outboundOutputWarning);
      return;
    }

    setRoutingState("routing");
    void attachTranslatedAudioStream(audioElement, remoteStream, selectedOutputId, {
      direction: OUTBOUND_DIRECTION,
      deviceLabel: selectedOutput?.label,
    }).then((result) => {
      setRoutingState(result.ok ? "routed" : "error");
      setRoutingWarning(result.warning ?? "");
      setIsSendingTranslatedAudio(result.ok);
    });

  }, [
    connectionState,
    outboundOutputWarning,
    outboundRouteValidation.valid,
    outboundRouteValidationMessage,
    selectedOutput,
    selectedOutputId,
  ]);

  useEffect(() => {
    const audioElement = outboundOriginalAudioElementRef.current;
    const microphoneStream = microphoneStreamRef.current;
    const shouldRoute =
      mixOriginalMicrophoneToMeet &&
      connectionState !== "idle" &&
      connectionState !== "error" &&
      connectionState !== "stopping";

    if (!audioElement) {
      return;
    }

    if (!shouldRoute || !microphoneStream) {
      detachAudioElement(audioElement);
      setIsSendingOriginalAudio(false);
      setOriginalMixWarning("");
      return;
    }

    if (!outboundRouteValidation.valid) {
      detachAudioElement(audioElement);
      setIsSendingOriginalAudio(false);
      setOriginalMixWarning(`Configuração de áudio insegura: ${outboundRouteValidationMessage}`);
      return;
    }

    if (outboundOutputWarning) {
      detachAudioElement(audioElement);
      setIsSendingOriginalAudio(false);
      setOriginalMixWarning(outboundOutputWarning);
      return;
    }

    void attachTranslatedAudioStream(audioElement, microphoneStream, selectedOutputId, {
      direction: OUTBOUND_DIRECTION,
      deviceLabel: `${selectedOutput?.label ?? "Meet mic output"} original microphone mix`,
    }).then((result) => {
      setOriginalMixWarning(result.warning ?? "");
      setIsSendingOriginalAudio(result.ok);
    });
  }, [
    connectionState,
    mixOriginalMicrophoneToMeet,
    outboundOutputWarning,
    outboundRouteValidation.valid,
    outboundRouteValidationMessage,
    selectedOutput,
    selectedOutputId,
  ]);

  useEffect(() => {
    const audioElement = incomingAudioElementRef.current;
    const incomingRemoteStream = incomingRemoteStreamRef.current;

    if (!audioElement || incomingConnectionState !== "connected" || !incomingRemoteStream) {
      return;
    }

    if (!returnSinkValidation.valid) {
      detachAudioElement(audioElement);
      setIsReceivingTranslatedAudio(false);
      setIncomingRoutingState("error");
      setIncomingRoutingWarning(`Configuração de áudio insegura: ${returnSinkValidationMessage}`);
      return;
    }

    if (returnOutputWarning) {
      detachAudioElement(audioElement);
      setIsReceivingTranslatedAudio(false);
      setIncomingRoutingState("error");
      setIncomingRoutingWarning(returnOutputWarning);
      return;
    }

    setIncomingRoutingState("routing");
    void attachTranslatedAudioStream(audioElement, incomingRemoteStream, incomingOutputId, {
      direction: RETURN_DIRECTION,
      deviceLabel: incomingOutput?.label,
    }).then((result) => {
      setIncomingRoutingState(result.ok ? "routed" : "error");
      setIncomingRoutingWarning(result.warning ?? "");
      setIsReceivingTranslatedAudio(result.ok);
    });

  }, [
    incomingConnectionState,
    incomingOutput,
    incomingOutputId,
    returnSinkValidation.valid,
    returnSinkValidationMessage,
    returnOutputWarning,
  ]);

  useEffect(() => {
    const audioElement = incomingOriginalAudioElementRef.current;
    const incomingInputStream = incomingInputStreamRef.current;
    const shouldRoute =
      playOriginalMeetAudioLocally &&
      incomingConnectionState !== "idle" &&
      incomingConnectionState !== "error" &&
      incomingConnectionState !== "stopping";

    if (!audioElement) {
      return;
    }

    if (!shouldRoute || !incomingInputStream) {
      detachAudioElement(audioElement);
      setIsPlayingIncomingOriginalAudio(false);
      setIncomingOriginalWarning("");
      return;
    }

    if (!returnSinkValidation.valid) {
      detachAudioElement(audioElement);
      setIsPlayingIncomingOriginalAudio(false);
      setIncomingOriginalWarning(`Configuração de áudio insegura: ${returnSinkValidationMessage}`);
      return;
    }

    if (returnOutputWarning) {
      detachAudioElement(audioElement);
      setIsPlayingIncomingOriginalAudio(false);
      setIncomingOriginalWarning(returnOutputWarning);
      return;
    }

    void attachTranslatedAudioStream(audioElement, incomingInputStream, incomingOutputId, {
      direction: RETURN_DIRECTION,
      deviceLabel: `${incomingOutput?.label ?? "local playback"} original Meet audio`,
    }).then((result) => {
      setIncomingOriginalWarning(result.warning ?? "");
      setIsPlayingIncomingOriginalAudio(result.ok);
    });
  }, [
    incomingConnectionState,
    incomingOutput,
    incomingOutputId,
    playOriginalMeetAudioLocally,
    returnSinkValidation.valid,
    returnSinkValidationMessage,
    returnOutputWarning,
  ]);

  useEffect(() => {
    setStreamAudioEnabled(incomingInputStreamRef.current, true);
    setStreamAudioEnabled(microphoneStreamRef.current, true);
    setLoopGuardStatus("isolated routes only");
  }, [connectionState, incomingConnectionState]);

  const unlockDeviceLabels = async () => {
    setErrorMessage("");

    try {
      await requestMicrophoneLabels();
      await refreshDevices();
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    }
  };

  const testOutput = async () => {
    setOutputTestStatus("Playing BlackHole test tone");
    setRoutingWarning("");

    try {
      if (outboundOutputWarning) {
        setRoutingState("error");
        setRoutingWarning(outboundOutputWarning);
        setOutputTestStatus("BlackHole test tone blocked");
        return;
      }

      const result = await playOutputTestTone(selectedOutputId, 900, {
        direction: OUTBOUND_DIRECTION,
        deviceLabel: selectedOutput?.label,
      });
      setRoutingState(result.ok ? "routed" : "error");
      setRoutingWarning(result.warning ?? "");
      setOutputTestStatus(result.ok ? "BlackHole test tone sent" : "BlackHole test tone failed");
    } catch (error) {
      setRoutingState("error");
      setOutputTestStatus("BlackHole test tone failed");
      setRoutingWarning(getErrorMessage(error));
    }
  };

  const stop = useCallback(async () => {
    setConnectionState("stopping");
    setClientStatus("");
    setRoutingWarning("");
    setOriginalMixWarning("");
    setIsSendingOriginalAudio(false);
    setIsSendingTranslatedAudio(false);
    setMicrophoneLevel(0);
    setTranslatedLevel(0);

    try {
      await realtimeClientRef.current?.disconnect();
    } finally {
      realtimeClientRef.current = null;
      stopMicrophoneLevelRef.current?.();
      stopTranslatedLevelRef.current?.();
      stopMicrophoneLevelRef.current = null;
      stopTranslatedLevelRef.current = null;
      setStreamAudioEnabled(incomingInputStreamRef.current, true);
      stopMediaStream(microphoneStreamRef.current);
      stopMediaStream(remoteStreamRef.current);
      microphoneStreamRef.current = null;
      remoteStreamRef.current = null;

      if (audioElementRef.current) {
        detachAudioElement(audioElementRef.current);
        setRoutingState(supportsOutputRouting(audioElementRef.current) ? "supported" : "unsupported");
      }

      if (outboundOriginalAudioElementRef.current) {
        detachAudioElement(outboundOriginalAudioElementRef.current);
      }

      setConnectionState("idle");
    }
  }, []);

  const stopIncoming = useCallback(async () => {
    setIncomingConnectionState("stopping");
    setIncomingClientStatus("");
    setIncomingErrorMessage("");
    setIncomingRoutingWarning("");
    setIncomingOriginalWarning("");
    setIsPlayingIncomingOriginalAudio(false);
    setIsReceivingTranslatedAudio(false);
    setIncomingInputLevel(0);
    setIncomingTranslatedLevel(0);

    try {
      await incomingRealtimeClientRef.current?.disconnect();
    } finally {
      incomingRealtimeClientRef.current = null;
      stopIncomingInputLevelRef.current?.();
      stopIncomingTranslatedLevelRef.current?.();
      stopIncomingInputLevelRef.current = null;
      stopIncomingTranslatedLevelRef.current = null;
      setStreamAudioEnabled(microphoneStreamRef.current, true);
      await closeTabAudioPcmStream();
      stopMediaStream(incomingInputStreamRef.current);
      stopMediaStream(incomingRemoteStreamRef.current);
      incomingInputStreamRef.current = null;
      incomingRemoteStreamRef.current = null;

      if (incomingAudioElementRef.current) {
        detachAudioElement(incomingAudioElementRef.current);
        setIncomingRoutingState(
          supportsOutputRouting(incomingAudioElementRef.current) ? "supported" : "unsupported",
        );
      }

      if (incomingOriginalAudioElementRef.current) {
        detachAudioElement(incomingOriginalAudioElementRef.current);
      }

      setIncomingConnectionState("idle");
    }
  }, [closeTabAudioPcmStream]);

  const start = async () => {
    setConnectionState("requesting-session");
    setErrorMessage("");
    setRoutingWarning("");
    setOriginalMixWarning("");
    setClientStatus("Capturing microphone");
    setLastRealtimeEvent("");
    setInputTranscriptPreview("");
    setOutputTranscriptPreview("");
    setOutboundTranscriptHistory([]);
    setMicrophoneLevel(0);
    setTranslatedLevel(0);
    setIsSendingOriginalAudio(false);
    setIsSendingTranslatedAudio(false);

    try {
      const audioElement = audioElementRef.current;

      if (!audioElement) {
        throw new Error("Translated audio player is not mounted.");
      }

      if (!selectedInputId) {
        throw new Error("Select a microphone before starting.");
      }

      if (!selectedOutputId) {
        throw new Error("Select the translated output device before starting.");
      }

      if (outboundOutputWarning) {
        throw new Error(outboundOutputWarning);
      }

      if (!outboundRouteValidation.valid) {
        throw new Error(`Configuração de áudio insegura: ${outboundRouteValidationMessage}`);
      }

      const normalizedSourceLanguage = sourceLanguage.trim() || DEFAULT_SOURCE_LANGUAGE;
      const normalizedTargetLanguage = targetLanguage.trim() || DEFAULT_TARGET_LANGUAGE;

      if (normalizedSourceLanguage === normalizedTargetLanguage) {
        throw new Error("Source and target languages must be different.");
      }

      logOutboundDeviceRoute({
        routeValidation: outboundRouteValidation,
        localMic: selectedInput,
        outboundOutput: selectedOutput,
        sourceLanguage: normalizedSourceLanguage,
        targetLanguage: normalizedTargetLanguage,
      });

      const microphoneStream = await captureMicrophone(selectedInputId);
      microphoneStreamRef.current = microphoneStream;
      stopMicrophoneLevelRef.current?.();
      stopMicrophoneLevelRef.current = startAudioLevelMonitor(microphoneStream, setMicrophoneLevel);

      const realtimeClient = new RealtimeWebRtcClient({
        onStatusChange: (status) => {
          setConnectionState(toConnectionState(status));
          setClientStatus(status.replace("-", " "));
        },
        onError: (error) => {
          setErrorMessage(error.message);
          setConnectionState("error");
          setIsSendingOriginalAudio(false);
          setIsSendingTranslatedAudio(false);
        },
        onRemoteStream: (stream) => {
          remoteStreamRef.current = stream;
          setIsSendingTranslatedAudio(false);
          setRoutingState("routing");
          stopTranslatedLevelRef.current?.();
          stopTranslatedLevelRef.current = startAudioLevelMonitor(stream, setTranslatedLevel);

          void attachTranslatedAudioStream(audioElement, stream, selectedOutputId, {
            direction: OUTBOUND_DIRECTION,
            deviceLabel: selectedOutput?.label,
          }).then((result) => {
            setRoutingState(result.ok ? "routed" : "error");
            setRoutingWarning(result.warning ?? "");
            setIsSendingTranslatedAudio(result.ok);
          });

        },
        onEvent: (event) => {
          const payload = parseRealtimeEvent(event);
          setLastRealtimeEvent(payload.type);

          if (payload.error) {
            setErrorMessage(payload.error);
          }

          if (payload.type === "session.input_transcript.delta" && payload.delta) {
            setInputTranscriptPreview((current) => trimPreview(current + payload.delta));
          }

          if (payload.type === "session.output_transcript.delta" && payload.delta) {
            setOutputTranscriptPreview((current) => trimPreview(current + payload.delta));
          }

          if (isInputTranscriptEvent(payload.type)) {
            const text = payload.delta ?? payload.transcript;
            if (text) {
              setOutboundTranscriptHistory((current) =>
                updateTranscriptHistory(current, "original", text, Boolean(payload.transcript)),
              );
            }
          }

          if (isOutputTranscriptEvent(payload.type)) {
            const text = payload.delta ?? payload.transcript;
            if (text) {
              setOutboundTranscriptHistory((current) =>
                updateTranscriptHistory(current, "translation", text, Boolean(payload.transcript)),
              );
            }
          }
        },
      });

      realtimeClientRef.current = realtimeClient;
      await realtimeClient.connect({
        microphoneStream,
        sourceLanguage: normalizedSourceLanguage,
        targetLanguage: normalizedTargetLanguage,
      });
    } catch (error) {
      await realtimeClientRef.current?.disconnect().catch(() => undefined);
      realtimeClientRef.current = null;
      stopMicrophoneLevelRef.current?.();
      stopTranslatedLevelRef.current?.();
      stopMicrophoneLevelRef.current = null;
      stopTranslatedLevelRef.current = null;
      stopMediaStream(microphoneStreamRef.current);
      stopMediaStream(remoteStreamRef.current);
      microphoneStreamRef.current = null;
      remoteStreamRef.current = null;
      if (audioElementRef.current) {
        detachAudioElement(audioElementRef.current);
      }
      if (outboundOriginalAudioElementRef.current) {
        detachAudioElement(outboundOriginalAudioElementRef.current);
      }
      setConnectionState("error");
      setIsSendingOriginalAudio(false);
      setIsSendingTranslatedAudio(false);
      setErrorMessage(getErrorMessage(error));
    }
  };

  const startIncoming = async () => {
    setIncomingConnectionState("requesting-session");
    setIncomingErrorMessage("");
    setIncomingRoutingWarning("");
    setIncomingOriginalWarning("");
    setIncomingClientStatus("Usando áudio da aba Meet");
    setIncomingLastRealtimeEvent("");
    setIncomingInputTranscriptPreview("");
    setIncomingOutputTranscriptPreview("");
    setIncomingTranscriptHistory([]);
    setIncomingInputLevel(0);
    setIncomingTranslatedLevel(0);
    setIsPlayingIncomingOriginalAudio(false);
    setIsReceivingTranslatedAudio(false);

    try {
      const audioElement = incomingAudioElementRef.current;

      if (!audioElement) {
        throw new Error("Incoming translated audio player is not mounted.");
      }

      if (!incomingInputStreamRef.current) {
        throw new Error("Aguardando a extensão Chrome enviar áudio da aba do Google Meet.");
      }

      if (!incomingOutputId) {
        throw new Error("Select where you want to hear Portuguese.");
      }

      if (!returnSinkValidation.valid) {
        throw new Error(`Configuração de áudio insegura: ${returnSinkValidationMessage}`);
      }

      if (returnOutputWarning) {
        throw new Error(returnOutputWarning);
      }

      console.info("[ots-meet-translate] return-tab-audio-route", {
        tabCapture: {
          connected: meetTabAudioStateRef.current.connected,
          status: meetTabAudioStateRef.current.status,
          chunks: meetTabAudioStateRef.current.chunkCount,
          meetingUrl: meetTabAudioStateRef.current.meetingUrl,
        },
        portuguesePlayback: describeDeviceForLog(incomingOutput),
        valid: returnSinkValidation.valid,
        warnings: returnSinkValidation.warnings,
        errors: returnSinkValidation.errors,
      });

      await tabAudioPcmStreamRef.current?.audioContext.resume().catch(() => undefined);
      const inputStream = incomingInputStreamRef.current;
      incomingInputStreamRef.current = inputStream;
      stopIncomingInputLevelRef.current?.();
      stopIncomingInputLevelRef.current = startAudioLevelMonitor(inputStream, setIncomingInputLevel);

      const client = new RealtimeWebRtcClient({
        onStatusChange: (status) => {
          setIncomingConnectionState(toConnectionState(status));
          setIncomingClientStatus(status.replace("-", " "));
        },
        onError: (error) => {
          setIncomingErrorMessage(error.message);
          setIncomingConnectionState("error");
          setIsPlayingIncomingOriginalAudio(false);
          setIsReceivingTranslatedAudio(false);
        },
        onRemoteStream: (stream) => {
          incomingRemoteStreamRef.current = stream;
          setIsReceivingTranslatedAudio(false);
          setIncomingRoutingState("routing");
          stopIncomingTranslatedLevelRef.current?.();
          stopIncomingTranslatedLevelRef.current = startAudioLevelMonitor(
            stream,
            setIncomingTranslatedLevel,
          );

          void attachTranslatedAudioStream(audioElement, stream, incomingOutputId, {
            direction: RETURN_DIRECTION,
            deviceLabel: incomingOutput?.label,
          }).then((result) => {
            setIncomingRoutingState(result.ok ? "routed" : "error");
            setIncomingRoutingWarning(result.warning ?? "");
            setIsReceivingTranslatedAudio(result.ok);
          });

        },
        onEvent: (event) => {
          const payload = parseRealtimeEvent(event);
          setIncomingLastRealtimeEvent(payload.type);

          if (payload.error) {
            setIncomingErrorMessage(payload.error);
          }

          if (payload.type === "session.input_transcript.delta" && payload.delta) {
            setIncomingInputTranscriptPreview((current) => trimPreview(current + payload.delta));
          }

          if (payload.type === "session.output_transcript.delta" && payload.delta) {
            setIncomingOutputTranscriptPreview((current) => trimPreview(current + payload.delta));
          }

          if (isInputTranscriptEvent(payload.type)) {
            const text = payload.delta ?? payload.transcript;
            if (text) {
              setIncomingTranscriptHistory((current) =>
                updateTranscriptHistory(current, "original", text, Boolean(payload.transcript)),
              );
            }
          }

          if (isOutputTranscriptEvent(payload.type)) {
            const text = payload.delta ?? payload.transcript;
            if (text) {
              setIncomingTranscriptHistory((current) =>
                updateTranscriptHistory(current, "translation", text, Boolean(payload.transcript)),
              );
            }
          }
        },
      });

      incomingRealtimeClientRef.current = client;
      await client.connect({
        microphoneStream: inputStream,
        sourceLanguage: RETURN_CONFIG.sourceLanguage,
        targetLanguage: RETURN_CONFIG.targetLanguage,
      });
    } catch (error) {
      await incomingRealtimeClientRef.current?.disconnect().catch(() => undefined);
      incomingRealtimeClientRef.current = null;
      stopIncomingInputLevelRef.current?.();
      stopIncomingTranslatedLevelRef.current?.();
      stopIncomingInputLevelRef.current = null;
      stopIncomingTranslatedLevelRef.current = null;
      await closeTabAudioPcmStream();
      stopMediaStream(incomingInputStreamRef.current);
      stopMediaStream(incomingRemoteStreamRef.current);
      incomingInputStreamRef.current = null;
      incomingRemoteStreamRef.current = null;
      if (incomingAudioElementRef.current) {
        detachAudioElement(incomingAudioElementRef.current);
      }
      if (incomingOriginalAudioElementRef.current) {
        detachAudioElement(incomingOriginalAudioElementRef.current);
      }
      setIncomingConnectionState("error");
      setIsPlayingIncomingOriginalAudio(false);
      setIsReceivingTranslatedAudio(false);
      setIncomingErrorMessage(getErrorMessage(error));
    }
  };

  const isBusy =
    connectionState === "requesting-session" ||
    connectionState === "connecting" ||
    connectionState === "stopping";
  const isRunning = connectionState === "connected";
  const isIncomingBusy =
    incomingConnectionState === "requesting-session" ||
    incomingConnectionState === "connecting" ||
    incomingConnectionState === "stopping";
  const isIncomingRunning = incomingConnectionState === "connected";
  const isAnyBusy = isBusy || isIncomingBusy;
  const isAnyRunning = isRunning || isIncomingRunning;
  const microphoneReady = Boolean(selectedInput?.deviceId);
  const meetReady = Boolean(
    selectedOutput?.deviceId &&
      outboundRouteValidation.valid &&
      !outboundOutputWarning &&
      routingState !== "unsupported",
  );
  const returnReady = meetTabAudioReady;
  const primaryAlert =
    errorMessage ||
    routingWarning ||
    originalMixWarning ||
    meetTabAudioWarning ||
    meetTabAudioError ||
    "";
  const mainStatusLabel = meetReady
    ? meetTabAudioConnected
      ? "Meet e extensão prontos"
      : "Meet pronto, aguardando extensão"
    : "Configuração pendente";
  const mainStatusTone = meetReady && meetTabAudioConnected ? "ready" : "warning";
  const bottomStatus = isAnyRunning
    ? "Tradução ativa"
    : meetTabAudioConnected
      ? meetTabAudioLabel
      : "Aguardando início";
  const mainButtonLabel = isAnyRunning ? "Tradução ligada" : "Iniciar tradução";

  const stopTranslationFlow = async () => {
    const stopTasks: Promise<void>[] = [];

    if (connectionState !== "idle") {
      stopTasks.push(stop());
    }

    if (incomingConnectionState !== "idle") {
      stopTasks.push(stopIncoming());
    }

    await Promise.all(stopTasks);
  };

  const startTranslationFlow = async () => {
    if (isAnyRunning) {
      await stopTranslationFlow();
      return;
    }

    if (!microphoneReady || !meetReady) {
      setErrorMessage("Abra Configurações e confirme microfone real e saída do Meet antes de iniciar.");
      setSettingsOpen(true);
      return;
    }

    await start();
  };

  return (
    <main className="app-shell">
      <section className="app-window" aria-label="Meet Translate">
        <header className="topbar">
          <div className="topbar__left">
            <div className="traffic-lights" aria-hidden="true">
              <span className="traffic-light traffic-light--red" />
              <span className="traffic-light traffic-light--yellow" />
              <span className="traffic-light traffic-light--green" />
            </div>
            <h1>Meet Translate</h1>
          </div>

          <div className={`meet-state meet-state--${mainStatusTone}`}>
            <span aria-hidden="true" />
            {mainStatusLabel}
          </div>

          <button
            type="button"
            className="icon-button"
            aria-label="Abrir configurações"
            onClick={() => setSettingsOpen(true)}
          >
            <GearIcon />
          </button>
        </header>

        <section className="main-action" aria-label="Controle principal">
          <button
            type="button"
            className={`start-button ${isAnyRunning ? "start-button--running" : ""}`}
            disabled={isAnyBusy}
            onClick={() => void startTranslationFlow()}
          >
            {isAnyRunning ? <StopIcon /> : <PlayIcon />}
            {mainButtonLabel}
          </button>

          <div className="readiness-strip" aria-label="Status da configuração">
            <ReadinessItem ready={microphoneReady} label={microphoneReady ? "Microfone pronto" : "Microfone"} />
            <ReadinessItem ready={meetReady} label={meetReady ? "Meet mic pronto" : "Meet mic"} />
            <ReadinessItem ready={meetTabAudioReady} label={meetTabAudioReady ? "Extensão pronta" : "Extensão"} />
            <ReadinessItem ready={returnReady} label={returnReady ? "Retorno pronto" : "Retorno"} />
          </div>

          {primaryAlert ? <p className="compact-alert">{primaryAlert}</p> : null}
        </section>

        <section className="transcript-grid" aria-label="Históricos da tradução">
          <TranscriptPanel
            title="Eu falei"
            subtitle={`${sourceLanguage} → ${targetLanguage}`}
            accent="blue"
            icon="speech"
            entries={outboundTranscriptHistory}
            originalPreview={inputTranscriptPreview}
            translationPreview={outputTranscriptPreview}
            live={isRunning}
            emptyTitle="Aguardando sua fala"
            emptyDetail="Quando você falar, o original e a tradução aparecem aqui."
          />

          <TranscriptPanel
            title="Pessoa falou"
            subtitle={`${RETURN_CONFIG.sourceLanguage} → ${RETURN_CONFIG.targetLanguage}`}
            accent="green"
            icon="person"
            entries={incomingTranscriptHistory}
            originalPreview={incomingInputTranscriptPreview}
            translationPreview={incomingOutputTranscriptPreview}
            live={extensionReturnActive}
            emptyTitle="Aguardando retorno"
            emptyDetail="Quando a outra pessoa falar, o original e a tradução aparecem aqui."
          />
        </section>

        <footer className="bottom-bar">
          <div className="bottom-status">
            <span className={isAnyRunning ? "status-dot status-dot--ready" : "status-dot"} aria-hidden="true" />
            {bottomStatus}
          </div>

          <Waveform active={isAnyRunning || microphoneLevel > 0 || incomingInputLevel > 0} />

          <div className="bottom-actions">
            <button type="button" className="text-button" onClick={() => setSettingsOpen(true)}>
              Ver configurações
            </button>
            <button
              type="button"
              className="stop-button"
              disabled={!isAnyRunning && !isAnyBusy}
              onClick={() => void stopTranslationFlow()}
            >
              <StopIcon />
              Parar
            </button>
          </div>
        </footer>
      </section>

      {settingsOpen ? (
        <div className="settings-backdrop" role="presentation" onMouseDown={() => setSettingsOpen(false)}>
          <section
            className="settings-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Configurações"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="settings-sheet__header">
              <div>
                <p className="eyebrow">Configurações</p>
                <h2>Rotas de áudio</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Fechar" onClick={() => setSettingsOpen(false)}>
                <CloseIcon />
              </button>
            </header>

            <div className="settings-grid">
              <section className="settings-group">
                <h3>Enviar para o Meet</h3>
                <label className="field">
                  <span>Microfone</span>
                  <select
                    value={selectedInputId}
                    disabled={isRunning || isBusy}
                    onChange={(event) => setSelectedInputId(event.target.value)}
                  >
                    {devices.inputs.length === 0 ? <option value="">Nenhum microfone encontrado</option> : null}
                    {devices.inputs.map((device) => (
                      <option key={device.deviceId} value={device.deviceId}>
                        {device.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>Microfone do Meet</span>
                  <select
                    value={selectedOutputId}
                    disabled={isBusy}
                    onChange={(event) => setSelectedOutputId(event.target.value)}
                  >
                    {devices.outputs.length === 0 ? <option value="">Nenhuma saída encontrada</option> : null}
                    {devices.outputs.map((device) => (
                      <option key={device.deviceId} value={device.deviceId}>
                        {device.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="settings-two-col">
                  <label className="field">
                    <span>Eu falo</span>
                    <select
                      value={sourceLanguage}
                      disabled={isRunning || isBusy}
                      onChange={(event) => setSourceLanguage(event.target.value)}
                    >
                      {LANGUAGE_OPTIONS.map((language) => (
                        <option key={language} value={language}>
                          {language}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Meet ouve</span>
                    <select
                      value={targetLanguage}
                      disabled={isRunning || isBusy}
                      onChange={(event) => setTargetLanguage(event.target.value)}
                    >
                      {LANGUAGE_OPTIONS.map((language) => (
                        <option key={language} value={language}>
                          {language}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="check-field">
                  <input
                    type="checkbox"
                    checked={mixOriginalMicrophoneToMeet}
                    disabled={isBusy}
                    onChange={(event) => setMixOriginalMicrophoneToMeet(event.target.checked)}
                  />
                  <span>Enviar original junto com tradução</span>
                </label>

                <div className="settings-actions">
                  <button type="button" className="secondary" disabled={isBusy || isRunning} onClick={unlockDeviceLabels}>
                    Liberar nomes
                  </button>
                  <button type="button" className="secondary" disabled={isBusy} onClick={refreshDevices}>
                    Atualizar
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={isBusy || !selectedOutputId}
                    onClick={() => void testOutput()}
                  >
                    Testar envio
                  </button>
                </div>
              </section>

              <section className="settings-group">
                <h3>Receber tradução</h3>
                <div className="bridge-status">
                  <span className={meetTabAudioReady ? "status-dot status-dot--ready" : "status-dot"} />
                  <div>
                    <strong>{meetTabAudioLabel}</strong>
                    <p>{meetTabAudioDetail}</p>
                  </div>
                </div>

                <div className="bridge-status">
                  <span className={returnReady ? "status-dot status-dot--ready" : "status-dot"} />
                  <div>
                    <strong>{returnReady ? "Retorno pela extensão" : "Retorno aguardando extensão"}</strong>
                    <p>Original do Meet em 0%; tradução toca no output padrão do Chrome/macOS.</p>
                  </div>
                </div>
              </section>
            </div>

            <div className="settings-summary">
              <ReadinessItem ready={microphoneReady} label={deviceLabel(selectedInput, "Microfone não selecionado")} />
              <ReadinessItem ready={meetReady} label={deviceLabel(selectedOutput, "Microfone do Meet não selecionado")} />
              <ReadinessItem ready={meetTabAudioReady} label={meetTabAudioLabel} />
              <ReadinessItem ready={returnReady} label={returnReady ? "Retorno via extensão" : "Retorno aguardando extensão"} />
            </div>

            {outboundRouteValidationMessage ? <p className="error">{outboundRouteValidationMessage}</p> : null}
            {outboundRouteValidationWarning ? <p className="notice">{outboundRouteValidationWarning}</p> : null}
            {meetTabAudioWarning ? <p className="warning">{meetTabAudioWarning}</p> : null}
            {outputTestStatus ? <p className="client-status">{outputTestStatus}</p> : null}
            {clientStatus ? <p className="client-status">{clientStatus}</p> : null}

            <footer className="settings-footer">
              <p>Meet: microfone = {deviceLabel(selectedOutput, "BlackHole 2ch")}.</p>
              <button type="button" onClick={() => setSettingsOpen(false)}>
                Salvar
              </button>
            </footer>
          </section>
        </div>
      ) : null}

      <audio ref={audioElementRef} className="translated-audio" aria-label="Translated audio output" />
      <audio
        ref={incomingAudioElementRef}
        className="translated-audio"
        aria-label="Incoming translated audio output"
      />
      <audio
        ref={outboundOriginalAudioElementRef}
        className="translated-audio"
        aria-label="Original microphone to Meet output"
      />
      <audio
        ref={incomingOriginalAudioElementRef}
        className="translated-audio"
        aria-label="Original Meet audio local playback"
      />
    </main>
  );
}

function ReadinessItem({ ready, label }: { ready: boolean; label: string }) {
  return (
    <div className={`readiness-item ${ready ? "readiness-item--ready" : "readiness-item--warning"}`}>
      <span aria-hidden="true">{ready ? "✓" : "!"}</span>
      {label}
    </div>
  );
}

function TranscriptPanel({
  title,
  subtitle,
  accent,
  icon,
  entries,
  originalPreview,
  translationPreview,
  live,
  emptyTitle,
  emptyDetail,
}: {
  title: string;
  subtitle: string;
  accent: "blue" | "green";
  icon: "speech" | "person";
  entries: TranscriptEntry[];
  originalPreview: string;
  translationPreview: string;
  live: boolean;
  emptyTitle: string;
  emptyDetail: string;
}) {
  const visibleEntries =
    entries.length > 0 || originalPreview || translationPreview
      ? entries.length > 0
        ? entries
        : [
            {
              id: "preview",
              time: "agora",
              original: originalPreview,
              translation: translationPreview,
            },
          ]
      : [];

  return (
    <article className="transcript-panel">
      <header className="transcript-panel__header">
        <div className={`transcript-icon transcript-icon--${accent}`} aria-hidden="true">
          {icon === "speech" ? <SpeechIcon /> : <PersonIcon />}
        </div>
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <span className={`live-badge ${live ? "live-badge--active" : ""}`}>
          <span aria-hidden="true" />
          ao vivo
        </span>
      </header>

      <div className="transcript-panel__body">
        {visibleEntries.length > 0 ? (
          visibleEntries.map((entry) => (
            <div className="transcript-entry" key={entry.id}>
              <time>{entry.time}</time>
              {entry.original ? <p className="transcript-entry__original">{entry.original}</p> : null}
              {entry.translation ? (
                <p className={`transcript-entry__translation transcript-entry__translation--${accent}`}>
                  {entry.translation}
                </p>
              ) : null}
            </div>
          ))
        ) : (
          <div className="transcript-empty">
            <p>{emptyTitle}</p>
            <span>{emptyDetail}</span>
          </div>
        )}
      </div>
    </article>
  );
}

function Waveform({ active }: { active: boolean }) {
  return (
    <div className={`waveform ${active ? "waveform--active" : ""}`} aria-hidden="true">
      {Array.from({ length: 18 }, (_, index) => (
        <span key={index} style={{ "--bar": `${(index % 5) + 2}` } as CSSProperties} />
      ))}
    </div>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M8 5.8v12.4c0 .8.9 1.3 1.6.9l9.7-6.2c.6-.4.6-1.3 0-1.7L9.6 5c-.7-.4-1.6.1-1.6.8Z" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="7" y="7" width="10" height="10" rx="2" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Zm8.1 3.8c0-.5-.1-1-.2-1.4l2-1.5-2-3.5-2.4 1a8 8 0 0 0-2.4-1.4L14.8 2h-5.6l-.4 3.2a8 8 0 0 0-2.4 1.4l-2.4-1-2 3.5 2 1.5A7 7 0 0 0 3.9 12c0 .5.1 1 .2 1.4l-2 1.5 2 3.5 2.4-1a8 8 0 0 0 2.4 1.4l.4 3.2h5.6l.4-3.2a8 8 0 0 0 2.4-1.4l2.4 1 2-3.5-2-1.5c.1-.4.2-.9.2-1.4Z"
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="m7 7 10 10M17 7 7 17" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
    </svg>
  );
}

function SpeechIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M5 7.5C5 5.6 6.6 4 8.5 4h7C17.4 4 19 5.6 19 7.5v4c0 1.9-1.6 3.5-3.5 3.5H12l-4.8 3.6c-.5.4-1.2 0-1.2-.6V15h-.5C3.6 15 2 13.4 2 11.5v-4Z" />
    </svg>
  );
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c.6-3.8 3.5-6 7-6s6.4 2.2 7 6H5Z"
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function parseRealtimeEvent(event: unknown): { type: string; delta?: string; transcript?: string; error?: string } {
  if (!event || typeof event !== "object") {
    return { type: String(event || "unknown") };
  }

  const record = event as Record<string, unknown>;
  const error = record.error as Record<string, unknown> | undefined;

  return {
    type: typeof record.type === "string" ? record.type : "unknown",
    delta: typeof record.delta === "string" ? record.delta : undefined,
    transcript: typeof record.transcript === "string" ? record.transcript : undefined,
    error: typeof error?.message === "string" ? error.message : undefined,
  };
}

function trimPreview(value: string): string {
  return value.length > 180 ? value.slice(-180) : value;
}

function isInputTranscriptEvent(type: string): boolean {
  return /input.*transcript|input_audio_transcription/i.test(type);
}

function isOutputTranscriptEvent(type: string): boolean {
  return /output.*transcript|response.*audio_transcript|audio_transcript/i.test(type);
}

function updateTranscriptHistory(
  entries: TranscriptEntry[],
  field: TranscriptField,
  text: string,
  replace: boolean,
): TranscriptEntry[] {
  const normalizedText = text.trimStart();
  if (!normalizedText) {
    return entries;
  }

  const last = entries.at(-1);
  const shouldCreateEntry = !last || (field === "original" && Boolean(last.original) && Boolean(last.translation));
  const baseEntry =
    shouldCreateEntry || !last
      ? {
          id: createTranscriptId(),
          time: formatTranscriptTime(),
          original: "",
          translation: "",
        }
      : last;
  const updatedEntry = {
    ...baseEntry,
    [field]: trimTranscriptText(replace ? normalizedText : `${baseEntry[field]}${text}`),
  };
  const nextEntries = shouldCreateEntry ? [...entries, updatedEntry] : [...entries.slice(0, -1), updatedEntry];

  return nextEntries.slice(-MAX_TRANSCRIPT_ENTRIES);
}

function trimTranscriptText(value: string): string {
  return value.length > MAX_TRANSCRIPT_CHARS ? value.slice(-MAX_TRANSCRIPT_CHARS) : value;
}

function createTranscriptId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function formatTranscriptTime(): string {
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
}

function logOutboundDeviceRoute({
  routeValidation,
  localMic,
  outboundOutput,
  sourceLanguage,
  targetLanguage,
}: {
  routeValidation: ReturnType<typeof validateOutboundDeviceRoute>;
  localMic: AudioDeviceOption | null;
  outboundOutput: AudioDeviceOption | null;
  sourceLanguage: string;
  targetLanguage: string;
}): void {
  console.info("[ots-meet-translate] outbound-device-route", {
    localMic: describeDeviceForLog(localMic),
    outboundTranslatedOutput: describeDeviceForLog(outboundOutput),
    sourceLanguage,
    targetLanguage,
    valid: routeValidation.valid,
    warnings: routeValidation.warnings,
    errors: routeValidation.errors,
  });
}
