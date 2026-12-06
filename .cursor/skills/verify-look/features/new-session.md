# New session

The user starts a fresh chat session for the current project from the sidebar.

## Sub-features

- `session-new` creates a new session via the control named `New session`.

## How to get to it (user POV)

- Choose **New session** on the project header (or the sidebar new-session control when a project is selected).

## Driving it with control-look

Preconditions:

- Shell chrome journey passes.
- At least one project exists under LOOK_HOME **or** the empty-state still exposes `New session`. If the control is missing, fail this journey and record the unmet precondition — do not invent a project via test-only APIs unless a future map entry documents that as a user path.

- **Baseline AX.** Dump `evidence/new-session/ax-before.json`.
- **Create session.** Run `node .cursor/skills/verify-look/scripts/control-look.mjs click-aria --name "New session"`.
- **Confirm.** Dump `ax-after.json` and screenshot; session list / top bar reflects a new session. Optionally list `LOOK_HOME` session files for a side-effect proof.
- **Proof.** Retain artifacts after cleanup.

## Gotchas

- Empty LOOK_HOME may require creating a project first (user path TBD in a later feature file). Until that exists, report skip with the missing precondition rather than seeding via vitest helpers.
- Multiple `New session` nodes can exist; `click-aria` clicks the first AX match — prefer the visible project-header control once projects exist.
