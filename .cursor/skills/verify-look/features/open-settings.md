# Open settings

The user opens the Settings view from the sidebar footer to manage profile and providers.

## Sub-features

- `settings-open` reveals the settings UI from the sidebar footer control labelled `SETTINGS` (sidebar footer; title attribute may still say Settings).

## How to get to it (user POV)

- With the shell visible, choose **Settings** in the sidebar footer.

## Driving it with control-look

Preconditions:

- Shell chrome journey already passes (sidebar visible).
- Active run passes `doctor`.

- **Open settings.** Run `node .cursor/skills/verify-look/scripts/control-look.mjs click-aria --name "SETTINGS"`.
- **Confirm.** Run `ax-tree` to `evidence/open-settings/ax-after.json` and `screenshot` to `evidence/open-settings/ui-after.png`. The tree or screenshot shows the settings surface (profile tab or settings chrome), not only the footer label.
- **Proof.** Keep both artifacts after cleanup.

## Gotchas

- Collapsed sidebar may show an icon-only control; prefer the AX name `SETTINGS` from a fresh `ax-tree` if the label drifts.
- Do not open settings via raw IPC (`settings:*`) — that skips the user path.
