import { EventEmitter } from "node:events";
import http, { type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import type { Socket } from "node:net";

import {
  DEFAULT_MEET_TAB_AUDIO_CHANNEL_COUNT,
  DEFAULT_MEET_TAB_AUDIO_CHUNK_DURATION_MS,
  DEFAULT_MEET_TAB_AUDIO_SAMPLE_RATE,
  LEGACY_MEET_TAB_AUDIO_WS_PATH,
  LOCAL_MEET_TAB_AUDIO_CHUNKS_PATH,
  LOCAL_MEET_TAB_AUDIO_HEALTH_PATH,
  LOCAL_MEET_TAB_AUDIO_PORT,
  LOCAL_MEET_TAB_AUDIO_WS_PATH,
  MEET_TAB_AUDIO_PROTOCOL_VERSION,
  type MeetTabAudioAppToExtensionMessage,
} from "../shared/meet-tab-audio";

export const MEET_TAB_AUDIO_HOST = "127.0.0.1";
export const MEET_TAB_AUDIO_PORT = LOCAL_MEET_TAB_AUDIO_PORT;
export const MEET_TAB_AUDIO_PATH = LOCAL_MEET_TAB_AUDIO_WS_PATH;

const DEFAULT_MAX_BODY_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_BUFFERED_CHUNKS = 256;

export type MeetTabAudioCaptureStatus =
  | "idle"
  | "connected"
  | "capturing"
  | "paused"
  | "stopped"
  | "error"
  | (string & {});

export interface MeetTabAudioFormat {
  mimeType?: string;
  codec?: string;
  sampleRate?: number;
  channels?: number;
  sampleFormat?: string;
}

export interface MeetTabAudioHandshake {
  connectionId: string;
  extensionId?: string;
  clientSessionId?: string;
  tabId?: number;
  meetingUrl?: string;
  format?: MeetTabAudioFormat;
  receivedAt: number;
}

export interface MeetTabAudioChunk {
  connectionId: string;
  data: Buffer;
  sequence?: number;
  timestampMs?: number;
  mimeType?: string;
  format?: MeetTabAudioFormat;
  receivedAt: number;
}

export interface MeetTabAudioHttpChunk {
  connectionId: string;
  dataBase64: string;
  sequence?: number;
  timestampMs?: number;
  mimeType?: string;
  format?: MeetTabAudioFormat;
  receivedAt: number;
}

export interface MeetTabAudioStatusMessage {
  connectionId?: string;
  status: MeetTabAudioCaptureStatus;
  message?: string;
  timestampMs?: number;
  receivedAt: number;
}

export interface MeetTabAudioErrorMessage {
  connectionId?: string;
  code?: string;
  message: string;
  recoverable?: boolean;
  timestampMs?: number;
  receivedAt: number;
}

export interface MeetTabAudioConnectionState {
  connected: boolean;
  status: MeetTabAudioCaptureStatus;
  connectionId?: string;
  extensionId?: string;
  clientSessionId?: string;
  tabId?: number;
  meetingUrl?: string;
  format?: MeetTabAudioFormat;
  connectedAt?: number;
  lastSeenAt?: number;
  lastError?: MeetTabAudioErrorMessage;
  chunkCount: number;
  totalBytes: number;
  bufferedChunkCount: number;
  bufferedBytes: number;
  droppedChunkCount: number;
}

export type MeetTabAudioBridgeEvent =
  | {
      type: "handshake";
      handshake: MeetTabAudioHandshake;
      state: MeetTabAudioConnectionState;
    }
  | {
      type: "audio";
      chunk: MeetTabAudioChunk;
      state: MeetTabAudioConnectionState;
    }
  | {
      type: "status";
      status: MeetTabAudioStatusMessage;
      state: MeetTabAudioConnectionState;
    }
  | {
      type: "error";
      error: MeetTabAudioErrorMessage;
      state: MeetTabAudioConnectionState;
    };

export type MeetTabAudioSubscriber = (event: MeetTabAudioBridgeEvent) => void;
export type MeetTabAudioChunkSubscriber = (chunk: MeetTabAudioChunk) => void;
export type MeetTabAudioStatusSubscriber = (
  state: MeetTabAudioConnectionState,
  event: Exclude<MeetTabAudioBridgeEvent, { type: "audio" }>,
) => void;

export interface MeetTabAudioBridgeOptions {
  maxBufferedChunks?: number;
  now?: () => number;
}

export interface MeetTabAudioServerOptions extends MeetTabAudioBridgeOptions {
  host?: string;
  port?: number;
  bridge?: MeetTabAudioBridge;
  maxBodyBytes?: number;
}

export interface StartedMeetTabAudioServer {
  server: Server;
  bridge: MeetTabAudioBridge;
  host: string;
  port: number;
  url: string;
  wsUrl: string;
  close: () => Promise<void>;
}

export interface MeetTabAudioHandshakeMessage {
  type: "handshake";
  extensionId?: string;
  clientSessionId?: string;
  tabId?: number;
  meetingUrl?: string;
  format?: MeetTabAudioFormat;
}

export interface MeetTabAudioChunkMessage {
  type: "audio";
  audioBase64: string;
  sequence?: number;
  timestampMs?: number;
  mimeType?: string;
  format?: MeetTabAudioFormat;
}

export interface MeetTabAudioStatusClientMessage {
  type: "status";
  status: MeetTabAudioCaptureStatus;
  message?: string;
  timestampMs?: number;
}

export interface MeetTabAudioErrorClientMessage {
  type: "error";
  code?: string;
  message: string;
  recoverable?: boolean;
  timestampMs?: number;
}

export type MeetTabAudioClientMessage =
  | MeetTabAudioHandshakeMessage
  | MeetTabAudioChunkMessage
  | MeetTabAudioStatusClientMessage
  | MeetTabAudioErrorClientMessage;

export interface MeetTabAudioAcceptResult {
  accepted: true;
  connectionId?: string;
  state: MeetTabAudioConnectionState;
}

export class MeetTabAudioProtocolError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "MeetTabAudioProtocolError";
  }
}

class RequestBodyTooLargeError extends Error {
  constructor() {
    super("Request body is too large.");
    this.name = "RequestBodyTooLargeError";
  }
}

export class MeetTabAudioBridge {
  private readonly emitter = new EventEmitter();
  private readonly maxBufferedChunks: number;
  private readonly now: () => number;
  private state: MeetTabAudioConnectionState = createInitialState();
  private bufferedChunks: MeetTabAudioChunk[] = [];

  constructor(options: MeetTabAudioBridgeOptions = {}) {
    const maxBufferedChunks = options.maxBufferedChunks ?? DEFAULT_MAX_BUFFERED_CHUNKS;
    if (!Number.isInteger(maxBufferedChunks) || maxBufferedChunks < 0) {
      throw new Error("maxBufferedChunks must be a non-negative integer.");
    }

    this.maxBufferedChunks = maxBufferedChunks;
    this.now = options.now ?? Date.now;
  }

  getState(): MeetTabAudioConnectionState {
    return cloneState(this.state);
  }

  getBufferedChunks(): MeetTabAudioChunk[] {
    return this.bufferedChunks.map(cloneChunk);
  }

  subscribe(listener: MeetTabAudioSubscriber): () => void {
    this.emitter.on("event", listener);
    return () => {
      this.emitter.off("event", listener);
    };
  }

  subscribeAudioChunks(listener: MeetTabAudioChunkSubscriber): () => void {
    const eventListener: MeetTabAudioSubscriber = (event) => {
      if (event.type === "audio") {
        listener(cloneChunk(event.chunk));
      }
    };

    return this.subscribe(eventListener);
  }

  subscribeStatus(listener: MeetTabAudioStatusSubscriber): () => void {
    const eventListener: MeetTabAudioSubscriber = (event) => {
      if (event.type !== "audio") {
        listener(cloneState(event.state), event);
      }
    };

    return this.subscribe(eventListener);
  }

  acceptMessage(rawMessage: unknown): MeetTabAudioAcceptResult {
    const message = parseMeetTabAudioMessage(rawMessage);

    switch (message.type) {
      case "handshake":
        return this.acceptHandshake(message);
      case "audio":
        return this.acceptAudioChunk(message);
      case "status":
        return this.acceptStatus(message);
      case "error":
        return this.acceptError(message);
    }
  }

  reset(): void {
    this.state = createInitialState();
    this.bufferedChunks = [];
  }

  markDisconnected(connectionId?: string, message = "Meet tab audio WebSocket disconnected."): void {
    if (connectionId && this.state.connectionId && this.state.connectionId !== connectionId) {
      return;
    }

    if (!this.state.connected || isTerminalStatus(this.state.status)) {
      return;
    }

    const receivedAt = this.now();
    const status: MeetTabAudioStatusMessage = {
      connectionId: this.state.connectionId,
      status: "disconnected",
      message,
      receivedAt,
    };

    this.state.connected = false;
    this.state.status = status.status;
    this.state.lastSeenAt = receivedAt;

    this.emit({
      type: "status",
      status,
      state: this.getState(),
    });
  }

  private acceptHandshake(message: MeetTabAudioHandshakeMessage): MeetTabAudioAcceptResult {
    const receivedAt = this.now();
    const connectionId = randomUUID();
    const handshake: MeetTabAudioHandshake = {
      connectionId,
      extensionId: message.extensionId,
      clientSessionId: message.clientSessionId,
      tabId: message.tabId,
      meetingUrl: message.meetingUrl,
      format: cloneFormat(message.format),
      receivedAt,
    };

    this.bufferedChunks = [];
    this.state = {
      connected: true,
      status: "connected",
      connectionId,
      extensionId: handshake.extensionId,
      clientSessionId: handshake.clientSessionId,
      tabId: handshake.tabId,
      meetingUrl: handshake.meetingUrl,
      format: cloneFormat(handshake.format),
      connectedAt: receivedAt,
      lastSeenAt: receivedAt,
      chunkCount: 0,
      totalBytes: 0,
      bufferedChunkCount: 0,
      bufferedBytes: 0,
      droppedChunkCount: 0,
    };

    this.emit({
      type: "handshake",
      handshake,
      state: this.getState(),
    });

    return {
      accepted: true,
      connectionId,
      state: this.getState(),
    };
  }

  private acceptAudioChunk(message: MeetTabAudioChunkMessage): MeetTabAudioAcceptResult {
    if (!this.state.connected || !this.state.connectionId) {
      throw new MeetTabAudioProtocolError("Handshake required before audio chunks.", 409);
    }

    const receivedAt = this.now();
    const data = decodeBase64Audio(message.audioBase64);
    const chunk: MeetTabAudioChunk = {
      connectionId: this.state.connectionId,
      data,
      sequence: message.sequence,
      timestampMs: message.timestampMs,
      mimeType: message.mimeType,
      format: cloneFormat(message.format),
      receivedAt,
    };

    this.bufferedChunks.push(chunk);
    this.state.bufferedBytes += chunk.data.byteLength;

    while (this.bufferedChunks.length > this.maxBufferedChunks) {
      const dropped = this.bufferedChunks.shift();
      if (dropped) {
        this.state.bufferedBytes -= dropped.data.byteLength;
        this.state.droppedChunkCount += 1;
      }
    }

    this.state.lastSeenAt = receivedAt;
    if (message.format) {
      this.state.format = cloneFormat(message.format);
    }
    this.state.chunkCount += 1;
    this.state.totalBytes += chunk.data.byteLength;
    this.state.bufferedChunkCount = this.bufferedChunks.length;

    this.emit({
      type: "audio",
      chunk: cloneChunk(chunk),
      state: this.getState(),
    });

    return {
      accepted: true,
      connectionId: this.state.connectionId,
      state: this.getState(),
    };
  }

  private acceptStatus(message: MeetTabAudioStatusClientMessage): MeetTabAudioAcceptResult {
    const receivedAt = this.now();
    const status: MeetTabAudioStatusMessage = {
      connectionId: this.state.connectionId,
      status: message.status,
      message: message.message,
      timestampMs: message.timestampMs,
      receivedAt,
    };

    this.state.status = message.status;
    this.state.lastSeenAt = receivedAt;
    if (isTerminalStatus(message.status)) {
      this.state.connected = false;
    }

    this.emit({
      type: "status",
      status,
      state: this.getState(),
    });

    return {
      accepted: true,
      connectionId: this.state.connectionId,
      state: this.getState(),
    };
  }

  private acceptError(message: MeetTabAudioErrorClientMessage): MeetTabAudioAcceptResult {
    const receivedAt = this.now();
    const error: MeetTabAudioErrorMessage = {
      connectionId: this.state.connectionId,
      code: message.code,
      message: message.message,
      recoverable: message.recoverable,
      timestampMs: message.timestampMs,
      receivedAt,
    };

    this.state.status = "error";
    this.state.lastSeenAt = receivedAt;
    this.state.lastError = error;

    this.emit({
      type: "error",
      error,
      state: this.getState(),
    });

    return {
      accepted: true,
      connectionId: this.state.connectionId,
      state: this.getState(),
    };
  }

  private emit(event: MeetTabAudioBridgeEvent): void {
    this.emitter.emit("event", event);
  }
}

export async function startMeetTabAudioServer(
  options: MeetTabAudioServerOptions = {},
): Promise<StartedMeetTabAudioServer> {
  const host = options.host || MEET_TAB_AUDIO_HOST;
  const bridge =
    options.bridge ||
    new MeetTabAudioBridge({
      maxBufferedChunks: options.maxBufferedChunks,
      now: options.now,
    });
  const server = createMeetTabAudioServer(bridge, options);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? MEET_TAB_AUDIO_PORT, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Meet tab audio server did not bind to a TCP address.");
  }

  let closed = false;

  return {
    server,
    bridge,
    host,
    port: address.port,
    url: `http://${host}:${address.port}${MEET_TAB_AUDIO_PATH}`,
    wsUrl: `ws://${host}:${address.port}${MEET_TAB_AUDIO_PATH}`,
    close: () => {
      if (closed) {
        return Promise.resolve();
      }

      closed = true;
      bridge.reset();
      closeMeetTabAudioWebSocketClients(server);

      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

export function stopMeetTabAudioServer(server: StartedMeetTabAudioServer): Promise<void> {
  return server.close();
}

export function createMeetTabAudioServer(
  bridge = new MeetTabAudioBridge(),
  options: Pick<MeetTabAudioServerOptions, "maxBodyBytes"> = {},
): Server {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const websocketClients = new Set<Socket>();

  const server = http.createServer(async (request, response) => {
    setCorsHeaders(response);

    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }

    const path = request.url?.split("?")[0];
    if (request.method === "GET" && path === LOCAL_MEET_TAB_AUDIO_HEALTH_PATH) {
      writeJson(response, 200, {
        ok: true,
        websocket: MEET_TAB_AUDIO_PATH,
        state: bridge.getState(),
      });
      return;
    }

    if (request.method === "GET" && path === LOCAL_MEET_TAB_AUDIO_CHUNKS_PATH) {
      const afterReceivedAt = readAfterReceivedAt(request);
      const chunks = bridge
        .getBufferedChunks()
        .filter((chunk) => chunk.receivedAt > afterReceivedAt)
        .map(serializeHttpChunk);

      writeJson(response, 200, {
        ok: true,
        state: bridge.getState(),
        chunks,
      });
      return;
    }

    if (request.method !== "POST" || path !== MEET_TAB_AUDIO_PATH) {
      writeJson(response, 404, { error: "Not found" });
      return;
    }

    try {
      const body = await readJsonBody(request, maxBodyBytes);
      const result = bridge.acceptMessage(body);
      writeJson(response, 200, result);
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) {
        writeJson(response, 413, { error: error.message });
        return;
      }

      if (error instanceof SyntaxError) {
        writeJson(response, 400, { error: "Invalid JSON body." });
        return;
      }

      if (error instanceof MeetTabAudioProtocolError) {
        writeJson(response, error.statusCode, { error: error.message });
        return;
      }

      const message = error instanceof Error ? error.message : "Failed to receive Meet tab audio.";
      writeJson(response, 500, { error: message });
    }
  });

  server.on("upgrade", (request, socket) => {
    const networkSocket = socket as Socket;
    const path = request.url?.split("?")[0];
    if (!isSupportedWebSocketPath(path)) {
      rejectWebSocketUpgrade(networkSocket, 404, "Not found");
      return;
    }

    try {
      acceptMeetTabAudioWebSocket(request, networkSocket, bridge, websocketClients);
    } catch {
      rejectWebSocketUpgrade(networkSocket, 400, "Invalid WebSocket upgrade");
    }
  });

  (server as MeetTabAudioHttpServer).closeWebSocketClients = () => {
    for (const socket of websocketClients) {
      socket.destroy();
    }

    websocketClients.clear();
  };

  return server;
}

interface MeetTabAudioHttpServer extends Server {
  closeWebSocketClients?: () => void;
}

interface DecodedWebSocketFrame {
  final: boolean;
  opcode: number;
  payload: Buffer;
  remaining: Buffer;
}

const WEB_SOCKET_ACCEPT_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_WEBSOCKET_PAYLOAD_BYTES = DEFAULT_MAX_BODY_BYTES;

function closeMeetTabAudioWebSocketClients(server: Server): void {
  (server as MeetTabAudioHttpServer).closeWebSocketClients?.();
}

function isSupportedWebSocketPath(path: string | undefined): boolean {
  return path === MEET_TAB_AUDIO_PATH || path === LEGACY_MEET_TAB_AUDIO_WS_PATH;
}

function acceptMeetTabAudioWebSocket(
  request: IncomingMessage,
  socket: Socket,
  bridge: MeetTabAudioBridge,
  websocketClients: Set<Socket>,
): void {
  const key = request.headers["sec-websocket-key"];
  if (typeof key !== "string" || !key.trim()) {
    throw new Error("Missing Sec-WebSocket-Key.");
  }

  const accept = createWebSocketAcceptKey(key.trim());
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"),
  );
  socket.setNoDelay(true);
  websocketClients.add(socket);

  let buffered = Buffer.alloc(0);
  let connectionId: string | undefined;

  socket.on("data", (chunk) => {
    try {
      buffered = Buffer.concat([buffered, chunk]);

      while (buffered.byteLength > 0) {
        const frame = readWebSocketFrame(buffered);
        if (!frame) {
          break;
        }

        buffered = Buffer.from(frame.remaining);
        handleWebSocketFrame(frame);
      }
    } catch (error) {
      sendWebSocketJson(socket, createWebSocketErrorMessage(connectionId, error));
      closeWebSocket(socket, 1002, "protocol-error");
    }
  });

  socket.on("close", () => {
    websocketClients.delete(socket);
    bridge.markDisconnected(connectionId);
  });

  socket.on("error", () => {
    websocketClients.delete(socket);
  });

  function handleWebSocketFrame(frame: DecodedWebSocketFrame): void {
    if (frame.opcode === 0x8) {
      closeWebSocket(socket, 1000, "closing");
      return;
    }

    if (frame.opcode === 0x9) {
      writeWebSocketFrame(socket, frame.payload, 0xA);
      return;
    }

    if (frame.opcode === 0xA) {
      return;
    }

    if (frame.opcode !== 0x1 || !frame.final) {
      throw new MeetTabAudioProtocolError("Only complete text WebSocket frames are supported.");
    }

    const rawMessage = JSON.parse(frame.payload.toString("utf8")) as unknown;
    const result = bridge.acceptMessage(rawMessage);
    connectionId = result.connectionId ?? connectionId;

    if (isHandshakeMessage(rawMessage)) {
      const sessionId = readMessageSessionId(rawMessage) ?? connectionId ?? randomUUID();
      sendWebSocketJson(socket, createHandshakeAcceptedMessage(sessionId, result.state));
    }
  }
}

function createWebSocketAcceptKey(key: string): string {
  return createHash("sha1")
    .update(`${key}${WEB_SOCKET_ACCEPT_GUID}`)
    .digest("base64");
}

function readWebSocketFrame(buffer: Buffer): DecodedWebSocketFrame | null {
  if (buffer.byteLength < 2) {
    return null;
  }

  const firstByte = buffer[0] ?? 0;
  const secondByte = buffer[1] ?? 0;
  const final = Boolean(firstByte & 0x80);
  const opcode = firstByte & 0x0f;
  const masked = Boolean(secondByte & 0x80);
  let payloadLength = secondByte & 0x7f;
  let offset = 2;

  if (payloadLength === 126) {
    if (buffer.byteLength < offset + 2) {
      return null;
    }

    payloadLength = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (payloadLength === 127) {
    if (buffer.byteLength < offset + 8) {
      return null;
    }

    const bigLength = buffer.readBigUInt64BE(offset);
    if (bigLength > BigInt(MAX_WEBSOCKET_PAYLOAD_BYTES)) {
      throw new MeetTabAudioProtocolError("WebSocket payload is too large.", 413);
    }

    payloadLength = Number(bigLength);
    offset += 8;
  }

  if (!masked) {
    throw new MeetTabAudioProtocolError("Client WebSocket frames must be masked.");
  }

  if (payloadLength > MAX_WEBSOCKET_PAYLOAD_BYTES) {
    throw new MeetTabAudioProtocolError("WebSocket payload is too large.", 413);
  }

  if (buffer.byteLength < offset + 4 + payloadLength) {
    return null;
  }

  const mask = buffer.subarray(offset, offset + 4);
  offset += 4;

  const encodedPayload = buffer.subarray(offset, offset + payloadLength);
  const payload = Buffer.allocUnsafe(payloadLength);
  for (let index = 0; index < payloadLength; index += 1) {
    payload[index] = (encodedPayload[index] ?? 0) ^ (mask[index % 4] ?? 0);
  }

  return {
    final,
    opcode,
    payload,
    remaining: buffer.subarray(offset + payloadLength),
  };
}

function sendWebSocketJson(socket: Socket, payload: MeetTabAudioAppToExtensionMessage | unknown): void {
  if (socket.destroyed || !socket.writable) {
    return;
  }

  writeWebSocketFrame(socket, Buffer.from(JSON.stringify(payload), "utf8"), 0x1);
}

function writeWebSocketFrame(socket: Socket, payload: Buffer | string, opcode = 0x1): void {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8");
  let header: Buffer;

  if (data.byteLength < 126) {
    header = Buffer.from([0x80 | opcode, data.byteLength]);
  } else if (data.byteLength <= 0xffff) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(data.byteLength, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(data.byteLength), 2);
  }

  socket.write(Buffer.concat([header, data]));
}

function closeWebSocket(socket: Socket, code: number, reason: string): void {
  if (socket.destroyed) {
    return;
  }

  const reasonBuffer = Buffer.from(reason);
  const payload = Buffer.allocUnsafe(2 + reasonBuffer.byteLength);
  payload.writeUInt16BE(code, 0);
  reasonBuffer.copy(payload, 2);
  writeWebSocketFrame(socket, payload, 0x8);
  socket.end();
}

function rejectWebSocketUpgrade(socket: Socket, statusCode: number, message: string): void {
  socket.write(`HTTP/1.1 ${statusCode} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function isHandshakeMessage(rawMessage: unknown): boolean {
  if (!rawMessage || typeof rawMessage !== "object") {
    return false;
  }

  const type = (rawMessage as Record<string, unknown>).type;
  return type === "handshake" || type === "meet-tab-audio.handshake.request";
}

function readMessageSessionId(rawMessage: unknown): string | undefined {
  if (!rawMessage || typeof rawMessage !== "object") {
    return undefined;
  }

  const sessionId = (rawMessage as Record<string, unknown>).sessionId;
  return typeof sessionId === "string" && sessionId.trim() ? sessionId.trim() : undefined;
}

function createHandshakeAcceptedMessage(
  sessionId: string,
  state: MeetTabAudioConnectionState,
): MeetTabAudioAppToExtensionMessage {
  return {
    type: "meet-tab-audio.handshake.accepted",
    protocolVersion: MEET_TAB_AUDIO_PROTOCOL_VERSION,
    sessionId,
    sentAt: Date.now(),
    role: "electron-app",
    app: {
      appName: "ots-meet-translate",
    },
    acceptedFormat: toSharedAudioFormat(state.format),
    flowId: "meet-tab-en-pt",
  };
}

function createWebSocketErrorMessage(
  connectionId: string | undefined,
  error: unknown,
): MeetTabAudioAppToExtensionMessage {
  return {
    type: "meet-tab-audio.error",
    protocolVersion: MEET_TAB_AUDIO_PROTOCOL_VERSION,
    sessionId: connectionId ?? "unknown",
    sentAt: Date.now(),
    role: "electron-app",
    error: {
      code: error instanceof MeetTabAudioProtocolError ? "invalid-handshake" : "internal-error",
      message: error instanceof Error ? error.message : String(error),
      recoverable: false,
    },
    state: {
      connection: "error",
      capture: "error",
      translation: "idle",
      playback: "idle",
    },
  };
}

function toSharedAudioFormat(format: MeetTabAudioFormat | undefined) {
  const channelCount = format?.channels ?? DEFAULT_MEET_TAB_AUDIO_CHANNEL_COUNT;

  return {
    sampleRate: format?.sampleRate ?? DEFAULT_MEET_TAB_AUDIO_SAMPLE_RATE,
    channelCount,
    channelLayout: channelCount === 1 ? "mono" : "stereo",
    encoding: toSharedAudioEncoding(format?.sampleFormat),
    chunkDurationMs: DEFAULT_MEET_TAB_AUDIO_CHUNK_DURATION_MS,
  } as const;
}

function toSharedAudioEncoding(sampleFormat: string | undefined): "pcm_s16le" | "pcm_f32le" {
  return /f32|float/i.test(sampleFormat ?? "") ? "pcm_f32le" : "pcm_s16le";
}

export function parseMeetTabAudioMessage(rawMessage: unknown): MeetTabAudioClientMessage {
  const message = asRecord(rawMessage, "Message body must be a JSON object.");
  const type = readRequiredString(message, "type");

  switch (type) {
    case "meet-tab-audio.handshake.request":
      return parseSharedHandshakeMessage(message);
    case "meet-tab-audio.chunk":
      return parseSharedAudioChunkMessage(message);
    case "meet-tab-audio.status":
      return parseSharedStatusMessage(message);
    case "meet-tab-audio.error":
      return parseSharedErrorMessage(message);
    case "meet-tab-audio.heartbeat":
    case "meet-tab-audio.control.ack":
      return parseSharedStatusMessage(message);
    case "handshake":
      return {
        type,
        extensionId: readOptionalString(message, "extensionId"),
        clientSessionId: readOptionalString(message, "clientSessionId"),
        tabId: readOptionalInteger(message, "tabId"),
        meetingUrl: readOptionalString(message, "meetingUrl"),
        format: readOptionalAudioFormat(message, "format"),
      };
    case "audio":
      return {
        type,
        audioBase64: readRequiredAudioBase64(message),
        sequence: readOptionalInteger(message, "sequence"),
        timestampMs: readOptionalNumber(message, "timestampMs"),
        mimeType: readOptionalString(message, "mimeType"),
      };
    case "status":
      return {
        type,
        status: readRequiredString(message, "status"),
        message: readOptionalString(message, "message"),
        timestampMs: readOptionalNumber(message, "timestampMs"),
      };
    case "error":
      return {
        type,
        code: readOptionalString(message, "code"),
        message: readRequiredString(message, "message"),
        recoverable: readOptionalBoolean(message, "recoverable"),
        timestampMs: readOptionalNumber(message, "timestampMs"),
      };
    default:
      throw new MeetTabAudioProtocolError(`Unsupported Meet tab audio message type: ${type}.`);
  }
}

function parseSharedHandshakeMessage(
  message: Record<string, unknown>,
): MeetTabAudioHandshakeMessage {
  validateSharedProtocolVersion(message);
  const extension = readOptionalRecord(message, "extension");
  const capture = readOptionalRecord(message, "capture");
  const tab = capture ? readOptionalRecord(capture, "tab") : undefined;

  return {
    type: "handshake",
    extensionId: extension ? readOptionalString(extension, "extensionId") : undefined,
    clientSessionId: readOptionalString(message, "sessionId"),
    tabId: tab ? readOptionalInteger(tab, "tabId") : undefined,
    meetingUrl: tab ? readOptionalString(tab, "url") : undefined,
    format: capture ? readSharedAudioFormat(capture, "format") : undefined,
  };
}

function parseSharedAudioChunkMessage(message: Record<string, unknown>): MeetTabAudioChunkMessage {
  validateSharedProtocolVersion(message);
  const payload = asRecord(message.payload, "payload must be an object.");
  const encoding = readRequiredString(payload, "encoding");
  if (encoding !== "base64") {
    throw new MeetTabAudioProtocolError("Only base64 Meet tab audio chunks are supported.");
  }

  return {
    type: "audio",
    audioBase64: readRequiredString(payload, "data"),
    sequence: readOptionalInteger(message, "sequence"),
    timestampMs: readOptionalNumber(message, "capturedAt"),
    mimeType: "audio/pcm",
    format: readSharedAudioFormat(message, "format"),
  };
}

function parseSharedStatusMessage(message: Record<string, unknown>): MeetTabAudioStatusClientMessage {
  validateSharedProtocolVersion(message);
  const state = readOptionalRecord(message, "state");
  const connection = state ? readOptionalString(state, "connection") : readOptionalString(message, "connection");
  const capture = state ? readOptionalString(state, "capture") : undefined;
  const translation = state ? readOptionalString(state, "translation") : undefined;
  const playback = state ? readOptionalString(state, "playback") : undefined;

  return {
    type: "status",
    status: mapSharedStatus(capture, connection, translation, playback),
    message: readOptionalString(message, "message"),
    timestampMs: readOptionalNumber(message, "sentAt"),
  };
}

function parseSharedErrorMessage(message: Record<string, unknown>): MeetTabAudioErrorClientMessage {
  validateSharedProtocolVersion(message);
  const error = asRecord(message.error, "error must be an object.");

  return {
    type: "error",
    code: readOptionalString(error, "code"),
    message: readRequiredString(error, "message"),
    recoverable: readOptionalBoolean(error, "recoverable"),
    timestampMs: readOptionalNumber(message, "sentAt"),
  };
}

function validateSharedProtocolVersion(message: Record<string, unknown>): void {
  const version = readOptionalNumber(message, "protocolVersion");
  if (version !== undefined && version !== MEET_TAB_AUDIO_PROTOCOL_VERSION) {
    throw new MeetTabAudioProtocolError("Unsupported Meet tab audio protocol version.");
  }
}

function readSharedAudioFormat(
  record: Record<string, unknown>,
  key: string,
): MeetTabAudioFormat | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }

  const format = asRecord(value, `${key} must be an object.`);
  return {
    mimeType: "audio/pcm",
    sampleRate: readOptionalNumber(format, "sampleRate"),
    channels: readOptionalInteger(format, "channelCount"),
    sampleFormat: normalizeSharedSampleFormat(readOptionalString(format, "encoding")),
  };
}

function normalizeSharedSampleFormat(encoding: string | undefined): string | undefined {
  if (!encoding) {
    return undefined;
  }

  if (encoding === "pcm_s16le") {
    return "s16le";
  }

  if (encoding === "pcm_f32le") {
    return "f32le";
  }

  return encoding;
}

function mapSharedStatus(
  capture: string | undefined,
  connection: string | undefined,
  translation: string | undefined,
  playback: string | undefined,
): MeetTabAudioCaptureStatus {
  if (
    translation === "requesting-session" ||
    translation === "connecting" ||
    translation === "connected" ||
    translation === "translating" ||
    translation === "error"
  ) {
    return translation;
  }

  if (playback === "error") {
    return "error";
  }

  if (capture === "capturing" || capture === "muted" || capture === "ended" || capture === "error") {
    return capture === "ended" ? "stopped" : capture;
  }

  if (connection === "streaming") {
    return "capturing";
  }

  if (connection === "ready" || connection === "handshaking" || connection === "connecting") {
    return "connected";
  }

  if (connection === "stopped" || connection === "closed" || connection === "stopping") {
    return "stopped";
  }

  if (connection === "error") {
    return "error";
  }

  return "connected";
}

function createInitialState(): MeetTabAudioConnectionState {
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

function setCorsHeaders(response: ServerResponse): void {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Allow-Private-Network", "true");
}

function writeJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  response.writeHead(statusCode, { "Content-Type": "application/json" });
  response.end(JSON.stringify(payload));
}

function readAfterReceivedAt(request: IncomingMessage): number {
  const url = new URL(request.url ?? "/", `http://${MEET_TAB_AUDIO_HOST}:${MEET_TAB_AUDIO_PORT}`);
  const raw = url.searchParams.get("afterReceivedAt");
  const value = raw ? Number(raw) : 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function serializeHttpChunk(chunk: MeetTabAudioChunk): MeetTabAudioHttpChunk {
  return {
    connectionId: chunk.connectionId,
    dataBase64: chunk.data.toString("base64"),
    sequence: chunk.sequence,
    timestampMs: chunk.timestampMs,
    mimeType: chunk.mimeType,
    format: cloneFormat(chunk.format),
    receivedAt: chunk.receivedAt,
  };
}

async function readJsonBody(request: IncomingMessage, maxBodyBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let byteLength = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    byteLength += buffer.byteLength;
    if (byteLength > maxBodyBytes) {
      throw new RequestBodyTooLargeError();
    }

    chunks.push(buffer);
  }

  const rawBody = Buffer.concat(chunks).toString("utf8").trim();
  if (!rawBody) {
    throw new MeetTabAudioProtocolError("Message body is required.");
  }

  return JSON.parse(rawBody);
}

function asRecord(value: unknown, errorMessage: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MeetTabAudioProtocolError(errorMessage);
  }

  return value as Record<string, unknown>;
}

function readOptionalRecord(
  record: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }

  return asRecord(value, `${key} must be an object.`);
}

function readRequiredString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new MeetTabAudioProtocolError(`${key} must be a non-empty string.`);
  }

  return value.trim();
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new MeetTabAudioProtocolError(`${key} must be a string.`);
  }

  const trimmed = value.trim();
  return trimmed || undefined;
}

function readOptionalNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new MeetTabAudioProtocolError(`${key} must be a finite number.`);
  }

  return value;
}

function readOptionalInteger(record: Record<string, unknown>, key: string): number | undefined {
  const value = readOptionalNumber(record, key);
  if (value === undefined) {
    return undefined;
  }

  if (!Number.isInteger(value)) {
    throw new MeetTabAudioProtocolError(`${key} must be an integer.`);
  }

  return value;
}

function readOptionalBoolean(record: Record<string, unknown>, key: string): boolean | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "boolean") {
    throw new MeetTabAudioProtocolError(`${key} must be a boolean.`);
  }

  return value;
}

function readOptionalAudioFormat(
  record: Record<string, unknown>,
  key: string,
): MeetTabAudioFormat | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }

  const format = asRecord(value, `${key} must be an object.`);
  return {
    mimeType: readOptionalString(format, "mimeType"),
    codec: readOptionalString(format, "codec"),
    sampleRate: readOptionalNumber(format, "sampleRate"),
    channels: readOptionalInteger(format, "channels"),
    sampleFormat: readOptionalString(format, "sampleFormat"),
  };
}

function readRequiredAudioBase64(record: Record<string, unknown>): string {
  const value = record.audioBase64 ?? record.audio ?? record.data;
  if (typeof value !== "string" || !value.trim()) {
    throw new MeetTabAudioProtocolError("audio must be a non-empty base64 string.");
  }

  const encoding = readOptionalString(record, "encoding");
  if (encoding && encoding !== "base64") {
    throw new MeetTabAudioProtocolError("Only base64 audio encoding is supported.");
  }

  return value.trim();
}

function decodeBase64Audio(value: string): Buffer {
  const normalized = value.replace(/\s/g, "");
  if (!isBase64(normalized)) {
    throw new MeetTabAudioProtocolError("audio must be valid base64.");
  }

  const buffer = Buffer.from(normalized, "base64");
  if (buffer.byteLength === 0) {
    throw new MeetTabAudioProtocolError("audio must not be empty.");
  }

  return buffer;
}

function isBase64(value: string): boolean {
  if (!value || value.length % 4 !== 0) {
    return false;
  }

  return /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value);
}

function isTerminalStatus(status: string): boolean {
  return status === "stopped" || status === "disconnected";
}

function cloneFormat(format: MeetTabAudioFormat | undefined): MeetTabAudioFormat | undefined {
  return format ? { ...format } : undefined;
}

function cloneState(state: MeetTabAudioConnectionState): MeetTabAudioConnectionState {
  return {
    ...state,
    format: cloneFormat(state.format),
    lastError: state.lastError ? { ...state.lastError } : undefined,
  };
}

function cloneChunk(chunk: MeetTabAudioChunk): MeetTabAudioChunk {
  return {
    ...chunk,
    data: Buffer.from(chunk.data),
  };
}
