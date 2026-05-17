# Agent 4 Prompt - UX, Test Checklist, and Docs

You are Agent 4 working inside `<repo-root>`.

You are not alone in this codebase. Other agents may edit different files in parallel. Do not revert edits made by others. Keep your write scope focused.

## Goal

Create the practical documentation and local-test UX support for the Google Meet translation prototype.

## Read First

- `DEVELOPMENT_PLAN.md`

## Owned Files

You own these files/directories:

- `README.md`
- `.env.example`
- `src/renderer/components/**`
- `src/renderer/lib/status-copy.ts`
- tests for these modules

You may make small additive edits to `src/renderer/App.tsx` only if Agent 3 has created extension points or components need to be imported. Do not rewrite the app.

## Requirements

- README must explain:
  - install dependencies;
  - set `.env`;
  - install/configure BlackHole 2ch;
  - run the app;
  - choose BlackHole in Google Meet as microphone;
  - test with another account/device;
  - common failure cases.
- `.env.example` must include:
  - `OPENAI_API_KEY`
  - `OPENAI_REALTIME_MODEL=gpt-realtime-translate`
  - `OPENAI_REALTIME_SECRET_TTL_SECONDS=600`
- Components/status copy should help the user understand:
  - whether a microphone is selected;
  - whether output routing is supported;
  - whether translated audio is being sent to the selected output.
- Keep docs direct and practical.

## Completion

Run targeted tests/typechecks if available. In your final response, list changed files and any commands run.

