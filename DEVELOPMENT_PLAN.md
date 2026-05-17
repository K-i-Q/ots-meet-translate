# OTS Meet Translate - Development Plan

## Goal

Build a local desktop prototype that lets the user speak Portuguese into a real microphone while Google Meet receives translated English audio through a virtual microphone such as BlackHole 2ch.

Target test flow:

1. Start the local app.
2. Select the real input microphone.
3. Select the virtual output device, for example BlackHole 2ch.
4. Click Start.
5. In Google Meet, choose BlackHole 2ch as the microphone.
6. Speak Portuguese.
7. Other meeting participants hear English.

## Product Shape

This cannot be a Chrome extension for the reliable version because the product needs to feed translated audio into a microphone device selected by Google Meet. The prototype will be a desktop app built with Electron, React, TypeScript, and a small local API inside the Electron main process.

Electron is a pragmatic fit for this first local version because:

- the renderer can capture microphone audio with WebRTC APIs;
- the renderer can play remote translated audio through a selected output device with `HTMLMediaElement.setSinkId` where Chromium exposes it;
- the main process can keep the OpenAI API key server-side and mint ephemeral Realtime sessions;
- the app can later become installable for macOS.

## Technical Architecture

### App

- Electron main process starts a local API on `127.0.0.1`.
- React renderer provides the control UI.
- Renderer lists audio input and output devices with `navigator.mediaDevices.enumerateDevices()`.
- Renderer captures selected microphone with `getUserMedia`.
- Renderer connects to OpenAI Realtime through WebRTC using an ephemeral session from the local API.
- Renderer sets the translated remote audio element output sink to the selected virtual device.
- Google Meet receives the translated audio by selecting that same virtual device as its microphone.

### Local API

Endpoint:

- `POST /api/realtime/session`

Responsibilities:

- read `OPENAI_API_KEY` from `.env`;
- create an ephemeral Realtime client secret using the configured translation model;
- return `{ clientSecret, expiresAt, model }` to the renderer;
- never expose the long-lived API key to the renderer.

### Realtime Behavior

Default session behavior:

- source language: Portuguese;
- target language: English;
- output modality: audio;
- voice: configurable, default `marin`;
- instructions: translate the user's speech directly and naturally; do not explain; do not repeat the Portuguese.

### Audio Routing Assumption

For the practical test, BlackHole 2ch or another virtual audio driver must be installed. The app outputs translated English audio to BlackHole. Google Meet must use BlackHole as the selected microphone.

If `setSinkId` does not expose BlackHole in Electron on the machine, the fallback test path is to set the macOS system output to BlackHole before starting the app. The final app should still show a clear warning when output routing is not supported.

## Development Work Split

### Agent 1 - Electron Shell and Project Foundation

Owns:

- package setup;
- Electron main/preload/renderer wiring;
- Vite React TypeScript setup;
- scripts for `dev`, `build`, `typecheck`, and `test`;
- basic app window and security defaults.

Deliverable:

- a runnable Electron app shell with React loaded.

### Agent 2 - Realtime API and Client

Owns:

- local API in the Electron main process;
- `.env` loading;
- OpenAI ephemeral session creation;
- renderer Realtime WebRTC client;
- status and error reporting.

Deliverable:

- renderer can request a Realtime session and establish a WebRTC connection.

### Agent 3 - Audio Device UI and Routing

Owns:

- device enumeration;
- microphone picker;
- output device picker;
- microphone capture;
- remote translated audio playback;
- `setSinkId` output routing;
- visible device/routing errors.

Deliverable:

- app can capture selected mic and route translated audio to selected output device.

### Agent 4 - UX, Meet Test Checklist, and Docs

Owns:

- practical UI polish for local testing;
- start/stop state model;
- level/status indicators;
- README with BlackHole and Google Meet test steps;
- `.env.example`.

Deliverable:

- user can follow the README and run the end-to-end local test.

### Agent 5 - Consolidator

Runs only after Agents 1-4 finish.

Owns:

- integrate conflicts;
- run `pnpm install` if needed;
- run `pnpm typecheck`, `pnpm test`, `pnpm build`;
- fix integration issues;
- start the app if possible;
- confirm the app is ready for the user's local Meet test.

## Definition of Done

- New project is standalone and not part of the Chrome extension project.
- The long-lived OpenAI API key stays in `.env`.
- The app can select a real microphone.
- The app can select an output audio device.
- The app can connect to OpenAI Realtime.
- The app can output translated English audio to the selected device.
- There is a clear local test guide for BlackHole and Google Meet.
- Typecheck, tests, and build pass.

