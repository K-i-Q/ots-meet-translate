import { describe, expect, it } from "vitest";

import { getStatusCopy } from "./status-copy";

describe("getStatusCopy", () => {
  it("asks for input and output devices before starting", () => {
    const items = getStatusCopy({
      connectionState: "idle",
      routingState: "unknown",
    });

    expect(items).toEqual([
      expect.objectContaining({
        id: "microphone",
        tone: "warning",
        label: "Select a microphone",
      }),
      expect.objectContaining({
        id: "output",
        tone: "warning",
        label: "Select translated output",
      }),
      expect.objectContaining({
        id: "translation",
        tone: "neutral",
        label: "Not started",
      }),
    ]);
  });

  it("shows translated audio as active when audio is being sent", () => {
    const items = getStatusCopy({
      microphone: { deviceId: "mic-1", label: "MacBook Pro Microphone" },
      output: { deviceId: "blackhole-2ch", label: "BlackHole 2ch" },
      connectionState: "connected",
      routingState: "routed",
      isSendingTranslatedAudio: true,
    });

    expect(items).toContainEqual(
      expect.objectContaining({
        id: "translation",
        tone: "active",
        label: "Sending translated audio",
      }),
    );
    expect(items.find((item) => item.id === "output")?.detail).toContain("BlackHole 2ch");
    expect(items.find((item) => item.id === "translation")?.detail).toContain("BlackHole 2ch");
    expect(items.find((item) => item.id === "translation")?.detail).toContain("Meet");
  });

  it("explains when output routing is supported before audio is routed", () => {
    const items = getStatusCopy({
      microphone: { deviceId: "mic-1", label: "USB Microphone" },
      output: { deviceId: "blackhole-2ch", label: "BlackHole 2ch" },
      connectionState: "idle",
      routingState: "supported",
    });

    expect(items).toContainEqual(
      expect.objectContaining({
        id: "output",
        tone: "ready",
        label: "Output routing supported",
      }),
    );
  });

  it("explains that translated audio is blocked when output routing is unsupported", () => {
    const items = getStatusCopy({
      microphone: { deviceId: "mic-1", label: "USB Microphone" },
      output: { deviceId: "blackhole-2ch", label: "BlackHole 2ch" },
      connectionState: "idle",
      routingState: "unsupported",
    });

    expect(items).toContainEqual(
      expect.objectContaining({
        id: "output",
        tone: "warning",
        label: "Output routing unsupported",
      }),
    );
    expect(items.find((item) => item.id === "output")?.detail).not.toContain("system output");
    expect(items.find((item) => item.id === "output")?.detail).toContain("blocked");
  });
});
