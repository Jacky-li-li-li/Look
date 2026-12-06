# Shell chrome

After launch (and when Supabase is not gating login), the user sees the Look shell: sidebar navigation and the main chat area.

## Sub-features

- `shell-sidebar` exposes the sidebar landmark named `Sidebar navigation`.
- `shell-secondary` exposes the footer landmark named `More views` (Drafts / Scheduled / Agents / Settings).
- `shell-projects` exposes the projects landmark named `Projects and sessions`.

## How to get to it (user POV)

- Launch Look with an empty disposable LOOK_HOME and no Supabase env; the shell appears without signing in.

## Driving it with control-look

Preconditions:

- Active run passes `doctor`.
- Supabase Vite env is unset so `LoginScreen` does not replace the shell.

- **Wait for shell.** Run `node .cursor/skills/verify-look/scripts/control-look.mjs wait-ready --name "Sidebar navigation"`.
- **Confirm sidebar.** Run `node .cursor/skills/verify-look/scripts/control-look.mjs ax-tree --path .cursor/skills/verify-look/artifacts/runs/<run-id>/evidence/shell-chrome/ax.json`. The tree includes accessible names `Sidebar navigation` and `More views`.
- **Capture chrome.** Run `node .cursor/skills/verify-look/scripts/control-look.mjs screenshot --path .cursor/skills/verify-look/artifacts/runs/<run-id>/evidence/shell-chrome/ui.png`. The PNG shows the left sidebar.
- **Proof.** Evidence files exist after `cleanup`; AX JSON still contains `Sidebar navigation`.

## Gotchas

- If Supabase is configured, the AX tree shows login fields instead — unset `VITE_SUPABASE_*` or treat that as a different feature.
- Single-instance lock keys off Electron `userData`, not `LOOK_HOME`. Launch always passes `--user-data-dir=<run>/electron-user-data` before the app entry so verify runs do not quit against (or write into) the real Look Chromium profile. A second Electron that shares that same `user-data-dir` still quits immediately.
- Vite must stay on 5174 (`strictPort`); a stolen port makes Electron load a blank window.
