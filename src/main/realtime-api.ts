import {
  buildRealtimeSessionConfig,
  OPENAI_REALTIME_CLIENT_SECRETS_URL,
  type OpenAIRealtimeClientSecretRequest,
  type RealtimeSessionRequest,
  type RealtimeSessionResponse,
} from "../shared/realtime";
import type { RealtimeApiConfig } from "./config";

export class RealtimeApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "RealtimeApiError";
  }
}

interface OpenAIClientSecretResponse {
  value?: string;
  expires_at?: number;
  session?: {
    model?: string;
    client_secret?: {
      value?: string;
      expires_at?: number;
    };
  };
  client_secret?: {
    value?: string;
    expires_at?: number;
  };
  error?: {
    message?: string;
  };
}

export type FetchLike = typeof fetch;

export function buildOpenAIClientSecretRequest(
  config: RealtimeApiConfig,
  request: RealtimeSessionRequest = {},
): OpenAIRealtimeClientSecretRequest {
  return {
    expires_after: {
      anchor: "created_at",
      seconds: config.secretTtlSeconds,
    },
    session: buildRealtimeSessionConfig(config.model, request),
  };
}

export async function createRealtimeSession(
  config: RealtimeApiConfig,
  request: RealtimeSessionRequest = {},
  fetchFn: FetchLike = fetch,
): Promise<RealtimeSessionResponse> {
  const response = await fetchFn(OPENAI_REALTIME_CLIENT_SECRETS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildOpenAIClientSecretRequest(config, request)),
  });

  const payload = (await readJsonResponse(response)) as OpenAIClientSecretResponse;

  if (!response.ok) {
    throw new RealtimeApiError(
      payload.error?.message || `OpenAI Realtime session request failed with ${response.status}.`,
      response.status,
    );
  }

  const clientSecret =
    payload.value || payload.client_secret?.value || payload.session?.client_secret?.value;
  const expiresAt =
    payload.expires_at ||
    payload.client_secret?.expires_at ||
    payload.session?.client_secret?.expires_at;

  if (!clientSecret || !expiresAt) {
    throw new RealtimeApiError("OpenAI response did not include a client secret and expiration.");
  }

  return {
    clientSecret,
    expiresAt,
    model: payload.session?.model || config.model,
  };
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new RealtimeApiError(
      "OpenAI Realtime session response was not valid JSON.",
      response.status,
    );
  }
}
