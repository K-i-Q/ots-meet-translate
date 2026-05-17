import http, { type IncomingMessage, type Server, type ServerResponse } from "node:http";

import {
  LOCAL_REALTIME_API_HOST,
  LOCAL_REALTIME_API_PORT,
  LOCAL_REALTIME_SESSION_PATH,
  type RealtimeSessionRequest,
} from "../shared/realtime";
import { loadRealtimeConfig, type RealtimeApiConfig } from "./config";
import { createRealtimeSession, RealtimeApiError } from "./realtime-api";

export interface RealtimeApiServerOptions {
  host?: string;
  port?: number;
  config?: RealtimeApiConfig;
}

export interface StartedRealtimeApiServer {
  server: Server;
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

export async function startRealtimeApiServer(
  options: RealtimeApiServerOptions = {},
): Promise<StartedRealtimeApiServer> {
  const host = options.host || LOCAL_REALTIME_API_HOST;
  const server = createRealtimeApiServer(options.config);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? LOCAL_REALTIME_API_PORT, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Realtime API server did not bind to a TCP address.");
  }

  return {
    server,
    host,
    port: address.port,
    url: `http://${host}:${address.port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export function createRealtimeApiServer(config?: RealtimeApiConfig): Server {
  return http.createServer(async (request, response) => {
    setCorsHeaders(response);

    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }

    const path = request.url?.split("?")[0];

    if (request.method !== "POST") {
      writeJson(response, 404, { error: "Not found" });
      return;
    }

    try {
      if (path === LOCAL_REALTIME_SESSION_PATH) {
        const body = await readJsonBody<RealtimeSessionRequest>(request);
        const session = await createRealtimeSession(config || loadRealtimeConfig(), body);
        writeJson(response, 200, session);
        return;
      }

      writeJson(response, 404, { error: "Not found" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to create Realtime session.";
      const statusCode = error instanceof RealtimeApiError && error.status ? error.status : 500;
      writeJson(response, statusCode, { error: message });
    }
  });
}

function setCorsHeaders(response: ServerResponse): void {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Access-Control-Allow-Private-Network", "true");
}

function writeJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  response.writeHead(statusCode, { "Content-Type": "application/json" });
  response.end(JSON.stringify(payload));
}

async function readJsonBody<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const rawBody = Buffer.concat(chunks).toString("utf8").trim();
  if (!rawBody) {
    return {} as T;
  }

  return JSON.parse(rawBody) as T;
}
