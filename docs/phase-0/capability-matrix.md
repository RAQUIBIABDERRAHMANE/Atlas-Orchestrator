# CLI capability matrix

Measured on 28 December 2026, Windows 11 Pro 26200 in throwaway repositories. **Tested** means observed here; **documented** means stated by the vendor only.

| Capability | Claude Code 2.1.358 | Codex CLI 0.180.0 | Antigravity CLI 1.6.4 |
|---|---|---|---|
| Sign-in | Subscription (tested) | ChatGPT account (tested) | Cached Google sign-in (tested) |
| Launch | `claude.exe -p` | `node …/codex.js exec` (avoids the `.cmd` shim) | `agy.exe` |
| Prompt on stdin | Tested | Tested (`-`) | Tested (`--input-format stream-json`) |
| Event stream | `--output-format stream-json --verbose` (tested) | `--json` (tested) | `--output-format stream-json` (tested) |
| End signal | `result` event | `turn.completed` / `turn.failed` | `result` event |
| Resume by ID | Tested (`session_id`) | Tested (`thread_id`) | Tested (`conversation_id`) |
| Unknown model | Exit 1, `is_error: true`, but `subtype: "success"` | Exit 1, `turn.failed` | Exit 1, `status: "ERROR"` |
| Refused action | Exit 0; `permission_denied` event and `permission_denials` | Exit 0; only visible in command output or stderr | Exit 0, `SUCCESS`; `denied_actions` in the result |
| File write outside the workspace | Refused (tested) | Refused by the OS sandbox (tested) | Refused for the file tool (tested); shell escape not tested |
| Read outside the workspace | Refused with `--restricted` (tested) | **Allowed** for at least one file in the user profile (observed) | Not tested |
| Read-only profile | `dontAsk` refused the write (tested) | `--sandbox read-only` refused the write (tested) | `--mode plan` left the project unchanged, but wrote a plan file in its own folder (tested) |
| Shell containment on native Windows | None (documented); with `--restricted` and file tools only, there was no shell and an outside read was refused (tested) | OS sandbox (tested) | OS sandbox documented for recent Windows 11; not verified |
| Cancel by killing the process tree | Tested; the tool's child process also stopped | Tested; same | Tested; same |
| Model | Accepted and reported in the stream | Unknown model rejected; the model used is not reported | Accepted and reported |
| Effort | Flag accepted; applied level not reported | Flag accepted; applied level not reported | Part of the model name; separate `--effort` flag not tested |
| Trivial run, wall time | 5–7 s | 7–12 s | about 60 s |

## Rules for the adapters
1. **Exit code 0 never means the task succeeded.** All three return 0 when an action was refused. Read refusals, inspect Git, then route to In Review.
2. Claude: test `is_error`, never `subtype`.
3. No end event means `Unknown`, whatever the exit code.
4. Codex needs `windows.sandbox` set explicitly with `--ignore-user-config`; without it, `workspace-write` behaved as read-only.
5. Codex runs use `approval_policy="never"`: the sandbox stays on and nothing waits for an answer.
6. Effort is displayed as "requested", not "applied" (FR-AGENT-004).
7. Remove provider API keys and parent `CLAUDE*` variables from the child environment. Never use `claude --bare`: it ignores the subscription.
8. Never use the options that skip permissions or the sandbox.
9. Under heavy load Claude could not check a PowerShell command within its 5 s limit and refused it. Such a refusal is retryable.

## Added in phase 4 (28 December 2026)
- Codex: with `windows.sandbox="mxc"` and a minimal filesystem profile, reads and writes outside the workspace, writes to `.git`, and network access were refused; Node worked, Git did not. `elevated` refused that profile.
- In that sandbox PowerShell refuses `npm` (a `.ps1` script); `npm.cmd` works. The Codex adapter says so in its instructions.
- Claude Code: `--restricted` with a hook from `--settings` held even when the repository's own settings tried to disable hooks.
- Both agents completed a small task through Atlas (`npm run smoke:agents`): Claude Code in 19 s, Codex in 42 s.
- A second Codex run, meant to try `npm.cmd` in a full session, met the real usage limit. `npm.cmd` was only tried directly in the sandbox.

## Added on 29 December 2026: asking before a command
- Claude Code 2.1.358: a hook answering "ask" sends the question to Atlas, and the session waits for the answer. Tested with the real program: allow, refuse with a note, and a command run after a 20-minute wait.
- Codex: `exec` has no way to wait for an answer, so it stays in its sandbox without asking.

## Limits of these tests
Short prompts, mostly one successful run per scenario. Early runs were distorted by CPU load. Long tasks, quota exhaustion, expired sign-in and network loss were not tested.
