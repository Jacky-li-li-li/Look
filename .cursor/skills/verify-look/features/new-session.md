# New session

The user starts a fresh chat session for the current project from the sidebar.

## Sub-features

- `session-new` creates a new session via `Create first session` (empty project) or `New session`.

## How to get to it (user POV)

- On an empty project, choose **Create first session**.
- Or choose **New session** on the project header / toolbar.

## Driving it with control-look

Preconditions:

- Shell chrome / `wait-ready` passes.
- Disposable LOOK_HOME from this run (default workspace is created on first launch).

One-shot proof (preferred):

```bash
node .cursor/skills/verify-look/scripts/control-look.mjs prove new-session
```

Manual steps:

- **Baseline.** Read `LOOK_HOME/session-drafts.json` entry count; dump `ax-before` / screenshot.
- **Create.** `click-aria --name "Create first session"` if present, else `--name "New session"`.
- **Confirm.** Draft count increases **and** the chat UI shows `Send` / `chat input` / `New chat`. (A `.jsonl` appears only after the first persisted message — drafts are the immediate side effect.)
- **Proof.** `evidence/new-session/proof.json` with `ok: true` survives `cleanup`.

## Gotchas

- Multiple `New session` nodes can exist; prefer `Create first session` on empty LOOK_HOME.
- If a prior `prove open-settings` left Settings open in the same run, `prove new-session` tries Back first.
- Do not seed sessions via vitest helpers for this journey.
