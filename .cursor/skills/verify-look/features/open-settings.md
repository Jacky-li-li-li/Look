# Open settings

The user opens the Settings view from the sidebar footer to manage profile and providers.

## Sub-features

- `settings-open` reveals the settings UI from the sidebar footer control named Settings (AX may show `SETTINGS` when CSS uppercase applies).

## How to get to it (user POV)

- With the shell visible, choose **Settings** in the sidebar footer.

## Driving it with control-look

Preconditions:

- Active run passes `doctor` and `wait-ready --name "Sidebar navigation"`.
- Supabase Vite env unset so LoginScreen does not replace the shell.

One-shot proof (preferred):

```bash
node .cursor/skills/verify-look/scripts/control-look.mjs prove open-settings
```

Manual steps:

- **Baseline.** `ax-tree` / `screenshot` under `evidence/open-settings/*-before.*`.
- **Open settings.** `click-aria --name "Settings"` (case-insensitive match).
- **Confirm.** AX includes at least one of `Profile`, `General`, `API Keys`, `About`. Capture `ax-after.json` and `ui-after.png`.
- **Proof.** `evidence/open-settings/proof.json` with `ok: true` survives `cleanup`.

## Gotchas

- Footer label may appear as `SETTINGS` in the AX tree because of CSS `text-transform: uppercase`; `click-aria` matches case-insensitively.
- Do not open settings via raw IPC (`settings:*`) — that skips the user path.
