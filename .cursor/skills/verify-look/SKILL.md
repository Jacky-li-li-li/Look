---
name: verify-look
description: Drive the Look Electron desktop app the way a user does — launch an isolated instance, doctor it, exercise feature-map journeys via CDP, and keep evidence. Use when proving Look behavior beyond unit/structural tests.
---

# Verify Look

Look is an Electron + React desktop AI workbench. This skill launches a disposable instance, checks it is safe to drive, then follows `.cursor/skills/verify-look/features/` recipes through the real UI over Chromium DevTools Protocol (CDP).

## Launch

From the Look repo root:

```bash
node .cursor/skills/verify-look/scripts/control-look.mjs launch --run-id verify-$USER-$(date +%s)
```

What it does:

- Sets a disposable `LOOK_HOME` under `.cursor/skills/verify-look/artifacts/runs/<run-id>/look-home` (never `~/.look` / `~/.look-dev`, and never a path inside those trees). `--run-id` must match `^[A-Za-z0-9._-]+$`; `--look-home` must resolve under that same `artifacts/runs/<run-id>/` directory.
- Isolates Chromium / Electron `userData` under `.cursor/skills/verify-look/artifacts/runs/<run-id>/electron-user-data` via `--user-data-dir` **before** the app entry. `requestSingleInstanceLock` keys off `userData`, not `LOOK_HOME` — without this switch a verify launch fights or pollutes the real Look app’s profile and single-instance lock.
- Starts Vite on **5174** (`npm run dev:renderer --workspace=@look/electron`).
- Builds main if `apps/electron/dist/src/main/index.js` is missing, then starts Electron with Chromium switches **before** the app entry (`--remote-debugging-port=9222 --user-data-dir=… --disable-dev-shm-usage --no-sandbox …`) plus `SANDBOX_GPU_WORKAROUND=1`. Switches after the entry are ignored by Chromium and the renderer will die on broken `/dev/shm`.
- Optional `--with-mock-llm`: starts `mock-openai-completions.mjs`, seeds `custom-providers.json` + `settings.json` (`verify-mock`/`verify-1`) for offline first-message proofs. No real API keys.
- Optional `--with-deepseek`: seeds `settings.json` for built-in `deepseek`/`deepseek-flash`. Requires `DEEPSEEK_API_KEY` in the environment (presence check only; key never written to LOOK_HOME or evidence).
- Writes `.cursor/skills/verify-look/artifacts/runs/active-run.json` early (partial, with pids as they appear). A failed launch SIGTERM/SIGKILL’s recorded pids and clears the pointer; if the harness itself is killed mid-launch, `cleanup` (or `cleanup --force`) still reaps from the partial state.

Ready means: Vite answers on 5174 **and** CDP `/json/version` answers **and** a page target exists. After launch, run `wait-ready` before driving — the first paint can lag behind CDP. Headless Linux needs a display: start `Xvfb :99` (or `xvfb-run`) and export `DISPLAY` **before** launch so Electron keeps the display after the launch process exits.

Teardown is `cleanup` (below). Only one active run at a time; launch refuses if `active-run.json` exists.

## Doctor

```bash
node .cursor/skills/verify-look/scripts/control-look.mjs doctor
```

Read-only. Requires every check `ok: true`: Vite, CDP, renderer page, disposable LOOK_HOME, `userData` under the run directory, vite/electron pids alive, launch not still marked partial. Run this first whenever anything looks off. Exit code 1 on failure.

## Drive

Harness: `control-look.mjs` CDP helpers against the Electron renderer.

```bash
node .cursor/skills/verify-look/scripts/control-look.mjs ax-tree --path <evidence>/ax.json
node .cursor/skills/verify-look/scripts/control-look.mjs screenshot --path <evidence>/ui.png
node .cursor/skills/verify-look/scripts/control-look.mjs wait-ready --name "Sidebar navigation"
node .cursor/skills/verify-look/scripts/control-look.mjs click-aria --name "Settings"
node .cursor/skills/verify-look/scripts/control-look.mjs eval 'document.title'
node .cursor/skills/verify-look/scripts/control-look.mjs cdp Runtime.evaluate '{"expression":"1+1","returnByValue":true}'
```

Prefer accessible names from the feature map (`Sidebar navigation`, `New session`, `Settings`, `Send`, …). Do not click by CSS position. Follow the matching file under `features/` — every listed entry point is in scope; skipping one is a failure for that feature, not a pass via another path.

If Supabase env (`VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`) is set, the Login screen may block the shell. Unset those for verification unless the journey is login itself.

## Evidence

Per-run directory: `.cursor/skills/verify-look/artifacts/runs/<run-id>/evidence/`.

Proof standards:

- Exercise the real UI path (ARIA click / keyboard), not IPC test hooks or vitest.
- Capture action + resulting state (AX tree and/or screenshot before and after).
- Confirm side effects under the run’s `LOOK_HOME` when the feature mutates storage (new files, settings keys).
- Record feature id + entry point with every artifact.

Cleanup must not delete this evidence directory.

## Cleanup

```bash
node .cursor/skills/verify-look/scripts/control-look.mjs cleanup
# or, if active-run.json is partial / unreadable after a crash:
node .cursor/skills/verify-look/scripts/control-look.mjs cleanup --force
```

SIGTERM then SIGKILL only the pids recorded in `active-run.json` (including partial launches). Removes the active pointer. Leaves `evidence/`, the disposable `look-home`, and `electron-user-data` for inspection.

## Helpers

| Command | Purpose |
| --- | --- |
| `launch` | Start isolated Vite + Electron (`LOOK_HOME` + `--user-data-dir`); write active-run state |
| `doctor` | Read-only health of the active run (includes userData under run dir) |
| `ax-tree` | Dump Accessibility.getFullAXTree to a file |
| `screenshot` | PNG via Page.captureScreenshot |
| `click-aria --name` | Click the AX node with that accessible name |
| `fill-aria --name --text` | Fill an AX textbox (contenteditable chat input included) |
| `wait-ready` | Poll until DOM complete and an AX name (default `Sidebar navigation`) appears |
| `assert-ax --any-of` | Fail unless one of the named AX labels is present |
| `prove <feature\|all>` | Drive open-settings, new-session, and/or first-message with before/after evidence + proof.json; `first-message-deepseek` is opt-in |
| `launch … --with-mock-llm` | Also start a local OpenAI-compatible mock and seed LOOK_HOME custom provider (fixture; not a real key) |
| `launch … --with-deepseek` | Seed built-in DeepSeek defaults; require `DEEPSEEK_API_KEY` in env (never write the key to disk) |
| `eval` / `cdp` | Low-level Runtime / raw CDP |
| `cleanup [--force]` | Stop this run’s processes; keep evidence |

## Feature map

See [`features/README.md`](features/README.md). Seeded journeys: shell chrome, open settings, new session, first message (`--with-mock-llm`), first message DeepSeek (`--with-deepseek`, opt-in). Expand with `/maintain-verification-skill` as the UI changes.
