# AGENTS.md — working rules for this fork

## What this repository is

A fork of the official Dirac agent (`upstream` = `github.com/dirac-run/dirac`, `origin` = `github.com/big-bunny-ball/BigBunnyBall-Dirac-Agent`), currently at v0.6.9.

The goal of the fork is a personalised agent: our own localhost/desktop frontend talking to our own Dirac build, with ACP kept as the internal contract. See `PROJECT_MEMORY.md` for the decisions and `TODO.md` for the current plan.

Layout:

- `cli/` — the CLI and the ACP agent (`cli/src/acp`, `cli/src/agent`).
- `src/` — core agent code shared with the VS Code extension.
- `frontend/` — our web UI and its zero-dependency Node server (not upstream code).

## Hard rules

1. **Never write to the live `~/.dirac`.** That directory belongs to the Zed ACP sessions. Anything that spawns a Dirac build (tests, probes, the frontend server) must set `DIRAC_DIR` to a scratch directory, and `DIRAC_DATA_DIR` if data should live elsewhere. The frontend server does this by default (`~/.dirac-frontend`).
2. **Never modify the installed copy** under `AppData\Local\Zed\external_agents\registry\npx\dirac\node_modules\dirac-cli`. It carries local bundle patches; touching it can break running Zed sessions.
3. **Do not run `npm run cli:link` or `npm run cli:dev`.** They call `npm link` and create a global `dirac-cli`. Use `npm run cli:build`, then `node cli/dist/cli.mjs`.
4. **Do not print secrets.** `~/.dirac/data/globalState.json` and `secrets.json` contain API keys. Grep for the field you need; never `cat` those files.
5. **Ports:** the frontend defaults to `127.0.0.1:4179`. Do not use 8088, 8888 or 8765 — they already point at other frontends.
6. **Never restart the frontend server from a session that runs on it.** When a change needs a restart (`frontend/server.mjs` or anything under `frontend/lib/`), make the edit and tell the user to restart. Stopping the server kills the agent's own connection and the turn it is in.

## Frontend development

```
node frontend/server.mjs                 # http://127.0.0.1:4179
node frontend/tools/smoke-test.mjs       # end-to-end: session, prompt, permissions, delete
node frontend/tools/probe-acp.mjs        # print the ACP surface of the spawned agent
```

- The server has no npm dependencies; keep it that way unless there is a strong reason.
- The UI is vanilla ES modules in `frontend/public/js`; syntax highlighting uses vendored Prism in `frontend/public/vendor/prism`.
- Prism components must be loaded in dependency order (for example `prism-markup-templating.js` before `prism-php.js`).
- Styles live in `frontend/public/styles/`; `tokens.css` holds the type scale, the skins (`html[data-skin]`) and the two themes (`hud` = Ink Volt, dark and default; `zed` = Slate Paper, light), and `skin.css` is the `hud` skin (corner brackets, tick rulers, halftone, entrance motion). The `hud` layers are `frontend/public/js/hud.js` (orchestrator, readout, skins, GSAP), `hud-three.js` (minimal three.js shader backdrop), `hud-core.js` (cel-shaded core in the empty-state stage), `hud-fx.js` (canvas 2D event bursts and sweep) and `hud-physics.js` (Matter.js chip toolbox); `tooltip.js` owns the delegated tooltip. `codeblock.js` owns the shared code block (language label, wrap and copy buttons, Prism highlighting) that `markdown.js` and `tools.js` both use, and `settings.js` owns the Settings popover (chat font size, stored in `localStorage["dirac.chatFontSize"]`). `frontend/public/js/mention.js` owns the composer's `@` file and `/` command pickers, which query `GET /api/fs/search`. Fonts (Barlow Condensed, Barlow, JetBrains Mono, Bricolage Grotesque for assistant replies, Big Shoulders Display), GSAP, three.js r170, Matter.js and the Datapack icon set are vendored under `frontend/public/vendor/` with their licences. `PRODUCT.md` and `DESIGN.md` describe the product and the design system.
- Verify UI changes in headed Chrome at 1920x1080. Chrome caches ES modules, so reload with the cache disabled after editing `frontend/public/js` (the scratch CDP drivers in `.tmp/`, which is gitignored, do this).
- `frontend/public/js/api.js` logs event-handler errors with `console.error`; do not swallow them again, and do not shadow module-level functions with parameters of the same name in `chat.js`.
- Building the fork on Windows: `npm install`, then `npm install-scripts approve grpc-tools && npm rebuild grpc-tools` (protoc is needed by `npm run protos`), then `npm run cli:build`. The frontend server prefers `cli/dist/cli.mjs` over the installed Zed copy. Do not run `npm run cli:link` or `npm run cli:dev`.
- Auto-condense in this fork defaults to 850,000 tokens (`src/shared/context-management.ts`), and the frontend's isolated state sets `autoCondenseContextLimits.openai` to the same value. The installed Zed copy still defaults to upstream's 272,000; the live `~/.dirac/data/globalState.json` now carries `autoCondenseContextLimits.openai = 850000` (applied 2026-12-30), which the running agent only picks up after a restart.

## Conventions

- Tabs for indentation, matching the existing TypeScript and CSS.
- Keep changes scoped; this fork tracks upstream, so prefer small, reviewable diffs over sweeping refactors.
- When writing source files, avoid literal HTML entities (for example `&`) — the file-writing path decodes them. Build entity strings at runtime instead.

## Known upstream bugs to port from the bundle patches

1. Session replay drops user prompts when a persisted update journal exists (`DiracAgent.replayLoadedSessionHistory`).
2. The atomic runtime-config save fails with `EPERM` when the client holds the session JSON open (`acp-session-runtime-config.ts`); it needs a retry plus an in-place write fallback.

The patch scripts and `cli.mjs` backups for these live outside the repo in `C:\Users\Tianyu He\Desktop\Zed-Home\.tmp`.
