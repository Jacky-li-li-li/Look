# Look verification map

Maintained source for verifying user-facing Look behavior. Read this index, then drive the matching feature file.

## Baseline preconditions

- Launch Look with `control-look.mjs launch` so Vite is on `http://127.0.0.1:5174` and Electron exposes CDP on `9222`.
- Use the disposable `LOOK_HOME` printed by launch (under `artifacts/runs/<run-id>/look-home`) and the matching `--user-data-dir` under `artifacts/runs/<run-id>/electron-user-data`.
- Run `control-look.mjs doctor` and require every check `ok: true`.
- Never drive an instance that was not started by this verification run.
- Unset `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` unless the journey is login (configured Supabase shows `LoginScreen` before the shell).

## Driving conventions

- Prefer accessible names (`Sidebar navigation`, `Settings`, `New session`, `Send`) over CSS selectors.
- Treat every `control-look` command as literal.
- Restore mutated LOOK_HOME state after a journey when the next journey needs a clean baseline; keep evidence files.

## Proof and skip reporting

- UI proof includes an AX tree dump and a screenshot with the shell chrome visible.
- Mutation proof includes a second read of LOOK_HOME (file listing or file contents).
- Report an unreachable entry point with the command attempted and the unmet precondition. Do not mark it verified via a different path.

## Feature entry contract

Each feature file: H1 + one paragraph, then exactly `Sub-features`, `How to get to it (user POV)`, `Driving it with control-look`, `Gotchas`.

## One-shot proofs

```bash
node .cursor/skills/verify-look/scripts/control-look.mjs prove all
```

## Features

- [Shell chrome](./shell-chrome.md) — sidebar and main shell visible after launch.
- [Open settings](./open-settings.md) — open Settings from the sidebar footer.
- [New session](./new-session.md) — start a new session from the project header / sidebar control.
- [First message](./first-message.md) — send a first chat message and persist a session `.jsonl` (requires `--with-mock-llm`).
- [First message (DeepSeek)](./first-message-deepseek.md) — same journey via built-in DeepSeek + `DEEPSEEK_API_KEY` env (`--with-deepseek`; not in `prove all`).
