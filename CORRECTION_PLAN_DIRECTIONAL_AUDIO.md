# Correction Plan: Directional Meet Audio

## Goal

The app must keep two audio paths fully separated:

1. Local speaker speaks Portuguese -> app translates to English -> Google Meet sends English to the remote participant.
2. Remote participant speaks English -> app translates to Portuguese -> only the local user hears Portuguese.

The app must not use a local text-to-speech fallback to fake the return channel. If Realtime does not provide return audio, the app should fail visibly instead of inventing a second audio path.

## Current Failure

The current implementation has two competing return paths:

- Realtime return audio: `incomingRemoteStreamRef` routed through `incomingAudioElementRef`.
- Local TTS fallback: transcript deltas are sent to `/api/tts`, then played through `incomingTtsAudioElementRef`.

This makes the audio ownership ambiguous. The return translation can be heard by the wrong side because local Portuguese playback can be captured by the outbound microphone path and translated back into Meet. In practice, remote speech can loop back to the remote participant.

The correction is to remove the fallback path and make the app operate only with explicit audio streams and explicit output devices.

## Required Routing Contract

### Outbound PT -> EN

- Input: local physical microphone.
- Realtime session: Portuguese source, English target.
- Output sink: `BlackHole 2ch (Virtual)` or another virtual microphone device selected in Google Meet.
- Google Meet microphone: same virtual device, currently `BlackHole 2ch (Virtual)`.
- Local playback: none.

### Return EN -> PT

- Input: Google Meet speaker loopback device, currently `Microsoft Teams Audio Device (Virtual)`.
- Realtime session: English source, Portuguese target.
- Output sink: local headphones or local speaker, currently `System default (Alto-falantes MacBook Pro)`.
- Google Meet output/speaker: same loopback device, currently `Microsoft Teams Audio Device (Virtual)`.
- Remote playback: none.

## Implementation Steps

1. Remove local TTS fallback.
   - Delete `LOCAL_TTS_ENDPOINT` usage from `src/renderer/App.tsx`.
   - Delete `incomingTtsAudioElementRef`, TTS buffers, TTS timers, and queue refs.
   - Delete `speakReturnText`, `flushReturnTts`, and `queueReturnTts`.
   - Stop calling `queueReturnTts` from `session.output_transcript.delta`.
   - Remove the hidden fallback `<audio>` element.
   - Remove `/api/tts`, `speech-api.ts`, TTS config fields, and their tests unless another feature needs them.

2. Split the audio control model into two explicit path controllers.
   - `OutboundPathController`: owns local mic capture, PT -> EN session, BlackHole sink, outbound meters, outbound status.
   - `ReturnPathController`: owns Meet speaker capture, EN -> PT session, local output sink, return meters, return status.
   - No path should write into the other path's stream refs or playback elements.

3. Enforce route validation before starting.
   - Outbound output must be virtual and must not be a local speaker/headphone.
   - Return output must be local and must not be BlackHole, Microsoft Teams virtual audio, aggregate, or loopback.
   - Return input must be virtual/loopback and must not be the physical microphone.
   - If any validation fails, block start and show a specific error.

4. Fail closed on audio routing.
   - Keep using `setSinkId` before assigning `srcObject`.
   - If `setSinkId` is unavailable or fails, do not play audio on the default device.
   - The app should show "not routed" instead of silently playing on the wrong side.

5. Replace transcript-based loop handling with audio-stream-based loop handling.
   - Do not use transcript deltas as a playback source.
   - Use actual audio element events and stream meters to detect active translated audio.
   - While return Portuguese is playing on local speakers, temporarily mute the outbound microphone track to prevent the MacBook mic from capturing the return audio and sending it back to Meet.
   - Prefer headphones for the local Portuguese output during tests; MacBook speakers can acoustically leak into the physical mic.

6. Add route probes and diagnostics.
   - Show four separate meters:
     - local PT mic input
     - outbound EN stream sent to BlackHole
     - Meet EN loopback input
     - return PT stream sent to local output
   - Add a "Test outbound route" button that sends a tone only to BlackHole.
   - Add a "Test return route" button that sends a tone only to the local output.
   - Log the selected device IDs and labels for both paths.

7. Add automated tests.
   - Unit test: no `/api/tts` call is made from return transcript events.
   - Unit test: outbound path refuses local speaker outputs.
   - Unit test: return path refuses virtual/Meet outputs.
   - Unit test: each path calls `setSinkId` with only its own output device.
   - Integration test with fake MediaStreams:
     - outbound Realtime stream attaches only to the outbound audio element;
     - return Realtime stream attaches only to the return audio element;
     - TTS fallback element no longer exists.

8. Manual end-to-end validation.
   - Configure app:
     - Microphone: MacBook microphone or desired physical mic.
     - Translated output: `BlackHole 2ch (Virtual)`.
     - Meet speaker capture: `Microsoft Teams Audio Device (Virtual)`.
     - Portuguese playback: headphones or MacBook speakers.
   - Configure Google Meet:
     - Microphone: `BlackHole 2ch (Virtual)`.
     - Speaker: `Microsoft Teams Audio Device (Virtual)`.
   - Test local speech:
     - user speaks Portuguese;
     - remote participant hears English;
     - local user does not hear the English translation.
   - Test remote speech:
     - remote participant speaks English;
     - local user hears Portuguese;
     - remote participant does not hear the Portuguese return.

## Acceptance Criteria

- There is no local TTS fallback for the return channel.
- Local Portuguese speech reaches the remote participant only as English.
- Remote English speech reaches the local user only as Portuguese.
- Return Portuguese audio does not get captured by the outbound path and sent back to Meet.
- If routing cannot be guaranteed, the app blocks playback instead of using the default device.
