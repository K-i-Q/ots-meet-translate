# Agent 2 Prompt - Realtime API and Client

You are Agent 2 working inside `<repo-root>`.

You are not alone in this codebase. Other agents may edit different files in parallel. Do not revert edits made by others. Keep your write scope focused.

## Goal

Implement the local OpenAI Realtime session API and the renderer-side Realtime WebRTC client.

## Read First

- `DEVELOPMENT_PLAN.md`

## Owned Files

You own these files/directories:

- `src/main/realtime-api.ts`
- `src/main/config.ts`
- `src/main/server.ts`
- `src/shared/realtime.ts`
- `src/renderer/lib/realtime-client.ts`
- `src/renderer/lib/realtime-types.ts`
- tests for these modules

You may make minimal edits to `src/main/index.ts` or equivalent only to start/stop the local API if Agent 1 has created it. Do not rewrite Electron shell code.

## Requirements

- Load `.env` from the project root using `dotenv`.
- Read:
  - `OPENAI_API_KEY`
  - `OPENAI_REALTIME_MODEL`, default `gpt-realtime-translate`
  - `OPENAI_REALTIME_SECRET_TTL_SECONDS`, default `600`
- Create `POST /api/realtime/session`.
- Mint an ephemeral client secret with OpenAI's Realtime/translations endpoint.
- Do not expose the long-lived API key to the renderer.
- Renderer client should:
  - request session from local API;
  - create RTCPeerConnection;
  - attach selected microphone stream;
  - receive remote translated audio stream;
  - send session instructions/update if needed after data channel opens;
  - expose status/error callbacks.
- Translation defaults:
  - Portuguese input;
  - English output;
  - voice `marin`;
  - direct natural translation only.

## Completion

Run targeted tests/typechecks if available. In your final response, list changed files and any commands run.

