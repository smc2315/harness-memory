# harness-memory

[![npm next](https://img.shields.io/npm/v/harness-memory/next.svg?label=npm%40next)](https://www.npmjs.com/package/harness-memory?activeTab=versions)
[![license](https://img.shields.io/npm/l/harness-memory.svg)](https://github.com/smc2315/harness-memory/blob/master/LICENSE)

English · [한국어](README.ko.md)

**Project memory for Claude Code that stops a repeated mistake before the tool runs.**

harness-memory learns pitfalls and policies from your own sessions (a correction you typed, a command that failed and was then fixed) and brings each one back in a hook, at the moment the agent is about to do it again. No account, no telemetry, no daemon, no LLM call per tool call.

<p align="center">
  <img src="docs/assets/demo.svg" width="880" alt="Session 1: Claude runs npm test, it fails because the database is not running, and the user says to run npm run test:unit instead. A later session: Claude tries npm test again, the harness-memory hook blocks the call with the learned pitfall, and Claude runs npm run test:unit, which passes.">
</p>

<sub>Real output from Claude Code sessions with 0.6.0-rc.5 in a toy repository, shortened. The correction in session 1 became a pitfall that only advised. A second session confirmed it, and from then on the call is denied before it runs.</sub>

## Install

```bash
npm install -g harness-memory@next   # 0.6.0-rc.5; plain `harness-memory` is still 0.5.1, the old OpenCode plugin
cd <your project>
hm install --host claude             # from a plain terminal, not from a shell inside a Claude Code session
hm status
```

Needs Node.js 20 or newer and Claude Code. Learning runs through your own `claude` CLI login (`claude auth login`), so there is no API key to set up. After that, open Claude Code in the project and work as usual.

## How it works

1. **Hooks record what happened.** Nine Claude Code hooks append the turn to a local ledger: your prompt, the tool calls, what failed. They never call a model.
2. **A background worker learns from it.** When a turn carries a correction, a failure that got fixed or a decision, a detached worker asks your own headless `claude -p` for one structured fact: what to do, and which command or path it applies to.
3. **The hook brings it back.** When the agent is about to run that command or touch that path again, the `PreToolUse` hook steps in. At first it only advises: the note reaches the agent with the tool result. When a second session confirms the correction, the call is denied with the note before it runs. If the note does not apply, the agent can call the tool again to proceed.
4. **You stay in charge.** `hm memory:list` shows every rule, `hm memory:why` explains a fire, `hm memory:reject <id>` removes one. Rules you add yourself with `hm memory:add` are never changed by the automatic path.

## What stays on your machine

- Everything lives in `.harness-memory/` inside the repository (git-ignored) and in `~/.harness-memory/`. There is no account, no telemetry and no server.
- The only network call is the extraction, made through the `claude` CLI you already use, under your own login.
- Credentials are redacted before anything is written: keys, tokens, and passwords in commands and URLs.
- The hooks cannot widen your permissions. `PreToolUse` never answers `allow`.

## Remove

```bash
hm uninstall            # removes the hooks; keeps .harness-memory/
hm uninstall --purge    # also deletes .harness-memory/
npm uninstall -g harness-memory
```

## The manual

The full reference is one long page: install details, worktrees, the authority model, configuration, every CLI command, troubleshooting. It is written to be searched, not read from top to bottom. The quickest way through it is to hand it to your agent:

> Read https://raw.githubusercontent.com/smc2315/harness-memory/master/docs/reference.md and tell me how to …

- [Reference](docs/reference.md)
- [Upgrading from 0.5](docs/redesign/upgrade-from-0.5.md)
- [Changelog](CHANGELOG.md)

## Status

0.6.0-rc.5, Claude Code only. Codex hooks are planned for 0.6.1 and OpenCode for 0.6.2.

This is a release candidate, and reports from real use decide what gets fixed first. If it fired when it should not have, missed something, or learned something wrong, [open a feedback issue](https://github.com/smc2315/harness-memory/issues/new?template=rc-feedback.yml).

## License

MIT
