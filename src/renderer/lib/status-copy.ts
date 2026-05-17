export type ConnectionState =
  | "idle"
  | "requesting-session"
  | "connecting"
  | "connected"
  | "stopping"
  | "error";

export type AudioRoutingState =
  | "unknown"
  | "supported"
  | "unsupported"
  | "routing"
  | "routed"
  | "error";

export type SelectedDevice = {
  deviceId?: string;
  label?: string;
};

export type StatusCopyInput = {
  microphone?: SelectedDevice | null;
  output?: SelectedDevice | null;
  connectionState: ConnectionState;
  routingState: AudioRoutingState;
  isSendingTranslatedAudio?: boolean;
  errorMessage?: string | null;
};

export type StatusItem = {
  id: "microphone" | "output" | "translation";
  tone: "neutral" | "ready" | "active" | "warning" | "error";
  label: string;
  detail: string;
};

const namedDevice = (device: SelectedDevice | null | undefined, fallback: string) => {
  const label = device?.label?.trim();
  return label ? label : fallback;
};

export function getStatusCopy(input: StatusCopyInput): StatusItem[] {
  const microphoneName = namedDevice(input.microphone, "No microphone selected");
  const outputName = namedDevice(input.output, "No output selected");

  const microphone: StatusItem = input.microphone?.deviceId
    ? {
        id: "microphone",
        tone: input.connectionState === "connected" ? "active" : "ready",
        label: input.connectionState === "connected" ? "Microphone live" : "Microphone selected",
        detail: `${microphoneName} is the real microphone for Portuguese speech.`,
      }
    : {
        id: "microphone",
        tone: "warning",
        label: "Select a microphone",
        detail: "Choose the real microphone you will speak Portuguese into.",
      };

  const output = getOutputStatus(input.routingState, input.output, outputName);
  const translation = getTranslationStatus(input);

  return [microphone, output, translation];
}

function getOutputStatus(
  routingState: AudioRoutingState,
  output: SelectedDevice | null | undefined,
  outputName: string,
): StatusItem {
  if (!output?.deviceId) {
    return {
      id: "output",
      tone: "warning",
      label: "Select translated output",
      detail: "Choose BlackHole 2ch or another virtual device for Google Meet.",
    };
  }

  if (routingState === "unsupported") {
    return {
      id: "output",
      tone: "warning",
      label: "Output routing unsupported",
      detail:
        "This Electron build cannot select a specific output device, so translated audio is blocked.",
    };
  }

  if (routingState === "error") {
    return {
      id: "output",
      tone: "error",
      label: "Output route blocked",
      detail: `Translated audio is not being sent because ${outputName} could not be routed safely.`,
    };
  }

  if (routingState === "routing") {
    return {
      id: "output",
      tone: "active",
      label: "Routing selected output",
      detail: `Connecting translated playback to ${outputName}.`,
    };
  }

  if (routingState === "routed") {
    return {
      id: "output",
      tone: "ready",
      label: "Output routed",
      detail: `Translated English audio can play to ${outputName}. Select that same device as the Meet microphone.`,
    };
  }

  if (routingState === "supported") {
    return {
      id: "output",
      tone: "ready",
      label: "Output routing supported",
      detail: `Electron can select output devices. Start translation to send English to ${outputName}.`,
    };
  }

  return {
    id: "output",
    tone: "neutral",
    label: "Checking output routing support",
    detail: "The app is checking whether this Electron build can select a specific output device.",
  };
}

function getTranslationStatus(input: StatusCopyInput): StatusItem {
  const outputName = namedDevice(input.output, "the selected output");

  if (input.connectionState === "error") {
    return {
      id: "translation",
      tone: "error",
      label: "Translation stopped",
      detail: input.errorMessage || "Check the local API, OpenAI key, and Realtime connection.",
    };
  }

  if (input.isSendingTranslatedAudio) {
    return {
      id: "translation",
      tone: "active",
      label: "Sending translated audio",
      detail: `Translated English audio is playing to ${outputName}. Google Meet must use that same device as its microphone.`,
    };
  }

  if (input.connectionState === "connected") {
    return {
      id: "translation",
      tone: "ready",
      label: "Connected",
      detail: "Speak Portuguese to generate translated English audio.",
    };
  }

  if (input.connectionState === "requesting-session" || input.connectionState === "connecting") {
    return {
      id: "translation",
      tone: "active",
      label: "Connecting",
      detail: "Creating a local Realtime session and preparing translation audio.",
    };
  }

  if (input.connectionState === "stopping") {
    return {
      id: "translation",
      tone: "neutral",
      label: "Stopping",
      detail: "Closing the Realtime connection and releasing audio devices.",
    };
  }

  return {
    id: "translation",
    tone: "neutral",
    label: "Not started",
    detail: "Start when the microphone and BlackHole output are selected.",
  };
}
