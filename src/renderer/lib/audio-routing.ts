export interface OutputRoutingResult {
  ok: boolean;
  warning?: string;
  requestedSinkId?: string;
  appliedSinkId?: string;
}

export type AudioRouteDirection = "outbound-pt-en" | "return-en-pt";

export interface OutputRoutingOptions {
  direction?: AudioRouteDirection;
  deviceLabel?: string;
  volume?: number;
}

export interface InputLevelMeasurement {
  peakLevel: number;
  averageLevel: number;
}

export interface BasicRouteDiagnosticInput {
  portuguesePlaybackSinkId: string;
  meetMicrophoneInputId: string;
  outboundOutputSinkId: string;
  expectedOutboundInputId: string;
  durationMs?: number;
}

export interface BasicRouteDiagnosticResult {
  portuguesePlaybackLeakLevel: InputLevelMeasurement;
  outboundOutputLevel: InputLevelMeasurement;
  passed: boolean;
  errors: string[];
}

const DEFAULT_DIRECTION: AudioRouteDirection = "outbound-pt-en";

const ROUTING_COPY: Record<
  AudioRouteDirection,
  {
    missingOutput: string;
    unsupported: string;
    routeFailure: string;
    playbackFailure: string;
    testToneFailure: string;
  }
> = {
  "outbound-pt-en": {
    missingOutput:
      "Outbound translated audio was not played because no virtual Meet microphone output is selected.",
    unsupported:
      "Outbound translated audio was not played because output device routing is not available in this Electron build.",
    routeFailure:
      "Outbound translated audio was not played because it could not be routed to the selected virtual Meet microphone output.",
    playbackFailure: "Outbound translated audio was routed but playback could not start.",
    testToneFailure: "Could not play the outbound output test tone.",
  },
  "return-en-pt": {
    missingOutput:
      "Return translated audio was not played because no local speaker or headphone output is selected.",
    unsupported:
      "Return translated audio was not played because output device routing is not available in this Electron build.",
    routeFailure:
      "Return translated audio was not played because it could not be routed to the selected local speaker or headphone output.",
    playbackFailure: "Return translated audio was routed but playback could not start.",
    testToneFailure: "Could not play the return output test tone.",
  },
};

export function supportsOutputRouting(
  audioElement: HTMLAudioElement,
): audioElement is HTMLAudioElement & { setSinkId: (sinkId: string) => Promise<void> } {
  return typeof (audioElement as HTMLAudioElement & { setSinkId?: unknown }).setSinkId === "function";
}

function getRoutingCopy(options?: OutputRoutingOptions) {
  return ROUTING_COPY[options?.direction ?? DEFAULT_DIRECTION];
}

function disablePlaybackFallback(audioElement: HTMLAudioElement): void {
  audioElement.autoplay = false;
  audioElement.pause?.();
  audioElement.srcObject = null;
}

function readAppliedSinkId(audioElement: HTMLAudioElement): string {
  return (audioElement as HTMLAudioElement & { sinkId?: string }).sinkId ?? "";
}

function logRouteSuccess(
  requestedSinkId: string,
  appliedSinkId: string,
  options?: OutputRoutingOptions,
): void {
  console.info("[ots-meet-translate] audio-route", {
    direction: options?.direction ?? DEFAULT_DIRECTION,
    requestedSinkId,
    appliedSinkId,
    deviceLabel: options?.deviceLabel,
    ok: true,
  });
}

function logRouteFailure(
  requestedSinkId: string,
  appliedSinkId: string,
  error: unknown,
  options?: OutputRoutingOptions,
): void {
  console.error("[ots-meet-translate] audio-route", {
    direction: options?.direction ?? DEFAULT_DIRECTION,
    requestedSinkId,
    appliedSinkId,
    deviceLabel: options?.deviceLabel,
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
}

export async function routeAudioOutput(
  audioElement: HTMLAudioElement,
  outputDeviceId: string,
  options?: OutputRoutingOptions,
): Promise<OutputRoutingResult> {
  const copy = getRoutingCopy(options);
  const sinkId = outputDeviceId.trim();

  if (!sinkId) {
    disablePlaybackFallback(audioElement);

    return {
      ok: false,
      warning: copy.missingOutput,
    };
  }

  if (!supportsOutputRouting(audioElement)) {
    disablePlaybackFallback(audioElement);

    return {
      ok: false,
      warning: copy.unsupported,
    };
  }

  try {
    await audioElement.setSinkId(sinkId);
    const appliedSinkId = readAppliedSinkId(audioElement);

    if (appliedSinkId !== sinkId) {
      throw new Error(`Requested sink ${sinkId}, but Electron applied ${appliedSinkId || "default"}.`);
    }

    logRouteSuccess(sinkId, appliedSinkId, options);
    return { ok: true, requestedSinkId: sinkId, appliedSinkId };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown routing error";
    const appliedSinkId = readAppliedSinkId(audioElement);

    disablePlaybackFallback(audioElement);
    logRouteFailure(sinkId, appliedSinkId, error, options);

    return {
      ok: false,
      warning: `${copy.routeFailure} ${detail}`,
      requestedSinkId: sinkId,
      appliedSinkId,
    };
  }
}

export async function attachTranslatedAudioStream(
  audioElement: HTMLAudioElement,
  stream: MediaStream,
  outputDeviceId: string,
  options?: OutputRoutingOptions,
): Promise<OutputRoutingResult> {
  const routing = await routeAudioOutput(audioElement, outputDeviceId, options);
  if (!routing.ok) {
    return routing;
  }

  audioElement.srcObject = stream;
  audioElement.muted = false;
  audioElement.autoplay = true;
  audioElement.volume = options?.volume ?? 1;
  audioElement.setAttribute("playsinline", "true");

  try {
    await audioElement.play();
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown playback error";
    const copy = getRoutingCopy(options);

    disablePlaybackFallback(audioElement);
    audioElement.srcObject = null;

    return {
      ok: false,
      warning: `${copy.playbackFailure} ${detail}`,
    };
  }

  return routing;
}

export async function playOutputTestTone(
  outputDeviceId: string,
  durationMs = 900,
  options?: OutputRoutingOptions,
): Promise<OutputRoutingResult> {
  const audioElement = new Audio();
  audioElement.autoplay = true;
  audioElement.muted = false;

  const routing = await routeAudioOutput(audioElement, outputDeviceId, options);
  if (!routing.ok) {
    return routing;
  }

  const audioContext = new AudioContext();
  const destination = audioContext.createMediaStreamDestination();
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();

  oscillator.type = "sine";
  oscillator.frequency.value = 880;
  gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.08, audioContext.currentTime + 0.04);
  gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + durationMs / 1000);

  oscillator.connect(gain);
  gain.connect(destination);
  audioElement.srcObject = destination.stream;
  let oscillatorStarted = false;

  try {
    await audioElement.play();
    oscillator.start();
    oscillatorStarted = true;

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, durationMs);
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown playback error";

    return {
      ok: false,
      warning: `${getRoutingCopy(options).testToneFailure} ${detail}`,
    };
  } finally {
    if (oscillatorStarted) {
      oscillator.stop();
    }

    audioElement.pause();
    audioElement.srcObject = null;
    await audioContext.close();
  }

  return { ok: true };
}

export async function playDiagnosticToneToSink(
  sinkId: string,
  durationMs = 900,
  options?: OutputRoutingOptions,
): Promise<OutputRoutingResult> {
  return playOutputTestTone(sinkId, durationMs, options);
}

export async function measureInputLevel(
  deviceId: string,
  durationMs = 900,
): Promise<InputLevelMeasurement> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser cannot measure audio input devices.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: { exact: deviceId },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    video: false,
  });
  const audioContext = new AudioContext();
  const source = audioContext.createMediaStreamSource(stream);
  const analyser = audioContext.createAnalyser();
  const data = new Uint8Array(analyser.fftSize);
  let peakLevel = 0;
  let sumLevel = 0;
  let samples = 0;

  source.connect(analyser);

  try {
    const startedAt = performance.now();

    while (performance.now() - startedAt < durationMs) {
      analyser.getByteTimeDomainData(data);
      const level = calculateRmsLevel(data);
      peakLevel = Math.max(peakLevel, level);
      sumLevel += level;
      samples += 1;

      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 50);
      });
    }
  } finally {
    source.disconnect();
    stopMediaStream(stream);
    await audioContext.close();
  }

  return {
    peakLevel,
    averageLevel: samples > 0 ? Math.round(sumLevel / samples) : 0,
  };
}

export async function runBasicRouteDiagnostic(
  input: BasicRouteDiagnosticInput,
): Promise<BasicRouteDiagnosticResult> {
  const durationMs = input.durationMs ?? 900;
  const [portuguesePlaybackLeakLevel, outboundOutputLevel] = await Promise.all([
    Promise.all([
      playDiagnosticToneToSink(input.portuguesePlaybackSinkId, durationMs, {
        direction: "return-en-pt",
        deviceLabel: "Portuguese playback",
      }),
      measureInputLevel(input.meetMicrophoneInputId, durationMs),
    ]).then(([, measurement]) => measurement),
    Promise.all([
      playDiagnosticToneToSink(input.outboundOutputSinkId, durationMs, {
        direction: "outbound-pt-en",
        deviceLabel: "Outbound output",
      }),
      measureInputLevel(input.expectedOutboundInputId, durationMs),
    ]).then(([, measurement]) => measurement),
  ]);
  const errors: string[] = [];

  if (portuguesePlaybackLeakLevel.peakLevel > 8) {
    errors.push("Portuguese playback is leaking into the Meet microphone route.");
  }

  if (outboundOutputLevel.peakLevel <= 4) {
    errors.push("Outbound translated output did not reach the expected Meet microphone input.");
  }

  return {
    portuguesePlaybackLeakLevel,
    outboundOutputLevel,
    passed: errors.length === 0,
    errors,
  };
}

export function detachAudioElement(audioElement: HTMLAudioElement): void {
  audioElement.pause();
  audioElement.srcObject = null;
  audioElement.removeAttribute("src");
  audioElement.load();
}

export function stopMediaStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

function calculateRmsLevel(data: Uint8Array): number {
  let sum = 0;

  for (const sample of data) {
    const centered = sample - 128;
    sum += centered * centered;
  }

  const rms = Math.sqrt(sum / data.length) / 128;
  return Math.round(Math.min(1, rms * 8) * 100);
}
