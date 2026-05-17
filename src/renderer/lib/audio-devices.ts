export type AudioDeviceKind = "audioinput" | "audiooutput";

export interface AudioDeviceOption {
  deviceId: string;
  groupId: string;
  kind: AudioDeviceKind;
  label: string;
  isDefault: boolean;
}

export interface AudioDeviceList {
  inputs: AudioDeviceOption[];
  outputs: AudioDeviceOption[];
}

export interface DirectionalDeviceGraphInput {
  localMicId: string;
  outboundOutputId: string;
  incomingInputId: string;
  incomingOutputId: string;
  devices: AudioDeviceList;
}

export interface OutboundDeviceRouteInput {
  microphoneId: string;
  outputDeviceId: string;
  devices: AudioDeviceList;
}

export interface DirectionalDeviceGraphValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export const DEFAULT_SOURCE_LANGUAGE = "Portuguese";
export const DEFAULT_TARGET_LANGUAGE = "English";

export const VIRTUAL_AUDIO_DEVICE_PATTERN =
  /blackhole|microsoft teams audio device|teams audio|virtual|aggregate|loopback|ots meet mic|ots meet speaker capture/i;
export const BUILT_IN_SPEAKER_PATTERN = /alto-falantes|macbook.*speakers|speakers.*macbook|built-in/i;
export const BLACKHOLE_AUDIO_DEVICE_PATTERN = /blackhole/i;
export const OTS_MEET_MIC_DEVICE_PATTERN = /ots meet mic/i;
export const OTS_MEET_SPEAKER_CAPTURE_DEVICE_PATTERN = /ots meet speaker capture/i;
export const MICROSOFT_TEAMS_AUDIO_DEVICE_PATTERN = /microsoft teams audio device|teams audio/i;
export const MULTI_OUTPUT_AUDIO_DEVICE_PATTERN = /multi-output|aggregate|dispositivo com saída múltipla/i;
export const RISKY_CRITICAL_DEVICE_LABEL_PATTERN =
  /multi-output|aggregate|dispositivo com saída múltipla|system default|\bdefault\b/i;
const PREFERRED_HEADSET_OUTPUT_PATTERN =
  /headphones|headset|fone|airpods|earbuds|buds|bluetooth|usb audio|external/i;
const PREFERRED_LOCAL_MICROPHONE_PATTERN =
  /headphones|headset|fone|airpods|earbuds|buds|bluetooth|usb audio|external|wireless/i;
const PHYSICAL_MICROPHONE_PATTERN = /microfone|microphone.*macbook|iphone/i;
const DEDICATED_MEET_OUTPUT_PATTERN = /blackhole|ots meet mic|meet mic|virtual mic|virtual microphone/i;
const DEDICATED_CAPTURE_INPUT_PATTERN =
  /microsoft teams audio device|teams audio|loopback|ots meet speaker capture|ots meet capture|meet capture|blackhole/i;

const FALLBACK_LABELS: Record<AudioDeviceKind, string> = {
  audioinput: "Microphone",
  audiooutput: "Output device",
};

export function isAudioDeviceKind(kind: MediaDeviceKind): kind is AudioDeviceKind {
  return kind === "audioinput" || kind === "audiooutput";
}

export function toAudioDeviceOption(device: MediaDeviceInfo, index: number): AudioDeviceOption | null {
  if (!isAudioDeviceKind(device.kind)) {
    return null;
  }

  const label = device.label.trim() || `${FALLBACK_LABELS[device.kind]} ${index + 1}`;

  return {
    deviceId: device.deviceId,
    groupId: device.groupId,
    kind: device.kind,
    label: device.deviceId === "default" ? `System default (${label})` : label,
    isDefault: device.deviceId === "default",
  };
}

export function splitAudioDevices(devices: MediaDeviceInfo[]): AudioDeviceList {
  const inputs: AudioDeviceOption[] = [];
  const outputs: AudioDeviceOption[] = [];

  devices.forEach((device, index) => {
    const option = toAudioDeviceOption(device, index);

    if (!option) {
      return;
    }

    if (option.kind === "audioinput") {
      inputs.push(option);
      return;
    }

    outputs.push(option);
  });

  return { inputs, outputs };
}

export async function listAudioDevices(): Promise<AudioDeviceList> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    throw new Error("This browser cannot list audio devices.");
  }

  return splitAudioDevices(await navigator.mediaDevices.enumerateDevices());
}

export async function requestMicrophoneLabels(): Promise<void> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser cannot access a microphone.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((track) => track.stop());
}

export async function captureMicrophone(deviceId: string): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser cannot access a microphone.");
  }

  const audio =
    deviceId && deviceId !== "default"
      ? {
          deviceId: { exact: deviceId },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 1 },
          sampleRate: { ideal: 48000 },
        }
      : {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 1 },
          sampleRate: { ideal: 48000 },
        };

  return navigator.mediaDevices.getUserMedia({ audio, video: false });
}

export function chooseInitialDeviceId(devices: AudioDeviceOption[], currentDeviceId: string): string {
  if (currentDeviceId && devices.some((device) => device.deviceId === currentDeviceId)) {
    return currentDeviceId;
  }

  const defaultDevice = devices.find((device) => device.isDefault);
  return defaultDevice?.deviceId ?? devices[0]?.deviceId ?? "";
}

export function chooseLocalMicrophoneDeviceId(
  devices: AudioDeviceOption[],
  currentDeviceId: string,
): string {
  const currentDevice = devices.find((device) => device.deviceId === currentDeviceId);

  if (currentDevice && isSafeLocalMicrophoneCandidate(currentDevice)) {
    return currentDevice.deviceId;
  }

  const preferredPhysicalMicrophone =
    devices.find(
      (device) => isSafeLocalMicrophoneCandidate(device) && PREFERRED_LOCAL_MICROPHONE_PATTERN.test(device.label),
    ) ??
    devices.find(
      (device) => isSafeLocalMicrophoneCandidate(device) && PHYSICAL_MICROPHONE_PATTERN.test(device.label),
    );
  if (preferredPhysicalMicrophone) {
    return preferredPhysicalMicrophone.deviceId;
  }

  return devices.find(isSafeLocalMicrophoneCandidate)?.deviceId ?? "";
}

export function chooseInitialOutputDeviceId(
  devices: AudioDeviceOption[],
  currentDeviceId: string,
): string {
  const currentDevice = devices.find((device) => device.deviceId === currentDeviceId);

  if (currentDevice && isDedicatedMeetOutputCandidate(currentDevice)) {
    return currentDevice.deviceId;
  }

  const virtualOutput =
    devices.find(
      (device) => isDedicatedMeetOutputCandidate(device) && OTS_MEET_MIC_DEVICE_PATTERN.test(device.label),
    ) ??
    devices.find(
      (device) => isDedicatedMeetOutputCandidate(device) && BLACKHOLE_AUDIO_DEVICE_PATTERN.test(device.label),
    );
  if (virtualOutput) {
    return virtualOutput.deviceId;
  }

  return devices.find(isDedicatedMeetOutputCandidate)?.deviceId ?? "";
}

export function chooseRemoteInputDeviceId(
  devices: AudioDeviceOption[],
  currentDeviceId: string,
): string {
  const currentDevice = devices.find((device) => device.deviceId === currentDeviceId);

  if (currentDevice && isDedicatedMeetCaptureCandidate(currentDevice)) {
    return currentDevice.deviceId;
  }

  const preferredVirtualInput =
    devices.find(
      (device) =>
        isDedicatedMeetCaptureCandidate(device) &&
        OTS_MEET_SPEAKER_CAPTURE_DEVICE_PATTERN.test(device.label),
    ) ??
    devices.find(
      (device) =>
        isDedicatedMeetCaptureCandidate(device) &&
        /microsoft teams audio device|teams audio|loopback/i.test(device.label),
    );
  if (preferredVirtualInput) {
    return preferredVirtualInput.deviceId;
  }

  return devices.find(isDedicatedMeetCaptureCandidate)?.deviceId ?? "";
}

export function chooseLocalOutputDeviceId(
  devices: AudioDeviceOption[],
  currentDeviceId: string,
): string {
  const currentDevice = devices.find((device) => device.deviceId === currentDeviceId);

  if (currentDevice && isExplicitLocalAudioOutput(currentDevice)) {
    return currentDevice.deviceId;
  }

  const preferredHeadsetOutput = devices.find(isPreferredHeadsetOutput);
  if (preferredHeadsetOutput) {
    return preferredHeadsetOutput.deviceId;
  }

  const explicitExternalOutput = devices.find(isExplicitExternalAudioOutput);
  if (explicitExternalOutput) {
    return explicitExternalOutput.deviceId;
  }

  return "";
}

export function validateOutboundDeviceRoute(
  input: OutboundDeviceRouteInput,
): DirectionalDeviceGraphValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const microphone = findInputDevice(input.devices, input.microphoneId);
  const output = findOutputDevice(input.devices, input.outputDeviceId);

  validateRequiredCriticalDevice(errors, "O microfone local", input.microphoneId, microphone);
  validateRequiredCriticalDevice(errors, "A saída para o Meet", input.outputDeviceId, output);

  if (microphone && !isSafeLocalMicrophoneCandidate(microphone)) {
    errors.push("O microfone local não pode ser System Default, BlackHole, Microsoft Teams Audio ou outro dispositivo virtual.");
  }

  if (output && !isDedicatedMeetOutputCandidate(output)) {
    errors.push("A saída para o Meet deve ser BlackHole ou um dispositivo virtual dedicado.");
  }

  if (
    output &&
    !BLACKHOLE_AUDIO_DEVICE_PATTERN.test(output.label) &&
    !OTS_MEET_MIC_DEVICE_PATTERN.test(output.label)
  ) {
    warnings.push("BlackHole 2ch é a saída recomendada para o microfone virtual do Google Meet.");
  }

  return {
    valid: errors.length === 0,
    errors: uniqueMessages(errors),
    warnings: uniqueMessages(warnings),
  };
}

function isExplicitLocalAudioOutput(device: AudioDeviceOption): boolean {
  return isPreferredHeadsetOutput(device) || isExplicitExternalAudioOutput(device);
}

function isPreferredHeadsetOutput(device: AudioDeviceOption): boolean {
  return isSafeReturnOutputCandidate(device) && PREFERRED_HEADSET_OUTPUT_PATTERN.test(device.label);
}

function isExplicitExternalAudioOutput(device: AudioDeviceOption): boolean {
  return isSafeReturnOutputCandidate(device) && !BUILT_IN_SPEAKER_PATTERN.test(device.label);
}

function isSafeReturnOutputCandidate(device: AudioDeviceOption): boolean {
  return (
    !device.isDefault &&
    !isRiskyCriticalDevice(device) &&
    !isVirtualAudioDevice(device) &&
    !BUILT_IN_SPEAKER_PATTERN.test(device.label)
  );
}

export function validateDirectionalDeviceGraph(
  input: DirectionalDeviceGraphInput,
): DirectionalDeviceGraphValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { localMicId, outboundOutputId, incomingInputId, incomingOutputId, devices } = input;
  const localMic = findInputDevice(devices, localMicId);
  const outboundOutput = findOutputDevice(devices, outboundOutputId);
  const incomingInput = findInputDevice(devices, incomingInputId);
  const incomingOutput = findOutputDevice(devices, incomingOutputId);

  validateRequiredCriticalDevice(errors, "O microfone local", localMicId, localMic);
  validateRequiredCriticalDevice(errors, "A saída para o Meet", outboundOutputId, outboundOutput);
  validateRequiredCriticalDevice(errors, "A captura do Meet", incomingInputId, incomingInput);
  validateRequiredCriticalDevice(errors, "A saída em português", incomingOutputId, incomingOutput);

  for (const device of [localMic, outboundOutput, incomingInput, incomingOutput]) {
    if (device && isRiskyCriticalDevice(device)) {
      errors.push(`Dispositivo inseguro: ${device.label}. System Default, Multi-Output e Aggregate não são permitidos.`);
    }
  }

  if (localMic && !isSafeLocalMicrophoneCandidate(localMic)) {
    errors.push("O microfone local não pode ser System Default, BlackHole, Microsoft Teams Audio ou outro dispositivo virtual.");
  }

  if (outboundOutput && !isDedicatedMeetOutputCandidate(outboundOutput)) {
    errors.push("A saída para o Meet deve ser BlackHole ou um dispositivo virtual dedicado.");
  }

  if (outboundOutput && OTS_MEET_SPEAKER_CAPTURE_DEVICE_PATTERN.test(outboundOutput.label)) {
    errors.push("A saída para o Meet não pode ser OTS Meet Speaker Capture.");
  }

  if (incomingInput && !isDedicatedMeetCaptureCandidate(incomingInput)) {
    errors.push("A captura do Meet deve ser um dispositivo virtual/loopback dedicado.");
  }

  if (incomingInput && OTS_MEET_MIC_DEVICE_PATTERN.test(incomingInput.label)) {
    errors.push("A captura do Meet não pode ser OTS Meet Mic.");
  }

  if (incomingOutput) {
    if (isVirtualAudioDevice(incomingOutput)) {
      errors.push("Configuração de áudio insegura: a saída em português não pode ser um dispositivo virtual usado pelo Meet. Selecione seu headset/fone físico em Portuguese playback.");
    }

    if (BLACKHOLE_AUDIO_DEVICE_PATTERN.test(incomingOutput.label)) {
      errors.push("A saída em português não pode ser BlackHole.");
    }

    if (OTS_MEET_MIC_DEVICE_PATTERN.test(incomingOutput.label)) {
      errors.push("A saída em português não pode ser OTS Meet Mic.");
    }

    if (OTS_MEET_SPEAKER_CAPTURE_DEVICE_PATTERN.test(incomingOutput.label)) {
      errors.push("A saída em português não pode ser OTS Meet Speaker Capture.");
    }

    if (MICROSOFT_TEAMS_AUDIO_DEVICE_PATTERN.test(incomingOutput.label)) {
      errors.push("A saída em português não pode ser Microsoft Teams Audio Device.");
    }

    if (MULTI_OUTPUT_AUDIO_DEVICE_PATTERN.test(incomingOutput.label)) {
      errors.push("Dispositivo com Saída Múltipla não é permitido porque pode vazar áudio.");
    }

    if (BUILT_IN_SPEAKER_PATTERN.test(incomingOutput.label)) {
      errors.push("A saída em português deve ser um headset/fone físico explícito, não os alto-falantes do MacBook.");
    }
  }

  if (outboundOutputId && incomingOutputId && outboundOutputId === incomingOutputId) {
    errors.push("A saída para o Meet não pode ser igual ao Portuguese playback.");
  }

  if (incomingInputId && localMicId && incomingInputId === localMicId) {
    errors.push("A captura do Meet não pode ser igual ao microfone local.");
  }

  if (incomingInputId && incomingOutputId && incomingInputId === incomingOutputId) {
    errors.push("A captura do Meet não pode ser igual ao Portuguese playback.");
  }

  if (outboundOutput && incomingInput && sameNamedAudioDevice(outboundOutput, incomingInput)) {
    errors.push("A saída para o Meet e a captura do Meet não podem usar o mesmo dispositivo virtual.");
  }

  if (incomingInput && MICROSOFT_TEAMS_AUDIO_DEVICE_PATTERN.test(incomingInput.label)) {
    warnings.push("Microsoft Teams Audio Device pode não ser confiável como loopback definitivo. Use um loopback dedicado se houver vazamento.");
  }

  if (
    outboundOutput &&
    !BLACKHOLE_AUDIO_DEVICE_PATTERN.test(outboundOutput.label) &&
    !OTS_MEET_MIC_DEVICE_PATTERN.test(outboundOutput.label)
  ) {
    warnings.push("BlackHole 2ch é a saída recomendada para o microfone virtual do Google Meet.");
  }

  return {
    valid: errors.length === 0,
    errors: uniqueMessages(errors),
    warnings: uniqueMessages(warnings),
  };
}

export function describeDeviceForLog(device: AudioDeviceOption | null): Record<string, string | boolean> | null {
  if (!device) {
    return null;
  }

  return {
    id: device.deviceId,
    label: device.label,
    kind: device.kind,
    isDefault: device.isDefault,
  };
}

function findInputDevice(devices: AudioDeviceList, deviceId: string): AudioDeviceOption | null {
  return devices.inputs.find((device) => device.deviceId === deviceId) ?? null;
}

function findOutputDevice(devices: AudioDeviceList, deviceId: string): AudioDeviceOption | null {
  return devices.outputs.find((device) => device.deviceId === deviceId) ?? null;
}

function validateRequiredCriticalDevice(
  errors: string[],
  label: string,
  deviceId: string,
  device: AudioDeviceOption | null,
): void {
  if (!deviceId) {
    errors.push(`${label} precisa ser selecionado explicitamente.`);
    return;
  }

  if (!device) {
    errors.push(`${label} selecionado não está mais disponível.`);
    return;
  }

  if (device.isDefault || device.deviceId === "default") {
    errors.push(`${label} não pode ser System Default.`);
  }
}

function isSafeLocalMicrophoneCandidate(device: AudioDeviceOption): boolean {
  return !device.isDefault && !isRiskyCriticalDevice(device) && !isVirtualAudioDevice(device);
}

function isDedicatedMeetOutputCandidate(device: AudioDeviceOption): boolean {
  return (
    !device.isDefault &&
    !isRiskyCriticalDevice(device) &&
    isVirtualAudioDevice(device) &&
    !MICROSOFT_TEAMS_AUDIO_DEVICE_PATTERN.test(device.label) &&
    (BLACKHOLE_AUDIO_DEVICE_PATTERN.test(device.label) || DEDICATED_MEET_OUTPUT_PATTERN.test(device.label))
  );
}

function isDedicatedMeetCaptureCandidate(device: AudioDeviceOption): boolean {
  return (
    !device.isDefault &&
    !isRiskyCriticalDevice(device) &&
    isVirtualAudioDevice(device) &&
    DEDICATED_CAPTURE_INPUT_PATTERN.test(device.label)
  );
}

function isVirtualAudioDevice(device: AudioDeviceOption): boolean {
  return VIRTUAL_AUDIO_DEVICE_PATTERN.test(device.label);
}

function isRiskyCriticalDevice(device: AudioDeviceOption): boolean {
  return device.isDefault || RISKY_CRITICAL_DEVICE_LABEL_PATTERN.test(device.label);
}

function sameNamedAudioDevice(left: AudioDeviceOption, right: AudioDeviceOption): boolean {
  return normalizeDeviceLabel(left.label) === normalizeDeviceLabel(right.label);
}

function normalizeDeviceLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/\s*\((input|output|virtual|built-in|aggregate)\)\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function uniqueMessages(messages: string[]): string[] {
  return [...new Set(messages)];
}
