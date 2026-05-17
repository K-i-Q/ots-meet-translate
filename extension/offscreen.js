const PROTOCOL_VERSION = 1;
const ROLE = "chrome-extension";
const DEFAULT_WS_URL = "ws://127.0.0.1:45433/meet-tab-audio";
const REALTIME_SESSION_ENDPOINT = "http://127.0.0.1:45432/api/realtime/session";
const OPENAI_REALTIME_TRANSLATIONS_URL = "https://api.openai.com/v1/realtime/translations/calls";
const SOURCE_LANGUAGE = "English";
const TARGET_LANGUAGE = "Portuguese";
const VOICE = "marin";
const RECONNECT_BASE_DELAY_MS = 500;
const RECONNECT_MAX_DELAY_MS = 5000;
const ORIGINAL_VOLUME_PERCENT = 0;
const TRANSLATED_VOLUME_PERCENT = 100;

const state = {
  active: false,
  sessionId: null,
  streamId: null,
  tab: null,
  wsUrl: DEFAULT_WS_URL,
  ws: null,
  wsOpen: false,
  handshakeAccepted: false,
  reconnectTimer: null,
  reconnectAttempts: 0,
  stream: null,
  originalAudio: null,
  translatedAudio: null,
  realtimeClient: null,
  realtimeStatus: "idle",
  startedAt: null,
  stoppedAt: null,
  lastSignalAt: null,
  lastError: null,
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== "offscreen") {
    return false;
  }

  handleRuntimeMessage(message)
    .then((response) => sendResponse({ ok: true, ...response }))
    .catch((error) => {
      const serialized = serializeError(error);
      reportError("runtime-message-failed", serialized, true);
      sendResponse({ ok: false, error: serialized, status: getStatusSnapshot() });
    });

  return true;
});

async function handleRuntimeMessage(message) {
  if (message.type !== "control") {
    throw new Error(`Unsupported offscreen message type: ${message.type}`);
  }

  if (message.command === "start") {
    const status = await startCapture(message);
    return { status };
  }

  if (message.command === "stop") {
    const status = await stopCapture(message.reason || "manual-stop");
    return { status };
  }

  if (message.command === "status") {
    return { status: getStatusSnapshot() };
  }

  throw new Error(`Unsupported offscreen control command: ${message.command}`);
}

async function startCapture(message) {
  if (!message.streamId) {
    throw new Error("Missing tabCapture streamId.");
  }

  if (state.active) {
    await stopCapture("restart");
  }

  resetSession({
    sessionId: createSessionId(),
    tab: message.tab || null,
    wsUrl: message.wsUrl || DEFAULT_WS_URL,
  });

  notifyBackground("capturing").catch(console.error);

  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: "tab",
          chromeMediaSourceId: message.streamId,
        },
      },
      video: false,
    });

    if (state.stream.getAudioTracks().length === 0) {
      throw new Error("Captured Google Meet tab stream did not include audio.");
    }

    state.active = true;
    state.startedAt = new Date().toISOString();
    state.realtimeStatus = "capturing-tab";

    state.originalAudio = new WebAudioOutput(state.stream, ORIGINAL_VOLUME_PERCENT);
    state.translatedAudio = new WebAudioOutput(null, TRANSLATED_VOLUME_PERCENT, () => {
      state.lastSignalAt = new Date().toISOString();
      sendStatus("translating", "Translated return audio is playing locally.");
      notifyBackground("translating").catch(console.error);
    });

    for (const track of state.stream.getTracks()) {
      track.addEventListener("ended", () => {
        if (!state.active) {
          return;
        }

        reportError("media-track-ended", { message: "Chrome ended the captured media track." }, true);
        stopCapture("media-track-ended").catch((error) =>
          reportError("media-track-ended-stop-failed", serializeError(error), true),
        );
      });
    }

    connectWebSocket();
    void state.originalAudio.play().catch(() => undefined);
    await startRealtimeReturnTranslation();

    return getStatusSnapshot();
  } catch (error) {
    const serialized = serializeError(error);
    await stopCapture("start-failed");
    reportError("start-failed", serialized, false);
    throw error;
  }
}

async function startRealtimeReturnTranslation() {
  state.realtimeClient = new RealtimeReturnClient({
    sourceLanguage: SOURCE_LANGUAGE,
    targetLanguage: TARGET_LANGUAGE,
    voice: VOICE,
    instructions: buildRealtimeInstructions(),
    onStatusChange: (status) => {
      state.realtimeStatus = status;
      sendStatus(mapRealtimeStatus(status), `Return translation status: ${status}.`);
      notifyBackground(mapRealtimeStatus(status)).catch(console.error);
    },
    onError: (error) => {
      reportError("realtime-return-failed", serializeError(error), true);
    },
    onRemoteStream: (stream) => {
      state.translatedAudio?.setStream(stream);
      void state.translatedAudio?.play().catch(() => undefined);
    },
  });

  await state.realtimeClient.connect(state.stream);
}

async function stopCapture(reason = "manual-stop", control = {}) {
  if (state.wsOpen) {
    sendControlAck({
      controlId: control.controlId || `local-stop-${Date.now()}`,
      action: "stop",
      accepted: true,
      stateOverride: "stopped",
    });
    sendStatus("stopped", reason);
  }

  state.active = false;
  state.stoppedAt = new Date().toISOString();
  state.realtimeStatus = "stopped";
  clearReconnectTimer();

  state.realtimeClient?.disconnect();
  state.realtimeClient = null;

  state.originalAudio?.dispose();
  state.originalAudio = null;
  state.translatedAudio?.dispose();
  state.translatedAudio = null;

  if (state.stream) {
    for (const track of state.stream.getTracks()) {
      track.stop();
    }
  }

  if (state.ws) {
    state.ws.onopen = null;
    state.ws.onmessage = null;
    state.ws.onerror = null;
    state.ws.onclose = null;
    if (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING) {
      state.ws.close(1000, reason);
    }
  }

  const status = getStatusSnapshot("stopped", reason);
  clearMediaState();
  notifyBackground("stopped").catch(console.error);
  return status;
}

function connectWebSocket() {
  if (!state.active || state.ws?.readyState === WebSocket.OPEN || state.ws?.readyState === WebSocket.CONNECTING) {
    return;
  }

  clearReconnectTimer();

  const ws = new WebSocket(state.wsUrl);
  state.ws = ws;
  state.wsOpen = false;

  ws.onopen = () => {
    state.wsOpen = true;
    state.reconnectAttempts = 0;
    state.lastError = null;
    sendHandshake();
    sendStatus(mapRealtimeStatus(state.realtimeStatus), "Meet return capture connected to local app.");
    notifyBackground(mapRealtimeStatus(state.realtimeStatus)).catch(console.error);
  };

  ws.onmessage = (event) => {
    handleWebSocketMessage(event.data).catch((error) =>
      reportError("websocket-message-failed", serializeError(error), true),
    );
  };

  ws.onerror = () => {
    state.lastError = {
      name: "WebSocketError",
      message: `Could not connect to ${state.wsUrl}`,
    };
    notifyBackground(mapRealtimeStatus(state.realtimeStatus)).catch(console.error);
  };

  ws.onclose = () => {
    state.wsOpen = false;
    state.handshakeAccepted = false;
    if (state.active) {
      scheduleReconnect();
    }
  };
}

function scheduleReconnect() {
  clearReconnectTimer();
  const delay = Math.min(RECONNECT_BASE_DELAY_MS * 2 ** state.reconnectAttempts, RECONNECT_MAX_DELAY_MS);
  state.reconnectAttempts += 1;
  state.reconnectTimer = setTimeout(connectWebSocket, delay);
}

function clearReconnectTimer() {
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
}

async function handleWebSocketMessage(raw) {
  if (typeof raw !== "string") {
    return;
  }

  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return;
  }

  if (message.type === "meet-tab-audio.handshake.accepted") {
    state.handshakeAccepted = true;
    sendStatus(mapRealtimeStatus(state.realtimeStatus), "Handshake accepted by local app.");
    return;
  }

  if (message.type === "meet-tab-audio.handshake.rejected") {
    reportError("invalid-handshake", message.error || { message: "Handshake rejected by local app." }, false);
    await stopCapture("handshake-rejected");
    return;
  }

  if (message.type === "meet-tab-audio.control") {
    await handleSharedControlMessage(message);
    return;
  }

  if (message.type === "meet-tab-audio.heartbeat") {
    sendHeartbeat();
    return;
  }

  if (message.type === "meet-tab-audio.status") {
    sendStatus(mapRealtimeStatus(state.realtimeStatus), "Status requested by local app.");
    return;
  }

  if (message.type === "control") {
    if (message.command === "stop") {
      await stopCapture("app-control-stop");
      return;
    }

    if (message.command === "status") {
      sendStatus(mapRealtimeStatus(state.realtimeStatus), "Status requested by local app.");
      return;
    }

    if (message.command === "ping") {
      sendHeartbeat();
    }
  }
}

async function handleSharedControlMessage(message) {
  if (message.action === "stop") {
    await stopCapture(message.reason || "app-control-stop", { controlId: message.controlId });
    return;
  }

  if (message.action === "start" || message.action === "resume") {
    sendControlAck({ controlId: message.controlId, action: message.action, accepted: true });
    sendStatus(mapRealtimeStatus(state.realtimeStatus), `Control ${message.action} acknowledged.`);
    return;
  }

  if (message.action === "pause") {
    sendControlAck({
      controlId: message.controlId,
      action: "pause",
      accepted: false,
      error: {
        code: "internal-error",
        message: "Pause is not supported by this Meet return translation extension.",
        recoverable: true,
      },
    });
  }
}

function sendHandshake() {
  sendJson({
    type: "meet-tab-audio.handshake.request",
    protocolVersion: PROTOCOL_VERSION,
    sessionId: state.sessionId,
    sentAt: Date.now(),
    role: ROLE,
    extension: {
      extensionId: chrome.runtime.id,
      extensionVersion: getExtensionVersion(),
      browserName: "chrome",
    },
    capture: {
      source: "google-meet-tab",
      format: getAudioFormat(),
      tab: getTabInfo(),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    supportedFormats: [getAudioFormat()],
  });
}

function sendControlAck({ controlId, action, accepted, stateOverride, error }) {
  sendJson({
    type: "meet-tab-audio.control.ack",
    protocolVersion: PROTOCOL_VERSION,
    sessionId: state.sessionId,
    sentAt: Date.now(),
    role: ROLE,
    controlId: controlId || `extension-control-${Date.now()}`,
    action,
    accepted,
    state: getBridgeState(stateOverride),
    error,
  });
}

function sendHeartbeat() {
  sendJson({
    type: "meet-tab-audio.heartbeat",
    protocolVersion: PROTOCOL_VERSION,
    sessionId: state.sessionId,
    sentAt: Date.now(),
    role: ROLE,
    connection: getBridgeState().connection,
  });
}

function sendStatus(status, message) {
  sendJson({
    type: "meet-tab-audio.status",
    protocolVersion: PROTOCOL_VERSION,
    sessionId: state.sessionId,
    sentAt: Date.now(),
    role: ROLE,
    state: getBridgeState(status),
    stats: {
      chunksReceived: 0,
      chunksDropped: 0,
      bytesReceived: 0,
    },
    message,
  });
}

function sendJson(message) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    return false;
  }

  state.ws.send(JSON.stringify(message));
  return true;
}

function reportError(code, error, notify) {
  const errorPayload = normalizeErrorPayload(code, error, notify);
  state.lastError = {
    name: error?.name || "Error",
    message: errorPayload.message,
  };
  state.realtimeStatus = "error";

  sendJson({
    type: "meet-tab-audio.error",
    protocolVersion: PROTOCOL_VERSION,
    sessionId: state.sessionId,
    sentAt: Date.now(),
    role: ROLE,
    error: errorPayload,
    state: getBridgeState("error"),
  });

  if (notify) {
    notifyBackground("error", state.lastError).catch(console.error);
  }
}

async function notifyBackground(status, error) {
  await chrome.runtime.sendMessage({
    target: "background",
    type: "status-event",
    status: getStatusSnapshot(status, undefined, error),
  });
}

function getAudioFormat() {
  return {
    sampleRate: 48000,
    channelCount: 1,
    channelLayout: "mono",
    encoding: "webrtc-tab-audio",
  };
}

function getExtensionVersion() {
  const getManifest = chrome.runtime?.getManifest;
  if (typeof getManifest !== "function") {
    return "0.1.0";
  }

  return getManifest.call(chrome.runtime)?.version || "0.1.0";
}

function getTabInfo() {
  let origin;
  try {
    origin = state.tab?.url ? new URL(state.tab.url).origin : undefined;
  } catch {
    origin = undefined;
  }

  return {
    tabId: state.tab?.id,
    url: state.tab?.url,
    title: state.tab?.title,
    origin,
  };
}

function getBridgeState(status) {
  const internalStatus = status || getStatusSnapshot().status;

  return {
    connection: getConnectionState(internalStatus),
    capture: getCaptureState(internalStatus),
    translation: getTranslationState(internalStatus),
    playback: getPlaybackState(internalStatus),
  };
}

function getConnectionState(status) {
  if (status === "error") {
    return "error";
  }

  if (status === "stopped") {
    return "stopped";
  }

  if (state.wsOpen) {
    return state.handshakeAccepted ? "streaming" : "handshaking";
  }

  return state.active ? "connecting" : "idle";
}

function getCaptureState(status) {
  if (status === "error") {
    return "error";
  }

  if (status === "stopped") {
    return "ended";
  }

  return state.active ? "capturing" : "idle";
}

function getTranslationState(status) {
  if (status === "error" || status === "stopped") {
    return status;
  }

  if (status === "translating") {
    return "translating";
  }

  if (status === "connecting" || status === "requesting-session" || status === "connected") {
    return status;
  }

  return state.active ? "connecting" : "idle";
}

function getPlaybackState(status) {
  if (status === "stopped") {
    return "stopped";
  }

  if (status === "error") {
    return "error";
  }

  return state.active ? "playing-local" : "idle";
}

function normalizeErrorPayload(code, error, recoverable) {
  return {
    code: mapErrorCode(code),
    message: error?.message || String(error),
    recoverable,
    details: {
      sourceCode: code,
      name: error?.name,
      stack: error?.stack,
    },
  };
}

function mapErrorCode(code) {
  switch (code) {
    case "start-failed":
      return "capture-not-available";
    case "invalid-handshake":
      return "invalid-handshake";
    case "media-track-ended":
      return "capture-ended";
    case "realtime-return-failed":
      return "internal-error";
    case "websocket-message-failed":
    case "runtime-message-failed":
    default:
      return "internal-error";
  }
}

function getStatusSnapshot(statusOverride, reason, errorOverride) {
  let status = statusOverride;

  if (!status) {
    if (!state.active) {
      status = "stopped";
    } else {
      status = mapRealtimeStatus(state.realtimeStatus);
    }
  }

  return {
    source: ROLE,
    active: state.active,
    status,
    reason,
    sessionId: state.sessionId,
    streamId: state.streamId,
    tab: state.tab,
    startedAt: state.startedAt,
    stoppedAt: state.stoppedAt,
    lastChunkAt: state.lastSignalAt,
    audio: {
      format: "webrtc-tab-audio",
      sourceLanguage: SOURCE_LANGUAGE,
      targetLanguage: TARGET_LANGUAGE,
      originalVolume: ORIGINAL_VOLUME_PERCENT,
      translatedVolume: TRANSLATED_VOLUME_PERCENT,
    },
    websocket: {
      url: state.wsUrl,
      connected: state.wsOpen,
      reconnectAttempts: state.reconnectAttempts,
    },
    error: errorOverride || state.lastError,
  };
}

function resetSession({ sessionId, tab, wsUrl }) {
  state.active = false;
  state.sessionId = sessionId;
  state.streamId = `meet-return-${sessionId}`;
  state.tab = tab;
  state.wsUrl = wsUrl;
  state.handshakeAccepted = false;
  state.startedAt = null;
  state.stoppedAt = null;
  state.lastSignalAt = null;
  state.lastError = null;
  state.realtimeStatus = "idle";
}

function clearMediaState() {
  state.stream = null;
  state.ws = null;
  state.wsOpen = false;
  state.handshakeAccepted = false;
}

function createSessionId() {
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function serializeError(error) {
  return {
    name: error?.name || "Error",
    message: error?.message || String(error),
    stack: error?.stack,
  };
}

function buildRealtimeInstructions() {
  return [
    "Translate the incoming Google Meet English audio into Portuguese in real time.",
    "Only speak the Portuguese translation.",
    "Do not repeat the English original.",
    "Do not explain, summarize, answer questions, or say punctuation names.",
    "Keep the spoken output natural for a live meeting.",
  ].join(" ");
}

function mapRealtimeStatus(status) {
  switch (status) {
    case "requesting-session":
      return "requesting-session";
    case "connecting":
      return "connecting";
    case "connected":
      return "connected";
    case "translating":
      return "translating";
    case "closing":
    case "closed":
    case "disconnected":
    case "stopped":
      return "stopped";
    case "error":
      return "error";
    case "capturing-tab":
    default:
      return state.active ? "capturing" : "stopped";
  }
}

class RealtimeReturnClient {
  constructor(options) {
    this.options = options;
    this.status = "idle";
    this.peerConnection = null;
    this.dataChannel = null;
    this.inputStream = null;
    this.remoteStream = null;
  }

  async connect(inputStream) {
    this.disconnect();

    try {
      this.inputStream = inputStream;
      this.setStatus("requesting-session");
      const session = await this.requestSession();

      this.setStatus("connecting");
      const peerConnection = new RTCPeerConnection();
      const remoteStream = new MediaStream();
      const dataChannel = peerConnection.createDataChannel("oai-events");

      this.peerConnection = peerConnection;
      this.remoteStream = remoteStream;
      this.dataChannel = dataChannel;

      dataChannel.addEventListener("open", () => {
        this.sendSessionUpdate();
      });
      dataChannel.addEventListener("message", (event) => {
        const payload = parseRealtimeDataChannelEvent(event.data);
        if (payload?.error?.message) {
          this.reportError(new Error(payload.error.message));
          return;
        }

        if (this.status === "connected") {
          this.setStatus("translating");
        }
      });

      peerConnection.addEventListener("track", (event) => {
        addTrackToRemoteStream(remoteStream, event.track);
        event.streams[0]?.getTracks().forEach((track) => addTrackToRemoteStream(remoteStream, track));
        this.options.onRemoteStream?.(remoteStream);
        this.setStatus("translating");
      });

      peerConnection.addEventListener("connectionstatechange", () => {
        if (peerConnection.connectionState === "connected") {
          this.setStatus("connected");
        }

        if (["failed", "disconnected"].includes(peerConnection.connectionState)) {
          this.reportError(new Error(`Realtime peer connection ${peerConnection.connectionState}.`));
        }
      });

      inputStream.getAudioTracks().forEach((track) => {
        peerConnection.addTrack(track, inputStream);
      });
      ensureRemoteAudioReceiver(peerConnection);

      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);

      if (!offer.sdp) {
        throw new Error("WebRTC offer did not include SDP.");
      }

      const response = await fetch(OPENAI_REALTIME_TRANSLATIONS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.clientSecret}`,
          "Content-Type": "application/sdp",
        },
        body: offer.sdp,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(`OpenAI Realtime translation failed with ${response.status}${text ? `: ${text}` : ""}`);
      }

      await peerConnection.setRemoteDescription({
        type: "answer",
        sdp: await response.text(),
      });

      return remoteStream;
    } catch (error) {
      this.reportError(error);
      this.disconnectAfterFailure();
      throw error;
    }
  }

  disconnect() {
    this.dataChannel?.close();
    this.dataChannel = null;
    this.peerConnection?.getSenders().forEach((sender) => sender.track?.stop());
    this.peerConnection?.close();
    this.peerConnection = null;
    this.inputStream = null;
    this.remoteStream = null;

    if (this.status !== "idle" && this.status !== "closed") {
      this.setStatus("closed");
    }
  }

  disconnectAfterFailure() {
    this.dataChannel?.close();
    this.dataChannel = null;
    this.peerConnection?.close();
    this.peerConnection = null;
    this.remoteStream = null;
  }

  async requestSession() {
    const response = await fetch(REALTIME_SESSION_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sourceLanguage: this.options.sourceLanguage,
        targetLanguage: this.options.targetLanguage,
        voice: this.options.voice,
        instructions: this.options.instructions,
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || `Realtime session request failed with ${response.status}.`);
    }

    if (!payload.clientSecret) {
      throw new Error("Realtime session response did not include a client secret.");
    }

    return payload;
  }

  sendSessionUpdate() {
    if (this.dataChannel?.readyState !== "open") {
      return;
    }

    this.dataChannel.send(
      JSON.stringify({
        type: "session.update",
        session: {
          audio: {
            output: {
              language: "pt",
            },
          },
        },
      }),
    );
  }

  setStatus(status) {
    if (this.status === status) {
      return;
    }

    this.status = status;
    this.options.onStatusChange?.(status);
  }

  reportError(error) {
    const normalized = error instanceof Error ? error : new Error(String(error));
    this.setStatus("error");
    this.options.onError?.(normalized);
  }
}

class WebAudioOutput {
  static context = null;

  constructor(stream, volumePercent, onAudioSignal) {
    this.fallbackAudio = document.createElement("audio");
    this.gain = WebAudioOutput.getContext().createGain();
    this.analyser = null;
    this.signalTimer = null;
    this.source = null;
    this.stream = null;
    this.onAudioSignal = onAudioSignal;

    this.gain.connect(WebAudioOutput.getContext().destination);
    this.fallbackAudio.autoplay = true;
    this.fallbackAudio.muted = false;
    this.fallbackAudio.setAttribute("playsinline", "true");
    document.body.appendChild(this.fallbackAudio);

    this.setVolume(volumePercent);
    this.setStream(stream);
  }

  setStream(stream) {
    this.stopSignalMonitor();
    this.source?.disconnect();
    this.source = null;
    this.analyser = null;
    this.stream = stream;
    this.fallbackAudio.srcObject = stream;

    if (!stream) {
      return;
    }

    this.source = WebAudioOutput.getContext().createMediaStreamSource(stream);
    if (this.onAudioSignal) {
      this.analyser = WebAudioOutput.getContext().createAnalyser();
      this.analyser.fftSize = 512;
      this.source.connect(this.analyser);
      this.analyser.connect(this.gain);
      this.startSignalMonitor();
    } else {
      this.source.connect(this.gain);
    }
  }

  setVolume(volumePercent) {
    const volume = Math.max(0, Math.min(1, volumePercent / 100));
    this.gain.gain.value = volume;
    this.fallbackAudio.volume = volume;
  }

  async play() {
    const context = WebAudioOutput.getContext();
    try {
      if (context.state === "suspended") {
        await context.resume();
      }

      if (context.state === "running") {
        this.fallbackAudio.pause();
        return;
      }
    } catch {
      // Fall through to the audio element fallback below.
    }

    await this.fallbackAudio.play().catch(() => undefined);
  }

  dispose() {
    this.stopSignalMonitor();
    this.source?.disconnect();
    this.gain.disconnect();
    this.fallbackAudio.pause();
    this.fallbackAudio.srcObject = null;
    this.fallbackAudio.remove();
    this.stream = null;
  }

  static getContext() {
    WebAudioOutput.context ??= new AudioContext();
    return WebAudioOutput.context;
  }

  startSignalMonitor() {
    if (!this.analyser || !this.onAudioSignal) {
      return;
    }

    const samples = new Uint8Array(this.analyser.fftSize);
    this.signalTimer = window.setInterval(() => {
      if (!this.analyser || !this.onAudioSignal) {
        return;
      }

      this.analyser.getByteTimeDomainData(samples);
      const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value - 128)), 0);
      if (peak > 3) {
        this.onAudioSignal();
      }
    }, 250);
  }

  stopSignalMonitor() {
    if (this.signalTimer) {
      window.clearInterval(this.signalTimer);
      this.signalTimer = null;
    }

    this.analyser?.disconnect();
  }
}

function addTrackToRemoteStream(stream, track) {
  if (!stream.getTracks().includes(track)) {
    stream.addTrack(track);
  }
}

function ensureRemoteAudioReceiver(peerConnection) {
  const transceivers = peerConnection.getTransceivers?.() ?? [];
  const hasReceiver = transceivers.some((transceiver) => {
    const direction = transceiver.direction;
    const isAudio = transceiver.receiver.track?.kind === "audio";
    return isAudio && (direction === "recvonly" || direction === "sendrecv");
  });

  if (!hasReceiver) {
    peerConnection.addTransceiver?.("audio", { direction: "recvonly" });
  }
}

function parseRealtimeDataChannelEvent(data) {
  if (typeof data !== "string") {
    return null;
  }

  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}
