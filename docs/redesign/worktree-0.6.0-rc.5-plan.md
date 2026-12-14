# harness-memory 0.6.0-rc.5 — One Store per Repository (Worktrees) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Code session in any linked git worktree uses the repository's one harness-memory store, records the same repository-relative refs as the main checkout, and the `hm` CLI stops forking stores inside worktrees — shipped as `0.6.0-rc.5` on branch `fix/worktree-rc5`.

**Architecture:** A resolver in `src/core/workspace.ts` reads git's own pointer files (`.git`, `commondir`, `worktrees/*/gitdir`; never a subprocess) and answers "which store, which checkout" for the hooks and for the CLI. A `PathContext` (store root plus a prefix table, built per hook call from a small cached worktree list) makes tool paths canonical before targets and refs are derived. Four defects that parallel sessions make frequent (import under a busy worker, the hook's idle sweep, agent-blind turn state, the worker's environment) are fixed where they live. No schema migration, no new command, no new flag.

**Tech Stack:** TypeScript (strict, ESM), Node ≥ 20, vitest, sql.js, tsup; Claude Code hooks (`PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `SessionStart`, `Stop`).

**Spec:** `docs/redesign/worktree-0.6.0-rc.5.md` (design, 2026-12-14; §13 lists its review calls). Its predecessors (`full-autonomy-0.6.0-rc.2.md`, `full-autonomy-0.6.0-rc.3.md`, `precision-0.6.0-rc.4.md`) and their invariants stand. Section numbers below (§1.2, §2.4, …) are the spec's.

## Global Constraints

- Node ≥ 20; CI matrix ubuntu node 20 / 24, macos, windows + `package:verify`. After every task `npm test` (`vitest run --config vitest.config.ts`), `npm run typecheck` and `npm run build` are green. `test/cli-dist-smoke.test.ts` and the spawned half of `test/ops-parallel-hooks.test.ts` only run when `dist/` exists, so build before the final test run of a task that touches the hook entry or the log format.
- Hooks (`dist/hook-bundle.js`; everything reachable from `src/hook.ts`) never import `src/db`, `src/memory`, `src/promotion` or `src/cli` (`test/hook-bundle-imports.test.ts`), spend zero model tokens, start no process other than the detached worker, and never run `git`. The resolver and everything it needs live in `src/core` and import only `node:` builtins and other `src/core` modules, with extensionless relative specifiers.
- Hook reads stay small files: snapshot, ledger tail, session state, config, and now git's pointer files (`.git`, `commondir`, `<common dir>/config`, `worktrees/*/gitdir`) and the worktree list cache. The one new hook write is that cache file. A hook never throws and never exits non-zero: every new file-system call is wrapped (`statSync(..., { throwIfNoEntry: false })`, reads in `try`).
- No schema migration (`TARGET_USER_VERSION` stays 24), no snapshot schema change, no new required config key, no new CLI command, no new CLI flag. Every new field is optional at the boundary: ledger lines, `hooks.log` lines, session state and queue files written by rc.1–rc.4 stay valid.
- Nothing changes outside linked worktrees: main checkouts, subdirectory sessions, non-git directories, submodules, bare layouts resolve exactly as at HEAD. A task that changes a result for one of them has a bug.
- Project scope writes nothing under `~/.claude`; `hm install --user` stays the one opt-in exception. The automatic path does not touch human rows; `deny` and `confirm` stay human-only. No account, no telemetry.
- Pre-tool p95 stays under 90 ms (`hm eval:latency`); `npm run package:verify` passes.
- Test fixtures that look like credentials or keys are assembled at runtime (GitHub push protection): never commit a key-shaped literal.
- No test may resolve to (and so write into) the developer's real `~/.harness-memory` or any store above its own temp tree. Setting `HARNESS_MEMORY_HOME` in a test stops the real user-level directory from being excluded, and a temp directory usually lives under the home directory, so the upward walk would reach it. Every test that sets `HARNESS_MEMORY_HOME` therefore puts a project store **above** the fake home inside its fixture (the walk ends there) and restores `process.env` in `finally`. No test asserts "no store found" while that variable is overridden. Tests that expect "no store" without the override rely on no ancestor of the OS temp directory holding a project store; that holds on CI and on the author's machine (checked 2026-12-14: the only ancestor that has a `.harness-memory` is the home directory, which is the user-level one the resolver excludes).
- Docs guard (`test/docs-cli-reference.test.ts`): every `--flag` a README attaches to an `hm` command must exist. The new README text only uses existing flags (`--root`, `--user`, `--purge`, `--hook-script`, `--host`).
- Pinned strings and counts that move, each in the task that moves it: the exact `hooks.log` lines in `test/hook-adapters.test.ts:149-151`, `test/hook-core.test.ts:848`, `test/cli-dist-smoke.test.ts:61` (Task 3); the scenario list and count in `test/eval-replay.test.ts:38-39,139` and the prose counts in `src/eval/replay/scenarios/index.ts:1`, `src/cli/commands/eval-replay.ts:3,21`, `README.md:420`, `README.ko.md:420` (16 → 18, Task 14); `test/cli-db.test.ts:63-68,112-124,160-187` (Task 12); `test/cli-install.test.ts:234-256` (Task 11). `COMMANDS` stays 35.
- The author's dogfood dump and logs are private project data: analysed locally only (Task 17), never copied into a fixture, a commit or an external service. Only counts leave the machine.
- Commits: conventional prefix + `(0.6.0-rc.5)` in the subject; every commit message ends with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Never push, merge or publish from this plan: those are the author's explicit calls.
- Order: tasks execute in numeric order, 1 → 17; a task relies only on lower-numbered tasks. Line numbers are from HEAD `8f0cbb8` (code identical to `34b8a67` plus one test file); an earlier task may have moved them, so locate every edit by the quoted text or the symbol name.

## Decisions this plan makes where the spec is silent

The spec is the authority. These are the calls the plan had to make to turn it into code; each is small, and each is the author's to overrule in review. D14 is the one place the plan departs from the spec's wording, and D20 the one place it covers a §12 test by other means; both are marked.

| # | Decision | Why |
|---|---|---|
| D1 | The spec's `resolve(cwd)` is `resolveWorkspace(cwd): Workspace`. | `paths.ts` imports `resolve` from `node:path` and `src/core/index.ts` re-exports everything. |
| D2 | `mainCheckoutOf(C)` is null when `basename(C) !== ".git"` **or** `<C>/config` contains `bare = true`. | §7 says bare layouts have no main checkout; a bare repository cloned into a directory named `.git` (a common container layout) would otherwise count as one. One more small read, linked worktrees only. |
| D3 | "Real path" is `realpathSync.native`, falling back to `realpathSync`, then to `resolve`. Path identity (`pathKey`) is the real path with forward slashes, lower-cased on win32. | The native call resolves symlinks, 8.3 short names and case on Windows; the fallbacks keep non-existent paths (tests, a removed worktree) working. |
| D4 | `ws` is the worktree's label whenever the session's cwd is inside a linked worktree, whatever the origin (also a fork or a bare layout); otherwise `ws=-`. The ledger `prompt` line and a parsed log entry carry `ws` only for a worktree. | §6 defines only "main checkout" versus a worktree; the label says where the line came from, not which store it went to. |
| D5 | Label: base name of the worktree root, each whitespace character and `=` replaced by `_`, cut to 40 characters; an empty result or `-` becomes `_`. | `ws=-` must keep meaning "not a worktree", and the field must stay one token. |
| D6 | A path-tool target that stays absolute (a checkout root itself, or a path outside the store) is written in its rewritten spelling: `<worktree root>` becomes `<main checkout>`. | §2.3 makes the path-tool target and its `input_digest` canonical; "stays absolute as today" (§2.4) is about not becoming a ref. |
| D7 | `pathTargetRef` applies exactly the filters §2.4 names (absolute: no ref; a `..` segment; glob tail cut; over 256 characters; changed by credential redaction) plus "contains a letter or digit". It does not apply the free-text heuristics (path-like test, `$`, `:line` suffix). | The ref is the target itself. `Makefile` and `app/routes/$id.tsx` become refs; they are real file paths. **As executed:** after the final review `pathTargetRef` also applies the existing `hasForeignColon` filter (controller ruling): a target with a colon other than a drive letter's (`https://example.com/x/y.ts`, `host:path`) has no ref, exactly as in rc.4; `src/a.ts` and `app/(auth)/[id]/page.tsx` keep theirs. The path families are one exported constant (`PATH_TOOL_FAMILIES`), shared with the signature audit. |
| D8 | The worktree cache is never garbage-collected (one small file per common directory that ever used the store). `hm doctor` and `hm memory:why` list worktrees directly and neither read nor write the cache. | A read-only CLI command should not write hook state; GC would move `test/consolidate.test.ts:1556` for no user-visible gain. |
| D9 | `agentId` is a **required** option of `deriveTailState` and a required field of `DetectCorrectionInput`. Every `TailState` field is per agent, including `pendingFailures` (so `resolution_of` is per agent). | The compiler then lists every caller; a forgotten one would silently evaluate the main thread. |
| D10 | The Claude binary hint is added to the worker's spawn environment only (`workerEnv()`), without an existence check. | `resolveClaudeBinary` already ignores a path that does not exist; the embedding helper and the nested `claude -p` do not need the hint. |
| D11 | `hm import` on a busy lock: first try waits 5 s (`WORKER_LOCK_WAIT_MS`), then one note on stderr and one retry that waits the remaining 55 s; still busy: exit `75` (`EXIT_CODES.lock_busy`). Tests shorten both waits through `CliSeams.workerLockWaitMs`. | §4.1 says "retries for up to 60 s, saying so" and "exits non-zero"; 75 is the code the CLI already documents for a busy lock. |
| D12 | The stderr notice and the JSON `workspace` field are keyed off the **cwd** (also with `--root`), and the field is added centrally by the printer to every object result. With no store anywhere and a main checkout (`origin: "none"`), the CLI's root is the main checkout. `--db <dir>/.harness-memory/<file>` counts as `--root <dir>` for the install refusal. | §3: "every command run from a linked worktree"; one place instead of 35 report types. |
| D13 | No `hm install --dry-run` flag is added. | §3 lists it among commands that work without a database, but the flag does not exist; the list is `hm doctor`, `hm status`, `hm uninstall` and the `eval:*` commands. |
| D14 | **Overrides §5, for the author to accept or reject.** §5 says `hooks.worktree_reach` "warns" on a Windows project-scope install, with no condition. The plan makes it `warn` only when the repository has at least one linked worktree (or the current checkout is one) and `info` otherwise. To follow §5 to the letter, drop the condition in Task 13 (one line, one test row). | A permanent warning about worktrees on a Windows machine that has none would make `hm doctor` never clean. |
| D15 | `hm uninstall` without `--root` is refused in every linked worktree that has a main checkout, whatever the origin. | One rule to explain; the two printed commands cover every case. |
| D16 | The "stale cache, 25 worktrees" latency check is an in-process `main()` test in `test/hook-latency.test.ts` (median of 21 runs ≤ 45 ms, override `HM_WORKTREE_LATENCY_BUDGET_MS`). | It runs in the blocking `npm test` on all four CI entries; the spawned gate stays as it is. 45 ms leaves half of the 90 ms gate for process start. **As executed:** the wall-clock test moved to `test/worktree-latency.test.ts`, run alone by `npm run test:latency` (45 ms default, CI 180 on the informational step), because inside the parallel `npm test` the median was 3 to 4 times its value alone; the blocking guard in `npm test` is `test/worktree-cost.test.ts`, which pins the file-system call count (5 with a fresh cache, 6 plus 7 per worktree with a stale one); the listing no longer reads each worktree's `commondir`. After the final review the per-call path of a worktree session is covered too: the hook-level case in `test/worktree-cost.test.ts` (`resolveWorkspace` then `buildPathContext`, a pinned count equal for 25 and 50 worktrees; the common directory's real path is looked up once, so a fresh cache now costs 3 calls) and the spawned main-checkout vs linked-worktree median difference in `test/worktree-latency.test.ts` (`HM_WORKTREE_SPAWN_DELTA_BUDGET_MS`, default 15 ms). |
| D17 | "The running `hm` package lives inside the worktree" is tested on the effective hook script path, for origins `repository`, `fork` and `none`; only the `--hook-script` flag overrides it (the test seam counts as the default). | The script path is what gets registered for every checkout. |
| D18 | The replay scenarios are `s17` (two checkouts) and `s18` (two agents and a blocking rule); the harness gains `addWorktree`, `useCheckout` (a session's stdin cwd) and `ToolCallInput.agentId`. | `test/eval-replay.test.ts:41-43` needs a ledger fixture per scenario id, so each scenario opens with a recorded main-thread turn. |
| D19 | The hook gets its own `sessionMoved` in `src/adapters/session-state.ts`; `src/dream/consolidate.ts` keeps its private one. | `src/dream` imports nothing from `src/adapters` today, and the two read state files differently (null versus throw). |
| D20 | §12's "a rule learned in the main checkout fires in the worktree, and the reverse" is covered without running the extraction worker in the real-`git` test: Task 15 proves both checkouts produce the same ref and that one seeded rule fires in both; replay scenario `s17` (Task 14) runs the hooks in both directions against one store. | Learning needs a model provider; the fake-provider path is already covered by `test/worker-pipeline.test.ts`, and what worktrees add is only "same store, same ref". |

## Review Focus

Input classes the spec implies that no task's tests exercised before this list was written. Each line names the owning task, which carries the pinned test.

1. **A `.git` file that is not a clean pointer**: empty, binary, `gitdir:` to a directory that is gone, a `commondir` whose target is gone, CRLF line endings, a UTF-8 BOM. The resolver must not throw; a broken pointer means "not a linked worktree" and today's walk applies; CRLF and BOM pointers resolve normally (Task 1).
2. **A session whose cwd no longer exists** (the worktree was removed while the session lived, or a deeper directory was deleted): the hook resolves through the ancestors that still exist, then falls back to the process cwd, prints exactly one JSON object and never throws (Task 2).
3. **A worktree whose base name cannot be a label**: `-`, an empty base name (a drive root), whitespace, `=`, more than 40 characters, Hangul. The log line keeps exactly one `ws=` token, never `ws=-` for a worktree, and the status stays the last field (Task 3).
4. **A worktree cache file that cannot be trusted**: truncated JSON, another `v`, another repository's `common_dir`, entries of the wrong shape, a state directory that cannot be written, several hooks rebuilding it at once. The hook rebuilds or goes on without the cache; a reader never sees a partial file (Task 4; the concurrent case in Task 15).
5. **Paths that only look like they are under a worktree root**: `/repo-x2/src/a.ts` beside worktree `/repo-x`, `C:\Repo-X` against `c:/repo-x`, the Git Bash form `/c/repo-x/…`, the worktree root itself, a trailing slash. Only real descendants are rewritten, case-insensitively only with a drive letter (Task 5).

## File structure

The table lists where each new responsibility lives. Files a task only touches to pass a type or a re-export through (`src/core/hook-types.ts`, `src/core/ledger-types.ts`, `src/core/index.ts`, `src/activation/index.ts`, `src/activation/before-tool.ts`, `src/cli/lib/args.ts`, `src/eval/replay/harness.ts`, `src/eval/replay/scenarios/{s17,s18,index}.ts`, `src/cli/commands/eval-replay.ts`) are named in the owning task's **Files** block.

| File | Responsibility after this plan |
|---|---|
| `src/core/paths.ts` | store paths (unchanged), `nearestStore`, real-path identity (`realPath`, `pathKey`, `isUserLevelDir`), `repoHash` on the real path, `worktreeCacheFile` |
| `src/core/workspace.ts` (new) | git pointer parsing, `resolveWorkspace`, `repositoryOf`, `workspaceLabel`, the worktree list and its cache, `buildPathContext` |
| `src/activation/tool-vocabulary.ts` | pure path logic: `canonicalizePath`, `relativizeToRoot` / `extractScopeRefs` over a `RootSpec`, `pathTargetRef`, `pickTarget` |
| `src/hook.ts` | resolves the workspace (stdin cwd, then process cwd), passes it to the runtime, stamps `ws` on all three log sites |
| `src/adapters/hook-core.ts` | `HookRuntime.workspace`, canonical `pickedTarget`, per-agent tail state, guarded idle sweep, `ws` on the prompt line |
| `src/adapters/session-state.ts` | hook-side `sessionMoved` |
| `src/dream/ledger.ts` | `sameAgent`, per-agent `deriveTailState` / `detectCorrection` |
| `src/core/process.ts`, `src/activation/snapshot-reader.ts` | `workerEnv()` and its use in the worker spawn |
| `src/dream/worker.ts` | `WorkerOptions.onLocked`; a cached `missing` probe no longer stops a worker that has a provider |
| `src/cli/lib/paths.ts`, `src/cli/context.ts`, `src/cli/main.ts`, `src/cli/lib/output.ts` | `resolveCliWorkspace`, `ctx.workspace`, the stderr notice, the JSON `workspace` field |
| `src/cli/commands/{install,uninstall,db-migrate,snapshot-rebuild,status,doctor,import,memory-why,trace}.ts`, `src/cli/lib/{db-access,store,diagnostics,signature-audit,hooks-log,worker-run}.ts` | the CLI behaviour of §3, §4.1, §5, §6 |
| `src/eval/replay/worktree-fixture.ts` (new), `test/helpers/worktree-fixture.ts` (new) | one writer of fake linked-worktree trees, shared by the replay scenarios and the tests |
| `test/workspace.test.ts`, `test/workspace-paths.test.ts`, `test/cli-worktree.test.ts`, `test/workspace-git.test.ts` (new) | resolver matrix; worktree list, cache and path context; CLI in a worktree; real `git worktree` |

## Task map

| Task | Group | Delivers | Spec |
|---|---|---|---|
| 1 | A store | resolver: `readGitPointer`, `resolveWorkspace`, `repositoryOf`, `nearestStore`, real-path identity, `repoHash`; fixture writer | §1.1, §1.2, §1.3 |
| 2 | A store | the hook resolves through the workspace (stdin cwd, then process cwd); `HookRuntime.workspace` | §1.2, §11 |
| 3 | A store | `workspaceLabel`; `ws=` in `hooks.log`; `ws` on the prompt line; parser; `hm trace` | §6 |
| 4 | B refs | worktree list, cache, `buildPathContext` | §2.1, §2.2 |
| 5 | B refs | canonical targets and refs (`canonicalizePath`, `pathTargetRef`, `pickTarget`), hook, `hm memory:why --tool`, signature audit | §2.1, §2.3, §2.4 |
| 6 | C parallel | per-agent turn state | §4.3 |
| 7 | C parallel | the hook's idle sweep re-checks before it writes | §4.2 |
| 8 | C parallel | `workerEnv()`; cached `missing` probe | §4.4 |
| 9 | C parallel | `hm import` prepares under the worker's lock, retries, reports a busy lock honestly | §4.1 |
| 10 | D CLI | `resolveCliWorkspace`, `ctx.workspace`, notice, JSON field, `hm status`, `hm import` default file | §3 |
| 11 | D CLI | `hm install` / `hm uninstall` in a linked worktree | §3 |
| 12 | D CLI | only `hm install` creates a database | §3 |
| 13 | D CLI | doctor: `store.workspace`, `store.worktree_local`, `hooks.worktree_reach`, `scope.worktree_prefixed` | §2.5, §3, §5 |
| 14 | E verify | replay scenarios `s17`, `s18`; harness options | §12 |
| 15 | E verify | real `git worktree` integration, concurrent cache rebuild, latency with 25 worktrees | §12 |
| 16 | F release | README / README.ko / CHANGELOG / upgrade note / spec; version `0.6.0-rc.5` | §10, §12 |
| 17 | F release | dogfood measurement on a copy of the author's dump: local only, counts only | §9 |

## Shared test fixtures (created in Task 1, used by Tasks 1–5, 10–15)

A linked worktree is three small files; no test in Tasks 1–14 runs `git`.

```
<main>/.git/                                   directory (the common directory C)
<main>/.git/worktrees/<name>/commondir         "../..\n"
<main>/.git/worktrees/<name>/gitdir            "<worktree>/.git\n"
<worktree>/.git                                file: "gitdir: <main>/.git/worktrees/<name>\n"
```

```ts
// src/eval/replay/worktree-fixture.ts  (shipped with the eval tooling; no dependency outside node:fs / node:path)
/** Writes the three pointer files above (creating directories, including <main>/.git) and returns `worktree`. */
export function writeLinkedWorktree(main: string, worktree: string, name: string = basename(worktree)): string;

// test/helpers/worktree-fixture.ts
export { writeLinkedWorktree } from "../../src/eval/replay/worktree-fixture";
export interface RepoFixture { base: string; main: string; cleanup(): void }
/**
 * base = realpathSync.native(mkdtempSync(join(tmpdir(), "hm-wt-"))); main = <base>/repo with an empty .git/ directory.
 * The native call expands 8.3 short names on Windows runners, so the fixture's spelling equals `realPath` (D3).
 */
export function createRepoFixture(): RepoFixture;
/** mkdir -p <root>/.harness-memory; returns root. */
export function addStore(root: string): string;
/** Builds one row of the Task 1 resolver matrix in a fresh createRepoFixture() and returns it (Tasks 1 and 4). */
export function buildRow(row: number): RepoFixture;
```

---

### Task 1: The resolver

**Files:**
- Create: `src/core/workspace.ts`, `src/eval/replay/worktree-fixture.ts`, `test/helpers/worktree-fixture.ts`, `test/workspace.test.ts`
- Modify: `src/core/paths.ts` — imports (`:10-12`), `findProjectRoot` / `findInstalledRoot` / `findAncestorContaining` (`:135-157`), `repoHash` (`:165-169`)
- Modify: `src/core/index.ts` — add `export * from "./workspace";` after the `./paths` line (`:9`)
- Modify: `src/cli/lib/paths.ts` — `resolveGitDirPointer` (`:195-220`) becomes a wrapper
- Stay green (no edit): `test/cli-paths.test.ts:33-68`, `test/embed-helper.test.ts:188-249` (calls `repoHash` on paths that do not exist), `test/hook-bundle-imports.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:

```ts
// src/core/paths.ts
export function realPath(path: string): string;            // D3; never throws
export function pathKey(path: string): string;             // realPath(path), "\" → "/", no trailing "/", lower-cased when process.platform === "win32"
export function nearestStore(cwd: string): string | null;  // nearest ancestor of resolve(cwd), inclusive, whose `.harness-memory` is a directory and not the user-level one
export function isUserLevelDir(dir: string): boolean;      // pathKey(dir) === pathKey(userHarnessDir())
export function findInstalledRoot(cwd: string): string | null;   // kept: now `nearestStore(cwd)`
export function repoHash(root: string): string;            // sha1(pathKey(root)).slice(0, 16)

// src/core/workspace.ts
export type StoreOrigin = "direct" | "nested" | "repository" | "fork" | "outside" | "none";
export interface Workspace {
  /** resolve(cwd): the directory this was resolved from. */
  cwd: string;
  origin: StoreOrigin;
  /** Store root (the directory that contains `.harness-memory`), or null. */
  store: string | null;
  /** Root of the linked worktree that contains cwd, or null. */
  worktree: string | null;
  /** Main checkout of that worktree; null when not linked or when the repository has none (bare, separate git dir). */
  main: string | null;
  /** The worktree's common git directory; set whenever `worktree` is. */
  commonDir: string | null;
}
export interface GitPointer { gitDir: string; commonDir: string | null }
export function readGitPointer(dir: string): GitPointer | null;
export function mainCheckoutOf(commonDir: string): string | null;
export function findLinkedWorktree(cwd: string): { root: string; commonDir: string } | null;
export function resolveWorkspace(cwd: string): Workspace;
/** The repository whose worktree list applies to this session (§2.1): null for fork, nested, outside, none and bare layouts. */
export function repositoryOf(workspace: Workspace): { main: string; commonDir: string } | null;
```

- [ ] **Step 1: Write the fixture writer and its helper**

Create `src/eval/replay/worktree-fixture.ts` and `test/helpers/worktree-fixture.ts` exactly as specified under "Shared test fixtures" (`buildRow` gets its rows in Step 2). `writeLinkedWorktree` writes absolute paths as given (no normalisation) so a test controls the spelling.

- [ ] **Step 2: Write the failing resolver matrix**

Create `test/workspace.test.ts`. One `test.each` over the rows below; each row builds its tree under a fresh `createRepoFixture()` (`b` = `fixture.base`, `m` = `fixture.main`), calls `resolveWorkspace(cwd)` and compares `{ origin, store, worktree, main }` with `toEqual`. `wt(path)` means `writeLinkedWorktree(m, path)`; directories named in `cwd` are created with `mkdirSync(..., { recursive: true })`.

Write the trees as one exported helper in `test/helpers/worktree-fixture.ts`, `buildRow(row: number): RepoFixture` (a `switch` over the Tree column), so the tests after the matrix, and Task 4, can ask for "the row 4 tree". Rows contradict each other (row 4 has a repository store, row 12 must not), so **every test builds exactly one row in its own fixture** and calls `cleanup()` in `finally`; no test builds two rows under one `base`.

| # | Tree | cwd | origin | store | worktree | main |
|---|---|---|---|---|---|---|
| 1 | `addStore(m)` | `m/src` | direct | `m` | null | null |
| 2 | nothing | `b/plain` | direct | null | null | null |
| 3 | `addStore(m)`, `wt(m/.claude/worktrees/n)` | `m/.claude/worktrees/n/src` | repository | `m` | `m/.claude/worktrees/n` | `m` |
| 4 | `addStore(m)`, `wt(b/repo-n)` | `b/repo-n` | repository | `m` | `b/repo-n` | `m` |
| 5 | main at `b/p/repo`, `addStore(b/p)`, worktree `b/elsewhere/wt` | `b/elsewhere/wt/src` | repository | `b/p` | `b/elsewhere/wt` | `b/p/repo` |
| 6 | `addStore(m/pkg)`, `wt(b/repo-n)` | `b/repo-n/pkg/src` | repository | `m/pkg` | `b/repo-n` | `m` |
| 7 | as 6 | `b/repo-n` | none | null | `b/repo-n` | `m` |
| 8 | `addStore(m)`, `wt(b/repo-n)`, submodule pointer `b/repo-n/sub/.git` → an existing directory without `commondir` | `b/repo-n/sub` | repository | `m` | `b/repo-n` | `m` |
| 9 | `addStore(m)`, `wt(b/repo-n)`, nested clone `b/repo-n/vendor/c/.git/` (directory) | `b/repo-n/vendor/c` | repository | `m` | `b/repo-n` | `m` |
| 10 | `addStore(m)`, `wt(b/repo-n)`, `addStore(b/repo-n/tools/x)` | `b/repo-n/tools/x` | nested | `b/repo-n/tools/x` | `b/repo-n` | `m` |
| 11 | `addStore(m)`, `wt(b/repo-n)`, `addStore(b/repo-n)` | `b/repo-n` | repository | `m` | `b/repo-n` | `m` |
| 12 | `wt(b/repo-n)`, `addStore(b/repo-n)` (no repository store) | `b/repo-n/src` | fork | `b/repo-n` | `b/repo-n` | `m` |
| 13 | `wt(b/q/wt)`, `addStore(b/q)` | `b/q/wt` | outside | `b/q` | `b/q/wt` | `m` |
| 14 | `wt(b/repo-n)` | `b/repo-n` | none | null | `b/repo-n` | `m` |
| 15 | bare: common directory `b/bare.git` (pointer files written by hand under `b/bare.git/worktrees/bw`), `addStore(b/bw)` | `b/bw` | direct | `b/bw` | `b/bw` | null |
| 16 | bare container (D2): `b/c/.git/config` = `"[core]\n\tbare = true\n"`, `writeLinkedWorktree(b/c, b/c/main)`, `addStore(b/c/main)` | `b/c/main` | direct | `b/c/main` | `b/c/main` | null |
| 17 | outer repo `b/outer` with `addStore`, `writeLinkedWorktree(b/outer, b/outer-wt)`, inner clone `b/outer-wt/inner/.git/`, `writeLinkedWorktree(b/outer-wt/inner, b/inner-wt)` | `b/inner-wt` | repository | `b/outer` | `b/inner-wt` | `b/outer-wt/inner` |
| 18 | row 5 with the worktree inside the parent folder: main at `b/p/repo`, `addStore(b/p)`, `writeLinkedWorktree(b/p/repo, b/p/wt)` | `b/p/wt/src` | repository | `b/p` | `b/p/wt` | `b/p/repo` |
| 19 | `git init --separate-git-dir`: `b/sep/.git` is a file `"gitdir: <b>/sep.git\n"`, `b/sep.git/` is a directory with no `commondir`, `addStore(b/sep)` | `b/sep/src` | direct | `b/sep` | null | null |
| 20 | a worktree of a submodule: common directory `b/super/.git/modules/sub` (pointer files written by hand under `b/super/.git/modules/sub/worktrees/sw`: `commondir` = `"../..\n"`, `gitdir` = `"<b>/sub-wt/.git\n"`; `b/sub-wt/.git` = `"gitdir: <b>/super/.git/modules/sub/worktrees/sw\n"`), `addStore(b/super)`, no store in `b/sub-wt` | `b/sub-wt` | direct | null | `b/sub-wt` | null |

Rows 15, 16 and 20 are §7's "no main checkout" cases: the common directory is not named `.git` (or is bare), so nothing is adopted and today's walk decides. Row 20 also shows that the super-project's store is not adopted.

Further tests in the same file:

```ts
test("commonDir is set whenever worktree is, and cwd is the resolved input", () => {
  // buildRow(4); sibling = join(b, "repo-n")
  const ws = resolveWorkspace(join(sibling, "."));
  expect(ws.commonDir).toBe(join(m, ".git"));
  expect(ws.cwd).toBe(sibling);
});

// The three tests below share one tree, built in a fresh createRepoFixture():
//   outer = addStore(join(b, "outer"));  home = join(outer, "home");
//   mkdirSync(join(home, ".harness-memory"), { recursive: true });  mkdirSync(join(home, "proj"));
// The project store ABOVE the fake home is what keeps the walk inside the fixture (Global Constraints):
// "skipped" is asserted as "the walk went on to `outer`", never as "nothing was found".
// Each test saves process.env.HARNESS_MEMORY_HOME and restores it (or deletes it) in finally.
test("the user-level directory is never a store, however it is spelled", () => {
  // HARNESS_MEMORY_HOME = join(home, ".harness-memory")
  expect(nearestStore(join(home, "proj"))).toBe(outer);
  expect(nearestStore(home)).toBe(outer);
  expect(resolveWorkspace(join(home, "proj"))).toMatchObject({ origin: "direct", store: outer, worktree: null });
  expect(isUserLevelDir(join(home, ".harness-memory"))).toBe(true);
  expect(isUserLevelDir(join(outer, ".harness-memory"))).toBe(false);
});
test.runIf(process.platform === "win32")("… also in another case on Windows", () => {
  // HARNESS_MEMORY_HOME = join(home, ".harness-memory").toUpperCase()
  expect(nearestStore(join(home, "proj"))).toBe(outer);
});
test.skipIf(process.platform === "win32")("… also through a symlink", () => {
  // symlinkSync(home, join(outer, "link")); HARNESS_MEMORY_HOME names the real directory, join(home, ".harness-memory")
  expect(nearestStore(join(outer, "link", "proj"))).toBe(outer);
});

// Review Focus 1
test.each([
  ["empty file", ""],
  ["binary", "\u0000\u0001\u0002gitdir"],
  ["gitdir to a missing directory", "gitdir: /definitely/not/here\n"],
])("a .git file that is not a pointer (%s) is not a linked worktree", (_name, content) => {
  // addStore(b/x); write b/x/.git = content
  expect(readGitPointer(join(b, "x"))).toBeNull();
  expect(resolveWorkspace(join(b, "x"))).toMatchObject({ origin: "direct", store: join(b, "x"), worktree: null });
});
test("a commondir whose target is gone is not a linked worktree", () => {
  // buildRow(4), then overwrite <m>/.git/worktrees/repo-n/commondir with "../../gone\n"; addStore(sibling) so the
  // walk ends inside the fixture
  expect(readGitPointer(sibling)).toMatchObject({ commonDir: null });
  expect(resolveWorkspace(sibling)).toMatchObject({ origin: "direct", store: sibling, worktree: null });
});
test("CRLF line endings and a BOM in the pointer files still resolve", () => {
  // buildRow(4), then rewrite <sibling>/.git as "\uFEFFgitdir: <entry>\r\n" and commondir as "../..\r\n"
  expect(resolveWorkspace(sibling)).toMatchObject({ origin: "repository", store: m });
});
test("a cwd that does not exist resolves through its existing ancestors and never throws", () => {
  // buildRow(4)
  expect(resolveWorkspace(join(sibling, "gone", "deeper"))).toMatchObject({ origin: "repository", store: m });
});

type Repo = { main: string; commonDir: string } | null;
test.each<[string, number, (f: RepoFixture) => string, (f: RepoFixture) => Repo]>([
  ["a linked worktree belongs to its repository", 4, (f) => join(f.base, "repo-n"), (f) => ({ main: f.main, commonDir: join(f.main, ".git") })],
  ["a main checkout is its own repository", 1, (f) => join(f.main, "src"), (f) => ({ main: f.main, commonDir: join(f.main, ".git") })],
  ["a fork has none", 12, (f) => join(f.base, "repo-n", "src"), () => null],
  ["a nested store has none", 10, (f) => join(f.base, "repo-n", "tools", "x"), () => null],
  ["a store outside the repository has none", 13, (f) => join(f.base, "q", "wt"), () => null],
  ["a bare layout has none", 15, (f) => join(f.base, "bw"), () => null],
])("repositoryOf: %s (row %i)", (_name, row, cwd, expected) => {
  const f = buildRow(row);
  try {
    expect(repositoryOf(resolveWorkspace(cwd(f)))).toEqual(expected(f));
  } finally {
    f.cleanup();
  }
});
// A plain directory (row 2) is not asserted here: its answer depends on whether some ancestor of the temp directory
// happens to be a git checkout, which a test cannot control.

test.skipIf(process.platform === "win32")("repoHash is the same through a symlink", () => {
  // symlinkSync(m, join(b, "alias"))
  expect(repoHash(join(b, "alias"))).toBe(repoHash(m));
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run test/workspace.test.ts`
Expected: FAIL (cannot resolve `../src/core/workspace` / `nearestStore` is not exported).

- [ ] **Step 4: Implement the identity helpers and `nearestStore` in `src/core/paths.ts`**

`realPath` and `pathKey` as declared (D3). `nearestStore` replaces the private `findAncestorContaining` for the store walk: per level one `statSync(join(dir, HARNESS_DIR_NAME), { throwIfNoEntry: false })` inside `try` (an error counts as absent), a hit requires `isDirectory()` and `!isUserLevelDir(candidate)`. `findInstalledRoot(cwd)` returns `nearestStore(cwd)`. `findProjectRoot` keeps its behaviour: `nearestStore(start) ?? <nearest ancestor containing ".git", as today> ?? start`. `repoHash(root)` becomes `sha1(pathKey(root))` (for a path that does not exist `pathKey` is today's normalisation, so the hashes the embedding tests pin do not change).

- [ ] **Step 5: Implement `src/core/workspace.ts`**

`readGitPointer(dir)`: read `<dir>/.git` as UTF-8 (null when it is not a regular file or cannot be read); strip a leading BOM; match `/^gitdir:[ \t]*(.+?)[ \t\r]*$/m`; `gitDir = resolve(dir, match)` must be a directory, else null. `commonDir`: when `<gitDir>/commondir` exists and its trimmed text is not empty and `resolve(gitDir, text)` is a directory, that directory; otherwise null.

`mainCheckoutOf(commonDir)`: D2 (`/^\s*bare\s*=\s*true\s*$/im` over `<commonDir>/config`; a missing or unreadable config is "not bare").

`findLinkedWorktree(cwd)`: walk up from `resolve(cwd)`; at each directory one `statSync(join(dir, ".git"), { throwIfNoEntry: false })` in `try`; when it is a file and `readGitPointer(dir)?.commonDir` is not null, return `{ root: dir, commonDir }`; every other `.git` entry (a directory, a submodule pointer, a broken pointer) is skipped and the walk goes on to the file-system root.

`resolveWorkspace` is the spec's §1.2 with a depth guard:

```
resolveWorkspace(cwd, depth = 0):
  start  = resolve(cwd)
  linked = depth < 4 ? findLinkedWorktree(start) : null
  N      = nearestStore(start)
  if linked == null:  return { cwd: start, origin: "direct", store: N, worktree: null, main: null, commonDir: null }
  L = linked.root;  C = linked.commonDir;  M = mainCheckoutOf(C)
  base = { cwd: start, worktree: L, main: M, commonDir: C }
  if M == null:                          return { ...base, origin: "direct", store: N }
  if N != null and N.length > L.length:  return { ...base, origin: "nested", store: N }      # N and L are both ancestors of start, same spelling
  S = resolveWorkspace(join(M, relative(L, start)), depth + 1).store
  if S != null:                          return { ...base, origin: "repository", store: S }
  if N == L:                             return { ...base, origin: "fork", store: N }
  if N != null:                          return { ...base, origin: "outside", store: N }
  return { ...base, origin: "none", store: null }
```

`repositoryOf(ws)`: for `origin === "repository"`, `{ main: ws.main, commonDir: ws.commonDir }`; for `origin === "direct"` with `ws.worktree === null`, the nearest ancestor of `ws.cwd` (inclusive) whose `.git` is a **directory**, as `{ main: dir, commonDir: join(dir, ".git") }`, or null when there is none; null for everything else.

Nothing in this file may throw: every `statSync` / `readFileSync` / `readdirSync` sits in a `try` that turns an error into "absent".

- [ ] **Step 6: Make `resolveGitDirPointer` a wrapper**

In `src/cli/lib/paths.ts`, keep the signature `resolveGitDirPointer(root: string, pointerFile: string): string | null` (both callers pass `<root>/.git`) and implement it as `const pointer = readGitPointer(root); return pointer === null ? null : (pointer.commonDir ?? pointer.gitDir);`. Delete the parsing it replaced.

- [ ] **Step 7: Run the tests**

Run: `npx vitest run test/workspace.test.ts test/cli-paths.test.ts test/embed-helper.test.ts test/hook-bundle-imports.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm test`
Expected: PASS (nothing calls the resolver yet).

- [ ] **Step 8: Commit**

```bash
git add src/core/paths.ts src/core/workspace.ts src/core/index.ts src/cli/lib/paths.ts src/eval/replay/worktree-fixture.ts test/helpers/worktree-fixture.ts test/workspace.test.ts
git commit -m "feat(core): resolve one store per repository through git's worktree pointers (0.6.0-rc.5)"
```

---
### Task 2: The hook resolves through the workspace

**Files:**
- Modify: `src/hook.ts` — the `findInstalledRoot` import (`:15`), `isUserLevelRoot` (`:46-49`), the `installedRoot` closure (`:68-71`), the bad-stdin branch (`:90-91`), the root resolution and `createRuntime` call (`:99-105`)
- Modify: `src/adapters/hook-core.ts` — `HookRuntime` (`:75`), `createRuntime` (`:112-125`)
- Test: `test/hook-core.test.ts` — `describe("hook main (process wrapper)")` (`:811`)

**Interfaces:**
- Consumes: `resolveWorkspace`, `Workspace` (Task 1); `isUserLevelDir`, `resolvePaths` (`src/core/paths.ts`); `writeLinkedWorktree` (Task 1).
- Produces:

```ts
// src/adapters/hook-core.ts
export interface HookRuntime { /* existing fields */ workspace: Workspace | null }
export function createRuntime(
  paths: HarnessPaths,
  config: HarnessConfig,
  options: { clock?: () => string; spawnWorker?: SpawnWorkerFn | null; dense?: DenseClient | null; workspace?: Workspace | null } = {}
): HookRuntime;   // workspace defaults to null: every existing caller keeps today's behaviour
```

`src/hook.ts` keeps its exports. Inside `main` the closure becomes `locate(cwd: string): Workspace | null`: `resolveWorkspace(cwd)`, null when `store` is null or `isUserLevelDir(resolvePaths(store).dir)`.

- [ ] **Step 1: Write the failing tests**

Add to `describe("hook main (process wrapper)")`. `io(stdin, env)` is the file's existing helper; spread its `overrides` and replace `cwd` where the test needs another process cwd. Clean up sibling directories in `finally` (`rmSync(dir, { recursive: true, force: true })`).

```ts
test("a session in a sibling worktree uses the repository's store", async () => {
  const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
  const { printed, overrides } = io(writeStdin({ root: wt }, ".env", "SECRET=1", { cwd: wt }));
  const outcome = await main(["pre-tool"], { ...overrides, cwd: () => wt });
  expect(printed).toHaveLength(1);
  expect(outcome.result).not.toBeNull();
  expect(readFileSync(fixture.paths.hooksLog, "utf8").trim().split("\n")).toHaveLength(1);
  expect(existsSync(join(wt, ".harness-memory"))).toBe(false);
});

test("a session in a nested worktree uses the repository's store", async () => {
  const wt = writeLinkedWorktree(fixture.root, join(fixture.root, ".claude", "worktrees", "n"));
  const outcome = await main(["session-start"], { ...io(claudeStdin({ root: wt }, "SessionStart", { cwd: wt, source: "startup" })).overrides, cwd: () => wt });
  expect(outcome.result).not.toBeNull();
  expect(readdirSync(fixture.paths.ledgerDir).length).toBeGreaterThan(0);
});

test("a store at the worktree root is ignored while the repository has one", async () => {
  const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
  mkdirSync(join(wt, ".harness-memory"), { recursive: true });
  await main(["session-start"], { ...io(claudeStdin({ root: wt }, "SessionStart", { cwd: wt, source: "startup" })).overrides, cwd: () => wt });
  expect(readdirSync(join(wt, ".harness-memory"))).toEqual([]);
  expect(readFileSync(fixture.paths.hooksLog, "utf8")).toContain(" session-start ");
});

test("the process cwd is the fallback when stdin cwd has no store", async () => {
  const outcome = await main(["pre-tool"], io(bashStdin(fixture, "npm test", { cwd: `${fixture.root}-elsewhere` })).overrides);
  expect(outcome.result).not.toBeNull();
});

// Review Focus 2
test("a stdin cwd that no longer exists resolves through its ancestors, then falls back, and never throws", async () => {
  const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
  const deep = await main(["pre-tool"], { ...io(bashStdin(fixture, "npm test", { cwd: join(wt, "removed", "deeper") })).overrides, cwd: () => wt });
  expect(deep.result).not.toBeNull();
  const gone = io(bashStdin(fixture, "npm test", { cwd: join(`${fixture.root}-gone`, "x") }));
  const outcome = await main(["pre-tool"], gone.overrides);   // io.cwd() is fixture.root
  expect(gone.printed).toHaveLength(1);
  expect(outcome.result).not.toBeNull();
});

test("the user-level directory is not a project store, however it is spelled", async () => {
  // Hermetic (Global Constraints): the fake home sits INSIDE the fixture, below the fixture's own store.
  //   const home = join(fixture.root, "home");
  //   mkdirSync(join(home, ".harness-memory"), { recursive: true });  mkdirSync(join(home, "proj"));
  //   process.env.HARNESS_MEMORY_HOME = join(home, ".harness-memory"), upper-cased when process.platform === "win32";
  //   save the old value first and restore (or delete) it in finally
  const { printed, overrides } = io(bashStdin(fixture, "npm test", { cwd: join(home, "proj") }));
  const outcome = await main(["pre-tool"], overrides);
  expect(printed).toHaveLength(1);
  expect(outcome.result).not.toBeNull();                                      // the walk skipped `home` and reached fixture.root
  expect(readdirSync(join(home, ".harness-memory"))).toEqual([]);            // nothing was written into the user-level directory
  expect(readFileSync(fixture.paths.hooksLog, "utf8").trim().split("\n")).toHaveLength(1);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/hook-core.test.ts -t "hook main"`
Expected: FAIL for the sibling-worktree test, the ignored-local-store test and the first half of the removed-cwd test (they print `{}` with `result` null, or write into the worktree's own store); on Windows also the user-level test (HEAD compares the spelling case-sensitively, so files appear under `home/.harness-memory`). The nested-worktree test, the process-cwd fallback test and, on POSIX, the user-level test already pass at HEAD: they are regression guards for behaviour this task must keep.

- [ ] **Step 3: Add `workspace` to the runtime**

`HookRuntime.workspace` and the `createRuntime` option as declared; `createRuntime` stores `options.workspace ?? null`.

- [ ] **Step 4: Resolve through the workspace in `src/hook.ts`**

Replace `isUserLevelRoot` and `installedRoot` with `locate`. Bad-stdin branch: `const ws = locate(io.cwd()); if (ws !== null) paths = resolvePaths(ws.store!);`. Normal path: `const ws = locate(input.cwd) ?? locate(io.cwd()); if (ws === null) return { stdout: emit({}), result: null };`, then `paths = resolvePaths(ws.store!)` and `createRuntime(paths, config, { clock: io.clock, spawnWorker: io.spawnWorker, dense: io.dense, workspace: ws })`. The second resolution runs only when the first found no store. Remove the now unused `findInstalledRoot` / `userHarnessDir` imports.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run test/hook-core.test.ts test/ops-parallel-hooks.test.ts test/eval-replay.test.ts test/hook-bundle-imports.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm run build && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/hook.ts src/adapters/hook-core.ts test/hook-core.test.ts
git commit -m "feat(hook): worktree sessions use the repository's store (0.6.0-rc.5)"
```

---

### Task 3: Seeing which checkout a line came from (`ws`)

**Files:**
- Modify: `src/core/workspace.ts` — add `workspaceLabel`
- Modify: `src/core/hook-types.ts` — `HookRunSummary` (`:96`)
- Modify: `src/adapters/hook-io.ts` — `formatHookLogLine` and its doc comment (`:99-115`)
- Modify: `src/hook.ts` — `logFailure` (`:72-84`), the ok-path `io.appendLog` call (`:111`)
- Modify: `src/core/ledger-types.ts` — `PromptLine` (`:48`)
- Modify: `src/adapters/hook-core.ts` — the prompt line literal in `handlePrompt` (`:546-554`)
- Modify: `src/cli/lib/hooks-log.ts` — header comment (`:3`), `HookLogEntry` (`:11`), `parseHookLogLine` (`:27-56`)
- Modify: `src/cli/commands/trace.ts` — the prompt case of `describeLedgerLine` (`:45-46`)
- Test: `test/workspace.test.ts`, `test/hook-adapters.test.ts:145-165`, `test/hook-core.test.ts` (`:848` and new), `test/cli-dist-smoke.test.ts:61`, `test/cli-settings.test.ts:152-176`, `test/cli-pipeline.test.ts` (`describe` at `:297`), `test/helpers/ledger-fixture.ts:65` (`promptLine` accepts `ws`)

**Interfaces:**
- Consumes: `Workspace` (Task 1), `HookRuntime.workspace` (Task 2).
- Produces:

```ts
// src/core/workspace.ts
export const WORKSPACE_LABEL_MAX = 40;
/** D4, D5: null when `workspace` is null or not inside a linked worktree. */
export function workspaceLabel(workspace: Workspace | null): string | null;

// src/core/hook-types.ts
export interface HookRunSummary { /* existing fields */ ws?: string | null }
// src/core/ledger-types.ts
export interface PromptLine { /* existing fields */ ws?: string }
// src/cli/lib/hooks-log.ts
export interface HookLogEntry { /* existing fields */ ws?: string }   // present only when the line carries ws=<label> other than "-"
```

Log line format: `<ts> <event> tool= gen= activated= suppressed= decision= delivery= enforcement= dur=<n>ms ws=<label|-> <status>`.

- [ ] **Step 1: Write the failing tests**

`test/workspace.test.ts`:

```ts
// Review Focus 3
test.each([
  ["/x/repo-feat a=b", "repo-feat_a_b"],
  ["/x/" + "a".repeat(60), "a".repeat(40)],
  ["/x/-", "_"],
  ["/x/작업 트리", "작업_트리"],
])("workspaceLabel(%s) is %s", (worktree, label) => {
  expect(workspaceLabel({ cwd: worktree, origin: "repository", store: "/x/repo", worktree, main: "/x/repo", commonDir: "/x/repo/.git" })).toBe(label);
});
test("workspaceLabel: a drive or file-system root gives _, no worktree gives null", () => {
  const root = process.platform === "win32" ? "C:\\" : "/";
  expect(workspaceLabel({ cwd: root, origin: "fork", store: root, worktree: root, main: "/m", commonDir: "/m/.git" })).toBe("_");
  expect(workspaceLabel({ cwd: "/x", origin: "direct", store: "/x", worktree: null, main: null, commonDir: null })).toBeNull();
  expect(workspaceLabel(null)).toBeNull();
});
```

`test/hook-adapters.test.ts` (replace the pinned line at `:149-151`, add the second assertion):

```ts
expect(formatHookLogLine(summary, "2026-11-08T10:00:00.000Z")).toBe(
  "2026-11-08T10:00:00.000Z pre-tool tool=bash gen=42 activated=1 suppressed=17 decision=deny delivery=before enforcement=soft_deny dur=63ms ws=- ok"
);
expect(formatHookLogLine({ ...summary, ws: "feature-x" }, "2026-11-08T10:00:00.000Z")).toMatch(/ dur=63ms ws=feature-x ok$/);
```

`test/hook-core.test.ts`: change the regex at `:848` to end `… dur=\d+ms ws=- ok$/`, and add:

```ts
test("log lines and the prompt line name the worktree; the main checkout stays ws=- and has no ws on the prompt line", async () => {
  const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt x`);
  await main(["prompt"], { ...io(claudeStdin({ root: wt }, "UserPromptSubmit", { cwd: wt, prompt: "run the tests", prompt_id: "p1" })).overrides, cwd: () => wt });
  await main(["prompt"], io(claudeStdin(fixture, "UserPromptSubmit", { session_id: "other-session", prompt: "run the tests", prompt_id: "p2" })).overrides);
  const log = readFileSync(fixture.paths.hooksLog, "utf8").trim().split("\n");
  expect(log[0]).toMatch(new RegExp(` dur=\\d+ms ws=${basename(fixture.root)}-wt_x ok$`));
  expect(log[1]).toMatch(/ dur=\d+ms ws=- ok$/);
  const worktreePrompt = fixture.readLedger().find((line) => line.kind === "prompt");                 // the default fixture session
  const mainPrompt = fixture.readLedger("other-session").find((line) => line.kind === "prompt");
  expect(worktreePrompt).toMatchObject({ ws: `${basename(fixture.root)}-wt_x` });
  expect(mainPrompt).toBeDefined();
  expect(mainPrompt).not.toHaveProperty("ws");
});

test("bad stdin from a worktree is logged with its ws", async () => {
  const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
  await main(["pre-tool"], { ...io("not json").overrides, cwd: () => wt });
  expect(readFileSync(fixture.paths.hooksLog, "utf8")).toMatch(new RegExp(` ws=${basename(fixture.root)}-wt bad_stdin`));
});
```



`test/cli-dist-smoke.test.ts:61`: the regex ends `… dur=\d+ms ws=- ok$/`.

`test/cli-settings.test.ts` (in the `hooks.log` reader `describe`): the existing old-format assertions stay untouched; add:

```ts
test("a line with ws parses; an old line and a main-checkout line have no ws", () => {
  const line = "2026-11-08T10:00:00.000Z pre-tool tool=bash gen=42 activated=1 suppressed=17 decision=deny delivery=before enforcement=soft_deny dur=63ms ws=feature-x ok";
  expect(parseHookLogLine(line)).toMatchObject({ status: "ok", durationMs: 63, ws: "feature-x" });
  expect(parseHookLogLine(line.replace("ws=feature-x", "ws=-"))).not.toHaveProperty("ws");
  expect(parseHookLogLine(line.replace(" ws=feature-x", ""))).not.toHaveProperty("ws");
});
```

`test/cli-pipeline.test.ts` (in the `hm trace` `describe`): a ledger whose prompt line is `promptLine("run the tests", { ws: "wt1" })` → `stdout` contains `prompt [ws wt1]: run the tests`, and `--json` gives `lines[0].ws === "wt1"`. Extend `promptLine` in `test/helpers/ledger-fixture.ts` to pass `ws` through the way it passes `grant`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/workspace.test.ts test/hook-adapters.test.ts test/hook-core.test.ts test/cli-settings.test.ts test/cli-pipeline.test.ts`
Expected: FAIL (`workspaceLabel` is not exported; the log line has no `ws=`).

- [ ] **Step 3: Implement**

- `workspaceLabel` per D4 / D5: `basename(workspace.worktree)`, `/[\s=]/gu` → `_`, `Array.from(label).slice(0, WORKSPACE_LABEL_MAX).join("")`, then `""` or `"-"` → `"_"`.
- `formatHookLogLine`: insert `` `ws=${summary.ws ?? "-"}` `` between the `dur=` part and `summary.status`; update the sample in the doc comment.
- `src/hook.ts`: a `let ws: string | null = null;` beside `paths`, set to `workspaceLabel(…)` wherever `paths` is set (both branches); `logFailure` adds `ws` to its summary literal; the ok path logs `{ ...summarizeHookResult(result, Date.now() - started), ws }`.
- `handlePrompt`: add `...(label !== null ? { ws: label } : {})` to the prompt line, with `const label = workspaceLabel(runtime.workspace)`.
- `parseHookLogLine`: read `fields.get("ws")`; add `ws` to the entry only when it is defined and not `"-"`. Update the format comment at the top of the file.
- `describeLedgerLine`, prompt case: `prompt[ [correction]][ [remember]][ [ws <label>]]: <text>`.

- [ ] **Step 4: Run the tests**

Run: `npm run build && npx vitest run test/workspace.test.ts test/hook-adapters.test.ts test/hook-core.test.ts test/cli-dist-smoke.test.ts test/cli-settings.test.ts test/cli-pipeline.test.ts test/cli-doctor-status.test.ts test/eval-replay.test.ts`
Expected: PASS (old-format lines written by `test/cli-doctor-status.test.ts:69-70` and by the fake hook in `test/helpers/cli-run.ts:40` still parse).
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/workspace.ts src/core/hook-types.ts src/core/ledger-types.ts src/adapters/hook-io.ts src/adapters/hook-core.ts src/hook.ts src/cli/lib/hooks-log.ts src/cli/commands/trace.ts test/
git commit -m "feat(hook,cli): hooks.log and the prompt line say which worktree a line came from (0.6.0-rc.5)"
```

---

### Task 4: The worktree list, its cache, and the path context

**Files:**
- Modify: `src/core/workspace.ts` — add the list, the cache and `buildPathContext`
- Modify: `src/core/paths.ts` — add `worktreeCacheFile` beside `stateFile` (`:192`)
- Create: `test/workspace-paths.test.ts`
- Stay green (no edit): `test/consolidate.test.ts:1520-1570` (GC counts), `test/hook-core.test.ts` (the idle sweep ignores a non-session JSON in `state/`)

**Interfaces:**
- Consumes: `readGitPointer`, `repositoryOf`, `Workspace` (Task 1); `realPath`, `pathKey`, `repoHash` (Task 1).
- Produces:

```ts
// src/core/paths.ts
export function worktreeCacheFile(stateDir: string, commonDir: string): string;   // join(stateDir, `worktrees-${repoHash(commonDir)}.json`)

// src/core/workspace.ts
export const WORKTREE_CACHE_MS = 10 * 60 * 1000;
export const WORKTREE_LIST_LIMIT = 256;
/** A linked worktree's root as git lists it and as the file system resolves it; forward slashes, no trailing slash. */
export interface WorktreeRoot { root: string; real: string }
export function listLinkedWorktrees(commonDir: string, limit?: number): WorktreeRoot[];
export function loadWorktrees(stateDir: string, commonDir: string, nowMs: number): WorktreeRoot[];
export interface PathRewrite { from: string; to: string }
/** `root` and every `from` / `to` use forward slashes without a trailing slash; `rewrites` is sorted longest `from` first. */
export interface PathContext { root: string; rewrites: readonly PathRewrite[] }
export function buildPathContext(storeRoot: string, workspace: Workspace, options?: { stateDir?: string | null; nowMs?: number }): PathContext;
```

Cache file (`<store>/state/worktrees-<hash>.json`): `{ "v": 1, "common_dir": string, "mtime_ms": number, "built_at_ms": number, "worktrees": WorktreeRoot[] }`. It has no `schema` / `host` / `session_id` field, so the session-state readers skip it.

- [ ] **Step 1: Write the failing tests**

Create `test/workspace-paths.test.ts` (fixtures from `test/helpers/worktree-fixture.ts`; `slash(p)` in the assertions means `p.replace(/\\/g, "/")`). `beforeEach` builds a fresh `createRepoFixture()` and sets `b = fixture.base`, `m = fixture.main`, `C = join(m, ".git")`, `stateDir = join(b, "state")` (created) and `wt = (path, name?) => writeLinkedWorktree(m, path, name)`; `afterEach` calls `cleanup()`. Tests that need a Task 1 matrix row build it with `buildRow` in their own fixture instead.

```ts
describe("listLinkedWorktrees", () => {
  test("lists nested and sibling worktrees in both spellings", () => {
    const nested = wt(join(m, ".claude", "worktrees", "n"));
    const sibling = wt(join(b, "repo-x"));
    expect(listLinkedWorktrees(join(m, ".git")).map((w) => w.root).sort()).toEqual([slash(nested), slash(sibling)].sort());
    expect(listLinkedWorktrees(join(m, ".git")).every((w) => w.real === slash(realPath(w.root)))).toBe(true);
  });
  test("an entry whose worktree is gone, or whose .git points at another entry, is dropped", () => {
    const gone = wt(join(b, "gone"));  rmSync(gone, { recursive: true });
    const reused = wt(join(b, "reused"), "old");  writeLinkedWorktree(m, reused, "new");   // .git now points at entry "new"
    expect(listLinkedWorktrees(join(m, ".git")).map((w) => w.root)).toEqual([slash(reused)]);
  });
  test("a gitdir written relative to its entry directory is accepted", () => {
    const sibling = wt(join(b, "repo-x"));
    writeFileSync(join(m, ".git", "worktrees", "repo-x", "gitdir"), `${relative(join(m, ".git", "worktrees", "repo-x"), join(sibling, ".git"))}\n`);
    expect(listLinkedWorktrees(join(m, ".git")).map((w) => w.root)).toEqual([slash(sibling)]);
  });
  test("no worktrees directory gives an empty list; the limit caps the entries read", () => {
    expect(listLinkedWorktrees(join(m, ".git"))).toEqual([]);
    wt(join(b, "a")); wt(join(b, "c")); wt(join(b, "d"));
    expect(listLinkedWorktrees(join(m, ".git"), 2)).toHaveLength(2);
  });
});

describe("loadWorktrees (cache)", () => {
  const T0 = Date.parse("2026-12-14T00:00:00.000Z");
  test("writes the cache, serves from it for 10 minutes, rebuilds after that or when the worktrees directory changes", () => {
    const a = wt(join(b, "a"));
    expect(loadWorktrees(stateDir, C, T0).map((w) => w.root)).toEqual([slash(a)]);
    expect(JSON.parse(readFileSync(worktreeCacheFile(stateDir, C), "utf8"))).toMatchObject({ v: 1, built_at_ms: T0 });
    rmSync(join(a, ".git"));                                              // does not touch <C>/worktrees
    expect(loadWorktrees(stateDir, C, T0 + WORKTREE_CACHE_MS - 1)).toHaveLength(1);   // served from the cache
    expect(loadWorktrees(stateDir, C, T0 + WORKTREE_CACHE_MS)).toEqual([]);           // rebuilt
    const c = wt(join(b, "c"));                                           // changes the mtime of <C>/worktrees
    utimesSync(join(C, "worktrees"), new Date(T0 + 5_000), new Date(T0 + 5_000));
    expect(loadWorktrees(stateDir, C, T0 + WORKTREE_CACHE_MS + 1).map((w) => w.root)).toEqual([slash(c)]);
  });
  test("a repository without worktrees reads and writes no cache", () => {
    expect(loadWorktrees(stateDir, C, T0)).toEqual([]);
    expect(existsSync(worktreeCacheFile(stateDir, C))).toBe(false);
  });
  // Review Focus 4
  test.each([
    ["truncated JSON", '{"v":1,"common_dir":'],
    ["another version", JSON.stringify({ v: 2, worktrees: [{ root: "/evil", real: "/evil" }] })],
    ["another repository", JSON.stringify({ v: 1, common_dir: "/other/.git", mtime_ms: 0, built_at_ms: T0, worktrees: [{ root: "/evil", real: "/evil" }] })],
    ["worktrees of the wrong shape", JSON.stringify({ v: 1, common_dir: "X", mtime_ms: 0, built_at_ms: T0, worktrees: [{ root: 7 }] })],
  ])("a cache file that cannot be trusted (%s) is rebuilt", (_name, content) => {
    const a = wt(join(b, "a"));
    writeFileSync(worktreeCacheFile(stateDir, C), content);
    expect(loadWorktrees(stateDir, C, T0).map((w) => w.root)).toEqual([slash(a)]);
  });
  test("a state directory that cannot be written still gives the list and never throws", () => {
    const a = wt(join(b, "a"));
    const notADir = join(b, "state-file");  writeFileSync(notADir, "x");
    expect(loadWorktrees(notADir, C, T0).map((w) => w.root)).toEqual([slash(a)]);
    mkdirSync(worktreeCacheFile(stateDir, C), { recursive: true });       // the cache path is a directory: rename fails
    expect(loadWorktrees(stateDir, C, T0).map((w) => w.root)).toEqual([slash(a)]);
    expect(readdirSync(stateDir).filter((name) => name.includes(".tmp-"))).toEqual([]);
  });
});

describe("buildPathContext", () => {
  const ctx = (store: string, cwd: string) => buildPathContext(store, resolveWorkspace(cwd));
  test("sibling and nested worktrees map to the main checkout, longest prefix first", () => {
    addStore(m);  const nested = wt(join(m, ".claude", "worktrees", "n"));  const sibling = wt(join(b, "repo-x"));
    const context = ctx(m, sibling);
    expect(context.root).toBe(slash(m));
    expect(context.rewrites).toEqual(expect.arrayContaining([{ from: slash(nested), to: slash(m) }, { from: slash(sibling), to: slash(m) }]));
    expect(context.rewrites.map((r) => r.from.length)).toEqual([...context.rewrites.map((r) => r.from.length)].sort((x, y) => y - x));
    expect(ctx(m, join(m, "src")).rewrites).toEqual(context.rewrites);   // the same table from the main checkout
  });
  test("a store in a parent folder: worktrees map to the main checkout inside it", () => {
    // main at b/p/repo, addStore(b/p), worktree b/elsewhere/wt
    expect(ctx(join(b, "p"), join(b, "elsewhere", "wt")).rewrites).toContainEqual({ from: slash(join(b, "elsewhere", "wt")), to: slash(join(b, "p", "repo")) });
  });
  test("a store in a subdirectory of the checkout: the subtree maps onto the store root first", () => {
    addStore(join(m, "pkg"));  const sibling = wt(join(b, "repo-x"));
    const rewrites = ctx(join(m, "pkg"), join(sibling, "pkg")).rewrites;
    const subtree = rewrites.findIndex((r) => r.from === `${slash(sibling)}/pkg` && r.to === slash(join(m, "pkg")));
    const whole = rewrites.findIndex((r) => r.from === slash(sibling) && r.to === slash(m));
    expect(subtree).toBeGreaterThanOrEqual(0);
    expect(whole).toBeGreaterThan(subtree);                               // the longer prefix is tried first
  });
  // Each case in its own fixture: the matrix rows contradict each other.
  test.each<[string, number | null, (f: RepoFixture) => [store: string, cwd: string]]>([
    ["a fork", 12, (f) => [join(f.base, "repo-n"), join(f.base, "repo-n", "src")]],
    ["a nested project", 10, (f) => [join(f.base, "repo-n", "tools", "x"), join(f.base, "repo-n", "tools", "x")]],
    ["a store above the worktree", 13, (f) => [join(f.base, "q"), join(f.base, "q", "wt")]],
    ["a bare layout", 15, (f) => [join(f.base, "bw"), join(f.base, "bw")]],
    ["a directory outside the repository", null, (f) => [addStore(join(f.base, "plain")), join(f.base, "plain")]],
  ])("%s rewrites nothing", (_name, row, pick) => {
    const f = row === null ? createRepoFixture() : buildRow(row);
    try {
      const [store, cwd] = pick(f);
      expect(buildPathContext(store, resolveWorkspace(cwd))).toEqual({ root: slash(store), rewrites: [] });
    } finally {
      f.cleanup();
    }
  });
  test("a worktree root that is or contains the store root is never rewritten", () => {
    // addStore(join(m, "sub")); wt(join(m, "sub")): the worktree root IS the store root; the session is in the main checkout
    expect(ctx(join(m, "sub"), m).rewrites.some((r) => r.from === slash(join(m, "sub")))).toBe(false);
  });
  test.skipIf(process.platform === "win32")("a symlinked checkout: the real spelling maps onto the session's spelling", () => {
    addStore(m);  symlinkSync(m, join(b, "alias"));  wt(join(b, "repo-x"));
    const context = ctx(join(b, "alias"), join(b, "alias", "src"));
    expect(context.root).toBe(slash(join(b, "alias")));
    expect(context.rewrites).toContainEqual({ from: slash(m), to: slash(join(b, "alias")) });
    expect(context.rewrites).toContainEqual({ from: slash(join(b, "repo-x")), to: slash(join(b, "alias")) });
  });
  test("with a state directory the list comes through the cache", () => {
    addStore(m);  wt(join(b, "repo-x"));
    buildPathContext(m, resolveWorkspace(m), { stateDir, nowMs: 0 });
    expect(existsSync(worktreeCacheFile(stateDir, join(m, ".git")))).toBe(true);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/workspace-paths.test.ts`
Expected: FAIL (`listLinkedWorktrees` is not exported).

- [ ] **Step 3: Implement `listLinkedWorktrees` and `loadWorktrees`**

`listLinkedWorktrees(commonDir, limit = WORKTREE_LIST_LIMIT)`: `readdirSync(<commonDir>/worktrees)` sorted, the first `limit` names. For entry directory `E`: read `E/gitdir`, trim; `gitFile = resolve(E, text)`; `W = dirname(gitFile)`; keep the entry only when `basename(gitFile) === ".git"` and `readGitPointer(W)` is not null and `pathKey(pointer.gitDir) === pathKey(E)`. Result `{ root: slash(W), real: slash(realPath(W)) }`.

`loadWorktrees(stateDir, commonDir, nowMs)`: `stat = statSync(<commonDir>/worktrees, { throwIfNoEntry: false })`; no directory: return `[]` (no cache read, no write). Read the cache; it is valid when it parses to an object with `v === 1`, `pathKey(common_dir) === pathKey(commonDir)`, `mtime_ms === stat.mtimeMs`, `0 <= nowMs - built_at_ms < WORKTREE_CACHE_MS`, and `worktrees` is an array of at most `WORKTREE_LIST_LIMIT` objects whose `root` and `real` are non-empty strings. Otherwise list, then write best-effort: `writeFileSync(`${file}.tmp-${process.pid}`)` then `renameSync`; on any error remove the temp file and go on (the `.tmp-<pid>` name is what `cleanOrphanTmp` sweeps).

- [ ] **Step 4: Implement `buildPathContext`**

```
buildPathContext(storeRoot, workspace, { stateDir = null, nowMs = Date.now() }):
  slash(p)    = p with "\" → "/" and no trailing "/"
  key(p)      = p lower-cased when it starts with a drive letter ("C:/…"), else p
  under(a, b) = key(a) == key(b) or key(a) starts with key(b) + "/"

  S = slash(storeRoot)
  repo = repositoryOf(workspace)
  if repo == null: return { root: S, rewrites: [] }

  rS = slash(realPath(storeRoot));  M = slash(repo.main);  rM = slash(realPath(repo.main))
  listed = stateDir == null ? listLinkedWorktrees(repo.commonDir) : loadWorktrees(stateDir, repo.commonDir, nowMs)
  roots  = every listed root and real, plus slash(workspace.worktree) and slash(realPath(workspace.worktree)) when the session is in a linked worktree
  roots  = roots without any r where under(S, r) or under(rS, r)            # a root that is or contains the store root is never rewritten

  mainTo = under(rM, rS) ? S + rM.slice(rS.length) : rM                      # the main checkout, in the store root's spelling
  suffix = key(rS) != key(rM) and under(rS, rM) ? rS.slice(rM.length) : null # the store sits in a subdirectory of the checkout

  entries = []
  for r in roots, then M, then rM:
      if suffix != null: entries.push({ from: r + suffix, to: S })
      entries.push({ from: r, to: mainTo })
  entries.push({ from: rS, to: S })
  drop entries where key(from) == key(to); keep the first entry per key(from); sort by from.length, longest first
  return { root: S, rewrites: entries }
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run test/workspace-paths.test.ts test/workspace.test.ts test/hook-bundle-imports.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/core/workspace.ts src/core/paths.ts test/workspace-paths.test.ts
git commit -m "feat(core): worktree list cache and the path context that maps checkouts onto the store (0.6.0-rc.5)"
```

---

### Task 5: Canonical targets and refs

**Files:**
- Modify: `src/activation/tool-vocabulary.ts` — `relativizeToRoot` (`:215-227`), `extractScopeRefs` signature (`:259`), `PickTargetOptions` (`:323`), the path branch of `pickTarget` (`:371-386`); add `canonicalizePath`, `pathTargetRef`
- Modify: `src/activation/index.ts` — the `./tool-vocabulary` re-export (`:133`) gains `canonicalizePath`, `pathTargetRef`, `type RootSpec`
- Modify: `src/adapters/hook-core.ts` — `pickedTarget` (`:618-620`)
- Modify: `src/cli/commands/memory-why.ts` — the `pickTarget` call (`:253`)
- Modify: `src/cli/lib/signature-audit.ts` — the `scope_refs` line in `excerptEvidence` (`:86`)
- Test: `test/tool-vocabulary.test.ts`, `test/hook-core.test.ts`, `test/cli-memory.test.ts:156-215`, `test/cli-pipeline.test.ts`
- Stay green (no edit): `test/tool-vocabulary.test.ts:52-175` (every existing assertion), `test/hook-core.test.ts:190,740-756`, `test/cli-memory.test.ts:190`, `test/eval-replay.test.ts`

**Interfaces:**
- Consumes: `PathContext`, `buildPathContext` (Task 4); `HookRuntime.workspace` (Task 2); `resolveWorkspace`, `pathKey` (Task 1).
- Produces:

```ts
// src/activation/tool-vocabulary.ts
export type RootSpec = string | PathContext;
/**
 * Normalised absolute path (slashes, Git Bash drive form); with a PathContext the first matching rewrite is applied, once.
 * This is the spelling paths are compared in. `pickTarget` uses it for a target only when a rewrite matched; a target
 * no rewrite matched keeps today's spelling (see Step 3).
 */
export function canonicalizePath(absolute: string, root: RootSpec | undefined): string;
export function relativizeToRoot(absolute: string, root: RootSpec | undefined): string | null;
export function extractScopeRefs(text: string, root?: RootSpec): string[];
/** §2.4: the ref of a path tool is its canonical target, or null (D7). */
export function pathTargetRef(target: string): string | null;
export interface PickTargetOptions { dialect?: ShellDialect | null; root?: RootSpec }
```

The module stays pure: it imports the `PathContext` type only (`import type`), never the builder.

- [ ] **Step 1: Write the failing tests**

`test/tool-vocabulary.test.ts`:

```ts
// Fixture roots are longer than one letter on purpose: GIT_BASH_DRIVE (`/^\/([A-Za-z])\/(.*)$/`) reads "/r/src" as drive R:.
const CTX = { root: "/repo", rewrites: [{ from: "/repo/.claude/worktrees/n", to: "/repo" }, { from: "/repo-x", to: "/repo" }] };
const WIN = { root: "C:/repo", rewrites: [{ from: "c:/repo-x", to: "C:/repo" }] };

describe("canonical paths (PathContext)", () => {
  test("a path under a worktree root becomes the main checkout's path; the longest root wins", () => {
    expect(canonicalizePath("/repo-x/src/a.ts", CTX)).toBe("/repo/src/a.ts");
    expect(canonicalizePath("/repo/.claude/worktrees/n/src/a.ts", CTX)).toBe("/repo/src/a.ts");
    expect(relativizeToRoot("/repo-x/src/a.ts", CTX)).toBe("src/a.ts");
    expect(relativizeToRoot("/repo/src/a.ts", CTX)).toBe("src/a.ts");
    expect(extractScopeRefs("cat /repo-x/src/a.ts && ls /repo/.claude/worktrees/n/lib", CTX)).toEqual(["src/a.ts", "lib"]);
  });
  // Review Focus 5
  test("only real descendants are rewritten", () => {
    expect(canonicalizePath("/repo-x2/src/a.ts", CTX)).toBe("/repo-x2/src/a.ts");
    expect(relativizeToRoot("/repo-x2/src/a.ts", CTX)).toBeNull();
    expect(canonicalizePath("/repo-x", CTX)).toBe("/repo");
    expect(relativizeToRoot("/repo-x", CTX)).toBeNull();                          // a checkout root itself is not a ref
    expect(canonicalizePath("/repo-x/", CTX)).toBe("/repo/");
    expect(canonicalizePath("/REPO-X/src/a.ts", CTX)).toBe("/REPO-X/src/a.ts");   // no drive letter: case-sensitive
  });
  test("Windows spellings: case, backslashes and the Git Bash form all match", () => {
    expect(relativizeToRoot("C:\\REPO-X\\src\\a.ts", WIN)).toBe("src/a.ts");
    expect(relativizeToRoot("/c/repo-x/src/a.ts", WIN)).toBe("src/a.ts");
    expect(canonicalizePath("C:/repo-x2/a.ts", WIN)).toBe("C:/repo-x2/a.ts");
  });
  test("a string root behaves exactly as before", () => {
    expect(canonicalizePath("C:\\repo\\src\\x.ts", "C:/repo")).toBe("C:/repo/src/x.ts");
    expect(relativizeToRoot("/repo-x/src/a.ts", "/repo")).toBeNull();
  });
});

describe("pathTargetRef (§2.4)", () => {
  test.each([
    ["src/a.ts", "src/a.ts"],
    ["src/my file.ts", "src/my file.ts"],
    ["app/(auth)/[id]/page.tsx", "app/(auth)/[id]/page.tsx"],
    ["app/routes/$id.tsx", "app/routes/$id.tsx"],
    ["Makefile", "Makefile"],
    ["src/**/x.ts", "src"],
    ["src/", "src"],
  ])("%s → %s", (target, ref) => expect(pathTargetRef(target)).toBe(ref));
  test.each(["C:/other/x.ts", "/abs/x.ts", "~/x.ts", "../x.ts", "a/../b.ts", "**/*.ts", "", ".", "///", `src/${"a".repeat(300)}.ts`])("%s has no ref", (target) =>
    expect(pathTargetRef(target)).toBeNull()
  );
  test("a target the credential redaction would change has no ref", () => {
    // build `secret` at runtime from a string `redactCredentials` changes (see the runtime-assembled fixtures in test/core-signals.test.ts)
    expect(pathTargetRef(`cfg/${secret}`)).toBeNull();
  });
});

describe("pickTarget: path tools take their ref from the target", () => {
  test("a space, parentheses and brackets no longer split the ref", () => {
    expect(pickTarget("edit", { file_path: "C:/Users/John Doe/repo/src/a.ts" }, { root: "C:/Users/John Doe/repo" })).toMatchObject({ target: "src/a.ts", scopeRefs: ["src/a.ts"] });
    expect(pickTarget("write", { file_path: "app/(auth)/[id]/page.tsx" })).toMatchObject({ target: "app/(auth)/[id]/page.tsx", scopeRefs: ["app/(auth)/[id]/page.tsx"] });
  });
  test("a worktree path gives the main checkout's target and ref", () => {
    expect(pickTarget("edit", { file_path: "/repo-x/src/a.ts" }, { root: CTX })).toMatchObject({ target: "src/a.ts", scopeRefs: ["src/a.ts"] });
    expect(pickTarget("read", { file_path: "/repo/.claude/worktrees/n/docs/x.md" }, { root: CTX })).toMatchObject({ target: "docs/x.md", scopeRefs: ["docs/x.md"] });
  });
  test("a checkout root stays absolute, in the rewritten spelling, with no ref (D6)", () => {
    expect(pickTarget("grep", { pattern: "x", path: "/repo-x" }, { root: CTX })).toMatchObject({ target: "/repo", scopeRefs: [] });
    expect(pickTarget("grep", { pattern: "x", path: "/c/repo-x" }, { root: WIN })).toMatchObject({ target: "C:/repo", scopeRefs: [] });
  });
  test("a target no rewrite matched keeps today's spelling: its input_digest does not change", () => {
    expect(pickTarget("read", { file_path: "/elsewhere/x.ts" }, { root: CTX })).toMatchObject({ target: "/elsewhere/x.ts", scopeRefs: [] });
    expect(pickTarget("read", { file_path: "/c/other/x.ts" }, { root: WIN })).toMatchObject({ target: "/c/other/x.ts", scopeRefs: [] });       // no Git Bash conversion
    expect(pickTarget("read", { file_path: "/c/other/x.ts" }, { root: "C:/repo" })).toMatchObject({ target: "/c/other/x.ts", scopeRefs: [] });
    expect(pickTarget("read", { file_path: "C:\\other\\x.ts" }, { root: "C:/repo" })).toMatchObject({ target: "C:/other/x.ts", scopeRefs: [] });
  });
});
```

`test/hook-core.test.ts` (handler level; build the runtime with a workspace):

```ts
test("an Edit in a sibling worktree is recorded with the main checkout's digest, ref and failure signature", async () => {
  mkdirSync(join(fixture.root, ".git"), { recursive: true });
  const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
  const runtime = createRuntime(fixture.paths, fixture.config, { clock: () => FIXTURE_NOW, spawnWorker: null, workspace: resolveWorkspace(wt) });
  const run = async (stdin: ClaudeCodeHookStdin): Promise<HookResult> => { const input = normalize(stdin); return runHook(input.event, input, runtime); };
  const edit = { tool_name: "Edit", tool_input: { file_path: join(wt, "src", "db", "store.ts"), old_string: "a", new_string: "b" }, cwd: wt };
  await run(claudeStdin(fixture, "PostToolUse", { ...edit, tool_use_id: "t1", tool_response: "ok" }));
  await run(claudeStdin(fixture, "PostToolUseFailure", { ...edit, tool_use_id: "t2", error: "ENOENT: no such file" }));
  const [ok, fail] = fixture.readLedger().filter((line) => line.kind === "tool_ok" || line.kind === "tool_fail");
  expect(ok).toMatchObject({ kind: "tool_ok", input_digest: "src/db/store.ts", scope_refs: ["src/db/store.ts"] });
  expect(fail).toMatchObject({ kind: "tool_fail", scope_refs: ["src/db/store.ts"] });
  expect((fail as { failure_sig: string }).failure_sig.endsWith("|src/db/store.ts")).toBe(true);
});

test("a path rule fires on the same file in a worktree", async () => {
  // the `.env` confirm rule the first main() test relies on
  const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
  const { overrides } = io(writeStdin({ root: wt }, ".env", "SECRET=1", { cwd: wt }));
  const outcome = await main(["pre-tool"], { ...overrides, cwd: () => wt });
  expect(outcome.stdout?.hookSpecificOutput?.permissionDecision).toBe("ask");
  expect(fixture.readLedger().find((line) => line.kind === "fired")).toMatchObject({ target_digest: ".env" });
});

test("a fork keeps today's refs", async () => {
  const origin = `${fixture.root}-origin`;                        // a main checkout that has no store
  writeLinkedWorktree(origin, fixture.root, "fork");              // fixture.root becomes a linked worktree of it
  try {
    const workspace = resolveWorkspace(fixture.root);
    expect(workspace).toMatchObject({ origin: "fork", store: fixture.root });
    const runtime = createRuntime(fixture.paths, fixture.config, { clock: () => FIXTURE_NOW, spawnWorker: null, workspace });
    const input = normalize(claudeStdin(fixture, "PostToolUse", {
      tool_name: "Edit", tool_input: { file_path: join(fixture.root, "src", "a.ts"), old_string: "a", new_string: "b" }, tool_use_id: "t1", tool_response: "ok",
    }));
    await runHook(input.event, input, runtime);
    expect(fixture.readLedger().find((line) => line.kind === "tool_ok")).toMatchObject({ input_digest: "src/a.ts", scope_refs: ["src/a.ts"] });
    expect(readdirSync(fixture.paths.stateDir).filter((name) => name.startsWith("worktrees-"))).toEqual([]);   // a fork builds no worktree list
  } finally {
    rmSync(origin, { recursive: true, force: true });
  }
});
```

(`normalize` and `fixture.readLedger()` are the file's existing helpers.)

`test/cli-memory.test.ts` (signature audit `describe`):

```ts
test("a path tool's stored digest is audited as one ref, the way the hook builds it", () => {
  expect(excerptEvidence(["e4 [tool_ok] edit: src/my file.ts → ok"]).toolLines[0]?.scope_refs).toEqual(["src/my file.ts"]);
  expect(excerptEvidence(["e4 [tool_ok] edit: C:/elsewhere/x.ts → ok"]).toolLines[0]?.scope_refs).toEqual([]);
});
```

`test/cli-pipeline.test.ts` (beside the existing `memory:why --tool` test): after seeding, `const wt = writeLinkedWorktree(project.root, `${project.root}-wt`)` (removed in `finally`), then `await runHm(project, ["memory:why", "--tool", "Edit", "--target", join(wt, "pnpm-lock.yaml"), "--json"], { cwd: wt })` → `report.target` matches `{ target: "pnpm-lock.yaml", scopeRefs: ["pnpm-lock.yaml"] }`. `runHm` appends `--root <project.root>`, which is what this task needs: the CLI does not find the repository's store from a worktree on its own until Task 10, and Task 10 repeats this call without `--root`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/tool-vocabulary.test.ts test/hook-core.test.ts test/cli-memory.test.ts test/cli-pipeline.test.ts`
Expected: FAIL (`canonicalizePath` is not exported; `scopeRefs` is `["Doe/repo/src/a.ts"]`; the worktree Edit has `scope_refs: []`).

- [ ] **Step 3: Implement the pure functions**

- `canonicalizePath(absolute, root)`: normalise exactly as `relativizeToRoot` does today (`normalizeSlashes`, Git Bash drive form). With a `PathContext`, walk `rewrites` in order; the first entry whose `from` (normalised with `normalizeRoot`) equals the candidate or is a prefix of it at a `/` boundary wins: return `normalizeRoot(to) + candidate.slice(from.length)`. Comparison is case-insensitive only when either side has a drive letter (today's rule). No match, a string root or `undefined`: return the normalised candidate.
- `relativizeToRoot(absolute, root)`: `undefined` → null; otherwise canonicalise, then today's comparison against `typeof root === "string" ? root : root.root`.
- `extractScopeRefs(text, root?)`: only the parameter type changes; it already goes through `relativizeToRoot`.
- `pathTargetRef(target)` (D7), in this order: absolute-like → null; the scrub `extractScopeRefs` applies (`redactCredentials` plus `SECRET_ASSIGNMENT`) changes the string → null; cut the glob tail (`stripGlobTail`), strip trailing `/`; empty, `.` or `..` → null; a `..` segment → null; no letter or digit → null; longer than `MAX_SCOPE_REF_CHARS` → null; otherwise the value.
- `pickTarget`, path branch, for an absolute-like target, in this order: (1) `relativizeToRoot(target, options.root)` when it is not null; (2) otherwise, when `options.root` is a `PathContext` and one of its rewrites matched, the rewritten absolute path (D6); (3) otherwise exactly today's value, `normalizeSlashes(path.trim())`, with no Git Bash conversion, so the `input_digest` of a path outside every root is the one rc.4 wrote. "A rewrite matched" needs its own signal, because the Git Bash conversion alone also changes the string: keep one private helper `matchRewrite(candidate: string, context: PathContext): string | null` that both `canonicalizePath` and `pickTarget` use. A relative target loses its leading `./` as today. `scopeRefs` is `[ref]` for `pathTargetRef(target)`, or `[]`.

- [ ] **Step 4: Wire the three callers**

- `pickedTarget` (`hook-core.ts`): `root` is `runtime.paths.root` when `runtime.workspace === null`, otherwise `buildPathContext(runtime.paths.root, runtime.workspace, { stateDir: runtime.paths.stateDir, nowMs: Date.parse(runtime.clock()) })`.
- `memory-why.ts`: `const ws = resolveWorkspace(ctx.cwd);` and `root: ws.store !== null && pathKey(ws.store) === pathKey(ctx.paths.root) ? buildPathContext(ctx.paths.root, ws) : ctx.paths.root` (no `stateDir`: D8).
- `signature-audit.ts:86`: for the families `edit`, `write`, `read`, `glob`, `grep` (`toolFamily(item.tool)`), `scope_refs` is `[ref]` for `pathTargetRef(item.text)` or `[]`; other tools keep `extractScopeRefs(item.text)`.

Leave `src/cli/lib/import-file.ts:157`, `src/activation/before-model.ts:152` and `src/dream/extract/validate.ts:510` alone (§2.3: not canonical).

- [ ] **Step 5: Run the tests**

Run: `npx vitest run test/tool-vocabulary.test.ts test/hook-core.test.ts test/cli-memory.test.ts test/cli-pipeline.test.ts test/activation-hooks.test.ts test/ledger.test.ts test/eval-replay.test.ts test/hook-latency.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/activation/tool-vocabulary.ts src/activation/index.ts src/adapters/hook-core.ts src/cli/commands/memory-why.ts src/cli/lib/signature-audit.ts test/
git commit -m "feat(activation): one repository-relative ref per file, whichever checkout the session runs in (0.6.0-rc.5)"
```

---
### Task 6: Turn state per agent

**Files:**
- Modify: `src/dream/ledger.ts` — add `sameAgent`; the `TailState` doc comments (`:241-257`); `deriveTailState` (`:271`); `DetectCorrectionInput` (`:362`); `detectCorrection` (`:369`)
- Modify: `src/adapters/hook-core.ts` — the calls at `:540` (`detectCorrection`), `:584`, `:637`, `:726` (`deriveTailState`)
- Modify: `src/cli/commands/memory-why.ts` — `tailStateFor` (`:127`)
- Modify: `src/activation/before-tool.ts` — doc comments only (`:6-8`, `:172`: "per session" becomes "per agent of a session")
- Test: `test/ledger.test.ts` (existing calls at `:190, 203, 205, 211, 221, 223, 235, 250, 256` and `:312, 317, 328` gain `agentId: null`; new tests), `test/hook-core.test.ts`, `test/cli-pipeline.test.ts:541-554`
- Stay green (no edit): `test/activation-hooks.test.ts`, `test/policy-engine-snapshot.test.ts:124` (the `TailState` shape and the `firedKey` format do not change)

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:

```ts
// src/dream/ledger.ts
/** The main thread is "no agent id": absent, or the empty string. */
export function sameAgent(line: Pick<LedgerLine, "agent_id">, agentId: string | null): boolean;   // (line.agent_id ?? "") === (agentId ?? "")
/** Every field is derived from the lines of `options.agentId` only (D9). */
export function deriveTailState(lines: readonly OffsetLedgerLine[], options: { turnStartOffset: number; agentId: string | null }): TailState;
export interface DetectCorrectionInput { prevTurnLines: readonly LedgerLine[]; text: string; agentId: string | null }
```

`firedKey` stays `${memoryId}|${tool}`; `src/activation/before-tool.ts` needs no logic change.

- [ ] **Step 1: Write the failing tests**

`test/ledger.test.ts`: add `agentId: null` to the twelve existing calls, then:

```ts
describe("per-agent tail state (rc.5 §4.3)", () => {
  test("sameAgent: an absent or empty agent id is the main thread", () => {
    expect(sameAgent({}, null)).toBe(true);
    expect(sameAgent({ agent_id: "" }, null)).toBe(true);
    expect(sameAgent({ agent_id: "a1" }, "a1")).toBe(true);
    expect(sameAgent({ agent_id: "a1" }, null)).toBe(false);
    expect(sameAgent({ agent_id: "a1" }, "a2")).toBe(false);
    expect(sameAgent({}, "a1")).toBe(false);
  });

  test("each agent sees only its own fires, failures and last ref", () => {
    const lines = withOffsets([
      promptLine("go"),
      firedLine(["mem-main"], { ts: "2026-11-08T09:00:01.000Z" }),
      firedLine(["mem-a1"], { agent_id: "a1", ts: "2026-11-08T09:00:02.000Z" }),
      toolFailLine("npm test", "Exit code 1", { agent_id: "a1", program_token: "pm test" }),
      toolOkLine("cat src/main.ts", { scope_refs: ["src/main.ts"] }),
      toolOkLine("cat src/agent.ts", { agent_id: "a1", scope_refs: ["src/agent.ts"] }),
    ]);
    const main = deriveTailState(lines, { turnStartOffset: 0, agentId: null });
    const a1 = deriveTailState(lines, { turnStartOffset: 0, agentId: "a1" });
    const a2 = deriveTailState(lines, { turnStartOffset: 0, agentId: "a2" });
    expect([...main.firedKeys]).toEqual(["mem-main|bash"]);
    expect([...a1.firedKeys]).toEqual(["mem-a1|bash"]);
    expect(a2.firedKeys.size).toBe(0);
    expect([...main.recentFires.keys()]).toEqual(["mem-main"]);
    expect([...a1.recentFires.keys()]).toEqual(["mem-a1"]);
    expect([...main.pendingFailures.keys()]).toEqual([]);
    expect([...a1.pendingFailures.keys()]).toEqual(["bash|pm test"]);
    expect(main.lastScopeRef).toBe("src/main.ts");
    expect(a1.lastScopeRef).toBe("src/agent.ts");
    expect(a2).toMatchObject({ lastScopeRef: null, openTurnHasLines: false });
  });

  test("detectCorrection looks only at the given agent's tool lines", () => {
    const prev = [promptLine("go"), toolOkLine("npm run lint"), toolFailLine("npm run build", "Exit code 1", { agent_id: "bg" })];
    expect(detectCorrection({ prevTurnLines: prev, text: "now update the docs", agentId: null })).toBe(0);
    expect(detectCorrection({ prevTurnLines: prev, text: "now update the docs", agentId: "bg" })).toBe(1);
    expect(detectCorrection({ prevTurnLines: [promptLine("go"), toolFailLine("npm run build", "Exit code 1")], text: "now update the docs", agentId: null })).toBe(1);
  });
});
```

(Use the key shape the file's existing `recentFires` and `pendingFailures` assertions use; if `recentFires` is keyed differently from the memory id, keep that shape and only split it by agent.)

`test/hook-core.test.ts`:

```ts
test("a soft_deny blocks each agent once per turn (rc.5 §4.3)", async () => {
  await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "run the tests", prompt_id: "p-1" }));
  expect((await run(bashStdin(fixture, "npm test", { agent_id: "a1" }))).decision).toBe("deny");
  const retry = await run(bashStdin(fixture, "npm test", { agent_id: "a1" }));
  expect(retry.decision).toBe("none");
  expect(retry.detail.suppressed).toEqual(expect.arrayContaining([expect.objectContaining({ id: seedPitfall.id, kind: "already_fired" })]));
  expect((await run(bashStdin(fixture, "npm test", { agent_id: "a2" }))).decision).toBe("deny");
  expect((await run(bashStdin(fixture, "npm test"))).decision).toBe("deny");
  const fired = fixture.readLedger().filter((line): line is FiredLine => line.kind === "fired");
  expect(fired.map((line) => line.agent_id)).toEqual(["a1", "a2", undefined]);
});

test("the advise cooldown is per agent", async () => {
  // `cooledPitfall` exactly as the cooldown test at :259 builds it: lift it (and nothing else) to the describe scope
  // so both tests share it. The repeat sits in a second turn, as there, so that it meets the cooldown and not the
  // once-per-turn rule.
  const own = createHarnessFixture({ memories: [cooledPitfall, adviseWorkflow] });
  const runtime = recordingRuntime(own).runtime;
  const runOwn = async (stdin: ClaudeCodeHookStdin): Promise<HookResult> => { const input = normalize(stdin); return runHook(input.event, input, runtime); };
  const rebase = (agentId?: string) => bashStdin(own, "git rebase origin/main", agentId === undefined ? {} : { agent_id: agentId });
  try {
    await runOwn(claudeStdin(own, "UserPromptSubmit", { prompt: "rebase the branch", prompt_id: "p-a1" }));
    const first = await runOwn(rebase("a1"));
    expect([first.enforcement, first.activated]).toEqual(["advise", [cooledPitfall.id]]);
    await runOwn(claudeStdin(own, "Stop", { last_assistant_message: "Rebased.", stop_hook_active: false, prompt_id: "p-a1" }));

    await runOwn(claudeStdin(own, "UserPromptSubmit", { prompt: "rebase again", prompt_id: "p-a2" }));
    const repeat = await runOwn(rebase("a1"));
    expect(repeat.activated).toEqual([]);
    expect(repeat.detail.suppressed).toEqual(expect.arrayContaining([expect.objectContaining({ id: cooledPitfall.id, kind: "recently_fired" })]));
    expect((await runOwn(rebase("a2"))).activated).toEqual([cooledPitfall.id]);      // another agent: its own window
    expect((await runOwn(rebase())).activated).toEqual([cooledPitfall.id]);          // the main thread: its own window
    const fired = own.readLedger().filter((line): line is FiredLine => line.kind === "fired");
    expect(fired.map((line) => line.agent_id)).toEqual(["a1", "a2", undefined]);
  } finally {
    own.cleanup();
  }
});

test("a background agent's trailing failure does not flag the next prompt as a correction", async () => {
  await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "run the build", prompt_id: "p-20" }));
  await run(claudeStdin(fixture, "PostToolUse", { tool_name: "Bash", tool_input: { command: "npm run lint" }, tool_use_id: "t-main", tool_response: "ok" }));
  await run(claudeStdin(fixture, "PostToolUseFailure", { agent_id: "bg", tool_name: "Bash", tool_input: { command: "npm run build" }, tool_use_id: "t-bg", error: "Exit code 1" }));
  await run(claudeStdin(fixture, "Stop", { last_assistant_message: "Lint passes.", prompt_id: "p-20" }));
  const next = await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "now update the docs", prompt_id: "p-21" }));
  expect(next.detail.correction).toBe(0);
});

test("an agent's success does not resolve the main thread's failure", async () => {
  await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "run the build", prompt_id: "p-30" }));
  await run(claudeStdin(fixture, "PostToolUseFailure", { tool_name: "Bash", tool_input: { command: "npm run build" }, tool_use_id: "t1", error: "Exit code 1" }));
  await run(claudeStdin(fixture, "PostToolUse", { agent_id: "a1", tool_name: "Bash", tool_input: { command: "npm run build" }, tool_use_id: "t2", tool_response: "ok" }));
  await run(claudeStdin(fixture, "PostToolUse", { tool_name: "Bash", tool_input: { command: "npm run build" }, tool_use_id: "t3", tool_response: "ok" }));
  const ok = fixture.readLedger().filter((line): line is ToolOkLine => line.kind === "tool_ok");
  expect(ok.map((line) => line.resolution_of)).toEqual([null, "bash|exit_1|pm build"]);
});
```

`test/cli-pipeline.test.ts` (the `memory:why --prompt --session` test at `:541-554`): append one more ledger line after the main thread's `toolOkLine`, `toolOkLine("cat src/other.ts", { agent_id: "a1", scope_refs: ["src/other.ts"] })`; the existing assertion `last_scope_ref: "src/db/store.ts"` must still hold.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/ledger.test.ts test/hook-core.test.ts test/cli-pipeline.test.ts`
Expected: FAIL (`sameAgent` is not exported; the second agent's call is `already_fired`; `correction` is 1; `last_scope_ref` is `src/other.ts`). `npm run typecheck` fails until every caller passes `agentId`.

- [ ] **Step 3: Implement**

- `deriveTailState`: skip a line unless `sameAgent(line, options.agentId)`, before any other check; everything else as today.
- `detectCorrection`: the backwards scan skips lines of other agents.
- `hook-core.ts`: pass `agentId: ctx.agentId` at the four call sites.
- `memory-why.ts` `tailStateFor`: `agentId: null` (the command explains the main thread).
- Update the doc comments named under Files.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/ledger.test.ts test/hook-core.test.ts test/cli-pipeline.test.ts test/activation-hooks.test.ts test/policy-engine-snapshot.test.ts test/eval-replay.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/dream/ledger.ts src/adapters/hook-core.ts src/cli/commands/memory-why.ts src/activation/before-tool.ts test/
git commit -m "fix(activation): once-per-turn, the cooldown and the correction flag are per agent (0.6.0-rc.5)"
```

---

### Task 7: The hook's idle sweep re-checks before it writes

**Files:**
- Modify: `src/adapters/session-state.ts` — add `sessionMoved`
- Modify: `src/adapters/hook-core.ts` — `HookRuntime` (`:75`), `createRuntime` (`:112`), `CloseSegmentParams` (`:229`), `closeSegment` (`:255-300`), `sweepIdleTurns` (`:405-441`)
- Test: `test/hook-core.test.ts` (new `describe`), `test/session-state.test.ts` if it exists, else the new tests go in `test/hook-core.test.ts`
- Stay green (no edit): `test/consolidate.test.ts:1398-1570` (`src/dream/consolidate.ts` keeps its own private `sessionMoved`: D19)

**Interfaces:**
- Consumes: `HookRuntime` (Task 2 added `workspace`).
- Produces:

```ts
// src/adapters/session-state.ts
/** True when the session changed since `seen` was read: state missing or unreadable, a different
 *  updated_at / turn_key / turn_start_offset / segment, a ledger size other than `ledgerSize`, or a stat error. */
export function sessionMoved(stateFile: string, ledger: string, seen: SessionState, ledgerSize: number): boolean;

// src/adapters/hook-core.ts
interface CloseSegmentParams { /* existing fields */ guard?: () => boolean }   // false → nothing is written, closeSegment returns null
export interface HookRuntime { /* existing fields */ beforeIdleClose: ((stateFile: string) => void) | null }
// createRuntime options gain: beforeIdleClose?: (stateFile: string) => void     (test seam, default null)
```

- [ ] **Step 1: Write the failing tests**

`test/hook-core.test.ts`:

```ts
describe("hook idle sweep (rc.5 §4.2)", () => {
  const OTHER = "other-session";
  const TWO_HOURS_AGO = new Date(Date.parse(FIXTURE_NOW) - 2 * 60 * 60 * 1000);

  async function openIdleTurn(): Promise<void> {
    await run(claudeStdin(fixture, "UserPromptSubmit", { session_id: OTHER, prompt: "run the tests", prompt_id: "p-idle" }));
    await run(claudeStdin(fixture, "PostToolUse", { session_id: OTHER, tool_name: "Bash", tool_input: { command: "npm run lint" }, tool_use_id: "t-idle", tool_response: "ok" }));
    utimesSync(fixture.ledgerPath(OTHER), TWO_HOURS_AGO, TWO_HOURS_AGO);
  }

  test("SessionStart closes another session's turn that has been idle for over an hour", async () => {
    await openIdleTurn();
    const result = await run(claudeStdin(fixture, "SessionStart", { source: "startup" }));
    expect(result.detail.idle_closed).toBe(1);
    expect(fixture.queueFiles()).toHaveLength(1);
    expect(fixture.readLedger(OTHER).at(-1)).toMatchObject({ kind: "marker", marker: "idle_close" });
  });

  test.each([
    ["its state was rewritten", (file: string) => writeSessionState(file, { ...readSessionState(file)!, updated_at: "2026-11-08T11:59:59.000Z" })],
    ["its ledger grew", () => appendLedgerLine(fixture.ledgerPath(OTHER), promptLine("back again", { turn_key: "p-idle" }))],
  ])("a session that resumes during the sweep keeps its turn (%s)", async (_name, resume) => {
    await openIdleTurn();
    let after: SessionState | null = null;
    const runtime = createRuntime(fixture.paths, fixture.config, {
      clock: () => FIXTURE_NOW,
      spawnWorker: null,
      beforeIdleClose: (file) => { resume(file); after = readSessionState(file); },
    });
    const input = normalize(claudeStdin(fixture, "SessionStart", { source: "startup" }));
    const result = await runHook(input.event, input, runtime);
    expect(result.detail.idle_closed).toBe(0);
    expect(fixture.queueFiles()).toEqual([]);
    expect(fixture.readState(OTHER)).toEqual(after);
    expect(fixture.readLedger(OTHER).some((line) => line.kind === "marker" && line.marker === "idle_close")).toBe(false);
  });

  test("sessionMoved: untouched is false; a rewritten or missing state file, a missing ledger or another ledger size is true", async () => {
    await openIdleTurn();
    const state = fixture.readState(OTHER)!;                       // any valid SessionState
    const dir = mkdtempSync(join(tmpdir(), "hm-moved-"));
    try {
      const file = join(dir, "s.json");
      const ledger = join(dir, "s.jsonl");
      writeSessionState(file, state);
      writeFileSync(ledger, "x\n");
      const size = statSync(ledger).size;
      expect(sessionMoved(file, ledger, state, size)).toBe(false);
      expect(sessionMoved(file, ledger, state, size + 1)).toBe(true);
      expect(sessionMoved(file, join(dir, "missing.jsonl"), state, size)).toBe(true);
      writeSessionState(file, { ...state, updated_at: "2026-11-08T11:59:59.000Z" });
      expect(sessionMoved(file, ledger, state, size)).toBe(true);
      rmSync(file);
      expect(sessionMoved(file, ledger, state, size)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/hook-core.test.ts -t "idle sweep"`
Expected: FAIL (`beforeIdleClose` is not an option; the resumed session's turn is closed and a queue file is written).

- [ ] **Step 3: Implement**

- `sessionMoved` in `src/adapters/session-state.ts` (imports `src/core` only): `readSessionState(stateFile)` null → true; compare the four fields with `seen`; `statSync(ledger).size !== ledgerSize` or a stat error → true.
- `closeSegment`: after the descriptor is built and before `writeQueueFile` (`:286`), `if (params.guard !== undefined && !params.guard()) return null;`.
- `sweepIdleTurns`: pass `guard: () => { runtime.beforeIdleClose?.(file); return !sessionMoved(file, ledger, state, size); }`. The marker append and the offset shape stay as they are.
- `createRuntime` stores `options.beforeIdleClose ?? null`.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/hook-core.test.ts test/consolidate.test.ts test/hook-bundle-imports.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/adapters/session-state.ts src/adapters/hook-core.ts test/hook-core.test.ts
git commit -m "fix(hook): the idle sweep re-checks a session before it closes its turn (0.6.0-rc.5)"
```

---

### Task 8: The worker finds the Claude binary the session runs on

**Files:**
- Modify: `src/core/process.ts` — add `workerEnv` after `providerEnv` (`:81-91`); the doc comment at `:10-16`
- Modify: `src/activation/snapshot-reader.ts` — `defaultSpawnWorker` (`:154-156`)
- Modify: `src/dream/worker.ts` — the probe-cache lines of `leaseSession` (`:502-508`)
- Test: `test/core-process.test.ts`, `test/ops-detached-spawn.test.ts:124-154`, `test/worker-pipeline.test.ts` (beside `:233-276` and `:681-690`)
- Stay green (no edit): `test/providers.test.ts:232-260` (`providerEnv` still drops `CLAUDE_CODE_EXECPATH`), `test/worker-pipeline.test.ts:259` (a cached `not_logged_in` still blocks)

**Interfaces:**
- Consumes: `providerEnv` (`src/core/process.ts:81`).
- Produces:

```ts
// src/core/process.ts
/** Env for the detached worker: providerEnv() plus HARNESS_MEMORY_CLAUDE_BIN taken from the session's
 *  CLAUDE_CODE_EXECPATH when the former is unset or empty and the latter is not (D10: no existence check). */
export function workerEnv(): Record<string, string>;
```

- [ ] **Step 1: Write the failing tests**

`test/core-process.test.ts` (mutate `process.env`, restore in `finally`, as the file does):

```ts
test("workerEnv hands the session's Claude binary to the worker as a hint", () => {
  // CLAUDE_CODE_EXECPATH = "/opt/claude/claude", HARNESS_MEMORY_CLAUDE_BIN unset
  expect(workerEnv().HARNESS_MEMORY_CLAUDE_BIN).toBe("/opt/claude/claude");
  expect(workerEnv().CLAUDE_CODE_EXECPATH).toBeUndefined();
  expect(providerEnv().HARNESS_MEMORY_CLAUDE_BIN).toBeUndefined();          // other children are unchanged
});
test("workerEnv keeps an explicit HARNESS_MEMORY_CLAUDE_BIN and adds nothing without a session binary", () => {
  // HARNESS_MEMORY_CLAUDE_BIN = "/x/own", CLAUDE_CODE_EXECPATH = "/opt/claude/claude"
  expect(workerEnv().HARNESS_MEMORY_CLAUDE_BIN).toBe("/x/own");
  // both unset, then CLAUDE_CODE_EXECPATH = ""
  expect("HARNESS_MEMORY_CLAUDE_BIN" in workerEnv()).toBe(false);
});
```

`test/ops-detached-spawn.test.ts`: in the default-spawn test (`:124-138`) add `expect(recorded[0]!.options.env.HARNESS_MEMORY_CLAUDE_BIN).toBe(POISON.CLAUDE_CODE_EXECPATH)`; in the embed-helper test (`:149-154`) add that the helper's env has no `HARNESS_MEMORY_CLAUDE_BIN`.

`test/worker-pipeline.test.ts`:

```ts
test("a cached 'missing' from a worker without a binary does not stop a worker that has one", async () => {
  queueEpisode(s01);
  await worker({ provider: null });
  const store = composeStore({ paths, config, logger: silentWorkerLogger, clock });
  await store.read((db) => expect(getMeta(db, "last_probe_result")).toBe("missing"));
  clockNow = "2026-11-08T15:01:00.000Z";                                // one minute later: well inside PROBE_FAILURE_CACHE_MS
  const good = fakeProvider({ probe: "ok", extract: () => ({ status: "ok", raw: JSON.stringify(outputFixture([factFixture({ evidence_refs: ["e1"] })])) }) });
  const result = await worker({ provider: good });                      // fakeProvider returns the provider itself
  expect(good.probes).toBe(1);
  expect(result.processed).toHaveLength(1);
  expect(result.waiting).toBeNull();
  await store.read((db) => expect(getMeta(db, "last_probe_result")).toBe("ok"));
});
```

(`s01`, `queueEpisode`, `worker`, `fakeProvider`, `clockNow`, `composeStore`, `getMeta`, `outputFixture` and `factFixture` are the file's existing helpers and imports, used as the tests at `:233-276` and `:681-690` use them.)

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/core-process.test.ts test/ops-detached-spawn.test.ts test/worker-pipeline.test.ts`
Expected: FAIL (`workerEnv` is not exported; the second worker waits with reason `missing` and never probes).

- [ ] **Step 3: Implement**

- `workerEnv()` as documented. Update the comment at `:10-16`: the hint is the one host variable that reaches the worker, under the product's own name.
- `defaultSpawnWorker`: `spawnDetached(resolveWorkerScript(), [root, command], { cwd: root, env: workerEnv() })`.
- `leaseSession` (provider present):

```ts
const fresh = provider.name === "replay" ? null : readProbeCache(db, now);
const cached = fresh?.result === "missing" ? null : fresh;   // "missing" is a fact about another environment
result.probeCache = cached;
// the two lines that follow keep using `cached` unchanged, so needProbe becomes true
```

The no-provider branch (`:492-500`) is left as it is.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/core-process.test.ts test/ops-detached-spawn.test.ts test/worker-pipeline.test.ts test/providers.test.ts test/hook-bundle-imports.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/process.ts src/activation/snapshot-reader.ts src/dream/worker.ts test/
git commit -m "fix(worker): the hook passes the session's Claude binary on, and a cached 'missing' probe no longer blocks a worker that has one (0.6.0-rc.5)"
```

---

### Task 9: `hm import` prepares under the worker's lock

**Files:**
- Modify: `src/dream/worker.ts` — `WorkerOptions` (`:87`), round 0 of `runWorker` (after the `start` log line at `:1236`, before the `switch`)
- Modify: `src/cli/lib/worker-run.ts` — `RunCliWorkerOptions` (`:61`), `runCliWorker` (`:70-87`)
- Modify: `src/cli/context.ts` — `CliSeams` (`:19-36`)
- Modify: `src/cli/commands/import.ts` — the block at `:734-766`, the busy text in `renderImportReport` (`:598-601`); add `IMPORT_LOCK_RETRY_MS`
- Test: `test/worker-pipeline.test.ts` (beside the busy test at `:669-680`), `test/cli-import.test.ts`
- Stay green (no edit): `test/cli-import.test.ts:121,293`, `test/cli-import-auto-memory.test.ts:225,356,403` (`report.worker` shape and exit 0 when not busy)

**Interfaces:**
- Consumes: `acquireDirLock` (`src/db/locks.ts:274`), `EXIT_CODES.lock_busy` (75), `WORKER_LOCK_WAIT_MS` (5 000).
- Produces:

```ts
// src/dream/worker.ts
export interface WorkerOptions { /* existing fields */ onLocked?: () => Promise<void> | void }
//   called once, in round 0, while worker.lock is held and before the command runs; a throw is that round's error

// src/cli/lib/worker-run.ts
export interface RunCliWorkerOptions { /* existing fields */ workerLockWaitMs?: number; onLocked?: () => Promise<void> | void }

// src/cli/context.ts
export interface CliSeams { /* existing fields */ workerLockWaitMs?: number }   // tests: replaces both import waits

// src/cli/commands/import.ts
export const IMPORT_LOCK_RETRY_MS = 55_000;   // D11: 5 s first try + 55 s retry = the spec's 60 s
```

Exit code of a busy import: `EXIT_CODES.lock_busy`. Busy text of the report: `another worker holds worker.lock; nothing was imported. Run \`hm import\` again when it has finished.` Stderr note before the retry: `another worker holds worker.lock; waiting up to 55 s for it to finish`.

- [ ] **Step 1: Write the failing tests**

`test/worker-pipeline.test.ts` (add `inspectDirLock` to the `../src/db/locks` import at `:21`; pass the injected clock: `inspectDirLock` defaults to the wall clock, and next to the fixed `NOW` a held lock would read `stale`):

```ts
test("onLocked runs once, under worker.lock, before the command", async () => {
  const seen: string[] = [];
  const result = await worker({ onLocked: () => { seen.push(inspectDirLock(paths.workerLock, { now: clock }).state); } });
  expect(seen).toEqual(["held"]);
  expect(result.exitCode).toBe(0);
});
test("a busy worker never calls onLocked; a throw in onLocked is the run's error", async () => {
  const held = await acquireDirLock(paths.workerLock, { purpose: "test", waitMs: 0, now: clock });
  let calls = 0;
  try { expect((await worker({ onLocked: () => { calls += 1; } })).busy).toBe(true); } finally { held.release(); }
  expect(calls).toBe(0);
  const failed = await worker({ onLocked: () => { throw new Error("prepare failed"); } });
  expect(failed.exitCode).toBe(1);
  expect(failed.errors.join("\n")).toContain("prepare failed");
  expect(inspectDirLock(paths.workerLock, { now: clock }).state).toBe("free");
});
```

`test/cli-import.test.ts` (import `acquireDirLock` from `../src/db/locks`; every test below starts with the two lines the `--yes` test at `:113-115` starts with, `writeClaudeMd(); await seedProject(project, () => {});`, so the store holds no memory):

```ts
const hold = () => acquireDirLock(project.paths.workerLock, { purpose: "test", waitMs: 0, now: () => CLI_NOW });

test("a busy worker lock: nothing is imported, the command says so and exits 75", async () => {
  const held = await hold();
  try {
    const result = await runHm(project, ["import", "--yes", "--json"], clockOptions(CLI_NOW, { seams: { workerLockWaitMs: 30 } }));
    expect(result.code).toBe(75);
    expect(result.json<ImportReport>().worker).toMatchObject({ busy: true, processed: 0 });
    expect(result.stderr).toContain("waiting up to");
  } finally { held.release(); }
  expect(existsSync(project.paths.queueDir) ? readdirSync(project.paths.queueDir) : []).toEqual([]);
  expect(readdirSync(project.paths.dir).filter((name) => name.startsWith("import-"))).toEqual([]);
  expect(await readProject(project, (db) => new MemoryRepository(db).list().length)).toBe(0);
  // and the same import then succeeds with the lock free
  expect((await runHm(project, ["import", "--yes", "--json"], clockOptions(CLI_NOW))).code).toBe(0);
});

test("the text report no longer claims the bullets were queued", async () => {
  const held = await hold();
  try {
    const result = await runHm(project, ["import", "--yes"], clockOptions(CLI_NOW, { seams: { workerLockWaitMs: 30 } }));
    expect(result.stdout).toContain("nothing was imported");
    expect(result.stdout).not.toContain("bullets are queued");
  } finally { held.release(); }
});

test("a busy lock leaves parked verbatim episodes parked", async () => {
  // First run without a provider: two verbatim rows whose episodes are parked (the first half of the test at :246).
  const first = await runHm(project, ["import", "--yes", "--json"], clockOptions(CLI_NOW, { seams: { provider: null } }));
  expect(first.json<ImportReport>().verbatim).toHaveLength(2);
  const parked = () =>
    readProject(project, (db) => {
      const episodes = new EpisodeRepository(db);
      const provenance = new ProvenanceRepository(db);
      return new MemoryRepository(db).list().map((memory) => {
        const episode = episodes.getById(provenance.listForMemory(memory.id)[0]!.episodeId)!;
        return [memory.status, episode.status, episode.skipReason];
      });
    });
  const before = await parked();
  expect(before).toEqual([
    ["active", "skipped", IMPORT_VERBATIM_SKIP_REASON],
    ["active", "skipped", IMPORT_VERBATIM_SKIP_REASON],
  ]);
  // Second run WITH a provider while the lock is held: today it requeues the parked episodes before it finds the lock busy.
  const held = await hold();
  try {
    const busy = await runHm(project, ["import", "--yes", "--json"], clockOptions(CLI_NOW, { seams: { provider: importProvider(), workerLockWaitMs: 30 } }));
    expect(busy.code).toBe(75);
    expect(busy.json<ImportReport>().retyped).toEqual([]);
  } finally { held.release(); }
  expect(await parked()).toEqual(before);                         // still parked: none is "queued"
});

test("the retry takes the lock when the other worker finishes in time", async () => {
  const held = await hold();
  let stdout = "";
  const code = await runCli(["import", "--yes", "--json", "--root", project.root], {
    cwd: project.root, env: project.env, isTTY: false, ...clockOptions(CLI_NOW, { seams: { provider: null, workerLockWaitMs: 2_000 } }),
    streams: { stdout: (text) => { stdout += text; }, stderr: (text) => { if (text.includes("waiting up to")) held.release(); } },
  });
  expect(code).toBe(0);
  expect((JSON.parse(stdout) as ImportReport).worker).toMatchObject({ busy: false });
});
```

(In the last test the first attempt waits the full 2 s before the note releases the lock; set the test timeout to 10 s.)

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/worker-pipeline.test.ts test/cli-import.test.ts`
Expected: FAIL (`onLocked` is not an option; the busy import exits 0 and prints "the bullets are queued").

- [ ] **Step 3: Implement the worker step and the wrapper**

`runWorker`, round 0, inside the `try` and before the `switch`: `await options.onLocked?.();`. `runCliWorker` forwards `workerLockWaitMs` and `onLocked` to `runWorker`.

- [ ] **Step 4: Rework the import block**

```
descriptorFile = <as today>
attempt(waitMs) = runCliWorker(ctx, { command: "import", args: [descriptorFile], provider, config, maxLoops,
    workerLockWaitMs: waitMs,
    onLocked: async () => {
        if (resolved?.provider) requeued = new Set(<the requeue writeDb of :739-745>);
        writeFileSync(descriptorFile, JSON.stringify(descriptors), "utf8");
    } })
try {
    worker = await attempt(ctx.seams.workerLockWaitMs ?? WORKER_LOCK_WAIT_MS)
    if (worker.busy) {
        ctx.out.note(<the stderr note>)
        worker = await attempt(ctx.seams.workerLockWaitMs ?? IMPORT_LOCK_RETRY_MS)
    }
} finally { rmSync(descriptorFile, { force: true }) }
report.worker = <as today>
if (worker.busy) { ctx.out.result(report, renderImportReport); return EXIT_CODES.lock_busy; }
```

Nothing is written before the lock is held, so a busy outcome has nothing to undo. Replace the busy sentence in `renderImportReport`.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run test/worker-pipeline.test.ts test/cli-import.test.ts test/cli-import-auto-memory.test.ts test/docs-cli-reference.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/dream/worker.ts src/cli/lib/worker-run.ts src/cli/context.ts src/cli/commands/import.ts test/
git commit -m "fix(import): prepare under the worker's lock, retry for a minute, and exit non-zero when nothing was imported (0.6.0-rc.5)"
```

---
### Task 10: The CLI resolves through the workspace

**Files:**
- Modify: `src/cli/lib/paths.ts` — `resolveCliPaths` (`:31-50`); add `CliResolution`, `resolveCliWorkspace`, `workspaceNotice`
- Modify: `src/cli/context.ts` — `CommandContext` (`:38`)
- Modify: `src/cli/lib/output.ts` — `Printer` (`:21-36`)
- Modify: `src/cli/main.ts` — path resolution and context construction (`:138-169`)
- Modify: `src/cli/lib/args.ts` — the `root` description (`:35`)
- Modify: `src/cli/commands/status.ts` — the not-installed text (`:84`), the line returned by `collectStatus`
- Modify: `test/helpers/cli-run.ts` — add `runHmAt`
- Create: `test/cli-worktree.test.ts`
- Test: `test/cli-paths.test.ts`
- Stay green (no edit): `test/cli-install.test.ts:123` and `test/cli-dist-smoke.test.ts:39` (`stderr` is `""` outside a worktree), `test/cli-doctor-status.test.ts:137,156,183` and `test/cli-recall.test.ts:172` (exact status lines), `test/cli-doctor-status.test.ts:162` (`not installed`, exit 1)

**Interfaces:**
- Consumes: `resolveWorkspace`, `Workspace` (Task 1); `workspaceLabel` (Task 3); `findProjectRoot`, `resolvePaths` (`src/core/paths.ts`).
- Produces:

```ts
// src/cli/lib/paths.ts
export interface CliResolution {
  paths: HarnessPaths;
  /** Resolved from the cwd, also when --root / --db name the root (D12). */
  workspace: Workspace;
  /** True when --root, or a --db inside a `.harness-memory` directory, named the root. */
  literal: boolean;
}
export function resolveCliWorkspace(options: CliPathOptions): CliResolution;
export function resolveCliPaths(options: CliPathOptions): HarnessPaths;   // kept: resolveCliWorkspace(options).paths
/** `workspace <label> (worktree of <main>)`, `workspace <label> (linked worktree without a main checkout)`, or null outside a linked worktree. */
export function workspaceNotice(workspace: Workspace): string | null;

// src/cli/context.ts
export interface CommandContext { /* existing fields */ workspace: Workspace; literalRoot: boolean }

// src/cli/lib/output.ts
export class Printer { /* existing members */ setJsonFields(fields: Record<string, unknown> | null): void }
//   in JSON mode `result(value)` prints { ...value, ...fields } when value is a plain (non-array) object
```

JSON field: `workspace: { name: string; worktree: string; main: string | null; origin: StoreOrigin }`, present only when the cwd is inside a linked worktree.

Root without `--root` / store-dir `--db`: `ws.store ?? (ws.origin === "none" ? ws.main : findProjectRoot(cwd))`. A loose `--db` replaces only the three database files, as today.

- [ ] **Step 1: Write the failing tests**

`test/helpers/cli-run.ts`:

```ts
/** `runHm` without the forced `--root`, run from `cwd`. */
export async function runHmAt(project: CliProject, cwd: string, argv: readonly string[], options: RunHmOptions = {}): Promise<HmResult>;
```

(Factor `runHm`'s body so both share it; `runHm` keeps appending `--root project.root` and `cwd: project.root`.)

`test/cli-paths.test.ts` (fixture from `test/helpers/worktree-fixture.ts`):

```ts
describe("resolveCliWorkspace", () => {
  // m has a store; sibling = writeLinkedWorktree(m, join(b, "repo-x"))
  test("the cwd decides: a sibling worktree resolves to the repository's store", () => {
    expect(resolveCliWorkspace({ cwd: join(sibling, "src") })).toMatchObject({ paths: { root: m }, literal: false, workspace: { origin: "repository", worktree: sibling } });
  });
  test("--root and a --db inside .harness-memory are literal; the workspace still describes the cwd", () => {
    expect(resolveCliWorkspace({ cwd: sibling, root: sibling })).toMatchObject({ paths: { root: sibling }, literal: true, workspace: { origin: "repository" } });
    expect(resolveCliWorkspace({ cwd: m, db: join(sibling, ".harness-memory", "memory.sqlite") })).toMatchObject({ paths: { root: sibling }, literal: true });
  });
  test("a loose --db replaces only the database file", () => {
    const res = resolveCliWorkspace({ cwd: sibling, db: join(b, "loose.sqlite") });
    expect(res).toMatchObject({ paths: { root: m, db: join(b, "loose.sqlite") }, literal: false });
  });
  test("no store anywhere: a worktree resolves to its main checkout, a plain directory as today", () => {
    // a second fixture without a store
    expect(resolveCliWorkspace({ cwd: sibling2 }).paths.root).toBe(m2);
    expect(resolveCliWorkspace({ cwd: join(m2, "src") }).paths.root).toBe(m2);          // nearest .git, as today
  });
  test("workspaceNotice", () => {
    expect(workspaceNotice(resolveWorkspace(sibling))).toBe(`workspace repo-x (worktree of ${m})`);
    expect(workspaceNotice(resolveWorkspace(m))).toBeNull();
    // bare layout (row 15 of the Task 1 matrix): "workspace bw (linked worktree without a main checkout)"
  });
});
```

Create `test/cli-worktree.test.ts`:

```ts
let project: CliProject;   // createCliProject(); seedProject(project, () => undefined, CLI_NOW) so the store exists at project.root
let wt: string;            // writeLinkedWorktree(project.root, join(dirname(project.root), "project-wt"))

describe("commands run from a linked worktree (rc.5 §3)", () => {
  test("use the repository's store, note the workspace on stderr and add it to JSON results", async () => {
    const result = await runHmAt(project, wt, ["status", "--json"], clockOptions(CLI_NOW));
    const report = result.json<StatusReport & { workspace?: unknown }>();
    expect(report.root).toBe(project.root);
    expect(report.installed).toBe(true);
    expect(report.workspace).toEqual({ name: "project-wt", worktree: wt, main: project.root, origin: "repository" });
    expect(result.stderr).toContain(`workspace project-wt (worktree of ${project.root})`);
  });
  test("hm status adds the workspace to its line", async () => {
    const result = await runHmAt(project, join(wt), ["status"], clockOptions(CLI_NOW));
    expect(result.stdout.trim()).toMatch(/ \| workspace project-wt$/);
  });
  test("the main checkout prints no notice and has no workspace field", async () => {
    const result = await runHmAt(project, project.root, ["status", "--json"], clockOptions(CLI_NOW));
    expect(result.stderr).toBe("");
    expect(result.json()).not.toHaveProperty("workspace");
  });
  test("--root reaches a worktree-local root literally", async () => {
    const result = await runHmAt(project, wt, ["status", "--json", "--root", wt], clockOptions(CLI_NOW));
    expect(result.code).toBe(1);
    expect(result.json<StatusReport>()).toMatchObject({ root: wt, installed: false });
  });
  test("not installed, in a worktree: the message names the main checkout and hm install", async () => {
    // a second createCliProject() that is never seeded, with its own linked worktree wt2
    const result = await runHmAt(bare, wt2, ["status"], clockOptions(CLI_NOW));
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("not installed: no database at");
    expect(result.stdout).toContain(`the main checkout of this worktree is ${bare.root}`);
    expect(result.stdout).toContain("hm install --host claude");
    expect(existsSync(join(wt2, ".harness-memory"))).toBe(false);
    expect(existsSync(join(bare.root, ".harness-memory"))).toBe(false);
  });
  test("hm import reads its default file from the repository and names it", async () => {
    writeFileSync(join(project.root, "CLAUDE.md"), "- Use pnpm, never npm, in this repository.\n");
    writeFileSync(join(wt, "CLAUDE.md"), "- A worktree-local draft that must not be read.\n");
    const report = (await runHmAt(project, wt, ["import", "--dry-run", "--json"], clockOptions(CLI_NOW))).json<ImportReport>();
    expect(report.file).toBe(join(project.root, "CLAUDE.md"));
  });
  test("hm memory:why --tool finds the store and the canonical target without --root (Task 5's call, minus --root)", async () => {
    const result = await runHmAt(project, wt, ["memory:why", "--tool", "Edit", "--target", join(wt, "pnpm-lock.yaml"), "--json"], clockOptions(CLI_NOW));
    expect(result.json<{ target: { target: string; scopeRefs: string[] } }>().target).toMatchObject({ target: "pnpm-lock.yaml", scopeRefs: ["pnpm-lock.yaml"] });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/cli-paths.test.ts test/cli-worktree.test.ts`
Expected: FAIL (`resolveCliWorkspace` is not exported; from the worktree `report.root` is the worktree and `installed` is false).

- [ ] **Step 3: Implement the resolution and the context**

- `resolveCliWorkspace` as specified above; `resolveCliPaths` delegates to it.
- `main.ts`: replace the `resolveCliPaths` call with `resolveCliWorkspace`; put `workspace` and `literalRoot` on the context; when `workspaceNotice(workspace)` is not null, `printer.note(notice)` once before `command.run` and `printer.setJsonFields({ workspace: { name: workspaceLabel(workspace), worktree: workspace.worktree, main: workspace.main, origin: workspace.origin } })`.
- `Printer.setJsonFields` / `result` as declared (arrays and non-objects are printed unchanged).
- `args.ts:35`: `Project root, taken literally (default: the store of the repository the current directory belongs to)`.

- [ ] **Step 4: `hm status`**

- Not installed (`status.ts:84`): when `ctx.workspace.worktree !== null && ctx.workspace.main !== null && !ctx.literalRoot`, the text is ``not installed: no database at ${db} (the main checkout of this worktree is ${main}) — run `hm install --host claude` ``; otherwise today's text.
- `collectStatus`: after `buildStatusLine`, when there is no problem and `workspaceLabel(ctx.workspace)` is not null, append `` ` | workspace ${label}` `` to `report.line`. `StatusReport` gets no new field (the JSON `workspace` object is the printer's).

- [ ] **Step 5: Run the tests**

Run: `npx vitest run test/cli-paths.test.ts test/cli-worktree.test.ts test/cli-doctor-status.test.ts test/cli-recall.test.ts test/cli-install.test.ts test/cli-import.test.ts test/cli-db.test.ts test/docs-cli-reference.test.ts test/cli-registry.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm run build && npm test`
Expected: PASS (`test/cli-dist-smoke.test.ts` still sees an empty stderr for a plain project).

- [ ] **Step 6: Commit**

```bash
git add src/cli/lib/paths.ts src/cli/context.ts src/cli/lib/output.ts src/cli/main.ts src/cli/lib/args.ts src/cli/commands/status.ts test/helpers/cli-run.ts test/cli-paths.test.ts test/cli-worktree.test.ts
git commit -m "feat(cli): commands run from a worktree use the repository's store and say so (0.6.0-rc.5)"
```

---

### Task 11: `hm install` and `hm uninstall` in a linked worktree

**Files:**
- Modify: `src/cli/commands/install.ts` — `InstallReport` (`:74`), `renderInstallReport` (`:373-411`), `runInstall` (`:415-589`); add `resolveInstallTarget`
- Modify: `src/cli/commands/uninstall.ts` — the start of `runUninstall` (`:143`)
- Test: `test/cli-worktree.test.ts` (new `describe` blocks), `test/cli-install.test.ts:234-256` (rewritten)
- Stay green (no edit): the rest of `test/cli-install.test.ts` (`:123` `stderr` `""`, `:258-271` a broken pointer is not a worktree)

**Interfaces:**
- Consumes: `ctx.workspace`, `ctx.literalRoot` (Task 10); `resolveWorkspace`, `pathKey`, `resolvePaths` (Task 1); `usageError`, `CliInputError`, `guard` (`src/cli/lib/cli-error.ts`).
- Produces:

```ts
// src/cli/commands/install.ts
export interface InstallTarget {
  paths: HarnessPaths;
  /** The linked worktree the command was run from when it installs for the repository, else null. */
  worktree: string | null;
  /** `<worktree>/.harness-memory` when it exists and is not the target store, else null. */
  fork: string | null;
}
/** Throws usageError (exit 2) for a literal root inside a linked worktree that has a main checkout. */
export function resolveInstallTarget(ctx: CommandContext): InstallTarget;
export interface InstallReport { /* existing fields */ worktree: string | null; fork: { path: string; commands: string[] } | null }
```

Rules (§3, D12, D15, D17):

| Situation | Outcome |
|---|---|
| literal root (`--root`, store-dir `--db`) and `resolveWorkspace(ctx.paths.root)` has `worktree` and `main` | refused, exit 2: `<root> is in a linked worktree of <main>; harness-memory is installed once per repository`, hint ``run `hm install --host claude` from the worktree, or pass --root <main>`` |
| not literal, `ctx.workspace.origin === "fork"` | target `resolvePaths(ctx.workspace.main)`; config loaded from the target |
| not literal, any other origin | target `ctx.paths` (for `none` Task 10 already resolved the main checkout) |
| target chosen, `--hook-script` not given, `ctx.workspace` has `worktree` and `main`, origin is `repository`, `fork` or `none`, and the effective hook script lies under the worktree (`pathKey` prefix at a `/` boundary) | refused, exit 1: `the hook script <path> is inside the worktree <worktree>; it would be registered for every checkout and is deleted with the worktree`, hint `install harness-memory outside the worktree, or pass --hook-script <path>` |
| `hm uninstall`, not literal, `ctx.workspace` has `worktree` and `main` | refused, exit 2: `hm uninstall needs --root in a linked worktree`, then two notes: ``hm uninstall --root <main>    (the repository's install: affects every checkout)`` and ``hm uninstall --root <worktree>    (a store local to this worktree)`` |

Fork commands in the report, in this order: `hm memory:export --root <worktree>`, `hm uninstall --purge --root <worktree>`.

- [ ] **Step 1: Write the failing tests**

`test/cli-worktree.test.ts` (`INSTALL = ["install", "--host", "claude", "--skip-probe"]`; `fresh` is an unseeded `createCliProject()` with `fwt = writeLinkedWorktree(fresh.root, join(dirname(fresh.root), "project-wt"))`):

```ts
describe("hm install from a linked worktree", () => {
  test("no store anywhere: installs at the main checkout and names both directories", async () => {
    const result = await runHmAt(fresh, join(fwt), [...INSTALL, "--json"], clockOptions(CLI_NOW));
    const report = result.json<InstallReport>();
    expect(result.code).toBe(0);
    expect(report).toMatchObject({ root: fresh.root, worktree: fwt, fork: null, settings_file: join(fresh.root, ".claude", "settings.local.json") });
    expect(existsSync(fresh.paths.db)).toBe(true);
    expect(existsSync(join(fwt, ".harness-memory"))).toBe(false);
    expect(existsSync(join(fwt, ".claude"))).toBe(false);
    expect(JSON.parse(readFileSync(fresh.paths.manifest, "utf8"))).toMatchObject({ root: fresh.root });
    const text = await runHmAt(fresh, fwt, INSTALL, clockOptions(CLI_NOW));
    expect(text.stdout).toContain(fresh.root);
    expect(text.stdout).toMatch(new RegExp(`worktree\\s+.*project-wt`));
  });

  test("a fork at the worktree root is reported with the commands that reach it, and never touched", async () => {
    mkdirSync(join(fwt, ".harness-memory"), { recursive: true });
    writeFileSync(join(fwt, ".harness-memory", "memory.sqlite"), "fork-bytes");
    const result = await runHmAt(fresh, fwt, [...INSTALL, "--json"], clockOptions(CLI_NOW));
    expect(result.json<InstallReport>()).toMatchObject({
      root: fresh.root,
      fork: { path: join(fwt, ".harness-memory"), commands: [`hm memory:export --root ${fwt}`, `hm uninstall --purge --root ${fwt}`] },
    });
    expect(readFileSync(join(fwt, ".harness-memory", "memory.sqlite"), "utf8")).toBe("fork-bytes");
    expect(readdirSync(join(fwt, ".harness-memory"))).toEqual(["memory.sqlite"]);
  });

  test("the repository already has a store: the install acts on it", async () => {
    await runHm(fresh, INSTALL, clockOptions(CLI_NOW));
    const again = await runHmAt(fresh, join(fwt, "."), [...INSTALL, "--json"], clockOptions(CLI_NOW));
    expect(again.json<InstallReport>()).toMatchObject({ root: fresh.root, worktree: fwt });
    expect(existsSync(join(fwt, ".harness-memory"))).toBe(false);
  });

  test.each([
    ["--root <worktree>", (w: string) => ["--root", w]],
    ["--root <worktree>/sub", (w: string) => ["--root", join(w, "sub")]],
    ["--db <worktree>/.harness-memory/memory.sqlite", (w: string) => ["--db", join(w, ".harness-memory", "memory.sqlite")]],
  ])("%s is refused and names the main checkout", async (_name, flags) => {
    const result = await runHmAt(fresh, fresh.root, [...INSTALL, ...flags(fwt)], clockOptions(CLI_NOW));
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(fresh.root);
    expect(existsSync(join(fwt, ".harness-memory"))).toBe(false);
    expect(existsSync(fresh.paths.dir)).toBe(false);
  });

  test("refused when the hook script lives inside the worktree; --hook-script overrides", async () => {
    const local = join(fwt, "node_modules", "harness-memory");
    cpSync(fresh.packageDir, local, { recursive: true });
    const script = join(local, "dist", "hook.js");
    const refused = await runHmAt(fresh, fwt, INSTALL, clockOptions(CLI_NOW, { seams: { hookScript: script } }));
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("--hook-script");
    expect(existsSync(fresh.paths.dir)).toBe(false);
    const forced = await runHmAt(fresh, fwt, [...INSTALL, "--hook-script", script, "--json"], clockOptions(CLI_NOW));
    expect(forced.code).toBe(0);
    expect(forced.json<InstallReport>().hook_script).toBe(script);
  });
});

describe("hm uninstall from a linked worktree", () => {
  test("without --root it is refused and prints the two explicit commands", async () => {
    await runHm(fresh, INSTALL, clockOptions(CLI_NOW));
    const result = await runHmAt(fresh, fwt, ["uninstall"], clockOptions(CLI_NOW));
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`hm uninstall --root ${fresh.root}`);
    expect(result.stderr).toContain(`hm uninstall --root ${fwt}`);
    expect(existsSync(fresh.paths.manifest)).toBe(true);
  });
  test("--purge --root <worktree> removes only the worktree's directory", async () => {
    await runHm(fresh, INSTALL, clockOptions(CLI_NOW));
    mkdirSync(join(fwt, ".harness-memory"), { recursive: true });
    writeFileSync(join(fwt, ".harness-memory", "memory.sqlite"), "fork-bytes");
    const result = await runHmAt(fresh, fwt, ["uninstall", "--purge", "--root", fwt], clockOptions(CLI_NOW));
    expect(result.code).toBe(0);
    expect(existsSync(join(fwt, ".harness-memory", "memory.sqlite"))).toBe(false);
    expect(existsSync(fresh.paths.db)).toBe(true);
    expect(existsSync(fresh.paths.manifest)).toBe(true);
  });
  test("--root <main> uninstalls the repository's install", async () => {
    await runHm(fresh, INSTALL, clockOptions(CLI_NOW));
    expect((await runHmAt(fresh, fwt, ["uninstall", "--root", fresh.root], clockOptions(CLI_NOW))).code).toBe(0);
    expect(existsSync(fresh.paths.manifest)).toBe(false);
  });
});
```

`test/cli-install.test.ts:234-256`, rewritten as two tests on the same hand-built trees:

```ts
test("install --root <linked worktree> is refused and names the main checkout", async () => {
  // the existing fixture: project.root is a linked worktree of <base>/main
  const result = await runHm(project, INSTALL_ARGS);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain(join(dirname(project.root), "main"));
  expect(existsSync(project.paths.manifest)).toBe(false);
});
test("a worktree of a bare repository installs in place and follows the pointer to the common directory's exclude file", async () => {
  // common directory <base>/bare.git with worktrees/project/{commondir "..\/..", gitdir}; project.root/.git is the pointer file
  const result = await runHm(project, INSTALL_ARGS);
  expect(result.code).toBe(0);
  expect(readFileSync(join(dirname(project.root), "bare.git", "info", "exclude"), "utf8")).toContain(".harness-memory");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/cli-worktree.test.ts test/cli-install.test.ts`
Expected: FAIL (the fork case creates nothing at the main checkout; `--root <worktree>` installs; `hm uninstall` from the worktree removes the repository's manifest).

- [ ] **Step 3: Implement `resolveInstallTarget` and use it everywhere in `runInstall`**

`resolveInstallTarget` applies the first three rows of the table. `runInstall` then works on `const run = { ...ctx, paths: target.paths, config: <config loaded from target.paths.config the way main.ts loads it> }` for every step that reads `ctx.paths` or `ctx.config` today (`:448-584`: manifest, auto-memory detection, directories and config, store, settings file, git exclude, probe, self-test, report). The hook-script refusal (fourth row) sits beside the `PER_VERSION_PATH` warning (`:440-444`), before anything is written. The whole body runs inside `guard(ctx, …)` so the hints print.

- [ ] **Step 4: Report the worktree and the fork**

`InstallReport.worktree` / `fork` from the target. `renderInstallReport` adds, after the `project` line: `  worktree    <worktree> (installed for the repository)` and, for a fork, `  fork        <path> is not used while the repository has a store` followed by one indented line per command. Nothing under the fork is read or written.

- [ ] **Step 5: Refuse `hm uninstall` without `--root` in a linked worktree**

At the top of `runUninstall`: the last row of the table, `ctx.out.error` for the message and `ctx.out.note` for each command line, return `EXIT_USAGE`.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run test/cli-worktree.test.ts test/cli-install.test.ts test/cli-doctor-status.test.ts test/cli-registry.test.ts test/docs-cli-reference.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm run build && npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/cli/commands/install.ts src/cli/commands/uninstall.ts test/cli-worktree.test.ts test/cli-install.test.ts
git commit -m "feat(cli): hm install installs for the repository from a worktree; hm uninstall there needs an explicit root (0.6.0-rc.5)"
```

---

### Task 12: Only `hm install` creates a database

**Files:**
- Modify: `src/cli/commands/db-migrate.ts` — `runDbMigrate` (`:45`)
- Modify: `src/cli/commands/snapshot-rebuild.ts` — `runSnapshotRebuild` (`:47`)
- Modify: `src/cli/lib/db-access.ts` — the doc comment and hint of `requireDatabase` (`:23-26`)
- Modify: `src/cli/lib/store.ts` — the `DatabaseMissingError` hint (`:88`)
- Test: `test/cli-db.test.ts:63-68,112-124,160-187`; the comment at `test/cli-memory.test.ts:50`
- Stay green (no edit): `test/ops-parallel-hooks.test.ts:223` (a seeded database with a busy lock still exits 75), `test/cli-recall.test.ts:151`, `test/cli-memory.test.ts:386`, `test/cli-pipeline.test.ts:191` (`no database` on stderr)

**Interfaces:**
- Consumes: `requireDatabase` (`src/cli/lib/db-access.ts:24`), `guard` (`src/cli/lib/cli-error.ts:48`).
- Produces: no new symbol. Both commands exit 1 with `no database at <path>` and the hint ``run `hm install --host claude` first`` before any store object is created, so no `.harness-memory/` directory appears.

- [ ] **Step 1: Write the failing tests**

`test/cli-db.test.ts`:

```ts
test.each(["db:migrate", "snapshot:rebuild"])("%s refuses a missing database and creates nothing", async (command) => {
  const result = await runHm(project, [command]);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("no database at");
  expect(result.stderr).toContain("hm install --host claude");
  expect(result.stderr).not.toContain("db:migrate`) first");
  expect(existsSync(project.paths.dir)).toBe(false);
});
```

This replaces the test at `:63-68` ("creates a fresh database when none exists").

The test at `:112-124` creates its store with `await seedProject(project, () => undefined);` (imported from `./helpers/cli-seed`) instead of its first line, `db:migrate`; a seeded store has its snapshot, and every other line of the test stays.

The `--db` test at `:160-187` keeps **every** assertion it has. Only its two targets get a database first, and never by seeding `project.root` (the test asserts `existsSync(project.paths.db) === false`, and `db:migrate` on a current database is a no-op that builds no snapshot). Each target gets the v0.5 fixture the first test of the file uses, so the migration really runs and builds the snapshot the test looks for:

```ts
// before the first runCli call (the directory is already created at :162)
copyFileSync(LEGACY_FIXTURES.v9, join(other, ".harness-memory", "memory.sqlite"));
// … unchanged: code 0, `db`, `<other>/.harness-memory/snapshot/active.v1.json` exists, project.paths.db does not …
expect(JSON.parse(stdout).from).toBe(9);                 // added: the migration ran on that file

// before the second runCli call
copyFileSync(LEGACY_FIXTURES.v9, loose);
// … unchanged: code 0, `db` is `loose`, `loose` exists, project.paths.snapshotActive exists …
expect(JSON.parse(stdout).from).toBe(9);                 // added
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/cli-db.test.ts`
Expected: FAIL (both commands exit 0 and create `.harness-memory/`).

- [ ] **Step 3: Implement**

`runDbMigrate` and `runSnapshotRebuild`: `return guard(ctx, async () => { requireDatabase(ctx); /* today's body */ });`. Change the two hints to ``run `hm install --host claude` first``, and the `requireDatabase` doc comment to say that only `hm install` creates the database. Then `grep -rn "db:migrate" src test README.md README.ko.md docs` and read every hit: fix each sentence that says or implies that `db:migrate` creates a database. The comment at `test/cli-memory.test.ts:50` is one (`(install / db:migrate do)` becomes `(only install does)`); the files under `docs/redesign/` that describe rc.1–rc.4 are history and stay as written.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/cli-db.test.ts test/ops-parallel-hooks.test.ts test/cli-recall.test.ts test/cli-memory.test.ts test/cli-pipeline.test.ts test/docs-cli-reference.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cli/commands/db-migrate.ts src/cli/commands/snapshot-rebuild.ts src/cli/lib/db-access.ts src/cli/lib/store.ts test/cli-db.test.ts test/cli-memory.test.ts
git commit -m "fix(cli): db:migrate and snapshot:rebuild refuse a missing database; only hm install creates one (0.6.0-rc.5)"
```

---

### Task 13: `hm doctor` in a repository with worktrees

**Files:**
- Modify: `src/cli/commands/doctor.ts` — `Facts` (`:112`), `collectFacts` (`:124`), `buildChecks` (`:141`: after `install.state_ignore` at `:215-224`, after `hooks.reindex_requested` at `:273`, after `db.file` at `:284-294`)
- Modify: `src/cli/lib/diagnostics.ts` — `DbFacts` (`:45`), `readDbFacts` (`:65`)
- Test: `test/cli-doctor-status.test.ts`, `test/cli-worktree.test.ts`
- Stay green (no edit): `test/cli-doctor-status.test.ts:380-396` (`install.settings` directly follows `install.version`), `:227-228`, `:348-349`

**Interfaces:**
- Consumes: `ctx.workspace`, `ctx.literalRoot` (Task 10); `resolveWorkspace`, `repositoryOf`, `pathKey` (Task 1); `listLinkedWorktrees`, `WorktreeRoot` (Task 4; called directly, no cache: D8).
- Produces:

```ts
// src/cli/lib/diagnostics.ts
export interface DbFacts { /* existing fields */ worktreePrefixed: Array<{ id: string; status: "active" | "candidate" }> }
// src/cli/commands/doctor.ts
interface Facts { /* existing fields */ workspace: { resolved: Workspace; commonDir: string | null; linked: WorktreeRoot[]; local: string[] } }
```

`resolved` is `ctx.literalRoot ? resolveWorkspace(ctx.paths.root) : ctx.workspace`; `commonDir` is `resolved.commonDir ?? repositoryOf(resolved)?.commonDir ?? null`; `linked` is `listLinkedWorktrees(commonDir)` (empty without one); `local` is every linked root, other than the store root by `pathKey`, whose `.harness-memory` is a directory.

| Check | Status | Emitted | Summary | Detail |
|---|---|---|---|---|
| `store.workspace` | info | always, after `install.state_ignore` | `store <root>; checkout <resolved.worktree ?? the repository's main checkout ?? "not a git checkout">; <n> linked worktree(s)` plus `; no main checkout` when `resolved.worktree !== null && resolved.main === null` | none |
| `store.worktree_local` | warn | only when `local` is not empty, after `store.workspace` | `<n> linked worktree(s) hold their own .harness-memory/: ignored while the repository has a store, deleted with the worktree` | the paths |
| `hooks.worktree_reach` | warn when `linked.length > 0` or `resolved.worktree !== null`, else info (D14) | only when `ctx.platform === "win32"` and the manifest's scope is `project`, after `hooks.reindex_requested` | ``Claude Code CLI sessions in a worktree do not load project-scope hooks on Windows; use the desktop app, or run `hm install --host claude --user` `` | none |
| `scope.worktree_prefixed` | warn | only when rows exist, after `db.file` | `<n> memory row(s) carry a .claude/worktrees/<name>/ prefix from before 0.6.0-rc.5` | `hm memory:demote <id>` per active row, `hm memory:reject <id>` per candidate row |

`(s)` in the summaries stands for a real plural: `1 linked worktree`, `2 linked worktrees`, `1 memory row carries`, `3 memory rows carry`.

Query (in `readDbFacts`, empty when the database is missing or needs a migration):

```sql
SELECT id, status FROM memories
WHERE status IN ('active', 'candidate')
  AND (scope_glob LIKE '%.claude/worktrees/%' OR trigger_signature_json LIKE '%.claude/worktrees/%')
ORDER BY id LIMIT 50
```

- [ ] **Step 1: Write the failing tests**

`test/cli-doctor-status.test.ts` (the file's `install()`, `checkOf`, `INSTALL_ARGS` and `AT_NOW` helpers; `AT_NOW` is already a `RunHmOptions` object, so it is passed as is and `platform` is spread beside it; the file does not import `clockOptions`):

```ts
test("store.workspace reports the store, the checkout and the linked worktrees", async () => {
  await install();
  writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
  writeLinkedWorktree(project.root, join(project.root, ".claude", "worktrees", "wt-b"));
  const report = (await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>();
  const check = checkOf(report, "store.workspace");
  expect(check.status).toBe("info");
  expect(check.summary).toContain(project.root);
  expect(check.summary).toContain("2 linked worktrees");
  expect(report.checks.some((c) => c.id === "store.worktree_local")).toBe(false);
});

test("store.worktree_local lists worktrees that hold their own store", async () => {
  await install();
  const wt = writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
  mkdirSync(join(wt, ".harness-memory"));
  const check = checkOf((await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>(), "store.worktree_local");
  expect(check.status).toBe("warn");
  expect(check.detail?.join("\n")).toContain("wt-a");
});

test("hooks.worktree_reach: Windows and project scope only; a warning once the repository has a worktree", async () => {
  await install();
  const run = async (platform: NodeJS.Platform) => (await runHm(project, ["doctor", "--json"], { ...AT_NOW, platform })).json<DoctorReport>();
  expect((await run("linux")).checks.some((c) => c.id === "hooks.worktree_reach")).toBe(false);
  expect(checkOf(await run("win32"), "hooks.worktree_reach").status).toBe("info");
  writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
  const check = checkOf(await run("win32"), "hooks.worktree_reach");
  expect(check.status).toBe("warn");
  expect(check.summary).toContain("hm install --host claude --user");
});

test("hooks.worktree_reach is absent for a --user install", async () => {
  expect((await runHm(project, [...INSTALL_ARGS, "--user"])).code).toBe(0);    // writes under project.configDir (CLAUDE_CONFIG_DIR), never the real ~/.claude
  writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
  const report = (await runHm(project, ["doctor", "--json"], { ...AT_NOW, platform: "win32" })).json<DoctorReport>();
  expect(report.checks.some((c) => c.id === "hooks.worktree_reach")).toBe(false);
});

test("scope.worktree_prefixed lists rows learned in a nested worktree before rc.5", async () => {
  await install();
  // Seed three rows the way `seedDatabase` does (createCliStore + withWriteLock + MemoryRepository.create), keeping the ids:
  //   activeId:    humanMemory({ status: "active",    scopeGlob: ".claude/worktrees/x/src/**" })
  //   candidateId: humanMemory({ status: "candidate", scopeGlob: "**/*", triggerSignature: <a path signature whose pattern is ".claude/worktrees/x/lib/a.ts"> })
  //   (ignored)    humanMemory({ status: "active",    scopeGlob: "src/**" })
  const check = checkOf((await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>(), "scope.worktree_prefixed");
  expect(check.status).toBe("warn");
  expect(check.detail).toEqual([`hm memory:demote ${activeId}`, `hm memory:reject ${candidateId}`].sort());
});

test("no prefixed rows: the check is not emitted; the order around install.version is unchanged", async () => {
  await install();
  const ids = (await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>().checks.map((c) => c.id);
  expect(ids).not.toContain("scope.worktree_prefixed");
  expect(ids[ids.indexOf("install.version") + 1]).toBe("install.settings");
  expect(ids.indexOf("store.workspace")).toBe(ids.indexOf("install.state_ignore") + 1);
});
```

`test/cli-worktree.test.ts`:

```ts
test("hm doctor from a worktree checks the repository's store and names the worktree as the checkout", async () => {
  const report = (await runHmAt(project, wt, ["doctor", "--json"], clockOptions(CLI_NOW))).json<DoctorReport>();
  expect(report.root).toBe(project.root);
  expect(report.checks.find((c) => c.id === "store.workspace")?.summary).toContain(wt);
});
test("a worktree of a bare repository says there is no main checkout", async () => {
  const f = buildRow(15);                                   // <base>/bare.git and its linked worktree <base>/bw, which holds its own store
  try {
    const report = (await runHmAt(project, join(f.base, "bw"), ["doctor", "--json"], clockOptions(CLI_NOW))).json<DoctorReport>();
    expect(report.root).toBe(join(f.base, "bw"));
    expect(report.checks.find((c) => c.id === "store.workspace")?.summary).toContain("1 linked worktree; no main checkout");
  } finally {
    f.cleanup();
  }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/cli-doctor-status.test.ts test/cli-worktree.test.ts`
Expected: FAIL (`checkOf` throws: no check `store.workspace`).

- [ ] **Step 3: Implement**

`collectFacts` fills `workspace` as defined under Interfaces; `readDbFacts` runs the query; `buildChecks` emits the four checks at the positions in the table. Sort the `scope.worktree_prefixed` detail lines.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run test/cli-doctor-status.test.ts test/cli-worktree.test.ts test/cli-recall.test.ts`
Expected: PASS.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cli/commands/doctor.ts src/cli/lib/diagnostics.ts test/cli-doctor-status.test.ts test/cli-worktree.test.ts
git commit -m "feat(doctor): store.workspace, store.worktree_local, hooks.worktree_reach, scope.worktree_prefixed (0.6.0-rc.5)"
```

---
### Task 14: Replay scenarios for two checkouts and two agents

**Files:**
- Modify: `src/eval/replay/harness.ts` — `ToolCallInput` (`:52`), `ScenarioRun.hook` (`:253-281`), `toolStdin` (`:294-308`), `preTool` / `postTool` (`:310-321`), the run's cleanup; add `addWorktree`, `useCheckout`
- Create: `src/eval/replay/scenarios/s17-two-checkouts.ts`, `src/eval/replay/scenarios/s18-agents.ts`, `test/fixtures/replay/s17-two-checkouts.jsonl`, `test/fixtures/replay/s18-agents.jsonl`
- Modify: `src/eval/replay/scenarios/index.ts` — imports, `REPLAY_SCENARIOS` (`:21`), the count in the header comment (`:1`)
- Modify: `src/cli/commands/eval-replay.ts:3,21` ("sixteen" → "eighteen"), `README.md:420` and `README.ko.md:420` (`s01–s16` → `s01–s18`), the "350 at HEAD" comment at `.github/workflows/ci.yml:99` (the number the run prints)
- Test: `test/eval-replay.test.ts:38,39,139`

**Interfaces:**
- Consumes: `writeLinkedWorktree` (Task 1); the hook behaviour of Tasks 2, 3, 5, 6; `autoRow`, `cmdSignature`, `pathSignature` (`src/eval/replay/scenarios/seeds.ts`); `suppressionKindOf` (`scenarios/util.ts`).
- Produces:

```ts
// src/eval/replay/harness.ts
export interface ToolCallInput { /* existing fields */ agentId?: string }      // sent as stdin agent_id
class ScenarioRun {
  /** A fake linked worktree of the project (creates <root>/.git/ on first use). "nested": <root>/.claude/worktrees/<name>;
   *  "sibling": `${root}-${name}`, removed by the run's cleanup. Returns its root. */
  addWorktree(name: string, placement: "nested" | "sibling"): string;
  /** From now on this session's hooks get stdin cwd = dir, and a tool call's `path` is joined onto dir. */
  useCheckout(session: string, dir: string): void;
}
```

The process cwd the harness passes to `main` stays the project root.

- [ ] **Step 1: Write the failing tests**

`test/eval-replay.test.ts`: the title at `:38` says eighteen; the id list at `:39` ends `"s16", "s17", "s18"`; `:139` expects 18. Neither id joins `NEEDS_EXTRACTION`. Add:

```ts
// The file never builds a ScenarioRun itself today: import it (`import { ScenarioRun } from "../src/eval/replay/harness";`)
// and add `readFileSync` to the node:fs import.
test("addWorktree and useCheckout drive a session from another checkout", async () => {
  const run = new ScenarioRun({ scenarioId: "harness", fixturesDir: FIXTURES });
  let sibling = "";
  try {
    sibling = run.addWorktree("x", "sibling");
    const nested = run.addWorktree("n", "nested");
    expect(nested).toBe(join(run.root, ".claude", "worktrees", "n"));
    expect(readFileSync(join(sibling, ".git"), "utf8")).toMatch(/^gitdir: /);
    run.useCheckout("B", sibling);
    const call = await run.preTool("B", { tool: "Edit", path: "src/a.ts", agentId: "ag1" });
    expect(call.stdin).toMatchObject({ cwd: sibling, agent_id: "ag1", tool_input: { file_path: join(sibling, "src", "a.ts") } });
  } finally {
    run.cleanup();
  }
  expect(existsSync(sibling)).toBe(false);                      // a sibling worktree lives outside run.root: cleanup removes it too
});
```

Fixtures (one JSON ledger line per row, the format of `test/fixtures/replay/s14-transient-retry.jsonl`; the field set of an Edit `tool_ok` line is line 5 of `test/fixtures/replay/s04-soft-deny-override.jsonl`; `s03-env-write.jsonl` has only a Write line):

- `s17-two-checkouts.jsonl`, turn `p171`: prompt `"tighten the store's write path"`; `tool_ok` for `Edit` with `input_digest` `src/db/store.ts` and `scope_refs` `["src/db/store.ts"]`; assistant `"Tightened the write path in src/db/store.ts."`.
- `s18-agents.jsonl`, turn `p181`: prompt `"read the README"`; `tool_ok` for `Bash` `cat README.md`; assistant `"The README describes the setup."`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/eval-replay.test.ts`
Expected: FAIL (`addWorktree` is not a function; the id list has 16 entries).

- [ ] **Step 3: Extend the harness**

`hook()` sends `cwd: this.checkouts.get(session) ?? this.root`; `toolStdin(call, session)` joins `path` onto the same directory and adds `agent_id` when `call.agentId` is set; `addWorktree` calls `writeLinkedWorktree(this.root, dir, name)` and registers a sibling for cleanup.

- [ ] **Step 4: Write `s17`**

```ts
export const s17 = defineScenario({
  id: "s17",
  title: "two sessions in two checkouts of one repository share one store, the same refs and the same rule",
  asserts: ["rc.5:§1", "rc.5:§2", "rc.5:§6"],
  async run(run) { /* below */ },
});
```

Flow and checks (each bullet is one `run.check` / `run.equal`):

1. Session A, main checkout: `run.turn("A", "s17-two-checkouts.jsonl")`, `run.checkTurn(turn)`.
2. `const sibling = run.addWorktree("feat x", "sibling"); const nested = run.addWorktree("n", "nested"); run.useCheckout("B", sibling); run.useCheckout("C", nested);`
3. `run.seed([autoRow({ id: "mem-store", summary: "Changes to src/db need the migration checklist first.", signature: pathSignature("edit", "src/db/**") })])`.
4. For B and C: `sessionStart`, `prompt` (`promptId` `b1` / `c1`), `preTool({ tool: "Edit", path: "src/db/store.ts" })`, the same `preTool` again, `postTool` of the same call, `stop`. Then a second turn in A (`prompt` `a2`, the same `preTool`).
   - the first `preTool` is `deny` by `mem-store` in B, in C and in A's second turn (three checks);
   - the retry in B and in C is `none` with `suppressionKindOf(call, "mem-store") === "already_fired"`;
   - B's and C's `tool_ok` line has `[input_digest, scope_refs]` equal to A's `["src/db/store.ts", ["src/db/store.ts"]]`;
   - B's `fired` line has `target_digest` `src/db/store.ts`;
   - all three ledgers exist under `run.paths.ledgerDir`, and neither worktree has a `.harness-memory` directory;
   - prompt lines: A's have no `ws`; B's is `<basename(run.root)>-feat_x`; C's is `n`;
   - `hooks.log` (read from `run.paths.hooksLog`) has lines with `ws=-`, with `ws=n` and with B's label, and every line matches `/ ws=\S+ \S+$/`;
   - exactly one `worktrees-*.json` file exists in `run.paths.stateDir`.

- [ ] **Step 5: Write `s18`**

```ts
export const s18 = defineScenario({
  id: "s18",
  title: "two agents and a blocking rule: each agent is blocked once per turn, and an agent's failure is not the user's correction",
  asserts: ["rc.5:§4.3"],
  async run(run) { /* below */ },
});
```

1. `run.seed([autoRow({ id: "mem-tests", summary: "Run the suite with pnpm test; npm test has no script here.", signature: cmdSignature("npm test") })])`.
2. `run.turn("A", "s18-agents.jsonl")`, `run.checkTurn(turn)`.
3. `run.prompt("A", "run the suite in two agents", { promptId: "p182" })`, then with `call = { tool: "Bash", command: "npm test" }`:
   - `preTool({ ...call, agentId: "ag1" })` is `deny`;
   - the same call again is `none`, suppressed as `already_fired`;
   - `preTool({ ...call, agentId: "ag2" })` is `deny`;
   - `preTool(call)` (main thread) is `deny`;
   - the session's `fired` lines have `agent_id` `["ag1", "ag2", undefined]`.
4. `run.postTool("A", { tool: "Bash", command: "pnpm lint", response: "ok" })`, then `run.postTool("A", { ...call, agentId: "ag2", error: "Exit code 1\nMissing script: test" })`, then `run.stop("A", "Both agents reported back.")`.
5. `const next = await run.prompt("A", "now update the changelog", { promptId: "p183" })`: `next.result?.detail.correction` is `0`, and the produced prompt line has `correction: 0`.

- [ ] **Step 6: Register and run**

Add both to `REPLAY_SCENARIOS` after `s16`; update the counts named under Files.

Run: `npx vitest run test/eval-replay.test.ts test/docs-cli-reference.test.ts test/cli-registry.test.ts`
Expected: PASS (each scenario has more than three checks and at least one hook call; titles contain neither "budget" nor "remember").
Run: `npm run build && node dist/bin/harness-memory.js eval:replay --verbose`
Expected: 18 scenarios, 0 failed; put the printed check count into the `ci.yml:99` comment.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/eval/replay src/cli/commands/eval-replay.ts test/eval-replay.test.ts test/fixtures/replay/s17-two-checkouts.jsonl test/fixtures/replay/s18-agents.jsonl README.md README.ko.md .github/workflows/ci.yml
git commit -m "test(replay): s17 two checkouts share one store, s18 two agents and a blocking rule (0.6.0-rc.5)"
```

---

### Task 15: Real `git worktree`, concurrent hooks, and latency with 25 worktrees

**Files:**
- Create: `test/workspace-git.test.ts`
- Modify: `test/ops-parallel-hooks.test.ts` — one test in the process variant (`describe.skipIf(!built)`) and one in the in-process variant
- Modify: `test/hook-latency.test.ts` — a new `describe`
- Modify: `.github/workflows/ci.yml:94-96` — add `HM_WORKTREE_LATENCY_BUDGET_MS: "180"` beside the two existing budgets, with one comment line
- No source file changes. A failure here is a defect of Tasks 1–5: fix it there, in a commit of its own.

**Interfaces:**
- Consumes: `resolveWorkspace`, `pathKey` (Task 1); `listLinkedWorktrees`, `worktreeCacheFile` (Task 4); `main` (`src/hook.ts`); `findExecutable` (`src/cli/lib/paths.ts:149`); `createHarnessFixture`, `fixtureMemory`, `bashStdin`, `claudeStdin` (`test/helpers/snapshot-fixture.ts`).
- Produces: nothing for later tasks.

- [ ] **Step 1: Write the real-git integration test**

§12 asks that "a rule learned in the main checkout fires in the worktree, and the reverse". This test covers it the way D20 says: all three checkouts write the same ref for the same file, and one seeded row fires in all three; `s17` (Task 14) drives the hooks in both directions against one store. No extraction worker runs here.

```ts
const GIT = findExecutable(process.platform === "win32" ? ["git.exe"] : ["git"]);
const TIMEOUT = 30_000;

describe.skipIf(GIT === null)("real git worktrees (rc.5 §12)", () => {
  // fixture = createHarnessFixture({ memories: [softDenyNpmTest, confirmEnvWrite] })
  //   (the `seedPitfall` and `envPolicy` rows of test/hook-core.test.ts, copied)
  // git(args, cwd) = spawnSync(GIT, ["-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", "-c", "user.name=t",
  //   "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8",
  //   env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: <an empty file in the fixture's temp dir> } }); throws on a non-zero status
  // beforeAll: git init -q; write README.md; git add README.md; git commit -q -m init;
  //   nested  = <root>/.claude/worktrees/n   via  git worktree add -q <nested> -b wt-n
  //   sibling = `${root}-s`                 via  git worktree add -q <sibling> -b wt-s
  // afterAll: fixture.cleanup(); rmSync(sibling, { recursive: true, force: true })

  test("the resolver and the worktree list agree with git", () => {
    for (const wt of [nested, sibling]) {
      const ws = resolveWorkspace(join(wt, "src"));
      expect(ws.origin).toBe("repository");
      expect([pathKey(ws.store!), pathKey(ws.main!), pathKey(ws.worktree!)]).toEqual([pathKey(fixture.root), pathKey(fixture.root), pathKey(wt)]);
    }
    expect(listLinkedWorktrees(join(fixture.root, ".git")).map((w) => pathKey(w.root)).sort()).toEqual([pathKey(nested), pathKey(sibling)].sort());
  }, TIMEOUT);

  test("a rule of the repository fires in every checkout; ledgers land in the repository's store; refs are equal", async () => {
    // hook(cwd, stdin) = main([event], { readStdin, writeStdout, env: {}, cwd: () => cwd, clock: () => FIXTURE_NOW, spawnWorker: null, dense: null })
    for (const [session, dir] of [["s-main", fixture.root], ["s-nested", nested], ["s-sibling", sibling]] as const) {
      // prompt; pre-tool Bash "npm test"  → permissionDecision "deny"
      // pre-tool Write <dir>/.env        → permissionDecision "ask"
      // post-tool Edit <dir>/src/db/store.ts
      const lines = fixture.readLedger(session);
      expect(lines.find((line) => line.kind === "tool_ok")).toMatchObject({ input_digest: "src/db/store.ts", scope_refs: ["src/db/store.ts"] });
      expect(lines.filter((line) => line.kind === "fired").map((line) => line.target_digest)).toContain(".env");
    }
    expect(existsSync(join(nested, ".harness-memory"))).toBe(false);
    expect(existsSync(join(sibling, ".harness-memory"))).toBe(false);
    const log = readFileSync(fixture.paths.hooksLog, "utf8");
    expect(log).toContain(" ws=n ");
    expect(log).toContain(` ws=${basename(sibling)} `);
    expect(log).toContain(" ws=- ");
  }, TIMEOUT);

  test("a removed worktree leaves the list", () => {
    git(["worktree", "remove", "--force", sibling], fixture.root);
    expect(listLinkedWorktrees(join(fixture.root, ".git")).map((w) => pathKey(w.root))).toEqual([pathKey(nested)]);
  }, TIMEOUT);
});
```

- [ ] **Step 2: Write the concurrent-hooks tests (Review Focus 4)**

`test/ops-parallel-hooks.test.ts`:

```ts
// process variant (built dist): twenty hook processes whose stdin cwd is a linked worktree, with no cache file yet
test("twenty hooks from a worktree rebuild the worktree cache at once: no lost line, a valid cache, no leftovers", async () => {
  mkdirSync(join(root, ".git"), { recursive: true });
  const wt = writeLinkedWorktree(root, join(base, "wt"));
  const runs = await Promise.all(Array.from({ length: HOOKS }, (_, index) =>
    runHookProcess(hookCopy, "post-tool", JSON.stringify({ ...JSON.parse(postToolStdin(index)), cwd: wt, tool_name: "Edit", tool_input: { file_path: join(wt, "src", `f${String(index)}.ts`), old_string: "a", new_string: "b" } }))));
  expect(runs.map((run) => run.code)).toEqual(Array(HOOKS).fill(0));
  const lines = parseLedger(readFileSync(ledgerFile(paths, "claude-code", sessionKey("claude-code", "parallel")))).lines.filter((line) => line.kind === "tool_ok");
  expect(lines.map((line) => line.input_digest).sort()).toEqual(Array.from({ length: HOOKS }, (_, index) => `src/f${String(index)}.ts`).sort());
  expect(JSON.parse(readFileSync(worktreeCacheFile(paths.stateDir, join(root, ".git")), "utf8"))).toMatchObject({ v: 1 });
  expect(readdirSync(paths.stateDir).filter((name) => name.includes(".tmp-"))).toEqual([]);
});
```

The in-process variant gets the same test with `main()` in place of the spawned process.

- [ ] **Step 3: Write the latency test (D16)**

`test/hook-latency.test.ts`:

```ts
const WORKTREE_BUDGET_MS = Number.parseFloat(process.env.HM_WORKTREE_LATENCY_BUDGET_MS ?? "45");

describe("pre-tool through main() from a worktree, cache rebuilt on every call (25 worktrees, 300 memories)", () => {
  // fixture = createHarnessFixture({ memories: generateMemories(300) }); mkdir <root>/.git;
  // 25 × writeLinkedWorktree(fixture.root, join(fixture.root, ".claude", "worktrees", `w${i}`)); cwd = worktree w12
  test(`median ≤ ${String(WORKTREE_BUDGET_MS)} ms`, async () => {
    // 5 warm-up runs, then 21 timed runs; before each: rmSync(worktreeCacheFile(stateDir, <root>/.git), { force: true })
    // each run: main(["pre-tool"], { readStdin: Edit <cwd>/src/db/store.ts with stdin cwd = cwd, writeStdout, env: {}, cwd: () => cwd,
    //                               clock: () => FIXTURE_NOW, spawnWorker: null, dense: null }) → outcome.result !== null
    expect(median(samples)).toBeLessThanOrEqual(WORKTREE_BUDGET_MS);
    expect(JSON.parse(readFileSync(cacheFile, "utf8")).worktrees).toHaveLength(25);
  });
});
```

- [ ] **Step 4: Run**

Run: `npm run build && npx vitest run test/workspace-git.test.ts test/ops-parallel-hooks.test.ts test/hook-latency.test.ts`
Expected: PASS; `test/workspace-git.test.ts` runs (not skipped) on a machine with git. Note the printed median in the commit body.
Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add test/workspace-git.test.ts test/ops-parallel-hooks.test.ts test/hook-latency.test.ts .github/workflows/ci.yml
git commit -m "test(worktree): real git worktrees, concurrent cache rebuild, latency with 25 worktrees (0.6.0-rc.5)"
```

---

### Task 16: Documentation and the version

**Files:**
- Modify: `README.md`, `README.ko.md` (the two share line numbers): the version lines (`:10, 65, 70, 71, 87`), a new `## Worktrees` section before `## How memory is captured` (`:172`), the ledger `prompt` row (`:186`), the sentence that describes the `--root` default (`:371`), the `hooks.log` example (`:452-458`). The Roadmap bullet at `:484` does not mention worktrees and stays as it is.
- Modify: `CHANGELOG.md` — a new `## 0.6.0-rc.5 — unreleased` section above `:5`
- Modify: `docs/redesign/upgrade-from-0.5.md` — a new `## Upgrading from 0.6.0-rc.4 to 0.6.0-rc.5` section above `:18`; the tarball lines (`:48-49`); the heading at `:123`
- Modify: `docs/redesign/spec-v0.6.md` — the store location after the §3.2 table (`:52`), the 0.7 candidate at `:618`, the stale log sample at `:513`
- Modify: `docs/setup-new-machine.ko.md:1,24,25,117`
- Modify: `package.json:3`, `package-lock.json:3,9`
- Test: `test/docs-cli-reference.test.ts`
- Stay as it is: `test/cli-doctor-status.test.ts:76` (`RUNNING = "0.6.0-rc.4"` is pinned on purpose)

**Interfaces:**
- Consumes: the behaviour of Tasks 1–15. Produces: nothing.

- [ ] **Step 1: Bump the version**

`package.json` and `package-lock.json` to `0.6.0-rc.5`; `npm install --package-lock-only` must leave no other diff. Replace `0.6.0-rc.4` with `0.6.0-rc.5` on the README, setup-guide and upgrade-note lines named above (install commands, `hm --version` output, the installed banner, the Known gaps heading).

- [ ] **Step 2: Write the docs**

Content each place must carry (wording is the writer's; every `hm …` line may only use flags that exist, `test/docs-cli-reference.test.ts` checks it):

- **README `## Worktrees`** (English and Korean): one store per repository, in the main checkout; a session in a linked worktree (nested under `.claude/worktrees/` or a sibling directory) reads and writes that store; paths are recorded relative to the main checkout, so a rule learned in one checkout applies in all of them; `hm install` once, from any checkout; the reach table of spec §5 (four rows) with the Windows CLI limitation and its two ways out (the desktop app, `hm install --host claude --user`); a store inside a worktree is ignored while the repository has one, `hm doctor` lists such stores, and `--root <worktree>` still reaches one; bare and separate-git-dir layouts keep one store per worktree; `ws=` in `hooks.log` shows which checkout a call came from.
- **README ledger table**, `prompt` row: add `ws` (optional, the worktree label).
- **README `hooks.log` example**: add `ws=-` before the status on every sample line and one sample with `ws=<name>`.
- **README `--root` default** (`:371`, both languages): today it says "the nearest ancestor holding `.harness-memory/`, else `.git/`, else the cwd". It becomes: the store of the repository the current directory belongs to (in a linked worktree, the main checkout's store), else the nearest ancestor holding `.git/`, else the cwd; `--root` itself is taken literally.
- **CHANGELOG `## 0.6.0-rc.5 — unreleased`**: one paragraph linking `docs/redesign/worktree-0.6.0-rc.5.md`, then
  - `### Changed`: store resolution through git's worktree pointers; canonical targets and refs, path tools take their ref from the target; `repoHash` on the real path (a store reached through a symlink gets a new embedding-helper socket name); `hooks.log` gains `ws=`; turn state per agent; `hm db:migrate` and `hm snapshot:rebuild` refuse a missing database; `hm import` exits 75 on a busy lock; `hm uninstall` needs `--root` in a linked worktree.
  - `### Added`: `hm install` from a worktree; the stderr notice and the JSON `workspace` field; `hm status` `workspace <name>`; the four doctor checks; `ws` on the ledger `prompt` line and in `hm trace`; replay scenarios `s17`, `s18`.
  - `### Fixed`: `hm import` no longer loses its work to a running worker; the hook's idle sweep re-checks; a subagent's trailing failure no longer flags a correction; the worker gets the session's Claude binary; a cached `missing` probe no longer blocks a worker that has one.
- **Upgrade note `## Upgrading from 0.6.0-rc.4 to 0.6.0-rc.5`**: no schema change (`user_version` stays 24), no new config key; run `hm install --host claude` in the main checkout with Claude Code closed; a store that was created inside a worktree before rc.5 is not merged: export it with `hm memory:export --root <worktree>` or remove it with `hm uninstall --purge --root <worktree>`; rows whose scope starts with `.claude/worktrees/` are listed by `hm doctor` (`scope.worktree_prefixed`); scripts that relied on `hm db:migrate` creating a database must run `hm install`; scripts that check `hm import`'s exit code now see 75 on a busy lock; the rollout check of spec §12 (start a session in a sibling worktree, `hm status` there names the main store, `hooks.log` shows `ws=`).
- **`docs/redesign/spec-v0.6.md`**: after the §3.2 table, one paragraph: the store root of a linked worktree is the store of its main checkout, with a link to the rc.5 design; `:618` drops the worktree item from the 0.7 candidates; `:513` shows the current log line with `ws=-`.
- **`docs/setup-new-machine.ko.md`**: the version lines, plus one short paragraph: with worktrees, install once in the main checkout.

- [ ] **Step 3: Run**

Run: `npx vitest run test/docs-cli-reference.test.ts test/cli-registry.test.ts && npm run typecheck && npm run build && npm test`
Expected: PASS (`CHANGELOG.md` contains `## 0.6.0-rc.5`).
Run: `node dist/bin/harness-memory.js --version`
Expected: `0.6.0-rc.5`.
Run: `grep -rn "0\.6\.0-rc\.4" README.md README.ko.md docs/setup-new-machine.ko.md package.json package-lock.json`
Expected: only historical mentions (none in an install command or a version banner).

- [ ] **Step 4: Commit**

```bash
git add README.md README.ko.md CHANGELOG.md docs/ package.json package-lock.json
git commit -m "docs(release): worktrees section, upgrade note, changelog, spec amendments; version 0.6.0-rc.5"
```

---

### Task 17: What the change would have done on the dogfood machine

The author's dump is private work data. This task runs on the author's machine only; nothing from the dump enters the repository, a fixture, a test or a commit message. The result is counts.

**Files:**
- Create (outside the repository, in a scratch directory): `measure-rc5-refs.mjs`
- Modify: `docs/redesign/worktree-0.6.0-rc.5.md` — §9, one table of counts appended

**Interfaces:**
- Consumes: the built `dist/` of Tasks 1–16 (`extractScopeRefs`, `pickTarget` with a `PathContext`).
- Produces: nothing.

- [ ] **Step 1: Measure**

The script loads a copy of the dump into an in-memory SQLite database, reads every episode's tool lines, and recomputes their refs twice: with the store root as a string (rc.4) and with a `PathContext` whose rewrite table maps the sibling checkout directories that appear in the dump (the 22 the design counted in §9) onto the store root. It prints only:

| Count | Meaning |
|---|---|
| episodes total | the 70 of §9 |
| episodes with at least one ref, rc.4 rule | |
| episodes with at least one ref, rc.5 rule | |
| episodes among the 31 without refs that gain one | |
| distinct refs, rc.4 / rc.5 | |
| path-tool lines whose ref changes because of §2.4 (space, parentheses, brackets) | |

- [ ] **Step 2: Record**

Append the table to §9 of the design under a line "Measured after implementation (counts only)". If fewer than half of the 31 gain a ref, say so plainly in that section and list which input shape accounts for the rest (by shape, never by path).

- [ ] **Step 3: Verify nothing private is staged, then commit**

Run: `git status --short` and `git diff --cached --stat`
Expected: only `docs/redesign/worktree-0.6.0-rc.5.md`.

```bash
git add docs/redesign/worktree-0.6.0-rc.5.md
git commit -m "docs(design): measured effect of canonical refs on the dogfood dump, counts only (0.6.0-rc.5)"
```

---

## Spec coverage

| Spec section | Task |
|---|---|
| §1.1 terms, §1.2 resolution, §1.3 layouts | 1 (resolver, matrix), 2 (hook), 10 (CLI) |
| §2.1 rule, §2.2 worktree list and cache | 4 |
| §2.3 what is canonical, §2.4 path tools | 5 |
| §2.5 existing rows | 13 (`scope.worktree_prefixed`) |
| §3 every command: notice, JSON field | 10 |
| §3 `hm install`, `hm uninstall` | 11 |
| §3 only `hm install` creates a database | 12 |
| §3 not installed, `hm import` default file, `hm status` | 10 |
| §3 doctor checks | 13 |
| §4.1 `hm import` | 9 |
| §4.2 idle sweep | 7 |
| §4.3 agents | 6 |
| §4.4 Claude binary, probe cache | 8 |
| §5 reach | 13 (`hooks.worktree_reach`), 16 (README table) |
| §6 `ws` | 3 |
| §7 known limits (bare and separate-git-dir layouts, submodule worktrees, no merge of forks) | 1 (rows 15, 16, 19, 20), 11 (fork is reported, never copied), 16 (documented) |
| §9 expected effect | 17 |
| §10 files and ownership | the File structure table |
| §11 invariants (hook bundle imports, no SQLite in hooks, no schema change) | Global Constraints; `test/hook-bundle-imports.test.ts` in Tasks 1–8 |
| §12 tests | 1, 4, 5 (matrices), 14 (replay), 15 (real git, latency). "Learned in one checkout, fires in the other, and the reverse" is covered as D20 says: equal refs and a seeded rule firing in every checkout (15) plus `s17` (14) |
| §12 live probes, rollout | the release checklist below, 16 (upgrade note) |

## Release checklist for the author (does not block the build)

These need a live Claude Code session and cannot run on the build machine or in CI.

1. Linux or macOS CLI, a sibling worktree of a repository with a store: `hooks.log` in the main checkout gains lines with `ws=<name>`; `hm status` in the worktree names the main store.
2. Desktop app worktree session on Windows: the same.
3. Windows CLI in a worktree: no lines, and `hm doctor` shows `hooks.worktree_reach` as a warning.
4. If probe 1 shows that project-scope hooks do not fire in a sibling worktree, correct the reach table in both READMEs and the `hooks.worktree_reach` text, and make `hm install --host claude --user` the documented route (spec §5). Nothing else changes.
5. Pushing the branch, opening the pull request, the pre-release tag and tarball, and `npm publish` are the author's decisions.
