import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_REALTIME_MODEL,
  DEFAULT_REALTIME_SECRET_TTL_SECONDS,
  DEFAULT_REALTIME_TRANSCRIPTION_MODEL,
} from "../../shared/realtime";
import { loadRealtimeConfig, parseSecretTtlSeconds, RealtimeConfigError } from "../config";

describe("Realtime config", () => {
  it("loads defaults from environment", () => {
    const config = loadRealtimeConfig(process.cwd(), {
      OPENAI_API_KEY: "test-key",
    });

    expect(config).toEqual({
      apiKey: "test-key",
      model: DEFAULT_REALTIME_MODEL,
      secretTtlSeconds: DEFAULT_REALTIME_SECRET_TTL_SECONDS,
      transcriptionModel: DEFAULT_REALTIME_TRANSCRIPTION_MODEL,
    });
  });

  it("loads .env from the project root", () => {
    const projectRoot = mkdtempSync(path.join(tmpdir(), "ots-meet-translate-"));
    writeFileSync(
      path.join(projectRoot, ".env"),
      [
        "OPENAI_API_KEY=file-key",
        "OPENAI_REALTIME_MODEL=file-model",
        "OPENAI_REALTIME_SECRET_TTL_SECONDS=120",
      ].join("\n"),
    );

    try {
      expect(loadRealtimeConfig(projectRoot, {})).toEqual({
        apiKey: "file-key",
        model: "file-model",
        secretTtlSeconds: 120,
        transcriptionModel: DEFAULT_REALTIME_TRANSCRIPTION_MODEL,
      });
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it("validates the secret TTL range", () => {
    expect(parseSecretTtlSeconds("10")).toBe(10);
    expect(parseSecretTtlSeconds("7200")).toBe(7200);
    expect(() => parseSecretTtlSeconds("9")).toThrow(RealtimeConfigError);
  });
});
