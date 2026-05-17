import type { AudioRoutingState } from "../lib/status-copy";

export type MeetTestChecklistProps = {
  microphoneName?: string | null;
  outputName?: string | null;
  isRunning?: boolean;
  routingState?: AudioRoutingState;
  mixOriginalMicrophoneToMeet?: boolean;
  isSendingOriginalAudio?: boolean;
  isSendingTranslatedAudio?: boolean;
  className?: string;
};

export function MeetTestChecklist({
  microphoneName,
  outputName,
  isRunning = false,
  routingState = "unknown",
  mixOriginalMicrophoneToMeet = true,
  isSendingOriginalAudio = false,
  isSendingTranslatedAudio = false,
  className,
}: MeetTestChecklistProps) {
  const classes = ["meet-test-checklist", className].filter(Boolean).join(" ");
  const selectedMicrophoneName = microphoneName?.trim();
  const selectedOutputName = outputName?.trim();
  const microphoneDisplay = selectedMicrophoneName || "your real microphone";
  const outputDisplay = selectedOutputName || "BlackHole 2ch";
  const localReadiness = [
    selectedMicrophoneName
      ? `Microphone selected: ${selectedMicrophoneName}.`
      : "Microphone missing: select the real microphone you will speak Portuguese into.",
    getRoutingReadinessCopy(routingState, selectedOutputName),
    getTranslatedAudioReadinessCopy({
      isRunning,
      isSendingOriginalAudio,
      isSendingTranslatedAudio,
      outputName: selectedOutputName,
    }),
    getOriginalMixReadinessCopy({
      isRunning,
      mixOriginalMicrophoneToMeet,
      isSendingOriginalAudio,
      outputName: selectedOutputName,
    }),
  ];

  return (
    <section className={classes} aria-label="Google Meet test checklist">
      <h2 className="meet-test-checklist__title">Meet test checklist</h2>
      <ul className="meet-test-checklist__items" aria-label="Local readiness">
        {localReadiness.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <ol className="meet-test-checklist__items">
        <li>Select {microphoneDisplay} in this app.</li>
        <li>Select {outputDisplay} as Meet microphone output.</li>
        <li>Start translation{isRunning ? " and keep this app running" : ""}.</li>
        <li>In Google Meet, choose {outputDisplay} as the microphone.</li>
        <li>Join from another account or device and confirm Portuguese original plus English translation are heard.</li>
      </ol>
    </section>
  );
}

function getRoutingReadinessCopy(
  routingState: AudioRoutingState,
  outputName: string | undefined,
): string {
  const outputDisplay = outputName || "the selected output";

  if (!outputName) {
    return "Translated output missing: select BlackHole 2ch or another dedicated virtual Meet microphone.";
  }

  if (routingState === "unsupported") {
    return "Output routing unsupported: this Electron build cannot select the virtual Meet microphone.";
  }

  if (routingState === "error") {
    return `Output route blocked: translated audio is not being sent to ${outputDisplay}.`;
  }

  if (routingState === "routing") {
    return `Output routing in progress: connecting translated audio to ${outputDisplay}.`;
  }

  if (routingState === "routed") {
    return `Output routed: translated audio can be sent to ${outputDisplay}.`;
  }

  if (routingState === "supported") {
    return `Output routing supported: ${outputDisplay} can be selected directly.`;
  }

  return "Output routing support is still being checked.";
}

function getTranslatedAudioReadinessCopy({
  isRunning,
  isSendingOriginalAudio,
  isSendingTranslatedAudio,
  outputName,
}: {
  isRunning: boolean;
  isSendingOriginalAudio: boolean;
  isSendingTranslatedAudio: boolean;
  outputName: string | undefined;
}): string {
  const outputDisplay = outputName || "the selected output";

  if (isSendingOriginalAudio && isSendingTranslatedAudio) {
    return `Mixed audio sending: original Portuguese and English translation are playing to ${outputDisplay}.`;
  }

  if (isSendingTranslatedAudio) {
    return `Translated audio sending: English is playing to ${outputDisplay}.`;
  }

  if (isRunning) {
    return "Translation connected: speak Portuguese and watch for English level before checking Meet.";
  }

  return "Translated audio not sending yet: start translation after microphone and output are ready.";
}

function getOriginalMixReadinessCopy({
  isRunning,
  mixOriginalMicrophoneToMeet,
  isSendingOriginalAudio,
  outputName,
}: {
  isRunning: boolean;
  mixOriginalMicrophoneToMeet: boolean;
  isSendingOriginalAudio: boolean;
  outputName: string | undefined;
}): string {
  const outputDisplay = outputName || "the selected output";

  if (!mixOriginalMicrophoneToMeet) {
    return "Original microphone mix is off: the meeting receives only translated audio.";
  }

  if (isSendingOriginalAudio) {
    return `Original microphone mix is active on ${outputDisplay}.`;
  }

  if (isRunning) {
    return "Original microphone mix is waiting for output routing.";
  }

  return "Original microphone mix is enabled for the next start.";
}
