# First message (DeepSeek)

The user sends a first chat message through the **built-in DeepSeek provider** and Look persists a real session `.jsonl` with a user message and a real DeepSeek assistant reply.

## Sub-features

- `session-first-message-deepseek` uses env `DEEPSEEK_API_KEY` (never written to disk) with `defaultProvider=deepseek` / `defaultModel=deepseek-flash`.

## How to get to it (user POV)

- Launch with DeepSeek configured (API key in environment).
- Create a session, type into **chat input**, choose **Send**.
- Wait for the assistant reply; a `.jsonl` appears under the workspace sessions directory.

## Driving it with control-look

Preconditions:

- `DEEPSEEK_API_KEY` is set in the environment (non-empty). The harness checks presence only and never prints the value.
- Launch with `--with-deepseek` (seeds settings only; key stays in env inherited by Electron).
- Shell chrome / `wait-ready` passes.
- Network reachability to `api.deepseek.com`.

One-shot proof:

```bash
node .cursor/skills/verify-look/scripts/control-look.mjs launch --run-id verify-$USER-$(date +%s) --with-deepseek
node .cursor/skills/verify-look/scripts/control-look.mjs doctor
node .cursor/skills/verify-look/scripts/control-look.mjs prove first-message-deepseek --timeout 180000
node .cursor/skills/verify-look/scripts/control-look.mjs cleanup
```

Manual steps:

- **Baseline.** Count `*.jsonl` under LOOK_HOME; dump ax/screenshot.
- **Open chat / fill / Send** as in first-message.
- **Confirm.** `.jsonl` grows; copied evidence redacts any accidental key; `proof.json` shows `provider: deepseek`, `userSeen` + `assistantSeen`, and a short non-secret assistant excerpt.

## Gotchas

- Not part of `prove all` (costs tokens / needs a real key). Opt-in only.
- Do not invent credentials if the env var is missing.
- Do not commit `auth.json`, launch logs, or runs/ evidence (gitignored).
- Offline mock path remains `first-message` + `--with-mock-llm`.
