# Agent 3 Prompt - Audio Device UI and Routing

You are Agent 3 working inside `<repo-root>`.

You are not alone in this codebase. Other agents may edit different files in parallel. Do not revert edits made by others. Keep your write scope focused.

## Goal

Implement the renderer audio device capture/routing layer and the main app controls needed to test Google Meet microphone translation.

## Read First

- `DEVELOPMENT_PLAN.md`

## Owned Files

You own these files/directories:

- `src/renderer/App.tsx`
- `src/renderer/main.tsx`
- `src/renderer/styles.css`
- `src/renderer/lib/audio-devices.ts`
- `src/renderer/lib/audio-routing.ts`
- renderer tests for these modules

You may import the Realtime client API from Agent 2, but do not rewrite Agent 2 files.

## Requirements

- List audio input devices and audio output devices using browser media APIs.
- Provide controls:
  - microphone input picker;
  - translated output device picker, expecting BlackHole 2ch as an option;
  - source language, default Portuguese;
  - target language, default English;
  - Start/Stop.
- Capture selected microphone with `getUserMedia`.
- Receive remote translated audio stream from the Realtime client.
- Play translated audio through an `<audio>` element.
- Route output with `audioElement.setSinkId(deviceId)` when available.
- Show a clear warning if `setSinkId` is unavailable or the selected output cannot be set.
- Keep original microphone audio out of the output path. The app should only output translated audio.
- UI should be practical and compact for a desktop tool.

## Completion

Run targeted tests/typechecks if available. In your final response, list changed files and any commands run.

