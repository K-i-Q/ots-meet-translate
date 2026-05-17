import path from "node:path";
import dotenv from "dotenv";

import {
  DEFAULT_REALTIME_MODEL,
  DEFAULT_REALTIME_SECRET_TTL_SECONDS,
  DEFAULT_REALTIME_TRANSCRIPTION_MODEL,
} from "../shared/realtime";

export interface RealtimeApiConfig {
  apiKey: string;
  model: string;
  secretTtlSeconds: number;
  transcriptionModel: string;
}

export class RealtimeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RealtimeConfigError";
  }
}

export function loadRealtimeConfig(
  projectRoot = process.env.OTS_MEET_TRANSLATE_ROOT || process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): RealtimeApiConfig {
  const dotenvProcessEnv = env === process.env ? process.env : {};
  dotenv.config({
    path: path.join(projectRoot, ".env"),
    override: false,
    processEnv: dotenvProcessEnv,
  });
  const loadedEnv = env === process.env ? env : { ...dotenvProcessEnv, ...env };

  const apiKey = loadedEnv.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new RealtimeConfigError("OPENAI_API_KEY is required in .env or the process environment.");
  }

  return {
    apiKey,
    model: loadedEnv.OPENAI_REALTIME_MODEL?.trim() || DEFAULT_REALTIME_MODEL,
    secretTtlSeconds: parseSecretTtlSeconds(loadedEnv.OPENAI_REALTIME_SECRET_TTL_SECONDS),
    transcriptionModel:
      loadedEnv.OPENAI_REALTIME_TRANSCRIPTION_MODEL?.trim() || DEFAULT_REALTIME_TRANSCRIPTION_MODEL,
  };
}

export function parseSecretTtlSeconds(value: string | undefined): number {
  if (!value?.trim()) {
    return DEFAULT_REALTIME_SECRET_TTL_SECONDS;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 10 || parsed > 7200) {
    throw new RealtimeConfigError(
      "OPENAI_REALTIME_SECRET_TTL_SECONDS must be an integer between 10 and 7200.",
    );
  }

  return parsed;
}
