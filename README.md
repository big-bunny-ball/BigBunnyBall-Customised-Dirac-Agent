# BunnyBall-DIRAC

A personalised coding agent: BigBunnyBall's own build of Dirac, forked from the official agent at v0.6.9, with a localhost web UI in place of the editor plugin.

The agent is the fork (`cli/`, `src/`). The UI is `frontend/`, a zero-dependency Node server and a vanilla ES module app that talks to the agent over ACP.

## Launch

From any terminal:

```
bunnyball-dirac
```

From this folder you can also use `launch.cmd` or `npm start`. The server listens on http://127.0.0.1:4179 and opens your browser. In Chrome or Edge, install it as an app from the address bar to get a window of its own. Stop it with Ctrl+C.

## What is different from upstream

- **Frontend.** Sessions sidebar, transcript with tool cards, diffs, terminal output, code blocks with wrap and copy, queued messages, permission prompts with allow or reject for the rest of the turn, inline image attachments, file tree and preview, extensions for skills, tools and rules, settings, five colour palettes in two themes, and native Windows turn notifications.
- **Context settings.** Max context window and condense threshold are editable in Settings and applied by reloading the agent.
- **Fixes ported into source.** Session replay no longer drops user prompts when a persisted journal exists, and the session runtime-config save retries and falls back to an in-place write instead of failing on a locked file. Both have tests under `cli/src`.
- **Custom TypeScript tools** ship pre-loaded with the agent build.
- **Build.** `npm run cli:build` works on Windows.

## Layout

- `cli/` is the CLI and the ACP agent.
- `src/` is the core agent code shared with the editor extension.
- `frontend/` is the web UI and its server.

## State and options

The app runs its own agent processes against an isolated home (`~/.dirac-frontend` by default), so it never writes to another client's data. Useful variables:

- `FRONTEND_DIRAC_DIR` changes that home.
- `FRONTEND_NOTIFICATIONS=0` turns the turn notifications off.
- `FRONTEND_OPEN=1` opens a browser when the server starts.

## Development

```
npm install
npm install-scripts approve grpc-tools && npm rebuild grpc-tools
npm run cli:build
node frontend/server.mjs
```

`frontend/tools/smoke-test.mjs` runs an end-to-end check against a running server.
