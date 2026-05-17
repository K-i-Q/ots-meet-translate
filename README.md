# OTS Meet Translate

Open source local Electron prototype for real-time meeting translation with Google Meet, OpenAI Realtime, explicit audio routing, and a companion Chrome extension for Meet tab audio capture.

The app is designed for local experimentation: you speak one language, OpenAI Realtime produces translated speech, and the translated output is routed into Google Meet through a virtual microphone. The return side captures audio from the Google Meet tab and plays the translated response locally through a physical headset or headphones.

## Status

This is an experimental local prototype. It is not a production meeting platform, not a packaged desktop release, and not a Chrome Web Store release. The audio-routing work is intentionally conservative because routing mistakes can leak audio to the wrong side of a call.

## Core Goal

Target behavior:

```text
Local user speaks Portuguese
-> app captures physical mic
-> OpenAI Realtime returns English
-> app routes English to a virtual Meet microphone
-> remote participant hears English

Remote participant speaks English in Google Meet
-> Chrome extension captures Meet tab audio
-> app sends captured audio to OpenAI Realtime
-> app routes Portuguese to local headset/headphones
-> local user hears Portuguese
```

## Features

- Electron + React desktop app.
- Local main-process API for short-lived OpenAI Realtime client secrets.
- Physical microphone capture for outbound speech.
- Explicit output routing with `setSinkId`.
- Safety checks that block unsafe return playback devices.
- Chrome Manifest V3 extension in `extension/` for Google Meet tab audio capture.
- Local WebSocket bridge for PCM chunks from the Chrome extension.
- Return-channel translation from captured Meet tab audio.
- Audio level meters and transcript previews for both directions.
- Optional current-prototype controls for routing original microphone audio to Meet and original Meet audio locally.

## Important Audio Safety Notes

- Keep `.env` local. It is ignored by git.
- Never commit `OPENAI_API_KEY`.
- Do not use `System Default` for critical audio routes.
- Do not use `Multi-Output` or `Aggregate` devices for critical routes.
- Do not use the same virtual device for the Meet microphone output and local Portuguese playback.
- Do not route return Portuguese audio to the device selected as the Google Meet microphone.
- Treat `Microsoft Teams Audio Device` as experimental; it is not a reliable dedicated routing architecture.
- For robust future routing, see `docs/audio-routing-loopback-plan.md`.

## Repository Layout

```text
src/main/                 Electron main process, local APIs, tab-audio bridge
src/preload/              Secure preload bridge
src/renderer/             React app and browser-side audio routing
src/shared/               Shared realtime and Meet tab audio contracts
extension/                Chrome MV3 extension for Google Meet tab capture
docs/                     Architecture plans, setup notes, and agent prompts
```

## Requirements

- macOS
- Node.js 20 or newer
- pnpm
- Google Chrome 116 or newer
- OpenAI API key with Realtime API access
- A virtual audio device for the Google Meet microphone, such as BlackHole 2ch or a dedicated Loopback device
- Physical headset/headphones for local playback
- A second Google account or second device for end-to-end Meet testing

## Environment

Create a local environment file:

```sh
cp .env.example .env
```

Edit `.env`:

```sh
OPENAI_API_KEY=your_openai_api_key_here
OPENAI_REALTIME_MODEL=gpt-realtime-translate
OPENAI_REALTIME_TRANSCRIPTION_MODEL=gpt-realtime-whisper
OPENAI_REALTIME_SECRET_TTL_SECONDS=600
```

| Variable | Purpose |
| --- | --- |
| `OPENAI_API_KEY` | Long-lived OpenAI API key used only by the Electron main process. |
| `OPENAI_REALTIME_MODEL` | Realtime translation model. |
| `OPENAI_REALTIME_TRANSCRIPTION_MODEL` | Realtime transcription model, when used by the app. |
| `OPENAI_REALTIME_SECRET_TTL_SECONDS` | Lifetime for short-lived Realtime client secrets. |

## Install

```sh
pnpm install
```

## Run

```sh
pnpm dev
```

The app starts the Electron window and local API/bridge services.

## Build And Test

```sh
pnpm test
pnpm typecheck
pnpm build
```

## Load The Meet Tab Audio Extension

The Chrome extension is stored directly in `extension/`.

1. Start the Electron app.
2. Open Chrome and go to `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the repository's `extension/` folder.
6. Pin `OTS Meet Tab Audio Capture`.
7. Open a Google Meet tab.
8. Click the extension icon to start or stop tab audio capture.

Extension badge states:

| Badge | Meaning |
| --- | --- |
| `OFF` | Capture is stopped. |
| `WAIT` | Capture started, but the local app bridge is not connected yet. |
| `ON` | Capture is active and PCM chunks are streaming to the app. |
| `ERR` | Chrome capture or the local WebSocket bridge reported an error. |

## Google Meet Configuration

Outbound translation requires Google Meet to receive the app output through a virtual microphone.

Recommended current setup:

| Place | Setting |
| --- | --- |
| Google Meet microphone | `BlackHole 2ch`, `OTS Meet Mic`, or another dedicated virtual microphone device |
| Google Meet speaker | Your normal headset/headphones, unless you are testing another dedicated capture path |
| App microphone | Physical headset/microphone |
| App Meet microphone output | Same virtual device selected as Google Meet microphone |
| App Portuguese playback | Physical headset/headphones |
| Chrome extension | Active on the Google Meet tab for return audio capture |

The Chrome extension captures the Google Meet tab directly, so the return channel does not require setting the Meet speaker to `Microsoft Teams Audio Device`.

## App Workflow

1. Click `Allow mic labels` if device names are hidden.
2. Select a physical microphone/headset for local speech.
3. Select a virtual Meet microphone output.
4. Select your physical headset/headphones for Portuguese playback.
5. Start the local Google Meet tab audio capture extension.
6. Start outbound translation in the app.
7. Start return translation after the extension is streaming tab audio.

## End-To-End Test

Use another account or device as the source of truth.

1. Join the Meet from the local machine running the app.
2. Join the same Meet from a second account/device.
3. Configure Meet microphone to the selected virtual Meet microphone.
4. Start the Chrome tab audio capture extension.
5. Start outbound translation.
6. Speak Portuguese locally and confirm the remote side hears the routed output.
7. Start return translation.
8. Ask the remote participant to speak English.
9. Confirm Portuguese playback is heard locally through the selected headset/headphones.
10. Confirm return Portuguese is not routed into the Meet microphone.

## Chrome Extension Bridge

The extension captures Google Meet tab audio, converts it to mono PCM S16LE chunks, and sends those chunks to the local app through:

```text
ws://127.0.0.1:45433/meet-tab-audio
```

The app exposes a local HTTP status/chunk bridge for the renderer. Shared message contracts live in:

```text
src/shared/meet-tab-audio.ts
src/shared/meet-tab-audio-ipc.ts
```

More details are in:

- `docs/CHROME_EXTENSION_SETUP.md`
- `docs/MEET_TAB_AUDIO_ARCHITECTURE.md`

## Loopback Routing Plan

The repository includes a detailed future-hardening plan:

- `docs/audio-routing-loopback-plan.md`

That plan prioritizes total route isolation:

- `OTS Meet Mic` for translated English into Meet.
- `OTS Meet Speaker Capture` for capturing Meet audio.
- Physical headset/headphones for local Portuguese playback.
- No return Portuguese routed to the device used as the Meet microphone.

## Troubleshooting

### The remote participant hears silence

- Confirm the app is running.
- Confirm Google Meet microphone is the same virtual device selected in the app.
- Confirm output routing is supported.
- Use the app's output test tone.
- Check whether the outbound Realtime connection reached `connected`.

### The local user does not hear Portuguese

- Confirm the Chrome extension badge is `ON`.
- Confirm the app shows Meet tab audio chunks/levels.
- Confirm Portuguese playback is a physical headset/headphones device.
- Confirm return translation reached `connected`.

### The remote participant hears Portuguese return audio

- Stop immediately.
- Confirm Portuguese playback is not the same device as the Meet microphone.
- Do not use `System Default`.
- Do not use `Multi-Output` or `Aggregate`.
- Review `docs/audio-routing-loopback-plan.md` before continuing.

### The extension shows `WAIT`

- Confirm the Electron app is running.
- Confirm the local WebSocket bridge is listening on `127.0.0.1:45433`.
- Click the extension icon again after the app is ready.

### The extension shows `ERR`

- Reload the extension from `chrome://extensions`.
- Confirm the active tab is a Google Meet tab.
- Stop and restart capture.
- Check the extension service worker console.

## Secret Hygiene Before Publishing

Run a scan before committing:

```sh
rg -n --hidden --glob '!**/node_modules/**' --glob '!**/out/**' --glob '!**/dist/**' --glob '!.git/**' --glob '!.env' --glob '!.env.*' "sk-|OPENAI_API_KEY=|Bearer |gho_" .
```

Only placeholders should appear outside ignored `.env` files.

## Open Source Notes

This repository is public and MIT licensed. It is intended for local development and experimentation. Do not commit private API keys, meeting URLs, transcripts, recordings, or local-only credentials.

## License

MIT. See [LICENSE](./LICENSE).
