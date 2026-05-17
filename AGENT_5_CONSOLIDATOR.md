# Agent 5 Prompt - Consolidator

You are Agent 5, the consolidator, working inside `<repo-root>`.

Run only after Agents 1-4 are finished.

You are not alone in this codebase. Other agents have already made edits. Do not revert work unless it is clearly broken and must be replaced to make the app function.

## Goal

Integrate the parallel work into a runnable, tested local desktop prototype.

## Read First

- `DEVELOPMENT_PLAN.md`
- `AGENT_1_ELECTRON_FOUNDATION.md`
- `AGENT_2_REALTIME_API_CLIENT.md`
- `AGENT_3_AUDIO_ROUTING_UI.md`
- `AGENT_4_DOCS_UX.md`
- all changed project files

## Tasks

1. Inspect the final file tree and dependency graph.
2. Resolve conflicts or missing integration points.
3. Ensure `.env.example` exists and `.env` can be copied from the existing extension project without committing secrets.
4. Run:
   - `pnpm install`
   - `pnpm typecheck`
   - `pnpm test`
   - `pnpm build`
5. Fix failures.
6. If possible, start the app with `pnpm dev` long enough to confirm Electron launches.
7. Stop any long-running command before finalizing unless the user explicitly wants it left running.

## Expected Result

The user can run the app, select a real microphone, select BlackHole 2ch as translated output, select BlackHole 2ch as Google Meet microphone, and speak Portuguese so the meeting hears English translated audio.

## Completion

In your final response, list changed files, commands run, and any remaining limitations or manual test steps.

