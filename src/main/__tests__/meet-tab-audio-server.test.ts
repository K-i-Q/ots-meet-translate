import { randomBytes } from "node:crypto";
import { once } from "node:events";
import net, { type Socket } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { LOCAL_MEET_TAB_AUDIO_CHUNKS_PATH } from "../../shared/meet-tab-audio";
import {
  MEET_TAB_AUDIO_PATH,
  MeetTabAudioBridge,
  MeetTabAudioProtocolError,
  parseMeetTabAudioMessage,
  startMeetTabAudioServer,
  type MeetTabAudioBridgeEvent,
  type MeetTabAudioConnectionState,
  type StartedMeetTabAudioServer,
} from "../meet-tab-audio-server";

describe("Meet tab audio bridge", () => {
  let startedServer: StartedMeetTabAudioServer | undefined;

  afterEach(async () => {
    if (startedServer) {
      await startedServer.close();
      startedServer = undefined;
    }
  });

  it("accepts a handshake and emits connection state", () => {
    const bridge = new MeetTabAudioBridge({ now: () => 1_000 });
    const statusEvents: Array<{
      state: MeetTabAudioConnectionState;
      event: Exclude<MeetTabAudioBridgeEvent, { type: "audio" }>;
    }> = [];
    const unsubscribe = bridge.subscribeStatus((state, event) => {
      statusEvents.push({ state, event });
    });

    const result = bridge.acceptMessage({
      type: "handshake",
      extensionId: "meet-extension",
      clientSessionId: "client-session-1",
      tabId: 12,
      meetingUrl: "https://meet.google.com/example-meeting-code",
      format: {
        mimeType: "audio/webm",
        codec: "opus",
        sampleRate: 48_000,
        channels: 2,
      },
    });

    unsubscribe();

    expect(result.accepted).toBe(true);
    expect(result.connectionId).toEqual(expect.any(String));
    expect(result.state).toMatchObject({
      connected: true,
      status: "connected",
      extensionId: "meet-extension",
      clientSessionId: "client-session-1",
      tabId: 12,
      meetingUrl: "https://meet.google.com/example-meeting-code",
      connectedAt: 1_000,
      lastSeenAt: 1_000,
      chunkCount: 0,
      bufferedChunkCount: 0,
      format: {
        mimeType: "audio/webm",
        codec: "opus",
        sampleRate: 48_000,
        channels: 2,
      },
    });
    expect(statusEvents).toHaveLength(1);
    expect(statusEvents[0].event.type).toBe("handshake");
    expect(statusEvents[0].state.connected).toBe(true);
  });

  it("requires handshake before audio and keeps a bounded audio buffer", () => {
    let currentTime = 2_000;
    const bridge = new MeetTabAudioBridge({
      maxBufferedChunks: 1,
      now: () => {
        currentTime += 1;
        return currentTime;
      },
    });
    const emittedChunks: Buffer[] = [];
    const unsubscribe = bridge.subscribeAudioChunks((chunk) => {
      emittedChunks.push(chunk.data);
    });

    expect(() =>
      bridge.acceptMessage({
        type: "audio",
        audio: Buffer.from("first").toString("base64"),
      }),
    ).toThrow("Handshake required before audio chunks.");

    bridge.acceptMessage({ type: "handshake" });
    bridge.acceptMessage({
      type: "audio",
      audio: Buffer.from("first").toString("base64"),
      sequence: 1,
      mimeType: "audio/webm",
    });
    bridge.acceptMessage({
      type: "audio",
      data: Buffer.from("second").toString("base64"),
      sequence: 2,
    });

    unsubscribe();

    expect(emittedChunks.map((chunk) => chunk.toString("utf8"))).toEqual(["first", "second"]);
    expect(bridge.getBufferedChunks().map((chunk) => chunk.data.toString("utf8"))).toEqual([
      "second",
    ]);
    expect(bridge.getState()).toMatchObject({
      chunkCount: 2,
      totalBytes: Buffer.byteLength("first") + Buffer.byteLength("second"),
      bufferedChunkCount: 1,
      bufferedBytes: Buffer.byteLength("second"),
      droppedChunkCount: 1,
    });
  });

  it("tracks extension status and error messages", () => {
    const bridge = new MeetTabAudioBridge({ now: () => 3_000 });
    const eventTypes: string[] = [];
    const unsubscribe = bridge.subscribeStatus((_state, event) => {
      eventTypes.push(event.type);
    });

    bridge.acceptMessage({ type: "handshake" });
    bridge.acceptMessage({
      type: "status",
      status: "capturing",
      message: "Meet tab capture started.",
      timestampMs: 123,
    });
    bridge.acceptMessage({
      type: "error",
      code: "CAPTURE_INTERRUPTED",
      message: "Chrome stopped tab capture.",
      recoverable: true,
    });

    expect(bridge.getState()).toMatchObject({
      connected: true,
      status: "error",
      lastError: {
        code: "CAPTURE_INTERRUPTED",
        message: "Chrome stopped tab capture.",
        recoverable: true,
      },
    });

    bridge.acceptMessage({ type: "status", status: "stopped" });
    unsubscribe();

    expect(eventTypes).toEqual(["handshake", "status", "error", "status"]);
    expect(bridge.getState()).toMatchObject({
      connected: false,
      status: "stopped",
    });
  });

  it("validates protocol messages before accepting them", () => {
    expect(parseMeetTabAudioMessage({ type: "status", status: "capturing" })).toEqual({
      type: "status",
      status: "capturing",
      message: undefined,
      timestampMs: undefined,
    });
    expect(
      parseMeetTabAudioMessage({
        type: "meet-tab-audio.status",
        protocolVersion: 1,
        sessionId: "extension-session",
        sentAt: 123,
        role: "chrome-extension",
        state: {
          connection: "streaming",
          capture: "capturing",
          translation: "translating",
          playback: "playing-local",
        },
      }),
    ).toMatchObject({
      type: "status",
      status: "translating",
      timestampMs: 123,
    });
    expect(
      parseMeetTabAudioMessage({
        type: "audio",
        audioBase64: Buffer.from("pcm").toString("base64"),
      }),
    ).toMatchObject({
      type: "audio",
      audioBase64: Buffer.from("pcm").toString("base64"),
    });
    expect(() => parseMeetTabAudioMessage({ type: "status" })).toThrow(
      MeetTabAudioProtocolError,
    );

    const bridge = new MeetTabAudioBridge();
    bridge.acceptMessage({ type: "handshake" });
    expect(() => bridge.acceptMessage({ type: "audio", audio: "not-base64" })).toThrow(
      "audio must be valid base64.",
    );
  });

  it("serves the dependency-free HTTP POST bridge on /meet-tab-audio", async () => {
    const bridge = new MeetTabAudioBridge({ now: () => 4_000 });
    startedServer = await startMeetTabAudioServer({ port: 0, bridge });

    const handshakeResponse = await fetch(startedServer.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "handshake",
        extensionId: "meet-extension",
      }),
    });

    expect(handshakeResponse.status).toBe(200);
    expect(handshakeResponse.headers.get("access-control-allow-private-network")).toBe("true");
    await expect(handshakeResponse.json()).resolves.toMatchObject({
      accepted: true,
      state: {
        connected: true,
        extensionId: "meet-extension",
      },
    });

    const audioResponse = await fetch(startedServer.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "audio",
        audio: Buffer.from("pcm").toString("base64"),
      }),
    });

    expect(audioResponse.status).toBe(200);
    expect(bridge.getState()).toMatchObject({
      chunkCount: 1,
      totalBytes: 3,
    });

    const chunksResponse = await fetch(
      `http://${startedServer.host}:${startedServer.port}${LOCAL_MEET_TAB_AUDIO_CHUNKS_PATH}?afterReceivedAt=0`,
    );

    expect(chunksResponse.status).toBe(200);
    await expect(chunksResponse.json()).resolves.toMatchObject({
      ok: true,
      state: {
        chunkCount: 1,
      },
      chunks: [
        {
          dataBase64: Buffer.from("pcm").toString("base64"),
          receivedAt: 4_000,
        },
      ],
    });

    const invalidResponse = await fetch(startedServer.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });

    expect(invalidResponse.status).toBe(400);

    const missingRouteResponse = await fetch(
      `http://${startedServer.host}:${startedServer.port}${MEET_TAB_AUDIO_PATH}/missing`,
      { method: "POST" },
    );
    expect(missingRouteResponse.status).toBe(404);
  });

  it("accepts the Chrome extension WebSocket handshake, chunks, and status messages", async () => {
    let currentTime = 5_000;
    const bridge = new MeetTabAudioBridge({
      now: () => {
        currentTime += 1;
        return currentTime;
      },
    });
    startedServer = await startMeetTabAudioServer({ port: 0, bridge });
    const connection = await openRawWebSocket(startedServer.port, MEET_TAB_AUDIO_PATH);

    try {
      connection.socket.write(
        createMaskedTextFrame({
          type: "meet-tab-audio.handshake.request",
          protocolVersion: 1,
          sessionId: "extension-session",
          sentAt: Date.now(),
          role: "chrome-extension",
          extension: {
            extensionId: "meet-extension",
            extensionVersion: "0.1.0",
            browserName: "chrome",
          },
          capture: {
            source: "google-meet-tab",
            format: {
              sampleRate: 48_000,
              channelCount: 1,
              channelLayout: "mono",
              encoding: "pcm_s16le",
              chunkDurationMs: 20,
            },
            tab: {
              tabId: 42,
              url: "https://meet.google.com/example-meeting-code",
            },
          },
          supportedFormats: [],
        }),
      );

      const accepted = await readServerTextFrame(connection);
      expect(accepted).toMatchObject({
        type: "meet-tab-audio.handshake.accepted",
        sessionId: "extension-session",
        acceptedFormat: {
          sampleRate: 48_000,
          channelCount: 1,
          encoding: "pcm_s16le",
        },
      });
      expect(bridge.getState()).toMatchObject({
        connected: true,
        extensionId: "meet-extension",
        clientSessionId: "extension-session",
        tabId: 42,
        meetingUrl: "https://meet.google.com/example-meeting-code",
        format: {
          sampleRate: 48_000,
          channels: 1,
          sampleFormat: "s16le",
        },
      });

      const audioEvent = new Promise<Buffer>((resolve) => {
        const unsubscribe = bridge.subscribeAudioChunks((chunk) => {
          unsubscribe();
          resolve(chunk.data);
        });
      });

      connection.socket.write(
        createMaskedTextFrame({
          type: "meet-tab-audio.chunk",
          protocolVersion: 1,
          sessionId: "extension-session",
          sentAt: Date.now(),
          role: "chrome-extension",
          streamId: "meet-tab-extension-session",
          sequence: 1,
          capturedAt: 12345,
          durationMs: 20,
          format: {
            sampleRate: 48_000,
            channelCount: 1,
            channelLayout: "mono",
            encoding: "pcm_s16le",
            chunkDurationMs: 20,
          },
          payload: {
            encoding: "base64",
            data: Buffer.from("pcm").toString("base64"),
            byteLength: 3,
          },
        }),
      );

      await expect(audioEvent).resolves.toEqual(Buffer.from("pcm"));
      expect(bridge.getState()).toMatchObject({
        status: "connected",
        chunkCount: 1,
        totalBytes: 3,
      });

      const statusEvent = new Promise<string>((resolve) => {
        const unsubscribe = bridge.subscribeStatus((_state, event) => {
          if (event.type === "status") {
            unsubscribe();
            resolve(event.status.status);
          }
        });
      });

      connection.socket.write(
        createMaskedTextFrame({
          type: "meet-tab-audio.status",
          protocolVersion: 1,
          sessionId: "extension-session",
          sentAt: Date.now(),
          role: "chrome-extension",
          state: {
            connection: "streaming",
            capture: "capturing",
            translation: "idle",
            playback: "playing-local",
          },
          message: "Capture is streaming.",
        }),
      );

      await expect(statusEvent).resolves.toBe("capturing");
      expect(bridge.getState().status).toBe("capturing");
    } finally {
      connection.socket.destroy();
    }
  });
});

interface RawWebSocketConnection {
  socket: Socket;
  buffered: Buffer;
}

async function openRawWebSocket(port: number, path: string): Promise<RawWebSocketConnection> {
  const socket = net.createConnection({ host: "127.0.0.1", port });
  await once(socket, "connect");

  const key = randomBytes(16).toString("base64");
  socket.write(
    [
      `GET ${path} HTTP/1.1`,
      "Host: 127.0.0.1",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${key}`,
      "Sec-WebSocket-Version: 13",
      "",
      "",
    ].join("\r\n"),
  );

  let response = Buffer.alloc(0);
  while (!response.includes("\r\n\r\n")) {
    const [chunk] = (await once(socket, "data")) as [Buffer];
    response = Buffer.concat([response, chunk]);
  }

  const headerEnd = response.indexOf("\r\n\r\n") + 4;
  const headers = response.subarray(0, headerEnd).toString("utf8");
  expect(headers).toContain("101 Switching Protocols");

  return {
    socket,
    buffered: response.subarray(headerEnd),
  };
}

function createMaskedTextFrame(payload: unknown): Buffer {
  const data = Buffer.from(JSON.stringify(payload), "utf8");
  const mask = randomBytes(4);
  let header: Buffer;

  if (data.byteLength < 126) {
    header = Buffer.from([0x81, 0x80 | data.byteLength]);
  } else if (data.byteLength <= 0xffff) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(data.byteLength, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(data.byteLength), 2);
  }

  const masked = Buffer.allocUnsafe(data.byteLength);
  for (let index = 0; index < data.byteLength; index += 1) {
    masked[index] = (data[index] ?? 0) ^ (mask[index % 4] ?? 0);
  }

  return Buffer.concat([header, mask, masked]);
}

async function readServerTextFrame(connection: RawWebSocketConnection): Promise<unknown> {
  while (true) {
    const parsed = tryReadServerTextFrame(connection.buffered);
    if (parsed) {
      connection.buffered = parsed.remaining;
      return JSON.parse(parsed.text);
    }

    const [chunk] = (await once(connection.socket, "data")) as [Buffer];
    connection.buffered = Buffer.concat([connection.buffered, chunk]);
  }
}

function tryReadServerTextFrame(buffer: Buffer): { text: string; remaining: Buffer } | null {
  if (buffer.byteLength < 2) {
    return null;
  }

  const opcode = (buffer[0] ?? 0) & 0x0f;
  let payloadLength = (buffer[1] ?? 0) & 0x7f;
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

    payloadLength = Number(buffer.readBigUInt64BE(offset));
    offset += 8;
  }

  if (buffer.byteLength < offset + payloadLength) {
    return null;
  }

  if (opcode !== 0x1) {
    throw new Error(`Expected a text frame, received opcode ${opcode}.`);
  }

  return {
    text: buffer.subarray(offset, offset + payloadLength).toString("utf8"),
    remaining: buffer.subarray(offset + payloadLength),
  };
}
