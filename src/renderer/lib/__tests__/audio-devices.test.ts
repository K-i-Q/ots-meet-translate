import { describe, expect, it } from "vitest";
import {
  type AudioDeviceList,
  type AudioDeviceOption,
  chooseInitialOutputDeviceId,
  chooseInitialDeviceId,
  chooseLocalMicrophoneDeviceId,
  chooseLocalOutputDeviceId,
  chooseRemoteInputDeviceId,
  splitAudioDevices,
  toAudioDeviceOption,
  validateDirectionalDeviceGraph,
  validateOutboundDeviceRoute,
} from "../audio-devices";

function device(overrides: Partial<MediaDeviceInfo>): MediaDeviceInfo {
  return {
    deviceId: "",
    groupId: "",
    kind: "audioinput",
    label: "",
    toJSON: () => ({}),
    ...overrides,
  } as MediaDeviceInfo;
}

function option(overrides: Partial<AudioDeviceOption>): AudioDeviceOption {
  return {
    deviceId: "device",
    groupId: "",
    kind: "audioinput",
    label: "Device",
    isDefault: false,
    ...overrides,
  };
}

function validGraphDevices(): AudioDeviceList {
  return {
    inputs: [
      option({ deviceId: "mic", kind: "audioinput", label: "Xbox Wireless Headset" }),
      option({ deviceId: "teams-in", kind: "audioinput", label: "Microsoft Teams Audio Device (Virtual)" }),
      option({ deviceId: "blackhole-in", kind: "audioinput", label: "BlackHole 2ch (Virtual)" }),
    ],
    outputs: [
      option({ deviceId: "blackhole-out", kind: "audiooutput", label: "BlackHole 2ch (Virtual)" }),
      option({ deviceId: "headset-out", kind: "audiooutput", label: "Xbox Wireless Headset (Bluetooth)" }),
      option({ deviceId: "teams-out", kind: "audiooutput", label: "Microsoft Teams Audio Device (Virtual)" }),
    ],
  };
}

function validGraph(overrides: Partial<Parameters<typeof validateDirectionalDeviceGraph>[0]> = {}) {
  return validateDirectionalDeviceGraph({
    localMicId: "mic",
    outboundOutputId: "blackhole-out",
    incomingInputId: "teams-in",
    incomingOutputId: "headset-out",
    devices: validGraphDevices(),
    ...overrides,
  });
}

describe("audio device helpers", () => {
  it("splits microphone and output devices", () => {
    const devices = splitAudioDevices([
      device({ deviceId: "mic-1", kind: "audioinput", label: "MacBook Microphone" }),
      device({ deviceId: "speaker-1", kind: "audiooutput", label: "BlackHole 2ch" }),
      device({ deviceId: "camera-1", kind: "videoinput", label: "Camera" }),
    ]);

    expect(devices.inputs).toHaveLength(1);
    expect(devices.outputs).toHaveLength(1);
    expect(devices.inputs[0]?.label).toBe("MacBook Microphone");
    expect(devices.outputs[0]?.label).toBe("BlackHole 2ch");
  });

  it("uses readable fallback labels before permission exposes labels", () => {
    const option = toAudioDeviceOption(device({ deviceId: "mic-1", kind: "audioinput" }), 0);

    expect(option?.label).toBe("Microphone 1");
  });

  it("keeps the current device when it still exists", () => {
    const current = chooseInitialDeviceId(
      [
        { deviceId: "default", groupId: "", kind: "audioinput", label: "Default", isDefault: true },
        { deviceId: "mic-2", groupId: "", kind: "audioinput", label: "USB Mic", isDefault: false },
      ],
      "mic-2",
    );

    expect(current).toBe("mic-2");
  });

  it("falls back to default device when current selection disappears", () => {
    const current = chooseInitialDeviceId(
      [
        { deviceId: "default", groupId: "", kind: "audiooutput", label: "Default", isDefault: true },
        { deviceId: "blackhole", groupId: "", kind: "audiooutput", label: "BlackHole 2ch", isDefault: false },
      ],
      "missing",
    );

    expect(current).toBe("default");
  });

  it("keeps an explicit headset output for Portuguese return playback", () => {
    const current = chooseLocalOutputDeviceId(
      [
        {
          deviceId: "headset",
          groupId: "",
          kind: "audiooutput",
          label: "USB Headset",
          isDefault: false,
        },
        {
          deviceId: "blackhole",
          groupId: "",
          kind: "audiooutput",
          label: "BlackHole 2ch (Virtual)",
          isDefault: false,
        },
      ],
      "headset",
    );

    expect(current).toBe("headset");
  });

  it("prefers a headset over MacBook speakers for Portuguese return playback", () => {
    const current = chooseLocalOutputDeviceId(
      [
        {
          deviceId: "speakers",
          groupId: "",
          kind: "audiooutput",
          label: "Alto-falantes (MacBook Pro) (Built-in)",
          isDefault: false,
        },
        {
          deviceId: "headphones",
          groupId: "",
          kind: "audiooutput",
          label: "External Headphones",
          isDefault: false,
        },
      ],
      "speakers",
    );

    expect(current).toBe("headphones");
  });

  it("does not use system default or MacBook speakers for guaranteed Portuguese return playback", () => {
    const current = chooseLocalOutputDeviceId(
      [
        {
          deviceId: "default",
          groupId: "",
          kind: "audiooutput",
          label: "System default (Default - Alto-falantes (MacBook Pro) (Built-in))",
          isDefault: true,
        },
        {
          deviceId: "speakers",
          groupId: "",
          kind: "audiooutput",
          label: "Alto-falantes (MacBook Pro) (Built-in)",
          isDefault: false,
        },
      ],
      "default",
    );

    expect(current).toBe("");
  });

  it("returns no local output when only default or virtual outputs are available", () => {
    const current = chooseLocalOutputDeviceId(
      [
        {
          deviceId: "default",
          groupId: "",
          kind: "audiooutput",
          label: "System default (Default - BlackHole 2ch (Virtual))",
          isDefault: true,
        },
        {
          deviceId: "teams",
          groupId: "",
          kind: "audiooutput",
          label: "Microsoft Teams Audio Device (Virtual)",
          isDefault: false,
        },
      ],
      "teams",
    );

    expect(current).toBe("");
  });

  it("does not keep the default physical microphone as the Meet speaker capture", () => {
    const current = chooseRemoteInputDeviceId(
      [
        {
          deviceId: "default",
          groupId: "",
          kind: "audioinput",
          label: "System default (Default - Microfone (MacBook Pro) (Built-in))",
          isDefault: true,
        },
        {
          deviceId: "teams",
          groupId: "",
          kind: "audioinput",
          label: "Microsoft Teams Audio Device (Virtual)",
          isDefault: false,
        },
      ],
      "default",
    );

    expect(current).toBe("teams");
  });

  it("selects an explicit local microphone without falling back to system default", () => {
    const current = chooseLocalMicrophoneDeviceId(
      [
        option({
          deviceId: "default",
          kind: "audioinput",
          label: "System default (Default - Microfone (MacBook Pro) (Built-in))",
          isDefault: true,
        }),
        option({ deviceId: "headset-mic", kind: "audioinput", label: "Xbox Wireless Headset" }),
      ],
      "default",
    );

    expect(current).toBe("headset-mic");
  });

  it("selects BlackHole as the outbound output without falling back to system default", () => {
    const current = chooseInitialOutputDeviceId(
      [
        option({
          deviceId: "default",
          kind: "audiooutput",
          label: "System default (Default - BlackHole 2ch (Virtual))",
          isDefault: true,
        }),
        option({ deviceId: "blackhole-out", kind: "audiooutput", label: "BlackHole 2ch (Virtual)" }),
      ],
      "default",
    );

    expect(current).toBe("blackhole-out");
  });

  it("prefers OTS Meet Mic before BlackHole for outbound output", () => {
    const current = chooseInitialOutputDeviceId(
      [
        option({ deviceId: "blackhole-out", kind: "audiooutput", label: "BlackHole 2ch (Virtual)" }),
        option({ deviceId: "ots-meet-mic", kind: "audiooutput", label: "OTS Meet Mic" }),
      ],
      "",
    );

    expect(current).toBe("ots-meet-mic");
  });

  it("prefers OTS Meet Speaker Capture before Microsoft Teams Audio for return capture", () => {
    const current = chooseRemoteInputDeviceId(
      [
        option({
          deviceId: "teams",
          kind: "audioinput",
          label: "Microsoft Teams Audio Device (Virtual)",
        }),
        option({
          deviceId: "ots-capture",
          kind: "audioinput",
          label: "OTS Meet Speaker Capture",
        }),
      ],
      "",
    );

    expect(current).toBe("ots-capture");
  });

  it("does not fall back to a physical/default Meet speaker capture", () => {
    const current = chooseRemoteInputDeviceId(
      [
        option({
          deviceId: "default",
          kind: "audioinput",
          label: "System default (Default - Microfone (MacBook Pro) (Built-in))",
          isDefault: true,
        }),
        option({ deviceId: "mic", kind: "audioinput", label: "USB Microphone" }),
      ],
      "default",
    );

    expect(current).toBe("");
  });

  it("accepts a valid directional device graph", () => {
    const result = validGraph();

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("accepts a valid OTS Loopback directional device graph", () => {
    const result = validateDirectionalDeviceGraph({
      localMicId: "mic",
      outboundOutputId: "ots-meet-mic",
      incomingInputId: "ots-capture",
      incomingOutputId: "headset-out",
      devices: {
        inputs: [
          option({ deviceId: "mic", kind: "audioinput", label: "USB Headset Microphone" }),
          option({
            deviceId: "ots-capture",
            kind: "audioinput",
            label: "OTS Meet Speaker Capture",
          }),
        ],
        outputs: [
          option({ deviceId: "ots-meet-mic", kind: "audiooutput", label: "OTS Meet Mic" }),
          option({ deviceId: "headset-out", kind: "audiooutput", label: "USB Headset" }),
        ],
      },
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("validates the outbound Meet route without requiring return channel devices", () => {
    const result = validateOutboundDeviceRoute({
      microphoneId: "mic",
      outputDeviceId: "blackhole-out",
      devices: {
        inputs: [option({ deviceId: "mic", kind: "audioinput", label: "USB Headset Microphone" })],
        outputs: [option({ deviceId: "blackhole-out", kind: "audiooutput", label: "BlackHole 2ch (Virtual)" })],
      },
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("blocks virtual microphones on the outbound Meet route", () => {
    const result = validateOutboundDeviceRoute({
      microphoneId: "blackhole-in",
      outputDeviceId: "blackhole-out",
      devices: validGraphDevices(),
    });

    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("O microfone local não pode ser");
  });

  it("blocks physical outputs on the outbound Meet route", () => {
    const result = validateOutboundDeviceRoute({
      microphoneId: "mic",
      outputDeviceId: "headset-out",
      devices: validGraphDevices(),
    });

    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("A saída para o Meet deve ser");
  });

  it("blocks default in any critical role", () => {
    const devices = validGraphDevices();
    devices.inputs.unshift(
      option({
        deviceId: "default",
        kind: "audioinput",
        label: "System default (Default - Xbox Wireless Headset)",
        isDefault: true,
      }),
    );

    const result = validGraph({ devices, localMicId: "default" });

    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("System Default");
  });

  it("blocks Portuguese playback on any virtual device", () => {
    const result = validGraph({ incomingOutputId: "teams-out" });

    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("saída em português não pode ser um dispositivo virtual");
  });

  it("blocks Portuguese playback on BlackHole", () => {
    const result = validGraph({ incomingOutputId: "blackhole-out" });

    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("A saída em português não pode ser BlackHole");
  });

  it("blocks Portuguese playback on OTS Meet virtual devices", () => {
    const devices = validGraphDevices();
    devices.outputs.push(
      option({ deviceId: "ots-meet-mic", kind: "audiooutput", label: "OTS Meet Mic" }),
      option({
        deviceId: "ots-speaker-capture",
        kind: "audiooutput",
        label: "OTS Meet Speaker Capture",
      }),
    );

    expect(validGraph({ devices, incomingOutputId: "ots-meet-mic" }).errors.join(" ")).toContain(
      "A saída em português não pode ser OTS Meet Mic",
    );
    expect(validGraph({ devices, incomingOutputId: "ots-speaker-capture" }).errors.join(" ")).toContain(
      "A saída em português não pode ser OTS Meet Speaker Capture",
    );
  });

  it("blocks Portuguese playback on Microsoft Teams Audio", () => {
    const result = validGraph({ incomingOutputId: "teams-out" });

    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("Microsoft Teams Audio Device");
  });

  it("blocks Multi-Output and Aggregate devices", () => {
    const devices = validGraphDevices();
    devices.outputs.push(
      option({
        deviceId: "multi-out",
        kind: "audiooutput",
        label: "Dispositivo com Saída Múltipla (Aggregate)",
      }),
    );

    const result = validGraph({ devices, incomingOutputId: "multi-out" });

    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("Dispositivo com Saída Múltipla");
  });

  it("blocks a virtual local microphone", () => {
    const result = validGraph({ localMicId: "blackhole-in" });

    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("O microfone local não pode ser");
  });

  it("blocks a physical/default incoming Meet capture", () => {
    const result = validGraph({ incomingInputId: "mic" });

    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("A captura do Meet deve ser");
  });

  it("blocks inverted OTS Meet routing roles", () => {
    const devices = validGraphDevices();
    devices.inputs.push(option({ deviceId: "ots-meet-mic-in", kind: "audioinput", label: "OTS Meet Mic" }));
    devices.outputs.push(
      option({
        deviceId: "ots-speaker-capture-out",
        kind: "audiooutput",
        label: "OTS Meet Speaker Capture",
      }),
    );

    expect(validGraph({ devices, incomingInputId: "ots-meet-mic-in" }).errors.join(" ")).toContain(
      "A captura do Meet não pode ser OTS Meet Mic",
    );
    expect(validGraph({ devices, outboundOutputId: "ots-speaker-capture-out" }).errors.join(" ")).toContain(
      "A saída para o Meet não pode ser OTS Meet Speaker Capture",
    );
  });
});
