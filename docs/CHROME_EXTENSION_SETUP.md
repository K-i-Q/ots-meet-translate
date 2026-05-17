# Chrome Extension Setup

This repository includes a local Manifest V3 Chrome extension in `extension/` that captures audio directly from an active Google Meet tab and streams PCM chunks to the local bridge endpoint requested for this integration:

```text
ws://127.0.0.1:45433/meet-tab-audio
```

The extension avoids routing remote Meet audio through BlackHole or another virtual Meet microphone device. Chrome captures the tab audio directly, converts it to mono PCM S16LE, and sends it to the local app.

The message shape mirrors the bridge types in `src/shared/meet-tab-audio.ts`. Because the extension is loaded unpacked without a TS build step, those constants are duplicated in plain JavaScript.

## Load the extension

1. Open Chrome and go to `chrome://extensions`.
2. Enable `Developer mode`.
3. Click `Load unpacked`.
4. Select this folder:

```text
<repo-root>/extension
```

5. Pin `OTS Meet Tab Audio Capture` in the Chrome toolbar.

Chrome 116 or newer is required because this implementation uses `chrome.tabCapture.getMediaStreamId()` from the MV3 service worker and consumes the stream in an offscreen document.

## Test capture

1. Start the local Electron app version that exposes `ws://127.0.0.1:45433/meet-tab-audio`.
2. Open or join a meeting at `https://meet.google.com`.
3. Keep the Meet tab active.
4. Click the extension icon.
5. Check the extension badge:
   - `WAIT`: tab audio capture is active, but the local WebSocket app is not connected yet.
   - `ON`: audio capture is active and PCM chunks are streaming.
   - `ERR`: Chrome or the WebSocket connection reported an error.
   - `OFF`: capture is stopped.
6. Click the extension icon again to stop capture.

You can also configure Chrome keyboard shortcuts at `chrome://extensions/shortcuts` for:

- `Start capturing audio from the active Google Meet tab`
- `Stop Google Meet tab audio capture`
- `Report Google Meet tab audio capture status in the extension console`

The status command writes the current offscreen capture state to the extension service worker console.

## WebSocket message contract

All shared-contract messages include:

```json
{
  "protocolVersion": 1,
  "sessionId": "uuid",
  "sentAt": 1710000000000,
  "role": "chrome-extension"
}
```

### Handshake

Sent once whenever the WebSocket opens or reconnects:

```json
{
  "type": "meet-tab-audio.handshake.request",
  "protocolVersion": 1,
  "sessionId": "uuid",
  "sentAt": 1710000000000,
  "role": "chrome-extension",
  "extension": {
    "extensionId": "chrome-extension-id",
    "extensionVersion": "0.1.0",
    "browserName": "chrome"
  },
  "capture": {
    "source": "google-meet-tab",
    "format": {
      "sampleRate": 48000,
      "channelCount": 1,
      "channelLayout": "mono",
      "encoding": "pcm_s16le",
      "chunkDurationMs": 20
    },
    "tab": {
      "tabId": 123,
      "url": "https://meet.google.com/example-meeting-code",
      "title": "Meet",
      "origin": "https://meet.google.com"
    }
  },
  "supportedFormats": [
    {
      "sampleRate": 48000,
      "channelCount": 1,
      "channelLayout": "mono",
      "encoding": "pcm_s16le",
      "chunkDurationMs": 20
    }
  ]
}
```

The extension accepts `meet-tab-audio.handshake.accepted` and `meet-tab-audio.handshake.rejected` from the app. Rejection stops capture.

### Audio Chunk

Sent repeatedly while capture is active and the WebSocket is connected:

```json
{
  "type": "meet-tab-audio.chunk",
  "protocolVersion": 1,
  "sessionId": "uuid",
  "sentAt": 1710000000020,
  "role": "chrome-extension",
  "streamId": "meet-tab-uuid",
  "sequence": 1,
  "capturedAt": 1710000000020,
  "durationMs": 20,
  "format": {
    "sampleRate": 48000,
    "channelCount": 1,
    "channelLayout": "mono",
    "encoding": "pcm_s16le",
    "chunkDurationMs": 20
  },
  "payload": {
    "encoding": "base64",
    "byteLength": 1920,
    "data": "base64-encoded little-endian int16 PCM"
  }
}
```

The app should base64-decode `payload.data` into little-endian signed 16-bit PCM.

### Status

Sent after WebSocket connection, handshake acceptance, and app-requested checks:

```json
{
  "type": "meet-tab-audio.status",
  "protocolVersion": 1,
  "sessionId": "uuid",
  "sentAt": 1710000000020,
  "role": "chrome-extension",
  "state": {
    "connection": "streaming",
    "capture": "capturing",
    "translation": "idle",
    "playback": "playing-local"
  },
  "stats": {
    "chunksReceived": 1,
    "chunksDropped": 0,
    "bytesReceived": 1920,
    "lastSequence": 1
  },
  "message": "Handshake accepted by local app."
}
```

### Error

Sent when an error can be reported over the WebSocket:

```json
{
  "type": "meet-tab-audio.error",
  "protocolVersion": 1,
  "sessionId": "uuid",
  "sentAt": 1710000000020,
  "role": "chrome-extension",
  "error": {
    "code": "capture-not-available",
    "message": "Chrome failed to start tab capture.",
    "recoverable": false
  },
  "state": {
    "connection": "error",
    "capture": "error",
    "translation": "idle",
    "playback": "playing-local"
  }
}
```

### Control

The app can send shared control messages:

```json
{
  "type": "meet-tab-audio.control",
  "protocolVersion": 1,
  "sessionId": "uuid",
  "sentAt": 1710000000020,
  "role": "electron-app",
  "controlId": "control-1",
  "action": "stop",
  "reason": "user-request"
}
```

Supported app actions:

- `stop`: stops Chrome tab capture.
- `start` and `resume`: acknowledged as accepted when capture is already running.
- `pause`: acknowledged as rejected because this minimal extension does not implement pause.

The extension replies with `meet-tab-audio.control.ack`.

For bridge bring-up only, the extension also accepts the temporary JSON control envelope `{ "type": "control", "command": "stop" | "status" | "ping" }`.

## Chrome tabCapture limitations

- Capture must start from a user gesture that invokes the extension, such as clicking the extension action on a Meet tab or using a configured extension command.
- Capture is restricted here to active `https://meet.google.com/*` tabs.
- Chrome mutes local playback of a captured tab by default. The offscreen document reconnects the captured stream to Chrome's default audio output so the local user can still hear the meeting.
- The extension cannot choose a specific local output device for restored tab playback. Keep the system/Chrome output on headphones or a physical speaker, not on the virtual Meet microphone route.
- `getMediaStreamId()` stream IDs are short-lived and single-use. If start fails, click the extension again from the Meet tab.
- Offscreen tab capture with a service worker requires Chrome 116 or newer.
- If the shared app endpoint changes, update both `WS_URL` in `extension/background.js` and the `connect-src` entry in `extension/manifest.json`.

Reference docs:

- [chrome.tabCapture API](https://developer.chrome.com/docs/extensions/reference/api/tabCapture)
- [chrome.offscreen API](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- [Audio recording and screen capture in Chrome extensions](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)
