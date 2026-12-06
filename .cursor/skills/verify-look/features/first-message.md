# First message

The user sends a first chat message in a session and Look persists a real session `.jsonl` (not only a draft in `session-drafts.json`).

## Sub-features

- `session-first-message` fills the chat input, clicks Send, receives an assistant reply, and writes `workspaces/*/sessions/*.jsonl` under LOOK_HOME.

## How to get to it (user POV)

- After launch (empty LOOK_HOME), choose **Create first session** (or **New session**) so the chat composer is visible.
- Type into **chat input**, then choose **Send**.
- Wait until the assistant reply finishes; the session file appears under the workspace sessions directory.

## Driving it with control-look

Preconditions:

- Shell chrome / `wait-ready` passes.
- Launch with `--with-mock-llm` so LOOK_HOME is seeded with a disposable custom provider (`verify-mock` / `verify-1`) pointing at a local OpenAI-compatible mock. **Do not invent real API credentials.**
- Disposable LOOK_HOME from this run.

One-shot proof (preferred):

```bash
node .cursor/skills/verify-look/scripts/control-look.mjs launch --run-id verify-$USER-$(date +%s) --with-mock-llm
node .cursor/skills/verify-look/scripts/control-look.mjs doctor
node .cursor/skills/verify-look/scripts/control-look.mjs prove first-message
node .cursor/skills/verify-look/scripts/control-look.mjs cleanup
```

Manual steps:

- **Baseline.** Count `*.jsonl` under LOOK_HOME; dump `ax-before` / screenshot.
- **Open chat.** `click-aria --name "Create first session"` if needed until `chat input` / `Send` appear.
- **Fill.** `fill-aria --name "chat input" --text "…"`.
- **Send.** `click-aria --name "Send"`.
- **Confirm.** `.jsonl` count increases; evidence copies one file to `evidence/first-message/session.jsonl`.
- **Proof.** `evidence/first-message/proof.json` with `ok: true` survives `cleanup`.

## Gotchas

- Session `.jsonl` is flushed on the first **assistant** message (pi SessionManager). Drafts alone are not enough — that is covered by `new-session`.
- Without `--with-mock-llm`, this journey fails fast rather than inventing credentials.
- Chromium `/dev/shm` switches must still precede the Electron entry (launch already does this).
- Headless Linux: export `DISPLAY` (e.g. Xvfb `:99`) before launch.
