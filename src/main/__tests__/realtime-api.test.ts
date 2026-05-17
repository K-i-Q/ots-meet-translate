import { describe, expect, it, vi } from "vitest";

import { OPENAI_REALTIME_CLIENT_SECRETS_URL } from "../../shared/realtime";
import { buildOpenAIClientSecretRequest, createRealtimeSession } from "../realtime-api";

const config = {
  apiKey: "server-key",
  model: "gpt-realtime-translate",
  secretTtlSeconds: 600,
  transcriptionModel: "gpt-realtime-whisper",
};

describe("Realtime API", () => {
  it("builds the OpenAI client secret request", () => {
    expect(buildOpenAIClientSecretRequest(config)).toMatchObject({
      expires_after: {
        anchor: "created_at",
        seconds: 600,
      },
      session: {
        model: "gpt-realtime-translate",
        audio: {
          output: {
            language: "en",
          },
        },
      },
    });
  });

  it("returns a normalized session response", async () => {
    let requestBody = "";
    const fetchFn = vi.fn(
      async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        requestBody = String(init?.body ?? "");

        return new Response(
          JSON.stringify({
            value: "ek_test",
            expires_at: 123,
            session: {
              model: "gpt-realtime-translate",
            },
          }),
          { status: 200 },
        );
      },
    ) as typeof fetch;

    await expect(createRealtimeSession(config, {}, fetchFn)).resolves.toEqual({
      clientSecret: "ek_test",
      expiresAt: 123,
      model: "gpt-realtime-translate",
    });

    expect(fetchFn).toHaveBeenCalledWith(
      OPENAI_REALTIME_CLIENT_SECRETS_URL,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer server-key",
        }),
      }),
    );

    expect(JSON.parse(requestBody).expires_after).toEqual({
      anchor: "created_at",
      seconds: 600,
    });
  });
});
