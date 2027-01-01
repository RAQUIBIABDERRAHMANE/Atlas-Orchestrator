# Contributing to Atlas

Thank you for wanting to help. Code, translations, bug reports, ideas and better docs are all welcome, and small changes are the easiest to review.

## Where to start

| Idea | What it involves |
|---|---|
| **Another language** | The texts are written in French in the code, inside `tr()`, and `packages/shared/src/english.ts` holds their English. A third language needs a file like that one |
| **macOS and Linux** | Atlas is built and tested on Windows only. Stopping programs and isolating checks are the parts tied to Windows |
| **Antigravity CLI** | A third agent, next to Claude Code and Codex. See `apps/api/src/adapters` |
| **Docs** | Anything that confused you while installing or using Atlas |

For anything large, open an issue first and describe your plan, so nobody does the work twice.

## Set up

You need [Node.js](https://nodejs.org) 24 or later and Git. You do **not** need Claude Code or Codex to run the main tests: they use simulated agents.

1. Fork the repository on GitHub, then:

   ```bash
   git clone https://github.com/<your-username>/Atlas-Orchestrator.git
   cd Atlas-Orchestrator
   npm install
   npm run dev
   ```

2. Open http://127.0.0.1:4600.

To use the chat, the documents and the plan for real, Claude Code must be installed and signed in.

Your data is in `%LOCALAPPDATA%\Atlas\data`. To try things without touching it, set `ATLAS_DB_PATH` to another file.

## Make a change

1. Create a branch: `git switch -c my-change`.
2. Keep to one subject, and follow the style of the code around it.
3. Add or update a test when behaviour changes. A new text on a page goes through `tr()`, with its English in `english.ts`: a test lists what is missing.
4. Run the checks:

   ```bash
   npm run typecheck   # stop Atlas first
   npm test            # about 20 minutes
   npm run smoke       # if you changed the interface; needs Chrome
   ```

   To run one test file: `npx vitest run apps/api/test/planning.test.ts`

5. Push your branch and open a pull request. Say what changed, why, and how you checked it. Add a screenshot if the interface changed.

`npm run smoke:agents` and `npm run smoke:project` start the real agents and use your own subscriptions. They are optional.

## Rules that keep Atlas safe

A change must not break these:

- **Only the user approves.** The model never approves, launches or accepts anything.
- **The user's main branch changes only when they ask.** Atlas merges into it after a button and a confirmation, and never pushes it.
- **An agent's report is not proof.** It is shown as unverified until checks and a review confirm it.
- **Both servers listen on `127.0.0.1` only.**
- **An applied database migration is never edited.** Add a new one in `apps/api/src/migrations`.
- **No secrets in the code, the tests or the logs.**

The reasons behind the main choices are in [docs/decisions.md](docs/decisions.md), and the known risks in the [risk register](docs/phase-0/risk-register.md).

## Interface

The interface uses [BoardUI](https://www.boardui.com) and ReUI. The design rules are in [apps/web/AGENTS.md](apps/web/AGENTS.md). Use free components only: BoardUI Pro code may not be published in a public repository.

## Report a bug

[Open an issue](https://github.com/RAQUIBIABDERRAHMANE/Atlas-Orchestrator/issues) with:

- what you did, what you expected and what happened
- your versions of Windows, Node.js, Claude Code and Codex
- the error message, with any key, password or private path removed

If the problem lets someone run commands, read files or approve work without the user's consent, do not post the details publicly. Open an issue that only says you found a security problem, and wait for an answer.

## License

By contributing, you agree that your work is published under the project's [MIT license](LICENSE).
