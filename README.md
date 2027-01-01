<div align="center">

<img src="docs/images/banner.png" alt="Atlas: a Kanban board, a project overview, and the island asking to allow a command" width="100%">

# Atlas

**One chat. A team of AI coding agents. You approve what matters.**

Describe an idea. Atlas writes the documents, prepares the plan, runs Claude Code and Codex on the tasks,<br>
checks their work and tells you the result, from your own PC.

![Status](https://img.shields.io/badge/status-work_in_progress-orange)
![Node.js](https://img.shields.io/badge/Node.js-24+-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-built_in-003B57?logo=sqlite&logoColor=white)
![Platform](https://img.shields.io/badge/platform-Windows-0078D4)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[How it works](#how-it-works) · [Features](#features) · [Quick start](#quick-start) · [Safety](#safety-and-limits) · [Architecture](#architecture) · [Contributing](#contributing) · [Roadmap](#roadmap)

</div>

---

## Why Atlas

Coding agents are good at one task at a time. A project needs more: a clear goal, a plan, an order, checks, and someone who decides. Doing that by hand means switching between terminals, copying context, and hoping nothing was missed.

Atlas does that work around the agents. You stay in one chat, and you approve the documents, the plan and the final work.

- **Local.** The server, the database and the working copies are on your PC. What the agents need is sent to their providers, as when you use them directly. If you agree, Atlas also asks GitHub once a day for the number of the latest version, and sends nothing about you.
- **Uses the agents you have.** Atlas starts the Claude Code and Codex command-line tools already installed and signed in.
- **Nothing is "done" without you.** An agent saying "it works" is shown as unverified. Checks run separately, and only you accept the work.

> [!NOTE]
> Atlas is a work in progress. It is built and tested on Windows only, and speaks English and French.

## How it works

```mermaid
flowchart LR
    A([Idea]) --> B[Documents]
    B -->|you approve| C[Plan]
    C -->|you approve| D[Agents]
    D --> E{Checks}
    E -->|failed: one retry| D
    E -->|passed| F[Your review]
    F -->|corrections| D
    F -->|accepted| G([You merge or open a pull request])
```

1. **Describe the idea.** Atlas says what it understood. Confirm it or correct it.
2. **Get the documents.** **Write all** writes the ones the project needs, PRD first. Select a passage to comment on it, send your remarks together, see what changed, then approve.
3. **Approve the plan.** It comes by itself after the last document: tasks, order, who does what, and the commands that will check the work. **Approve and start** lets Atlas lead.
4. **Let the agents work.** Each task starts when those it needs are finished. The next tasks build on checked work before you have reviewed it. Results are posted in the chat. **Pause** stops new starts.
5. **Allow or refuse commands.** Claude Code waits for your answer before it runs a command.
6. **Review and merge.** Accept, ask for corrections or refuse. Then press a button to merge the accepted work into your branch, or to open a pull request on GitHub. Atlas asks you to confirm first.

For a project that already has a plan, **Let Atlas lead the plan** starts the same thing.

## Features

| | |
|---|---|
| 💬 **Run a project from the chat** | Each project has its own conversations, with a search. Questions, documents, plan, commands, reviews: each one is a card with buttons. The other pages give the details. |
| 📎 **Files and screenshots** | Paste, drop or choose images, PDFs and text or code files in the chat: Atlas looks at them when it answers. Join them to a task, and Claude Code or Codex gets them too. |
| 🖥️ **Website and Windows app** | The same Atlas in your browser or in its own window. The app stays near the clock while agents work, and tells you when one needs you or has finished. |
| 📄 **Versioned documents** | PRD, architecture, data model, API, security, tests, deployment. Comment on a passage and compare versions. An approved version cannot change. |
| 🗂️ **Kanban and plan** | The Kanban opens first: cards move by themselves as the work advances. Milestones, epics and tasks with dependencies and acceptance criteria. |
| 🤖 **Several agents** | Claude Code and Codex, each task in its own Git branch and working copy. Live logs, stop, relaunch, pause. |
| 🎓 **Skills for the agents** | Install instructions your agents can follow: from this PC, from a public GitHub address, or written by you. Atlas shows the files and warns about scripts before anything is installed. Claude Code and Codex get the same ones, in every project. |
| 🔐 **Command approval** | Allow once, always allow that exact command in the project, or refuse with a note the agent receives. |
| ✅ **Independent checks** | Your own commands, run on the exact commit under review, isolated by default. |
| 🧩 **Conflict solving** | When two finished tasks contradict each other, an agent joins them, your checks verify the result, and you see what was kept of each side. It asks you when both goals cannot be kept. |
| 🔍 **Line-by-line review** | The agent's report, the changes, the checks and the criteria on one page. |
| 👀 **Website preview** | When an agent makes a website, see it inside Atlas, in computer and phone size, before you accept the work. |
| 💾 **Backup, restore, export** | A copy of all the data once a day, or when you ask. Go back to any copy from the settings. Export a project as Markdown files that can be read without Atlas. |
| 📊 **Metrics, usage and journal** | Every figure shows its formula and its sources. See the tokens each agent used, by project and by day. Every action is in a journal that cannot be edited. |
| 🌍 **English and French** | Choose the language in the settings. The first time, Atlas takes the one of your PC. |

### Everything from one chat

<div align="center">
<img src="docs/images/chat.png" alt="The chat of a project: its conversations on the left, the messages and the cards to answer in the middle, the confirmed decisions on the right" width="860">
</div>

Each project keeps its own conversations. What needs you comes as a card under the messages: a question, a plan to approve, a command, work to review.

### Agents ask first

<div align="center">
<img src="docs/images/command-request.png" alt="A card shows the command an agent wants to run, a warning, and the buttons to allow it once, always allow it or refuse it" width="620">
</div>

The card shows the command, the task, and a plain warning when it installs something, uses the Internet, deletes files or runs code. The time you take to answer is not counted in the task's time limit.

### See what changed before you decide

<div align="center">
<img src="docs/images/review.png" alt="The review page shows the changed lines and two checks, one passed and one failed" width="780">
</div>

### Teach your agents how you work

<div align="center">
<img src="docs/images/skills.png" alt="The skills page: three installed skills, from this PC, written by the owner and from GitHub, and a list of those found on this PC" width="860">
</div>

A skill is a set of instructions, such as how to review a page or write a commit. Install it once and both agents can use it in every project. It gives them no extra rights.

<sub>The pictures show the real app with a demo project and simulated agents. They were taken with the French interface.</sub>

## Quick start

**You need**
- Windows 11 (the only version tested)
- [Node.js](https://nodejs.org) 24 or later (tested on 26) and [Git](https://git-scm.com)
- Claude Code 2.1.358 or later, installed and signed in: it also powers the chat, the documents and the plan
- Codex CLI 0.162.0 or later, installed and signed in: for Codex tasks and for isolated checks

**Install and run**

```bash
git clone https://github.com/RAQUIBIABDERRAHMANE/Atlas-Orchestrator.git
cd Atlas-Orchestrator
npm install
npm run build
npm start
```

Open **http://127.0.0.1:4600**, create a project and start in its **Chat** page. A project needs a Git repository with at least one commit before agents can work.

**After an update**, stop Atlas, run `git pull`, then the same three `npm` commands. Atlas keeps a copy of its database next to it (`atlas.sqlite.before-…`) before changing it.

### Windows app

The app is a window on the same Atlas: same projects, same data, and the website stays available.

**[Download the installer](https://github.com/RAQUIBIABDERRAHMANE/Atlas-Orchestrator/releases/latest)**: take the `.exe` file under “Assets”. GitHub builds it from the code of the release.

Or build it yourself, from the project's folder:

```bash
npm install
npm run desktop
```

This also needs [Rust](https://rustup.rs) with Microsoft's C++ Build Tools. The first build takes a while.

Your own installer is then in `desktop/out/app`. Either one (about 33 MB) needs no administrator rights. Windows warns about an unknown publisher, because the app is not signed. It brings its own Node.js; Git, Claude Code and Codex are installed separately. To choose the folder, run it from a terminal with `/D=C:\your\folder` at the end.

- **One Atlas at a time.** The app starts Atlas, or joins the one you started from a terminal. If that one closes, the app starts its own a few seconds later.
- **Closing the window** leaves Atlas near the clock, and agents continue. “Quit”, in the menu of that icon, stops Atlas and its agents, after a warning if one is working. An Atlas started from a terminal is left running.
- **The island.** While the window is closed, a small dark shape at the top of the screen shows how many agents work and what waits for you. It grows when an agent asks to run a command, or when Atlas has a question or a plan to approve, and you answer there. It never takes the keyboard, and hides under a full-screen app.

  <img src="docs/images/island.png" alt="The island asks to allow a command: the command, why the agent needs it, a warning, and the buttons to allow it once, always allow it or refuse it" width="620">

- **In “Settings”**, choose the island, the alerts, and whether Atlas opens with Windows (off at first).
- **To update**, run the installer of the new version. **Removing the app** keeps your data.

<details>
<summary><b>Configuration</b></summary>

Most settings are in the app (“Settings”). These environment variables are optional:

| Variable | Default |
|---|---|
| `ATLAS_API_PORT` | `4610` (also needed when building the web app) |
| `ATLAS_DB_PATH` | `%LOCALAPPDATA%\Atlas\data\atlas.sqlite` |
| `ATLAS_CLAUDE_PATH` | `~/.local/bin/claude.exe`, else `claude` from the path |
| `ATLAS_CODEX_PATH` | the global npm install, else `codex` from the path |
| `ATLAS_LANGUAGE` | `fr` or `en` until you choose in the settings; else French on a French PC, and English everywhere else |
| `ATLAS_WORKTREES_PATH` | `%LOCALAPPDATA%\Atlas\worktrees`; the settings win |

Data is stored in `%LOCALAPPDATA%\Atlas\data`, outside the program's folder. To back it up, stop Atlas and copy that folder. Older versions kept it in `data`, beside the program: the first start copies it to the new place and leaves the old folder as it was. For data in another folder, stop Atlas and run `node tools/move-data.mjs <that folder>`.

</details>

## Safety and limits

What Atlas itself does (the warning below gives the exception):
- **It leaves your main branch alone.** Each task has its own branch (`atlas/t-12-…`) and working copy. Checked work is gathered on a local branch, `atlas/ensemble`. Your branch changes only when you press “Merge” and confirm. A pull request sends a separate branch to GitHub, also after you confirm; Atlas never pushes your own branch, and agents can neither merge nor push.
- **It waits for your approval.** Typing "ok" approves nothing, and the model's replies cannot approve, launch or accept anything.
- **The servers listen on this PC only**, and refuse requests coming from other websites.

What each agent can do:

| | Claude Code | Codex |
|---|---|---|
| **Commands** | Asks you first, except simple reads and the project's approved checks, which run isolated | Does not ask: it stays in its sandbox |
| **Isolation** | None on Windows: an allowed command runs with your rights | Windows sandbox, no Internet, no access to your other files |
| **Never allowed** | Commands that visibly push, publish, deploy, change the PC or leave the working copy | Anything outside its sandbox |

> [!WARNING]
> Atlas checks the text of a command, not what a program does once it runs. A command you allow, or a check whose isolation you turned off, can run code the agent wrote with your rights. Such a program could even call Atlas in your name. Use Atlas on projects and a PC where you accept that risk.

The known risks and the answers to them are in the [risk register](docs/phase-0/risk-register.md).

## In detail

<details>
<summary><b>Agents and working copies</b></summary>

You can also run tasks yourself: approve a task, then choose “Run the agent” in the chat or on its page, or “Run the ready tasks” on the plan.

Working copies are under `%LOCALAPPDATA%\Atlas\worktrees` unless the settings name another folder. The project's own folder is not used. Atlas commits what the agent leaves; it never deletes a branch. A finished attempt goes to review, never to Done.

A command allowed for good can be withdrawn in the project's settings.

</details>

<details>
<summary><b>Files in the chat and in tasks</b></summary>

Images (PNG, JPG, WebP), PDFs, and text or code files: 10 a message or a task, 5 MB each. Atlas recognises a file from its content, not from its name.

Atlas sees the files of your message, and still sees those of your last three messages. Older ones are only named, so they are not sent again each time: join the file again if you need it. Of very long texts, Atlas reads the beginning and the end, and says so.

“Attach to a task”, under a file, gives it to the agent of that task. The agent finds it in `.atlas-files`, a folder Git ignores that Atlas removes after each run. Claude Code and Codex see images directly; Codex receives a PDF as a file only.

Atlas warns you when a text seems to hold a password or a key. It cannot read what is inside an image or a PDF. A file that was sent stays in the conversation, in Atlas's data and in its backups.

</details>

<details>
<summary><b>Reviews and checks</b></summary>

- **Accept**: the task is done. If something is missing (a failed check, a criterion not met), Atlas asks why and keeps the reason. The work then waits in “Accepted work, to bring in”, in the chat and on the project's Git page.
- **Merge or pull request**: the card lists the tasks, the changed files and the checks. Work that is not accepted, whose check failed, or that contradicts other work is left out, with the reason. Atlas refuses if your folder has unsaved changes. A merge can be undone while nothing was added after it and it was not sent anywhere. For a pull request, GitHub's page opens already filled in and you create it there; Atlas uses the GitHub sign-in that Git already has on your PC, and stores no password.
- **Ask for corrections**: the next attempt continues in the same copy and receives your feedback.
- **Refuse**: the working copy is removed, its branch stays, and the next attempt starts again. Atlas lists the later tasks built on the refused work.

**Checks** are your own commands, for example `npm test`. Atlas proposes some with the plan if the project has none; without any, it waits for your review after each task.
- They run inside Codex's Windows sandbox: no Internet and no access to your other files. If the sandbox does not work, the check is not run.
- A check can be set to run without isolation. It then has your rights, on code an agent wrote.
- They start from a fresh copy: install packages with the project's preparation command, for example `npm ci`.
- A build that downloads something, such as web fonts, fails when isolated.

**Website preview**: on the review page, Atlas builds the website in the working copy, isolated like the checks, and shows it there. It finds the build command and the folder by itself in most projects; the project's settings can name others. A website that needs its own server cannot be shown yet.

“To handle”, on the home page and on each project, lists what waits for you: silent agents, blocked tasks, work to review or restart. Atlas suggests a next step.

“Metrics” shows “Cannot be measured yet” when there is nothing to divide by. It does not mean zero.

</details>

<details>
<summary><b>Backup, restore and export</b></summary>

**Backups** are in `%LOCALAPPDATA%\Atlas\data\backups`, on this PC only. Atlas makes one a day while it is open and keeps the last 7; those you ask for are never removed. A backup holds everything in Atlas: conversations, files, documents, tasks, skills, settings. It is not encrypted, and it does not hold your code, which is in each project's Git folder.

**Restoring** checks the backup first, keeps a copy of the current data, then opens Atlas again with agents paused. Branches and commits are not changed: if Git is ahead of the restored data, Atlas continues beside the newer work. Stop the agents before you restore.

**An export**, from a project's settings, writes its documents, decisions, tasks, reviews, conversations and history to `exports`, beside the backups. Files are only named there. What looks like a key, or follows words such as "password:", is masked; read the files again before you share them. An export is meant to be read, not to be restored.

</details>

## Architecture

```mermaid
flowchart TB
    U([Browser or Windows app]) <--> W[Web app<br/>Next.js, port 4600]
    W <-->|REST and live events| P[API<br/>NestJS, port 4610]
    P <--> DB[(SQLite)]
    P -->|starts, watches, stops| CC[Claude Code]
    P -->|starts, watches, stops| CX[Codex]
    CC --> WT[One Git working copy per task]
    CX --> WT
    P -->|runs checks, gathers work| WT
```

| Folder | Content |
|---|---|
| `apps/web` | Interface: Next.js, React, Tailwind CSS, [BoardUI](https://www.boardui.com), ReUI |
| `apps/api` | NestJS API, agents, checks, Git, SQL migrations (never edit an applied migration; add a new one) |
| `packages/shared` | Types and validation (Zod) used by both |
| `desktop` | The Windows app, in Rust with [Tauri](https://tauri.app): window, icon near the clock, island, alerts, installer |
| `tools` | Simulated agents and end-to-end tests |
| `docs` | [Decisions](docs/decisions.md), [acceptance](docs/acceptance.md), [risks](docs/phase-0/risk-register.md), [agent capabilities](docs/phase-0/capability-matrix.md) |

## Development

`npm run dev` runs Atlas with live reload.

| Command | What it does |
|---|---|
| `npm test` | API, database, agent and interface logic tests, with simulated agents (about 20 minutes on a PC with 4 cores) |
| `npm run typecheck` | Types of all packages. Stop Atlas first |
| `npm run smoke` | Goes through the built app in Chrome with a throwaway database. Uses ports 4650 and 4660, so Atlas can stay open. `ATLAS_SMOKE_BROWSER=msedge` uses Edge |
| `npm run smoke:agents` | One small real task with Claude Code and Codex. Uses a little of your subscriptions; run it after updating either tool |
| `npm run smoke:project` | A small real project led by Atlas, from the idea to the first checked task (about five minutes, uses your Claude subscription). With `-- all`: the whole project with both agents, a conflict made on purpose, then reviews and merge |
| `npm run desktop` | The installer of the Windows app. With `-- --test`: a trial version with its own name, ports and data. Then `node desktop/test/app.mjs` drives it, and `node desktop/test/install.mjs` really installs, updates and removes it |

On 1 January 2027: 392 automated tests, 271 browser checks and 60 checks of the Windows app passed.

## Contributing

Help is welcome: other languages, macOS and Linux support, bug fixes, docs or ideas. Start with the [contributing guide](CONTRIBUTING.md).

If you like Atlas, a star helps other people find it.

## Roadmap

- [x] Projects, settings, journal
- [x] Chat and versioned documents
- [x] Plan, Kanban, milestones
- [x] Claude Code and Codex at work
- [x] Reviews, isolated checks, supervision
- [x] Dashboard and metrics
- [x] Whole project led from the chat, with command approval
- [x] Hardening: crash and protection tests, backup, restore and export
- [x] Skills for the agents, conversations inside each project, Kanban first
- [x] Merge or pull request from Atlas, files and screenshots in the chat
- [x] Windows app
- [x] English interface, website preview, agents' usage, notice of new versions
- [ ] Antigravity CLI as a third agent

## License

[MIT](LICENSE). The interface includes code from BoardUI and ReUI, also under MIT: see [third-party notices](THIRD_PARTY_NOTICES.md).

Claude Code and Codex are separate products with their own terms. Atlas is not affiliated with Anthropic or OpenAI.
