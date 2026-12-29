# Conditions of use

Read on 28 December 2026. This is a reading of public pages, not legal advice. Recheck before each release.

- **Claude Code:** the Help Center says `claude -p` still draws from subscription limits when signed in with a plan; the separate-credit change announced for June 2026 is paused. OAuth is meant for ordinary use of Claude Code. Third-party products may not offer Claude.ai login or route requests through plan credentials for their users. Atlas runs the unmodified CLI for its single owner, which appears compatible; offering Atlas to others would need a new review.
  [Agent SDK with your plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-plan) · [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- **Codex CLI:** `codex exec` is documented for scripts and reuses the saved sign-in; API keys are the usual choice for CI. OpenAI's general terms could not be read automatically and were not checked.
  [Non-interactive mode](https://developers.openai.com/codex/noninteractive) · [Windows sandbox](https://developers.openai.com/codex/windows)
- **Antigravity CLI:** the FAQ allows running the unmodified CLI in headless mode and calling it from another harness. It forbids using its credentials elsewhere, or using it "as a raw model proxy for an external agent loop". Coding tasks fit; powering Atlas chat with it is a grey area. An October forum post says an earlier FAQ did not support this on consumer plans, so the position has changed before. The terms also say interactions may be used to improve Google's products, with a setting to change that.
  [FAQ](https://antigravity.google/docs/faq) · [Terms](https://antigravity.google/terms) · [Forum thread](https://discuss.ai.google.dev/t/is-external-orchestration-of-antigravity-cli-headless-mode-supported-with-account-based-usage/183051)
