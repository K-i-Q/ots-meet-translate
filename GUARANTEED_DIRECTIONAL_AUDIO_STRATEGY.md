# Guaranteed Directional Audio Strategy

## Problem Statement

The current behavior is still wrong:

- Person 1, local user, speaks Portuguese.
- Person 2, remote Meet participant, should hear English.
- Person 2 speaks English.
- Person 1 should hear Portuguese locally.
- Person 2 must not hear the Portuguese return.

The current Electron + generic virtual devices setup cannot guarantee this if local playback, virtual devices, default outputs, screen-share audio, or speaker bleed can re-enter the Meet microphone path.

The correction must be architectural, not another fallback or transcript/TTS workaround.

## Key Diagnosis

The app can only guarantee directionality if the two audio paths are separated at the audio bus level:

1. Outbound bus:
   - input: local physical microphone
   - output: virtual microphone selected in Google Meet

2. Return bus:
   - input: Google Meet receive audio
   - output: local physical output only

If the return bus can reach the virtual microphone, screen-share audio, aggregate output, multi-output device, or local microphone acoustically, the remote participant can hear the Portuguese return.

That means "person 1 vs person 2" must be defined by audio endpoint, not by speaker diarization:

- Person 1 = the physical microphone stream.
- Person 2 = the Google Meet receive stream.

Voice detection is not the safety boundary. Device/bus isolation is.

## Non-Negotiable Rules

1. The app must never use `System default` for any safety-critical output.
2. The return Portuguese audio must never be sent to:
   - BlackHole
   - Microsoft Teams Audio Device
   - any virtual device
   - any aggregate or multi-output device
   - any screen-share audio path
3. The outbound English audio must never be sent to:
   - MacBook speakers
   - headphones
   - system default output
4. The return channel must not use transcript-driven TTS fallback.
5. If route isolation cannot be verified, the app must refuse to start.

## Required Topology

### Google Meet Configuration

- Microphone: `OTS Virtual Microphone` or, for the current MVP, `BlackHole 2ch`.
- Speaker: `OTS Meet Capture` or, for the current MVP, a dedicated loopback input such as `Microsoft Teams Audio Device`.
- Screen share audio: disabled.

### App Configuration

- Local microphone input: physical microphone.
- Outbound translated output: virtual microphone bus only.
- Meet receive input: dedicated loopback bus receiving only Meet speaker audio.
- Local translated output: explicit physical output only, preferably headphones.

## Why Headphones Matter

If the local user listens on MacBook speakers while the local physical microphone is active, no software can fully guarantee that the microphone will not acoustically capture the Portuguese return and send it back to Meet after translation or passthrough.

For a hard guarantee, local return playback must go to headphones or another output that cannot be captured by the local mic.

MacBook speakers can be supported as "best effort", but not as guaranteed isolation.

## Recommended Product Architecture

### Phase 1: Strict Current-App Lockdown

Keep Electron for the UI, but enforce strict routing:

- Require `BlackHole 2ch` or a known virtual microphone for outbound English.
- Require a physical non-default output for return Portuguese.
- Add a "Guaranteed mode" that requires headphones and blocks MacBook speakers.
- Disable return channel if screen-share audio is detected or if the app cannot verify the output sink.
- Add active route probes before starting:
  - Play a tone on the return output and confirm the virtual Meet microphone meter stays silent.
  - Play a tone on the outbound output and confirm local output meter stays silent.

This phase reduces mistakes but still depends on external virtual drivers.

### Phase 2: Native Audio Router

Build a small native macOS audio service controlled by the Electron UI.

The native service owns a fixed audio graph:

```text
Physical mic
  -> Realtime PT->EN
  -> OTS Virtual Microphone
  -> Google Meet microphone

Google Meet speaker
  -> OTS Meet Capture
  -> Realtime EN->PT
  -> Physical headphones/local output
```

The service must implement a mix-minus graph:

- return Portuguese is excluded from the virtual microphone bus;
- outbound English is excluded from the local monitor bus;
- every bus has explicit source and destination nodes;
- no default device is used.

Implementation options:

- Own virtual audio devices using a CoreAudio AudioServerPlugIn:
  - `OTS Virtual Microphone`
  - `OTS Meet Capture`
- Or ship with a controlled dependency on BlackHole but hide raw BlackHole selection behind app-level routing presets.

The product-quality version should use owned virtual devices so the app controls the topology instead of asking users to manually assemble it.

### Phase 3: Optional Meet Bot Architecture

Alternative architecture:

- A separate controlled Meet participant joins as the translator.
- User's real Meet mic is muted.
- Translator participant sends only English to the meeting.
- A local monitor receives remote audio and plays Portuguese only locally.

This can be reliable if implemented as a controlled WebRTC client, but it is more complex and may be brittle with Google Meet UI automation. It is better as a later product path, not the immediate correction.

## Implementation Plan For The Current Repo

1. Add a strict routing model.
   - Create `src/renderer/lib/audio-topology.ts`.
   - Define `OutboundRoute` and `ReturnRoute`.
   - Classify devices as `physicalInput`, `physicalOutput`, `virtualMeetInput`, `meetLoopback`, `unsafeDefault`, or `unknown`.

2. Add guaranteed mode validation.
   - Return output must be `physicalOutput`.
   - Guaranteed mode requires headphones/fone/AirPods, not MacBook speakers.
   - Outbound output must be `virtualMeetInput`.
   - Meet receive input must be `meetLoopback`.
   - No `default`, `aggregate`, `multi-output`, or `virtual` device is allowed for return output.

3. Add route probe tests in the UI.
   - "Probe return isolation": send test tone to return output while checking outbound mic input level.
   - "Probe outbound isolation": send test tone to outbound output while checking local output is not used.
   - Refuse `Start return` if return probe fails.

4. Remove all fallback behavior.
   - No transcript-to-TTS return path.
   - No default output fallback.
   - No automatic downgrade to best-effort mode unless the user explicitly switches out of guaranteed mode.

5. Add runtime diagnostics.
   - Show selected device ID and label for each bus.
   - Show whether the route is guaranteed or best effort.
   - Show a red warning if using MacBook speakers for return.

6. Manual validation checklist.
   - With headphones selected for return:
     - local PT -> remote hears EN;
     - remote EN -> local hears PT;
     - remote does not hear PT.
   - With MacBook speakers selected:
     - app should mark route as best effort or block guaranteed mode.
   - With `default` selected anywhere critical:
     - app should refuse to start.
   - With screen-share audio enabled:
     - app should refuse guaranteed mode.

## Acceptance Criteria

- In guaranteed mode, the app starts only with isolated route topology.
- Person 1 can speak Portuguese and person 2 hears only English.
- Person 2 can speak English and person 1 hears only Portuguese.
- Person 2 never hears the Portuguese return.
- No transcript/TTS fallback is used.
- If the user chooses MacBook speakers, the app clearly states that it is not guaranteed because of acoustic mic bleed.
