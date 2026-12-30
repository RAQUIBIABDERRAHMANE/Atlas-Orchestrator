# Acceptance of the first version

The 14 criteria are those of the product requirements document (PRD). « Tests » are automated, with simulated agents, in `apps/api/test`. « Browser » is `npm run smoke`, on the built app in Chrome. « Real » is `npm run smoke:project -- all` or `npm run smoke:agents`, with the real tools.

| # | Criterion | Met | Proof | Limit |
|---|---|---|---|---|
| 1 | The owner creates a project and keeps an Atlas conversation | Yes | Tests: `api` (creates, edits, archives; keeps everything after a restart), `discovery` (stores the exchange). Browser: chat | |
| 2 | Atlas drafts the PRD and supporting documents from the discussion | Yes | Tests: `discovery` (drafts from confirmed decisions), `flow` (several documents, the PRD first). Real | The text is a draft by a model: it is worth what the owner's reading is worth |
| 3 | The owner reviews and approves versioned documents | Yes | Tests: `discovery` (review and approval; versions protected in the database itself), `flow` (remarks on a passage). Browser | |
| 4 | Atlas proposes epics, tasks, dependencies, criteria and an agent for each task | Yes | Tests: `planning` (needs an approved PRD, then adds tasks that wait for approval). Real | |
| 5 | The owner edits and approves the plan before anything runs | Yes | Tests: `planning` (records what was approved, asks again when it changes), `launch` (refuses what is not approved). Real: a start before approval is refused | |
| 6 | The configuration of an agent says whether it is ready | Yes | Tests: `workspaces` (says what is wrong with an agent, never trusts a sandbox that leaks), `restart` (checks again when a task waited for long). Browser: agents page | Claude Code and Codex only. Antigravity comes later |
| 7 | At least one adapter starts a CLI in a working copy and captures its results | Yes, two | Tests: `attempts`. Real: Claude Code and Codex | |
| 8 | Tasks and executions survive a restart | Yes | Tests: `restart`, `crash` and `crash-combined` (Atlas killed at chosen moments, not only closed) | A program started by a command, whose own parent is also gone, can run to its end (risk R11) |
| 9 | The dashboard and the Kanban show validated states | Yes | Tests: `metrics` (counts exactly what it links to; measures nothing instead of 0 %), `planning` (same moves in the database as on screen). Browser | |
| 10 | Results, changes, remarks and approvals can be traced | Yes | Tests: `reviews` (evidence tied to the commit; every decision kept in the database itself), `database` (append-only journal), `exports` | |
| 11 | A connected memory folder is read, and written to after approval | Not in this edition | | Left out of the public version |
| 12 | Sensitive actions are gated by rules applied when they happen | Yes, with a limit | Tests: `guard`, `commands`, `protections` (attacks by simulated agents), `checks` (never without isolation unless the owner chose so) | On Windows, a program the owner allows for Claude Code runs with their rights, and Atlas cannot control it (risk R1) |
| 13 | The owner can pause, and stop a session | Yes | Tests: `control`, `processes` (leaves nothing behind). Browser: runtime | A pause stops new starts; agents at work end, unless the owner stops them too |
| 14 | A failed or uncertain execution is never marked Done | Yes | Tests: `attempts` (goes to review, never to Done), `crash`, `reviews`, `checks` (never turns an interrupted check into a success). Real | |

Two other requirements belong to this phase: backup and export, covered by `backups`, `exports` and the browser test; and the protection of backups, **partly met**: they stay on this PC and are never sent anywhere, but they are not encrypted.
