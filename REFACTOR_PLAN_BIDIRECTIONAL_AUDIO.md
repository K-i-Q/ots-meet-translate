# Bidirectional Audio Refactor Plan

## Goal

Make the app enforce exactly two independent audio paths:

1. Local user speaks Portuguese -> remote Google Meet participant hears English.
   - Input: MacBook/system microphone.
   - Output: BlackHole 2ch, selected as Google Meet microphone.
   - The local user must not hear this English translation.

2. Remote Google Meet participant speaks English -> local user hears Portuguese.
   - Input: virtual device used as Google Meet speaker capture.
   - Output: local speakers/headphones.
   - The remote participant must not hear this Portuguese translation.

## Current Failure Modes

- If `setSinkId` fails, translated audio can fall back to the default output and the local user hears the wrong direction.
- Return-channel fallback speech can use the system output directly and leak into the Meet microphone path.
- Both directions share too much status/routing behavior, making it hard to prove which audio stream is going where.
- Realtime transcript can arrive even when translated audio has no level, so transcript alone cannot be treated as audio success.

## Required Refactor

### 1. Direction Model

Create an explicit direction configuration for each channel:

- `outbound-pt-en`
  - capture device kind: real microphone
  - playback device kind: virtual Meet microphone
  - playback policy: route-only, never local fallback
  - source language: Portuguese
  - target language: English

- `return-en-pt`
  - capture device kind: Meet speaker virtual input
  - playback device kind: local speaker/headphone
  - playback policy: local-only, never virtual Meet microphone
  - source language: English
  - target language: Portuguese

### 2. Strict Audio Routing

Update audio routing helpers so playback only starts after output routing succeeds.

- If `setSinkId` is unavailable or fails, do not play the stream on the browser default output.
- Return a hard error for the affected direction.
- Keep test-tone behavior but make it direction-aware.

### 3. Realtime Remote Audio Handling

Make Realtime WebRTC client consistently expose remote translated audio:

- Always add `event.track` to a managed `remoteStream`.
- Add an explicit receive transceiver if needed.
- Expose a callback when an audio track is received.
- Do not treat transcript events as proof of audio playback.

### 4. Remove Leaky Fallbacks

Do not use `window.speechSynthesis` for return audio unless it can be routed to the selected local output. Browser TTS cannot be trusted here because it can use the same system output path that feeds Meet.

### 5. UI and Diagnostics

Show separate, unambiguous statuses:

- Outbound:
  - mic level
  - English audio level
  - routed to BlackHole: yes/no
  - warning if the user may hear outbound audio locally

- Return:
  - Meet English input level
  - Portuguese audio level
  - routed to local output: yes/no
  - warning if Portuguese may leak to Meet

### 6. Validation

Automated checks:

- `pnpm typecheck`
- `pnpm test`
- unit tests for strict routing behavior
- unit tests for Realtime track handling

Manual runtime checks:

- Outbound active, return stopped:
  - user speaks Portuguese
  - `Translated level` rises
  - remote participant hears English
  - local user does not hear English

- Return active, outbound active:
  - remote participant speaks English
  - `Meet EN level` rises
  - `PT level` rises
  - local user hears Portuguese
  - remote participant does not hear Portuguese

## Agent Work Split

### Agent 1 - Audio Routing

Owns:

- `src/renderer/lib/audio-routing.ts`
- audio-routing tests

Deliverable:

- Strict no-fallback playback helper.
- Direction-safe test helpers.

### Agent 2 - Realtime Client

Owns:

- `src/renderer/lib/realtime-client.ts`
- realtime-client tests

Deliverable:

- Reliable remote audio stream/track handling.
- Diagnostics for remote audio track arrival.

### Agent 3 - App Integration

Owns:

- `src/renderer/App.tsx`
- status/UI wiring only

Deliverable:

- Explicit outbound/return channel state.
- No speech-synthesis fallback.
- Clear route warnings.

### Final Consolidator

Runs after the other agents complete.

Responsibilities:

- Integrate patches.
- Resolve conflicts.
- Run `pnpm typecheck` and `pnpm test`.
- Start the app and verify the intended device configuration.
