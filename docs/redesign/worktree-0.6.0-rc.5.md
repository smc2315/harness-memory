# 0.6.0-rc.5 — one store per repository: worktree sessions use the same memory

Status: design for 0.6.0-rc.5, written 2026-12-14 at the author's request to make harness-memory fit worktree-based
work ("worktrees are what I normally work in"). It follows [rc.2](full-autonomy-0.6.0-rc.2.md),
[rc.3](full-autonomy-0.6.0-rc.3.md) and [rc.4](precision-0.6.0-rc.4.md); their designs and invariants stand. A second
design, [tune v0](tune-0.6.0-rc.6.md), ships after this one.

Sources, as marked in the text: **code** = the repository at 34b8a67 (each statement was read by one agent and
re-checked against the code by another); **docs** = Claude Code's documentation as fetched on 2026-12-14 (worktrees,
settings, hooks, memory pages; Claude Code 2.1.3xx); **dump** = the author's 2026-11-27 dogfood export, counts only.
Nothing here was reproduced in a live worktree session: what Claude Code does in a worktree rests on its
documentation. §12 lists the probes that close that gap. Plan: `docs/redesign/worktree-0.6.0-rc.5-plan.md` (written
after this design is approved).

## Why

One directory decides everything today. `resolvePaths(root)` puts the database, snapshot, ledger, session state,
queue, locks, logs, config and install manifest under `<root>/.harness-memory/`, and the hooks pick `root` as the
nearest ancestor of the hook's stdin `cwd` that contains `.harness-memory/` (`src/hook.ts:99`,
`src/core/paths.ts:144-157`). The same `root` is the base for turning tool paths into repository-relative refs
(`src/adapters/hook-core.ts:618-620`, `relativizeToRoot`). Nothing follows a worktree's `.git` pointer except the
installer's `info/exclude` writer. The 0.6 spec lists "share `.harness-memory` across worktrees" as a 0.7 candidate
(`docs/redesign/spec-v0.6.md:618`).

What that does to a session, by where it runs (code + docs):

| Session | Hooks registered? | Store found? | Result today |
|---|---|---|---|
| Sibling worktree (`git worktree add ../repo-x`), Linux / macOS CLI | yes: the main checkout's `settings.local.json` is used | no | every hook exits at once (printing `{}`, or nothing for the silent events); no injection, no enforcement, no capture, **no log line** |
| Nested worktree (`<repo>/.claude/worktrees/<name>`, Claude Code's default) | yes (same rule; desktop app sessions also run hooks from the main checkout) | yes, by the ancestor walk | the store is shared, but every tool path becomes `.claude/worktrees/<name>/src/…`: `src/**` scopes and path signatures miss, and the extractor rejects correct scopes (`scope_mismatch`) or mints rows that only match that worktree |
| Any worktree, Windows CLI | no: on Windows the local settings file stays per directory | n/a | fully dark |
| Desktop-app worktree session outside the repository (custom worktree location) | yes, run in the main checkout | yes, through the process-cwd fallback | paths outside the root are dropped: no scope refs |
| `hm` CLI inside a sibling worktree | n/a | no | "not installed"; `hm install` there creates a second, empty store that is deleted with the worktree |

The dump shows this is the author's daily case, not a corner:

- The work machine is Linux and uses the **sibling layout**: 22 directories named `<root>-<word>` beside the installed
  root are referenced 549 times. 70 of 1,376 episodes, in 10 of 27 sessions, touch them from a session running in the
  main checkout; 31 of those 70 have no scope refs at all, because an absolute path outside the root is dropped.
- Sessions started *inside* a sibling worktree are invisible: the no-store exit writes nothing, so their number is
  unknown. The logs contain no worktree path and no error, which is what "silently off" looks like.
- Parallel work is the norm: 69 pairs of the 27 sessions overlapped in time, up to 8 at once (27 worker-lock busy
  exits, 39 queue rescans, all clean).

Host facts that shape the design (docs):

- Claude Code creates worktrees under `<repo>/.claude/worktrees/<name>` (CLI `--worktree`, `EnterWorktree`, subagent
  `isolation: worktree`, background sessions, the desktop app by default); manual `git worktree add ../x` is a
  documented workflow with the same sharing rules.
- A worktree contains tracked files only. Gitignored files do not count as work when a worktree is cleaned up, so a
  per-worktree `.harness-memory/` is lost with it.
- `.claude/settings.local.json` is read from the main checkout's root in a worktree, **except on Windows**, where it
  stays in the session's own directory. The shared `.claude/settings.json` is read from the worktree itself.
- Hook stdin `cwd` follows Claude: the worktree root after entering one, the new directory after `cd`. No documented
  field or variable names the main repository. `CLAUDE_PROJECT_DIR` is the session's start directory (the worktree for
  `--worktree`, the main checkout for a desktop worktree session), so it cannot identify the repository either.
- Auto memory is keyed by the git repository and shared by all its worktrees.

So the repository is the unit Claude Code itself uses for local settings and for auto memory. harness-memory should
use the same unit.

## 0. What rc.5 changes

1. **One store per repository** (§1). A session in a linked worktree uses the store the same session would use in
   the main checkout, found by reading the worktree's `.git` pointer. A store at a worktree's root is ignored while
   the repository has one.
2. **Canonical refs** (§2). A path inside any worktree of the repository is recorded as the same repository-relative
   path, whichever checkout the session runs in.
3. **The CLI stops forking stores** (§3). `hm` run in a worktree acts on the repository's store and says so.
4. **Parallel sessions and agents** (§4): four defects that sharing makes more frequent.
5. **Reach and visibility** (§5, §6): `hm doctor` says where hooks cannot reach; logs say which worktree a line came from.

No schema migration, no snapshot schema change, no new required config key.

## 1. One store per repository

### 1.1 Terms

- **linked worktree root**: a directory whose `.git` is a *file*, and whose `gitdir:` target contains a `commondir`
  file. That is how git marks a worktree made by `git worktree add`. A submodule's `.git` file has no `commondir`.
- **common directory** `C`: the repository's shared git directory, named by `commondir`.
- **main checkout** `M`: `dirname(C)` when `C` is named `.git`. Bare repositories, `--separate-git-dir`
  repositories and worktrees of a submodule have no main checkout in this sense.
- **store root**: what the code calls `root` today; `resolvePaths(storeRoot)` is unchanged.
- `nearestStore(dir)`: today's walk: the nearest ancestor of `dir` (inclusive) that contains `.harness-memory/`,
  never the user-level directory.

### 1.2 Resolution

A new pure function in `src/core` (no subprocess; `stat` calls and two small file reads) is used by the hooks and by
the CLI:

```
resolve(cwd):
  L = nearest ancestor of cwd (inclusive) that is a linked worktree root
      # other `.git` entries on the way up (a submodule, a nested clone) are skipped
  if L == null:
      return { origin: "direct", store: nearestStore(cwd) }      # main checkout, plain directory: exactly as today

  M = main checkout of L, or null
  N = nearestStore(cwd)
  if M == null:
      return { origin: "direct", store: N, worktree: L }           # bare and similar layouts: exactly as today
  if N != null and N lies strictly below L:
      return { origin: "nested", store: N, worktree: L, main: M }   # a nested project with its own install

  S = resolve(M + relative(L, cwd)).store               # "where would this session be in the main checkout?"
  if S != null:
      return { origin: "repository", store: S, worktree: L, main: M, commonDir: C }

  # the repository has no store: as today
  if N == L:    return { origin: "fork",    store: N, worktree: L, main: M }
  if N != null: return { origin: "outside", store: N, worktree: L, main: M }   # a store above the worktree
  return { origin: "none", store: null, worktree: L, main: M }
```

The inner `resolve` runs once, for a directory of the main checkout, so it takes the first branch unless the main
checkout itself lies inside another repository's worktree. The result always carries the worktree and the main
checkout, also when no store is found, so the CLI can name them. Only `repository` is the new behaviour; `direct`,
`nested`, `fork` and `outside` are today's walk under a name.

Rules that follow:

- **Same place, same store.** A worktree session gets the store the same directory resolves to in the main checkout:
  the main checkout's own store, a store installed for a subdirectory, or a store in a parent folder above the
  repository. Nothing new has to be decided for those layouts.
- **The repository's store wins.** A `.harness-memory/` at the worktree's root (a fork made by an older `hm install`,
  a copy, or a directory that arrived with a branch) is ignored while the repository has a store.
- **Without a repository store nothing changes.** Today's walk applies, so a fork an older `hm install` created in a
  worktree keeps working until the repository gets a store. `hm doctor` reports it (§3).
- **Nothing changes outside linked worktrees**: main checkouts, subdirectory sessions, non-git directories,
  submodules, bare layouts.
- The hook keeps its fallback: resolve from stdin `cwd`, then from the process `cwd`.
- The user-level directory is excluded by real path (case-folded on Windows) instead of by string, inside
  `nearestStore` and again on the hook's final root, so another spelling of the home directory cannot become a store.
- One store, one identity: `repoHash` hashes the store root's real path, so a store reached through a symlink or
  through git's pointer names the same embedding helper and worker directory.

Cost: the walk already exists (`existsSync` per level); it becomes `statSync(..., { throwIfNoEntry: false })` per
level and, in a linked worktree, two small reads, a second walk and two `realpath` calls. The 90 ms pre-tool p95 gate
is unchanged and is measured with the new code (§12).

### 1.3 Layouts

| Layout | Store used | Refs | Note |
|---|---|---|---|
| Main checkout, any subdirectory | as today | as today | unchanged |
| `<repo>/.claude/worktrees/<n>` | `<repo>`'s | lose the worktree prefix (§2) | scoped rules match again |
| `../<repo>-<n>` sibling | `<repo>`'s | same as the main checkout | was dark |
| Store in a parent folder `P` above the main checkout; worktree inside or outside `P` | `P`'s | `repoA/src/…`, as from the main checkout | follows from "same place, same store" |
| A submodule or a nested clone without its own store, inside a linked worktree | the repository's | `sub/…`, as from the main checkout | the inner `.git` is skipped |
| A nested project with its own store, inside a linked worktree | its own, as today | as today | |
| Worktree root contains `.harness-memory/` and the repository has a store | the repository's | canonical | the local directory is ignored and reported |
| Linked worktree whose repository has no store | today's walk | as today | `hm install` installs for the main checkout (§3) |
| Bare repository (plain, or the `.bare` container convention) | each worktree's own, as today | as today | no main checkout; `hm doctor` says so (§7) |
| `--separate-git-dir` repository, worktree of a submodule | as today | as today | no main checkout (§7) |

## 2. Canonical refs

### 2.1 Rule

Every absolute path is rewritten before it is made relative:

1. Normalise as today (slashes, Git Bash drive form, case rule).
2. If the path lies under the root of a linked worktree of this repository, replace that root with the main
   checkout's root `M`. Roots are tried longest first and at most one is replaced, so a worktree nested inside the
   main checkout, or inside another worktree, is handled before its parent.
3. Make it relative to the store root as today. A path outside it is treated as today.

Paths are rewritten only when the store is the repository's: the resolution was `repository`, or the session is not
in a linked worktree at all (`direct`). A fork, a nested project and a store above the worktree keep today's refs,
and a root that is the store root or contains it is never rewritten. Otherwise a fork's own paths would be moved
outside its store and dropped.

Every root in the table (worktree roots, the main checkout, the store root) is known in two spellings, the one the
session uses and its real path. A path is matched against both and rewritten into the store root's spelling before
step 3. Without this a symlinked checkout (or macOS's `/var` and `/private/var`) would never match the paths git
records.

With the store at the main checkout, `<worktree>/src/a.ts` becomes `src/a.ts`: the ref the main checkout produces.
With the store in a parent folder it becomes `repoA/src/a.ts`, again what the main checkout produces.

Relative tokens are kept as typed, as today. Because stdin `cwd` follows Claude into the worktree, a relative token
typed there is already worktree-relative.

### 2.2 Which roots are worktrees

- The session's own worktree root is known from §1.2.
- Other worktrees matter when a session touches them by absolute path (the dump's 70 episodes, all from the main
  checkout). Git lists them as `<C>/worktrees/<name>/gitdir`, each holding the path of that worktree's `.git` file
  (absolute, or relative to that directory). An entry is used only if that `.git` file exists and points back to
  the same entry, which drops removed worktrees and reused directories.
- The list is cached in `<store>/state/worktrees-<hash of C>.json` (roots in both spellings, the mtime of
  `<C>/worktrees`, a timestamp). It is rebuilt when that mtime changes or after 10 minutes, reads at most 256
  entries, and is written best-effort (temp file and rename; a failed write is ignored). A repository without
  worktrees costs one failed `stat`.
- The list is also read in a main checkout (`C` is its `.git` directory), which is where the dump's cases come from.
- Known limit: `git worktree move` and `git worktree repair` do not change that mtime, so a moved worktree is
  unmapped for up to 10 minutes.

### 2.3 What becomes canonical, and what does not

One `PathContext` (store root, prefix table) is built per hook call and passed where `root` is passed today.

Canonical:

- the target of path tools (Edit, Write, Read, Glob, Grep, NotebookEdit), and with it their `input_digest`;
- scope refs of every tool, and with them the failure signature, the resolution key and `lastScopeRef`;
- `hm memory:why --tool`, which builds the context from the CLI's `cwd`;
- the signature audit behind `hm memory:list --signature-unsupported`, which rebuilds path-tool refs from the stored
  digest and must build them the way §2.4 does.

Not canonical, as today:

- command text and JSON inputs (`cd /abs/worktree && npm test` stays as typed in the digest and in what the
  extractor reads);
- absolute paths typed into a prompt (dropped today, still dropped; the worker's own check of prompt evidence uses
  no root either, so changing one side alone would make them disagree);
- Glob's `pattern` and Grep's `glob` (not read as targets today);
- import source keys: a worktree's `CLAUDE.md` is another branch's version of the file, so `hm import --from
  <worktree copy>` keeps its own key and `--sync` there never touches rows imported from the main checkout.

### 2.4 Path tools take their ref from the target

For path tools the scope ref becomes the canonical target itself, passed through the filters refs have today
(outside the store root: no ref; a colon other than a drive letter's, such as a URL or `host:path`: no ref, as in
rc.4; `..` segments; glob tails; the 256-character cap; credential redaction). Today the
raw path string is tokenised again, and the delimiters include the space, parentheses and brackets: `C:/Users/John
Doe/repo/src/a.ts` yields the bogus ref `Doe/repo/src/a.ts`, and `app/(auth)/[id]/page.tsx` yields `app`. This is
the same function and the same line of behaviour, so it is fixed here instead of touching the code twice.

A target that is a checkout root itself, or lies outside every known root, stays absolute as today.

### 2.5 Existing rows

Rows learned in a nested worktree before rc.5 carry a `.claude/worktrees/<name>/` prefix in `scope_glob` or in a path
signature. The dump has none (its worktree sessions were dark). `hm doctor` gets a check `scope.worktree_prefixed`
that lists them and suggests `hm memory:demote <id>` (active) or `hm memory:reject <id>` (candidate): the rule is
learned again with a canonical scope the next time it applies. There is no automatic rewrite: changing a scope
changes identity keys, and `hm memory:edit` cannot change a scope alone.

## 3. The CLI in a worktree

Commands resolve through §1.2. `--root <dir>` and `--db <dir>/.harness-memory/memory.sqlite` name the root
literally, as today, and skip the resolution: they are the way to reach a worktree-local fork. A `--db` that points
anywhere else replaces only the database file, as today, and takes its root from §1.2.

- **Every command** run from a linked worktree notes `workspace <name> (worktree of <main checkout>)` on stderr;
  JSON results gain a `workspace` field.
- **`hm install`** from a linked worktree installs for the repository. When the resolution finds the repository's
  store, a nested project's store or a store above the worktree, it acts on that store, as today. When it finds a
  fork at the worktree's root or nothing, and the worktree has a main checkout, it installs at the main checkout:
  the store is created there, hooks are registered in that directory's `.claude/settings.local.json`, and the report
  names both directories.
  - `hm install --root <dir>` is refused when `<dir>` is in a linked worktree that has a main checkout; the message
    names the main checkout.
  - It is refused when the running `hm` package itself lives inside the worktree (a dev build, a worktree-local
    `node_modules`), because that path would be registered for every checkout and is deleted with the worktree;
    `--hook-script <path>` overrides.
  - When the worktree holds a fork, the report names it and the commands that still reach it (`hm memory:export
    --root <worktree>`, `hm uninstall --purge --root <worktree>`). Nothing is copied or merged.
- **`hm uninstall`** from a linked worktree without `--root` is refused and prints the two explicit commands: for
  the repository (`--root <main checkout>`, which affects every checkout) and for a local fork (`--root
  <worktree>`). `--purge` removes the literal root's directory only.
- **Only `hm install` creates a database.** Today `hm db:migrate` and `hm snapshot:rebuild` create one where none
  exists, with no ignore file, and the "no database" hints suggest `db:migrate`. Both refuse a missing database and
  the hints change to `hm install`. Commands that work without a database today (`hm doctor`, `hm status`, `hm
  uninstall`, `hm install --dry-run`, the `eval:*` commands) keep doing so and report its absence.
- **Not installed**: in a linked worktree the message names the main checkout and says to run `hm install`.
- **`hm import`**: the default file (`CLAUDE.md`, then `AGENTS.md`) is read from the store root, as today, and the
  output names the file. The auto-memory directory is derived from the store root, as today, which is now the
  repository's: the directory Claude Code actually uses.
- **`hm status`** adds `workspace <name>` when linked. **`hm doctor`** adds:
  - `store.workspace` (info): the store root, the current checkout, the number of linked worktrees, and "no main
    checkout" for bare and separate-git-dir layouts. As built: a warning when the root doctor looks at is a linked
    worktree whose sessions resolve to another store (`--root <worktree>` on a shadowed worktree-local store),
    naming the store those sessions use;
  - `store.worktree_local` (warn): linked worktrees that contain their own `.harness-memory/`, with their paths:
    ignored while the repository has a store, deleted with the worktree. As built: while the repository has no
    store, the summary says instead that each is used only by sessions in its worktree;
  - `hooks.worktree_reach` (§5);
  - `scope.worktree_prefixed` (§2.5).

## 4. Parallel sessions and agents

Sharing one store across checkouts makes overlap the normal case. The locks already handle it (dump: zero errors
across 69 overlapping pairs). Four defects remain that overlap makes more likely:

### 4.1 `hm import` loses its work when a worker is running

The CLI starts the worker in-process. When `worker.lock` is busy the worker returns before the import step copies
the descriptors into `queue/`; the CLI deletes its descriptor file, prints that the bullets are queued and exits 0
(code). Nothing is imported. Handing the descriptors to the running worker is not a fix: that worker would apply the
daily cap, use the hook's provider and skip the verbatim step.

Fix: the preparation `hm import` does today before the worker runs (requeueing parked bullets, writing the
descriptor file) moves into a step the worker runs once it holds its lock, so a busy lock changes nothing. On a busy
lock `hm import` retries for up to 60 s, saying so, then reports that nothing was imported and exits non-zero. The
worker takes its own lock and that lock is not re-entrant, so the CLI cannot simply take it first: the worker run
needs this one new step. Under heavy parallel load an import can still lose the lock to the running worker and has
to be run again; it no longer claims otherwise.

### 4.2 The hook's idle sweep can overwrite a live session's state

At SessionStart a hook closes other sessions' turns that have been silent for 60 minutes and rewrites their state
file from one earlier read. The dream-side sweep re-reads state and ledger size before writing (`sessionMoved`); the
hook-side sweep does not (code). Fix: the same re-check in the hook.

### 4.3 Turn state is blind to agents

Subagent hooks carry the parent's `session_id` plus `agent_id`, and worktree-isolated subagents are how parallel work
is done. Turn state is keyed by session only, so when a `soft_deny` rule blocks agent 1, the once-per-turn key
suppresses it for agents 2..N as `already_fired`: they run the call unblocked, having never seen the message
(code). The advise cooldown, pending failures and `lastScopeRef` mix agents in the same way, and a background
subagent's trailing failure can mark the user's next prompt as a correction.

Fix: `deriveTailState` and `detectCorrection` consider only lines of the same agent (the main thread is "no
`agent_id`"). Consequences, intended:

- a blocking rule blocks each agent once per turn;
- the advise cooldown is per agent: an agent with a fresh context gets a piece of advice once, where today only the
  first agent of the session gets it;
- `hm memory:why` evaluates the main thread.

Learning from subagent lines stays out of scope (§7).

### 4.4 The worker forgets where Claude is

The hook spawns the worker with a filtered environment that drops `CLAUDE_CODE_EXECPATH`, and the worker then looks
for the Claude binary in exactly that variable (code). In a desktop-app session without `claude` on `PATH` the
provider is "missing" and nothing is learned; the desktop app is where many worktree sessions come from.

Fix: the hook passes the path it sees as `HARNESS_MEMORY_CLAUDE_BIN` unless that is already set. And because one
store now serves sessions with different environments: a cached `missing` probe result does not stop a worker that
did find a binary (today it blocks every worker of the store for 10 minutes).

## 5. Where hooks reach

Registration is unchanged: `hm install` writes `<store root>/.claude/settings.local.json` (project scope) or the
user settings file (`--user`). What reaches a worktree is Claude Code's decision (docs):

| Surface | Project-scope hooks fire in a worktree? |
|---|---|
| CLI on Linux / macOS (2.1.211 and later) | yes |
| Desktop app worktree session | yes, run from the main checkout |
| CLI on Windows | **no** |
| Subagents with worktree isolation | yes (hooks from settings run inside subagents) |

`hm doctor` gets `hooks.worktree_reach`: on Windows with a project-scope install it warns that CLI sessions in
worktrees do not load these hooks and names the two ways out (the desktop app, or `hm install --user`). `--user` is
the existing opt-in that writes the user settings file; with §1 it now finds the store from any worktree.

If the first probe in §12 shows that the documentation is wrong for sibling worktrees, rc.5 still ships: the table
and the doctor check are corrected and `--user` becomes the documented route. Registration is not redesigned here.

## 6. Seeing which checkout a line came from

- `hooks.log` lines gain `ws=<name>` (`ws=-` for the main checkout) before the status, which stays the last field.
  The name is the worktree directory's base name with whitespace and `=` replaced, cut at 40 characters. It is a
  label: two worktrees with the same base name share it.
- The ledger's `prompt` line gains an optional `ws`; `hm trace` prints it.
- Nothing else is stored: no `cwd`, no absolute path, no schema change.

## 7. Not changed, known limits, deferred

- **Store location.** The store, its `.prev` copy and its backups stay in one ignored directory in the main checkout;
  `git clean -fdx` there deletes all of it. Moving the store out of the work tree is a separate decision (§8 C, D).
- **Bare layouts** (plain bare, the `.bare` container convention), **`--separate-git-dir`** and **worktrees of a
  submodule** have no main checkout here: each worktree stays its own project. Supporting the container layout also
  needs an answer to where Claude Code reads local settings for it, which the documentation does not give.
- **Paths inside command text, in prompts and in Glob / Grep patterns** are not rewritten (§2.3). A command
  signature learned from `cd /abs/worktree && …` keeps that path.
- **Relative tokens** are not resolved against `cwd`; a session working in a subdirectory still records bare names.
- **A fork's rows are not merged** into the repository's store. They stay readable with `--root <worktree>`.
- **Daily caps are per store**, so parallel sessions share `extraction.max_runs_per_day` (config).
- **Simultaneous sessions count as distinct sessions** for the two-session rules; tune v0 §3 covers escalation.
- **Subagent work is not learned**: episode building drops lines with an `agent_id`.
- **One working tree used from two operating systems** (Windows + WSL, host + container): hook paths are
  per-platform and lock liveness assumes one pid namespace.
- **A cloned or checked-out `.harness-memory/` in a main checkout** is still trusted (`hm doctor` warns when the
  directory is tracked). Only the worktree-root case is closed by §1.2.
- **Two machines**: no sync, as before.
- **`.worktreeinclude`, `worktree.symlinkDirectories`, WorktreeCreate hooks** are not used (§8). Sharing by symlink
  is unnecessary after §1 and unsupported.

## 8. Approaches considered

- **A. One store per repository, found through the `.git` pointer (chosen).** Compatible with every existing
  install, no migration, no subprocess.
- **B. A store per worktree, merged later.** Worktrees are deleted with their ignored files; counters, the ladder and
  the two-session rules would fragment; a merge needs conflict rules for every table.
- **C. A user-level store (`~/.harness-memory/stores/<repo>`).** Survives `git clean` and worktree removal and suits
  bare repositories, but existing stores must move, and the store stops being a visible, copyable project directory.
- **D. A store inside the git common directory.** Shared by construction and immune to `git clean`, but hidden,
  needs the same move, and puts non-git data in `.git`.
- **E. Symlink or `worktree.symlinkDirectories`.** Works only for worktrees Claude creates, makes the link show up as
  untracked, forks every identity derived from the root path, and `hm uninstall --purge` would delete the shared
  store through the link.
- **F. A WorktreeCreate hook that provisions each worktree.** It replaces git's own worktree creation and does not
  fire for `git worktree add`.
- **G. Register hooks at user level by default.** Reaches everything, but writes the user settings file by default
  and runs the hook process in every unrelated project.
- **H. `CLAUDE_PROJECT_DIR`.** It is the session's start directory, not the repository: a worktree for `--worktree`,
  the main checkout for the desktop app.

## 9. Expected effect on the dogfood machine

- Sessions started in a sibling worktree go from no capture to full capture and enforcement, provided the hooks
  reach them as documented (§5, §12). Their number is unknown.
- The 70 episodes that touch sibling worktrees from the main checkout get canonical refs; 31 of them have none today.
  This is an upper bound: it holds for path-tool targets and for absolute tokens in tool input.
- No existing row changes. Refs learned in a worktree from now on match in every checkout.
- Hook cost: Claude Code's path tools pass absolute paths, so most pre-tool and post-tool calls add one `stat` of
  `<C>/worktrees` and one small cache read; a stale cache adds one read per worktree and one write.

### Measured after implementation (counts only)

Measured on a local copy of the dogfood dump with the rc.4 and the rc.5 `pickTarget`; the script and the dump stay
on the author's machine. The dump holds no ledger, so the only tool lines it can show are the ones rendered into
`context_ref`: the last 12 tool lines of a corrected turn, each clipped to 500 characters. The store root and its
22 sibling checkouts are the ones counted above; the rc.5 run maps every sibling onto the store root.

| Count | rc.4 rule | rc.5 rule |
|---|---|---|
| Episodes in the dump | 1,376 | |
| Episodes that carry the tool lines of the turn they correct | 160 | |
| Tool lines visible that way (of which clipped) | 1,157 (816) | |
| Lines that name a sibling checkout | 475 | |
| of those, lines with at least one ref | 436 | 448 |
| of those, lines whose refs change | | 86 |
| Distinct refs on the lines that name a sibling checkout | 618 | 627 |
| Distinct refs on all visible lines | 1,111 | 1,119 |
| Refs that contain a checkout's directory name | 0 | 0 |
| The 65 episodes whose context names a sibling checkout: a ref on such a line | 61 | 63 |
| The 31 of them with no ref of their own: a ref on such a line | 28 | 30 |
| The 58 turns those lines belong to: a ref on a visible line | 56 | 57 |
| Path-tool lines visible / ref changed / with a space, parenthesis or bracket | 7 / 1 / 0 | |

The effect on refs is small, well under the estimate above. 12 of the 475 lines gain their first ref and 2 of the
31 episodes gain one, so fewer than half do. The 86 lines whose refs change are exactly the lines that carry an
absolute path below a sibling checkout; each gains refs and none loses one.

The input shape accounts for the rest. 389 of the 391 mentions of a bare sibling checkout are `cd <checkout>` in
front of a command. The paths in such a command are relative, and rc.4 already recorded them as refs; they are
right because every checkout has the same layout. The 27 lines that still have no ref are
`cd <checkout> && <command without a path>` (14), `cd <checkout> && git …` (12) and one file command on the
checkout root itself. The dump shows too few path-tool lines (7) to say anything about §2.4.

Two corrections to the estimate. The 31 episodes are the ones that carry the context: the tool lines belong to the
turn they correct, and their own tool lines are not in the dump, so "31 of them have none today" counted rows the
change cannot reach. And 46 of the 58 corrected turns have no stored ref, although the visible lines of 56 of
the 58 yield one under the rc.4 rule. The episode descriptor leaves out sub-agent lines while the context keeps
them, which would explain it; the dump cannot confirm it.

What the dump cannot measure is the first bullet: sessions started inside a sibling worktree. That, not the refs
of main-checkout sessions, is where rc.5 changes the outcome on this machine.

## 10. Files and ownership

| Area | Files |
|---|---|
| Resolver, path context, worktree list cache | `src/core/paths.ts`, new `src/core/workspace.ts` (the `.git` pointer parsing moves here from `src/cli/lib/paths.ts`) |
| Hook entry and handlers | `src/hook.ts`, `src/adapters/hook-core.ts`, `src/adapters/hook-io.ts` |
| Refs | `src/activation/tool-vocabulary.ts` |
| Turn state | `src/dream/ledger.ts`, `src/activation/before-tool.ts` |
| Worker spawn environment, probe cache | `src/core/process.ts`, `src/activation/snapshot-reader.ts`, `src/dream/worker.ts` |
| CLI | `src/cli/lib/paths.ts`, `src/cli/lib/store.ts`, `src/cli/lib/db-access.ts`, `src/cli/lib/signature-audit.ts`, `src/cli/commands/{install,uninstall,db-migrate,snapshot-rebuild,status,doctor,import,memory-why,trace}.ts` |
| Tests | resolver matrix, real `git worktree` integration, replay scenario, latency; existing tests that pin a `hooks.log` line or create a store with `db:migrate` |
| Docs | README (new "Worktrees" section), `spec-v0.6.md` (root definition, the 0.7 list) |

## 11. Invariants kept

- Hooks never open SQLite and spend no model tokens. They start no process other than the detached worker.
- Hook reads stay small files: snapshot, ledger tail, session state, config, and now git's pointer files (`.git`,
  `commondir`, `worktrees/*/gitdir`) and the worktree list cache. The one new hook write is that cache file.
- Project scope writes nothing under `~/.claude`; `--user` remains the explicit exception.
- The automatic path does not touch human rows; `deny` and `confirm` stay human-only.
- The hook bundle imports nothing from `src/db`, `src/memory` or `src/promotion`: the resolver lives in `src/core`.
- Pre-tool p95 stays under 90 ms; `package:verify` passes.

## 12. Verification and rollout

Tests:

- Resolver matrix over fixture trees: every row of §1.3 and every `origin`, a store at a worktree root, a main
  checkout that lies inside another repository's worktree, the home directory spelled differently, a `.git` file
  that points nowhere, a symlinked checkout (the macOS temp directory is one).
- Refs: nested and sibling worktrees, longest-prefix order, a path with a space, with parentheses and brackets, a
  target outside every root, a stale worktree entry; and that a fork, a nested project and a store above the
  worktree record exactly today's refs.
- Integration with real worktrees (`git worktree add` in a temporary repository, nested and sibling): a rule learned
  in the main checkout fires in the worktree and the reverse; the ledger lands in the repository's store; refs are
  equal.
- A replay scenario with two sessions in two checkouts, and one with two agents and a blocking rule.
- Latency: the existing gates, plus a pre-tool call with a stale cache in a repository with 25 worktrees. As
  built: `npm test` pins the number of file-system calls (constant with a fresh cache, a fixed number per
  worktree with a stale one), and the wall-clock median runs alone in `npm run test:latency`, because inside the
  parallel suite it measured 3 to 4 times its value alone (about 32 ms in-process on the build machine).
  Per-call cost of a worktree session, as measured by the final review (the built `dist/hook.js pre-tool`
  spawned, 40 interleaved runs, 25 linked worktrees, fresh cache, Windows): main checkout p50 77.4 / p95 80.5 ms,
  linked worktree p50 80.1 / p95 84.7 ms. Two tests now cover that path: `test/worktree-cost.test.ts` (in
  `npm test`) pins the file-system calls of `resolveWorkspace` then `buildPathContext` from inside a linked
  worktree with a fresh cache, the same for 25 and 50 worktrees, and none under another worktree's entry (the
  common directory's real path is now looked up once per call, so a fresh cache costs 3 calls, not 5);
  `test/worktree-latency.test.ts` (in `npm run test:latency`) spawns the hook in the main checkout and in a
  linked worktree, interleaved, 21 runs each, and bounds the difference of the medians
  (`HM_WORKTREE_SPAWN_DELTA_BUDGET_MS`, default 15 ms, 60 on the informational CI step).

Probes with a live session. They cannot be run on the build machine (no worktree sessions, Windows); they are a
release checklist for the author and do not block the build:

1. Linux CLI, sibling worktree: `hooks.log` in the main checkout gains lines with `ws=<name>`.
2. Desktop app worktree session on Windows: the same.
3. Windows CLI in a worktree: no lines, and `hm doctor` shows `hooks.worktree_reach`.

Rollout on the work machine: upgrade, run `hm install` in the main checkout (as for any upgrade), start a session in
a sibling worktree, run `hm status` there (it must name the main store) and check `ws=` in `hooks.log`.

## 13. Review calls

A fresh builder read and three code checks reviewed the first draft, and one more code check reviewed the rewritten
resolver, refs and CLI sections (2026-12-14). What changed, and the calls made without asking:

- **Resolver rewritten** as "same place, same store". The draft tested only `<main checkout>/.harness-memory`; that
  missed stores in a parent folder and subdirectory installs, let a submodule or nested clone hide the worktree, and
  did not apply the user-level exclusion on the new path.
- **The manifest check for legacy forks was dropped.** It would have rejected legitimate stores (parent folder, a
  missing manifest) and made the hook parse a CLI file. A fork now simply works until the repository has a store.
- **Bare and container layouts were taken out of scope.** Where Claude Code reads local settings for them is not
  documented, and the author's layout is sibling worktrees.
- **Import keys are not canonical.** The draft shared the key between checkouts; `--sync` from a branch's copy would
  then have staled rows imported from the main checkout.
- **Prompt paths are not mapped.** The worker checks prompt evidence without a root, so the hook and the worker
  would have disagreed.
- **Paths are rewritten only for the repository's own store.** The second check found that the first rewrite would
  have moved a fork's and a nested project's paths outside their store, losing every ref of installs that work today.
- **`hm import` prepares under the worker's lock and retries** instead of handing its descriptors to the running
  worker, which would have processed them with the wrong cap and provider. A fixed wait cannot be guaranteed to win
  the lock, so the failure is reported instead of hidden.
- **`--root` stays literal**; `hm install --root <worktree>` is refused; only `hm install` creates a database, and
  the commands that run without one keep doing so.
- **The advise cooldown becomes per agent** with the turn state (§4.3). This delivers more advice in sessions with
  many subagents than rc.4 does.
- **`ws=` is a sanitised label**, and the workspace notice goes to stderr so `hm memory:export > file` stays clean.
- Still open for the author: the three probes in §12.
