# Decisions

## 2026-12-28 — Baseline (approved by the owner with the MVP plan)
- Windows first, local web app on `127.0.0.1`. Ports 3000–4000, 4100, 4110 and 4400 are avoided.
- TypeScript monorepo: Next.js, NestJS, SSE, and a runtime process separate from the UI.
- Frontend: BoardUI as the base, ReUI for what is missing, Tailwind CSS v4. Free components only unless the owner agrees.
- SQLite with a durable job queue in the database; no Redis.
- One branch and worktree per task, created by Atlas. At most 2 sessions at once. Sessions continue when the UI closes.
- Owner-only review in the MVP.
- Atlas chat, drafting and planning run through a CLI adapter, read-only, with structured output.
- PRD Appendix A is canonical for execution states; "uncertain" (FR-EXEC-005) maps to `Unknown`.

## 2026-12-28 — After phase 0 (decided by the owner)
- Claude Code may run shell commands. On native Windows they are not contained: they run with the owner's rights (risk R1, accepted). This replaces the earlier proposal of file tools only.
- Antigravity comes last: Claude Code and Codex adapters first. What to do about the MCP servers it starts (R2) is decided then.
- Atlas chat uses Claude Code (confirmed by the owner when starting phase 2).

## 2026-12-28 — Phase 1 choices (made while building, open to change)
- Ports: web 4600, API 4610. The browser only talks to the web server, which forwards `/api` to the API. The API refuses foreign `Host` and `Origin` values.
- SQLite through Node's built-in `node:sqlite`: no native package to compile. Requires Node 24 or later; tested on 26.
- Each phase adds its own tables through a numbered migration. The audit log cannot be changed or deleted (database triggers).
- Edits carry a version number; saving over a newer version is refused instead of overwriting it.
- BoardUI and ReUI work together: `styles/reui.css` maps ReUI colour names to BoardUI tokens, and `cx` replaces ReUI's `cn` package. First ReUI component: the timeline, used for the audit log.
- SSE is added when there is live data to show (phase 2 onwards).

## 2026-12-28 — Phase 2 choices (made while building, open to change)
- For chat and drafting, Claude Code gets no tool at all (`--tools ""`, `--safe-mode`, no MCP server). Atlas gathers the context and passes it on standard input. A run that starts with any other tool or server is stopped. The permission to run commands is for coding tasks (phase 4), not for this.
- Atlas keeps the history and sends it with each message; Claude Code sessions are not saved.
- What Atlas notices in a conversation (decision, assumption, question) is a proposal. Only items the owner confirmed count as facts in a draft.
- Documents: every save is a new version and content never changes afterwards (database triggers). At most one approved and one open version. Editing is refused while Atlas writes the same document.
- Runs are stored before they start. A restart marks the running ones Interrupted and resumes the queued ones. The session limit covers them.
- The page asks for news every second while a run is active. SSE and the separate runtime process move to phase 4, where long sessions need them.
- Left for later: attaching project files to a message (FR-CHAT-004, P1); task-plan proposals from the chat (FR-CHAT-006, second half) come with phase 3.

## 2026-12-28 — Phase 3 choices (made while building, open to change)
- A plan proposal needs an approved PRD. It is refused if an approved document is too long to be sent whole, or if the answer has a cycle or an unknown dependency; nothing is added then. A valid proposal adds tasks to Backlog, never changes existing ones, and can be removed while untouched. There is no separate preview: an unapproved task in Backlog is the preview, and approving a selection is the partial import.
- The PRD's "phases" are milestones. Atlas proposes no dates; the owner sets them.
- Approval stores a checksum of title, description, acceptance criteria, assignment and dependencies. Changing one of them before work starts sends the task back to Backlog; after that, they cannot change. Priority, order, epic, milestone, size, risk and labels stay free. Phase 4 must check the same checksum before launching an agent.
- A task is approved with its prerequisites or after them, and needs at least one acceptance criterion.
- Backlog to Todo happens only by approval. Todo and Ready follow the dependencies: a task is Ready when they are all Done. A cancelled prerequisite does not count as done and is flagged. A task unblocked from Ready is checked again. Reopening a Done task does not stop dependent tasks that already started.
- Done is reached from In Review or Testing, with evidence or an override with its reason. The allowed moves are in `packages/shared` and again in a database trigger; a test compares them.
- Moving a task by hand records what the owner did. No agent is launched before phase 4.
- Tasks that were once approved are cancelled, not deleted. Numbers (T-12) are never reused.
- Kanban: ReUI component on dnd-kit, and the first view of a project's tasks. The status list on each card is the main way to move it (keyboard, phone); dragging is a shortcut.
- Progress = tasks Done ÷ tasks not Cancelled, shown with its counts.

## 2026-12-28 — Phase 4 choices (made while building, open to change)
- **Agents write files, Atlas commits.** The commit is made once the agent and its child processes are gone, with repository hooks disabled. Before and after each attempt, Atlas compares branches, settings and hooks of the repository and reports what changed unexpectedly. If the repository's settings changed, it does not commit.
- One branch and one working copy per task, reused by later attempts, outside every repository. Work starts from the current commit of the project's folder. No merge, push or branch deletion. More than 2,000 changed files are not committed.
- If a finished prerequisite is not in the starting point, the launch is refused until the owner merges it or confirms.
- Launch rules (approval checksum, dependencies, status, agent ready) are checked on request and again at the start.
- Where a task goes: finished or uncertain → In Review; failed, timed out or interrupted → Blocked with the reason; stopped by the owner → To do, then Ready. Never Done.
- Claude Code: file tools limited to the working copy, no MCP server, repository settings ignored, and a hook that refuses commands which visibly leave the copy, push, publish or commit. This guard reads the command's text. It limits mistakes; it is not containment (R1).
- Codex: only the `mxc` Windows sandbox, with no network and no reads outside the working copy. Atlas tests it with a canary at each agent check and keeps Codex disabled if the test fails. It never falls back to `elevated`, which can read the whole disk (R9).
- Codex has no Internet, so a project can set a preparation command (for example `npm ci`), run once in each new copy with the owner's rights.
- An exhausted quota holds that agent until the reset the CLI gives, or 30 minutes. The owner can lift it. Automatic retries are off by default.
- Pausing stops new starts; stopping what runs is a separate choice. Atlas's own replies share the session limit and go first.
- The runtime stays inside the API process, which is already separate from the interface: sessions survive a closed page. This replaces the planned third process. If the API stops, running attempts become Interrupted and waiting ones resume.
- SSE (`/api/live`) only says that something changed; pages then read the API. One connection serves all tabs.
- Known limits: a program detached by a process that has already ended is not tracked; Codex does not report which model answered, and neither CLI confirms the effort applied; the diff viewer and checks belong to phase 5.

## 2026-12-29 — Phase 5 choices (made while building, open to change)
- **Only the owner decides.** A review is tied to the commit and task version on screen; if either changed, it is refused. Reviews cannot be changed or deleted (database triggers). Reviewing by another agent (FR-REV-006, P1) is left out of the MVP.
- Limit: this rule holds inside Atlas. The sandbox (Codex, isolated checks) cannot reach Atlas's API; tested on 2026-12-29. Claude Code is not contained (R1): a program it writes could call the API and act as the owner. The log would show it, as an action of the owner.
- Once an agent has worked on a task, Done is reached only through a review. Accepting with something missing needs a reason, which is kept with the list of what was missing.
- Corrections: same copy, next attempt gets the feedback and the output of failed checks, marked as data. Refusal: the copy is removed, the branch stays, the next attempt starts from the project's current commit.
- **Checks are commands the owner writes**, run on a clean copy at the exact commit. Only exit code 0 is a pass; stopped, interrupted, timed out or not started is not. A check never runs at the same time as an agent, a move or a removal of the same task.
- Checks run in Codex's `mxc` sandbox, proved by a canary before each batch. If it fails, the check is not run. Running without isolation is a choice per check, off by default.
- The command is passed in an environment variable: as an argument, its quotes were altered and a check could pass without doing anything. `%` is refused in commands.
- Changes are read from Git on demand, always as text, so an agent cannot hide a file through `.gitattributes`. Invisible and direction-changing characters are shown by their code. Files that decide what checks test (tests, package.json, configuration) are pointed out.
- Supervision uses fixed rules, no model. An agent silent for 10 minutes (setting) is reported once and not stopped. Recommendations are text only.
- Stopping a program now freezes its whole tree, kills it, then checks that nothing is left. `taskkill /T` alone missed a program that appeared while it worked; this also affected agents in phase 4. One PowerShell stays open for two minutes after use to list processes. Without its answer, Atlas says that a program may still run.
- No general approval engine. Each change that needs approval has its own gate:

| Change (FR-SUP-004) | Gate |
|---|---|
| Scope: title, description, criteria, assignment, dependencies | Checksum stored at approval, checked at launch and again at start; a change before work starts sends the task back to Backlog |
| Architecture, PRD | Approved document versions cannot change; a new version needs its own approval |
| Permissions | Fixed in the code for each agent. Only the owner can change settings or remove the isolation of a check |
| Protected branches | Atlas merges or sends a branch only when the owner asks and confirms (2026-12-31). Agents work on their own branch, and changes to other branches are reported |

- Should Atlas merge accepted work itself, after confirmation? Yes, see 2026-12-31.

## 2026-12-29 — Claude models by version (asked by the owner)
- The pickers show Sonnet, Opus, Fable and Haiku with their versions, plus "dernière version" for each, which follows Claude Code's own alias. Saved choices stay valid.
- Claude Code has no command that lists its models, so the list is in `packages/shared` (`CLAUDE_MODELS`) and needs an edit when a version appears or is retired. Codex still gives its own list.
- Every version was called once with Claude Code 2.1.358. Sonnet, Opus and Haiku answered; the three Fable versions were refused for lack of usage credits.
- Claude Code reports that refusal as a limit with a reset date. Atlas treats it as a problem of that model only: it does not hold Claude Code and does not retry.

## 2026-12-29 — Phase 6 choices (made while building, open to change)
- Metrics are computed from history on request, not stored. A share with nothing to divide by is « pas encore mesurable ». Attempt success is technical; only a review accepts work. Project health is a list of facts with links, not a score.

## 2026-12-29 — Corrections after the first real task
- Claude Code is told up front that inline code (`node -e`, `python -c`) is refused, because Atlas cannot check what it does, and to run one check per command. The protection itself did not change. A refusal is explained in one short sentence, once.
- Token use counts what Claude Code and Codex read from their cache; before, it was left out and the number looked far too small.

## 2026-12-29 — Everything from the chat (asked by the owner)
- **Cards follow the project, not the conversation.** Under the last message, the chat shows what the owner can do now: answer questions, confirm decisions, write, read, approve, change or refuse a document or a plan, answer their own tasks, launch and follow agents, review work, copy the merge command. One tested function (`apps/web/lib/cards.ts`) builds the list from the state of the project. The other pages stay, as details.
- **The model never acts.** It may offer answers to its questions and suggest the next document. It cannot approve, launch or pick a task, and typing « ok » approves nothing: only a button does.
- Answers sent together are recorded together, as confirmed decisions, and then sent to Atlas as one message.
- « Approuver » on a draft submits and approves in one click, on the exact version shown. A refused version is kept as superseded; the approved one before it stays in force.
- Asking for a change to a plan keeps the old proposal until the new one is ready. Tasks the owner edited or approved are not replaced.
- Answering a task assigned to the owner finishes it, with the answer as evidence. The answer reaches later prompts. Such a task is left out of the average duration, since it starts and ends at once.
- Merging stays a command to copy: Atlas still merges nothing (changed on 2026-12-31).

## 2026-12-29 — Atlas leads the project from the chat (asked by the owner)
- **Order.** Recap of what Atlas understood, confirmed or corrected as a whole; the documents the project needs, written in one click with the PRD first; the plan, prepared when the last document is approved; then the agents. Existing projects keep the manual way until the owner chooses « Laisser Atlas mener le plan ».
- **What Atlas does alone:** start a task when those it needs are finished, run the checks, send a failed check back to the agent once, gather verified work, and post one message per result in the chat. The text of these messages is fixed; the agent's report is quoted and marked as not verified.
- **What only the owner does:** approve documents and the plan, allow commands, accept or refuse work, merge. Typing « ok » still approves nothing.
- **Verified work is gathered on `atlas/ensemble`,** a local branch in the project's repository, so the next task can continue before the review. This replaces "Atlas merges nothing" for that branch only: the main branch and the owner's folder are never touched, and nothing is pushed. If the branch was changed by something else, Atlas starts `atlas/ensemble-2`.
- Work that does not fit with the rest, or was refused, stays apart. Atlas lists the later tasks built on it.
- **Checks.** A project without any gets a proposal with the plan. Without checks, Atlas stops after each task for a review, because nothing shows that the work holds.
- Pause stops new starts, not the agents at work. A change by the owner makes Atlas try again at once; otherwise it waits a minute after a problem.

## 2026-12-29 — Agents ask before running a command (asked by the owner)
- Claude Code waits while a card in the chat shows the command, the task and a warning in plain words. The owner allows it once, allows that exact command for good in this project, or refuses with a note that the agent receives. The wait does not use the task's time limit (tested with a real 20-minute wait).
- Not asked: simple reads inside the working copy, the project's own check commands, and commands allowed for good. Anything unusual (variables, redirections, scripts) is not a simple read, so it is asked.
- Never allowed, even by the owner: commands that visibly push, publish, deploy, change the PC, leave the working copy or call Atlas.
- A command that seems to hold a password can be allowed once only, and is stored masked.
- **What this does not cover:** the text of a command is checked, not what a program then does. Allowing `npm test` runs code the agent wrote, with the owner's rights (risk R1).
- Codex does not ask. It runs with `exec` inside its Windows sandbox, without Internet, and Atlas says so.

## 2026-12-29 — Atlas solves conflicts between finished work (asked by the owner)
- **What it covers.** A finished task that contradicts work already gathered, and the owner's own new commits that contradict it. In the second case only the tasks concerned are set apart; the rest of the plan goes on.
- **How.** The conflict is one more attempt of the later task, in its own working copy: Atlas starts the merge there and gives the agent both versions, the goals and the criteria of both tasks. The agent of the task does it, unless the owner chooses another one.
- **Before it is used:** no conflict mark may remain, the result must contain both pieces of work, and the project's checks must pass. The task still waits for the owner's review, also when it had been accepted before. Without checks, the solution is gathered only once accepted.
- **When it fails,** the copy goes back to the task's own finished work. Atlas tries once more with the error, then asks. After a stop, nothing starts again without the owner.
- **When both goals cannot be kept,** the agent must not guess: it ends its report with a fixed line and a question, shown as its own words. The owner's answer goes to the next attempt.
- **When the owner leads the project,** Atlas starts nothing by itself: a button gives the conflict to an agent, and Atlas then only finishes that task's checks. The owner can also settle it by hand in the copy; Atlas verifies and records it.
- One conflict at a time in a project, because each solution changes what the others meet. At most 5 attempts started by Atlas on one conflict.
- **Fewer conflicts.** Two tasks whose text names the same file do not run together. Atlas cannot foresee a shared file that no task names.
- Refusing a task also takes out the solutions built on it.

## 2026-12-30 — Protections tried with simulated attacks
- **Blocked before it happens:** pushing, committing, switching or deleting branches, publishing, changing the PC, reaching Atlas's address in a command, any tool outside the list, and paths outside the copy, also through a folder link.
- **Seen after the attempt, not prevented:** a program that the owner allowed and that moves the main branch or changes Git's settings. The task shows it before the review, and nothing is recorded when the settings changed.
- **A check started by Claude Code is isolated,** because the agent may have changed what it runs. If this PC cannot isolate, it becomes a question. A check whose isolation the owner turned off runs as they chose.
- **Preparing a copy** is a question when an agent changed what it would run, and that work is not in the owner's branch.
- **Not controllable by Atlas:** a program running with the owner's rights can do what the owner can, including answering Atlas in their place. Atlas has no login that such a program could not read. That is why these programs are isolated or asked for.

## 2026-12-30 — Backup, restore and export
- **A backup is one file with all of Atlas's data.** It gets its name only once it is complete and readable. One a day while Atlas is open, 7 kept; copies the owner asked for, copies made before an update and copies made before a restore are never removed by Atlas.
- **Restoring** refuses a damaged file, a file from a newer or modified Atlas, and waits for running agents. The backup is checked and brought up to date beside the data, then replaces them while nothing is open. The data it replaces are kept. A crash at any point leaves either the old data or the restored ones.
- **Atlas starts paused after a restore,** because agents would otherwise go on by themselves from an older state.
- **Git is not restored.** Branches can then hold later work that Atlas no longer knows. Atlas uses new names beside them, and before it puts a task's copy back it names the later commits `<branch>-recent-<commit>`.
- **An export is for reading.** Agents' detailed logs are left out, and it says so. Its times carry their offset.
- **Not covered:** backups are on the same disk as the data and are not encrypted. A broken disk loses both.
- **The PC's own hour.** Node's time zone rules were older than Windows' for some countries. When they disagree, Atlas starts with the hour of Windows.

## 2026-12-30 — Navigation, skills and movement (asked by the owner)
- **Everything about a project is in the project.** The sidebar keeps the home page, the projects, the skills and the settings. Conversations exist only inside their project, with their search. The views over all projects (agents, executions, copies, metrics, journal) stay reachable from the settings.
- **The Kanban opens first;** the plan as a list is the second view.
- **Skills are lent by Atlas, for all projects.** Before each session Atlas copies them into the task's copy, in `.atlas-skills`, a folder Git ignores, and lists them in the instructions. It takes them back when the session ends. The programs' own skill folders are not used, because Atlas starts them without the PC's personal settings: a skill then works the same with Claude Code and Codex, and only the installed ones are used.
- **A skill gives no extra right.** Its scripts follow the same command rules as anything else. If the project itself has a folder named `.atlas-skills`, Atlas leaves it alone and lends nothing.
- **Where they come from:** this PC, a public GitHub address, or the owner's own text. From GitHub, Atlas first shows the files and the scripts, and installs the exact version shown. Installed skills do not follow later changes at their source.
- **Limits:** 500 files and 8 MB for one skill, 40 MB in all. A skill that contains links to other places is refused. Private repositories are not supported.
- **Movement** answers an action or shows where something went, and lasts about 0.3 s at most. The page arrives once; what changes inside does not play it again. Windows' setting for fewer animations is respected.
- **Animate UI is not used:** it needs a newer version of the animation library, and its licence adds a restriction to MIT. The same movements are made with `motion`, already installed.

## 2026-12-31 — Merging, pull requests and the place of the data (asked by the owner)
- **Atlas finishes the work when the owner asks.** Accepted work is merged into the branch open in the project's folder, or sent to GitHub in a branch of its own (`atlas/travail-…`). Each needs a confirmation. On GitHub projects the pull request is the main button.
- **What is confirmed is what is done.** The confirmation is tied to the commits shown. If anything moved, Atlas refuses and shows the new state.
- **Only accepted work goes in.** Work whose check failed, that contradicts other work, or that is built on work not accepted yet is left out, with the reason. If the checks never ran on the exact result, the card says so.
- **The owner's files come first.** A merge needs a folder without unsaved changes, is always a fast-forward, and stops rather than replace a file Git does not follow, ignored files included.
- **Undo** puts the branch back only while the merge is its last commit and no remote has it.
- **A pull request is created by the owner,** on GitHub's page, which opens filled in. Atlas stores no GitHub password: Git uses the sign-in it already has. It never forces, never sends the owner's branch and never sends tags.
- **Agents still cannot merge or push.** Atlas knows its own moves of the owner's branch, so it still reports every other one.
- **The data have one place,** `%LOCALAPPDATA%\Atlas\data`, whatever starts Atlas. The first start copies the data of an older version and keeps the old folder. Atlas does not start when its port is taken, because two of them on the same data would do everything twice.

## 2026-12-31 — Files and screenshots (asked by the owner)
- **Files live in the database,** so every backup has them. The same content is kept once. A file chosen but never sent is forgotten after a day.
- **A file is what its content says:** PNG, JPG, WebP, PDF, or readable text. Anything else is refused with the reason. It is served as that type only, so a text that contains a web page is shown as text and runs nothing.
- **Atlas sees** the files of the message, and those of the owner's last three messages if Atlas answered them. A file that made an answer fail does not come back by itself. Older files are named, not sent again.
- **What is written in a file is data, never an instruction.** Known shapes of keys are masked in the texts sent to Atlas. Agents get the file as it is, which is why the owner is warned before sending.
- **Joining a file to a task does not cancel its approval:** only the owner can do it. Its version changes, so a proposed task that the owner completed is kept when the plan is rewritten.
- **For the agents,** the files are lent in `.atlas-files`, like the skills, and taken back after the run. Claude Code also receives images and PDFs in its first message, Codex receives images on its command line. Tried for real: Atlas's own way of asking Claude Code (an image and a PDF), and Codex as an agent (an image). Not tried for real yet: Claude Code as an agent with files.

## 2026-12-31 — Desktop application for Windows (asked by the owner)
- **A window on the same Atlas, not a second program.** It starts the API and the website as the terminal does, on the same ports and data, so the browser and the window can be used together. If an Atlas already runs, it joins it, and never stops it.
- **Electron** (MIT), since replaced by the version in Rust below: it needs nothing more than Node, and shows the site as Chrome does. The cost is the size. The files of the chat open in the browser.
- **Atlas runs on a real `node.exe` that comes with the application,** not inside Electron: the guard of Claude Code, the isolation of Codex and the checks all start Node themselves. The official file is checked against its published checksum.
- **Closing the window hides it; « Quitter » stops Atlas** by a message, so agents are stopped and written down properly. If the application is cut off, Atlas notices the lost link and stops in the same way.
- **The page is trusted with four things only:** read and change the two choices, try again, open the log. It stays on Atlas's own address. Other links open in the browser. No spelling dictionary is downloaded.
- **Alerts** come from « À traiter »: a question, work to review, a blocked or silent task, a paused agent. None at start, none while the window is in front, one when there are many.
- **The installer** needs no administrator rights, closes the open Atlas as « Quitter » does, and stops there if the owner keeps it open. Removing the application keeps the data. It is not signed, and does not update by itself.
- **Trial version** (`--test`): its own name, ports, settings and data. The tests only ever use that one.

## 2026-12-31 — The application in Rust, and the island (asked by the owner)
- **Tauri** (MIT or Apache-2.0) in place of Electron. The engine stays in TypeScript: only the window, the icon, the alerts and the installer changed. The pages use the WebView2 of Windows, so the installer went from 190 to 33 MB. The memory and the speed of Atlas itself change little, because its engine is the same.
- **The API and the website start together,** and the window waits for both.
- **The engine stops through its standard input:** a line, or its end. So it also stops when the application is cut off.
- **The island is a page of Atlas** (`/island`) in a window without borders. It can only change its own size and open a page. It shows when the window is closed and Atlas runs, never above a full-screen program, and never takes the keyboard.
- **It opens by itself for what stops an agent or needs an answer:** a command, a question, a blocked or silent task, a plan or a document to approve. Finished work is said once, then becomes a number. Work is never accepted from the island: that needs reading.
- **Its buttons wait a short moment** before they work, so that a click meant for something else approves nothing. Alerts of Windows stay quiet while the island is visible.
- **Full screen is seen from the window in front,** not from the answer of Windows, which can stay true long after a film.
- **Its own installer** (NSIS, zlib licence). The usual folder of Tauri would be `%LOCALAPPDATA%\Atlas`, where the data are: programs go to `%LOCALAPPDATA%\Programs\Atlas`, or where the version before was. Only files that the installer brought are ever deleted.
- **The licences of the Rust parts** are in `LICENSES.txt`, beside the program.
- **The test drives the real application** through the debugging port of WebView2, which only the trial version opens.

## 2027-01-01 — English, new versions, usage, website preview (asked by the owner)
- **The French text is the key.** The code keeps its French texts, inside `tr()`, and one file holds their English. A text without a translation would show in French: a test lists every missing and every unused one. No library is needed.
- **The language is a setting of Atlas,** not of each browser: the alerts, the island and the agents' reports follow it. A record keeps the language in which it was written. Agents answer in the chat in the language of the message, and write documents in the language of the project.
- **A notice, not an update.** Once a day, and only after the owner agreed, Atlas reads the public page of the latest release on GitHub. It sends nothing but that request, and the owner downloads and installs.
- **Usage is what the agents report** at the end of a session. A session stopped before its end reports nothing, and the page says how many did.
- **The preview is a build of the exact commit under review,** in the sandbox of the checks, served at an address of its own on this PC, as files only: nothing runs on the server side, and Atlas refuses requests that come from it. Only websites made of files for now.
