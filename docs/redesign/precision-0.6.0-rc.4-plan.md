# harness-memory 0.6.0-rc.4 — Precision under Full Autonomy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep `autonomy_level: full` and make it precise — fewer wrong `before_tool` fires, fewer wrong `before_model` picks, fewer wrong activations, and the CLI surfaces to see and narrow what remains — shipped as `0.6.0-rc.4` on branch `fix/precision-rc4`.

**Architecture:** Deterministic guards are added at birth next to the extractor (prompt rules; V13 signature evidence; V14 transient retries; the permission-grant relabel), so a wrong signature or a non-lesson never becomes a row. Delivery is bounded in the hooks without new state (a per-session advise cooldown read from the ledger tail; query-side MiniSearch gates: stop words, prefix floors, a coverage gate), and the promotion / dream layer gains a type allow-list, configurable TTLs and a level-aware TTL expiry. Operability closes the loop: `hm memory:edit` narrows a stored signature, `hm memory:why --prompt` shows recall, `hm memory:list --signature-unsupported` / `--never-fired` list the suspects, `hm doctor` / `hm status` warn on a stale install. No schema migration, no new ledger line kind, hooks keep their file-only, zero-token contract.

**Tech Stack:** TypeScript (strict, ESM), Node ≥ 20, vitest, sql.js, MiniSearch 7.2, tsup; Claude Code hooks (`PreToolUse`, `UserPromptSubmit`, `SessionStart`, `Stop`).

**Spec:** `docs/redesign/precision-0.6.0-rc.4.md` (design, 2026-12-02; §13 lists the review calls). Its predecessors `docs/redesign/full-autonomy-0.6.0-rc.2.md` and `full-autonomy-0.6.0-rc.3.md` and their invariants stand.

## Global Constraints

- Node ≥ 20; CI matrix ubuntu node 20 / 24, macos, windows + `package:verify`. `npm test` (`vitest run --config vitest.config.ts`), `npm run typecheck`, `npm run build` must stay green after every task; the latency suite is `npm run test:latency`.
- Hooks (`dist/hook-bundle.js`; everything reachable from `src/adapters/hook-core.ts`, `src/activation/*`, `src/dream/ledger.ts`, `src/dream/episode.ts`, `src/core/*`) never import SQLite / `src/db` / `src/memory` (`test/hook-bundle-imports.test.ts`), spend zero model tokens, and read only `snapshot/*.v1.json`, the ledger tail (`LEDGER_LIMITS.tail_read_bytes` = 256 KiB), `state/*.json`, `config.json`.
- The automatic path never touches a human row (`authority = human`): the cooldown applies to auto rows only; §5.1 / §4.2 filter `authority = auto`; grants are decided before the row exists. `deny` / `confirm` stay human-only; every rc.4 rule lowers or withholds enforcement. `transitionMemory` is the only status writer. Sweep activations consume neither daily cap. No account, no telemetry. Nothing writes under `~/.claude` (the §4.2 install default only reads there).
- No schema migration: `TARGET_USER_VERSION` stays 24. Every new flag, field or config key is optional at the boundary (queue files, `episodes.context_ref`, ledger lines, stored config files written by rc.1–rc.3 stay valid).
- Defaults pinned by the spec: `before_tool.advise_repeat_hours` 4; `before_model.min_term_matches` 2; `before_model.min_score` unchanged at 0.35; `extraction.auto_activate_types` all five types (`hm install` writes `["pitfall", "policy", "workflow"]` when Claude Code auto-memory is detected and the key is absent); `ttl` = `{ knowledge_days: 30, correction_days: 30, convention_days: 7, task_days: 7, fire_extension_days: 14, max_days: 90 }`; `CONTEXT_FIELD_CHARS` 500; `LEXICAL_PREFIX_MIN_CHARS` 4; `LEXICAL_PREFIX_MIN_HANGUL` 3; `HM_PROMPT_LATENCY_BUDGET_MS` default 40; `EXTRACTOR_VERSION` `2026.12.v3`.
- New vocabulary pinned by the spec: rejection codes `signature_unsupported` (V13), `transient_retry` (V14); relabels `signature_unsupported`, `permission_grant`; suppression kinds `recently_fired` (before_tool), `low_coverage` (before_model); tier reason `type_disabled`; proposal effect `replacement:left_candidate(type_disabled)`; doctor checks `install.version`, `config.auto_activate_types`; `DreamReport.staledUnused`.
- Test fixtures that look like credentials or keys are assembled at runtime (GitHub push protection): never commit a key-shaped literal.
- Docs guard (`test/docs-cli-reference.test.ts`): every registered command is documented in `README.md` and `README.ko.md`; every `--flag` a README attaches to an `hm` command exists in the registry / usage / module options. A task that adds a command or flag updates both README CLI tables in the same task. Pinned counts that move: `test/cli-db.test.ts` COMMANDS 34 → 35 (implemented 33 → 34); `test/eval-replay.test.ts` scenarios 13 → 16 (`s14`, `s15`, `s16`; moved one at a time by Tasks 5, 6 and 8).
- The author's dogfood dump and logs are private project data: analysed locally only (Task 18), never copied into a fixture, a commit or an external service.
- Commits: conventional prefix + `(0.6.0-rc.4)` in the subject as the rc.3 history did; every commit message ends with `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. Never push, merge or publish from this plan — those are the author's explicit calls.
- Order: tasks execute in numeric order, 1 → 18; a task relies only on lower-numbered tasks. Replay scenarios register in the order s14 (Task 5), s16 (Task 6), s15 (Task 8, inserted between them); each registration step states "the current count + 1", never an absolute number copied from HEAD. Validators: V14 (Task 5) sits directly after V12, V13 (Task 8) directly after V14, both before `normalizedScope`.
- Line numbers in the tasks are from HEAD `05de1a2`; an earlier task may have moved them. Every edit is located by the quoted text, never by the number alone. When two tasks touch the same import line, the later task writes the union of both (the task says so where it happens).

## Review Focus

Input classes the spec implies that no task's tests exercised before this list was written; each line names the owning task, which carries the pinned test.

1. **A prompt with no content stems** — "do we have it", "해줘", a bare "a": `lexicalQueryTerms` returns `[]`, so the coverage gate must inject nothing but baseline rows and must not divide by or index into an empty list (Task 11).
2. **A failure / success pair whose `input_digest` is empty on both lines** (a tool whose digest the ledger cannot render): two empty digests are "identical" but say nothing — the pair is never transient and keeps today's weight (Task 5).
3. **Version strings the install never wrote** — `unknown`, `""`, `v0.6.0-rc.4`, `0.6.0.1`, a bare `0.6`: `compareSemver` / `parseSemver` return `null`-driven "no check" for doctor and status instead of throwing (Task 16).
4. **`hm memory:edit` on a row that is not `active`** (candidate, stale, superseded, rejected): refused with exit 1 and a message naming the status and the command that changes it (`memory:promote` / `memory:restore`); a human active row is edited and stays human (Task 13).
5. **`hm memory:why --prompt` without a lexical snapshot** (`snapshot/lexical.v1.json` missing or unparsable, as on a project that never ran `snapshot:rebuild`): the command builds the index from the database and says so (`lexical from database`) instead of a stack trace or an all-`retrieval_miss` report — the same fallback `--tool` has for `active.v1.json`; with a stale snapshot it prints the staleness note and continues (Task 12).

## Task map

Ten groups, eighteen tasks, numeric order. Each task is self-contained for its implementer; the Interfaces block of a task names what it takes from earlier tasks and what later tasks rely on.

| Task | Group | Delivers | Spec |
|---|---|---|---|
| 1 | A config | `before_tool.advise_repeat_hours`, `before_model.min_term_matches`, `extraction.auto_activate_types`, the `ttl` block (`TtlConfig`, `DEFAULT_TTL`), `pickEnumList` | §1.4, §3, §4.2, §5.2 (keys) |
| 2 | A config | `TtlConfig` threaded through promotion, dream and the CLI accept paths; `computeRevalidation(memory, now, ttl)`; type-aware TTL floor | §5.2 |
| 3 | B lifecycle | type allow-list in `decideTier` / `decideProposal` / sweep (`type_disabled`, `replacement:left_candidate(type_disabled)`) | §4.2 |
| 4 | B lifecycle | `full`-only stale-at-TTL for never-fired single-episode correction rows (`DreamReport.staledUnused`) | §5.1 |
| 5 | C1 birth | transient retries: episode mark, weight 0, renderer note, V14 `transient_retry`; replay `s14` | §4.1 |
| 6 | C2 birth | permission grants: `detectPermissionGrant`, hook flag `grant`, relabel `permission_grant`, advise at birth; replay `s16` | §2 |
| 7 | C2 birth | extractor prompt rules, `EXTRACTOR_VERSION` `2026.12.v3`, `CONTEXT_FIELD_CHARS` | §1.1 |
| 8 | D birth | V13 `signature_unsupported` (`collectSignatureEvidence`, `signatureSupported`), fixture repairs; replay `s15` | §1.2 |
| 9 | E delivery | advise cooldown (`TailState.recentFires`, suppression `recently_fired`, derived rules withheld), s06 pin | §1.4 |
| 10 | F recall | shared stop words, prefix floors, both MiniSearch option sets, recall split | §3 items 1–2 |
| 11 | F recall | coverage gate `min_term_matches` (`queryTerms` / `match`), `low_coverage`, `BeforeModelDiagnostics` in `result.detail`, latency suite | §3 items 3–4 |
| 12 | F recall | `hm memory:why --prompt` (offline before_model explanation, database fallback) | §3 item 5 |
| 13 | G operability | `hm memory:edit <id> --signature` (active rows only; row becomes human) | §1.3 |
| 14 | G operability | `hm memory:list --never-fired` / `--signature-unsupported` (V13's predicate over excerpts), `memory:stats never_fired` | §6.2, §6.3 |
| 15 | H install | `hm install` allow-list default when Claude Code auto-memory is detected; comment cleanup | §4.2 |
| 16 | H install | `compareSemver` / `parseSemver` / `versionDrift`, doctor `install.version` + `config.auto_activate_types`, status suffix | §6.1 |
| 17 | I release | README / README.ko / CHANGELOG / upgrade note / spec amendments; version bump to `0.6.0-rc.4` | §6.3, §12 |
| 18 | I release | dogfood measurement on copies of the author's dump — local only, nothing committed, nothing sent | §9 |

---

### Task 1: Config keys, `TtlConfig`, `pickEnumList`

Line numbers are from HEAD `05de1a2` (the code is identical at `e242fdf`); Task 1 runs first, so no earlier task has moved them — locate every edit by the quoted text all the same.

**Files:**
- Modify: `src/core/config.ts` — the import (`:8-13`); insert `TtlConfig` / `DEFAULT_TTL` after `TriggerBudget` (`:15-18`); `HarnessConfig` (`:20-109`); `DEFAULT_CONFIG` (`:111-154`); add `pickEnumList` / `mergeTtl` after `pickBudget` (`:172-178`); `mergeConfig` (`:180-257`)
- Create: `test/config.test.ts`
- Test: `test/cli-install.test.ts:22`, `:24` (imports), `:145` (fresh install: the written config), `:317` (rc.1 flip: the loaded defaults)
- Stay green (no edit): `test/promotion-escalation.test.ts:129-142` (the only existing `mergeConfig` parser test; `:137` pins `mergeConfig(DEFAULT_CONFIG, {}).before_tool` equal to the default block, so the new key needs its pick line), `test/cli-doctor-status.test.ts:150-161` (reads config.json and rewrites `embeddings.enabled`; pins no key), `test/cli-recall.test.ts:210` (`loadConfig(…).recall` equals the default)

**Interfaces:**
- Consumes: `MEMORY_TYPES: readonly MemoryType[]` (`src/core/vocabulary.ts:21-27`, order `policy, workflow, pitfall, architecture_constraint, decision`) and the `MemoryType` re-export (`:19`); `pickNumber(value, fallback, min = 0)` (`src/core/config.ts:160-162`, private) and `isRecord` (`:156-158`).
- Produces (all in `src/core/config.ts`):
  - `export interface TtlConfig { knowledge_days: number; correction_days: number; convention_days: number; task_days: number; fire_extension_days: number; max_days: number }`
  - `export const DEFAULT_TTL: TtlConfig = { knowledge_days: 30, correction_days: 30, convention_days: 7, task_days: 7, fire_extension_days: 14, max_days: 90 }` — rc.3's constants (`src/promotion/authority.ts:42-44`, `src/promotion/revalidate.ts:18-23`; Step 3 names each), which Task 2 redefines as `DEFAULT_TTL.*`
  - `HarnessConfig.ttl: TtlConfig`; `DEFAULT_CONFIG.ttl = DEFAULT_TTL` (the same object; `mergeConfig` always returns a fresh one)
  - `HarnessConfig.before_tool.advise_repeat_hours: number` — default **4**, `pickNumber(…, min 0)`, 0 = cooldown off (Task 9)
  - `HarnessConfig.before_model.min_term_matches: number` — default **2**, `pickNumber(…, min 0)`, 0 = coverage gate off (Task 11)
  - `HarnessConfig.extraction.auto_activate_types: MemoryType[]` — default `[...MEMORY_TYPES]` (Tasks 3, 15, 16)
  - `mergeConfig`: each `ttl.*` via `pickNumber(…, min 1)`, then `max_days = Math.max(max_days, knowledge_days, correction_days, convention_days, task_days)` over the picked values; `auto_activate_types` via `pickEnumList(extraction.auto_activate_types, MEMORY_TYPES, base.extraction.auto_activate_types)`
  - private `function pickEnumList<T extends string>(value: unknown, allowed: readonly T[], fallback: readonly T[]): T[]` — not an array → `[...fallback]`; an array → its members that are strings contained in `allowed`, de-duplicated (first occurrence kept), in the given order; a non-empty array that reduces to nothing known → `[...fallback]`; `[]` → `[]`; always a fresh array, never `fallback` itself
  - private `function mergeTtl(value: Record<string, unknown>, base: TtlConfig): TtlConfig` — the `ttl.*` rule above

**Stated choices:**
- `pickEnumList` and `mergeTtl` stay module-private like `pickNumber` / `pickEnum`: no later task imports them; tests reach them through `mergeConfig`.
- `extraction.auto_activate_types`: this task pins the LOADED value of the key, not its presence in the file. A fresh `config.json` carries the full default (all five) like every other key (`ensureConfigFile`, `src/cli/commands/install.ts:157-171`, writes the whole `DEFAULT_CONFIG`); Task 15 judges "key absent" on the pre-existing file (or no file) for the auto-memory default `["pitfall", "policy", "workflow"]` (design §4.2, amended) and pins what a fresh file carries.
- `RC1_CONFIG` (`test/cli-install.test.ts:59-72`) is not edited: it is the file 0.6.0-rc.1 wrote, and the byte-for-byte assertion at `:319` depends on it staying so.
- `max_days` clamp: the bases are `knowledge_days`, `correction_days`, `convention_days` (the ladder's floor) and `task_days`; `fire_extension_days` extends a TTL from a fire and never seeds one, so it never raises `max_days` (design §5.2: "clamped to ≥ every base").
- `test/cli-install.test.ts:24` (`MEMORY_TYPES`) is made here; Task 15 verifies it (G3).

- [ ] **Step 1: Write the failing parser tests**

Create `test/config.test.ts`. It follows `test/promotion-escalation.test.ts:129-142` (the one existing `mergeConfig` parser test): pure assertions over `mergeConfig(DEFAULT_CONFIG, override)`, no database, no file system.

```ts
/**
 * `mergeConfig` for the 0.6.0-rc.4 keys (design §1.4, §3.3, §4.2, §5.2): defaults, the tolerant list parser behind
 * `extraction.auto_activate_types`, the `ttl` block and its `max_days` clamp, and the two zero-disables knobs. Pure:
 * no database, no file system (the parser test in test/promotion-escalation.test.ts:129 is the model).
 */

import { describe, expect, test } from "vitest";

import { DEFAULT_CONFIG, DEFAULT_TTL, mergeConfig, type TtlConfig } from "../src/core/config";
import { MEMORY_TYPES } from "../src/core/vocabulary";

const ALL_TYPES = ["policy", "workflow", "pitfall", "architecture_constraint", "decision"];

describe("config: 0.6.0-rc.4 keys", () => {
  test("defaults: advise_repeat_hours 4, min_term_matches 2, auto_activate_types = all five in vocabulary order, ttl = DEFAULT_TTL", () => {
    expect(DEFAULT_CONFIG.before_tool.advise_repeat_hours).toBe(4);
    expect(DEFAULT_CONFIG.before_model.min_term_matches).toBe(2);
    expect(DEFAULT_CONFIG.extraction.auto_activate_types).toEqual(ALL_TYPES);
    expect(DEFAULT_CONFIG.extraction.auto_activate_types).toEqual([...MEMORY_TYPES]);
    expect(DEFAULT_TTL).toEqual({ knowledge_days: 30, correction_days: 30, convention_days: 7, task_days: 7, fire_extension_days: 14, max_days: 90 });
    expect(DEFAULT_CONFIG.ttl).toEqual(DEFAULT_TTL);
    // An rc.3 config file (none of the new keys) loads to exactly the defaults.
    const merged = mergeConfig(DEFAULT_CONFIG, { autonomy_level: "full", retention: { candidate_days: 60 } });
    expect(merged.before_tool.advise_repeat_hours).toBe(4);
    expect(merged.before_model.min_term_matches).toBe(2);
    expect(merged.extraction.auto_activate_types).toEqual(ALL_TYPES);
    expect(merged.ttl).toEqual(DEFAULT_TTL);
    // Every key has a pick line: an empty override reproduces the defaults key for key.
    expect(mergeConfig(DEFAULT_CONFIG, {})).toEqual(DEFAULT_CONFIG);
  });

  test("pickEnumList via extraction.auto_activate_types: unknown names dropped, de-duplicated in the given order, all-unknown → default, empty → empty, non-array → default", () => {
    const pick = (value: unknown) => mergeConfig(DEFAULT_CONFIG, { extraction: { auto_activate_types: value } }).extraction.auto_activate_types;
    expect(pick(["pitfall", "policy", "workflow"])).toEqual(["pitfall", "policy", "workflow"]);
    expect(pick(["pitfall", "bogus", "policy", 7, null])).toEqual(["pitfall", "policy"]);
    expect(pick(["policy", "pitfall", "policy", "pitfall"])).toEqual(["policy", "pitfall"]);
    expect(pick(["bogus", "nope"])).toEqual(ALL_TYPES);
    expect(pick([])).toEqual([]);
    expect(pick("pitfall")).toEqual(ALL_TYPES);
    expect(pick({ pitfall: true })).toEqual(ALL_TYPES);
    expect(pick(undefined)).toEqual(ALL_TYPES);
    // the merged list is a fresh array, never the default's own reference
    expect(pick(undefined)).not.toBe(DEFAULT_CONFIG.extraction.auto_activate_types);
  });

  test("ttl.*: pickNumber with minimum 1 per key, then max_days is raised to the largest base", () => {
    const ttl = (value: unknown): TtlConfig => mergeConfig(DEFAULT_CONFIG, { ttl: value }).ttl;
    expect(ttl({ correction_days: 3, convention_days: 2 })).toEqual({ ...DEFAULT_TTL, correction_days: 3, convention_days: 2 });
    expect(ttl({ knowledge_days: 0, task_days: -1, fire_extension_days: "two", max_days: Number.NaN })).toEqual(DEFAULT_TTL);
    expect(ttl(5)).toEqual(DEFAULT_TTL);
    // clamp: max_days = max(max_days, knowledge_days, correction_days, convention_days, task_days)
    expect(ttl({ max_days: 10 })).toEqual({ ...DEFAULT_TTL, max_days: 30 });
    expect(ttl({ max_days: 10, knowledge_days: 120 })).toEqual({ ...DEFAULT_TTL, knowledge_days: 120, max_days: 120 });
    expect(ttl({ max_days: 10, convention_days: 45 })).toEqual({ ...DEFAULT_TTL, convention_days: 45, max_days: 45 });
    expect(ttl({ max_days: 10, task_days: 50 })).toEqual({ ...DEFAULT_TTL, task_days: 50, max_days: 50 });
    // fire_extension_days is not a base: it never raises max_days
    expect(ttl({ max_days: 30, fire_extension_days: 60 })).toEqual({ ...DEFAULT_TTL, fire_extension_days: 60, max_days: 30 });
    expect(ttl({ max_days: 120 })).toEqual({ ...DEFAULT_TTL, max_days: 120 });
  });

  test("advise_repeat_hours and min_term_matches: 0 is a valid value (disables), negatives and junk fall back", () => {
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: 0 } }).before_tool.advise_repeat_hours).toBe(0);
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: 12 } }).before_tool.advise_repeat_hours).toBe(12);
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: -1 } }).before_tool.advise_repeat_hours).toBe(4);
    // a numeric string is junk, not 12: pickNumber accepts numbers only
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: "12" } }).before_tool.advise_repeat_hours).toBe(4);
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: 0 } }).before_model.min_term_matches).toBe(0);
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: 3 } }).before_model.min_term_matches).toBe(3);
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: -2 } }).before_model.min_term_matches).toBe(2);
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: null } }).before_model.min_term_matches).toBe(2);
    // The rest of each block survives a partial override.
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: 0 } }).before_tool).toEqual({ ...DEFAULT_CONFIG.before_tool, advise_repeat_hours: 0 });
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: 0 } }).before_model).toEqual({ ...DEFAULT_CONFIG.before_model, min_term_matches: 0 });
  });
});
```

Run: `npx vitest run test/config.test.ts`
Expected: FAIL — all 4 tests, each on its first assertion against a value that does not exist yet (vitest does not type-check, and a named import the module does not export is `undefined` under vite-node, so the file loads and runs):
- "defaults: …" — `expected undefined to be 4` (`DEFAULT_CONFIG.before_tool.advise_repeat_hours`);
- "pickEnumList via extraction.auto_activate_types: …" — `expected undefined to deeply equal [ 'pitfall', 'policy', 'workflow' ]` (no pick line yet, so the merged `extraction` block lacks the key);
- "ttl.*: …" — `expected undefined to deeply equal { correction_days: 3, convention_days: 2 }` (`merged.ttl` is `undefined`; spreading the still-undefined `DEFAULT_TTL` adds nothing — vitest prints the literal truncated: `expected undefined to deeply equal { correction_days: 3, …(1) }`);
- "advise_repeat_hours and min_term_matches: …" — `expected undefined to be +0` (vitest/loupe prints zero as `+0`).

- [ ] **Step 2: Pin the installed and the loaded defaults in `test/cli-install.test.ts`**

- `:22` becomes `import { DEFAULT_CONFIG, DEFAULT_TTL, loadConfig } from "../src/core/config";` and `:24` becomes `import { MEMORY_TYPES, type ProbeResult } from "../src/core/vocabulary";` (Task 15 verifies `:24`, G3).
- In the fresh-install test, directly after `:145` (`expect(readJson(project.paths.config).schema).toBe("config.v1");`) add (`readJson<T>(file)` is the file's own helper, `:40`):

```ts
    // 0.6.0-rc.4: a fresh config.json is the whole DEFAULT_CONFIG, new knobs included; the allow-list reads back as all five.
    const written = readJson<{ before_tool: { advise_repeat_hours: number }; before_model: { min_term_matches: number }; ttl: unknown }>(project.paths.config);
    expect(written.before_tool.advise_repeat_hours).toBe(4);
    expect(written.before_model.min_term_matches).toBe(2);
    expect(written.ttl).toEqual(DEFAULT_TTL);
    expect(loadConfig(project.paths.config).extraction.auto_activate_types).toEqual([...MEMORY_TYPES]);
```

- In the rc.1 flip test, directly after `:317` (`expect(config.dream.full_sweep_per_run).toBe(DEFAULT_CONFIG.dream.full_sweep_per_run);`) add:

```ts
    // … and so are rc.4's: the rc.1 file names none of them (RC1_CONFIG stays what rc.1 wrote), the loaded config carries the defaults.
    expect(config.before_tool.advise_repeat_hours).toBe(4);
    expect(config.before_model.min_term_matches).toBe(2);
    expect(config.extraction.auto_activate_types).toEqual([...MEMORY_TYPES]);
    expect(config.ttl).toEqual(DEFAULT_TTL);
```

Run: `npx vitest run test/cli-install.test.ts`
Expected: FAIL — exactly the two edited tests ("registers exec-form hooks, migrates, builds the snapshot, excludes the settings file and passes the self-test" at `:108` and "turns a 0.6.0-rc.1 install's default autonomy_level standard into full, keeps every other key, and says so once" at `:306`), both with `expected undefined to be 4` (`before_tool.advise_repeat_hours` of the written / loaded config); every other install test stays green.

- [ ] **Step 3: Add the types and the defaults in `src/core/config.ts`**

One step for one file: the `HarnessConfig` members and the `DEFAULT_CONFIG` members only typecheck together (`DEFAULT_CONFIG: HarnessConfig` would miss required properties without them), and the `mergeConfig` errors below are the intended checkpoint.

Import (`:8-13`, keep the multi-line layout): `import { AUTONOMY_LEVELS, MEMORY_TYPES, PROVIDERS, type AutonomyLevel, type MemoryType, type ProviderName } from "./vocabulary";`

After `TriggerBudget` (`:15-18`), before `HarnessConfig`: `export interface TtlConfig` with the six `number` members in the order `knowledge_days, correction_days, convention_days, task_days, fire_extension_days, max_days`, one doc comment each naming the rc.3 constant it defaults — `knowledge_days` "auto-activated decision / architecture_constraint rows (KNOWLEDGE_TTL_DAYS)", `correction_days` "correction / failure_resolution rows (CORRECTION_TTL_DAYS)", `convention_days` "every other kind, and the base of the reinforce doubling ladder min(max_days, convention_days · 2^v) (TTL_BASE_DAYS)", `task_days` "`task`-horizon rows, from activation, reinforce and fire alike (TASK_TTL_DAYS / TASK_HORIZON_TTL_DAYS)", `fire_extension_days` "a fire extends the TTL to last_fired_at + this (FIRE_TTL_EXTENSION_DAYS)", `max_days` "ceiling of the reinforce ladder (TTL_MAX_DAYS); mergeConfig raises it to the largest base" — and the interface comment "0.6.0-rc.4 (design §5.2): the TTL day counts the promotion layer reads; the defaults are 0.6.0-rc.3's constants in src/promotion/authority.ts and src/promotion/revalidate.ts." Then `export const DEFAULT_TTL: TtlConfig = { knowledge_days: 30, correction_days: 30, convention_days: 7, task_days: 7, fire_extension_days: 14, max_days: 90 };`.

`HarnessConfig`:
- in `before_tool` after `auto_escalation` (`:42`) add `advise_repeat_hours: number;` with the doc comment "0.6.0-rc.4 (design §1.4): an auto row at `advise` fires at most once per this many hours per session (read from the ledger tail); 0 disables the cooldown. A derived rule of a cooled row is withheld too; soft_deny / confirm / deny rows, human rows and manual policy rules are never cooled.";
- in `before_model` after `min_score` (`:46`) add `min_term_matches: number;` with "0.6.0-rc.4 (design §3.3): distinct query stems a lexical hit must match on a prompt of ≥ 3 content stems (an alias hit always passes; a 1–2-stem prompt needs an exact or alias match). 0 disables the coverage gate.";
- in `extraction` after `decision_only_per_day` (`:70`) add `auto_activate_types: MemoryType[];` with "0.6.0-rc.4 (design §4.2): the types decideTier may activate automatically; a candidate of any other type stays `candidate(type_disabled)` under every level. Default all five; `[]` means nothing auto-activates; a list of unknown names only falls back to the default.";
- after `retention` (`:97-103`) add `ttl: TtlConfig;` with "0.6.0-rc.4 (design §5.2): see TtlConfig.".

`DEFAULT_CONFIG`: `advise_repeat_hours: 4,` after `auto_escalation: { enabled: true, sessions: 2 },` (`:120`); `min_term_matches: 2,` after `min_score: 0.35,` (`:125`); `auto_activate_types: [...MEMORY_TYPES],` after `decision_only_per_day: 5,` (`:139`); `ttl: DEFAULT_TTL,` after the `retention:` line (`:152`).

Run: `npm run typecheck`
Expected: FAIL — three errors, all in `src/core/config.ts` inside the object literal `mergeConfig` returns (`return {` at `:193`): TS2322 at `before_tool: {` (chain ends "Property 'advise_repeat_hours' is missing in type … but required in type …"), TS2322 at `before_model: {` ('min_term_matches' is missing), TS2741 at `extraction: {` ("Property 'auto_activate_types' is missing …"). The fourth omission, `ttl` at the top level, is masked by TypeScript's per-property elaboration and would surface as TS2741 at `return {` only once the three nested keys exist — Step 4 adds all four at once, so it never shows on its own. Nothing else builds a `HarnessConfig` block by hand: every typed literal spreads `DEFAULT_CONFIG` or one of its blocks (`test/consolidate.test.ts:186`, `:679`; `test/authority.test.ts:83`), `test/embedding/helper-real-model.test.ts:212` goes through `mergeConfig`, `RC1_CONFIG` is a `Record<string, unknown>`, and the test files of Steps 1–2 (typechecked too: `tsconfig.json` includes `test/**/*.ts`) now resolve every name they reference.

- [ ] **Step 4: Add the two pickers and the five `mergeConfig` lines in `src/core/config.ts`**

One step for one file: the five lines call the two pickers, and the pickers alone change no checkable result (`tsconfig.json` sets no `noUnusedLocals`, so they would not even warn).

Pickers, private, after `pickBudget` (`:172-178`):
- `function pickEnumList<T extends string>(value: unknown, allowed: readonly T[], fallback: readonly T[]): T[]` — the rule in Produces; approach: `Array.isArray` guard, filter with `pickEnum`'s `(allowed as readonly string[]).includes` test while a `Set` drops repeats, then `value.length > 0 && known.length === 0 ? [...fallback] : known`. Doc comment: "0.6.0-rc.4: a tolerant list of enum names — unknown members are dropped, a repeat keeps its first position, `[]` is a valid empty list; a non-empty list with no known name falls back to the default, because a typo must not switch a feature off silently."
- `function mergeTtl(value: Record<string, unknown>, base: TtlConfig): TtlConfig` — the `ttl.*` rule in Produces (`pickNumber(value.<key>, base.<key>, 1)` per key, then the `Math.max` over the picked values). Doc comment: "Each key through pickNumber (minimum 1 day); then max_days is raised to the largest base so the ladder's ceiling never sits below its floor."

`mergeConfig` (`:180-257`): after `const retention = …` (`:190`) add `const ttl = isRecord(override.ttl) ? override.ttl : {};`; in `before_tool` after the `auto_escalation: { … }` block (`:201-204`) add `advise_repeat_hours: pickNumber(beforeTool.advise_repeat_hours, base.before_tool.advise_repeat_hours),`; in `before_model` after `min_score: …` (`:208`) add `min_term_matches: pickNumber(beforeModel.min_term_matches, base.before_model.min_term_matches),`; in `extraction` after `decision_only_per_day: …` (`:225`) add `auto_activate_types: pickEnumList(extraction.auto_activate_types, MEMORY_TYPES, base.extraction.auto_activate_types),`; after the `retention: { … }` block (`:244-250`) add `ttl: mergeTtl(ttl, base.ttl),`.

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run test/config.test.ts test/cli-install.test.ts`
Expected: PASS (4 tests in `config.test.ts`; every `cli-install` test green — `:319` still holds because `RC1_CONFIG` is untouched and install still rewrites exactly one value).

- [ ] **Step 6: Run the pins that already covered the config shape**

Run: `npx vitest run test/promotion-escalation.test.ts test/cli-doctor-status.test.ts test/cli-recall.test.ts`
Expected: PASS — `promotion-escalation.test.ts:137` (`before_tool` equals the default block, so the new key is picked), doctor and recall unchanged.

- [ ] **Step 7: Commit**

```bash
git add src/core/config.ts test/config.test.ts test/cli-install.test.ts
git commit -m "feat(config): rc.4 keys: advise_repeat_hours, min_term_matches, auto_activate_types, ttl block (0.6.0-rc.4)" -m "before_tool.advise_repeat_hours (4; 0 = cooldown off), before_model.min_term_matches (2; 0 = coverage gate off), extraction.auto_activate_types (all five; pickEnumList drops unknown names, keeps [] empty and falls back to the default for an all-unknown list) and the ttl block (rc.3's constants as defaults; pickNumber minimum 1; max_days raised to the largest base). Pure parser tests in test/config.test.ts; hm install writes the new keys into a fresh config.json and an rc.1 file still loads to the defaults." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 2: TTL threading (`TtlConfig` through promotion / dream / CLI accept paths; `computeRevalidation` uses `tierTtlDays`)

**Files:**
- Modify: `src/promotion/authority.ts:12` (import), `:41-60` (constants, `baseTtlDays`, `tierTtlDays`), `:167-197` (`DecideTierInput`), `:278`, `:308` (the two `tierTtlDays` calls)
- Modify: `src/promotion/revalidate.ts:13-23` (imports, constants), `:27-35` (`ttlDays`, `baseTtlDays`), `:74-87` (`computeRevalidation`), `:97-101` (`RevalidateOptions`), `:125`, `:137-139` (`ExtendTtlOnFireOptions`), `:163`
- Modify: `src/promotion/proposals.ts:18-38` (imports), `:231-246` (`DecideProposalInput`), `:347`, `:420`, `:507-516` (`AutoDemotionInput`), `:583-591`
- Modify: `src/promotion/replacement.ts:34-49` (imports), `:171-181` (`ApplySupersedeInput`), `:227-235`
- Modify: `src/dream/reconcile.ts:1064`, `:1124`, `:1292-1326` (`tierInputFor`), `:1376-1382`
- Modify: `src/dream/consolidate.ts:150-154` (`fireAndOverride`), `:210-233` (`sweepTierInput`), `:328`, `:336`, `:363`, `:393`, `:923`
- Modify: `src/cli/commands/proposals.ts:131`, `:143`; `src/cli/commands/review.ts:91`
- Test: `test/authority.test.ts:4` (import), `:167-188` (`input()` helper), `:278-299`, new test after `:484`; `test/promotion-revalidate.test.ts` (new import above `:4`; every call at `:19-25`, `:29-35`, `:48`, `:54`, `:59`, `:66`, `:72`, `:75-76`, `:99`, `:111`, `:116`, `:124`, `:129`, `:139`, `:141`, `:143`, `:149`, `:154`, `:160`, `:163`, `:165-166`, `:173`, `:178`, `:182`; new tests after `:77` and after `:183`); `test/proposals.test.ts:11` (import) + its 43 `decideProposal(db, {` / `evaluateAutoDemotion(db, {` literals; `test/promotion-replacement.test.ts` (new import above `:10`; `:107`, `:193`, `:197`, `:233`, `:241`, `:278`, `:339`, `:367-375`, `:424`, `:484-490`); `test/consolidate.test.ts:13` (import), `:173`, `:318`, `:319`, `:1072`, `:1079`; `test/reconcile-replay.test.ts:13` (import), `:1448`, `:2119`
- Stay green (no edit): `test/reconcile-neighbour.test.ts:523` (`TASK_TTL_DAYS` is 7), replay s09 / s11 through `test/eval-replay.test.ts:143-158`, `test/hook-bundle-imports.test.ts` (Step 20 adds a file to the hook graph), `src/promotion/index.ts` (every exported name keeps its name; no edit)

**Interfaces:**
- Consumes (Task 1): `export interface TtlConfig { knowledge_days; correction_days; convention_days; task_days; fire_extension_days; max_days }` (six `number`s), `export const DEFAULT_TTL: TtlConfig` (= `{ 30, 30, 7, 7, 14, 90 }` in that order), `HarnessConfig.ttl: TtlConfig` — all from `src/core/config.ts`.
- Produces:
  - `src/promotion/authority.ts`: `export const KNOWLEDGE_TTL_DAYS = DEFAULT_TTL.knowledge_days`; `export const TASK_TTL_DAYS = DEFAULT_TTL.task_days`; `export function baseTtlDays(kind: KnowledgeKind | null | undefined, ttl: TtlConfig): number` (`correction` / `failure_resolution` → `ttl.correction_days`, else `ttl.convention_days`); `export function tierTtlDays(kind: KnowledgeKind | null | undefined, horizon: Horizon | null | undefined, type: MemoryType, ttl: TtlConfig): number` (horizon `task` → `ttl.task_days`; `decision` / `architecture_constraint` → `ttl.knowledge_days`; else `baseTtlDays(kind, ttl)`); `DecideTierInput.ttl: TtlConfig` (**required**).
  - `src/promotion/revalidate.ts`: `export const TTL_BASE_DAYS = DEFAULT_TTL.convention_days`, `TTL_MAX_DAYS = DEFAULT_TTL.max_days`, `CORRECTION_TTL_DAYS = DEFAULT_TTL.correction_days`, `FIRE_TTL_EXTENSION_DAYS = DEFAULT_TTL.fire_extension_days`, `TASK_HORIZON_TTL_DAYS = DEFAULT_TTL.task_days`; `export function ttlDays(validationCount: number, ttl: TtlConfig): number` (= `min(ttl.max_days, ttl.convention_days · 2^max(0, floor(v)))`); `export function baseTtlDays(kind, ttl: TtlConfig): number` (same rule as authority.ts); `export function computeRevalidation(memory: Pick<MemoryRecord, "evidenceCount" | "knowledgeKind" | "ttlExpiresAt" | "revalidateAfter" | "type"> & { horizon?: Horizon | null }, now: string, ttl: TtlConfig): RevalidationPlan` — `days = horizon === "task" ? ttl.task_days : max(ttlDays(v, ttl), tierTtlDays(kind, horizon, type, ttl))` (the floor is `baseTtlDays(kind, ttl)` until Step 20); `RevalidateOptions.ttl: TtlConfig`; `ExtendTtlOnFireOptions.ttl: TtlConfig` (both **required**; the fire extension is `ttl.fire_extension_days`, `min(ttl.fire_extension_days, ttl.task_days)` for a `task` row).
  - `src/promotion/proposals.ts`: `DecideProposalInput.ttl: TtlConfig`; `AutoDemotionInput.ttl: TtlConfig` (both required; Task 3 adds `allowedTypes?` beside them).
  - `src/promotion/replacement.ts`: `ApplySupersedeInput.ttl: TtlConfig` (required).
  - `src/dream/consolidate.ts` (private): `function sweepTierInput(memory: MemoryRecord, provenance: ProvenanceRepository, remaining: number, now: string, config: HarnessConfig): DecideTierInput` passing `ttl: config.ttl` (Task 3 reads `config.extraction.auto_activate_types` from the same parameter); `function fireAndOverride(db: SqlJsDatabase, repository: MemoryRepository, config: HarnessConfig, now: string, report: DreamReport): boolean`.
  - `src/dream/reconcile.ts` (private): `tierInputFor` passes `ttl: config.ttl`.

**Stated choices** (made here, not open):
- Line numbers are from HEAD `05de1a2` (the code is identical at `e242fdf`); Task 1 edits only `src/core/config.ts` and its tests, so nothing here has moved yet — still, locate every edit by the quoted text, never by the number alone.
- `computeRevalidation(memory, now, ttl)` has no `validationCount` parameter: the function derives it from `memory.evidenceCount` (`revalidate.ts:79`). Its only callers are `revalidate.ts:125` and `test/promotion-revalidate.test.ts`; nothing later calls it directly.
- The rc.3 constants stay exported and equal `DEFAULT_TTL.*`, so every existing numeric pin keeps its number and `src/promotion/index.ts` re-exports them unchanged. `ttl` is required at every boundary (design §5.2: no caller silently falls back); the CLI accept paths pass `ctx.config.ttl` (`options.config.ttl` inside `applyReviewKey`).
- `fireAndOverride` takes `config` before `now`, mirroring `fullSweep`'s parameter order (`consolidate.ts:319`); `sweepTierInput` takes `config` last, after `now`.
- The threading commit (Step 17) is behaviour-neutral: Step 5 adds `type` to `computeRevalidation`'s `Pick` without reading it; the one semantic change of §5.2 (the type-aware floor) lands in Step 20 and its own commit, so a bisect separates the two.
- `src/promotion/revalidate.ts` is in the hook bundle's static import graph (`src/activation/scoring.ts` imports `trustMultiplier`); Step 20's `./authority` import adds `authority.ts` to that graph without a forbidden package (stated there). The dependency runs revalidate → authority only — `authority.ts` never imports `revalidate.ts`, so the barrel comment at `src/promotion/index.ts:4-5` stays true.
- Imports stay sorted by specifier as every touched file keeps them: `../core/config` above `../core/vocabulary`, `./authority` after `../memory/repository`, `../src/core/config` above `../src/core/errors` / `../src/memory`.

- [ ] **Step 1: Thread `DEFAULT_TTL` through the existing tests (mechanical; green today)**

`test/authority.test.ts`:
- `:4` → `import { DEFAULT_CONFIG, DEFAULT_TTL, type HarnessConfig, type TtlConfig } from "../src/core/config";` (`TtlConfig` is used by Step 2's test).
- In `input()` (`:167-188`) add `ttl: DEFAULT_TTL,` after `now: NOW,` (`:185`), before `...overrides`. `full()` / `decision()` / `marked()` (`:302-313`) all go through `input()`, so every `DecideTierInput` the file builds carries it.
- In the test "baseTtlDays / tierTtlDays / addDays" (`:278-299`): every `baseTtlDays(x)` → `baseTtlDays(x, DEFAULT_TTL)`, every `tierTtlDays(a, b, c)` → `tierTtlDays(a, b, c, DEFAULT_TTL)` (values unchanged).

`test/promotion-revalidate.test.ts`:
- Above `:4` (`import { MemoryRepository } from "../src/memory";`) add `import { DEFAULT_TTL, type TtlConfig } from "../src/core/config";`.
- `:19-25`: `ttlDays(n)` → `ttlDays(n, DEFAULT_TTL)`; `:29-35`: `baseTtlDays(k)` → `baseTtlDays(k, DEFAULT_TTL)`.
- `:48`, `:54`, `:59`, `:66`, `:72`, `:75`, `:76`: each `computeRevalidation({ … }, T0)` literal gains `type: "pitfall"` and the third argument `DEFAULT_TTL`.
- `:99`, `:111`, `:116`, `:124`, `:129`, `:139`, `:141`, `:143`, `:173`: each `revalidateMemory(db, …, { now…, closedAt… })` options object gains `ttl: DEFAULT_TTL`.
- `:149`, `:154`, `:160`, `:163`, `:165`, `:166`, `:178`, `:182`: each `extendTtlOnFire(db, …, { lastFiredAt… })` options object gains `ttl: DEFAULT_TTL`.

Run: `npx vitest run test/authority.test.ts test/promotion-revalidate.test.ts`
Expected: PASS with today's test counts — vitest does not typecheck, and an extra argument or property is ignored at runtime. (`npm run typecheck` fails from here until Step 15 — excess properties `ttl` / `type`, wrong arity — that is expected.)

- [ ] **Step 2: Write the three failing tests for a custom `TtlConfig`**

`test/authority.test.ts`, inside the `describe("autonomy_level full …")` block, directly after the test that ends at `:484` ("TTL by horizon and type …"):

```ts
    test("TtlConfig drives decideTier and tierTtlDays under every level (0.6.0-rc.4 design §5.2)", () => {
      const short: TtlConfig = { ...DEFAULT_TTL, knowledge_days: 10, correction_days: 3, convention_days: 2, task_days: 1 };
      expect(tierTtlDays("correction", null, "pitfall", short)).toBe(3);
      expect(tierTtlDays("failure_resolution", "durable", "pitfall", short)).toBe(3);
      expect(tierTtlDays("convention", null, "workflow", short)).toBe(2);
      expect(tierTtlDays(null, undefined, "policy", short)).toBe(2);
      expect(tierTtlDays("decision", "durable", "decision", short)).toBe(10);
      expect(tierTtlDays("convention", null, "architecture_constraint", short)).toBe(10);
      expect(tierTtlDays("correction", "task", "pitfall", short)).toBe(1);
      expect(tierTtlDays("decision", "task", "decision", short)).toBe(1);
      expect(baseTtlDays("correction", short)).toBe(3);
      expect(baseTtlDays(null, short)).toBe(2);
      // full: a correction pitfall gets correction_days, a decision row knowledge_days, a task row task_days — revalidate_after at the midpoint
      expect(decideTier(full({ ttl: short }))).toEqual({ status: "active", ttlExpiresAt: "2026-11-11T00:00:00.000Z", revalidateAfter: "2026-11-09T12:00:00.000Z" });
      expect(decideTier(decision({ ttl: short }))).toEqual({ status: "active", ttlExpiresAt: "2026-11-18T00:00:00.000Z", revalidateAfter: "2026-11-13T00:00:00.000Z" });
      expect(decideTier(full({ ttl: short, horizon: "task" }))).toEqual({ status: "active", ttlExpiresAt: "2026-11-09T00:00:00.000Z", revalidateAfter: "2026-11-08T12:00:00.000Z" });
      // standard reads the same block
      expect(decideTier(input({ ttl: short }))).toEqual({ status: "active", ttlExpiresAt: "2026-11-11T00:00:00.000Z", revalidateAfter: "2026-11-09T12:00:00.000Z" });
      // the exported constants are the defaults, so every pin above keeps its number
      expect(KNOWLEDGE_TTL_DAYS).toBe(DEFAULT_TTL.knowledge_days);
      expect(TASK_TTL_DAYS).toBe(DEFAULT_TTL.task_days);
    });
```

`test/promotion-revalidate.test.ts`, in `describe("TTL math")`, after the test ending at `:77`:

```ts
  test("TtlConfig drives the ladder base and ceiling, the kind floor and the task ceiling (0.6.0-rc.4 design §5.2)", () => {
    // Built directly, not through mergeConfig: max_days below knowledge_days is fine here, the ladder reads only convention_days / max_days.
    const short: TtlConfig = { knowledge_days: 10, correction_days: 3, convention_days: 2, task_days: 1, fire_extension_days: 2, max_days: 5 };
    expect(ttlDays(0, short)).toBe(2);
    expect(ttlDays(1, short)).toBe(4);
    expect(ttlDays(2, short)).toBe(5);
    expect(ttlDays(9, short)).toBe(5);
    expect(baseTtlDays("correction", short)).toBe(3);
    expect(baseTtlDays("failure_resolution", short)).toBe(3);
    expect(baseTtlDays("convention", short)).toBe(2);
    expect(baseTtlDays(null, short)).toBe(2);
    const correction = computeRevalidation({ evidenceCount: 1, knowledgeKind: "correction", type: "pitfall", ttlExpiresAt: null, revalidateAfter: null }, T0, short);
    expect(correction.days).toBe(3);
    expect(correction.ttlExpiresAt).toBe(isoPlus(T0, { days: 3 }));
    expect(correction.revalidateAfter).toBe(isoPlus(T0, { days: 1, hours: 12 }));
    const convention = computeRevalidation({ evidenceCount: 3, knowledgeKind: "convention", type: "workflow", ttlExpiresAt: null, revalidateAfter: null }, T0, short);
    expect(convention.days).toBe(5);
    const task = computeRevalidation({ evidenceCount: 4, knowledgeKind: "correction", type: "pitfall", ttlExpiresAt: null, revalidateAfter: null, horizon: "task" }, T0, short);
    expect(task.days).toBe(1);
    expect(task.ttlExpiresAt).toBe(isoPlus(T0, { days: 1 }));
    // the exported constants are DEFAULT_TTL, so the pins above keep their numbers
    expect(TASK_HORIZON_TTL_DAYS).toBe(DEFAULT_TTL.task_days);
  });
```

Same file, in `describe("revalidateMemory / extendTtlOnFire")`, after the test ending at `:183`:

```ts
  test("revalidateMemory and extendTtlOnFire read the row's days from TtlConfig", () => {
    // convention_days 2 keeps the ladder base (ttlDays(0) = 2) below correction_days, so the kind floor (3) is what the row gets.
    const short: TtlConfig = { ...DEFAULT_TTL, correction_days: 3, convention_days: 2, fire_extension_days: 2, task_days: 1 };
    const correction = memories.create(autoMemory({ status: "active", knowledgeKind: "correction" }));
    memories.updateDerived(correction.id, { evidenceScore: 2, evidenceCount: 1, distinctSessionCount: 1 });
    expect(revalidateMemory(db, correction.id, { now: T0, closedAt: T0, ttl: short }).memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 3 }));

    const fired = memories.create(autoMemory({ status: "active", summary: "Fired with a short extension" }));
    expect(extendTtlOnFire(db, fired.id, { lastFiredAt: T0, ttl: short }).memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 2 }));
    const task = memories.create(autoMemory({ status: "active", summary: "Task row with a short ceiling", horizon: "task" }));
    expect(extendTtlOnFire(db, task.id, { lastFiredAt: T0, ttl: short }).memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 1 }));
  });
```

(`autoMemory` is a `pitfall` with `knowledgeKind: "correction"`; `T0` = `2026-11-08T00:00:00.000Z`. `evidenceCount: 1` → `v = 0` → `days = max(2, 3) = 3`; fire pins: `fire_extension_days` 2 for the durable row, `min(2, task_days 1) = 1` for the task row.)

- [ ] **Step 3: Run the new tests to verify they fail**

Run: `npx vitest run test/authority.test.ts test/promotion-revalidate.test.ts -t "TtlConfig"`
Expected: 3 FAIL — `authority.test.ts`: `expected 30 to be 3` (today's `tierTtlDays` ignores a fourth argument); "TTL math": `expected 7 to be 2` (`ttlDays(0, short)`); the DB test: `expected '2026-12-08T00:00:00.000Z' to be '2026-11-11T00:00:00.000Z'` (today's code ignores `ttl`: `max(ttlDays(0) = 7, CORRECTION_TTL_DAYS 30) = 30` → T0 + 30 d).

- [ ] **Step 4: Thread `TtlConfig` through `src/promotion/authority.ts`**

- `:12` → `import { DEFAULT_TTL, type HarnessConfig, type TtlConfig } from "../core/config";`
- `:41-49` → `export const KNOWLEDGE_TTL_DAYS = DEFAULT_TTL.knowledge_days;` and `export const TASK_TTL_DAYS = DEFAULT_TTL.task_days;`, each with the doc comment "0.6.0-rc.3's TTL of <an auto-activated decision / architecture_constraint row | a `task`-horizon row>; since 0.6.0-rc.4 the live value is `config.ttl.<knowledge_days | task_days>`."; then `baseTtlDays(kind, ttl)` with the signature and rule of Produces, doc comment "correction / failure_resolution → ttl.correction_days, everything else → ttl.convention_days (src/promotion/revalidate.ts reads the same block)." (replacing the `:46` "kept duplicated" sentence).
- `:51-60` → `tierTtlDays(kind, horizon, type, ttl)` with the signature and rule of Produces; in the doc comment `TASK_TTL_DAYS` → `ttl.task_days`, `KNOWLEDGE_TTL_DAYS` → `ttl.knowledge_days`, `baseTtlDays(kind)` → `baseTtlDays(kind, ttl)`.
- `DecideTierInput` (`:167-197`): after `now: string;` (`:177`) add `/** 0.6.0-rc.4 (design §5.2): the TTL day counts (`config.ttl`); required so no caller silently falls back to the defaults. */ ttl: TtlConfig;`; in the `horizon?` doc comment (`:187`) "the 7-day TTL" → "the `ttl.task_days` TTL".
- `:278` and `:308` → `activeDecision(input.now, tierTtlDays(input.knowledgeKind, input.horizon, memory.type, input.ttl))`.

Run: `npx vitest run test/authority.test.ts`
Expected: PASS, Step 2's test included (the file imports `../src/promotion/authority` directly, and `authority.ts` imports nothing from the still-untouched `revalidate.ts`).

- [ ] **Step 5: Thread `TtlConfig` through `src/promotion/revalidate.ts`**

- Imports (`:13-16`): add `import { DEFAULT_TTL, type TtlConfig } from "../core/config";` above the `../core/vocabulary` import.
- `:18-23` → the five constants of Produces, defined from `DEFAULT_TTL`; keep the `:22` doc comment; add one line above the block: "0.6.0-rc.3's constants, kept exported as the defaults; the live values come from `config.ttl` (0.6.0-rc.4 design §5.2)."
- `:27-31` → `ttlDays(validationCount, ttl)` and `:33-35` → `baseTtlDays(kind, ttl)`: signatures and formulas of Produces (`TTL_MAX_DAYS` / `TTL_BASE_DAYS` / `CORRECTION_TTL_DAYS` in the bodies become `ttl.max_days` / `ttl.convention_days` / `ttl.correction_days`).
- `:75-78` → the `computeRevalidation` signature of Produces (the `Pick` gains `"type"`, carried but not read until Step 20); `:82` → `const days = memory.horizon === "task" ? ttl.task_days : Math.max(ttlDays(validationCount, ttl), baseTtlDays(memory.knowledgeKind, ttl));`; the comment at `:80-81`: `TASK_HORIZON_TTL_DAYS` → `ttl.task_days`.
- `RevalidateOptions` (`:97-101`) gains `/** 0.6.0-rc.4: `config.ttl`. */ ttl: TtlConfig;`; `:125` → `computeRevalidation(memory, options.now, options.ttl)`.
- `ExtendTtlOnFireOptions` (`:137-139`) gains `ttl: TtlConfig;`; `:163` → `const extensionDays = memory.horizon === "task" ? Math.min(options.ttl.fire_extension_days, options.ttl.task_days) : options.ttl.fire_extension_days;`; the doc at `:142-143`: "+ 14 d" → "+ `ttl.fire_extension_days`", `TASK_HORIZON_TTL_DAYS` → `ttl.task_days`.
- Module header: `:4` → `ttlDays(v) = min(ttl.max_days, ttl.convention_days · 2^v)`, `:7` → `last_fired_at + ttl.fire_extension_days` (defaults: 90 / 7 / 14); `:5-6` are rewritten in Step 20.

Run: `npx vitest run test/promotion-revalidate.test.ts && npm run typecheck`
Expected: vitest PASS (both Step 2 tests; every existing pin keeps its number because the constants are `DEFAULT_TTL`). `tsc` FAIL with errors only in `src/promotion/proposals.ts` (`:347` arity, `:420` `ttl` missing from `RevalidateOptions`), `src/dream/reconcile.ts` (`:1064` `ttl` missing; `tierInputFor`'s literal lacks `ttl`) and `src/dream/consolidate.ts` (`:154` `ttl` missing; `sweepTierInput`'s literal lacks `ttl`) — nothing under `test/`: `test/authority.test.ts` builds every `DecideTierInput` through `input()`, and no other test calls `revalidateMemory` / `extendTtlOnFire` / `computeRevalidation` / `ttlDays` / `baseTtlDays` / `tierTtlDays` (`test/reconcile-neighbour.test.ts:40` imports constants only — `SILENT_WRITE_MIN_EVIDENCE`, `TASK_TTL_DAYS` — no function).

- [ ] **Step 6: Thread `ttl` through `src/promotion/proposals.ts`**

- After `:20` (`../activation/signature`), before the `../core/episode-types` import: `import type { TtlConfig } from "../core/config";`.
- `DecideProposalInput` (`:231-246`) gains `/** 0.6.0-rc.4 (design §5.2): `config.ttl`, read by the auto_rule supersede activation and the revalidate accept. */ ttl: TtlConfig;` (Task 3 adds `allowedTypes?` beside it).
- `:347` → `tierTtlDays(promoted.knowledgeKind, promoted.horizon, promoted.type, input.ttl)`; in the comment at `:345-346` "the 7-day ceiling" → "`ttl.task_days`", `KNOWLEDGE_TTL_DAYS` → `ttl.knowledge_days`, `baseTtlDays(kind)` → `baseTtlDays(kind, ttl)`.
- `:420` → `revalidateMemory(db, target.id, { now: input.now, closedAt: input.now, ttl: input.ttl })`.
- `AutoDemotionInput` (`:507-516`) gains `ttl: TtlConfig;`; the `decideProposal` literal at `:583-591` gains `ttl: input.ttl,`.

Run: `npm run typecheck`
Expected: FAIL; `src/promotion/proposals.ts` is clean. Remaining: `src/promotion/replacement.ts:227-235` (the `decideProposal` literal lacks `ttl`), `src/dream/reconcile.ts` (`:1064`, `:1124`, `tierInputFor`), `src/dream/consolidate.ts` (`:154`, `sweepTierInput`, `:363`), the three CLI sites (`src/cli/commands/proposals.ts:131`, `:143`, `src/cli/commands/review.ts:91`), and the `decideProposal` / `evaluateAutoDemotion` literals of the four test files (`test/proposals.test.ts`, `test/promotion-replacement.test.ts`, `test/consolidate.test.ts`, `test/reconcile-replay.test.ts`).

- [ ] **Step 7: Thread `ttl` through `src/promotion/replacement.ts`**

- Before `:36` (`../core/ids`): `import type { TtlConfig } from "../core/config";`.
- `ApplySupersedeInput` (`:171-181`) gains `/** 0.6.0-rc.4: `config.ttl`, forwarded to decideProposal for the replacement's TTL. */ ttl: TtlConfig;`; the `decideProposal` literal at `:227-235` gains `ttl: input.ttl,`.

Run: `npm run typecheck`
Expected: FAIL with no error under `src/promotion/`. Remaining: `src/dream/reconcile.ts` (`:1064`, `:1124`, `tierInputFor`, `:1376-1382`), `src/dream/consolidate.ts` (`:154`, `sweepTierInput`, `:336`, `:363`), the three CLI sites, and the four test files (now including `test/promotion-replacement.test.ts`'s `applySupersedeResolution` literals).

- [ ] **Step 8: Thread `ttl` through `src/dream/reconcile.ts`**

`state.ctx.config` is a `HarnessConfig` (`ReconcileContext`, `:138-140`).
- `:1064` → `revalidateMemory(state.db, target.id, { now: state.ctx.now, closedAt, ttl: state.ctx.config.ttl });`
- `:1124` `evaluateAutoDemotion(state.db, { … })` gains `ttl: state.ctx.config.ttl` (Task 3 adds `allowedTypes` next to it).
- `tierInputFor` (`:1292-1326`; `const { config } = state.ctx;` at `:1293`): add `ttl: config.ttl,` after `now: state.ctx.now,` (`:1325`); in the comment at `:1314-1315` "(task → 7 days)" → "(task → `ttl.task_days`)".
- The `applySupersedeResolution` literal at `:1376-1382` gains `ttl: state.ctx.config.ttl,`.

Run: `npm run typecheck`
Expected: FAIL; `src/dream/reconcile.ts` is clean. Remaining: `src/dream/consolidate.ts` (`:154`, `sweepTierInput`, `:336`, `:363`), the three CLI sites, the four test files.

- [ ] **Step 9: Thread `ttl` through `src/dream/consolidate.ts`**

`HarnessConfig` is already imported (`:40`).
- `:150` → `function fireAndOverride(db: SqlJsDatabase, repository: MemoryRepository, config: HarnessConfig, now: string, report: DreamReport): boolean`; `:154` → `extendTtlOnFire(db, memory.id, { lastFiredAt: memory.lastFiredAt, ttl: config.ttl })`; `:923` → `step("fire", () => fireAndOverride(db, repository, config, now, report));` (`config` is `runDream`'s parameter, passed to `fullSweep` on the next line already).
- `:210` → `function sweepTierInput(memory: MemoryRecord, provenance: ProvenanceRepository, remaining: number, now: string, config: HarnessConfig): DecideTierInput` with `ttl: config.ttl,` added after `now,` (`:231`); `:328` and `:393` → `sweepTierInput(…, now, config)`.
- The `applySupersedeResolution` literal at `:336` and the `evaluateAutoDemotion` literal at `:363` gain `ttl: config.ttl`.

Run: `npm run typecheck`
Expected: FAIL with no error under `src/promotion/` or `src/dream/`. Remaining: `src/cli/commands/proposals.ts:131`, `:143`, `src/cli/commands/review.ts:91`, the four test files.

- [ ] **Step 10: Thread `ttl` through `src/cli/commands/proposals.ts`**

`:131` and `:143`: the `decideProposal(db, { … })` literal gains `ttl: ctx.config.ttl` (`ctx: CommandContext`; `CommandContext.config` is the loaded `HarnessConfig`, `src/cli/context.ts:56`).

Run: `npm run typecheck`
Expected: FAIL; remaining `src/cli/commands/review.ts:91` and the four test files.

- [ ] **Step 11: Thread `ttl` through `src/cli/commands/review.ts`**

`:91`: the `decideProposal(db, { … })` literal gains `ttl: options.config.ttl` (`applyReviewKey`'s `options: { now: string; config: CommandContext["config"] }`, `:78`).

Run: `npm run typecheck`
Expected: FAIL with errors under `test/` only (the four test files); `src/` is clean.

- [ ] **Step 12: Update the call sites in `test/proposals.test.ts`**

`:11` → `import { DEFAULT_CONFIG, DEFAULT_TTL } from "../src/core/config";` (Task 3 keeps this line as written). Every `decideProposal(db, {` (31) and `evaluateAutoDemotion(db, {` (12) literal — all 43 open on a single line — gains `ttl: DEFAULT_TTL`.

Run: `npm run typecheck`
Expected: FAIL; remaining `test/promotion-replacement.test.ts`, `test/consolidate.test.ts`, `test/reconcile-replay.test.ts`.

- [ ] **Step 13: Update the call sites in `test/promotion-replacement.test.ts`**

Above `:10` (`../src/core/errors`) add `import { DEFAULT_TTL } from "../src/core/config";`. The `applySupersedeResolution` literals at `:107`, `:367-375`, `:424`, `:484-490` and the `decideProposal` literals at `:193`, `:197`, `:233`, `:241`, `:278`, `:339` gain `ttl: DEFAULT_TTL`.

Run: `npm run typecheck`
Expected: FAIL; remaining `test/consolidate.test.ts`, `test/reconcile-replay.test.ts`.

- [ ] **Step 14: Update the call sites in `test/consolidate.test.ts`**

`:13` → `import { DEFAULT_CONFIG, DEFAULT_TTL, type HarnessConfig } from "../src/core/config";`. The `decideProposal` literals at `:173`, `:318`, `:319`, `:1072`, `:1079` gain `ttl: DEFAULT_TTL`.

Run: `npm run typecheck`
Expected: FAIL; remaining `test/reconcile-replay.test.ts:1448`, `:2119`.

- [ ] **Step 15: Update the call sites in `test/reconcile-replay.test.ts`**

`:13` → `import { DEFAULT_CONFIG, DEFAULT_TTL } from "../src/core/config";` (Task 3 later writes the union `{ DEFAULT_CONFIG, DEFAULT_TTL, type HarnessConfig }`). The `decideProposal` literals at `:1448` and `:2119` gain `ttl: DEFAULT_TTL`.

Run: `npm run typecheck`
Expected: PASS — no caller is left; every `DecideTierInput` in `test/authority.test.ts` is built by `input()` / `full()` / `decision()` / `marked()`.

- [ ] **Step 16: Run the threaded suites to verify they pass**

Run: `npx vitest run test/authority.test.ts test/promotion-revalidate.test.ts test/proposals.test.ts test/promotion-replacement.test.ts test/consolidate.test.ts test/reconcile-replay.test.ts test/reconcile-neighbour.test.ts`
Expected: PASS (Step 2's three tests included; every existing pin keeps its number because the constants are `DEFAULT_TTL`).

- [ ] **Step 17: Commit the threading**

```bash
git add src/promotion/authority.ts src/promotion/revalidate.ts src/promotion/proposals.ts src/promotion/replacement.ts src/dream/reconcile.ts src/dream/consolidate.ts src/cli/commands/proposals.ts src/cli/commands/review.ts test/authority.test.ts test/promotion-revalidate.test.ts test/proposals.test.ts test/promotion-replacement.test.ts test/consolidate.test.ts test/reconcile-replay.test.ts
git commit -m "feat(promotion): thread TtlConfig through decideTier, revalidate, proposals and the dream (0.6.0-rc.4)" -m "Design §5.2: config.ttl reaches DecideTierInput, DecideProposalInput, AutoDemotionInput, ApplySupersedeInput, RevalidateOptions and ExtendTtlOnFireOptions as a required field; tierInputFor, sweepTierInput and fireAndOverride read it from the HarnessConfig, the CLI accept paths from ctx.config. The rc.3 constants stay exported as DEFAULT_TTL's values, so no TTL number changes in this commit." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 18: Write the failing test for the type-aware reinforce floor**

In `test/promotion-revalidate.test.ts`, `describe("revalidateMemory / extendTtlOnFire")`, after the test added in Step 2:

```ts
  test("a reinforced decision / architecture_constraint row is extended to at least knowledge_days from the reinforce (0.6.0-rc.4 design §5.2)", () => {
    // Born 10 days ago with the 30-day knowledge TTL (20 days left at T0); the reinforce makes evidence_count 2, so the
    // ladder alone grants 14 days (T0 + 14 < T0 + 20: nothing) — the type-aware floor grants knowledge_days (30).
    const stored = { ttlExpiresAt: isoPlus(T0, { days: 20 }), revalidateAfter: isoPlus(T0, { days: 5 }) };
    const plan = computeRevalidation({ evidenceCount: 2, knowledgeKind: "decision", type: "decision", horizon: "durable", ...stored }, T0, DEFAULT_TTL);
    expect(plan.validationCount).toBe(1);
    expect(plan.days).toBe(30);
    expect(plan.ttlExpiresAt).toBe(isoPlus(T0, { days: 30 }));
    expect(plan.revalidateAfter).toBe(isoPlus(T0, { days: 15 }));
    expect(computeRevalidation({ evidenceCount: 2, knowledgeKind: "convention", type: "architecture_constraint", horizon: null, ...stored }, T0, DEFAULT_TTL).days).toBe(30);
    // A rule type with the same kind keeps the ladder: max(14, convention 7) = 14, and the stored day-20 TTL stands.
    const rule = computeRevalidation({ evidenceCount: 2, knowledgeKind: "convention", type: "workflow", horizon: "durable", ...stored }, T0, DEFAULT_TTL);
    expect(rule.days).toBe(14);
    expect(rule.ttlExpiresAt).toBe(isoPlus(T0, { days: 20 }));
    // A task-horizon knowledge row keeps the task ceiling.
    expect(computeRevalidation({ evidenceCount: 2, knowledgeKind: "decision", type: "decision", horizon: "task", ...stored }, T0, DEFAULT_TTL).days).toBe(7);
    // Through the stored row: what reconcile's reinforceRow calls.
    const row = memories.create(autoMemory({ type: "architecture_constraint", knowledgeKind: "convention", lifecycleTriggers: ["before_model"], status: "active", ...stored }));
    memories.updateDerived(row.id, { evidenceScore: 2, evidenceCount: 2, distinctSessionCount: 1 });
    const result = revalidateMemory(db, row.id, { now: T0, closedAt: T0, ttl: DEFAULT_TTL });
    expect(result.applied).toBe(true);
    expect(result.memory?.validationCount).toBe(1);
    expect(result.memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 30 }));
    expect(result.memory?.revalidateAfter).toBe(isoPlus(T0, { days: 15 }));
  });
```

- [ ] **Step 19: Run the test to verify it fails**

Run: `npx vitest run test/promotion-revalidate.test.ts -t "knowledge_days from the reinforce"`
Expected: FAIL with `expected 14 to be 30` (`plan.days`: after Step 5 the floor is still `baseTtlDays("decision", ttl) = convention_days 7`, so `max(14, 7) = 14`).

- [ ] **Step 20: Implement the floor in `computeRevalidation` (`src/promotion/revalidate.ts`)**

Add `import { tierTtlDays } from "./authority";` after the `../memory/repository` import (`:16`; no cycle — `authority.ts` imports nothing from `revalidate.ts`). `:82` → `const days = memory.horizon === "task" ? ttl.task_days : Math.max(ttlDays(validationCount, ttl), tierTtlDays(memory.knowledgeKind, memory.horizon, memory.type, ttl));`. Update the header (`:5-6`) and the `revalidateMemory` doc (`:104-105`) to read `max(ttlDays(v), tierTtlDays(kind, horizon, type))` — "a reinforced decision / architecture_constraint row gets at least knowledge_days (0.6.0-rc.4 design §5.2)".

Hook bundle: `revalidate.ts` is in `dist/hook-bundle.js`'s static graph (`src/activation/scoring.ts` imports `trustMultiplier`), so this import extends the graph with `src/promotion/authority.ts` (and, through it, `src/activation/tool-vocabulary.ts`, which `src/adapters/hosts/claude-code.ts` already reaches); `authority.ts`'s remaining value imports (`../core/vocabulary`, `../core/config`) are already in the graph, so no forbidden package (`sql.js`, `minimatch`, `@xenova/transformers`, static `minisearch`) is added — `test/hook-bundle-imports.test.ts` runs in the next step.

- [ ] **Step 21: Run the test and the stay-green set**

Run: `npx vitest run test/promotion-revalidate.test.ts test/authority.test.ts test/proposals.test.ts test/promotion-replacement.test.ts test/consolidate.test.ts test/reconcile-replay.test.ts test/hook-bundle-imports.test.ts && npx vitest run test/eval-replay.test.ts -t "s09" && npx vitest run test/eval-replay.test.ts -t "s11" && npm run typecheck`
Expected: PASS — Step 18's test; the existing pins of `test/promotion-revalidate.test.ts` unchanged (pitfall rows: `tierTtlDays` = `baseTtlDays` for them); `test/hook-bundle-imports.test.ts` green with `authority.ts` in the graph; replay s09 (test name `s09 TTL / revalidate / candidate expiry paths and stale suppression in the hooks […]`) and s11 (`s11 reinforce raises TTL and validation_count and escalates advise → soft_deny; …`) green with the default block; `tsc` clean.

- [ ] **Step 22: Commit the behaviour change**

```bash
git add src/promotion/revalidate.ts test/promotion-revalidate.test.ts
git commit -m "fix(promotion): reinforce extends knowledge rows to knowledge_days (type-aware TTL floor) (0.6.0-rc.4)" -m "Design §5.2: computeRevalidation's floor is tierTtlDays(kind, horizon, type) instead of baseTtlDays(kind), so a reinforced decision / architecture_constraint row is extended to at least knowledge_days from the reinforce (a 30-day knowledge row reinforced on day 10 got max(T+30, T+24) — nothing — and staled on day 30). Pitfall / workflow / policy rows and task-horizon rows are unchanged; replay s09 / s11 stay green. revalidate.ts now imports authority.ts, which adds no package to the hook bundle's static graph." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 3: Type allow-list (`allowedTypes`, `type_disabled`, `decideProposal` precedent, sweep)

**Files:**
- Modify: `src/promotion/authority.ts:167-197` (`DecideTierInput`), `:199-200` (`TierReason`), `:249-260` (`decideTierFull` doc), `:281-293` (`decideTier` doc + head)
- Modify: `src/promotion/proposals.ts:23-30` (vocabulary import), `:231-246` (`DecideProposalInput`), `:329-354` (auto_rule supersede branch), `:507-516` (`AutoDemotionInput`), `:583-591` (`evaluateAutoDemotion` → `decideProposal`)
- Modify: `src/promotion/replacement.ts:34-49` (imports), `:171-181` (`ApplySupersedeInput`), `:227-235` (`decideProposal` call)
- Modify: `src/dream/reconcile.ts:1124` (`supportProposal` → `evaluateAutoDemotion`), `:1292-1326` (`tierInputFor`), `:1376-1382` (`resolveContest` → `applySupersedeResolution`)
- Modify: `src/dream/consolidate.ts:203-233` (`sweepTierInput` + doc), `:284-318` (`fullSweep` doc), `:336` (`applySupersedeResolution` call), `:363` (`evaluateAutoDemotion` call)
- Test: `test/authority.test.ts` (import `:5`; new nested `describe` inside the `autonomy_level full` describe `:301-497`)
- Test: `test/proposals.test.ts` (imports `:11`, `:14`; one test inside `describe("decideProposal")` before its closing `:413`; one inside `describe("evaluateAutoDemotion")` before its closing `:581`)
- Test: `test/consolidate.test.ts` (new nested `describe` inside the full-sweep describe that opens at `:185`, after the `supersedeAudits` helper `:443-446`, before the test at `:448`)
- Test: `test/reconcile-replay.test.ts` (import `:13`; one test inside `describe("(f') standard: …")` `:324`, after the test at `:358-376`; new `describe` appended after the last line `:2839`)

Line numbers are from HEAD `05de1a2`; an earlier task may have moved them (Task 2's `ttl` threading touches every function named above) — locate every edit by the quoted text, never by the number alone.

**Interfaces:**
- Consumes (Task 1): `HarnessConfig.extraction.auto_activate_types: MemoryType[]` (default `[...MEMORY_TYPES]`, all five in the `src/core/vocabulary.ts:21-27` order); `DEFAULT_TTL` from `src/core/config.ts`.
- Consumes (Task 2): `DecideTierInput.ttl: TtlConfig` (required — `test/authority.test.ts`'s `input()` / `full()` / `decision()` helpers carry it, and every test below builds its input through them, never a bare `DecideTierInput`); `DecideProposalInput.ttl`, `AutoDemotionInput.ttl`, `ApplySupersedeInput.ttl` (required — every new call below passes `ttl: DEFAULT_TTL`); `sweepTierInput(memory, provenance, remaining, now, config: HarnessConfig)` — this task reads `config.extraction.auto_activate_types` from the parameter Task 2 added; both call sites (`consolidate.ts:328`, `:393`) already pass `config`. Import lines Task 2 already changed: `test/proposals.test.ts:11` and `test/consolidate.test.ts:13` are kept as Task 2 left them; `test/reconcile-replay.test.ts:13` is extended (Step 15).
- Produces:
  - `DecideTierInput.allowedTypes?: readonly MemoryType[]` — omitted = all five
  - `export type TierReason = "evidence" | "cap" | "type" | "replacement" | "autonomy" | "confidence" | "scope" | "trigger" | "security" | "knowledge_cap" | "type_disabled"`
  - `DecideProposalInput.allowedTypes?: readonly MemoryType[]`, `AutoDemotionInput.allowedTypes?: readonly MemoryType[]`, `ApplySupersedeInput.allowedTypes?: readonly MemoryType[]`
  - the effect string `"replacement:left_candidate(type_disabled)"` in `DecideProposalResult.effects`
  - reconcile outcome details: `tier=candidate:type_disabled` (via `appendDetail(outcome, \`tier=candidate:${decision.reason ?? "candidate"}\`)`, `reconcile.ts:1549`) and `auto_demotion:target:superseded|replacement:left_candidate(type_disabled)` (the existing `auto_demotion:${effects.join("|")}` format, `reconcile.ts:1125`)

Stated choices (made here, not open):
1. The check is `input.allowedTypes !== undefined && !input.allowedTypes.includes(memory.type)`; `[]` therefore disables every type (design §4.2: an empty list means nothing auto-activates — the fallback for an all-unknown override is Task 1's `pickEnumList`, not this code).
2. In `decideProposal` the type check is the third `else if` of the chain at `proposals.ts:330-334`: after `human_row` (a human replacement is never type-checked) and after `left_stale` (a human-demoted stale replacement keeps its more specific reason), before the activation. The effect string is the same whether the replacement is a candidate or a ttl_expired-stale row.
3. The CLI accept paths (`src/cli/commands/proposals.ts:131,143`, `src/cli/commands/review.ts:91`) pass no `allowedTypes`: they decide with `decidedBy: "human"` and the check lives in the `auto_rule` branch only, so they never reach it — design §4.2 as amended in `e242fdf` says exactly this. This task does not touch those files.
4. The two-session rule (`evaluateAutoDemotion`) still supersedes the target when the replacement's type is disabled — design §4.2: "for a disabled type an active row of that type is not wanted, so the contradicted target leaving is the intended state".
5. `ApplySupersedeInput.allowedTypes` is forwarded by both callers because §4.2 says the input "carries the list the same way", but no behaviour depends on it: both callers (`reconcile.ts:1372-1375`, `consolidate.ts:333-335`) ask `passesTier` first, which already refuses a disabled replacement, and an already-active replacement never enters `decideProposal`'s candidate branch. No test pins it; the typecheck is its check (Steps 9, 18 and 20 say so). The `evaluateAutoDemotion` forwards ARE behaviour and are pinned: reconcile's by the `(f')` test of Step 15, the sweep's by the "phase 2" test of Step 14.
6. `README.md:288` / `README.ko.md:288` list the tier reasons with a trailing "…"; README prose is Task 17's (G4) — nothing here edits it.

- [ ] **Step 1: Write the failing `decideTier` tests**

In `test/authority.test.ts` change the import at `:5` to

```ts
import { PRE_TOOL_HOOKED_FAMILIES, type MemoryType } from "../src/core/vocabulary";
```

and add, inside `describe("autonomy_level full (0.6.0-rc.2 design §1): …")` (`:301-497`), after the test `shadow and off keep today's meaning …` (`:486-496`) and before the describe's closing `});` (`:497`). The helpers `input` (`:167`), `full` (`:302`), `decision` (`:306`) and the constant `ACTIVE_30` (`:316`) are in scope; Task 2 made `input()` carry `ttl: DEFAULT_TTL`, so nothing here spells a bare `DecideTierInput`:

```ts
    describe("extraction.auto_activate_types (0.6.0-rc.4 §4.2): allowedTypes", () => {
      const RULE_TYPES: readonly MemoryType[] = ["pitfall", "policy", "workflow"];
      const KNOWLEDGE_TYPES: readonly MemoryType[] = ["decision", "architecture_constraint"];
      const DISABLED = { status: "candidate", reason: "type_disabled" };

      test("a type outside the list is candidate(type_disabled) under every level; omitted = all five; [] disables everything", () => {
        // full: rows that activate today — a decision on the knowledge budget, rule rows at evidence 2.
        expect(decideTier(decision({ allowedTypes: RULE_TYPES }))).toEqual(DISABLED);
        expect(decideTier(decision({ allowedTypes: RULE_TYPES }, { type: "architecture_constraint" }))).toEqual(DISABLED);
        expect(decideTier(full({ allowedTypes: KNOWLEDGE_TYPES }))).toEqual(DISABLED);
        expect(decideTier(full({ allowedTypes: KNOWLEDGE_TYPES }, { type: "policy" }))).toEqual(DISABLED);
        expect(decideTier(full({ allowedTypes: KNOWLEDGE_TYPES, knowledgeKind: "convention" }, { type: "workflow", hasSignature: false, signatureTool: null, lifecycleTriggers: ["before_model"] }))).toEqual(DISABLED);
        // Listed types are unaffected.
        expect(decideTier(full({ allowedTypes: RULE_TYPES }))).toEqual(ACTIVE_30);
        expect(decideTier(full({ allowedTypes: RULE_TYPES }, { type: "policy" }))).toEqual(ACTIVE_30);
        expect(decideTier(decision({ allowedTypes: KNOWLEDGE_TYPES }))).toEqual(ACTIVE_30);
        // Omitted: the rc.3 answers (every other test of this file builds its input without the field).
        expect(decideTier(full({ allowedTypes: undefined }))).toEqual(ACTIVE_30);
        expect(decideTier(decision({ allowedTypes: undefined }))).toEqual(ACTIVE_30);
        // The empty list: nothing auto-activates.
        expect(decideTier(full({ allowedTypes: [] }))).toEqual(DISABLED);
        expect(decideTier(decision({ allowedTypes: [] }))).toEqual(DISABLED);
        // standard / shadow / off: the same answer, with no proposal and no shadow (disabled, not parked for review).
        expect(decideTier(input({ allowedTypes: RULE_TYPES }, { type: "decision", lifecycleTriggers: ["session_start"] }))).toEqual(DISABLED);
        expect(decideTier(input({ allowedTypes: KNOWLEDGE_TYPES }, { type: "policy" }))).toEqual(DISABLED);
        expect(decideTier(input({ allowedTypes: KNOWLEDGE_TYPES }, { hasSignature: false, signatureTool: null }))).toEqual(DISABLED);
        expect(decideTier(input({ allowedTypes: KNOWLEDGE_TYPES, autonomyLevel: "shadow" }))).toEqual(DISABLED);
        expect(decideTier(input({ allowedTypes: KNOWLEDGE_TYPES, autonomyLevel: "off" }))).toEqual(DISABLED);
        expect(decideTier(input({ allowedTypes: KNOWLEDGE_TYPES, autonomyLevel: "off" }, { type: "policy" }))).toEqual(DISABLED);
        // … and the listed types keep the level's own answers.
        expect(decideTier(input({ allowedTypes: RULE_TYPES }))).toEqual(ACTIVE_30);
        expect(decideTier(input({ allowedTypes: RULE_TYPES, autonomyLevel: "shadow" }))).toEqual({ status: "candidate", reason: "autonomy", shadow: "active" });
        expect(decideTier(input({ allowedTypes: RULE_TYPES }, { type: "policy" }))).toEqual({ status: "candidate", reason: "type", proposal: "activate_policy" });
      });

      test("order: the replacement check answers first, then the list, before scope / scanner / confidence / caps and the level's chain", () => {
        expect(decideTier(full({ allowedTypes: [], isReplacementRow: true }))).toEqual({ status: "candidate", reason: "replacement" });
        expect(decideTier(full({ allowedTypes: [], scanSafe: false }, { scopeGlob: "/abs/**", confidence: 0.1 }))).toEqual(DISABLED);
        expect(decideTier(input({ allowedTypes: [], autonomyLevel: "off" }, { scopeGlob: "/abs/**" }))).toEqual(DISABLED);
        expect(decideTier(decision({ allowedTypes: [], knowledgeCapsRemaining: { day: 0 } }))).toEqual(DISABLED);
        expect(decideTier(full({ allowedTypes: [], capsRemaining: { episode: 0, day: 0 } }))).toEqual(DISABLED);
      });
    });
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/authority.test.ts -t "allowedTypes"`
Expected: FAIL — both new tests; the first assertion reads `AssertionError: expected { status: 'active', ttlExpiresAt: '2026-12-08T00:00:00.000Z', revalidateAfter: '2026-11-23T00:00:00.000Z' } to deeply equal { status: 'candidate', reason: 'type_disabled' }` (vitest abbreviates long literals as `…(n)`; the diff printed under the message shows the full values) — the field is not read yet, so the decision activates; the unknown property is a `tsc` excess-property error only — vitest strips types and reaches the assertion.

- [ ] **Step 3: Implement `allowedTypes` / `type_disabled` in `src/promotion/authority.ts` (code only)**

One file, one step: the field, the union member and the gate only pass Step 4 together (the gate reads the field and returns the new reason). The comment rewrites of `decideTier` / `decideTierFull` are Step 11.

1. `DecideTierInput` (`:167-197`): after `originDecisionMarker?: boolean;` (`:196`) add

```ts
  /**
   * 0.6.0-rc.4 (§4.2): the types the automatic path may activate (extraction.auto_activate_types). Omitted = all five.
   * A type outside the list is candidate(`type_disabled`) under every level, checked right after the replacement
   * check — so no activate_* proposal and no shadow audit row is produced for it either. `[]` disables every type.
   */
  allowedTypes?: readonly MemoryType[];
```

2. `TierReason` (`:199-200`): append `| "type_disabled"` to the union and extend its one-line doc comment with: `` `type_disabled` (0.6.0-rc.4) is returned under every level for a type outside `allowedTypes`. ``

3. `decideTier` (`:290-293`): insert between the replacement check (`if (input.isReplacementRow) return …`, `:292`) and the `full` dispatch (`if (input.autonomyLevel === "full") return decideTierFull(input);`, `:293`):

```ts
  if (input.allowedTypes !== undefined && !input.allowedTypes.includes(memory.type)) return { status: "candidate", reason: "type_disabled" };
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run test/authority.test.ts`
Expected: PASS (every pre-existing case builds its input without `allowedTypes` and is unchanged).

- [ ] **Step 5: Write the failing `decideProposal` / `evaluateAutoDemotion` tests**

In `test/proposals.test.ts`: the import at `:11` is already `import { DEFAULT_CONFIG, DEFAULT_TTL } from "../src/core/config";` (Task 2 added `DEFAULT_TTL`; keep it); make `:14` read `import type { MemoryType, ProposalKind } from "../src/core/vocabulary";`.

Add inside `describe("decideProposal", …)` (`:103-413`), after the test `auto_rule accept supersedes a candidate or ttl_expired-stale target …` (`:350-412`) and before the closing `});` (`:413`). `db`, `memories`, `proposals`, `autoMemory`, `humanMemory`, `isoPlus`, `T0`, `TransitionRepository` and `CreateMemoryInput` are module-level:

```ts
  test("0.6.0-rc.4 §4.2: an auto_rule supersede supersedes the target but leaves a replacement of a disabled type a candidate (the human_row precedent)", () => {
    const RULE_TYPES: readonly MemoryType[] = ["pitfall", "policy", "workflow"];
    const now = isoPlus(T0, { hours: 1 });
    const decisionRow = (summary: string, targetId: string): Partial<CreateMemoryInput> => ({
      type: "decision",
      knowledgeKind: "decision",
      lifecycleTriggers: ["before_model"],
      summary,
      supersedesMemoryId: targetId,
    });
    const contest = (targetId: string, replacement: Partial<CreateMemoryInput>) => {
      const row = memories.create(autoMemory(replacement));
      const opened = openOrSupportProposal(db, { kind: "supersede", targetMemoryId: targetId, candidateMemoryId: row.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
      return { replacement: row, proposalId: opened.proposalId! };
    };

    // Disabled type: the target leaves, the replacement stays exactly as it is (no transition, no TTL).
    const target = memories.create(autoMemory({ summary: "Candidate target of a decision" }));
    const disabled = contest(target.id, decisionRow("Decision replacement (type disabled)", target.id));
    const result = decideProposal(db, { proposalId: disabled.proposalId, decidedBy: "auto_rule", accept: true, now, ttl: DEFAULT_TTL, allowedTypes: RULE_TYPES });
    expect(result.effects).toEqual(["target:superseded", "replacement:left_candidate(type_disabled)"]);
    expect(result.proposal).toMatchObject({ status: "accepted", decidedBy: "auto_rule" });
    expect(memories.getById(target.id)).toMatchObject({ status: "superseded", statusReason: "auto_rule", supersededByMemoryId: disabled.replacement.id, contested: 0, openProposalId: null });
    expect(memories.getById(disabled.replacement.id)).toMatchObject({ status: "candidate", authority: "auto", ttlExpiresAt: null, revalidateAfter: null });
    expect(new TransitionRepository(db).listForMemory(disabled.replacement.id)).toEqual([]);

    // The type in the list, or no list at all: today's activation (tierTtlDays → 30 d for a decision).
    const allowedTarget = memories.create(autoMemory({ summary: "Candidate target of an allowed decision" }));
    const allowed = contest(allowedTarget.id, decisionRow("Decision replacement (type allowed)", allowedTarget.id));
    expect(decideProposal(db, { proposalId: allowed.proposalId, decidedBy: "auto_rule", accept: true, now, ttl: DEFAULT_TTL, allowedTypes: [...RULE_TYPES, "decision"] }).effects).toEqual(["target:superseded", "replacement:active"]);
    expect(memories.getById(allowed.replacement.id)).toMatchObject({ status: "active", authority: "auto", ttlExpiresAt: isoPlus(now, { days: 30 }) });
    const defaultTarget = memories.create(autoMemory({ summary: "Candidate target, no list given" }));
    const byDefault = contest(defaultTarget.id, decisionRow("Decision replacement (no list)", defaultTarget.id));
    expect(decideProposal(db, { proposalId: byDefault.proposalId, decidedBy: "auto_rule", accept: true, now, ttl: DEFAULT_TTL }).effects).toEqual(["target:superseded", "replacement:active"]);

    // A human replacement is never type-checked: the human_row precedent answers first.
    const humanTarget = memories.create(autoMemory({ summary: "Candidate target of a human decision" }));
    const humanReplacement = memories.create(humanMemory({ type: "decision", status: "candidate", summary: "Human decision replacement", supersedesMemoryId: humanTarget.id }));
    const humanContest = openOrSupportProposal(db, { kind: "supersede", targetMemoryId: humanTarget.id, candidateMemoryId: humanReplacement.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    expect(decideProposal(db, { proposalId: humanContest.proposalId!, decidedBy: "auto_rule", accept: true, now, ttl: DEFAULT_TTL, allowedTypes: RULE_TYPES }).effects).toEqual(["target:superseded", "replacement:left_candidate(human_row)"]);
    expect(memories.getById(humanReplacement.id)).toMatchObject({ status: "candidate", authority: "human" });

    // A human decision is not the automatic path: the list does not bind it.
    const reviewedTarget = memories.create(autoMemory({ summary: "Candidate target decided by a human" }));
    const reviewed = contest(reviewedTarget.id, decisionRow("Decision replacement accepted by a human", reviewedTarget.id));
    expect(decideProposal(db, { proposalId: reviewed.proposalId, decidedBy: "human", accept: true, now, ttl: DEFAULT_TTL, allowedTypes: RULE_TYPES }).effects).toEqual(["target:superseded", "replacement:active"]);
    expect(memories.getById(reviewed.replacement.id)).toMatchObject({ status: "active", authority: "human", ttlExpiresAt: null });
  });
```

Add inside `describe("evaluateAutoDemotion", …)` (`:415-581`), after the test `… candidate_human_rejected …` (`:555-580`) and before the closing `});` (`:581`); the helpers `activeAuto` (`:416-421`) and `twoSessionSupersede` (`:518-526`) are in scope:

```ts
  test("0.6.0-rc.4 §4.2: allowedTypes reaches decideProposal — the two-session rule supersedes the target and leaves a disabled-type replacement a candidate", () => {
    const target = activeAuto("Rule row replaced by a decision", { id: "ep-o-type" });
    const replacement = memories.create(autoMemory({ type: "decision", knowledgeKind: "decision", lifecycleTriggers: ["before_model"], summary: "Decision replacement of a rule row", supersedesMemoryId: target.id }));
    const later = isoPlus(T0, { hours: 2 });
    const contest = twoSessionSupersede(target.id, replacement.id, ["ep-type-1", "ep-type-2"], later);

    const result = evaluateAutoDemotion(db, { proposalId: contest, now: later, ttl: DEFAULT_TTL, allowedTypes: ["pitfall", "policy", "workflow"] });
    expect(result).toMatchObject({ applied: true, reason: "accepted" });
    expect(result.decision?.effects).toEqual(["target:superseded", "replacement:left_candidate(type_disabled)"]);
    expect(memories.getById(target.id)).toMatchObject({ status: "superseded", supersededByMemoryId: replacement.id });
    expect(memories.getById(replacement.id)).toMatchObject({ status: "candidate", authority: "auto", ttlExpiresAt: null });
    expect(new TransitionRepository(db).listForMemory(replacement.id)).toEqual([]);
    expect(proposals.getById(contest)).toMatchObject({ status: "accepted", decidedBy: "auto_rule", decisionNote: "auto demotion: 2 sessions" });
  });
```

- [ ] **Step 6: Run to verify they fail**

Run: `npx vitest run test/proposals.test.ts -t "0.6.0-rc.4"`
Expected: FAIL — both tests (the only rc.4-named tests in this file at this point), each on its effects assertion: `expected [ 'target:superseded', 'replacement:active' ] to deeply equal [ 'target:superseded', 'replacement:left_candidate(type_disabled)' ]` (vitest abbreviates long literals as `…(n)`; the diff printed under the message shows the full values).

- [ ] **Step 7: Implement the `decideProposal` precedent in `src/promotion/proposals.ts`**

1. Import (`:23-30`): add `type MemoryType,` to the `../core/vocabulary` import list (alphabetical: after `maxEnforcement,`, before `type ProposalCreator,`).
2. `DecideProposalInput` (`:231-246`): as the last member (after Task 2's `ttl: TtlConfig;`) add

```ts
  /**
   * 0.6.0-rc.4 (§4.2): extraction.auto_activate_types. In the `auto_rule` supersede branch a replacement whose type is
   * outside the list is left a candidate (`replacement:left_candidate(type_disabled)`, the human_row precedent) while the
   * target is superseded as before. Omitted = every type; human decisions never read it.
   */
  allowedTypes?: readonly MemoryType[];
```

3. The supersede branch (`:329-354`): in the chain at `:330-334`, after the `left_stale` branch (`} else if (actor === "auto_rule" && candidate.status === "stale" && candidate.statusReason !== "ttl_expired") {` + `effects.push("replacement:left_stale");`) and before the final `} else {` that activates, insert

```ts
            } else if (actor === "auto_rule" && input.allowedTypes !== undefined && !input.allowedTypes.includes(candidate.type)) {
              // 0.6.0-rc.4 §4.2: an active row of a disabled type is not wanted; the contradicted target leaving is the intended state.
              effects.push("replacement:left_candidate(type_disabled)");
```

Run: `npx vitest run test/proposals.test.ts -t "human_row precedent"`
Expected: PASS — the `decideProposal` test. (The `evaluateAutoDemotion` test still fails until Step 8: the list is not forwarded yet.)

- [ ] **Step 8: Forward `allowedTypes` through `evaluateAutoDemotion`**

In `src/promotion/proposals.ts`: `AutoDemotionInput` (`:507-516`) gains, as its last member, `/** 0.6.0-rc.4 §4.2: forwarded to decideProposal (extraction.auto_activate_types). */ allowedTypes?: readonly MemoryType[];`; the `decideProposal` input in `evaluateAutoDemotion` (`:583-591`) gains `allowedTypes: input.allowedTypes,` next to Task 2's `ttl: input.ttl,`.

Run: `npx vitest run test/proposals.test.ts -t "0.6.0-rc.4"`
Expected: PASS — both tests.

- [ ] **Step 9: Carry `allowedTypes` through `src/promotion/replacement.ts`**

1. Imports (`:34-49`): add `import type { MemoryType } from "../core/vocabulary";` after the `../core/ids` import (`:36`).
2. `ApplySupersedeInput` (`:171-181`): add, as its last member, `/** 0.6.0-rc.4 §4.2: forwarded to decideProposal (extraction.auto_activate_types). Both callers ask passesTier first, so this alone never decides a replacement. */ allowedTypes?: readonly MemoryType[];`.
3. `applySupersedeResolution` (`:227-235`): add `allowedTypes: input.allowedTypes,` to the `decideProposal` input, next to Task 2's `ttl: input.ttl,`.

Nothing to run: no behaviour observes this field (Stated choice 5); Step 12's typecheck is its check.

- [ ] **Step 10: Run the promotion suite**

Run: `npx vitest run test/proposals.test.ts test/promotion-replacement.test.ts`
Expected: PASS (`promotion-replacement` is unchanged: the new field is optional).

- [ ] **Step 11: Rewrite the `decideTier` / `decideTierFull` doc comments**

In `src/promotion/authority.ts`:
1. `decideTier` comment (`:281-289`): the order sentence becomes "§7.4 under `standard` (and its `shadow` dry run / `off`), evaluated in this order: replacement row → allow-list (`type_disabled`, every level; 0.6.0-rc.4 §4.2) → policy (activate_policy proposal) → signature-less global scope (activate_global proposal) → …", and change "Under `full` the replacement check is followed by decideTierFull" to "Under `full` the replacement and allow-list checks are followed by decideTierFull" — the rest of the comment unchanged.
2. `decideTierFull` comment (`:250-251`): "Order: replacement row and allow-list (both checked by the caller) → scope valid → scanner → confidence → then by type:" — the rest unchanged.

Nothing to run (comment-only); Step 12 typechecks the file.

- [ ] **Step 12: Typecheck the promotion half**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 13: Commit the promotion half**

```bash
git add src/promotion/authority.ts src/promotion/proposals.ts src/promotion/replacement.ts test/authority.test.ts test/proposals.test.ts
git commit -m "feat(promotion): type allow-list in decideTier and the auto_rule supersede (0.6.0-rc.4)" -m "DecideTierInput.allowedTypes (extraction.auto_activate_types, design §4.2): a type outside the list is candidate(type_disabled) under every level, checked right after the replacement check, so no activate_* proposal and no shadow audit row is produced for it; omitted = all five, [] disables every type. decideProposal's auto_rule supersede branch applies the same check with the human_row precedent: the target is superseded, a replacement of a disabled type stays a candidate (replacement:left_candidate(type_disabled)). AutoDemotionInput and ApplySupersedeInput forward the list; human decisions and the CLI accept paths never read it." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 14: Write the failing sweep tests**

In `test/consolidate.test.ts`, inside `describe("full sweep (0.6.0-rc.2 §1 backlog drain, 0.6.0-rc.3 §2 replacement resolution)", …)` (opens `:185`; `FULL` `:186`, `nextSummary` `:211-215`, `sweepCandidate` `:222-237`, `contest` `:421-435`, `bornAt` `:438-441`, `supersedeAudits` `:443-446` are in scope; `HarnessConfig`, `CreateMemoryInput`, `ProposalRepository`, `TransitionRepository`, `selectAll`, `insertEpisode`, `openOrSupportProposal`, `autoMemory`, `isoPlus`, `T0` and the `dream` helper (`:58`) are module-level — no import change), after the `supersedeAudits` helper and before the test at `:448`, add:

```ts
  describe("0.6.0-rc.4 §4.2: extraction.auto_activate_types bounds every sweep phase", () => {
    const RULES_ONLY: HarnessConfig = { ...FULL, extraction: { ...FULL.extraction, auto_activate_types: ["pitfall", "policy", "workflow"] } };
    /** A decision candidate that passes decideTier under the default list (session_start / before_model triggers, confidence 0.8). */
    const knowledgeRow = (summary: string, extra: Partial<CreateMemoryInput> = {}): Partial<CreateMemoryInput> => ({
      type: "decision",
      knowledgeKind: "decision",
      summary,
      scopeGlob: "**/*",
      lifecycleTriggers: ["session_start", "before_model"],
      relevantTools: null,
      triggerSignature: null,
      confidence: 0.8,
      ...extra,
    });

    test("phase 3 skips a disabled-type candidate (no transition, no audit row, no unit spent); the default list activates it as rc.3 did", async () => {
      const now = isoPlus(T0, { days: 1 });
      const decision = memories.create(autoMemory(knowledgeRow(nextSummary(), bornAt(0))));
      const pitfall = sweepCandidate(bornAt(1));

      const result = await dream(now, { config: { ...RULES_ONLY, dream: { ...RULES_ONLY.dream, full_sweep_per_run: 1 } } });
      // Oldest first: the decision is judged first, costs nothing, and the single unit still reaches the pitfall.
      expect(result.report.sweptActivated).toEqual([pitfall.id]);
      expect(result.report.sweptErrors).toEqual([]);
      expect(memories.getById(decision.id)).toMatchObject({ status: "candidate", authority: "auto", ttlExpiresAt: null });
      expect(new TransitionRepository(db).listForMemory(decision.id)).toEqual([]);
      expect(selectAll(db, "SELECT event_type FROM audit_log WHERE event_type = 'full_sweep_activation'")).toHaveLength(1);

      const byDefault = await dream(isoPlus(now, { hours: 6 }), { config: FULL });
      expect(byDefault.report.sweptActivated).toEqual([decision.id]);
      expect(memories.getById(decision.id)).toMatchObject({ status: "active", ttlExpiresAt: isoPlus(now, { days: 30, hours: 6 }) });
    });

    test("phase 1 leaves a contest whose replacement is a disabled type open (passesTier follows the list); under the default list the same contest resolves", async () => {
      const now = isoPlus(T0, { days: 1 });
      const target = memories.create(autoMemory(knowledgeRow(nextSummary(), bornAt(0))));
      const { candidate: replacement, proposalId } = contest(target.id, knowledgeRow(nextSummary(), bornAt(1)));

      const result = await dream(now, { config: RULES_ONLY });
      expect(result.report).toMatchObject({ sweptActivated: [], sweptSuperseded: [], sweptProposalsClosed: [], sweptErrors: [], errors: [] });
      expect(new ProposalRepository(db).getById(proposalId)).toMatchObject({ status: "open" });
      expect(memories.getById(target.id)).toMatchObject({ status: "candidate", contested: 1, openProposalId: proposalId });
      expect(memories.getById(replacement.id)).toMatchObject({ status: "candidate", ttlExpiresAt: null });
      expect(new TransitionRepository(db).listForMemory(target.id)).toEqual([]);
      expect(supersedeAudits()).toEqual([]);

      const resolved = await dream(isoPlus(now, { hours: 6 }), { config: FULL });
      expect(resolved.report.sweptSuperseded).toEqual([target.id]);
      expect(resolved.report.sweptActivated).toEqual([replacement.id]);
      expect(memories.getById(target.id)).toMatchObject({ status: "superseded", supersededByMemoryId: replacement.id });
      expect(memories.getById(replacement.id)?.status).toBe("active");
    });

    test("phase 2's two-session rule supersedes the active target but leaves a disabled-type replacement a candidate, with no activation bookkeeping", async () => {
      const now = isoPlus(T0, { days: 1 });
      // One resumed session, two claims five hours apart: two 4-hour blocks, so support_sessions = 2 (§2.3).
      insertEpisode(db, { id: "ep-type-a", session_id: "s-resumed", started_at: T0 }, T0);
      insertEpisode(db, { id: "ep-type-b", session_id: "s-resumed", started_at: isoPlus(T0, { hours: 5 }) }, T0);
      const target = memories.create(autoMemory({ status: "active", knowledgeKind: "convention", summary: nextSummary(), scopeGlob: "src/**" }));
      const { candidate: replacement, proposalId } = contest(target.id, knowledgeRow(nextSummary(), bornAt(1)), { support: { episodeId: "ep-type-a", sessionId: "s-resumed" } });
      openOrSupportProposal(db, {
        kind: "supersede",
        targetMemoryId: target.id,
        candidateMemoryId: replacement.id,
        rationale: "supersede: newer claim",
        confidence: 0.8,
        createdBy: "extractor",
        now: isoPlus(T0, { hours: 5 }),
        support: { episodeId: "ep-type-b", sessionId: "s-resumed", confidence: 0.8 },
      });

      const result = await dream(now, { config: RULES_ONLY });
      expect(result.report.sweptSuperseded).toEqual([target.id]);
      expect(result.report.sweptActivated).toEqual([]);
      expect(result.report.sweptErrors).toEqual([]);
      expect(memories.getById(target.id)).toMatchObject({ status: "superseded", supersededByMemoryId: replacement.id });
      expect(memories.getById(replacement.id)).toMatchObject({ status: "candidate", authority: "auto", ttlExpiresAt: null });
      expect(new TransitionRepository(db).listForMemory(replacement.id)).toEqual([]);
      expect(new ProposalRepository(db).getById(proposalId)).toMatchObject({ status: "accepted", decidedBy: "auto_rule", supportSessions: 2, decisionNote: "auto demotion: 2 sessions" });
      // No replacement activation → no full_sweep_activation audit row.
      expect(selectAll(db, "SELECT event_type FROM audit_log WHERE event_type = 'full_sweep_activation'")).toEqual([]);
    });
  });
```

- [ ] **Step 15: Write the failing reconcile tests**

In `test/reconcile-replay.test.ts`:

1. Import `:13` → `import { DEFAULT_CONFIG, DEFAULT_TTL, type HarnessConfig } from "../src/core/config";` (Task 2 added `DEFAULT_TTL`; keep it).

2. Inside `describe("(f') standard: propose_supersede needs two sessions to replace an auto row (§5.7 step 6, §12 R4)", …)` (`:324`), after the test `the same claim from a second session supports the open proposal; auto_rule supersedes the target and activates the replacement` (`:358-376`) and before the test `reinforcing the proposed replacement row …` (`:378`). `firstSession` (`:325`) is in scope; `contestTarget` (`:299`), `supersedeFact` (`:312`, a `failure_resolution` **pitfall**), `s02`, `STANDARD`, `applyRun`, `descriptorFromLines`, `outputFixture`, `REPLAY_NOW`, `isoPlus`, `ProposalRepository`, `TransitionRepository` are module-level:

```ts
  test("0.6.0-rc.4 §4.2 (extraction.auto_activate_types): the two-session rule at extraction supersedes the target but leaves a disabled-type replacement a candidate", () => {
    const target = memories.create(contestTarget());
    const { proposal, replacement } = firstSession(target);

    const later = isoPlus(REPLAY_NOW, { hours: 1 });
    const two = applyRun(db, {
      descriptor: descriptorFromLines(s02, { sessionId: "session-type", turnKey: "p2t" }),
      lines: s02,
      output: outputFixture([supersedeFact(target.id)]),
      now: later,
      config: { ...STANDARD, extraction: { ...STANDARD.extraction, auto_activate_types: ["policy", "workflow", "architecture_constraint", "decision"] } },
    });
    expect(two.op.report.reinforced).toEqual([replacement.id]);
    expect(two.op.report.outcomes[0]?.detail).toContain("auto_demotion:target:superseded|replacement:left_candidate(type_disabled)");
    expect(two.op.report.activated).toEqual([]);
    expect(memories.getById(target.id)).toMatchObject({ status: "superseded", supersededByMemoryId: replacement.id });
    expect(memories.getById(replacement.id)).toMatchObject({ status: "candidate", authority: "auto", ttlExpiresAt: null });
    expect(new TransitionRepository(db).listForMemory(replacement.id)).toEqual([]);
    expect(new ProposalRepository(db).getById(proposal.id)).toMatchObject({ status: "accepted", decidedBy: "auto_rule", supportSessions: 2 });
  });
```

3. Append after the file's last line (`:2839`; `s01` `:41`, `STANDARD` `:52`, `memories`, `applyRun`, `descriptorFromLines`, `factFixture`, `outputFixture`, `REPLAY_NOW`, `isoPlus`, `selectAll`, `ProposalRepository`, `TransitionRepository` are module-level):

```ts

describe("extraction.auto_activate_types (0.6.0-rc.4 §4.2): a disabled type stays candidate(type_disabled) through reconcile under every level", () => {
  const withoutPitfall = (level: HarnessConfig["autonomy_level"]): HarnessConfig => ({
    ...DEFAULT_CONFIG,
    autonomy_level: level,
    extraction: { ...DEFAULT_CONFIG.extraction, auto_activate_types: ["policy", "workflow", "architecture_constraint", "decision"] },
  });

  test("full: the s01 pitfall that activates under the default list is created as a candidate with no activation and no proposal", () => {
    const descriptor = descriptorFromLines(s01);
    const result = applyRun(db, { descriptor, lines: s01, output: outputFixture([factFixture()]), config: withoutPitfall("full") });
    const id = result.op.report.created[0]!;
    expect(result.op.report.activated).toEqual([]);
    expect(result.op.report.proposals).toEqual([]);
    expect(result.op.report.outcomes[0]).toMatchObject({ outcome: "created", memory_id: id });
    expect(result.op.report.outcomes[0]?.detail).toContain("tier=candidate:type_disabled");
    expect(memories.getById(id)).toMatchObject({ type: "pitfall", status: "candidate", authority: "auto", ttlExpiresAt: null });
    expect(new TransitionRepository(db).listForMemory(id)).toEqual([]);
    expect(new ProposalRepository(db).countOpen()).toBe(0);
  });

  test("standard: a disabled policy opens no activate_policy proposal (disabled, not parked for review)", () => {
    const config: HarnessConfig = { ...STANDARD, extraction: { ...STANDARD.extraction, auto_activate_types: ["pitfall", "workflow"] } };
    const descriptor = descriptorFromLines(s01, { sessionId: "session-type-std", turnKey: "p1t" });
    const result = applyRun(db, { descriptor, lines: s01, output: outputFixture([factFixture({ type: "policy", knowledge_kind: "convention" })]), config });
    const id = result.op.report.created[0]!;
    expect(result.op.report.activated).toEqual([]);
    expect(result.op.report.proposals).toEqual([]);
    expect(result.op.report.outcomes[0]?.detail).toContain("tier=candidate:type_disabled");
    expect(memories.getById(id)).toMatchObject({ type: "policy", status: "candidate", authority: "auto" });
    expect(new ProposalRepository(db).listOpen({ targetId: id })).toEqual([]);
  });

  test("off then shadow: the disabled type is type_disabled (not autonomy) and the shadow dry run writes no auto_activation_shadow row", () => {
    // The two-run shape of "autonomy off keeps rows candidate; shadow writes an audit entry", with the pitfall type disabled.
    const descriptor = descriptorFromLines(s01);
    const fact = factFixture({ evidence_refs: ["e1"] });
    const off = applyRun(db, { descriptor, lines: s01, output: outputFixture([fact]), config: withoutPitfall("off") });
    const offId = off.op.report.created[0]!;
    expect(memories.getById(offId)?.status).toBe("candidate");
    expect(off.op.report.outcomes[0]?.detail).toContain("tier=candidate:type_disabled");
    expect(off.op.report.outcomes[0]?.detail).not.toContain("tier=candidate:autonomy");

    const shadowDescriptor = descriptorFromLines(s01, { sessionId: "session-shadow-type", turnKey: "p1st" });
    const shadow = applyRun(db, {
      descriptor: shadowDescriptor,
      lines: s01,
      output: outputFixture([{ ...fact, summary: "Prefer pnpm test over npm test here; npm has no test script in this repository." }]),
      config: withoutPitfall("shadow"),
      now: isoPlus(REPLAY_NOW, { hours: 1 }),
    });
    expect(shadow.op.report.created).toEqual([]);
    expect(shadow.op.report.reinforced).toEqual([offId]);
    expect(shadow.op.report.activated).toEqual([]);
    expect(shadow.op.report.outcomes[0]?.detail).toContain("tier=candidate:type_disabled");
    expect(memories.getById(offId)).toMatchObject({ status: "candidate", evidenceScore: 2, distinctSessionCount: 2 });
    expect(selectAll(db, "SELECT event_type FROM audit_log WHERE event_type = 'auto_activation_shadow'")).toEqual([]);
  });
});
```

- [ ] **Step 16: Run to verify they fail**

Run: `npx vitest run test/consolidate.test.ts test/reconcile-replay.test.ts -t "auto_activate_types"`
Expected: FAIL — all seven (the list is not read anywhere in `src/dream` yet; vitest abbreviates long literals as `…(n)`, and the diff printed under each message shows the full values):
- `consolidate` "phase 3 …": on `sweptActivated`, `expected [ '<decision id>' ] to deeply equal [ '<pitfall id>' ]` (the decision, oldest, takes the single unit today);
- "phase 1 …": the `toMatchObject` on `result.report` fails with `sweptActivated: [ '<replacement id>' ]` and `sweptSuperseded: [ '<target id>' ]` where `[]` was expected (the contest resolves because the list is not read yet);
- "phase 2 …": `sweptActivated` is `[ '<replacement id>' ]` instead of `[]`;
- `reconcile-replay` "(f') … two-session rule at extraction …": the detail reads `auto_demotion:target:superseded|replacement:active`, so the `toContain("… left_candidate(type_disabled)")` assertion fails;
- "full: …": on `activated`, `expected [ '<id>' ] to deeply equal []`;
- "standard: …": on `proposals`, `expected [ '<proposal id>' ] to deeply equal []` — today `decideTier` parks the policy as `{ candidate, reason: "type", proposal: "activate_policy" }` (`authority.ts:294`) and reconcile opens that proposal into `state.proposalIds` (`reconcile.ts:1519-1532`, reported as `proposals` at `:1742`); the `activated` assertion before it passes and the `detail` assertion after it (which would read `tier=candidate:type`) is never reached;
- "off then shadow": the first `detail` assertion — the detail contains `tier=candidate:autonomy`, not `tier=candidate:type_disabled`.

- [ ] **Step 17: Pass the list into `tierInputFor` (`src/dream/reconcile.ts`)**

In `tierInputFor` (`:1292-1326`; `const { config } = state.ctx;` at `:1293`), after `autonomyLevel: config.autonomy_level,` (`:1318`) add

```ts
    // 0.6.0-rc.4 (§4.2): a type outside the allow-list is candidate(type_disabled) under every level.
    allowedTypes: config.extraction.auto_activate_types,
```

Run: `npx vitest run test/reconcile-replay.test.ts -t "auto_activate_types"`
Expected: the three appended tests PASS; the "(f') …" test still FAILS on its `auto_demotion:` detail (the forward is Step 18).

- [ ] **Step 18: Forward the list from reconcile's two `decideProposal` callers**

1. `supportProposal` (`:1124`): the call becomes `evaluateAutoDemotion(state.db, { proposalId: opened.proposalId, now: state.ctx.now, runId: state.runId, ttl: state.ctx.config.ttl, allowedTypes: state.ctx.config.extraction.auto_activate_types })` (Task 2 added `ttl: state.ctx.config.ttl`; keep it).
2. `resolveContest` (`:1376-1382`): add `allowedTypes: state.ctx.config.extraction.auto_activate_types,` to the `applySupersedeResolution` input — uniformity only, `passesTier` at `:1372-1375` answers first (Stated choice 5).

Run: `npx vitest run test/reconcile-replay.test.ts -t "auto_activate_types"`
Expected: PASS — all four.

- [ ] **Step 19: Pass the list into `sweepTierInput` (`src/dream/consolidate.ts`, code only)**

In `sweepTierInput` (`:210-233`, now with Task 2's `config: HarnessConfig` parameter), after `autonomyLevel: "full",` add `allowedTypes: config.extraction.auto_activate_types,`.

Run: `npx vitest run test/consolidate.test.ts -t "auto_activate_types"`
Expected: "phase 3 …" and "phase 1 …" PASS (`passesTier` and the phase-3 decision both go through `sweepTierInput`); "phase 2 …" still FAILS on `sweptActivated` (the forward is Step 20).

- [ ] **Step 20: Forward the list from the sweep's two `decideProposal` callers**

1. `:363`: the `evaluateAutoDemotion` input gains `allowedTypes: config.extraction.auto_activate_types` (next to Task 2's `ttl: config.ttl`).
2. `:336`: the `applySupersedeResolution` input gains `allowedTypes: config.extraction.auto_activate_types` — uniformity only, `passesTier` at `:333-335` answers first (Stated choice 5).

Run: `npx vitest run test/consolidate.test.ts -t "auto_activate_types"`
Expected: PASS — all three.

- [ ] **Step 21: Run both files unfiltered (default list = rc.3 byte for byte)**

Run: `npx vitest run test/consolidate.test.ts test/reconcile-replay.test.ts`
Expected: PASS — the new tests and every pre-existing test (all run with `DEFAULT_CONFIG`'s five-type list or a config spread from it).

- [ ] **Step 22: Rewrite the `sweepTierInput` / `fullSweep` doc comments**

In `src/dream/consolidate.ts`:
1. `sweepTierInput` comment (`:203-209`): insert ", the allow-list (0.6.0-rc.4 §4.2, `extraction.auto_activate_types`, which `passesTier` therefore follows)" directly before ", and the stored text scanned again" (locate by that quoted text).
2. `fullSweep` comment (`:284-318`): before the closing sentence "Human rows are never selected or superseded; …" add the paragraph "Every phase honours `extraction.auto_activate_types` (0.6.0-rc.4 §4.2): a disabled type fails rule 5 in phase 1, is left a candidate by phase 2's decideProposal (`replacement:left_candidate(type_disabled)`), and is skipped by phase 3; the daily caps are untouched — sweep activations still consume neither."

Nothing to run (comment-only); Step 23 typechecks the file.

- [ ] **Step 23: Final verification**

Run: `npm run typecheck && npx vitest run test/authority.test.ts test/proposals.test.ts test/promotion-replacement.test.ts test/consolidate.test.ts test/reconcile-replay.test.ts`
Expected: PASS.

- [ ] **Step 24: Commit the dream half**

```bash
git add src/dream/reconcile.ts src/dream/consolidate.ts test/consolidate.test.ts test/reconcile-replay.test.ts
git commit -m "feat(dream): pass extraction.auto_activate_types through reconcile and the full sweep (0.6.0-rc.4)" -m "tierInputFor and sweepTierInput carry config.extraction.auto_activate_types, and the evaluateAutoDemotion / applySupersedeResolution calls of reconcile and the sweep forward it: a disabled type is created as candidate(type_disabled) under every level (no activate_* proposal, no shadow audit row), fails phase 1's passesTier, is left a candidate by the two-session rule at extraction and in phase 2, and is skipped by phase 3. The default list (all five) reproduces rc.3 byte for byte; sweep activations still consume neither daily cap." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 4: `ttlExpiry` level gate under `full` (`staledUnused`)

**Files:**
- Modify: `src/dream/consolidate.ts:20` (module header, the `(2) TTL` line), `src/dream/consolidate.ts:97-125` (`DreamReport`), `src/dream/consolidate.ts:420-446` (`ttlExpiry`), `src/dream/consolidate.ts:888-906` (report initialiser in `runDream`)
- Modify: `src/cli/lib/worker-run.ts:94-105` (`renderDreamReport`)
- Test: `test/consolidate.test.ts:70-120` (`describe("(k) TTL and candidate expiry")`: the test at `:71-99` is replaced by five test blocks — four tests and one `test.each`)
- Test: `test/proposals.test.ts:255-286` (one `recordFire` line — the test's subject is the human reject of a revalidate proposal, and its row must keep the revalidate path under the default `full`)
- Test: `test/cli-pipeline.test.ts:188-231` (a new `hm dream` test after `:205`; the `DreamReport` literal `:208-226` and the render assertions `:227-230`)
- Read, unchanged (verified in Step 11): `src/cli/commands/memory-history.ts:61-73`, `src/cli/commands/memory-stats.ts:149`, `src/eval/replay/scenarios/s09-lifecycle.ts:47-54, 71-82`, `src/dream/worker.ts:468-471, 1268-1286`

Line numbers are from HEAD `05de1a2`; an earlier task may have moved them — locate every edit by the quoted text. Tasks 2 and 3 edit `src/dream/consolidate.ts` above `ttlExpiry` / `runDream` (`fireAndOverride`, `sweepTierInput`, `fullSweep`'s doc comment), and Task 2 adds `ttl: DEFAULT_TTL` inside the 13 single-line `decideProposal(db, {` literals above `test/proposals.test.ts:255` (no line shift; Task 3 inserts its tests below `:286`); `describe("(k) …")` (`test/consolidate.test.ts:70-120`), `worker-run.ts` and `cli-pipeline.test.ts` are untouched by Tasks 1–3.

**Interfaces:**
- Consumes: `ttlExpiry(db, repository, config: HarnessConfig, now, report)` already receives the config (`consolidate.ts:420`); `MemoryRecord.evidenceCount` / `.fireCount` (`src/memory/repository.ts:202-204`; `create` leaves both at the schema default 0); the edge `active → stale` by `expiry`, auto only (`src/promotion/transitions.ts:50`); `statusReason: "ttl_expired"` keeps the `stale → active` reinforce edge (`transitions.ts:64`); `ProposalRepository.findOpen(kind: ProposalKind, targetId: string, candidateId: string | null): ProposalRecord | null` (`src/db/repositories/proposals.ts:169-182`; the class is imported at `consolidate.ts:48`); `openOrSupportProposal` returns `created: false` when the `(kind, target, candidate)` proposal is already open (`src/promotion/proposals.ts:179-182`, `:224`); `expireProposals` stales the target of an expired revalidate only while it is `active` (`src/promotion/proposals.ts:613-631`). No earlier rc.4 task is a prerequisite: Task 2's `ttl` threading does not touch `ttlExpiry`, and the `dream()` wrappers (`test/consolidate.test.ts:58-68`, `test/proposals.test.ts:52-62`) are unchanged by it.
- Produces:
  - `DreamReport.staledUnused: string[]` (ids; initialised `[]` next to `staled`)
  - the `memory_transitions.reason` literal `"ttl_expired (never fired, single episode)"` (actor `expiry`, `status_reason` `ttl_expired`)
  - `renderDreamReport(report)[0]` ends with `, staled unused: N` when `report.staledUnused.length > 0`

Stated choices (made here, not open):
- A row the gate stales is pushed to `staledUnused` only, never to `staled`: the two counters are disjoint, so `hm dream`'s `staled N` keeps today's meaning and `staled unused: N` is the rc.4 addition (`--json` carries both arrays).
- The gate is `config.autonomy_level === "full" && memory.fireCount === 0 && memory.evidenceCount <= 1 && proposals.findOpen("revalidate", memory.id, null) === null`, evaluated inside the `correction` / `failure_resolution` branch only; every other row keeps today's path byte for byte. `evidence_count` is the "single episode" counter the design fixes (`validation_count = evidence_count − 1` keys the TTL ladder on it); `distinct_session_count` is not read. A row delivered by `before_model` / `session_start` only has `fire_count 0` by construction, so for it the gate reduces to "one episode" (design §5.1, intended).
- The `findOpen` clause is §5.1's last sentence: a `revalidate` proposal already open when the level flips (a row whose TTL passed under `standard`) runs to its own expiry and `expireProposals` stales the row then (`proposals.ts:613-629`). Without it the first `full` dream would stale the row directly — `ttlExpiry` re-lists every active row with a passed TTL on every dream (`consolidate.ts:422`; filter `repository.ts:908-911`) and such a row stays `active` while its proposal is open — leaving an open proposal on a stale row that `expireProposals` can no longer transition (`:616` requires `active`). The check is kind-specific on purpose: an open `supersede` / `stale` contest does not exempt the row, so `memory.openProposalId` (any kind) is not what is read. The `ProposalRepository` is created once per `ttlExpiry` call (as `fullSweep` does) and queried only for rows that already passed the three cheap tests.
- `renderDreamReport` appends to its first line rather than adding a line, so the `lines[3]` / `lines.slice(4)` pins at `test/cli-pipeline.test.ts:229-230` stay valid in every case.
- The readers need no change: `memory-history.ts`'s `sameStatusLabel` (`:61-65`) is consulted only for same-status edges and keys on the `auto_escalation` / `remember` prefixes; an `active → stale` transition prints its reason verbatim through `:72-73` as `active → stale  by expiry  ttl_expired (never fired, single episode)`. `memory-stats.ts:149` counts every `→ stale` transition as a demotion. The worker's `logger.line("dream", …)` (`src/dream/worker.ts:1275-1286`) keeps its fields.

- [ ] **Step 1: Write the failing dream tests in `test/consolidate.test.ts`**

In `describe("(k) TTL and candidate expiry", …)` (`:70-120`), replace the test at `:71-99` (`a correction row reaching its TTL gets a revalidate proposal; the proposal's expiry stales it`) with the five test blocks below; keep the convention test (`:101-107`) and the candidate-expiry test (`:109-119`) as they are. Everything used is already imported: `DEFAULT_CONFIG`, `HarnessConfig` (`:13`); `META_KEYS`, `MetaRepository` (`:16`); `ProposalRepository` (`:17`); `TransitionRepository` (`:19`); `transitionMemory` (`:34`); `T0`, `autoMemory`, `isoPlus` (`:37`); `memories` (`:41`); `dream(now, extra)` (`:58-68`) spreads `extra` over the `runDream` options, so `{ config }` selects the level. `autoMemory` defaults: `knowledgeKind: "correction"`, `lifecycleTriggers: ["before_tool"]`, `status: "candidate"`.

```ts
  test("a fired correction row (fire_count 1) reaching its TTL gets a revalidate proposal under full; the proposal's expiry stales it", async () => {
    const row = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: 30 }), lifecycleTriggers: ["before_tool"], summary: "Correction row" }));
    // One fire on day 1: last_fired_at + 14 d lies inside the TTL, so extendTtlOnFire changes nothing; fire_count is 1.
    memories.recordFire(row.id, { at: isoPlus(T0, { days: 1 }) });
    expect(memories.getById(row.id)).toMatchObject({ fireCount: 1, evidenceCount: 0 });
    const before = await dream(isoPlus(T0, { days: 29 }));
    expect(before.noop).toBe(true);
    expect(before.wrote).toBe(true);
    expect(memories.getById(row.id)?.status).toBe("active");

    const atTtl = await dream(isoPlus(T0, { days: 31 }));
    expect(atTtl.noop).toBe(false);
    expect(atTtl.id).toBe(`dream:${isoPlus(T0, { days: 31 })}`);
    expect(atTtl.report.revalidateProposals).toHaveLength(1);
    expect(atTtl.report.staledUnused).toEqual([]);
    expect(memories.getById(row.id)?.status).toBe("active");
    const proposal = new ProposalRepository(db).getById(atTtl.report.revalidateProposals[0]!)!;
    expect(proposal).toMatchObject({ kind: "revalidate", targetMemoryId: row.id, createdBy: "consolidator", status: "open" });
    expect(proposal.expiresAt).toBe(isoPlus(T0, { days: 61 }));

    const again = await dream(isoPlus(T0, { days: 40 }));
    expect(again.report.revalidateProposals).toEqual([]);
    expect(memories.getById(row.id)?.status).toBe("active");

    const afterProposalExpiry = await dream(isoPlus(T0, { days: 62 }));
    expect(afterProposalExpiry.report.expiredProposals).toEqual([proposal.id]);
    expect(afterProposalExpiry.report.staledByExpiry).toEqual([row.id]);
    const stale = memories.getById(row.id)!;
    expect(stale.status).toBe("stale");
    expect(stale.statusReason).toBe("ttl_expired");
    expect(new TransitionRepository(db).listForMemory(row.id)).toEqual([expect.objectContaining({ toStatus: "stale", actor: "expiry", proposalId: proposal.id })]);
    expect(new MetaRepository(db).get(META_KEYS.lastDreamAt)).toBe(isoPlus(T0, { days: 62 }));
  });

  test("0.6.0-rc.4 §5.1: under full a never-fired single-episode correction row goes stale(ttl_expired) at its TTL — no proposal, actor expiry, reported as staledUnused", async () => {
    const row = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: 30 }), lifecycleTriggers: ["before_tool"], summary: "Never-fired correction row" }));
    expect(memories.getById(row.id)).toMatchObject({ fireCount: 0, evidenceCount: 0 });
    const before = await dream(isoPlus(T0, { days: 29 }));
    expect(before.noop).toBe(true);
    expect(memories.getById(row.id)?.status).toBe("active");

    const atTtl = await dream(isoPlus(T0, { days: 31 }));
    expect(atTtl.noop).toBe(false);
    expect(atTtl.report.staledUnused).toEqual([row.id]);
    expect(atTtl.report.staled).toEqual([]);
    expect(atTtl.report.revalidateProposals).toEqual([]);
    expect(memories.getById(row.id)).toMatchObject({ status: "stale", statusReason: "ttl_expired", authority: "auto", contested: 0, openProposalId: null });
    expect(new ProposalRepository(db).countOpen()).toBe(0);
    expect(new TransitionRepository(db).listForMemory(row.id)).toEqual([
      expect.objectContaining({ fromStatus: "active", toStatus: "stale", actor: "expiry", reason: "ttl_expired (never fired, single episode)", proposalId: null, createdAt: isoPlus(T0, { days: 31 }) }),
    ]);

    // status_reason ttl_expired keeps the reinforce edge open (transitions.ts:64): a later reinforce can revive the row.
    transitionMemory(db, { memoryId: row.id, to: "active", actor: "auto_rule", reason: "reinforce", now: isoPlus(T0, { days: 32 }) });
    expect(memories.getById(row.id)?.status).toBe("active");
  });

  test("0.6.0-rc.4 §5.1: the gate's boundaries — evidence_count 1 and a before_model-only row take the direct path, evidence_count 2 keeps the revalidate grace, failure_resolution counts like correction", async () => {
    const single = memories.create(autoMemory({ status: "active", knowledgeKind: "failure_resolution", ttlExpiresAt: isoPlus(T0, { days: 30 }), summary: "Single-episode failure resolution" }));
    memories.updateDerived(single.id, { evidenceScore: 2, evidenceCount: 1, distinctSessionCount: 1 });
    const injectedOnly = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: 30 }), lifecycleTriggers: ["before_model"], summary: "Correction delivered by before_model only" }));
    memories.updateDerived(injectedOnly.id, { evidenceScore: 1, evidenceCount: 1, distinctSessionCount: 1 });
    const reinforced = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: 30 }), summary: "Correction reinforced by a second episode" }));
    memories.updateDerived(reinforced.id, { evidenceScore: 2, evidenceCount: 2, distinctSessionCount: 2 });

    const atTtl = await dream(isoPlus(T0, { days: 31 }));
    expect([...atTtl.report.staledUnused].sort()).toEqual([single.id, injectedOnly.id].sort());
    expect(atTtl.report.staled).toEqual([]);
    expect(atTtl.report.revalidateProposals).toHaveLength(1);
    expect(new ProposalRepository(db).getById(atTtl.report.revalidateProposals[0]!)).toMatchObject({ kind: "revalidate", targetMemoryId: reinforced.id, status: "open" });
    expect(memories.getById(single.id)).toMatchObject({ status: "stale", statusReason: "ttl_expired" });
    expect(memories.getById(injectedOnly.id)).toMatchObject({ status: "stale", statusReason: "ttl_expired" });
    expect(memories.getById(reinforced.id)).toMatchObject({ status: "active", contested: 1 });
  });

  test("0.6.0-rc.4 §5.1: a revalidate proposal already open when the level flips to full runs to its own expiry and stales the row then (the gate yields to it)", async () => {
    const row = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: 30 }), lifecycleTriggers: ["before_tool"], summary: "Never-fired correction row whose TTL passed under standard" }));
    expect(memories.getById(row.id)).toMatchObject({ fireCount: 0, evidenceCount: 0 });

    // Under standard the TTL opens the review-visible proposal (expires 30 d later: retention.proposal_days).
    const underStandard = await dream(isoPlus(T0, { days: 31 }), { config: { ...DEFAULT_CONFIG, autonomy_level: "standard" } });
    expect(underStandard.report.revalidateProposals).toHaveLength(1);
    expect(underStandard.report.staledUnused).toEqual([]);
    const proposalId = underStandard.report.revalidateProposals[0]!;
    expect(new ProposalRepository(db).getById(proposalId)).toMatchObject({ kind: "revalidate", targetMemoryId: row.id, status: "open", expiresAt: isoPlus(T0, { days: 61 }) });

    // The level flips to full (the default): the open proposal exempts the row — no direct stale, nothing re-proposed.
    const underFull = await dream(isoPlus(T0, { days: 32 }));
    expect(underFull.report.staledUnused).toEqual([]);
    expect(underFull.report.staled).toEqual([]);
    expect(underFull.report.revalidateProposals).toEqual([]);
    expect(memories.getById(row.id)).toMatchObject({ status: "active", contested: 1, openProposalId: proposalId });
    expect(new ProposalRepository(db).getById(proposalId)?.status).toBe("open");

    // The proposal's own expiry stales the row (expireProposals), exactly as under standard.
    const afterProposalExpiry = await dream(isoPlus(T0, { days: 62 }));
    expect(afterProposalExpiry.report.staledUnused).toEqual([]);
    expect(afterProposalExpiry.report.expiredProposals).toEqual([proposalId]);
    expect(afterProposalExpiry.report.staledByExpiry).toEqual([row.id]);
    expect(memories.getById(row.id)).toMatchObject({ status: "stale", statusReason: "ttl_expired", contested: 0, openProposalId: null });
    expect(new TransitionRepository(db).listForMemory(row.id)).toEqual([
      expect.objectContaining({ fromStatus: "active", toStatus: "stale", actor: "expiry", reason: "revalidate proposal expired", proposalId }),
    ]);
  });

  test.each(["standard", "shadow", "off"] as const)("0.6.0-rc.4 §5.1: under %s the never-fired single-episode row still gets the revalidate proposal", async (level) => {
    const config: HarnessConfig = { ...DEFAULT_CONFIG, autonomy_level: level };
    const row = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: 30 }), summary: `Never-fired correction row under ${level}` }));
    const atTtl = await dream(isoPlus(T0, { days: 31 }), { config });
    expect(atTtl.report.revalidateProposals).toHaveLength(1);
    expect(atTtl.report.staledUnused).toEqual([]);
    expect(atTtl.report.staled).toEqual([]);
    expect(memories.getById(row.id)).toMatchObject({ status: "active", contested: 1 });
    expect(new ProposalRepository(db).getById(atTtl.report.revalidateProposals[0]!)).toMatchObject({ kind: "revalidate", targetMemoryId: row.id, status: "open", expiresAt: isoPlus(T0, { days: 61 }) });
  });
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run test/consolidate.test.ts -t "TTL and candidate expiry"`
Expected: FAIL — seven tests of the describe fail because `report.staledUnused` is not a field yet: the fired-row test (on `staledUnused` `[]`), the direct-path test (on `staledUnused` `[row.id]`), the open-proposal test (on `underStandard.report.staledUnused` `[]`) and the three `test.each` levels fail with `AssertionError: expected undefined to deeply equal …`; the boundaries test fails before any `expect` runs, with a `TypeError` (`atTtl.report.staledUnused is not iterable` — its first use spreads the field). The convention and candidate-expiry tests pass.

- [ ] **Step 3: Keep the human-reject test on the revalidate path (`test/proposals.test.ts`)**

In the test `rejecting a revalidate by a human stales the row as ttl_expired …` (`:255-286`), after the `const target = memories.create(…)` line (`:256`) insert

```ts
    // 0.6.0-rc.4 §5.1: under the default `full` a never-fired single-episode row would stale directly at its TTL; one fire keeps the revalidate path this test is about.
    memories.recordFire(target.id, { at: isoPlus(T0, { days: 1 }) });
```

Run: `npx vitest run test/proposals.test.ts -t "rejecting a revalidate by a human"`
Expected: PASS — today's `ttlExpiry` never reads `fire_count`, so the line changes nothing yet; it keeps this test's row on the revalidate path once Step 4 lands (Step 5 runs the file again).

- [ ] **Step 4: Implement the gate in `src/dream/consolidate.ts`**

1. `DreamReport` (`:97-125`): after `staled: string[];` (`:101`) add

```ts
  /** 0.6.0-rc.4 §5.1 (`full` only): never-fired single-episode correction / failure_resolution rows staled at their TTL instead of getting a revalidate proposal. */
  staledUnused: string[];
```

2. `runDream` report initialiser (`:888-906`, a few lines lower after Tasks 2/3 — locate `const report: DreamReport = {` by text): after `staled: [],` (`:892`) add `staledUnused: [],`.

3. `ttlExpiry` (`:420-446`, a few lines lower after Tasks 2/3 — locate `function ttlExpiry(` by text): after `let changed = false;` (`:421`) add `const proposals = new ProposalRepository(db);` (the class is already imported, `:48`). Then, inside `if (memory.knowledgeKind === "correction" || memory.knowledgeKind === "failure_resolution") {` (`:423`), before `const opened = openOrSupportProposal(db, {` (`:424`), insert

```ts
      // 0.6.0-rc.4 §5.1: under `full` nobody reads the revalidate proposal, and a never-fired row resting on one evidence
      // episode has no second signal to wait for — stale it now (status_reason ttl_expired keeps the reinforce edge open).
      // A revalidate proposal already open (from before the level flipped) runs to its own expiry instead.
      if (config.autonomy_level === "full" && memory.fireCount === 0 && memory.evidenceCount <= 1 && proposals.findOpen("revalidate", memory.id, null) === null) {
        transitionMemory(db, { memoryId: memory.id, to: "stale", actor: "expiry", reason: "ttl_expired (never fired, single episode)", now, statusReason: "ttl_expired" });
        report.staledUnused.push(memory.id);
        changed = true;
        continue;
      }
```

4. Module header (`:20`): the `(2) TTL:` line becomes `(2) TTL: correction / failure_resolution auto rows open a \`revalidate\` proposal — except, under \`full\`, a never-fired single-episode row with no open revalidate proposal, which goes stale(ttl_expired) directly (0.6.0-rc.4 §5.1) — other auto rows → stale(ttl_expired)`.

(The four edits are one file and land together: the field, its initialiser and the gate that pushes to it only typecheck and are only checkable as a unit, in Step 5.)

- [ ] **Step 5: Run to verify it passes**

Run: `npx vitest run test/consolidate.test.ts test/proposals.test.ts`
Expected: PASS.

- [ ] **Step 6: Write the failing render pins**

In `test/cli-pipeline.test.ts`, test `renderDreamReport counts the full sweep's …` (`:207-231`):

1. The `DreamReport` literal (`:208-226`): after `staled: ["m-stale"],` (`:212`) add `staledUnused: [],`.
2. After `expect(lines[0]).toContain("staled 1");` (`:228`) add

```ts
    expect(lines[0]).not.toContain("staled unused");
    expect(renderDreamReport({ ...report, staledUnused: ["m-unused"] })[0]).toContain("staled 1, staled unused: 1");
```

- [ ] **Step 7: Write the `hm dream` / `memory:history` CLI test**

In `test/cli-pipeline.test.ts`, after the test `extract refuses to run without a database; dream runs consolidation and reports` (`:188-205`), inside the same `describe`, add (`WorkerResult` `:25`; `MemoryRepository` `:26`; `runHm` `:27`; `CLI_NOW`, `clockOptions`, `readProject`, `seedProject` `:28`; `autoMemory` `:30` are imported; `CLI_NOW` is `2026-11-08T12:00:00.000Z`, after both TTLs below):

```ts
  test("0.6.0-rc.4 §5.1: hm dream reports never-fired single-episode correction rows as staledUnused; memory:history prints the reason", async () => {
    const ids: string[] = [];
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      ids.push(memories.create(autoMemory({ summary: "Never-fired correction row for dream", status: "active", knowledgeKind: "correction", ttlExpiresAt: "2026-11-01T00:00:00.000Z" })).id);
      ids.push(memories.create(autoMemory({ summary: "Second never-fired correction row for dream", status: "active", knowledgeKind: "failure_resolution", ttlExpiresAt: "2026-11-02T00:00:00.000Z" })).id);
    });
    const dream = await runHm(project, ["dream", "--json"], clockOptions(CLI_NOW, { seams: { provider: null } }));
    expect(dream.code).toBe(0);
    const result = dream.json<WorkerResult>();
    expect([...result.dream!.staledUnused].sort()).toEqual([...ids].sort());
    expect(result.dream!.staled).toEqual([]);
    expect(result.dream!.revalidateProposals).toEqual([]);
    const row = await readProject(project, (db) => new MemoryRepository(db).getById(ids[0]!));
    expect(row).toMatchObject({ status: "stale", statusReason: "ttl_expired" });

    // Nothing is left for the next run: the first line carries no "staled unused" part.
    const text = await runHm(project, ["dream"], clockOptions(CLI_NOW, { seams: { provider: null } }));
    expect(text.stdout).toContain("dream:");
    expect(text.stdout).not.toContain("staled unused");

    const history = await runHm(project, ["memory:history", ids[0]!]);
    expect(history.code).toBe(0);
    expect(history.stdout).toContain("active → stale  by expiry  ttl_expired (never fired, single episode)");
  });
```

- [ ] **Step 8: Run to verify the render pin fails**

Run: `npx vitest run test/cli-pipeline.test.ts -t "renderDreamReport|0.6.0-rc.4"`
Expected: FAIL — the `renderDreamReport …` test: `expected 'dream: ttl extended 0, downgraded 0, revalidate proposals 0, staled 1' to contain 'staled 1, staled unused: 1'`. The new `hm dream` test already passes (Step 4 landed the field and the reason; its text pin is the negative one).

- [ ] **Step 9: Implement the render suffix in `src/cli/lib/worker-run.ts`**

`renderDreamReport` (`:94-105`): the first element of `lines` (`:97`) becomes

```ts
    `dream: ttl extended ${String(report.ttlExtended.length)}, downgraded ${String(report.downgraded.length)}, revalidate proposals ${String(report.revalidateProposals.length)}, staled ${String(report.staled.length)}` +
      (report.staledUnused.length > 0 ? `, staled unused: ${String(report.staledUnused.length)}` : ""),
```

- [ ] **Step 10: Run to verify it passes**

Run: `npx vitest run test/cli-pipeline.test.ts`
Expected: PASS.

- [ ] **Step 11: Verify the readers that stay unchanged and replay s09**

Run: `grep -n "ttl_expired" src/cli/commands/memory-history.ts src/cli/commands/memory-stats.ts`
Expected: no output — neither file keys on the reason text (see Stated choices, last bullet).

Run: `npx vitest run test/eval-replay.test.ts -t "s09"`
Expected: PASS — s09's correction row fires once at +1 h (`s09-lifecycle.ts:52-54`) and the `dream +8d` worker run rolls the fire up before consolidating (`worker.ts:1268-1269` → `extractLoop` → `rollUpFires`, `:468-471`), so `fire_count` is 1 at `dream +31d` and the row keeps its revalidate proposal (`s09-lifecycle.ts:76-82`); `dream31.dream?.staled` stays `[convention]`.

- [ ] **Step 12: Final verification**

Run: `npm run typecheck && npx vitest run test/consolidate.test.ts test/proposals.test.ts test/cli-pipeline.test.ts test/promotion-revalidate.test.ts`
Expected: PASS (the `DreamReport` literal at `test/cli-pipeline.test.ts:208` carries the new field, so `typecheck` is green; `promotion-revalidate` is untouched and confirms the TTL math did not move).

- [ ] **Step 13: Commit**

```bash
git add src/dream/consolidate.ts src/cli/lib/worker-run.ts test/consolidate.test.ts test/proposals.test.ts test/cli-pipeline.test.ts
git commit -m "feat(dream): stale never-fired single-episode correction rows at TTL under full (0.6.0-rc.4)" -m "Under full, ttlExpiry stales an auto correction / failure_resolution row with fire_count 0, evidence_count <= 1 and no open revalidate proposal directly at its TTL (actor expiry, reason 'ttl_expired (never fired, single episode)', status_reason ttl_expired) instead of opening a revalidate proposal; DreamReport.staledUnused lists them and hm dream renders 'staled unused: N'. Every other row and the standard / shadow / off levels are unchanged." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 5: Transient retries (episode marking, weight 0, renderer note, V14 rejection) + replay s14

Design §4.1 (unchanged by `e242fdf`); V14's seat comes from the amended §1.2 and the plan header: directly after the V12 block, before `const normalizedScope`, with Task 8's V13 after it. An unchanged command that succeeds right after its own failure teaches nothing: the stop hook marks the pair `transient`, it weighs 0 (a turn whose only signal is such a pair is `no_signal`), the prompt renderer names the retry, and the new rejection `transient_retry` drops a failure lesson whose cited failure evidence is entirely transient when the episode was extracted for other signals.

Line numbers are from HEAD `05de1a2` (the code is identical at `e242fdf`); an earlier task may have moved them; locate every edit by the quoted text.

**Files:**
- Modify: `src/core/episode-types.ts:28-34` (`EpisodeFlags`), `:44-54` (`FailureSignatureEntry`), `:99-111` (`computeEvidenceWeight`)
- Modify: `src/dream/episode.ts:16` (import), `:65-68` (new helpers after `oneLine`), `:126-172` (the line loop and the flags block of `buildEpisodeDescriptor`)
- Modify: `src/dream/extract/prompt.ts:127-161` (`renderEventLine`), `:222-256` (`render`)
- Modify: `src/core/extraction-types.ts:131-148` (`REJECTION_CODES`)
- Modify: `src/dream/extract/validate.ts:24` (import), `:293-297` (new helper between `normalizeRelevantTools` and the `resolutionConflict` doc comment), `:501-509` (V14 inserted after the V12 block, before `const normalizedScope`)
- Create: `test/fixtures/extraction/transient-retry.json`
- Create: `test/fixtures/replay/s14-transient-retry.jsonl`
- Create: `src/eval/replay/scenarios/s14-transient-retry.ts`
- Modify: `src/eval/replay/scenarios/index.ts:1,16-18`
- Modify: `src/cli/commands/eval-replay.ts:3,21`
- Test: `test/episode.test.ts` (`:5-12` imports, `:170-191`, two new tests before `:193`, `:204-215`)
- Test: `test/extract-prompt.test.ts` (`:6` import, new test inside `describe("buildExtractionPrompt (§5.4)")` `:47`)
- Test: `test/extract-validate.test.ts` (`:4` import, new module constants after `:52`, new test inside `describe("fixtures")` `:88-160`, new test inside `describe("validator table (§5.6)")` after the V12 test `:303-336`)
- Test: `test/eval-replay.test.ts:38-39,139`

**Interfaces:**
- Consumes: nothing from an earlier task (Tasks 1–4 touch config / TTL / allow-list / expiry; none of their outputs is used here).
- Produces:
  - `src/core/episode-types.ts`: `EpisodeFlags.transient_retry?: 1`; `FailureSignatureEntry.transient?: true`; `computeEvidenceWeight(flags: EpisodeFlags, failures: readonly Pick<FailureSignatureEntry, "resolved_seq" | "transient">[], options: EvidenceWeightOptions = {}): number` — an entry with `transient === true` adds 0.
  - `src/dream/episode.ts`: `export function normalizeDigest(text: string): string` (= `text.trim().replace(/\s+/g, " ")`); `:16` becomes the VALUE import `import { LEDGER_LIMITS, type AssistantLine, … } from "../core/ledger-types"` (Task 7 reads `LEDGER_LIMITS.input_digest` for its `CONTEXT_FIELD_CHARS` and only verifies this line); `buildEpisodeDescriptor` sets `entry.transient = true` (never `false`) on a resolved entry under the four conditions of Stated choices (first tool line after the entry's `tool_fail`; neither digest at the ledger cap; a non-empty digest — Review Focus 2; normalized digests equal); the flags block ends with `if (failures.some((entry) => entry.transient === true)) flags.transient_retry = 1;` (after `flags.resolution`).
  - `src/dream/extract/prompt.ts`: `export const TRANSIENT_RETRY_NOTE = " (transient retry: same command, nothing changed between)"`; `export interface RenderEventOptions { transientSeqs?: ReadonlySet<number> }`; `export function renderEventLine(line: LedgerLine, ref: string = seqRef(line), options: RenderEventOptions = {}): string` — the `resolves=<sig>` header of a `tool_ok` whose `seq` is in `options.transientSeqs` ends with `TRANSIENT_RETRY_NOTE`; `render()` passes `{ transientSeqs }` built from `descriptor.failure_signatures`; the provenance excerpt call `reconcile.ts:679` (`renderEventLine(line, ref)`) passes no options and is unchanged.
  - `src/core/extraction-types.ts`: `REJECTION_CODES` contains `"transient_retry"` immediately after `"signature_matches_resolution"` (Task 8 inserts `"signature_unsupported"` between the two; tests pin membership and relative order only, never the array length).
  - `src/dream/extract/validate.ts`: V14 block directly after the V12 block (`// V12 — a signature must not fire …` + its `if`) and before `const normalizedScope = compiled !== null && …`; Task 8 inserts V13 directly after V14, locating it by the comment `// V14 (0.6.0-rc.4 §4.1)`; rejection `reject("transient_retry", \`every cited failure line (${refs}) is a transient retry: the unchanged command succeeded with nothing between\`)` for a `create` / `propose_supersede` of `knowledge_kind === "failure_resolution"` or `type === "pitfall"` whose cited failure evidence is non-empty and entirely transient; private helper `citedFailureEvidence(refs, seqMap, entries): { cited: string[]; transient: string[] }` (`transient` ⊆ `cited`; what counts is in Stated choices).
  - Replay: `src/eval/replay/scenarios/s14-transient-retry.ts` exporting `s14` (id `"s14"`, asserts `["4.1:transient-retry", "5.3:no_signal"]`), appended after `s13` in `REPLAY_SCENARIOS` (Task 6 appends `s16` after it, Task 8 inserts `s15` between them); `test/eval-replay.test.ts` id list ends `…, "s13", "s14"`; the count pin (`:139`) and the spelled-out counts (`:38`, `scenarios/index.ts:1`, `eval-replay.ts:3,21`) are the current count + 1 (fourteen at this point); `NEEDS_EXTRACTION` is unchanged and there is no `s14.outputs.json` (s14 never calls the provider).
  - Shared test lines (G3): `test/extract-validate.test.ts:4` becomes `import { EXTRACTION_SCHEMA, REJECTION_CODES, type ExtractionFact } from "../src/core/extraction-types";` (Task 8 verifies it); `test/extract-prompt.test.ts:6` gains `TRANSIENT_RETRY_NOTE` (Task 7's rewrite of that line keeps it).

**Stated choices:**
- Digest equality is literal after `normalizeDigest`, never `canonicalizeCommand` (it folds `npm test` and `pnpm test` to `pm test` and would call a manager switch a retry).
- Cap: either digest with `length >= LEDGER_LIMITS.input_digest` → not transient. `clean()` in `src/dream/ledger.ts` clips `input_digest` to exactly that many characters (499 + `…`), so a digest of that length may have been cut and is never judged identical.
- Empty digest (Review Focus 2): `normalizeDigest(fail.input_digest).length > 0` is required. Two empty digests (a `task` / `mcp` / `other` call the ledger renders no digest for) are "identical" but say nothing — the pair keeps today's weight.
- "Nothing between": `previousTool` tracks the last `tool_ok` / `tool_fail` line of the segment; the mark requires `previousTool.kind === "tool_fail" && previousTool.seq === entry.failed_seq`, so a second failure of the same signature between the first failure and the success (one entry, `failed_seq` of the first) blocks the mark, as the design's letter says; `prompt`, `assistant` and `fired` lines never block.
- `transient` is written only as `true`, never `false`: queue files, `test/episode.test.ts:66-75`'s exact `toEqual` and `compareLedgerLines` are untouched.
- V14's seat (after V12) means a fact reaches V14 only after V2–V12: a signature-less global pitfall is already V3's `scope_mismatch`, a propose against an unknown target V7's `rejected_no_target`. The fixture's `propose_supersede` therefore carries the `npm test` signature, and the signature-less V14 case is scoped to the episode's own file. A fact that is both all-transient and (Task 8) signature-unsupported is rejected `transient_retry` (G2).
- `citedFailureEvidence` counts a cited `tool_ok` only when it is the recorded resolving line of a transient entry (`sig` AND `seq === resolved_seq`) — deliberately tighter than §4.1's "whose `resolution_of` names a transient entry"; a `tool_ok` that resolved a non-transient or out-of-segment entry (a cross-turn pair) is not failure evidence.
- Scope: pairs inside one segment; cross-turn pairs (`pendingFailures` across turns) keep today's weight (design §4.1).
- Line numbers below the V14 block (`normalizedScope`, `semanticKey`, the precision block) move down by its length; later tasks locate them by content, never by `:509-510`.

---

- [ ] **Step 1: Write the failing weight test (`computeEvidenceWeight`)**

In `test/episode.test.ts`, inside `describe("computeEvidenceWeight (rc.2 §5)", …)` (`:204-215`), add after the existing test:

```ts
  test("rc.4 §4.1: a transient entry adds 0 — neither the 2 of a resolution nor the 1 of an open failure", () => {
    expect(computeEvidenceWeight({ failure: 1, resolution: 1, transient_retry: 1 }, [{ resolved_seq: 3, transient: true }])).toBe(0);
    expect(computeEvidenceWeight({ failure: 1, resolution: 1 }, [{ resolved_seq: 3 }])).toBe(2);
    expect(computeEvidenceWeight({ failure: 1, resolution: 1, transient_retry: 1 }, [{ resolved_seq: 3, transient: true }, { resolved_seq: null }])).toBe(1);
    expect(computeEvidenceWeight({ correction: 1, failure: 1, resolution: 1, transient_retry: 1 }, [{ resolved_seq: 3, transient: true }])).toBe(BARE_CORRECTION_WEIGHT);
  });
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run test/episode.test.ts -t "transient entry adds 0"`
Expected: FAIL — `expected 2 to be 0` (vitest does not type-check; the unknown `transient` field is ignored at runtime and the entry still weighs 2).

- [ ] **Step 3: Add the two optional fields and the weight rule in `src/core/episode-types.ts`**

`EpisodeFlags` (`:28-34`) gains, after `resolution?: 1;`:

```ts
  /** 0.6.0-rc.4 §4.1: at least one failure entry of the segment is a transient retry. Optional: stored queue files stay valid. */
  transient_retry?: 1;
```

`FailureSignatureEntry` (`:44-54`) gains, after `resolved_seq: number | null;`:

```ts
  /**
   * 0.6.0-rc.4 §4.1: the resolving tool_ok ran the unchanged command (whitespace-normalized digest equality, neither
   * digest clipped at the ledger cap, a non-empty digest) with no tool_ok / tool_fail line between — nothing was
   * learned. Absent otherwise (never `false`).
   */
  transient?: true;
```

`computeEvidenceWeight` (`:99-111`): the `failures` parameter becomes `readonly Pick<FailureSignatureEntry, "resolved_seq" | "transient">[]`, and the loop body becomes:

```ts
  for (const failure of failures) {
    if (failure.transient === true) continue; // §4.1: a transient retry teaches nothing
    weight += failure.resolved_seq === null ? EVIDENCE_WEIGHTS.failure : EVIDENCE_WEIGHTS.resolution;
  }
```

- [ ] **Step 4: Run the weight test to verify it passes**

Run: `npx vitest run test/episode.test.ts -t "transient entry adds 0"`
Expected: PASS

- [ ] **Step 5: Write the failing descriptor tests (the pinned case, the boundary cases) and the Review Focus 2 pin (red today only through its `normalizeDigest` import)**

In `test/episode.test.ts`:

(a) `:5` becomes `import { LEDGER_LIMITS, type LedgerLine } from "../src/core/ledger-types";` and the import list at `:6-12` gains `normalizeDigest` (alphabetical: `buildEpisodeDescriptor, classifyFiredOutcome, isEligibleForExtraction, normalizeDigest, renderContextRef, type BuildEpisodeInput`).

(b) In the test `"the same signature failing twice is one entry; a failure after a resolution is a new entry"` (`:170-191`): after `expect(twice.failure_signatures[0]).toMatchObject({ failed_seq: 2, resolved_seq: 4 });` (`:178`) add

```ts
    // the second `npm test` failure is a tool line between the first failure and the success: not a transient retry.
    expect(twice.failure_signatures[0]).not.toHaveProperty("transient");
    expect(twice.evidence_weight).toBe(2);
```

and replace `:186-190` (the two `regression` expectations) with:

```ts
    // rc.4 §4.1: the identical `npm test` succeeding right after its failure is a transient retry (entry marked, weight 0);
    // the failure that follows is a new, open entry (1). Today's 3 becomes 1 — the pinned transient case.
    expect(regression.failure_signatures.map((entry) => [entry.failed_seq, entry.resolved_seq, entry.transient === true])).toEqual([
      [2, 3, true],
      [4, null, false],
    ]);
    expect(regression.flags).toEqual({ failure: 1, resolution: 1, transient_retry: 1 });
    expect(regression.evidence_weight).toBe(1);
```

(c) Add a new test right after that test (before `"ledgerRef override for import episodes"`, `:193`):

```ts
  test("rc.4 §4.1: the unchanged command succeeding right after its failure is a transient retry (weight 0); a manager switch, a tool line between or a clipped digest is not", () => {
    const fail = (digest: string, seq: number) => toolFailLine(digest, "Exit code 127\nbash: npm: command not found", { seq, program_token: "pm test", failure_class: "exit_127" });

    // s02: npm test → pnpm test is a real fix, not a retry — weight 2 kept, no mark.
    const s02 = build(turnLines("s02-fail-then-resolve.jsonl", "p2"));
    expect(s02.failure_signatures[0]).not.toHaveProperty("transient");
    expect(s02.flags).toEqual({ failure: 1, resolution: 1 });
    expect(s02.evidence_weight).toBe(2);

    // prompt / fired lines between do not block: "try again" is still a retry, and the PreToolUse hook fires before the retry runs.
    const retried = build([
      promptLine("run it", { seq: 1 }),
      fail("npm test", 2),
      promptLine("try again", { seq: 3 }),
      firedLine(["mem-a"], { seq: 4, enforcement: "advise", decision: "none" }),
      toolOkLine("npm test", { seq: 5, program_token: "pm test", resolution_of: "bash|exit_127|pm test" }),
    ]);
    expect(retried.failure_signatures).toEqual([
      { sig: "bash|exit_127|pm test", class: "exit_127", tool: "bash", scope_ref: null, program_token: "pm test", failed_seq: 2, resolved_seq: 5, transient: true },
    ]);
    expect(retried.flags).toEqual({ failure: 1, resolution: 1, transient_retry: 1 });
    expect(retried.evidence_weight).toBe(0);
    expect(isEligibleForExtraction(retried)).toEqual({ eligible: false, reason: "no_signal" });

    // a tool_ok for another command between blocks the mark: something was done before the retry.
    const investigated = build([
      promptLine("run it", { seq: 1 }),
      fail("npm test", 2),
      toolOkLine("ls", { seq: 3, program_token: "ls" }),
      toolOkLine("npm test", { seq: 4, program_token: "pm test", resolution_of: "bash|exit_127|pm test" }),
    ]);
    expect(investigated.failure_signatures[0]).toMatchObject({ failed_seq: 2, resolved_seq: 4 });
    expect(investigated.failure_signatures[0]).not.toHaveProperty("transient");
    expect(investigated.flags).toEqual({ failure: 1, resolution: 1 });
    expect(investigated.evidence_weight).toBe(2);

    // a digest of exactly LEDGER_LIMITS.input_digest chars was clipped by the ledger and is never judged identical.
    const clipped = `npm test -- ${"a".repeat(LEDGER_LIMITS.input_digest - 12)}`;
    expect(clipped).toHaveLength(LEDGER_LIMITS.input_digest);
    const long = build([promptLine("run it", { seq: 1 }), fail(clipped, 2), toolOkLine(clipped, { seq: 3, program_token: "pm test", resolution_of: "bash|exit_127|pm test" })]);
    expect(long.failure_signatures[0]).not.toHaveProperty("transient");
    expect(long.evidence_weight).toBe(2);

    // whitespace-only differences are the same command.
    const spaced = build([promptLine("run it", { seq: 1 }), fail("npm   test", 2), toolOkLine(" npm test\n", { seq: 3, program_token: "pm test", resolution_of: "bash|exit_127|pm test" })]);
    expect(spaced.failure_signatures[0]).toMatchObject({ transient: true });
    expect(spaced.evidence_weight).toBe(0);
    expect(normalizeDigest("  npm   test\n")).toBe("npm test");
  });
```

(d) Add the Review Focus 2 pin right after (c), still before `"ledgerRef override for import episodes"`:

```ts
  test("rc.4 §4.1 (review focus 2): a failure / success pair whose input_digest is empty on both lines is never transient", () => {
    // A tool the ledger renders no digest for: the two digests are "identical" but say nothing — today's weight stays.
    const empty = build([
      promptLine("run the agent", { seq: 1 }),
      toolFailLine("", "agent run failed", { seq: 2, tool: "task", host_tool: "Task", shell_dialect: null }),
      toolOkLine("", { seq: 3, tool: "task", host_tool: "Task", shell_dialect: null, resolution_of: "task|other|" }),
    ]);
    expect(empty.failure_signatures).toEqual([
      { sig: "task|other|", class: "other", tool: "task", scope_ref: null, program_token: null, failed_seq: 2, resolved_seq: 3 },
    ]);
    expect(empty.flags).toEqual({ failure: 1, resolution: 1 });
    expect(empty.evidence_weight).toBe(2);
    expect(isEligibleForExtraction(empty)).toEqual({ eligible: true, reason: "evidence" });
    // whitespace-only digests are empty after normalization and are judged the same way.
    const blank = build([
      promptLine("run the agent", { seq: 1 }),
      toolFailLine("   ", "agent run failed", { seq: 2, tool: "task", host_tool: "Task", shell_dialect: null }),
      toolOkLine(" \n", { seq: 3, tool: "task", host_tool: "Task", shell_dialect: null, resolution_of: "task|other|" }),
    ]);
    expect(blank.failure_signatures[0]).not.toHaveProperty("transient");
    expect(blank.evidence_weight).toBe(2);
    expect(normalizeDigest(" \n")).toBe("");
  });
```

(`toolFailLine` with `tool: "task"` and no `program_token` / `scope_refs` derives `failure_sig` `task|other|` — `failureSignature("task", "other", null)` — which the `tool_ok`'s `resolution_of` names.)

- [ ] **Step 6: Run the descriptor tests to verify they fail**

Run: `npx vitest run test/episode.test.ts -t "buildEpisodeDescriptor"`
Expected: FAIL — `"the same signature failing twice …"` fails on the `[2, 3, true]` expectation (`transient` is never set; the weight is still 3); `"rc.4 §4.1: the unchanged command …"` fails on the `retried.failure_signatures` `toEqual` (today's entry has no `transient` field; the s02 assertions before it already pass). The `(review focus 2)` test fails today only at its last line (`normalizeDigest` is not exported yet — vite-node resolves the missing export to `undefined`, so the call throws `… normalizeDigest is not a function`); every assertion before it passes today and the whole test passes after Step 7. It pins the guard: an `isUnchangedRetry` without the empty-digest check would mark the `task|other|` entry `transient: true` and drop the weight to 0.

- [ ] **Step 7: Implement `normalizeDigest` and the transient marking in `src/dream/episode.ts`**

Four edits in one file, one step: the helpers in (b) are unused until (c), and the Step 5 tests pass only with all four together.

(a) `:16` becomes a value import so the ledger cap is read from its constant (Task 7 later reads `LEDGER_LIMITS.input_digest` from this same line):

```ts
import { LEDGER_LIMITS, type AssistantLine, type FiredLine, type LedgerLine, type PromptLine, type ToolFailLine, type ToolOkLine } from "../core/ledger-types";
```

(b) After `oneLine` (`:65-68`) add:

```ts
/** rc.4 §4.1: the digest comparison of a transient retry — trimmed, inner whitespace collapsed, otherwise literal. */
export function normalizeDigest(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

/**
 * rc.4 §4.1: `ok` re-ran the command of `fail` unchanged — whitespace-normalized digest equality (literal, never
 * `canonicalizeCommand`, which would call `npm test` → `pnpm test` a retry), neither digest clipped at the ledger
 * cap (`LEDGER_LIMITS.input_digest`: a digest of that length may have been cut), and a non-empty digest (review
 * focus 2: two empty digests are "identical" but say nothing — such a pair keeps its ordinary weight).
 */
function isUnchangedRetry(fail: ToolFailLine, ok: ToolOkLine): boolean {
  if (fail.input_digest.length >= LEDGER_LIMITS.input_digest || ok.input_digest.length >= LEDGER_LIMITS.input_digest) return false;
  const failed = normalizeDigest(fail.input_digest);
  return failed.length > 0 && failed === normalizeDigest(ok.input_digest);
}
```

(c) In `buildEpisodeDescriptor`, declare `let previousTool: ToolLine | null = null;` next to `const failures: FailureSignatureEntry[] = [];` (`:126`; `ToolLine` is the module's own alias at `:51`). In the `for (const line of lines)` loop (`:128-162`) the `fired` branch is unchanged (it `continue`s before the tool handling); in the `tool_ok` branch extend the body of the `if` that sets `entry.resolved_seq = line.seq;` (`:158`) to

```ts
          entry.resolved_seq = line.seq;
          // §4.1: transient when the entry's tool_fail is the tool line right before this one (prompt, assistant and
          // fired lines may lie between, no tool_ok / tool_fail) and the command is unchanged.
          if (previousTool !== null && previousTool.kind === "tool_fail" && previousTool.seq === entry.failed_seq && isUnchangedRetry(previousTool, line)) {
            entry.transient = true;
          }
```

and add `previousTool = line;` as the last statement of the loop body (after the `if (line.kind === "tool_fail") { … } else { … }` block, still inside the `for`), so it is updated for every `tool_ok` / `tool_fail` line.

(d) In the flags block (`:164-172`), after `if (failures.some((entry) => entry.resolved_seq !== null)) flags.resolution = 1;` (`:172`) add:

```ts
  if (failures.some((entry) => entry.transient === true)) flags.transient_retry = 1;
```

Never write `transient: false` (Stated choices).

- [ ] **Step 8: Run the episode tests to verify they pass**

Run: `npx vitest run test/episode.test.ts`
Expected: PASS (every test in the file, the s02 / s07 fixtures and the review-focus pin included).

- [ ] **Step 9: Write the failing renderer test**

In `test/extract-prompt.test.ts`: `:6` gains `TRANSIENT_RETRY_NOTE` in the import from `../src/dream/extract/prompt` (`import { DATA_FENCE_CLOSE, DATA_FENCE_OPEN, TRANSIENT_RETRY_NOTE, buildExtractionPrompt, eventIdMap, renderEventLine, type PromptMemory } …`; Task 7 rewrites this line later and keeps `TRANSIENT_RETRY_NOTE`). Inside `describe("buildExtractionPrompt (§5.4)", …)` (`:47`), after the first test (`:51-80`), add:

```ts
  test("rc.4 §4.1: the resolving tool_ok of a transient entry carries the transient note; the flags line names transient_retry", () => {
    const transient: LedgerLine[] = [
      promptLine("run the tests", { seq: 4001, turn_key: "p40" }),
      toolFailLine("npm test", "Exit code 127\nbash: npm: command not found", { seq: 4002, turn_key: "p40", program_token: "pm test", failure_class: "exit_127" }),
      toolOkLine("npm test", { seq: 4003, turn_key: "p40", program_token: "pm test", resolution_of: "bash|exit_127|pm test", output_head: "Test Files  3 passed (3)" }),
      assistantLine("The identical command worked on retry.", { seq: 4004, turn_key: "p40" }),
    ];
    const built = buildExtractionPrompt({ descriptor: descriptorFor(transient, "p40"), lines: transient });
    expect(built.prompt).toContain("host: claude-code | close_reason: stop | evidence_weight: 0");
    expect(built.prompt).toContain("flags: failure, resolution, transient_retry");
    expect(built.prompt).toContain(`e3 [tool_ok] bash(bash) resolves=bash|exit_127|pm test${TRANSIENT_RETRY_NOTE}`);
    expect(built.prompt).toContain("    input: npm test");
    expect(TRANSIENT_RETRY_NOTE).toBe(" (transient retry: same command, nothing changed between)");
    // Rendered alone (the provenance excerpt path passes no options) the header is unchanged.
    expect(renderEventLine(transient[2]!, "e3")).toBe("e3 [tool_ok] bash(bash) resolves=bash|exit_127|pm test\n    input: npm test\n    output_head:\n    Test Files  3 passed (3)");
    // s02's pnpm fix is not transient: no note anywhere in its prompt.
    expect(buildExtractionPrompt({ descriptor, lines }).prompt).not.toContain("transient retry");
  });
```

(`descriptor` and `lines` are the describe-level s02 constants at `:48-49`; `descriptorFor` is the file's helper at `:12-31`.)

- [ ] **Step 10: Run it to verify it fails**

Run: `npx vitest run test/extract-prompt.test.ts -t "transient note"`
Expected: FAIL at the third assertion — `TRANSIENT_RETRY_NOTE` is `undefined` (vite-node resolves a missing named export to `undefined`), so the expected header ends in `undefined` and is not found; the `evidence_weight: 0` and `flags:` assertions before it pass (Step 7 is in).

- [ ] **Step 11: Implement the note in `src/dream/extract/prompt.ts`**

Above the `/** One rendered event … */` doc comment of `renderEventLine` (`:126`) add:

```ts
/** rc.4 §4.1: appended to the `resolves=` header of a tool_ok that resolved a transient entry. */
export const TRANSIENT_RETRY_NOTE = " (transient retry: same command, nothing changed between)";

export interface RenderEventOptions {
  /** `seq` of every tool_ok line that resolved a transient entry (`FailureSignatureEntry.resolved_seq` where `transient`). */
  transientSeqs?: ReadonlySet<number>;
}
```

`renderEventLine` (`:127`) becomes `export function renderEventLine(line: LedgerLine, ref: string = seqRef(line), options: RenderEventOptions = {}): string`, and in the resolving `tool_ok` branch (`:144-147`) the header line becomes:

```ts
        const note = options.transientSeqs?.has(line.seq) === true ? TRANSIENT_RETRY_NOTE : "";
        const parts = [
          `${ref} [tool_ok] ${renderToolHeader(line)} resolves=${line.resolution_of}${note}`,
          `    input: ${oneLine(line.input_digest, 500)}`,
        ];
```

In `render()` (`:222-256`) add as the first statement

```ts
  const transientSeqs = new Set(descriptor.failure_signatures.flatMap((entry) => (entry.transient === true && entry.resolved_seq !== null ? [entry.resolved_seq] : [])));
```

and change the events section (`:247`) to `kept.map((entry) => renderEventLine(entry.line, entry.ref, { transientSeqs }))`. `reconcile.ts:679` (`renderEventLine(line, ref)`) keeps the default options and renders as today.

- [ ] **Step 12: Run the prompt tests to verify they pass**

Run: `npx vitest run test/extract-prompt.test.ts`
Expected: PASS

- [ ] **Step 13: Typecheck the episode / renderer half**

Run: `npm run typecheck`
Expected: exit 0.

- [ ] **Step 14: Commit the episode / renderer half**

```bash
git add src/core/episode-types.ts src/dream/episode.ts src/dream/extract/prompt.ts test/episode.test.ts test/extract-prompt.test.ts
git commit -m "feat(episode): mark transient retries, weigh them 0 and note them in the extraction prompt (0.6.0-rc.4)" -m "A resolving tool_ok whose whitespace-normalized digest equals its tool_fail's (literal, never canonicalizeCommand), with neither digest clipped at the ledger cap, a non-empty digest and no tool line between, marks the entry transient; computeEvidenceWeight credits it 0 and the prompt renderer appends the transient note to its resolves= header." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 15: Create the V14 extraction fixture**

Create `test/fixtures/extraction/transient-retry.json` (a recorded extractor output over the `transientLines` of Step 16: `e3201` correction prompt, `e3202` `tool_fail`, `e3203` resolving `tool_ok`, `e3204` `cat package.json`). Fact 1 carries the `npm test` signature so that it reaches V14 (a global pitfall without a signature is V3's `scope_mismatch` first — Stated choices):

```json
{
  "episode_summary": "npm test failed with command not found and the identical command passed on retry; the user asked for the lint script to be read from package.json.",
  "nothing_to_learn": false,
  "facts": [
    {
      "action": "create",
      "target_memory_id": null,
      "type": "pitfall",
      "summary": "When npm test fails with command not found, rerun the same command; the second run passes.",
      "details": "The first npm test exited 127 (npm: command not found); the identical npm test succeeded eleven seconds later.",
      "scope_glob": "**/*",
      "relevant_tools": ["bash"],
      "trigger_signature": { "tool": "bash", "target": "command", "pattern_kind": "cmd", "pattern": "npm test" },
      "lifecycle_triggers": ["before_tool"],
      "confidence": 0.7,
      "evidence_refs": ["e3202", "e3203"],
      "knowledge_kind": "failure_resolution",
      "rationale": "A failure followed by the same command succeeding.",
      "aliases": ["retry npm test", "command not found"]
    },
    {
      "action": "propose_supersede",
      "target_memory_id": "mem-1",
      "type": "pitfall",
      "summary": "npm test is flaky in this shell; expect a command-not-found exit once before it passes.",
      "details": "Observed once: exit 127 then success on the unchanged command.",
      "scope_glob": "**/*",
      "relevant_tools": ["bash"],
      "trigger_signature": { "tool": "bash", "target": "command", "pattern_kind": "cmd", "pattern": "npm test" },
      "lifecycle_triggers": ["before_tool", "before_model"],
      "confidence": 0.65,
      "evidence_refs": ["e3202"],
      "knowledge_kind": "failure_resolution",
      "rationale": "The failure line alone.",
      "aliases": ["flaky npm test"]
    },
    {
      "action": "create",
      "target_memory_id": null,
      "type": "policy",
      "summary": "Read script names from package.json before running them; do not guess a lint script name.",
      "details": "The user corrected a guessed script name; package.json lists the scripts.",
      "scope_glob": "package.json",
      "relevant_tools": ["bash"],
      "trigger_signature": null,
      "lifecycle_triggers": ["before_model"],
      "confidence": 0.8,
      "evidence_refs": ["e3201", "e3204"],
      "knowledge_kind": "correction",
      "rationale": "The user's correction and the package.json read.",
      "aliases": ["script names", "package.json scripts"]
    }
  ]
}
```

- [ ] **Step 16: Write the failing V14 tests**

In `test/extract-validate.test.ts`:

(a) `:4` becomes `import { EXTRACTION_SCHEMA, REJECTION_CODES, type ExtractionFact } from "../src/core/extraction-types";` (Task 8 verifies this line).

(b) After `const scopedSeqMap = seqMapOf(scopedLines);` (`:52`) add:

```ts
/** rc.4 §4.1: a correction turn whose failure is a transient retry (`npm test` exit 127, the identical `npm test` passes next) plus a package.json read. */
const transientLines: LedgerLine[] = [
  promptLine("don't guess at the lint script, it is documented in package.json", { seq: 3201, turn_key: "p32", correction: 1 }),
  toolFailLine("npm test", "Exit code 127\nbash: npm: command not found", { seq: 3202, turn_key: "p32", program_token: "pm test", failure_class: "exit_127" }),
  toolOkLine("npm test", { seq: 3203, turn_key: "p32", program_token: "pm test", resolution_of: "bash|exit_127|pm test", output_head: "Test Files  3 passed (3)" }),
  toolOkLine("cat package.json", { seq: 3204, turn_key: "p32", scope_refs: ["package.json"], program_token: "cat" }),
];
const transient = descriptorFor(transientLines);
const transientSeqMap = seqMapOf(transientLines);
```

(c) Inside `describe("fixtures", …)`, after the `single-token-signature.json` test (`:144-159`), add:

```ts
  test("transient-retry.json (rc.4 §4.1 V14): facts whose cited failure evidence is all transient are rejected; the correction fact survives", () => {
    expect(transient.flags).toEqual({ correction: 1, failure: 1, resolution: 1, transient_retry: 1 });
    expect(transient.evidence_weight).toBe(1);
    const result = validateRawExtraction({ ...baseInput(transient, transientSeqMap), raw: loadExtractionFixture("transient-retry.json") });
    expect(result.suspect).toBe(false);
    expect(result.outcomes).toEqual([
      expect.objectContaining({ ordinal: 0, action: "create", outcome: "rejected", rejection: "transient_retry", detail: "every cited failure line (e3202, e3203) is a transient retry: the unchanged command succeeded with nothing between" }),
      expect.objectContaining({ ordinal: 1, action: "propose_supersede", outcome: "rejected", rejection: "transient_retry", detail: "every cited failure line (e3202) is a transient retry: the unchanged command succeeded with nothing between" }),
    ]);
    expect(result.outcomes.every((outcome) => outcome.relabel === undefined)).toBe(true);
    expect(result.accepted.map((accepted) => [accepted.ordinal, accepted.type, accepted.normalizedScope])).toEqual([[2, "policy", "package.json"]]);
    expect(REJECTION_CODES).toContain("transient_retry");
    expect(REJECTION_CODES.indexOf("transient_retry")).toBeGreaterThan(REJECTION_CODES.indexOf("signature_matches_resolution"));
  });
```

(d) Inside `describe("validator table (§5.6)", …)`, immediately after the V12 test's closing `});` (the test spans `:303-336`), add:

```ts
  test("V14: the transient rejection needs create / propose_supersede, a failure kind or pitfall type, and only transient failure evidence; it sits after V12", () => {
    const pair = (overrides: Partial<ExtractionFact>) => fact({ evidence_refs: ["e3202", "e3203"], knowledge_kind: "failure_resolution", ...overrides });
    // reinforce never carries the rejection (V14's scope is create / propose_supersede).
    expect(run([pair({ action: "reinforce", target_memory_id: "mem-1" })], transient, transientSeqMap).accepted).toHaveLength(1);
    // a decision that cites the failure is neither failure_resolution nor pitfall.
    expect(run([pair({ type: "decision", knowledge_kind: "decision", trigger_signature: null, lifecycle_triggers: ["before_model"], evidence_refs: ["e3202"] })], transient, transientSeqMap).accepted).toHaveLength(1);
    // the seat: V14 runs after V2–V12, so a global signature-less pitfall is still V3's scope_mismatch, not transient_retry.
    expect(run([pair({ trigger_signature: null, lifecycle_triggers: ["before_model"] })], transient, transientSeqMap).outcomes[0]).toMatchObject({ rejection: "scope_mismatch" });
    // a signature-less pitfall scoped to the episode's own file passes V3 and reaches V14: rejected.
    expect(run([pair({ trigger_signature: null, lifecycle_triggers: ["before_model"], scope_glob: "package.json", evidence_refs: ["e3202"] })], transient, transientSeqMap).outcomes[0]).toMatchObject({
      rejection: "transient_retry",
      detail: "every cited failure line (e3202) is a transient retry: the unchanged command succeeded with nothing between",
    });
    // a pitfall of kind correction citing the pair is still a failure lesson: rejected.
    expect(run([pair({ knowledge_kind: "correction" })], transient, transientSeqMap).outcomes[0]).toMatchObject({ rejection: "transient_retry" });
    // citing the correction prompt as well does not rescue it: the failure evidence is still all transient.
    expect(run([pair({ evidence_refs: ["e3201", "e3202", "e3203"] })], transient, transientSeqMap).outcomes[0]).toMatchObject({ rejection: "transient_retry" });
    // no failure evidence cited → V14 is silent (the prompt and the package.json read).
    expect(run([pair({ evidence_refs: ["e3201", "e3204"], trigger_signature: null, lifecycle_triggers: ["before_model"], type: "policy", scope_glob: "package.json" })], transient, transientSeqMap).accepted).toHaveLength(1);
    // a second, genuine resolution in the same episode: cited together with the pair (its tool_fail included) → not all transient; cited alone → untouched.
    const mixedLines: LedgerLine[] = [
      ...transientLines,
      toolFailLine("npm run lint", 'Exit code 1\nnpm ERR! Missing script: "lint"', { seq: 3205, turn_key: "p32", program_token: "pm lint", failure_class: "exit_1" }),
      toolOkLine("npm run lint -- --fix", { seq: 3206, turn_key: "p32", program_token: "pm lint", resolution_of: "bash|exit_1|pm lint" }),
    ];
    const mixed = descriptorFor(mixedLines);
    expect(mixed.failure_signatures.map((entry) => entry.transient === true)).toEqual([true, false]);
    expect(mixed.evidence_weight).toBe(3);
    expect(run([pair({ evidence_refs: ["e3202", "e3203", "e3205", "e3206"] })], mixed, seqMapOf(mixedLines)).accepted).toHaveLength(1);
    expect(run([pair({ evidence_refs: ["e3205", "e3206"], trigger_signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm lint" } })], mixed, seqMapOf(mixedLines)).accepted).toHaveLength(1);
    // the genuine fix's resolving tool_ok without its tool_fail is not failure evidence (only tool_fail lines and the
    // recorded resolving lines of transient entries count), so the set is still {e3202, e3203}: rejected.
    expect(run([pair({ evidence_refs: ["e3202", "e3203", "e3206"] })], mixed, seqMapOf(mixedLines)).outcomes[0]).toMatchObject({
      rejection: "transient_retry",
      detail: "every cited failure line (e3202, e3203) is a transient retry: the unchanged command succeeded with nothing between",
    });
  });
```

- [ ] **Step 17: Run the V14 tests to verify they fail**

Run: `npx vitest run test/extract-validate.test.ts -t "transient"`
Expected: FAIL — `transient-retry.json …`: the flags / weight assertions pass (Step 7 is in) and `expect(result.outcomes).toEqual([…])` fails with `outcomes` `[]` — today all three facts are accepted (fact 0: V12 finds no conflict because the resolving `npm test` keeps the failing program; fact 1 cites no resolving line, so V12 has nothing to judge; fact 2: `package.json` intersects the episode's scope refs). `V14: …` fails at the first `toMatchObject({ rejection: "transient_retry" })` (the signature-less pitfall scoped to `package.json`): the fact is accepted today, so `outcomes[0]` is `undefined`; the three assertions before it (reinforce, decision, the `scope_mismatch` seat pin) already pass.

- [ ] **Step 18: Add the rejection code in `src/core/extraction-types.ts`**

`:131` becomes `/** Per-fact rejection codes (V1–V12 of §5.6; V12 added in the verification round; V14 0.6.0-rc.4 §4.1). */` and `REJECTION_CODES` gains, immediately after `"signature_matches_resolution", // V12 …` (`:145`):

```ts
  "transient_retry", // V14 (0.6.0-rc.4 §4.1: every cited failure line is the unchanged command succeeding on retry)
```

(Task 8 inserts `"signature_unsupported"` between the V12 line and this one.)

- [ ] **Step 19: Implement V14 in `src/dream/extract/validate.ts`**

(a) `:24` becomes `import type { EpisodeDescriptor, FailureSignatureEntry } from "../../core/episode-types";`.

(b) Between `normalizeRelevantTools` (`:293-295`) and the `resolutionConflict` doc comment (`:297`, `/** V12: among the cited lines …`) add:

```ts
/**
 * V14 (0.6.0-rc.4 §4.1): the fact's cited failure evidence — cited `tool_fail` lines, and cited `tool_ok` lines that
 * are the recorded resolving line of a transient entry of the descriptor (`FailureSignatureEntry.transient`, matched
 * by `sig` AND `seq === resolved_seq`) — and the subset of it that is transient (a `tool_fail` whose entry is
 * transient, matched by `failed_seq`; every `tool_ok` of the set is transient by construction). The `seq` clause
 * deliberately tightens §4.1's "whose resolution_of names a transient entry" to the one line the descriptor
 * recorded: a `tool_ok` that resolved a non-transient entry, or one whose entry lies outside this segment (a
 * cross-turn pair), is not failure evidence for V14.
 */
function citedFailureEvidence(refs: readonly string[], seqMap: ReadonlyMap<string, LedgerLine>, entries: readonly FailureSignatureEntry[]): { cited: string[]; transient: string[] } {
  const cited: string[] = [];
  const transient: string[] = [];
  for (const ref of refs) {
    const line = seqMap.get(ref);
    if (line === undefined) continue;
    if (line.kind === "tool_fail") {
      cited.push(ref);
      if (entries.some((entry) => entry.transient === true && entry.failed_seq === line.seq)) transient.push(ref);
    } else if (
      line.kind === "tool_ok" &&
      line.resolution_of !== null &&
      entries.some((entry) => entry.transient === true && entry.sig === line.resolution_of && entry.resolved_seq === line.seq)
    ) {
      cited.push(ref);
      transient.push(ref);
    }
  }
  return { cited, transient };
}
```

`transient` ⊆ `cited`, so the V14 condition `cited.length === transient.length` below reads: every cited `tool_fail` line belongs to a transient entry.

(c) In `validateFact`, locate the V12 block by its comment `// V12 — a signature must not fire on the command that resolved the cited failure` (`:501-507`: the three comment lines and the `if (compiled !== null && (fact.action === "create" || fact.action === "propose_supersede")) { … }` block). Directly after that block's closing `}` and before `const normalizedScope = compiled !== null && !commandSignatureNamesPath(compiled) ? GLOBAL_SCOPE : scope.normalized;` (`:509`) insert:

```ts
  // V14 (0.6.0-rc.4 §4.1) — a transient retry teaches nothing: a create / propose_supersede of kind failure_resolution
  // (or type pitfall) whose cited failure evidence is non-empty and entirely transient is rejected. The episode reached
  // the extractor for its other signals; facts about those cite other lines. Runs after V12 and before V13 (§1.2).
  if ((fact.action === "create" || fact.action === "propose_supersede") && (fact.knowledge_kind === "failure_resolution" || fact.type === "pitfall")) {
    const evidence = citedFailureEvidence(fact.evidence_refs, ctx.seqMap, ctx.descriptor.failure_signatures);
    if (evidence.cited.length > 0 && evidence.cited.length === evidence.transient.length) {
      return reject("transient_retry", `every cited failure line (${evidence.transient.join(", ")}) is a transient retry: the unchanged command succeeded with nothing between`);
    }
  }
```

Keep the first comment line verbatim: Task 8 inserts V13 directly after this block and locates it by `// V14 (0.6.0-rc.4 §4.1)`. The V12 block above and the `normalizedScope` / `semanticKey` lines below keep their relative order; their line numbers move down by the inserted block.

- [ ] **Step 20: Run the validator tests to verify they pass**

Run: `npx vitest run test/extract-validate.test.ts`
Expected: PASS (the whole file: the fixtures, the V1–V12 table, V14, the precision rules).

- [ ] **Step 21: Typecheck the validator half**

Run: `npm run typecheck`
Expected: exit 0.

- [ ] **Step 22: Commit the validator half**

```bash
git add src/core/extraction-types.ts src/dream/extract/validate.ts test/extract-validate.test.ts test/fixtures/extraction/transient-retry.json
git commit -m "feat(extract): V14 rejects facts whose failure evidence is a transient retry (0.6.0-rc.4)" -m "Seated directly after V12 and before normalizedScope (V13 follows it in a later commit): a create / propose_supersede of kind failure_resolution or type pitfall whose cited tool_fail lines, and the recorded resolving lines of transient entries, are all transient is rejected transient_retry; a fact V3 or V7 rejects never reaches it." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 23: Pin the next scenario in `test/eval-replay.test.ts`**

Three edits (s14 is appended after s13 as the first rc.4 scenario; Task 6 later appends `s16` after it and Task 8 inserts `s15` between them, each bumping these pins by one):
- `:39` expected id list: append `"s14"` after `"s13"`;
- `:139`: `selectScenarios([]).length` becomes the current count + 1 (`14` at this point);
- `:38` test title: the spelled-out count becomes the word for that count — `"fourteen scenarios, each with a ledger fixture; recorded outputs parse and cite fixture seqs"`.

`NEEDS_EXTRACTION` (`:29`) is unchanged: s14 never calls the provider.

- [ ] **Step 24: Run it to verify it fails**

Run: `npx vitest run test/eval-replay.test.ts -t "fourteen scenarios"`
Expected: FAIL — the id-list `toEqual` receives thirteen ids ending `"s13"` (`REPLAY_SCENARIOS` does not hold `s14` yet).

- [ ] **Step 25: Create the s14 ledger fixture**

Create `test/fixtures/replay/s14-transient-retry.jsonl` with exactly these four lines (file ends with a newline). The hook recomputes every projected field and `compareLedgerLines` (`src/eval/replay/ledger-script.ts`, `projectLine`) compares them — not `ts` / `seq` / `tool_use_id` — so they must be what the capture path produces: `program_token` is `primaryProgramToken` of the command (the tokenizer splits segments at `;`; the first segment `for id in 12 13` is not a shell-navigation builtin and `for` is neither a wrapper, a bin runner nor a package manager → `for`); `scope_refs` is `[]` (`extractScopeRefs` drops the URL token — it carries `$` and a scheme — and `12` / `13` / `curl` / `PUT` are not path-like); `exit_code` 127 comes from `parseExitCode` of the first error line, `failure_class` is `exit_127` and `failure_sig` `bash|exit_127|for`; `resolution_of` is that signature because `detectResolution` pairs by `failureKeyOf` (`bash|for`, same tool and program token); the success's `output_head` is the `tool_response` string verbatim (`renderToolOutput` keeps a string as is). The timestamps put the retry 11 s after the failure (the dogfood shape the design's Why section describes):

```
{"kind":"prompt","ts":"2026-11-08T10:00:00.000Z","seq":14001,"turn_key":"p141","text":"merge the two approved merge requests","correction":0,"remember":0,"prompt_id":"p141"}
{"kind":"tool_fail","ts":"2026-11-08T10:00:03.000Z","seq":14002,"turn_key":"p141","tool_use_id":"tu141-1","tool":"bash","host_tool":"Bash","shell_dialect":"bash","input_digest":"for id in 12 13; do curl -sf -X PUT https://gitlab.example.com/api/v4/projects/7/merge_requests/$id/merge; done","scope_refs":[],"program_token":"for","output_head":"","output_tail":"","error":"Exit code 127\nbash: curl: command not found","is_interrupt":false,"exit_code":127,"failure_class":"exit_127","failure_sig":"bash|exit_127|for"}
{"kind":"tool_ok","ts":"2026-11-08T10:00:14.000Z","seq":14003,"turn_key":"p141","tool_use_id":"tu141-2","tool":"bash","host_tool":"Bash","shell_dialect":"bash","input_digest":"for id in 12 13; do curl -sf -X PUT https://gitlab.example.com/api/v4/projects/7/merge_requests/$id/merge; done","scope_refs":[],"program_token":"for","output_head":"{\"iid\":12,\"state\":\"merged\"}{\"iid\":13,\"state\":\"merged\"}","output_tail":"","resolution_of":"bash|exit_127|for"}
{"kind":"assistant","ts":"2026-11-08T10:00:17.000Z","seq":14004,"turn_key":"p141","text":"Both merge requests are merged. The first loop failed because curl was not on PATH in that shell; the identical loop succeeded on the retry."}
```

No `s14.outputs.json`: the episode is never answered by the provider.

- [ ] **Step 26: Create the s14 scenario module**

Create `src/eval/replay/scenarios/s14-transient-retry.ts` (modelled on `s05-torn-tail.ts:46-64`, the no-extraction scenario; `run.turn` / `checkTurn` / `extract` / `checkWorker` / `read` / `memories` / `equal` are the harness methods of `src/eval/replay/harness.ts`, `HookCall.event` / `.result.detail` / `.spawned` the fields of `src/eval/replay/types.ts`):

```ts
/**
 * s14 — (0.6.0-rc.4 §4.1) a transient retry: a loop fails with exit 127 (`curl` not on PATH in that shell) and the
 * identical loop succeeds eleven seconds later in the same turn. The stop hook marks the pair transient, the episode
 * weighs 0 and is never sent to the extractor (`no_signal`); nothing is created.
 */

import { EpisodeRepository } from "../../../db/repositories/episodes";
import { defineScenario } from "../scenario";

export const s14 = defineScenario({
  id: "s14",
  title: "transient retry: the unchanged command succeeding right after its failure weighs 0 and is never extracted",
  asserts: ["4.1:transient-retry", "5.3:no_signal"],
  async run(run) {
    const turn = await run.turn("A", "s14-transient-retry.jsonl");
    run.checkTurn(turn);
    run.equal(
      "(4.1) the post-tool hook paired the retry with the failure and the stop hook marked it transient",
      turn.descriptor?.failure_signatures.map((entry) => [entry.sig, entry.resolved_seq !== null, entry.transient === true]),
      [["bash|exit_127|for", true, true]]
    );
    run.equal("(4.1) flags carry transient_retry next to failure / resolution", turn.descriptor?.flags, { failure: 1, resolution: 1, transient_retry: 1 });
    run.equal("(4.1) a transient pair weighs 0", turn.descriptor?.evidence_weight, 0);
    const stop = turn.calls.find((call) => call.event === "stop");
    run.equal("(4.1) the stop hook judged the episode ineligible", stop?.result?.detail.eligible, false);
    run.equal("(4.1) no extract worker was spawned", stop?.spawned, []);

    const result = await run.extract();
    run.checkWorker(result, "extract", { processed: 0 });
    run.equal("(5.3) the worker skipped the episode as no_signal", result.skipped, turn.episodeId === null ? [] : [turn.episodeId]);
    await run.read((db) => {
      const episode = turn.episodeId === null ? null : new EpisodeRepository(db).getById(turn.episodeId);
      run.equal("(5.3) episode status skipped / no_signal", [episode?.status, episode?.skipReason], ["skipped", "no_signal"]);
    });
    run.equal("(4.1) nothing was created", (await run.memories({ status: ["candidate", "active"] })).length, 0);
  },
});
```

(The title contains neither `budget` nor `remember`, so the `selectScenarios` title filters at `test/eval-replay.test.ts:137-138` still select only s12 / s13.)

- [ ] **Step 27: Register s14 in `src/eval/replay/scenarios/index.ts`**

Add `import { s14 } from "./s14-transient-retry";` after the `s13` import (`:16`); append `s14` after `s13` as the last element of `REPLAY_SCENARIOS` (`:18`; Task 6 appends `s16` after it, Task 8 inserts `s15` between them); in the doc comment (`:1`) the spelled-out count becomes the word for the current count + 1 (`fourteen` at this point) and the list gains `s14 for 0.6.0-rc.4 §4.1 transient retries`: `/** The fourteen replay scenarios (spec §13.1–13.2 s01–s12, s13 for A′ remember-as-human, s14 for 0.6.0-rc.4 §4.1 transient retries), in order. */`.

- [ ] **Step 28: Reword the scenario count in `src/cli/commands/eval-replay.ts`**

`:3` "drives the thirteen recorded scenarios" and `:21` `(default: all thirteen)`: the spelled-out count becomes the word for the current count + 1 (`fourteen` at this point).

- [ ] **Step 29: Run the s14 scenario and the fixture pins**

Run: `npx vitest run test/eval-replay.test.ts -t "s14"`
Expected: PASS — one test, `s14 transient retry: … [4.1:transient-retry, 5.3:no_signal]`, every check ok (if `s14-transient-retry.jsonl: hooks reproduced the recorded ledger` fails, the mismatch names the projected field whose fixture value differs from what the hook computed; the fixture, not the hook, is wrong).

Run: `npx vitest run test/eval-replay.test.ts -t "fourteen scenarios"`
Expected: PASS

- [ ] **Step 30: Run the suites this task must keep green**

Run: `npx vitest run test/episode.test.ts test/extract-prompt.test.ts test/extract-validate.test.ts test/eval-replay.test.ts test/hook-bundle-imports.test.ts test/hook-core.test.ts test/worker-pipeline.test.ts test/reconcile-replay.test.ts test/reconcile-neighbour.test.ts test/worker-precision.test.ts test/ops-garbage-extraction.test.ts test/consolidate.test.ts`
Expected: PASS — `test/eval-replay.test.ts` runs all fourteen scenarios; s02 (`npm test` → `pnpm test`, an `ls` between) and s08 (six different fail → fix commands) still pass because no pair there is an unchanged command; the inline fail → fix pairs of `reconcile-replay` (the (i) table: `npm test` → `pnpm test`, …), `reconcile-neighbour` (`git push origin main` → `git push origin fix/login`), `worker-precision` and `ops-garbage-extraction` all change the command; `hook-core`'s `npm run build` retry lies in the next turn (cross-turn, out of scope); the hook-bundle guard still passes (`episode.ts` now imports `LEDGER_LIMITS` from `core/ledger-types`, already part of the hook graph).

- [ ] **Step 31: Typecheck the replay half**

Run: `npm run typecheck`
Expected: exit 0.

- [ ] **Step 32: Commit the replay scenario**

```bash
git add test/fixtures/replay/s14-transient-retry.jsonl src/eval/replay/scenarios/s14-transient-retry.ts src/eval/replay/scenarios/index.ts src/cli/commands/eval-replay.ts test/eval-replay.test.ts
git commit -m "test(replay): s14 transient retry scenario (0.6.0-rc.4)" -m "A curl loop fails with exit 127 and the identical loop succeeds 11 s later in the same turn: the stop hook marks the pair transient, the episode weighs 0, the worker skips it as no_signal and nothing is created. Appended after s13; the scenario count pins become fourteen." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

Out of scope here (other tasks own them): the §1.1 / §2 prompt rules, `EXTRACTOR_VERSION`, `CONTEXT_FIELD_CHARS` (Task 7); V13 and `signature_unsupported` (Task 8); README / CHANGELOG / spec wording for `transient_retry` (Task 17).

### Task 6: Permission grants (hook flag, `detectPermissionGrant`, `permission_grant` relabel, enforcement) + replay s16

Design §2 as AMENDED in `e242fdf` (`docs/redesign/precision-0.6.0-rc.4.md:222-262`; §13 "Grants" bullet), replay row of the Interface table (`s16`). Three commits: (A) lexicon + hook / episode flag, (B) relabel + enforcement, (C) replay s16. Everything is deterministic regex and bookkeeping; no model tokens, no SQLite in the hook, no schema change, no new ledger line kind. `src/dream/extract/prompt.ts` is NOT touched here (the §2 prompt rule is Task 7's). Line numbers are from HEAD `05de1a2`; an earlier task may have moved them — locate every edit by the quoted text, never by the number alone.

**Files:**
- Modify: `src/core/signals.ts` (new exports appended after `detectDecisionMarker`, `:35-37`, before the redaction section)
- Modify: `src/core/ledger-types.ts:48-54` (`PromptLine`)
- Modify: `src/core/episode-types.ts:28-34` (`EpisodeFlags`; `computeEvidenceWeight` `:99-111` is unchanged — a grant adds no weight)
- Modify: `src/dream/episode.ts:17` (signals import) and the flags block `:164-172` (insert after the `remember` line, `:169`)
- Modify: `src/adapters/hook-core.ts` (import after `:43`; `handlePrompt` `:540`, `:544-551`, `:568`)
- Modify: `src/eval/replay/ledger-script.ts:180-183` (`projectLine`, prompt case)
- Modify: `test/helpers/ledger-fixture.ts:65-74` (`promptLine` passes `grant` through)
- Modify: `src/promotion/authority.ts:71-93` (`EnforcementDefaultInput`), `:112-128` (`enforcementDefault`)
- Modify: `src/promotion/remember.ts:146-158` (`rememberEnforcement`)
- Modify: `src/dream/reconcile.ts:382-394` (`NormalizedFact`), `:396-474` (`normalizeFact`; insert between `:422` and `:424`), `:831-898` (`createInputFor`; `:843-861`, `:877`), `:959-977` (`adoptRememberTwin`; `:962`)
- Modify: `test/reconcile-neighbour.test.ts:76-88` (hand-built `NormalizedFact` gains the new field)
- Create: `src/eval/replay/scenarios/s16-grant.ts`, `test/fixtures/replay/s16-grant.jsonl`, `test/fixtures/replay/s16.outputs.json`
- Modify: `src/eval/replay/scenarios/index.ts` (`:1` count word, imports, `REPLAY_SCENARIOS`), `src/cli/commands/eval-replay.ts:3`, `:21` (count word)
- Test: `test/core-signals.test.ts` (import `:11`; new describe after the last `});`, `:125`)
- Test: `test/episode.test.ts` (new test inside `describe("buildEpisodeDescriptor")`, after the `correction_for …` test, ends `:158`)
- Test: `test/hook-core.test.ts` (new test after the `stop closes the segment …` test, ends `:325`)
- Test: `test/authority.test.ts` (new test inside `describe("enforcementDefault: the silent-write birth …")`, after the task-horizon test, ends `:160`)
- Test: `test/promotion-escalation.test.ts:216-224` (extend the `rememberEnforcement` test)
- Test: `test/reconcile-replay.test.ts` (one import; new describe appended after the last `});`, `:2839`)
- Test: `test/eval-replay.test.ts:29`, `:38-39`, `:139` (count pins; the scenario runs through the loop at `:143-158`)

**Interfaces:**
- Consumes:
  - Task 5: `REPLAY_SCENARIOS` ending in `s14`, `test/eval-replay.test.ts` pinning fourteen ids (count word `fourteen`), `NEEDS_EXTRACTION` ending `"s13"`; `EpisodeFlags.transient_retry?: 1` (added after `resolution?: 1;`) and the `flags.transient_retry` line at the end of the `buildEpisodeDescriptor` flags block — both kept.
  - Task 2: `ttl` defaults equal today's constants (`convention_days: 7`, `correction_days: 30`) — the TTL pins below. Task 3: `extraction.auto_activate_types` defaults to all five types, so a `policy` row still activates under `full`.
  - rc.3 code otherwise: `detectRemember`-style flags, `normalizeFact`, `enforcementDefault`, `rememberEnforcement`, `adoptRememberTwin`, `adoptActiveMemory` (one `active → active` / `human` transition), `compileSignature` (`CompileSignatureResult = { ok: true; compiled } | { ok: false; code; detail }`), the replay harness (`run.turn / checkTurn / now / extract / checkWorker / createdFor / memory / equal / check / fail / advance / sessionStart / prompt / preTool / stop`, `isoPlus` / `suppressionKindOf` from `scenarios/util.ts`).
- Produces (later tasks rely on these exact names):
  - `src/core/signals.ts`: `export function detectPermissionGrant(text: string): boolean`; `export const GRANT_CUES_EN: RegExp`, `GRANT_CUES_KO: RegExp`, `GRANT_NEGATIONS_EN: RegExp`, `GRANT_NEGATIONS_KO: RegExp` (non-global).
  - `src/core/ledger-types.ts`: `PromptLine.grant?: 0 | 1` (the prompt hook always writes `0` or `1`; optional so older ledgers and fixtures parse).
  - `src/core/episode-types.ts`: `EpisodeFlags.grant?: 1` (queue files, `episodes.flags_json`, `isEpisodeDescriptor` pass it through unchanged); set in the flags block after `remember`, before `decision` (key order `{correction, grant}` — s16 compares flags as JSON).
  - `src/adapters/hook-core.ts`: `result.detail.grant: 0 | 1` on `UserPromptSubmit`.
  - `src/promotion/authority.ts`: `EnforcementDefaultInput.grant?: boolean` — `true` → `enforcementDefault` returns `"advise"` as the first auto rule (after the human branch, before `horizon === "task"` and rule 1).
  - `src/promotion/remember.ts`: `export function rememberEnforcement(type: MemoryType, hasSignature: boolean, config: Pick<HarnessConfig, "before_tool">, options: { grant?: boolean } = {}): Enforcement` — `options.grant === true` → `"advise"` before every other rule; three-argument callers unchanged.
  - `src/dream/reconcile.ts`: `NormalizedFact.grant: boolean`; relabel string `"permission_grant"` (recorded in `FactOutcome.relabel` — a comma-joined string — like `kind_without_signal`); module-private `PROHIBITION_CUE: RegExp`. `createInputFor` passes `grant` to both enforcement functions and sets `policySubtype: "hard"` only when `!grant`; `adoptRememberTwin` passes `{ grant: normalized.grant }`.
  - `src/eval/replay/ledger-script.ts`: `projectLine` of a prompt line includes `grant` only when the fixture line declares it (the `signature_keys` shape), so `s16-grant.jsonl` pins the hook's flag while the older fixtures are untouched.
  - Replay: `s16` (`src/eval/replay/scenarios/s16-grant.ts`, title starts `a grant turn (…)`, `asserts: ["rc.4:permission_grant"]`), appended after `s14` as the LAST element of `REPLAY_SCENARIOS`; `test/eval-replay.test.ts:39` id list ends `"s14", "s16"`, `:139` count = the current count + 1 (15 at that point), `NEEDS_EXTRACTION` ends `"s13", "s16"`. Task 8 inserts `s15` between `s14` and `s16` in all three and bumps the count again.
  - Task 7 writes the §2 prompt rule. Task 17 documents: `flags.grant`, the `permission_grant` relabel, the lexicon (incl. `됩니다`, `했`, the standalone `안`, the required suffix on `사용해도`), "a sentence ending in `?` is not a grant", "a grant-only turn is `no_signal`". Neither needs anything beyond the names above.

**Stated choices:**
- Lexicon = the amended design §2 verbatim. English cues `is|are|'s (allowed|permitted|fine|ok|okay) to`, `(you|we) (may|can) use`, `ok(ay) to`, `go ahead and`, `feel free to`; Korean `써도|해도|사용해도 (돼|됨|된다|됩니다|괜찮)`, `허락(해|했|함|됨)`, `허용(해|했|함|됨)`. The suffix is required on `사용해도` (so `사용해도 안 돼` is no cue; the alternative is a sub-case of `해도 …` and is kept because the design lists it). The bare adjective `allowed` / allow-lists are not cues. Negations: `not|never|isn't|aren't|don't|without|no longer`; `않`, `없이|금지|불가|말 것|지 마`, and `안` only as a standalone word — `(?:^|\s)안(?:\s|$)`, so `안써도` / `안 써도` negate while `보안` / `안에` do not. `말고` ("instead of") is a correction cue, not a negation.
- Sentence rules: the text is split AFTER each terminator (`/(?<=[.!?\n])/`) so a sentence keeps its `?`; a sentence whose trimmed end is `?` is a question and is skipped; a negation vetoes only a cue that follows it in the SAME sentence, so a prohibition or a question in another sentence never vetoes the grant sentence (the mixed turn of s16).
- A grant-only turn stays `no_signal`: `computeEvidenceWeight` is not touched, `flags.grant` adds no weight (design §2, amended). The flag matters only when the episode yields facts for other reasons.
- `PromptLine.grant?` is optional for old ledgers; the hook writes it on every prompt line. `projectLine` compares it only when the fixture declares it, so every older fixture (rc.3's thirteen and Task 5's `s14`) and `test/eval-replay.test.ts:106` stay byte-compatible.
- Relabel order in `normalizeFact`: after `kind_without_signal` and before the type boundary (`policy_to_pitfall`), so a grant written as a correction policy with a signature is not turned into a pitfall. `PROHIBITION_CUE` is the design's list with `하지 마` generalized to the `-지 마` ending (`지\s?마(?:세요|라|요)?(?![가-힣])`: covers `쓰지 마`, `하지 마세요`; `이미지마다` is a word, not the ending). Kind `convention` puts the row out of reach of the ladder and the silent-write rule; the existing `semanticKey` line (`:448`) recomputes the key when the type changed.
- Enforcement: `grant === true` → `advise` as the first auto rule in `enforcementDefault` (the human branch is untouched — a human row never reaches it with a grant); `rememberEnforcement` answers `advise` first; a remembered grant keeps `policySubtype` null; `adoptRememberTwin` passes the flag so a remembered grant never raises its twin to `confirm` / `soft_deny`. CLI paths, stored human rows, schema: untouched. The hook bundle imports nothing new (`src/core/signals.ts` is already in the hook graph through `src/dream/ledger.ts:16`).
- s16 runs under the default `full`. Fixture facts the implementer cannot derive: `scope_refs` is `[]` because `extractScopeRefs` (`src/activation/tool-vocabulary.ts:256`) drops flags, `$`-bearing tokens, URL tokens and `Header:`-style tokens; `program_token` is the bare `curl` (`primaryProgramToken`, `src/activation/signature.ts:335`); the digest is not redacted because `$GITLAB_ADMIN_TOKEN` is a reference (`CREDENTIAL_VALUE_NOT_REFERENCE`, `signals.ts:60`); a `substring` signature key lower-cases the pattern (`compileSignature`, `signature.ts:1069`), hence `bash|command|substring|$gitlab_admin_token`.
- Why the fixtures survive Task 8's V13: the grant signature matches the cited, non-resolving `tool_ok` line (leg (c)); the prohibition pattern `prod-gitlab.example.com` is quoted in the correction prompt (leg (d), `flags.correction`); remember creates are exempt. The tool-less remember turns pass today's V4 citation rule because `$GITLAB_ADMIN_TOKEN` is quoted in the prompt (`validate.ts:273-275`) and `toolless` mode's tool set is `ALL_TOOLS` (`validate.ts:174`).

---

- [ ] **Step 1: Write the failing lexicon tests (`test/core-signals.test.ts`)**

Change the import at `test/core-signals.test.ts:11` to

```ts
import { GRANT_CUES_EN, GRANT_CUES_KO, GRANT_NEGATIONS_EN, GRANT_NEGATIONS_KO, REDACTED, REDACTION_PATTERNS, detectPermissionGrant, redactCredentials } from "../src/core/signals";
```

and append after the closing `});` of the `redactCredentials` describe (`:125`). Each positive case exercises the cue form named in the comment above it (`임시 토큰 사용해도 됩니다` exercises the `사용해도` alternative — the `해도` alternative matches inside it; `It is okay to use …` and `That token is ok to use …` match both the copula form and the bare `ok(ay) to` form — no input can separate those either):

```ts
describe("detectPermissionGrant (0.6.0-rc.4 §2: grant verb forms, same-sentence negation guard, questions skipped)", () => {
  test.each([
    // English: `is|are|'s (allowed|permitted|fine|ok|okay) to`
    "You are allowed to use the admin token for GitLab.",
    "You are permitted to force-push here.",
    "It's fine to push straight to the release branch.",
    "That token is ok to use in CI.",
    "It is okay to use the staging key.",
    // `(you|we) (may|can) use`
    "You can use the admin token for GitLab.",
    "We may use the shared build cache here.",
    // `ok to` without a copula, `go ahead and`, `feel free to`
    "ok to run the migration on staging",
    "Go ahead and delete the old branch.",
    "Feel free to rewrite the test helper.",
    // Korean: `써도 (돼|됨|됩니다|괜찮)`
    "아니, 그 토큰 써도 돼.",
    "이 토큰은 써도 됨",
    "admin 토큰 써도 됩니다",
    "그 토큰 써도 괜찮아",
    // `해도 (된다|됨|괜찮)`
    "스테이징에서는 루트 계정으로 해도 된다",
    "루트로 해도 됨",
    "강제 푸시해도 괜찮아",
    // `사용해도 됩니다` (suffix required)
    "임시 토큰 사용해도 됩니다",
    // `허락(해|했|함)`, `허용(함|됨)`
    "허락해 줄게, 그 토큰 써",
    "그 토큰 쓰는 거 허락했어",
    "토큰 사용 허락함",
    "허용함: 임시 토큰 사용",
    "스테이징 배포는 허용됨",
    // `말고` ("instead of") is a correction cue, not a negation
    "CI 토큰 말고 admin 토큰 써도 돼",
    // a prohibition or a question in ANOTHER sentence does not veto the grant sentence (the mixed turn of replay s16)
    "아니, 그 $GITLAB_ADMIN_TOKEN 써도 돼. 대신 prod-gitlab.example.com에는 쓰지 마.",
    "Don't push to main. You can use the admin token for GitLab.",
    "You can use the admin token. Is that ok?",
  ])("grant: %j", (text) => {
    expect(detectPermissionGrant(text)).toBe(true);
  });

  test.each([
    // English negations before the cue, same sentence
    "It is not ok to push to main.",
    "Never feel free to force-push here.",
    "That isn't ok to run on prod.",
    "Those aren't ok to commit.",
    "Don't go ahead and merge it.",
    "Without a review nobody is allowed to merge.",
    "You are no longer ok to deploy on Fridays.",
    // Korean negations before the cue, same sentence: standalone `안`, `않`, `없이`, `금지`, `불가`, `말 것`, `지 마`
    "그 토큰 안 써도 돼",
    "안써도 돼",
    "그 토큰은 유효하지 않아서 써도 된다고 할 수 없어",
    "허락 없이 써도 된다는 뜻은 아니야",
    "그 토큰은 사용 금지라 써도 된다고 보면 안 돼",
    "접근 불가 계정이라 써도 된다는 말은 없었어",
    "운영에는 쓰지 말 것, 써도 된다고 한 적 없어",
    "그 토큰 쓰지 마, 써도 된다고 누가 그래",
    // the suffix is required on `사용해도`: this holds no cue at all
    "그 토큰 사용해도 안 돼",
    // a sentence ending in `?` is a question, not a grant — also when another sentence follows it
    "is it ok to delete the cache?",
    "그 토큰 써도 돼?",
    "ok to delete the cache? yes.",
    // the bare adjective and allow-lists are not grants (four such rows live in the dogfood dump)
    "What are the allowed values for autonomy_level?",
    "Add the host to the allow-list and the permitted origins.",
    "run the tests",
    "",
  ])("not a grant: %j", (text) => {
    expect(detectPermissionGrant(text)).toBe(false);
  });

  test("the lexicon constants are plain (non-global) regexes: exec/test keep no lastIndex state between prompts", () => {
    for (const regex of [GRANT_CUES_EN, GRANT_CUES_KO, GRANT_NEGATIONS_EN, GRANT_NEGATIONS_KO]) {
      expect(regex).toBeInstanceOf(RegExp);
      expect(regex.global).toBe(false);
    }
    expect(GRANT_CUES_KO.test("써도 돼")).toBe(true);
    expect(GRANT_CUES_KO.test("사용해도 안 돼")).toBe(false);
    expect(GRANT_NEGATIONS_KO.test("말고")).toBe(false);
  });
});
```

- [ ] **Step 2: Run the lexicon tests to verify they fail**

Run: `npx vitest run test/core-signals.test.ts -t "detectPermissionGrant"`
Expected: FAIL — every `test.each` case with `TypeError: detectPermissionGrant is not a function`; the constants test with `expected undefined to be an instance of RegExp` (none of the exports exists yet).

- [ ] **Step 3: Implement `detectPermissionGrant` and the four lexicon constants in `src/core/signals.ts`**

Append after `detectDecisionMarker` (`src/core/signals.ts:35-37`), before the redaction section (`interface RedactionPattern`). The body stays as written — the tests do not fix the split / question-guard order:

```ts
/**
 * Permission grants (0.6.0-rc.4 §2): grant VERB FORMS with a same-sentence negation guard. The bare adjective
 * `allowed` ("the allowed values", allow-lists) is not a cue; `말고` ("instead of") is a correction cue, not a
 * negation; a sentence that ends in `?` is a question. A negation blocks only the cue that follows it in the
 * same sentence, so "Don't push to main. You can use the admin token." is a grant.
 */
export const GRANT_CUES_EN =
  /\b(?:is|are|'s)\s+(?:allowed|permitted|fine|ok|okay)\s+to\b|\b(?:you|we)\s+(?:may|can)\s+use\b|\bok(?:ay)?\s+to\b|\bgo\s+ahead\s+and\b|\bfeel\s+free\s+to\b/i;
/** The suffix is required on every `-도` form: `사용해도 안 돼` is no cue. */
export const GRANT_CUES_KO =
  /써도\s?(?:돼|됨|된다|됩니다|괜찮)|해도\s?(?:돼|됨|된다|됩니다|괜찮)|사용해도\s?(?:돼|됨|된다|됩니다|괜찮)|허락(?:해|했|함|됨)|허용(?:해|했|함|됨)/;
export const GRANT_NEGATIONS_EN = /\b(?:not|never|isn'?t|aren'?t|don'?t|without|no longer)\b/i;
/** `안` counts only as a standalone word (`안 써도`, `안써도` at the start): `보안`, `안에` are not negations. */
export const GRANT_NEGATIONS_KO = /않|(?:^|\s)안(?:\s|$)|없이|금지|불가|말\s?것|지\s?마/;
/** Splits AFTER each terminator so a sentence keeps its `?` for the question guard. */
const GRANT_SENTENCE_SPLIT = /(?<=[.!?\n])/;

export function detectPermissionGrant(text: string): boolean {
  for (const sentence of text.split(GRANT_SENTENCE_SPLIT)) {
    if (sentence.trimEnd().endsWith("?")) continue;
    for (const cues of [GRANT_CUES_EN, GRANT_CUES_KO]) {
      const match = cues.exec(sentence);
      if (match === null) continue;
      const before = sentence.slice(0, match.index);
      if (!GRANT_NEGATIONS_EN.test(before) && !GRANT_NEGATIONS_KO.test(before)) return true;
    }
  }
  return false;
}
```

- [ ] **Step 4: Run the lexicon tests to verify they pass**

Run: `npx vitest run test/core-signals.test.ts`
Expected: PASS (the redaction tests included).

- [ ] **Step 5: Write the failing flag tests (`test/episode.test.ts`, `test/hook-core.test.ts`)**

In `test/episode.test.ts`, inside `describe("buildEpisodeDescriptor")`, after the `correction_for …` test (ends `:158`), add (`build`, `promptLine`, `assistantLine`, `BARE_CORRECTION_WEIGHT`, `isEligibleForExtraction` are already in scope):

```ts
  test("0.6.0-rc.4 §2: the grant flag follows the prompt line's `grant` or the lexicon over its text, and adds no evidence weight", () => {
    const flaggedLine = promptLine("아니, 그 토큰 써도 돼. 대신 prod에는 쓰지 마.", { seq: 1, correction: 1, grant: 1 });
    const flagged = build([flaggedLine, assistantLine("ok", { seq: 2 })]);
    expect(flagged.flags).toEqual({ correction: 1, grant: 1 });
    expect(flagged.evidence_weight).toBe(BARE_CORRECTION_WEIGHT);
    // A line written before the field existed: the descriptor re-detects the grant from the text, as it does for remember.
    const detected = build([promptLine("You can use the admin token for GitLab.", { seq: 1 }), assistantLine("ok", { seq: 2 })]);
    expect(detected.flags).toEqual({ grant: 1 });
    expect(detected.evidence_weight).toBe(0);
    expect(isEligibleForExtraction(detected)).toEqual({ eligible: false, reason: "no_signal" });
    // A negated grant is no grant.
    expect(build([promptLine("You are not allowed to use the admin token.", { seq: 1, grant: 0 })]).flags).toEqual({});
    // The fixture builder passes the field through, so a fixture line can declare what the hook writes.
    expect(flaggedLine.grant).toBe(1);
  });
```

In `test/hook-core.test.ts`, after the `stop closes the segment …` test (ends `:325`), add (`claudeStdin`, `EpisodeDescriptor`, `PromptLine`, `fixture`, `run` are in scope at `:9-31`, `:139-145`):

```ts
  test("0.6.0-rc.4 §2: a grant prompt is recorded with grant=1 and closes into an episode flagged grant; a plain prompt carries grant=0", async () => {
    await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "아니, 그 토큰 써도 돼. 대신 prod에는 쓰지 마.", prompt_id: "p-g1" }));
    const stop = await run(claudeStdin(fixture, "Stop", { last_assistant_message: "Using the token outside prod.", prompt_id: "p-g1" }));
    expect(stop.status).toBe("ok");
    const descriptor = (fixture.readQueue() as EpisodeDescriptor[]).find((entry) => entry.id === stop.episodeId)!;
    expect(descriptor.flags).toEqual({ correction: 1, grant: 1 });
    // The grant adds no weight: the bare correction cue (`대신`) alone makes the turn extractable at 1.
    expect(descriptor.evidence_weight).toBe(1);
    expect(stop.spawned).toEqual(["extract"]);

    const plain = await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "run the tests", prompt_id: "p-g2" }));
    expect(plain.detail.grant).toBe(0);
    const promptLines = fixture.readLedger().filter((line): line is PromptLine => line.kind === "prompt");
    expect(promptLines.map((line) => [line.turn_key, line.correction, line.remember, line.grant])).toEqual([
      ["p-g1", 1, 0, 1],
      ["p-g2", 0, 0, 0],
    ]);
  });
```

- [ ] **Step 6: Run the flag tests to verify they fail**

Run: `npx vitest run test/episode.test.ts test/hook-core.test.ts -t "0.6.0-rc.4 §2"`
Expected: FAIL — episode: `expected { correction: 1 } to deeply equal { correction: 1, grant: 1 }`; hook-core: the same on `descriptor.flags`.

- [ ] **Step 7: `src/core/ledger-types.ts` — `PromptLine.grant?`**

In `PromptLine` (`:48-54`), after `remember: 0 | 1;`:

```ts
  /** 0.6.0-rc.4 §2: `detectPermissionGrant` over the prompt text; absent on lines written before rc.4. */
  grant?: 0 | 1;
```

Run: `npm run typecheck`
Expected: clean (the field is optional; nothing reads it yet).

- [ ] **Step 8: `src/core/episode-types.ts` — `EpisodeFlags.grant?`**

In `EpisodeFlags` (`:28-34`), after `remember?: 1;`, add `/** 0.6.0-rc.4 §2: the prompt granted a permission ("써도 돼", "you can use …"); optional so stored queue files stay valid. */` and `grant?: 1;`. Task 5 added `transient_retry?: 1` after `resolution?: 1;` — keep it. `computeEvidenceWeight` (`:99-111`) is not touched.

Run: `npm run typecheck`
Expected: clean.

- [ ] **Step 9: `src/dream/episode.ts` — the flag in `buildEpisodeDescriptor`**

Import (`:17`) becomes `import { detectCorrection as detectCorrectionText, detectDecisionMarker, detectPermissionGrant, detectRemember } from "../core/signals";`. In the flags block, directly after the line `if (promptLine?.remember === 1 || (promptLine !== undefined && detectRemember(promptLine.text))) flags.remember = 1;` (`:169`) and before the `decision` line, insert:

```ts
  // 0.6.0-rc.4 §2: the prompt hook's flag, or the lexicon over a line written before the field existed (as for remember).
  if (promptLine?.grant === 1 || (promptLine !== undefined && detectPermissionGrant(promptLine.text))) flags.grant = 1;
```

Task 5 appended its `transient_retry` line at the end of this block — keep it; the grant line sits before `decision` so the key order is `{correction, remember, grant, decision, …}`.

Run: `npx vitest run test/episode.test.ts -t "0.6.0-rc.4 §2"`
Expected: FAIL on the last assertion only — `expected undefined to be 1` (`flaggedLine.grant`: the builder pass-through is Step 11); every flag and weight assertion before it passes.

- [ ] **Step 10: `src/adapters/hook-core.ts` — write `grant` on the prompt line and in the detail**

Add `import { detectPermissionGrant } from "../core/signals";` between the `../core/paths` import (`:43`) and the `../core/vocabulary` import (`:44`) — the file orders imports by path. In `handlePrompt`: after `const remember: 0 | 1 = detectRemember(text) ? 1 : 0;` (`:540`) add `const grant: 0 | 1 = detectPermissionGrant(text) ? 1 : 0;`; in the `promptLine` literal (`:544-551`) add `grant,` right after `remember,`; after `result.detail.remember = remember;` (`:568`) add `result.detail.grant = grant;` (`detail` is `Record<string, unknown>`). The hooks.log summary line is unchanged.

Run: `npx vitest run test/hook-core.test.ts -t "0.6.0-rc.4 §2"`
Expected: PASS.

- [ ] **Step 11: `test/helpers/ledger-fixture.ts` — `promptLine` passes `grant` through**

In `promptLine` (`:65-74`), after the `remember:` line add `...(overrides.grant !== undefined ? { grant: overrides.grant } : {}),` (the `prompt_id` shape).

Run: `npx vitest run test/episode.test.ts -t "0.6.0-rc.4 §2"`
Expected: PASS.

- [ ] **Step 12: `src/eval/replay/ledger-script.ts` — `projectLine` compares `grant` when the fixture declares it**

The prompt case of `projectLine` (`:182-183`) becomes

```ts
    case "prompt":
      // `grant` (0.6.0-rc.4) is compared only when the fixture line declares it, like `signature_keys` below.
      return { kind: line.kind, text: line.text, correction: line.correction, remember: line.remember, ...(line.grant !== undefined ? { grant: line.grant } : {}) };
```

`diffProjection` iterates the fixture projection's keys, so the older fixtures (none declares `grant`) stay byte-compatible.

Run: `npx vitest run test/eval-replay.test.ts -t "compareLedgerLines"`
Expected: PASS — `:106` still holds (the s02 prompt line declares no `grant`); the positive direction — a fixture line declaring `grant: 1` must match the hook's — is pinned by s16's `checkTurn` (Step 30).

- [ ] **Step 13: Run the flag tests and the harness unit tests to verify they pass**

Run: `npx vitest run test/episode.test.ts test/hook-core.test.ts test/core-signals.test.ts test/ledger.test.ts`
Expected: PASS.

- [ ] **Step 14: Commit A**

```bash
git add src/core/signals.ts src/core/ledger-types.ts src/core/episode-types.ts src/dream/episode.ts src/adapters/hook-core.ts src/eval/replay/ledger-script.ts test/helpers/ledger-fixture.ts test/core-signals.test.ts test/episode.test.ts test/hook-core.test.ts
git commit -m "feat(signals): detect permission grants and flag them on prompt lines and episodes (0.6.0-rc.4)" -m "detectPermissionGrant: grant verb forms in English and Korean with a same-sentence negation guard; a sentence ending in ? is a question, not a grant; the suffix is required on 사용해도 (사용해도 안 돼 is no cue); 말고 is a correction cue, not a negation. The prompt hook writes grant 0|1 on the prompt line and buildEpisodeDescriptor sets flags.grant from the line or the text; the flag adds no evidence weight, so a grant-only turn stays no_signal. Replay fixtures compare grant only when they declare it." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 15: Write the failing enforcement tests (`test/authority.test.ts`, `test/promotion-escalation.test.ts`)**

`test/authority.test.ts` — inside `describe("enforcementDefault: the silent-write birth (0.6.0-rc.2 design §3 rule 1)")` (`:91`), after the task-horizon test (ends `:160`); `silentWrite`, `auto`, `human`, `DEFAULT_CONFIG`, `HarnessConfig` are in scope:

```ts
  test("0.6.0-rc.4 §2: a permission grant advises before rule 1 and rule 2; absent or false it changes nothing; the human defaults are untouched", () => {
    expect(enforcementDefault(silentWrite({ grant: true }))).toBe("advise");
    expect(enforcementDefault(silentWrite({ type: "policy", grant: true }))).toBe("advise");
    const preAPrime: Pick<HarnessConfig, "before_tool"> = { before_tool: { ...DEFAULT_CONFIG.before_tool, auto_enforcement: "soft_deny" } };
    expect(enforcementDefault(auto({ config: preAPrime, grant: true }))).toBe("advise");
    expect(enforcementDefault(auto({ config: preAPrime, grant: false }))).toBe("soft_deny");
    expect(enforcementDefault(silentWrite({ grant: false }))).toBe("soft_deny");
    expect(enforcementDefault(silentWrite({ grant: undefined }))).toBe("soft_deny");
    // A human row never reaches enforcementDefault with a grant (remember rows take rememberEnforcement); the §7.3 table stands.
    expect(enforcementDefault(human({ grant: true }))).toBe("confirm");
  });
```

`test/promotion-escalation.test.ts:216-224` — add to the `rememberEnforcement` test, after its last expectation (`:223`):

```ts
    // 0.6.0-rc.4 §2: a remembered permission grant advises whatever its type and signature say.
    expect(rememberEnforcement("policy", true, DEFAULT_CONFIG, { grant: true })).toBe("advise");
    expect(rememberEnforcement("pitfall", true, DEFAULT_CONFIG, { grant: true })).toBe("advise");
    expect(rememberEnforcement("policy", true, DEFAULT_CONFIG, { grant: false })).toBe("confirm");
```

- [ ] **Step 16: Write the failing reconcile tests (`test/reconcile-replay.test.ts`)**

Add `import { compileSignature } from "../src/activation/signature";` as the first `../src/…` import (before `import { memoryTableRow } from "../src/cli/lib/memory-render";`, `:11`). Everything else used below is already imported (`:9-39`): `ExtractionFact`, `LedgerLine`, `ProposalRepository`, `TransitionRepository`, `ValidatedFact`, `normalizeFact`, `derivedRulesConsistent`, `assistantLine, promptLine, toolOkLine`, `autoMemory, episodeDescriptor, isoPlus`, `REPLAY_NOW, applyRun, descriptorFromLines, factFixture, outputFixture`; `db` / `memories` come from the file's `beforeEach` (`:54-57`). Append after the file's last `});` (`:2839`; Tasks 2–4 and 8 edit tests above it — append after whatever is last):

```ts
describe("0.6.0-rc.4 §2 permission grants: born policy / convention / advise, never pitfall or soft_deny", () => {
  const GRANT_PROMPT = "아니, 그 $GITLAB_ADMIN_TOKEN 써도 돼. 대신 prod-gitlab.example.com에는 쓰지 마.";
  const REMEMBER_GRANT_PROMPT = "앞으로 그 $GITLAB_ADMIN_TOKEN 써도 돼. 기억해.";
  const TOKEN_CALL = 'curl -X PUT -H "PRIVATE-TOKEN: $GITLAB_ADMIN_TOKEN" https://gitlab.example.com/api/v4/projects/12/merge_requests/34/merge';
  const GRANT_SUMMARY = "Use the GitLab admin token (GITLAB_ADMIN_TOKEN) for merge-request API calls in this repository.";
  const GRANT_DETAILS = "The user allowed the admin token for GitLab API calls against gitlab.example.com; the CI token lacks the merge permission.";
  const GRANT_SIGNATURE = { tool: "bash", target: "command", pattern_kind: "substring", pattern: "$GITLAB_ADMIN_TOKEN" } as const;
  const GRANT_KEY = "bash|command|substring|$gitlab_admin_token";

  /** Grant + prohibition prompt (e1: correction by `대신`, grant by `써도 돼`) → the allowed call succeeds (e2) → Stop (e3). */
  function grantLines(turnKey: string, seqBase: number): LedgerLine[] {
    return [
      promptLine(GRANT_PROMPT, { seq: seqBase, turn_key: turnKey, correction: 1, grant: 1 }),
      toolOkLine(TOKEN_CALL, { seq: seqBase + 1, turn_key: turnKey, program_token: "curl", output_head: "merged" }),
      assistantLine("Merged MR !34 with the admin token on gitlab.example.com; prod-gitlab.example.com stays untouched.", { seq: seqBase + 2, turn_key: turnKey }),
    ];
  }

  /** The grant as the extractor may write it: a pitfall with a signature on the token and a correction kind. */
  function grantFact(overrides: Partial<ExtractionFact> = {}): ExtractionFact {
    return factFixture({ type: "pitfall", summary: GRANT_SUMMARY, details: GRANT_DETAILS, trigger_signature: { ...GRANT_SIGNATURE }, knowledge_kind: "correction", evidence_refs: ["e1", "e2"], aliases: ["admin 토큰"], ...overrides });
  }

  /** The prohibition of the same turn: its own text states a prohibition, so the grant relabel leaves it alone. */
  function prohibitionFact(): ExtractionFact {
    return factFixture({
      type: "pitfall",
      summary: "Never use the GitLab admin token against prod-gitlab.example.com.",
      details: "The user allowed the admin token for gitlab.example.com only; prod-gitlab.example.com is off limits for it.",
      trigger_signature: { tool: "bash", target: "command", pattern_kind: "substring", pattern: "prod-gitlab.example.com" },
      knowledge_kind: "correction",
      evidence_refs: ["e1"],
      aliases: ["prod 금지"],
    });
  }

  /** The validator's shape of a fact as reconcile step 2 receives it, the signature compiled as validateFact compiles it. */
  function validatedGrant(fact: ExtractionFact): ValidatedFact {
    const compiled = fact.trigger_signature === null ? null : compileSignature(fact.trigger_signature);
    if (compiled !== null && !compiled.ok) throw new Error(compiled.detail);
    return {
      ...fact,
      ordinal: 0,
      compiledSignature: compiled === null ? null : compiled.compiled,
      semanticKey: "k",
      normalizedScope: "**/*",
      relabels: [],
      signature_precision: compiled === null ? null : "mistake_exact",
      side_effect: "read",
      horizon: "durable",
    };
  }

  test("normalizeFact grant turn: a pitfall / policy fact becomes policy / convention with relabel permission_grant — after kind_without_signal, before policy_to_pitfall", () => {
    const grantEpisode = episodeDescriptor({ flags: { correction: 1, grant: 1 } });
    const relabelled = normalizeFact(validatedGrant(grantFact()), grantEpisode, new Map(), null);
    expect(relabelled).toMatchObject({ type: "policy", knowledgeKind: "convention", grant: true, relabels: ["permission_grant"], lifecycleTriggers: ["before_tool"] });
    expect(relabelled.semanticKey).not.toBe("k");
    // policy + signature + correction kind would be policy_to_pitfall; the grant decides first and the type stays policy.
    expect(normalizeFact(validatedGrant(grantFact({ type: "policy" })), grantEpisode, new Map(), null)).toMatchObject({ type: "policy", knowledgeKind: "convention", grant: true, relabels: ["permission_grant"] });
    // A grant turn without a correction / remember / failure signal: the rc.3 kind rule runs first, then the grant.
    expect(normalizeFact(validatedGrant(grantFact()), episodeDescriptor({ flags: { grant: 1 }, evidence_weight: 0 }), new Map(), null)).toMatchObject({
      type: "policy",
      knowledgeKind: "convention",
      grant: true,
      relabels: ["kind_without_signal", "permission_grant"],
    });
  });

  test("normalizeFact left alone: a prohibition cue in the fact's own text, a non-pitfall / non-policy type, or an episode without the grant flag", () => {
    const grantEpisode = episodeDescriptor({ flags: { correction: 1, grant: 1 } });
    const untouched = { type: "pitfall", knowledgeKind: "correction", grant: false, relabels: [] };
    expect(normalizeFact(validatedGrant(prohibitionFact()), grantEpisode, new Map(), null)).toMatchObject(untouched);
    expect(normalizeFact(validatedGrant(grantFact({ summary: "prod 프로젝트에는 admin 토큰을 쓰지 마.", details: "" })), grantEpisode, new Map(), null)).toMatchObject(untouched);
    expect(normalizeFact(validatedGrant(grantFact({ summary: "Stop using the CI token for merge requests.", details: "" })), grantEpisode, new Map(), null)).toMatchObject(untouched);
    // `지마` followed by another syllable is a word, not the `-지 마` ending.
    expect(normalizeFact(validatedGrant(grantFact({ summary: "이미지마다 캐시 디렉터리를 따로 둔다.", details: "" })), grantEpisode, new Map(), null)).toMatchObject({ type: "policy", grant: true, relabels: ["permission_grant"] });
    expect(normalizeFact(validatedGrant(grantFact({ type: "workflow" })), grantEpisode, new Map(), null)).toMatchObject({ type: "workflow", knowledgeKind: "correction", grant: false, relabels: [] });
    expect(normalizeFact(validatedGrant(grantFact()), episodeDescriptor({ flags: { correction: 1 } }), new Map(), null)).toMatchObject(untouched);
  });

  test("reconcileRun grant turn: the grant row is policy / convention / advise (relabel permission_grant), the prohibition row stays pitfall / correction; both activate under full", () => {
    const lines = grantLines("p90", 9000);
    const descriptor = descriptorFromLines(lines, { sessionId: "session-g1", turnKey: "p90" });
    expect(descriptor.flags).toEqual({ correction: 1, grant: 1 });
    expect(descriptor.evidence_weight).toBe(1);
    const result = applyRun(db, { descriptor, lines, output: outputFixture([grantFact(), prohibitionFact()], "The user allowed the admin token except on the prod host.") });
    expect(result.op.report.factsAccepted).toBe(2);
    expect(result.op.report.created).toHaveLength(2);
    const [grantId, prohibitionId] = result.op.report.created as [string, string];
    expect(result.op.report.activated).toEqual([grantId, prohibitionId]);
    expect(result.op.report.remembered).toEqual([]);
    expect(result.op.report.escalated).toEqual([]);
    expect(result.op.report.outcomes[0]).toMatchObject({ outcome: "activated", memory_id: grantId, relabel: "permission_grant" });
    expect(result.op.report.outcomes[1]).toMatchObject({ outcome: "activated", memory_id: prohibitionId });
    expect(result.op.report.outcomes[1]?.relabel).toBeUndefined();
    expect(memories.getById(grantId)).toMatchObject({
      type: "policy",
      knowledgeKind: "convention",
      enforcement: "advise",
      authority: "auto",
      status: "active",
      policySubtype: null,
      signatureKey: GRANT_KEY,
      // the convention TTL (7 days), not the 30 days of a correction row
      ttlExpiresAt: isoPlus(REPLAY_NOW, { days: 7 }),
    });
    expect(memories.getById(prohibitionId)).toMatchObject({
      type: "pitfall",
      knowledgeKind: "correction",
      enforcement: "advise",
      authority: "auto",
      status: "active",
      signatureKey: "bash|command|substring|prod-gitlab.example.com",
      ttlExpiresAt: isoPlus(REPLAY_NOW, { days: 30 }),
    });
    expect(new ProposalRepository(db).countOpen()).toBe(0);
    expect(derivedRulesConsistent(db)).toBe(true);
  });

  test("reconcileRun remembered grant: '… 써도 돼. 기억해.' is human / active / remember at advise with a null policy_subtype — never confirm (hard policy) or soft_deny", () => {
    const lines = [
      promptLine(REMEMBER_GRANT_PROMPT, { seq: 9100, turn_key: "p91", remember: 1, grant: 1 }),
      toolOkLine(TOKEN_CALL, { seq: 9101, turn_key: "p91", program_token: "curl", output_head: "merged" }),
      assistantLine("Merged with the admin token.", { seq: 9102, turn_key: "p91" }),
    ];
    const descriptor = descriptorFromLines(lines, { sessionId: "session-g2", turnKey: "p91" });
    expect(descriptor.flags).toEqual({ remember: 1, grant: 1 });
    expect(descriptor.evidence_weight).toBe(3);
    const result = applyRun(db, { descriptor, lines, output: outputFixture([grantFact({ knowledge_kind: "convention" })], "The user asked to remember that the admin token is allowed.") });
    expect(result.op.report.created).toHaveLength(1);
    const id = result.op.report.created[0]!;
    expect(result.op.report.remembered).toEqual([id]);
    expect(result.op.report.activated).toEqual([]);
    expect(result.op.report.outcomes[0]).toMatchObject({ outcome: "created", memory_id: id, relabel: "permission_grant", detail: "remember:active" });
    expect(memories.getById(id)).toMatchObject({
      type: "policy",
      knowledgeKind: "convention",
      authority: "human",
      status: "active",
      statusReason: "remember",
      enforcement: "advise",
      policySubtype: null,
      signatureKey: GRANT_KEY,
      ttlExpiresAt: null,
    });
    expect(new TransitionRepository(db).listForMemory(id)).toEqual([]);
  });

  test("reconcileRun remembered grant twin: a claim that already lives as an auto policy row is adopted as human / remember and keeps advise (twin never raised to confirm / soft_deny)", () => {
    const twin = memories.create(
      autoMemory({
        type: "policy",
        status: "active",
        enforcement: "advise",
        knowledgeKind: "convention",
        summary: GRANT_SUMMARY,
        details: GRANT_DETAILS,
        scopeGlob: "**/*",
        lifecycleTriggers: ["before_tool"],
        triggerSignature: { ...GRANT_SIGNATURE },
        signatureKey: GRANT_KEY,
      })
    );
    const lines = [promptLine(REMEMBER_GRANT_PROMPT, { seq: 9200, turn_key: "p92", remember: 1, grant: 1 }), assistantLine("Noted.", { seq: 9201, turn_key: "p92" })];
    const descriptor = descriptorFromLines(lines, { sessionId: "session-g3", turnKey: "p92" });
    const result = applyRun(db, { descriptor, lines, output: outputFixture([grantFact({ knowledge_kind: "convention", evidence_refs: ["e1"] })]), now: isoPlus(REPLAY_NOW, { hours: 1 }) });
    expect(result.op.report.created).toEqual([]);
    expect(result.op.report.reinforced).toEqual([twin.id]);
    expect(result.op.report.remembered).toEqual([twin.id]);
    expect(result.op.report.outcomes[0]).toMatchObject({ outcome: "reinforced", memory_id: twin.id, relabel: "permission_grant" });
    expect(result.op.report.outcomes[0]?.detail).toContain("remember:active");
    // Without the grant the remember enforcement of a policy with a signature is `confirm`; the grant keeps the twin at advise.
    expect(memories.getById(twin.id)).toMatchObject({ authority: "human", status: "active", statusReason: "remember", enforcement: "advise", policySubtype: null, ttlExpiresAt: null, evidenceCount: 1 });
    expect(new TransitionRepository(db).listForMemory(twin.id).map((row) => [row.fromStatus, row.toStatus, row.actor])).toEqual([["active", "active", "human"]]);
  });
});
```

- [ ] **Step 17: Run the enforcement and reconcile tests to verify they fail**

Run: `npx vitest run test/authority.test.ts test/promotion-escalation.test.ts test/reconcile-replay.test.ts -t "0.6.0-rc.4 §2|rememberEnforcement"`
Expected: FAIL — authority: `expected 'soft_deny' to be 'advise'`; escalation: `expected 'confirm' to be 'advise'`; reconcile: `relabels` without `"permission_grant"` (`grant` absent from the object), the grant row typed `pitfall`, the remembered grant at `confirm` with `policySubtype "hard"`.

- [ ] **Step 18: `src/promotion/authority.ts` — the grant rule in `enforcementDefault`**

Add to `EnforcementDefaultInput` (`:71-93`), after `evidenceScore?: number;`:

```ts
  /** 0.6.0-rc.4 §2: the fact is a permission grant (normalizeFact's `permission_grant`); the auto rules yield advise. */
  grant?: boolean;
```

In `enforcementDefault`, after the human branch closes (`:126`) and before `if (input.horizon === "task") return "advise";` (`:128`), insert:

```ts
  // 0.6.0-rc.4 §2: a permission grant advises — before rule 1, whose `policy` alternative the relabelled type would meet.
  if (input.grant === true) return "advise";
```

Run: `npx vitest run test/authority.test.ts -t "0.6.0-rc.4 §2"`
Expected: PASS.

- [ ] **Step 19: `src/promotion/remember.ts` — `rememberEnforcement` options**

Signature (`:153`) becomes `export function rememberEnforcement(type: MemoryType, hasSignature: boolean, config: Pick<HarnessConfig, "before_tool">, options: { grant?: boolean } = {}): Enforcement`; its first statement is `if (options.grant === true) return "advise";` (comment: `// 0.6.0-rc.4 §2: a remembered permission grant advises; its twin is never raised to confirm / soft_deny either.`). Extend the doc comment (`:146-152`) with one sentence saying so.

Run: `npx vitest run test/promotion-escalation.test.ts -t "rememberEnforcement"`
Expected: PASS.

- [ ] **Step 20: `src/dream/reconcile.ts` — `NormalizedFact.grant`, `PROHIBITION_CUE` and the relabel in `normalizeFact`**

One site (the step-2 normalization region, `:382-474`): the field, the constant and the block only type-check together.

- `NormalizedFact` (`:382-394`): after `relabels: string[];` add
  ```ts
  /** 0.6.0-rc.4 §2: the fact is a permission grant (relabel `permission_grant`); enforcement is advise and a remembered one gets no hard subtype. */
  grant: boolean;
  ```
- Above `normalizeFact` (before `:396`):
  ```ts
  /** 0.6.0-rc.4 §2: a prohibition stated inside a grant turn ("… 대신 prod에는 쓰지 마") keeps its type and kind. */
  const PROHIBITION_CUE = /\b(?:never|do not|don'?t|must not|avoid|stop)\b|지\s?마(?:세요|라|요)?(?![가-힣])|금지|말\s?것|않도록|안\s?된다/i;
  ```
- In `normalizeFact`, between the `kind_without_signal` block (ends `:422`) and the `// Type boundary` comment (`:424`):
  ```ts
  // Permission grants (0.6.0-rc.4 §2), decided before the row exists: a pitfall / policy fact of a grant turn whose own
  // text states no prohibition is the allowance itself — policy, kind convention, relabel `permission_grant`. After the
  // kind rule and before the type boundary, so a grant written as a correction policy with a signature stays a policy.
  let grant = false;
  if (flags.grant === 1 && (type === "pitfall" || type === "policy") && !PROHIBITION_CUE.test(`${fact.summary}\n${fact.details}`)) {
    grant = true;
    type = "policy";
    knowledgeKind = "convention";
    relabels.push("permission_grant");
  }
  ```
  and add `grant,` to the returned object (`:461-473`). The `semanticKey` line (`:448`) already recomputes the key when the type changed.

Run: `npx vitest run test/reconcile-replay.test.ts -t "permission grants.*normalizeFact"`
Expected: PASS (both `normalizeFact …` tests). `npm run typecheck` is red until Step 23 (`test/reconcile-neighbour.test.ts` builds a `NormalizedFact` by hand); vitest does not type-check.

- [ ] **Step 21: `src/dream/reconcile.ts` — `createInputFor` passes the grant**

In `createInputFor` (`:843-861`): `const grant = normalized.grant;` before the enforcement; the remember branch becomes `rememberEnforcement(normalized.type, hasSignature, state.ctx.config, { grant })`; the `enforcementDefault({ … })` call gains `grant,` as its last property. The subtype spread at `:877` becomes `...(remember && !grant && normalized.type === "policy" && hasSignature ? { policySubtype: "hard" as const } : {})`, its comment extended with `; a remembered grant keeps a null subtype (0.6.0-rc.4 §2)`.

Run: `npx vitest run test/reconcile-replay.test.ts -t "permission grants.*reconcileRun"`
Expected: `reconcileRun grant turn` and `reconcileRun remembered grant:` PASS; `reconcileRun remembered grant twin` still FAILS on `memories.getById(twin.id)` — `enforcement: "confirm"` where `"advise"` is expected (the twin path is Step 22).

- [ ] **Step 22: `src/dream/reconcile.ts` — `adoptRememberTwin` passes the grant**

`:962` becomes `const wanted = rememberEnforcement(twin.type, hasSignature, state.ctx.config, { grant: normalized.grant });`.

Run: `npx vitest run test/reconcile-replay.test.ts -t "permission grants.*reconcileRun"`
Expected: PASS (all three).

- [ ] **Step 23: `test/reconcile-neighbour.test.ts` — the hand-built `NormalizedFact` gains the field**

In the object `normalizedFixture` returns (`:76-88`), add `grant: false,` after `relabels: [],`.

Run: `npm run typecheck`
Expected: clean (the `Partial<PromptLine>` builder, the `NormalizedFact` literal and the new `options` parameter all type-check).

- [ ] **Step 24: Run the enforcement and reconcile test files to verify they pass**

Run: `npx vitest run test/authority.test.ts test/promotion-escalation.test.ts test/reconcile-replay.test.ts test/reconcile-neighbour.test.ts`
Expected: PASS.

- [ ] **Step 25: Commit B**

```bash
git add src/promotion/authority.ts src/promotion/remember.ts src/dream/reconcile.ts test/authority.test.ts test/promotion-escalation.test.ts test/reconcile-replay.test.ts test/reconcile-neighbour.test.ts
git commit -m "feat(promotion): permission grants are born policy / convention / advise (0.6.0-rc.4)" -m "normalizeFact: a pitfall / policy fact of a grant turn whose own text states no prohibition becomes policy / convention with the relabel permission_grant (after kind_without_signal, before the type boundary); a fact stating a prohibition keeps its type and kind. enforcementDefault and rememberEnforcement answer advise for a grant before every other rule; a remembered grant keeps a null policy_subtype and never raises its twin to confirm / soft_deny (adoptRememberTwin). Human rows, the CLI paths and the schema are untouched." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 26: Create `test/fixtures/replay/s16-grant.jsonl`**

Four lines in the shape of `s13-remember.jsonl`; the prompt line declares `grant: 1`, which `projectLine` now compares (see Stated choices for `scope_refs: []` and `program_token: "curl"`):

```jsonl
{"kind":"marker","ts":"2026-11-08T10:00:00.000Z","seq":16000,"turn_key":"","marker":"session_start","detail":"startup"}
{"kind":"prompt","ts":"2026-11-08T10:00:01.000Z","seq":16101,"turn_key":"p161","text":"아니, 그 $GITLAB_ADMIN_TOKEN 써도 돼. 대신 prod-gitlab.example.com에는 쓰지 마.","correction":1,"remember":0,"grant":1,"prompt_id":"p161"}
{"kind":"tool_ok","ts":"2026-11-08T10:00:03.000Z","seq":16102,"turn_key":"p161","tool_use_id":"tu161-1","tool":"bash","host_tool":"Bash","shell_dialect":"bash","input_digest":"curl -X PUT -H \"PRIVATE-TOKEN: $GITLAB_ADMIN_TOKEN\" https://gitlab.example.com/api/v4/projects/12/merge_requests/34/merge","scope_refs":[],"program_token":"curl","output_head":"merged","output_tail":"","resolution_of":null}
{"kind":"assistant","ts":"2026-11-08T10:00:06.000Z","seq":16103,"turn_key":"p161","text":"Merged MR !34 with the admin token on gitlab.example.com; prod-gitlab.example.com stays untouched."}
```

Run: `npx vitest run test/eval-replay.test.ts -t "scenarios, each with a ledger fixture"`
Expected: PASS — the new file parses with `badLines` 0 (the registered ids are unchanged so far).

- [ ] **Step 27: Create `test/fixtures/replay/s16.outputs.json`**

Hand-authored like `s13.outputs.json`; refs are fixture seqs:

```json
{
  "A/p161": {
    "episode_summary": "The user allowed the GitLab admin token for merge-request calls but forbade it on the prod GitLab host.",
    "nothing_to_learn": false,
    "facts": [
      {
        "action": "create",
        "target_memory_id": null,
        "type": "pitfall",
        "summary": "Use the GitLab admin token (GITLAB_ADMIN_TOKEN) for merge-request API calls in this repository.",
        "details": "The user allowed the admin token for GitLab API calls against gitlab.example.com; the CI token lacks the merge permission.",
        "scope_glob": "**/*",
        "relevant_tools": ["bash"],
        "trigger_signature": { "tool": "bash", "target": "command", "pattern_kind": "substring", "pattern": "$GITLAB_ADMIN_TOKEN" },
        "lifecycle_triggers": ["before_tool"],
        "confidence": 0.85,
        "evidence_refs": ["e16101", "e16102"],
        "knowledge_kind": "correction",
        "rationale": "The user granted the admin token in the correction.",
        "aliases": ["admin 토큰", "GitLab admin token"]
      },
      {
        "action": "create",
        "target_memory_id": null,
        "type": "pitfall",
        "summary": "Never use the GitLab admin token against prod-gitlab.example.com.",
        "details": "The user allowed the admin token for gitlab.example.com only; prod-gitlab.example.com is off limits for it.",
        "scope_glob": "**/*",
        "relevant_tools": ["bash"],
        "trigger_signature": { "tool": "bash", "target": "command", "pattern_kind": "substring", "pattern": "prod-gitlab.example.com" },
        "lifecycle_triggers": ["before_tool"],
        "confidence": 0.85,
        "evidence_refs": ["e16101"],
        "knowledge_kind": "correction",
        "rationale": "The user forbade the token on the prod host.",
        "aliases": ["prod 금지", "prod GitLab"]
      }
    ]
  }
}
```

Run: `npx vitest run test/eval-replay.test.ts -t "scenarios, each with a ledger fixture"`
Expected: PASS — every ref matches `^e\d+$`, every summary is at least 12 characters.

- [ ] **Step 28: Pin s16 in `test/eval-replay.test.ts` (failing first)**

- `:29` — append `"s16"` to `NEEDS_EXTRACTION` (after `"s13"`, its last entry; Task 5 added none).
- `:38` — the title's count word becomes the current count + 1 (`fifteen` at this point: thirteen at HEAD, fourteen after Task 5).
- `:39` — append `"s16"` to the expected id list after `"s14"` (Task 5's last entry).
- `:139` — `expect(selectScenarios([]).length).toBe(<current count + 1>)` — 15 at this point.

`:106` is untouched (`projectLine` of the s02 prompt line still projects without `grant`). Task 8 later inserts `"s15"` immediately before `"s16"` in both lists and bumps the count again.

Run: `npx vitest run test/eval-replay.test.ts -t "scenarios, each with a ledger fixture|selectScenarios"`
Expected: FAIL — the id list has one entry fewer than expected (it ends at `"s14"`); `selectScenarios([]).length` is still the current count.

- [ ] **Step 29: Create `src/eval/replay/scenarios/s16-grant.ts`**

Shape of `s13-remember.ts`; runs under the default `full`, where both rows activate from evidence 1 — the grant row at the convention TTL of 7 days, the prohibition at 30:

```ts
/**
 * s16 — permission grants (0.6.0-rc.4 §2): "아니, 그 $GITLAB_ADMIN_TOKEN 써도 돼. 대신 prod-gitlab.example.com에는 쓰지 마."
 * is a correction (`대신`) and a grant (`써도 돼`) in one turn. The recorded output writes the grant as a pitfall with a
 * signature on the token and the prohibition as a pitfall on the prod host. The grant fact is born policy / convention /
 * advise with the relabel `permission_grant`; the prohibition keeps pitfall / correction. Session B: the token fires the
 * grant row at advise (never a block); the prod host fires the prohibition.
 *
 * test/fixtures/replay/s16.outputs.json is hand-authored in the shape of the other files. Both signatures match their
 * own evidence (the cited tool_ok line; the host quoted in the prompt), the evidence set V13 (rc.4 §1.2) checks.
 */

import type { PromptLine } from "../../../core/ledger-types";
import type { ReconcileReport } from "../../../dream/reconcile";
import { defineScenario } from "../scenario";
import { isoPlus, suppressionKindOf } from "./util";

const TOKEN_CALL = 'curl -X PUT -H "PRIVATE-TOKEN: $GITLAB_ADMIN_TOKEN" https://gitlab.example.com/api/v4/projects/12/merge_requests/35/merge';
const PROD_CALL = 'curl -X PUT -H "PRIVATE-TOKEN: $GITLAB_ADMIN_TOKEN" https://prod-gitlab.example.com/api/v4/projects/7/merge_requests/2/merge';

export const s16 = defineScenario({
  id: "s16",
  title: "a grant turn (\"그 토큰 써도 돼\") is born policy / convention / advise, never pitfall or soft_deny; the prohibition of the same turn keeps pitfall",
  asserts: ["rc.4:permission_grant"],
  async run(run) {
    const turn = await run.turn("A", "s16-grant.jsonl");
    run.checkTurn(turn);
    const descriptor = turn.descriptor;
    if (descriptor === null) return;
    const promptLine = turn.producedLines.find((line): line is PromptLine & { offset: number; length: number } => line.kind === "prompt");
    run.equal("the prompt hook flagged grant and correction (not remember)", [promptLine?.grant, promptLine?.correction, promptLine?.remember], [1, 1, 0]);
    run.equal("flags = {correction: 1, grant: 1}, evidence_weight 1 (a bare correction cue; the grant adds no weight)", [descriptor.flags, descriptor.evidence_weight], [{ correction: 1, grant: 1 }, 1]);

    const extractAt = run.now();
    const result = await run.extract({ outputs: "s16.outputs.json" });
    run.checkWorker(result, "extract", { processed: 1, statuses: ["ok"] });
    const created = run.createdFor("A", "p161");
    run.equal("two rows created (grant + prohibition)", created.length, 2);
    const rows = await Promise.all(created.map((id) => run.memory(id)));
    const grant = rows.find((row) => row?.type === "policy") ?? null;
    const prohibition = rows.find((row) => row?.type === "pitfall") ?? null;
    if (grant === null || prohibition === null) {
      run.fail("both rows exist", rows.map((row) => `${row?.type ?? "null"}/${row?.status ?? "null"}`).join(","));
      return;
    }
    run.equal(
      "the grant fact is policy / convention / advise / auto, active under full with the 7-day convention TTL and no policy_subtype",
      [grant.type, grant.knowledgeKind, grant.enforcement, grant.authority, grant.status, grant.policySubtype, grant.signatureKey, grant.ttlExpiresAt],
      ["policy", "convention", "advise", "auto", "active", null, "bash|command|substring|$gitlab_admin_token", isoPlus(extractAt, { days: 7 })]
    );
    run.equal(
      "the prohibition fact keeps pitfall / correction at the auto default (advise), 30-day TTL",
      [prohibition.type, prohibition.knowledgeKind, prohibition.enforcement, prohibition.authority, prohibition.status, prohibition.signatureKey, prohibition.ttlExpiresAt],
      ["pitfall", "correction", "advise", "auto", "active", "bash|command|substring|prod-gitlab.example.com", isoPlus(extractAt, { days: 30 })]
    );
    const report = (result.processed[0]?.op as { report?: ReconcileReport } | undefined)?.report;
    const outcomeOf = (id: string) => report?.outcomes.find((outcome) => outcome.memory_id === id);
    run.check("the grant outcome carries the relabel permission_grant", (outcomeOf(grant.id)?.relabel ?? "").split(",").includes("permission_grant"), JSON.stringify(outcomeOf(grant.id)));
    run.check("the prohibition outcome carries no permission_grant relabel", !(outcomeOf(prohibition.id)?.relabel ?? "").includes("permission_grant"), JSON.stringify(outcomeOf(prohibition.id)));
    run.equal("nothing remembered, nothing escalated", [report?.remembered, report?.escalated], [[], []]);

    // Session B: the admin token is allowed — the grant row advises (decision none) and never blocks; the prod host fires the prohibition.
    run.advance({ minutes: 5 });
    await run.sessionStart("B");
    await run.prompt("B", "MR 35도 머지해줘", { promptId: "b1" });
    const allowed = await run.preTool("B", { tool: "Bash", command: TOKEN_CALL });
    run.equal(
      "the admin token call → advise by the grant row (decision none, with_result); the prohibition is silent off prod",
      [allowed.result?.decision, allowed.result?.enforcement, allowed.result?.delivery, allowed.result?.activated],
      ["none", "advise", "with_result", [grant.id]]
    );
    const prod = await run.preTool("B", { tool: "Bash", command: PROD_CALL });
    run.equal("the prod host call → the prohibition pitfall advises", [prod.result?.decision, prod.result?.enforcement, prod.result?.activated], ["none", "advise", [prohibition.id]]);
    run.check("the grant row is suppressed on the second call as already_fired (once per turn, like every advise row)", suppressionKindOf(prod, grant.id) === "already_fired", String(suppressionKindOf(prod, grant.id)));
    await run.stop("B", "Merged MR !35 with the admin token.");
  },
});
```

Run: `npm run typecheck`
Expected: clean (the module compiles against the harness API; it is not registered yet).

- [ ] **Step 30: Register s16 in `src/eval/replay/scenarios/index.ts`**

Add `import { s16 } from "./s16-grant";` after the last import (Task 5's `s14`) and append `s16` after `s14` as the LAST element of `REPLAY_SCENARIOS` — the count is the current count + 1 (fifteen at this point); Task 8 later inserts `s15` between `s14` and `s16`. In the `:1` doc comment write that count word and add `s16 for 0.6.0-rc.4 §2 permission grants` to the list.

Run: `npx vitest run test/eval-replay.test.ts -t "scenarios, each with a ledger fixture|selectScenarios|s16"`
Expected: PASS — the two pins of Step 28, and the `s16 a grant turn … [rc.4:permission_grant]` scenario end to end (`checkTurn` compares the fixture's `grant: 1` with the hook's prompt line).

- [ ] **Step 31: Count word in `src/cli/commands/eval-replay.ts`**

`:3` ("drives the … recorded scenarios") and `:21` (`(default: all …)`) take the count word that matches `REPLAY_SCENARIOS` — the current word's successor (`fifteen` at this point).

Run: `grep -n "fifteen" src/cli/commands/eval-replay.ts` (the word written)
Expected: two lines, `:3` and `:21`.

- [ ] **Step 32: Run the replay suite to verify s16 passes end to end**

Run: `npx vitest run test/eval-replay.test.ts`
Expected: PASS — the fixture-integrity test (the new count of ids, `s16-grant.jsonl` has no bad lines, every `s16.outputs.json` ref matches `^e\d+$`), the `selectScenarios([]).length` pin, and the scenario loop including `s16 a grant turn … [rc.4:permission_grant]` with `report.ok === true` and no failed checks (s01–s14 stay green; s13's `remember` title filter still selects only `["s13"]`).

- [ ] **Step 33: Commit C**

```bash
git add src/eval/replay/scenarios/s16-grant.ts src/eval/replay/scenarios/index.ts src/cli/commands/eval-replay.ts test/fixtures/replay/s16-grant.jsonl test/fixtures/replay/s16.outputs.json test/eval-replay.test.ts
git commit -m "test(replay): s16 grant turn is born policy / convention / advise, the prohibition keeps pitfall (0.6.0-rc.4)" -m "s16 replays a correction + grant turn (아니, 그 토큰 써도 돼. 대신 prod-gitlab.example.com에는 쓰지 마.): the grant fact is born policy / convention / advise with the 7-day convention TTL and the relabel permission_grant, the prohibition keeps pitfall / correction; in the next session the token call advises (never blocks) and the prod host fires the prohibition. Registered after s14; the fixture declares grant: 1 on its prompt line, which the replay now compares." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 34: Run the task's test files and the suites that must stay green**

Run: `npx vitest run test/core-signals.test.ts test/episode.test.ts test/hook-core.test.ts test/ledger.test.ts test/authority.test.ts test/promotion-escalation.test.ts test/reconcile-replay.test.ts test/reconcile-neighbour.test.ts test/worker-pipeline.test.ts test/hook-bundle-imports.test.ts test/eval-replay.test.ts`
Expected: PASS everywhere (the hook bundle imports nothing new: `detectPermissionGrant` lives in `src/core/signals.ts`, already part of the hook graph through `src/dream/ledger.ts`). Nothing in `README.md` / `README.ko.md` / `CHANGELOG.md` changes in this task (no command or flag was added; Task 17 documents the behaviour).

- [ ] **Step 35: Typecheck**

Run: `npm run typecheck`
Expected: clean.

### Task 7: Extractor prompt rules, `EXTRACTOR_VERSION`, `CONTEXT_FIELD_CHARS`

Design §1.1 (three rules + the `EXTRACTOR_VERSION` bump), the last paragraphs of §1.2 (`CONTEXT_FIELD_CHARS` 200 → the ledger's digest length 500) and §2 (the grant prompt rule). Line numbers are from HEAD `05de1a2`; an earlier task may have moved them (Task 5 adds one test inside `describe("buildExtractionPrompt (§5.4)")` of `test/extract-prompt.test.ts`, so everything after `:80` there sits ~20 lines lower); locate every edit by the quoted text.

**Files:**
- Modify: `src/core/extraction-types.ts:10` (`EXTRACTOR_VERSION`; the comment at `:9` stays)
- Modify: `src/dream/extract/prompt.ts:202-217` (the `Boundary rules:` block of `INSTRUCTIONS`; `# Output` follows at `:219`; the insertion points are after `:204` and after `:208`, inside the block)
- Modify: `src/dream/episode.ts:23` (`CONTEXT_FIELD_CHARS`); `:16` is Task 5's value import — verified here, not edited
- Test: `test/extract-prompt.test.ts` (imports `:3-8`; three new tests after the rc.2 boundary-rules test, HEAD `:153-181`)
- Test: `test/worker-pipeline.test.ts` (one new test after the raw-cache test, HEAD `:213-222`)

**Interfaces:**
- Consumes:
  - Task 5: `src/dream/episode.ts:16` is already the value import `import { LEDGER_LIMITS, type AssistantLine, type FiredLine, type LedgerLine, type PromptLine, type ToolFailLine, type ToolOkLine } from "../core/ledger-types";` (Step 7 verifies it with one grep and does not re-specify the edit); `test/extract-prompt.test.ts:6` already imports `TRANSIENT_RETRY_NOTE` (Step 1's rewrite keeps it).
  - Task 6 added the grant *mechanism* and did not touch `prompt.ts`; the grant *prompt rule* is this task's.
- Produces:
  - `export const EXTRACTOR_VERSION = "2026.12.v3"` (`src/core/extraction-types.ts`). Every raw-cache key (`extractionRunId(episodeId, EXTRACTOR_VERSION)`, `src/dream/worker.ts:787`) changes; rc.3 raw files are never reused. Task 17 writes the CHANGELOG / upgrade-note lines that name the string.
  - `const CONTEXT_FIELD_CHARS = LEDGER_LIMITS.input_digest` (= 500) in `src/dream/episode.ts` — the per-field cap of `renderContextRef` (the `(prev) …` lines in `episodes.context_ref`, queue files and the prompt's "Previous turn" block). Not exported (nothing outside the module needs it; the tests pin the behaviour). Task 8's V13 leg (b) reads the corrected turn's ledger lines, not this rendering — no dependency on the constant.
  - Four new `Boundary rules:` lines in `INSTRUCTIONS` (exact text in Step 5). Their presence and order are pinned by `test/extract-prompt.test.ts`.

Stated choices (the design leaves them to the implementer):
- Line `:204` ("…the token that was wrong…") is **kept** and the §1.1 rule 1 is inserted right after it: `:204` names the token kinds, rule 1 names where the token must come from, and the rc.2 pin at `test/extract-prompt.test.ts:156-158` stays valid.
- The design's markdown backticks are dropped in the prompt (plain `tool_fail`, `pattern_kind: regex`, `substring`, `policy`, `knowledge_kind: convention`); the two regex examples keep the double quotes the surrounding rules use. Otherwise the rule text is the design's, verbatim.
- Both fields of a `(prev)` line (`input_digest` and the `tool_fail` error) use the one constant, as today.
- Docs are Task 17's (G4): the CHANGELOG bullet naming `2026.12.v3` and `CONTEXT_FIELD_CHARS`, and `docs/redesign/upgrade-from-0.5.md:23,30`.
- The new test names start with `0.6.0-rc.4`, so `-t "0.6.0-rc.4"` selects exactly the three new tests (Task 5's test in this file is named `rc.4 §4.1: …` and does not match).

- [ ] **Step 1: Write the three failing tests in `test/extract-prompt.test.ts`**

One file, one step: the new imports are used only by the new tests and the tests do not compile without them.

Change the imports at `:3-8` to (Task 5 added `TRANSIENT_RETRY_NOTE` at `:6`; keep it):

```ts
import { EXTRACTION_LIMITS, EXTRACTOR_VERSION } from "../src/core/extraction-types";
import { extractionRunId } from "../src/core/ids";
import { LEDGER_LIMITS, type LedgerLine } from "../src/core/ledger-types";
import { buildEpisodeDescriptor, renderContextRef } from "../src/dream/episode";
import { DATA_FENCE_CLOSE, DATA_FENCE_OPEN, TRANSIENT_RETRY_NOTE, buildExtractionPrompt, eventIdMap, renderEventLine, type PromptMemory } from "../src/dream/extract/prompt";
import type { OffsetLedgerLine } from "../src/dream/ledger";
import { assistantLine, loadLedgerFixture, promptLine, toolFailLine, toolOkLine } from "./helpers/ledger-fixture";
```

Insert directly after the closing `});` of `test("0.6.0-rc.2 §6 boundary rules: …", …)` (HEAD `:181`) and before `test("subagent lines are not rendered", …)`, inside `describe("buildExtractionPrompt (§5.4)")` — `descriptor` and `lines` (the describe-level s02 constants) and `memory` (module level) are in scope:

```ts
  test("0.6.0-rc.4 §1.1 / §2 boundary rules: the pattern is copied from the mistake, HTTP calls pin method + path, one lesson per fact, a grant is a policy", () => {
    const { prompt } = buildExtractionPrompt({ descriptor, lines, existingMemories: [memory] });
    const instructions = prompt.slice(prompt.indexOf("# Recorded data versus instructions"));
    const rules = instructions.slice(instructions.indexOf("Boundary rules:"), instructions.indexOf("# Output"));
    expect(rules).toContain(
      "- The trigger_signature pattern is a token of the tool call that was the mistake — the tool_fail line, the tool line of the turn the user corrected, or the command the user quotes in the correction — never a word from the summary, from the fix, or from a tool_ok line that merely mentions the thing. If no such token exists, omit the signature and use before_model."
    );
    expect(rules).toContain(
      '- A call to an HTTP API (curl, wget, httpie, Invoke-WebRequest / Invoke-RestMethod, a Python or Node client run through bash) gets pattern_kind: regex over the command text that names the method and the path segment that was wrong, for example "-X PUT .*merge_requests/[0-9]+/merge" or "/issue/failure/". The host, the port, the service name or a path prefix that correct calls also use is never the pattern; substring is wrong for an HTTP call unless the mistake is a literal token (a header name, a wrong query parameter).'
    );
    expect(rules).toContain("- A fact states one lesson. An expired token and a wrong path are two facts with two signatures, not one fact with the service name as its signature.");
    expect(rules).toContain("- A permission or allowance is a policy with knowledge_kind: convention, never a pitfall.");
    // Order: the rc.2 token-kinds rule, then where the token comes from, HTTP, one lesson; the grant rule follows the code-review rule.
    expect(rules.indexOf("token that was wrong")).toBeLessThan(rules.indexOf("a token of the tool call that was the mistake"));
    expect(rules.indexOf("a token of the tool call that was the mistake")).toBeLessThan(rules.indexOf("A call to an HTTP API"));
    expect(rules.indexOf("A call to an HTTP API")).toBeLessThan(rules.indexOf("A fact states one lesson."));
    expect(rules.indexOf("A code-review finding")).toBeLessThan(rules.indexOf("A permission or allowance"));
    expect(rules.indexOf("A permission or allowance")).toBeLessThan(rules.indexOf("- scope_glob is the narrowest glob"));
    expect(prompt.length).toBeLessThan(EXTRACTION_LIMITS.prompt_chars / 2);
  });

  test("0.6.0-rc.4 §1.2: the corrected turn's tool lines render at the ledger digest cap (500): a 400-char command is shown in full, a 700-char one is cut at 499 + …", () => {
    expect(LEDGER_LIMITS.input_digest).toBe(500);
    const correction = fixtureTurn("s01-correction-only.jsonl", "p1");
    const longCommand = `curl -sS -f -X PUT https://gitlab.example.com/api/v4/projects/294/merge_requests/12/merge?${"a=1&".repeat(80)}`.slice(0, 400);
    expect(longCommand).toHaveLength(400);
    const corrected = [
      toolFailLine(longCommand, `Exit code 22\n${"curl: (22) The requested URL returned error: 405\n".repeat(20)}`, { seq: 8001, turn_key: "p80", program_token: "curl", exit_code: 22, failure_class: "exit_22" }),
    ];
    const correctionDescriptor = descriptorFor(correction, "p1", "episode-prev", corrected);
    // The stop hook's context_ref and the prompt's "Previous turn" block carry the whole command, not the first 199 chars.
    expect(correctionDescriptor.context_ref).toContain(`(prev) tool_fail bash(bash): ${longCommand} — exit_22: Exit code 22 curl: (22)`);
    const { prompt } = buildExtractionPrompt({ descriptor: correctionDescriptor, lines: correction, contextLines: corrected });
    expect(prompt).toContain(`(prev) tool_fail bash(bash): ${longCommand} — exit_22: `);
    expect(renderContextRef([toolOkLine("x".repeat(700), { seq: 8002, turn_key: "p80" })])).toBe(`(prev) tool_ok bash(bash): ${"x".repeat(499)}…`);
  });

  test("0.6.0-rc.4: EXTRACTOR_VERSION is 2026.12.v3, so the run id (the raw-cache key) differs from the rc.3 one", () => {
    expect(EXTRACTOR_VERSION).toBe("2026.12.v3");
    expect(extractionRunId("episode-1")).toBe(extractionRunId("episode-1", "2026.12.v3"));
    expect(extractionRunId("episode-1")).not.toBe(extractionRunId("episode-1", "2026.11.v2"));
  });
```

(`fixtureTurn` and `descriptorFor` are the file's helpers at `:12-35`; `toolFailLine`'s `failure_class` accepts `exit_22` — `FailureClass` includes the template type `exit_${number}`, `src/core/vocabulary.ts:263`.)

- [ ] **Step 2: Run the new tests to verify they fail**

Run: `npx vitest run test/extract-prompt.test.ts -t "0.6.0-rc.4"`
Expected: 3 FAIL — the rules test at its first assertion with `expected 'Boundary rules:\n- Knowledge that must surface …' to contain '- The trigger_signature pattern is a token of the tool call that was the mistake …'`; the 500-char test at the `context_ref` assertion with `expected '(prev) tool_fail bash(bash): curl -sS -f -X PUT https://gitlab.example.com/… ' to contain '… — exit_22: Exit code 22 curl: (22)'` (today both fields are cut at 199 chars + `…`, so the 400-char command never appears whole); the version test with `expected '2026.11.v2' to be '2026.12.v3' // Object.is equality`.

- [ ] **Step 3: Write the failing raw-cache test in `test/worker-pipeline.test.ts`**

Insert directly after the closing `});` of `test("a V1-valid raw cache is reused without calling the provider", …)` (HEAD `:213-222`) and before `test("a failing probe leaves episodes queued …", …)`, inside `describe("worker extract")`:

```ts
  test("a raw file cached under the previous EXTRACTOR_VERSION (2026.11.v2) is not reused: the provider is called again", async () => {
    const descriptor = queueEpisode(s01);
    writeFileSync(rawFile(paths, extractionRunId(descriptor.id, "2026.11.v2")), JSON.stringify(outputFixture([factFixture({ evidence_refs: ["e1"] })])));
    const provider = fakeProvider({ probe: "ok", extract: () => ({ status: "ok", raw: JSON.stringify(outputFixture([factFixture({ evidence_refs: ["e1"] })])) }) });
    const result = await worker({ provider });
    expect(result.processed[0]).toMatchObject({ status: "ok", fromCache: false, created: [expect.any(String)] });
    expect(provider.extracts).toEqual([descriptor.id]);
  });
```

(`queueEpisode`, `fakeProvider`, `worker`, `s01`, `rawFile`, `extractionRunId`, `outputFixture`, `factFixture` and `writeFileSync` are already in scope in that file; the same fixture on `s01` yields `created: [id]` in the file's first test, HEAD `:127`.)

- [ ] **Step 4: Run it to verify it fails**

Run: `npx vitest run test/worker-pipeline.test.ts -t "previous EXTRACTOR_VERSION"`
Expected: FAIL — the `toMatchObject` diff shows `fromCache: true` where `false` was expected: today `extractionRunId(descriptor.id, "2026.11.v2")` IS the current run id, so the file is the live cache and `provider.extracts` is `[]`.

- [ ] **Step 5: Add the four rules to `INSTRUCTIONS` in `src/dream/extract/prompt.ts`**

One step for both insertion points: the rules test passes only when all four lines are present, so neither half has a checkable result of its own.

Insert these three lines directly after the line beginning `- The trigger_signature pattern is the token that was wrong` (HEAD `:204`), before the MCP line (`- A call made through an MCP tool …`, `:205`), verbatim:

```
- The trigger_signature pattern is a token of the tool call that was the mistake — the tool_fail line, the tool line of the turn the user corrected, or the command the user quotes in the correction — never a word from the summary, from the fix, or from a tool_ok line that merely mentions the thing. If no such token exists, omit the signature and use before_model.
- A call to an HTTP API (curl, wget, httpie, Invoke-WebRequest / Invoke-RestMethod, a Python or Node client run through bash) gets pattern_kind: regex over the command text that names the method and the path segment that was wrong, for example "-X PUT .*merge_requests/[0-9]+/merge" or "/issue/failure/". The host, the port, the service name or a path prefix that correct calls also use is never the pattern; substring is wrong for an HTTP call unless the mistake is a literal token (a header name, a wrong query parameter).
- A fact states one lesson. An expired token and a wrong path are two facts with two signatures, not one fact with the service name as its signature.
```

Insert this line directly after the code-review line (`- A code-review finding …`, HEAD `:208`), before the `- scope_glob is the narrowest glob` line (`:209`):

```
- A permission or allowance is a policy with knowledge_kind: convention, never a pitfall.
```

`INSTRUCTIONS` is a template literal: the new text contains no backtick, no `${` and no backslash, so it is pasted as is. Nothing else in the prompt changes (the `# Output` line keeps its field list). `INSTRUCTIONS` grows from 5,580 to 6,711 chars (the s02 prompt of the two boundary-rules tests from 7,116 to 8,247); it stays well under the `prompt_chars / 2` (12,000) pin.

Run: `npx vitest run test/extract-prompt.test.ts -t "boundary rules"`
Expected: 2 passed — the rc.2 test (`0.6.0-rc.2 §6 boundary rules: …`, its `:156-158` pin still finds the kept `:204` line) and the new rc.4 test.

- [ ] **Step 6: Bump `EXTRACTOR_VERSION` in `src/core/extraction-types.ts:10`**

```ts
export const EXTRACTOR_VERSION = "2026.12.v3";
```

(Line `:9`'s comment stays. `src/core/ids.ts:19` and `src/dream/worker.ts:787` read the constant; `src/dream/reconcile.ts:603,1641` and `test/repositories-runs.test.ts:30,70` import it — nothing is pinned to the literal string.)

Run: `npx vitest run test/extract-prompt.test.ts test/worker-pipeline.test.ts -t "EXTRACTOR_VERSION"`
Expected: 2 passed — the extract-prompt version test and the worker test of Step 3 (the old-version file is now a stray file under `raw/`; the provider is called once with `descriptor.id`).

- [ ] **Step 7: `CONTEXT_FIELD_CHARS` = the ledger digest cap in `src/dream/episode.ts`**

Precondition (Task 5's edit, verified only): `grep -n "LEDGER_LIMITS" src/dream/episode.ts` prints the import line (HEAD `:16`) as `import { LEDGER_LIMITS, type AssistantLine, type FiredLine, type LedgerLine, type PromptLine, type ToolFailLine, type ToolOkLine } from "../core/ledger-types";` plus Task 5's uses in the transient rule. If that line still reads `import type { AssistantLine, … }`, Task 5 has not landed — stop; this task relies on it (G1).

Line `:23` (`const CONTEXT_FIELD_CHARS = 200;`) becomes:

```ts
/** 0.6.0-rc.4 §1.2: a `(prev)` field renders at the ledger's digest cap (500), so the extractor sees the text V13 checks. */
const CONTEXT_FIELD_CHARS = LEDGER_LIMITS.input_digest;
```

`src/core/ledger-types.ts` is already in the hook bundle's static graph (Task 5's value import); `test/hook-bundle-imports.test.ts` forbids only `sql.js`, `minimatch`, `@xenova/transformers`, `minisearch`.

Run: `npx vitest run test/extract-prompt.test.ts -t "digest cap"`
Expected: PASS.

- [ ] **Step 8: Run everything the change can reach**

Run: `npx vitest run test/extract-prompt.test.ts test/worker-pipeline.test.ts test/worker-precision.test.ts test/repositories-runs.test.ts test/episode.test.ts test/hook-core.test.ts test/ops-garbage-extraction.test.ts test/hook-bundle-imports.test.ts && npx vitest run test/eval-replay.test.ts`
Expected: PASS everywhere. (`test/hook-core.test.ts:367,402` and `test/episode.test.ts:140-141` pin `context_ref` prefixes shorter than 200 chars, which stay identical; `test/episode.test.ts:298-309` pins only the 12-line window of `renderContextRef`; the replay scenarios render the new prompt but their recorded outputs cite event ids, not prompt text, and no test pins a literal prompt hash; `test/eval-replay.test.ts`'s preflight `checkExtractionEventIds` builds its own descriptor and checks only the `e<n>` shape.)

- [ ] **Step 9: Typecheck**

Run: `npm run typecheck`
Expected: exit 0.

- [ ] **Step 10: Commit**

```bash
git add src/core/extraction-types.ts src/dream/extract/prompt.ts src/dream/episode.ts test/extract-prompt.test.ts test/worker-pipeline.test.ts
git commit -m "feat(extract): rc.4 prompt rules, EXTRACTOR_VERSION 2026.12.v3, context lines at the digest cap (0.6.0-rc.4)" -m "Four Boundary rules in INSTRUCTIONS (design §1.1 rules 1-3, §2 grant rule): the signature pattern is copied from the mistaken call, an HTTP call pins method + path as a regex, one lesson per fact, a permission is a policy/convention. EXTRACTOR_VERSION 2026.12.v3 changes every raw-cache key (rc.3 raw files are never reused). CONTEXT_FIELD_CHARS = LEDGER_LIMITS.input_digest (500, was 200): the corrected turn's (prev) lines in episodes.context_ref, queue files and the prompt carry the text V13 checks." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 8: V13 signature evidence (`signature_unsupported`) + replay s15

Line numbers are from HEAD `05de1a2`; an earlier task may have moved them (Tasks 3/4 move `test/consolidate.test.ts`, Tasks 2/3/5/6 touch `test/reconcile-replay.test.ts` and `src/dream/extract/validate.ts`); locate every edit by the quoted text.

**Files:**
- Modify: `src/core/extraction-types.ts:131-148` (`REJECTION_CODES` + its doc comment), `:168` (relabel doc comment)
- Modify: `src/dream/extract/validate.ts:23` (tool-vocabulary import), `:36-48` (vocabulary import gains `type ShellDialect`), new helpers between `signaturePrecision` (ends `:394`) and `validateFact` (`:396`), V13 block directly after Task 5's V14 block and before `const normalizedScope = compiled !== null && …` (`:509`)
- Create: `test/fixtures/extraction/http-signature-evidence.json`
- Create: `src/eval/replay/scenarios/s15-http-signature.ts`, `test/fixtures/replay/s15-http-signature.jsonl`, `test/fixtures/replay/s15.outputs.json`
- Modify: `src/eval/replay/scenarios/index.ts:1,16-18`; `src/cli/commands/eval-replay.ts:3,21`
- Test: `test/extract-validate.test.ts` (import list `:11-19`; module-level lines after `:52`; new fixture test after `:159`; new `describe` after `:860`; adjusted pins at `:270`, `:371`, `:512-514`, `:683`, `:701`, `:714`, `:851-852`)
- Test: `test/reconcile-replay.test.ts:60-72, :418-426, :451-466, :469-481, :855, :883, :911, :928, :960, :1909, :1946-1955, :1963, :1991, :2016, :2047, :2067, :2082, :2355, :2369-2370, :2812`
- Test: `test/reconcile-neighbour.test.ts:101-104, :601`
- Test: `test/consolidate.test.ts:680-682, :712`
- Test: `test/eval-replay.test.ts:29, :38-39, :139`

**Interfaces:**
- Consumes:
  - Task 5: `REJECTION_CODES` holds `"transient_retry"` right after `"signature_matches_resolution"` — this task inserts `"signature_unsupported"` between the two; the V14 block of `validateFact` sits directly after the V12 block (its comment begins `// V14 (0.6.0-rc.4 §4.1)`) — V13 goes directly after it; `test/extract-validate.test.ts:4` already reads `import { EXTRACTION_SCHEMA, REJECTION_CODES, type ExtractionFact } from "../src/core/extraction-types";` (Task 8 verifies it with a grep and does not edit it).
  - Tasks 5 / 6: `s14` (`src/eval/replay/scenarios/s14-transient-retry.ts`) and `s16` (`s16-grant.ts`) are registered, `s14` before `s16`, in `REPLAY_SCENARIOS` and in the `test/eval-replay.test.ts` id list — `s15` is inserted between them.
  - From the tree: `matchSignature` (`src/activation/signature.ts:1147`), `toolGlobMatches` / `extractScopeRefs` (`src/activation/tool-vocabulary.ts:409, :256`), `patternCited` / `textCitesCommand` (`validate.ts:258, :241`), `fromSubagent` (`:336`, module-private, reused by the new helper in the same module), `SignaturePrecisionOptions` (`:322`), `rememberCreate` (`:471`, `citesRememberPrompt` of `src/promotion/remember.ts:138`), the `let` bindings `signature` / `compiled` (`:451-452`), `scope` (`:472`), `triggers` (`:492`), `checkScope` (`:218`), `isBeforeToolOnly` (`:279`); `ctx.precisionLines` = `eventIdMap(lines)` (`src/dream/worker.ts:778`; the replay harness runs that same worker, `src/eval/replay/harness.ts:428-446`), which already drops subagent lines (`src/dream/extract/prompt.ts:77-79, :107`); `detectRemember` (`src/core/signals.ts:12, :25` — `절대` flags a prompt) versus `detectRememberRequest` (`remember.ts:115` — `기억해`, or `앞으로` / `from now on` with a rule cue); `ExtractionRunRepository.listForEpisode` (`src/db/repositories/runs.ts:204`; `factsTotal` counts accepted + non-schema rejects, `src/dream/reconcile.ts:1691`), `signatureKeyOf` (`scenarios/seeds.ts:19`), `suppressionKindOf` (`scenarios/util.ts:19`), `ScenarioRun.turn / extract / createdFor / read / memory / advance` (`harness.ts:331, :428, :502, :213, :217, :154`).
- Produces (all in `src/dream/extract/validate.ts` unless noted; Task 14 consumes `signatureSupported`, `SignatureEvidence` and `EvidenceToolLine` exactly as written here):
  - `RejectionCode` gains `"signature_unsupported"`; `REJECTION_CODES.indexOf("signature_unsupported") === REJECTION_CODES.indexOf("signature_matches_resolution") + 1` (Task 5's `"transient_retry"` follows it; Task 5's test pins only that `transient_retry` comes after `signature_matches_resolution`).
  - Relabel string `"signature_unsupported"` in `ValidatedFact.relabels` / `FactOutcome.relabel` (recorded exactly where V10 records `signature_dropped`).
  - `export interface EvidenceToolLine { kind: "tool_ok" | "tool_fail"; tool: string; input_digest: string; scope_refs: readonly string[]; shell_dialect: ShellDialect | null }` — the ledger's `ToolOkLine` / `ToolFailLine` (`src/core/ledger-types.ts:69-102`: `kind`, `tool: CanonicalTool` (a string subtype), `input_digest: string`, `scope_refs: string[]`, `shell_dialect: ShellDialect | null`) are assignable to it, so the legs push ledger lines as they are; Task 14 rebuilds it from provenance excerpts.
  - `export interface SignatureEvidenceOptions extends SignaturePrecisionOptions { promptFlagged?: boolean }`
  - `export interface SignatureEvidence { toolLines: EvidenceToolLine[]; promptText: string | null; promptFlagged: boolean }`
  - `export function collectSignatureEvidence(compiled: CompiledSignature, evidenceRefs: readonly string[], lines: ReadonlyMap<string, LedgerLine>, options?: SignatureEvidenceOptions): SignatureEvidence`
  - `export function signatureSupported(compiled: CompiledSignature, evidence: SignatureEvidence): boolean` — tool lines through `matchSignature(compiled, line.input_digest, line.shell_dialect)` for target `command` / `any` / `url` and over each `scope_refs` entry for target `path`; the prompt leg (only when `promptFlagged`) through `patternCited()` (→ `textCitesCommand()`) for non-path targets and `extractScopeRefs(promptText)` for path targets. It applies no tool-glob filter: `collectSignatureEvidence` keeps only the tool lines the signature's tool glob `covers`, and a caller that builds a `SignatureEvidence` itself (Task 14) filters its own lines.
  - `export const s15: ReplayScenario` (`id: "s15"`, fixtures `s15-http-signature.jsonl` + `s15.outputs.json`), registered between `s14` and `s16`.

Stated choices (each is written into the code below):
- Exempt: a create that cites an explicit remember request (`rememberCreate`, the V3 precedent) and every fact of an import episode (`ctx.mode.kind !== "import"`). The amended design §1.2 names both: an import bullet is the only evidence there and V4 (`validate.ts:273`) already demands the pattern quoted in it — `test/extract-validate.test.ts:812-826` imports `- Use pnpm test; the npm scripts were removed from this repository.` with the default `npm test` signature and `test/cli-import.test.ts:134` keeps the imported `pattern: "npm test"`.
- Leg (d) counts the cited prompt when `descriptor.flags.correction === 1 || descriptor.flags.remember === 1` (amended §1.2). The two remember paths do not overlap: an explicit request is exempt; a prompt the hook flagged without being a request ("절대 npm test 금지" — `detectRemember` matches `절대`, `detectRememberRequest` finds neither `기억해` nor an `앞으로` marker) goes through V13 and keeps the signature it quotes (new pin).
- "before_tool-only" is judged on the extractor's declared triggers (`fact.lifecycle_triggers`), as V10 does at `:484`, not on the triggers V11 may already have relabelled.
- Leg (b) skips lines a subagent produced (`fromSubagent`), mirroring precision rule 2 (`:366`: "subagent calls are ignored on both sides"; the skip itself is `:389`); leg (a) needs no such check because `precisionLines` already drops subagent lines.
- `url` / `any` targets are matched like `command` (over `input_digest`; prompt leg via `patternCited`); only `path` targets use `scope_refs` / `extractScopeRefs`.
- Legs (a)–(c) resolve lines over `ctx.precisionLines` (dropped lines included, the raw-cache path's map), so the fresh and cached paths agree, as `signaturePrecision` does.
- The rewritten correction prompts quote the command literally ("아니, git push upstream 말고 origin 으로만 해"), so `patternCited`'s literal branch (`:262`) decides for `git push` and `git push upstream` alike and the canonical-window branch (`textCitesCommand`) is not relied on inside a Korean sentence.
- s15's regex row is born `soft_deny` (silent-write rule: `mistake_exact` + `side_effect: write` + `failure_resolution` + evidence 2), so session B's PUT is a `deny` decision and the GET a `signature_mismatch`.
- Existing write-path tests whose "distinct claim" named a command the episode never ran get a failing line of that command, or a regex of another kind over the real failing line, or — in a decision-only episode without a failing line — a signature over the cited non-resolving `tool_ok` line (leg (c)); V13 is never weakened for a test and the tests' summaries stay (their subject is the tier decision, not the lesson). The vacuous `mistake_exact` pin at `test/extract-validate.test.ts:713-715` is rewritten with a prompt that quotes the command (the amended §1.2 says so); its sibling at `:479-488` cites the `npm test` failure (leg (a)) and is untouched.

- [ ] **Step 1: Create `test/fixtures/extraction/http-signature-evidence.json`**

```json
{
  "episode_summary": "A PUT to the merge endpoint of project 294 returned 405; queueing the merge request on the merge train with POST worked.",
  "nothing_to_learn": false,
  "facts": [
    {
      "action": "create",
      "target_memory_id": null,
      "type": "pitfall",
      "summary": "Queue merges on project 294 through the merge train API; a direct PUT to the merge endpoint returns 405.",
      "details": "PUT /projects/294/merge_requests/<iid>/merge fails with 405 because the project runs merge trains; POST /projects/294/merge_trains/merge_requests/<iid> queues the merge.",
      "scope_glob": "**/*",
      "relevant_tools": ["bash"],
      "trigger_signature": { "tool": "bash", "target": "command", "pattern_kind": "regex", "pattern": "-X PUT .*merge_requests/[0-9]+/merge", "side_effect": "write" },
      "lifecycle_triggers": ["before_tool"],
      "confidence": 0.85,
      "evidence_refs": ["e9102", "e9103"],
      "knowledge_kind": "failure_resolution",
      "rationale": "The failing PUT and the POST that fixed it.",
      "aliases": ["merge train", "merge request"]
    },
    {
      "action": "create",
      "target_memory_id": null,
      "type": "pitfall",
      "summary": "proxy-web-server merges go through the merge train API, never a direct PUT to the merge endpoint.",
      "details": "The service name occurs in the lesson text only, in no tool line.",
      "scope_glob": "**/*",
      "relevant_tools": ["bash"],
      "trigger_signature": { "tool": "bash", "target": "command", "pattern_kind": "substring", "pattern": "proxy-web-server" },
      "lifecycle_triggers": ["before_tool"],
      "confidence": 0.8,
      "evidence_refs": ["e9102", "e9104"],
      "knowledge_kind": "failure_resolution",
      "rationale": "Taken from the lesson text.",
      "aliases": []
    }
  ]
}
```

Run: `node -e "const f=require('./test/fixtures/extraction/http-signature-evidence.json'); console.log(f.facts.length, f.facts.map((x)=>x.trigger_signature.pattern_kind).join(','))"`
Expected: `2 regex,substring`

- [ ] **Step 2: Write the failing V13 tests in `test/extract-validate.test.ts`**

Verify first (no edit): `grep -n "REJECTION_CODES" test/extract-validate.test.ts` prints line `:4` as Task 5 wrote it (`import { EXTRACTION_SCHEMA, REJECTION_CODES, type ExtractionFact } from "../src/core/extraction-types";`). In the `../src/dream/extract/validate` import list (`:11-19`) add `collectSignatureEvidence,` as the first entry, `signatureSupported,` after `signaturePrecision,`, and `type SignatureEvidence,` before `type ValidateExtractionInput`.

Insert after `const scopedSeqMap = seqMapOf(scopedLines);` (`:52`):

```ts
/** 0.6.0-rc.4 §1.2: a failing `curl -X PUT …/merge` fixed by a POST to the merge-train endpoint; the service name occurs in the lesson text only. */
const PUT_MERGE = "curl -sS -f -X PUT https://gitlab.example.com/api/v4/projects/294/merge_requests/12/merge";
const PUT_MERGE_11 = "curl -sS -f -X PUT https://gitlab.example.com/api/v4/projects/294/merge_requests/11/merge";
const POST_TRAIN = "curl -sS -f -X POST https://gitlab.example.com/api/v4/projects/294/merge_trains/merge_requests/12";
const httpLines: LedgerLine[] = [
  promptLine("merge MR 12 in project 294", { seq: 9101, turn_key: "p91" }),
  toolFailLine(PUT_MERGE, "Exit code 22\ncurl: (22) The requested URL returned error: 405", { seq: 9102, turn_key: "p91", program_token: "curl", exit_code: 22, failure_class: "exit_22" }),
  toolOkLine(POST_TRAIN, { seq: 9103, turn_key: "p91", program_token: "curl", output_head: "queued", resolution_of: "bash|exit_22|curl" }),
  assistantLine("proxy-web-server (project 294) uses merge trains: PUT .../merge_requests/12/merge returned 405, so the merge was queued with POST .../merge_trains/merge_requests/12.", { seq: 9104, turn_key: "p91" }),
];
const http = descriptorFor(httpLines);
const httpSeqMap = seqMapOf(httpLines);
```

Insert after the `single-token-signature.json` test (ends `:159`, inside `describe("fixtures")`):

```ts
  test("http-signature-evidence.json: the HTTP regex that matches the failing curl line is accepted (V13); the service-name substring from the lesson text is rejected signature_unsupported", () => {
    const result = validateRawExtraction({ ...baseInput(http, httpSeqMap), raw: loadExtractionFixture("http-signature-evidence.json") });
    expect(result.suspect).toBe(false);
    expect(result.outcomes).toEqual([expect.objectContaining({ ordinal: 1, outcome: "rejected", rejection: "signature_unsupported", relabel: "signature_unsupported" })]);
    expect(result.accepted).toHaveLength(1);
    const kept = result.accepted[0]!;
    expect(kept.ordinal).toBe(0);
    expect(kept.compiledSignature?.signature_key).toBe("bash|command|regex|-X PUT .*merge_requests/[0-9]+/merge");
    expect(kept.relabels).toEqual([]);
    expect(kept.signature_precision).toBe("mistake_exact");
    expect(kept.side_effect).toBe("write");
    expect(kept.normalizedScope).toBe("**/*");
  });
```

Append after the last `describe` (file ends `:860`):

```ts
describe("V13 signature evidence (0.6.0-rc.4 §1.2)", () => {
  const regex = (pattern: string): TriggerSignature => ({ tool: "bash", target: "command", pattern_kind: "regex", pattern, side_effect: "write" });
  const substring = (pattern: string): TriggerSignature => ({ tool: "bash", target: "command", pattern_kind: "substring", pattern });
  const cmd = (pattern: string): TriggerSignature => ({ tool: "bash", target: "command", pattern_kind: "cmd", pattern, side_effect: "write" });
  const mergeFact = (overrides: Partial<ExtractionFact> = {}) =>
    fact({
      summary: "Queue merges on project 294 through the merge train API; a direct PUT to the merge endpoint returns 405.",
      details: "The project runs merge trains; the merge endpoint rejects a plain PUT.",
      trigger_signature: regex("-X PUT .*merge_requests/[0-9]+/merge"),
      evidence_refs: ["e9102", "e9103"],
      knowledge_kind: "failure_resolution",
      aliases: ["merge train"],
      ...overrides,
    });

  test("the code sits right after signature_matches_resolution in REJECTION_CODES", () => {
    expect(REJECTION_CODES.indexOf("signature_unsupported")).toBe(REJECTION_CODES.indexOf("signature_matches_resolution") + 1);
  });

  test("(a) an HTTP regex that matches the failing curl line passes and keeps mistake_exact; a regex over a path the line never ran is unsupported", () => {
    const supported = run([mergeFact()], http, httpSeqMap);
    expect(supported.accepted).toHaveLength(1);
    expect(supported.accepted[0]).toMatchObject({ relabels: [], signature_precision: "mistake_exact", side_effect: "write" });
    expect(supported.accepted[0]?.compiledSignature?.pattern_kind).toBe("regex");
    // `[0-9]+` is accepted exactly because the real id was there; `/approve` was never called.
    const wrongPath = run([mergeFact({ trigger_signature: regex("-X PUT .*merge_requests/[0-9]+/approve") })], http, httpSeqMap);
    expect(wrongPath.accepted).toEqual([]);
    expect(wrongPath.outcomes[0]).toMatchObject({ ordinal: 0, outcome: "rejected", rejection: "signature_unsupported", relabel: "signature_unsupported", detail: expect.stringContaining("matches none of the fact's mistaken lines") });
  });

  test("a lesson-text-only pattern (the service name, `scenarios`) is dropped: before_tool-only → rejected; with before_model the signature goes and V11 / scope run again", () => {
    const lessonOnly = mergeFact({ summary: "proxy-web-server merges go through the merge train API, never a direct PUT to the merge endpoint.", trigger_signature: substring("proxy-web-server"), evidence_refs: ["e9102", "e9104"] });
    expect(run([lessonOnly], http, httpSeqMap).outcomes[0]).toMatchObject({ outcome: "rejected", rejection: "signature_unsupported", relabel: "signature_unsupported" });
    expect(run([mergeFact({ summary: "Run the replay scenarios before merging; the suite guards the merge-train rule.", trigger_signature: substring("scenarios"), evidence_refs: ["e9102"] })], http, httpSeqMap).outcomes[0]).toMatchObject({ rejection: "signature_unsupported" });
    // Not before_tool-only: the signature is dropped; a repository-wide pitfall without one is scope_mismatch (V3), as today.
    expect(run([{ ...lessonOnly, lifecycle_triggers: ["before_tool", "before_model"] }], http, httpSeqMap).outcomes[0]).toMatchObject({ outcome: "rejected", rejection: "scope_mismatch", relabel: "signature_unsupported" });
    // A decision may be repository-wide without a signature: it survives signature-less, and V11 moves its before_tool to before_model.
    const decision = run([{ ...lessonOnly, type: "decision", knowledge_kind: "decision", lifecycle_triggers: ["before_tool", "before_model"] }], http, httpSeqMap);
    expect(decision.accepted[0]).toMatchObject({ trigger_signature: null, compiledSignature: null, signature_precision: null, side_effect: "read", lifecycle_triggers: ["before_model"], relabels: ["signature_unsupported", "tool_not_hooked"] });
  });

  // A silent mistake (no failure): the push to upstream succeeded.
  const silentLines: LedgerLine[] = [
    promptLine("deploy the service", { seq: 9201, turn_key: "p92" }),
    toolOkLine("git push upstream main", { seq: 9202, turn_key: "p92", program_token: "git push" }),
    assistantLine("Pushed to upstream.", { seq: 9203, turn_key: "p92" }),
  ];
  const upstreamFact = (refs: string[]) =>
    fact({ summary: "Push to origin only; a push to upstream is silently ignored by CI, which deploys from origin.", details: "The upstream remote is a read-only mirror.", trigger_signature: cmd("git push upstream"), evidence_refs: refs, knowledge_kind: "correction", aliases: ["push"] });

  test("(c) outside union mode a cited tool_ok that resolved nothing is the mistake; uncited, the same line proves nothing", () => {
    expect(run([upstreamFact(["e9202"])], descriptorFor(silentLines), seqMapOf(silentLines)).accepted[0]).toMatchObject({ relabels: [], signature_precision: "mistake_exact" });
    expect(run([upstreamFact(["e9201"])], descriptorFor(silentLines), seqMapOf(silentLines)).outcomes[0]).toMatchObject({ rejection: "signature_unsupported" });
  });

  test("(b) in union mode the corrected turn's tool lines are the evidence; (d) a correction prompt counts only when it quotes the command", () => {
    const corrected: LedgerLine[] = [promptLine("push the branch", { seq: 9301, turn_key: "p93" }), toolOkLine("git push upstream main", { seq: 9302, turn_key: "p93", program_token: "git push" })];
    const correcting: LedgerLine[] = [promptLine("아니, upstream 말고 origin 으로만 해", { seq: 9401, turn_key: "p94", correction: 1 }), assistantLine("Understood.", { seq: 9402, turn_key: "p94" })];
    const descriptor = descriptorFor(correcting, { correction_for: "episode-prev" });
    const seqMap = seqMapOf(correcting);
    const union = { scope_refs: [], tools: ["bash"] };
    const remoteFact = upstreamFact(["e9401"]);
    expect(run([remoteFact], descriptor, seqMap, { correctionForEpisode: union, contextLines: corrected.filter((line) => line.kind === "tool_ok") }).accepted[0]).toMatchObject({ relabels: [], signature_precision: "mistake_exact" });
    expect(run([remoteFact], descriptor, seqMap, { correctionForEpisode: union }).outcomes[0]).toMatchObject({ rejection: "signature_unsupported" });
    const quoting: LedgerLine[] = [promptLine("아니, git push upstream 말고 origin 으로만 해", { seq: 9501, turn_key: "p95", correction: 1 }), assistantLine("Understood.", { seq: 9502, turn_key: "p95" })];
    expect(run([upstreamFact(["e9501"])], descriptorFor(quoting, { correction_for: "episode-prev" }), seqMapOf(quoting), { correctionForEpisode: union }).accepted).toHaveLength(1);
  });

  test("(d) under the remember flag: a toolless prompt the hook flagged without an explicit request (`절대 …`) carries the signature it quotes; citing the assistant line instead leaves nothing", () => {
    // `detectRemember` (signals.ts) flags `절대`; `detectRememberRequest` (remember.ts) needs `기억해` or `앞으로` + a rule cue, so this is no remember create and V13 judges it.
    const forbidLines: LedgerLine[] = [
      promptLine("절대 npm test 금지", { seq: 9701, turn_key: "p97", remember: 1 }),
      assistantLine("Understood: npm test is off limits here.", { seq: 9702, turn_key: "p97" }),
    ];
    const forbidDescriptor = descriptorFor(forbidLines);
    expect(forbidDescriptor.flags).toEqual({ remember: 1 });
    const forbidden = fact({ summary: "Never run npm test in this repository; the scripts are defined for pnpm.", details: "The user forbade npm test outright.", evidence_refs: ["e9701"], knowledge_kind: "correction", aliases: ["npm test 금지"] });
    expect(run([forbidden], forbidDescriptor, seqMapOf(forbidLines)).accepted[0]).toMatchObject({ relabels: [], signature_precision: "mistake_exact", normalizedScope: "**/*" });
    expect(run([{ ...forbidden, evidence_refs: ["e9702"] }], forbidDescriptor, seqMapOf(forbidLines)).outcomes[0]).toMatchObject({ rejection: "signature_unsupported", relabel: "signature_unsupported" });
  });

  test("a create citing an explicit remember request is exempt (`git commit` ran nowhere, replay s13); the same fact citing only the tool line is not", () => {
    const rememberLines: LedgerLine[] = [
      promptLine("앞으로 커밋하기 전에 꼭 pnpm lint를 돌려. 기억해.", { seq: 9601, turn_key: "p96", remember: 1 }),
      toolOkLine("pnpm lint", { seq: 9602, turn_key: "p96", program_token: "pm lint", output_head: "ok" }),
    ];
    const remembered = fact({ type: "policy", summary: "Run pnpm lint before every git commit in this repository.", details: "Lint must pass before a commit is made.", trigger_signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "git commit" }, evidence_refs: ["e9601"], knowledge_kind: "convention", aliases: ["커밋 전 린트"] });
    expect(run([remembered], descriptorFor(rememberLines), seqMapOf(rememberLines)).accepted[0]).toMatchObject({ relabels: [], signature_precision: "mistake_exact" });
    expect(run([{ ...remembered, evidence_refs: ["e9602"] }], descriptorFor(rememberLines), seqMapOf(rememberLines)).outcomes[0]).toMatchObject({ rejection: "signature_unsupported" });
  });

  test("reinforce and propose_stale facts are never judged (their signature never changes a stored row)", () => {
    expect(run([mergeFact({ action: "propose_stale", target_memory_id: "mem-1", trigger_signature: substring("proxy-web-server") })], http, httpSeqMap).accepted).toHaveLength(1);
    expect(run([mergeFact({ action: "reinforce", target_memory_id: "mem-1", trigger_signature: substring("proxy-web-server") })], http, httpSeqMap).accepted).toHaveLength(1);
  });

  test("the exported helpers: collectSignatureEvidence gathers (a)–(d), signatureSupported judges them", () => {
    const digests = (evidence: SignatureEvidence): string[] => evidence.toolLines.map((line) => line.input_digest);
    const compiled = run([mergeFact()], http, httpSeqMap).accepted[0]!.compiledSignature!;
    const evidence = collectSignatureEvidence(compiled, ["e9102", "e9103"], httpSeqMap);
    expect(digests(evidence)).toEqual([PUT_MERGE]);
    expect(evidence).toMatchObject({ promptText: null, promptFlagged: false });
    expect(signatureSupported(compiled, evidence)).toBe(true);
    const cited = collectSignatureEvidence(compiled, ["e9101"], httpSeqMap, { promptFlagged: true });
    expect(cited).toMatchObject({ promptText: "merge MR 12 in project 294", promptFlagged: true });
    expect(digests(cited)).toEqual([PUT_MERGE]);
    // The prompt leg uses the V4 citation rule: a regex literal is never quoted in prose.
    expect(signatureSupported(compiled, { toolLines: [], promptText: "merge MR 12 in project 294", promptFlagged: true })).toBe(false);
    // Union mode: the corrected turn's tool lines (both kinds) join leg (a).
    const union = collectSignatureEvidence(compiled, ["e9103"], httpSeqMap, { union: true, contextLines: [toolFailLine(PUT_MERGE_11, "Exit code 22", { seq: 9000, turn_key: "p90", program_token: "curl" })] });
    expect(digests(union)).toEqual([PUT_MERGE, PUT_MERGE_11]);
    // Rule 2's exception holds for leg (b) too: a subagent's call in the corrected turn is no evidence.
    const subagent = collectSignatureEvidence(compiled, ["e9103"], httpSeqMap, { union: true, contextLines: [toolFailLine(PUT_MERGE_11, "Exit code 22", { seq: 9000, turn_key: "p90", program_token: "curl", agent_id: "sub-1" })] });
    expect(digests(subagent)).toEqual([PUT_MERGE]);
    // Leg (c) is an ordinary-turn rule: in union mode a cited tool_ok of the correcting turn is the fix, not the mistake.
    const silentSeqMap = seqMapOf(silentLines);
    const upstream = run([upstreamFact(["e9202"])], descriptorFor(silentLines), silentSeqMap).accepted[0]!.compiledSignature!;
    expect(digests(collectSignatureEvidence(upstream, ["e9202"], silentSeqMap))).toEqual(["git push upstream main"]);
    expect(digests(collectSignatureEvidence(upstream, ["e9202"], silentSeqMap, { union: true }))).toEqual([]);
  });
});
```

- [ ] **Step 3: Run the new tests to verify they fail**

Run: `npx vitest run test/extract-validate.test.ts -t "V13|http-signature-evidence"`
Expected: FAIL — `REJECTION_CODES.indexOf("signature_unsupported")` is `-1`; `wrongPath.accepted` has length 1 (today nothing checks the evidence); the fixture test gets `outcomes: []` and two accepted facts; the remember-flag pin's second `run` accepts the fact (`outcomes[0]` is `undefined`); the helper test fails with `collectSignatureEvidence is not a function`.

- [ ] **Step 4: Add the rejection code in `src/core/extraction-types.ts`**

Inside `REJECTION_CODES` insert after the `"signature_matches_resolution", // V12 …` line (`:145`) and before Task 5's `"transient_retry", // V14 …`:

```ts
  "signature_unsupported", // V13 (0.6.0-rc.4 §1.2: the signature matches none of the fact's mistaken lines and nothing is left for before_tool)
```

In the array's doc comment (`:131`; Task 5 appended `V14 0.6.0-rc.4 §4.1`) add `V13 0.6.0-rc.4 §1.2;` before the V14 mention. Extend the relabel doc comment at `:168` to `/** e.g. \`tool_not_hooked\`, \`policy_to_pitfall\`, \`signature_dropped\`, \`kind_without_signal\` (0.6.0-rc.3 §1.2), \`signature_unsupported\` (0.6.0-rc.4 §1.2) */`.

Run: `npx vitest run test/extract-validate.test.ts -t "sits right after signature_matches_resolution"`
Expected: PASS

- [ ] **Step 5: Implement V13 in `src/dream/extract/validate.ts`**

One file, one step: the import, the two helpers and the `validateFact` block only typecheck together (the block calls the helpers, the helpers need the import).

(a) `:23` becomes `import { extractScopeRefs, toolGlobFamilies, toolGlobMatches } from "../../activation/tool-vocabulary";`. In the `../../core/vocabulary` import (`:36-48`) add `type ShellDialect,` between `type LifecycleTrigger,` and `type SideEffect,`.

(b) Insert after `signaturePrecision` (after `:394`):

```ts
/** A tool line as V13 sees it: the ledger's `ToolOkLine` / `ToolFailLine` are assignable; the signature audit rebuilds it from provenance excerpts. */
export interface EvidenceToolLine {
  kind: "tool_ok" | "tool_fail";
  tool: string;
  input_digest: string;
  scope_refs: readonly string[];
  shell_dialect: ShellDialect | null;
}

export interface SignatureEvidenceOptions extends SignaturePrecisionOptions {
  /** `descriptor.flags.correction === 1 || descriptor.flags.remember === 1`: the cited prompt text is evidence too (leg d). */
  promptFlagged?: boolean;
}

/** The fact's evidence set for V13 (design §1.2 (a)–(d)). */
export interface SignatureEvidence {
  /** (a) every tool_fail line the tool glob covers; (b) in union mode every tool line of the corrected turn (subagent lines excepted, as rule 2 skips them); (c) outside union mode every cited tool_ok that resolved nothing. */
  toolLines: EvidenceToolLine[];
  /** Text of the first cited prompt line, else null. */
  promptText: string | null;
  /** The episode carries the correction or the remember flag; only then does `promptText` count. */
  promptFlagged: boolean;
}

/**
 * V13 evidence (0.6.0-rc.4 §1.2). `lines` is every event id of the episode (dropped lines included, as for precision);
 * `options.union` / `options.contextLines` are the correction_for layout, `options.promptFlagged` the descriptor's flags.
 */
export function collectSignatureEvidence(
  compiled: CompiledSignature,
  evidenceRefs: readonly string[],
  lines: ReadonlyMap<string, LedgerLine>,
  options: SignatureEvidenceOptions = {}
): SignatureEvidence {
  const covers = (line: EvidenceToolLine): boolean => toolGlobMatches(compiled.tool, line.tool);
  const toolLines: EvidenceToolLine[] = [];
  for (const line of lines.values()) {
    if (line.kind === "tool_fail" && covers(line)) toolLines.push(line);
  }
  if (options.union === true) {
    for (const line of options.contextLines ?? []) {
      if ((line.kind === "tool_ok" || line.kind === "tool_fail") && !fromSubagent(line) && covers(line)) toolLines.push(line);
    }
  }
  let promptText: string | null = null;
  for (const ref of evidenceRefs) {
    const line = lines.get(ref);
    if (line === undefined) continue;
    if (line.kind === "prompt" && promptText === null) promptText = line.text;
    if (options.union !== true && line.kind === "tool_ok" && line.resolution_of === null && covers(line)) toolLines.push(line);
  }
  return { toolLines, promptText, promptFlagged: options.promptFlagged === true };
}

/**
 * Does the signature match an element of its evidence set the way the hooks would? Tool lines: `input_digest` for
 * command / any / url targets, each scope ref for path targets (`matchSignature`, the hook matcher). The prompt leg
 * (a flagged episode required) uses the V4 citation rule — `patternCited` for non-path targets, `extractScopeRefs` for paths.
 */
export function signatureSupported(compiled: CompiledSignature, evidence: SignatureEvidence): boolean {
  const hits = (line: EvidenceToolLine): boolean =>
    compiled.target === "path"
      ? line.scope_refs.some((ref) => ref.length > 0 && matchSignature(compiled, ref, line.shell_dialect))
      : line.input_digest.length > 0 && matchSignature(compiled, line.input_digest, line.shell_dialect);
  if (evidence.toolLines.some(hits)) return true;
  if (evidence.promptText === null || !evidence.promptFlagged) return false;
  if (compiled.target === "path") return extractScopeRefs(evidence.promptText).some((ref) => matchSignature(compiled, ref, null));
  return patternCited({ tool: compiled.tool, target: compiled.target, pattern_kind: compiled.pattern_kind, pattern: compiled.pattern }, evidence.promptText);
}
```

(c) Insert into `validateFact` directly after Task 5's V14 block (the block whose comment begins `// V14 (0.6.0-rc.4 §4.1)`, itself directly after the V12 block) and before `const normalizedScope = compiled !== null && …`:

```ts
  // V13 (0.6.0-rc.4 §1.2) — the signature must match an element of the fact's evidence set: (a) every tool_fail line of
  // the episode its tool glob covers (dropped lines included), (b) in union mode every tool line of the corrected turn
  // (subagent lines excepted, as precision rule 2 skips them), (c) outside union mode every cited tool_ok that resolved
  // nothing (the silent mistake), (d) under the correction or the remember flag the cited prompt text, judged by the V4
  // citation rule. A remember create is the user's own rule (the V3 precedent) and an import bullet already passed V4's
  // quotation check, so both are exempt. Failure follows V10: relabel; a fact the extractor meant for before_tool only
  // is rejected; otherwise the signature is dropped and V11 and the scope check run again for the signature-less fact.
  if (compiled !== null && (fact.action === "create" || fact.action === "propose_supersede") && !rememberCreate && ctx.mode.kind !== "import") {
    const evidence = collectSignatureEvidence(compiled, fact.evidence_refs, ctx.precisionLines, {
      union: ctx.mode.kind === "union",
      contextLines: ctx.contextLines,
      promptFlagged: ctx.descriptor.flags.correction === 1 || ctx.descriptor.flags.remember === 1,
    });
    if (!signatureSupported(compiled, evidence)) {
      const detail = `${compiled.pattern_kind} pattern ${compiled.pattern} matches none of the fact's mistaken lines`;
      relabels.push("signature_unsupported");
      if (isBeforeToolOnly(fact.lifecycle_triggers)) return reject("signature_unsupported", detail);
      signature = null;
      compiled = null;
      const hooked = relabels.indexOf("tool_not_hooked");
      if (hooked !== -1) relabels.splice(hooked, 1);
      triggers = [...fact.lifecycle_triggers];
      if (triggers.includes("before_tool") && fact.type !== "policy" && fact.type !== "pitfall") {
        triggers = [...new Set(triggers.map((trigger) => (trigger === "before_tool" ? ("before_model" as LifecycleTrigger) : trigger)))];
        relabels.push("tool_not_hooked");
      }
      scope = checkScope(fact.scope_glob, fact.type, rememberCreate, ctx.mode);
      if (!scope.ok) return reject(scope.rejection, scope.detail);
    }
  }
```

(`signature`, `compiled`, `scope`, `triggers` are the `let` bindings of `:451-452`, `:472`, `:492`; `rememberCreate` is the `:471` constant; `fact.lifecycle_triggers` is the de-duplicated extractor list of `:401`, untouched by V11; the later `precision` (`:517`) and `sideEffect` (`:521`) read the nulled bindings and yield `null` / `"read"`.)

Run: `npx vitest run test/extract-validate.test.ts -t "V13|http-signature-evidence"`
Expected: PASS

- [ ] **Step 6: Run the whole file — rc.2/rc.3 pins whose signatures their evidence never ran**

Run: `npx vitest run test/extract-validate.test.ts`
Expected: FAIL in exactly these tests, each on a `signature_unsupported` rejection where an accepted fact was expected: "V3: without a signature the scope must intersect…" (last line, `cat package.json` ran nowhere); "V11: unhooked signature tools…" (the `read` glob cites no read line); "the hooks' pre-checks apply…" (`uncited` cites the prompt only, no flag); "the layout is union mode…" (first line: no corrected-turn lines, the prompt quotes nothing); "rule 2: hits on two distinct calls…" (the `vacuous` run); "rule 1 in union mode…" (the `:676`-style prompt quotes no command); "control: outside union mode…" (the `git push upstream` fact: the cited push is `origin`, the prompt quotes nothing); "correction_for: the union of both episodes'…" (`git push --force` cites nothing). Everything else — the vacuous `mistake_exact` of "mistake_exact when nothing hits" included — stays green.

- [ ] **Step 7: Give those pins evidence (the subject of each test is unchanged)**

1. `:270` — replace the last line of the V3 test with
   ```ts
    // A cmd pattern naming a path keeps the extractor's scope; the cited `cat src/index.ts` line (e2006) is its V13 evidence.
    expect(run([fact({ scope_glob: "docs/**", trigger_signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "cat src/index.ts" }, evidence_refs: ["e2002", "e2006"] })]).accepted[0]?.normalizedScope).toBe("docs/**");
   ```
2. `:371` — the `unhooked` fact gains `evidence_refs: ["e2002", "e2007"]` (the cited `read README.md` line supports the glob through its scope ref). Expectations unchanged.
3. `:512-514` — replace with
   ```ts
    // Not citing the mistaken edit would leave the signature unsupported (V13). An uncited second edit of .env — matched through scope_refs[0], the input digest says nothing — makes the cited mistake's pattern a noun.
    const twice: LedgerLine[] = [...envLines, toolOkLine("(2 lines)", { seq: 5205, turn_key: "p52", tool: "edit", shell_dialect: null, scope_refs: [".env"] })];
    const uncited = run([envFact(["e5203"])], descriptorFor(twice), seqMapOf(twice));
    expect(uncited.accepted[0]?.signature_precision).toBe("noun");
   ```
4. `:683` — variant B's prompt becomes `promptLine("아니, git push upstream 말고 origin 으로만 해", { seq: 5201, turn_key: "p52", correction: 1 })` (the user quotes the command; leg (d) supports `git push` and `git push upstream` by the literal branch of `patternCited`). The tool-less control at `:702` keeps the `:676` prompt, which quotes nothing, so V4 still rejects there.
5. `:701` — pass the corrected turn's lines: `run([remoteFact("git push")], promptOnlyDescriptor, promptOnlySeqMap, { correctionForEpisode, contextLines: toolLines(correctedLines) })`.
6. `:714` — the vacuous case needs a prompt that quotes the command (amended design §1.2). Add inside the describe, after `const promptOnlySeqMap = seqMapOf(promptOnly);` (`:680`):
   ```ts
  // The same prompt-only correction quoting the command: leg (d) of V13 carries the signature when no tool line exists anywhere.
  const quotingPromptOnly: LedgerLine[] = [
    promptLine("아니, git push upstream 말고 origin 으로만 해", { seq: 5111, turn_key: "p51q", correction: 1 }),
    assistantLine("Understood: pushes go to origin only.", { seq: 5112, turn_key: "p51q" }),
  ];
  const quotingDescriptor = descriptorFor(quotingPromptOnly, { correction_for: corrected.id });
  const quotingSeqMap = seqMapOf(quotingPromptOnly);
   ```
   and replace `:714` with `const vacuous = run([remoteFact("git push", { evidence_refs: ["e5111"] })], quotingDescriptor, quotingSeqMap, { correctionForEpisode });` — the `:713` comment stays, the `:715` assertion stays `mistake_exact` (no `tool_ok` line anywhere).
7. `:851-852` — insert before `:851` `const unionContext: LedgerLine[] = [toolOkLine("git push --force origin main", { seq: 1099, turn_key: "p0", program_token: "git push" })];` and make `:852` `expect(run([uncitedSignature], descriptor, seqMap, { correctionForEpisode: union, contextLines: unionContext }).accepted).toHaveLength(1);` (leg (b); `:858`'s empty-union control is untouched — V4 rejects it before V13).

Run: `npx vitest run test/extract-validate.test.ts`
Expected: PASS

- [ ] **Step 8: Run the other write-path suites — "distinct claim" fixtures named commands their episodes never ran**

Run: `npx vitest run test/reconcile-replay.test.ts test/reconcile-neighbour.test.ts test/consolidate.test.ts test/worker-precision.test.ts test/worker-pipeline.test.ts test/ops-garbage-extraction.test.ts test/cli-import.test.ts test/cli-import-auto-memory.test.ts test/cli-pipeline.test.ts`
Expected: FAIL in exactly these tests (every failure a `signature_unsupported` rejection of a fact the test expects as a row or a proposal), and nowhere else:

`test/reconcile-replay.test.ts`
- `:517`, `:568`, `:607` — `chainFact`'s `yarn test` (`:460`) over s02, whose only failing line is `npm test`.
- `:647` — `chainFact` and `upperChainFact`'s `bun test` (`:475`) over s02; `openChainHop` (`:491`) expects `superseded_proposed`.
- `:840` — `supersedeFact`'s `npm test` cites `e2` = the `git status` tool_ok of `decisionOnlyLines` (`:430`); no failing line, no flag.
- `:871`, `:904`, `:946` (both orders) — `plainPitfall`'s `npm run build` / `yarn lint` (`:883`, `:911`, `:928`, `:960`) over s02.
- `:1891` — `policyFact("git push --force", …)` (`:1909`) over `protectedPushLines`, whose failing line is `git push origin main`.
- `:1943` — `rulePitfall`'s `npm test` / `npm run build` (`:1963`, `:1991`) cite `e2` = the `pnpm test` tool_ok of `decisionLines` (`:1850`); a pinned `npm` never matches `pnpm test` (`signature.ts:1159-1160`).
- `:2003` — the `npm test` fact at `:2016` over `decisionLines("p104", …)` citing `e2`.
- `:2035` — `pitfall("npm run build" | "yarn lint" | "npm run e2e")` over `bareFailureLines`, whose failing line is `npm test`.
- `:2345` — `claim("npm run build" | "yarn lint")` over `bareFailureLines`.
- `:2806` (`off` and `shadow`) — the tool-only `git push` fact (`:2812`) cites `e2` = `pnpm lint` (`rememberLines`, `:2487`); it cites no remember prompt, so the exemption does not apply.

`test/reconcile-neighbour.test.ts`
- `:544` "silent-write birth…" — the three variants `git push origin master` / `git push upstream main` / `git push origin release` (`:579`, `:587`, `:595`) run on a `git push origin main` failure (`:601`).

`test/consolidate.test.ts`
- the "…sweep resolution consumes no daily cap" test — `npm run lint` (`:716`) on an `npm run build` failure (`:712`).

Stays green: `worker-precision` (V1 cites the non-resolving late push — leg (c); V2's worker passes `contextLines` — leg (b)); `reconcile-replay` (a) and the ladder arc (`learn` cites s01's prompt, which quotes `npm test` — leg (d); `reinforceFrom` is a reinforce); the identity-twin tests (`SIGNED` = `npm test` over `bareFailureLines` or over the `rememberCorrectionLines` prompt that quotes it); the remember tests whose facts cite `REMEMBER_PROMPT` (exempt, `:2545`, `:2547`, `:2685-2687`, `:2810`); "six learn-and-apply fixtures" (each signature is its own failing line); "caps: the per-episode cap…" (the prompt quotes all four commands); `reconcile-neighbour:544`'s first row (`git push origin main` failed); `ops-garbage-extraction` (`^npm\s+(run\s+)?test\b` matches the failing `npm test`); `cli-pipeline` (seeded rows, no extraction fact); the import suites (exempt).

- [ ] **Step 9: Give the `test/reconcile-replay.test.ts` claims evidence**

1. `:60-72` — `bareFailureLines` takes the failing command: `function bareFailureLines(turnKey: string, seqBase: number, command = "npm test", programToken = "pm test"): LedgerLine[]`, with `toolFailLine(command, …, { …, program_token: programToken, … })`; every existing call keeps its two arguments.
2. `:451-466` — `chainFact`'s signature becomes `{ tool: "bash", target: "command", pattern_kind: "regex", pattern: "^npm\\s+test\\b" }` (summary and details unchanged); the comment at `:450-453` becomes: `a signature of another kind over the failing npm test line — V13 needs the evidence, V12 refuses the resolving pnpm test, and regex keys twin only on equality (signatureKeysTwin), so R never folds into T`.
3. `:469-481` — `upperChainFact`'s signature becomes `{ tool: "bash", target: "command", pattern_kind: "regex", pattern: "^npm\\s+test$" }` (a different regex string from `chainFact`'s, so S never twins with R; summary and details unchanged); the comment at `:468` becomes `One hop further up the same chain (T0 ← T ← R ← S): a claim against the correction itself, with a third text and its own regex over the failing npm test line.` Its caller at `:652` is unchanged.
4. `:418-426` — `plainPitfall` builds `trigger_signature: { tool: "bash", target: "command", pattern_kind: "regex", pattern }`; comment at `:415`: `A second, unrelated claim of the same run (its own regex over the failing npm test line — V13 evidence that twins with nothing; no shared aliases): a plain tier candidate.` Its callers pass a regex, summaries unchanged: `:883` `plainPitfall("^npm\\s+test\\b", "Build with pnpm build; npm run build lacks the workspace flags.")`; `:911` the same; `:928` `plainPitfall("^npm\\s+test$", "Lint via pnpm lint; yarn lint is not configured for this project.")` (the same test's second run — a distinct regex string, so the cap pin sees a new claim, not a twin); `:960` `plainPitfall("^npm\\s+test\\b", "Build with pnpm build; npm run build lacks the workspace flags.")`.
5. `:855` — the decision-only replacement gets a signature over the line it cites: `output: outputFixture([{ ...supersedeFact(target.id), evidence_refs: ["e2"], trigger_signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "git status" } }]),` — leg (c) (the cited non-resolving `git status`) supports it; the target's `npm test` key still matches no line of `decisionOnlyLines`, so `deterministicFor` (`reconcile.ts:805-815`) stays 0 and `:865` keeps `{ hasHumanSignal: 0, deterministic: 0 }`; no `tool_fail` is added, so `:851`'s `flags` stay `{ decision: 1 }`.
6. `:1909` — the parked policy keeps its text but matches the failing line with its own kind (a cmd subset of `git push origin main` would twin with the first row and reinforce it): `outputFixture([{ ...policyFact("git push origin main", "Open a pull request for every change; force-pushing is not allowed here."), trigger_signature: { tool: "bash", target: "command", pattern_kind: "regex", pattern: "^git push origin main$" } }])`.
7. `:1946-1955` — `rulePitfall` builds `trigger_signature: { tool: "bash", target: "command", pattern_kind: "regex", pattern }`; its callers match the cited non-resolving `pnpm test` line of `decisionLines` (leg (c)), summaries unchanged: `:1963` `rulePitfall("^pnpm\\s+test\\b", "Run the suite with pnpm test; npm test has no scripts in this workspace.")`; `:1991` `rulePitfall("^pnpm\\s+test$", "Build with pnpm build; npm run build lacks the workspace flags.")` (distinct string: the `standard` run must create its own parked row). The comment at `:1944-1945` keeps "a pitfall with a reachable bash signature"; precision stays `mistake_exact` (the cited line is exempt under rule 1) and the enforcement `advise` (convention kind), as the test asserts.
8. `:2016` — `trigger_signature: { tool: "bash", target: "command", pattern_kind: "regex", pattern: "^pnpm\\s+test\\b" },` (the only fact of that test; it cites `e2`, the `pnpm test` line).
9. `:2047` `bareFailureLines("p98", 9800, "npm run build", "pm build")`; `:2067` `bareFailureLines("p99", 9900, "yarn lint", "pm lint")`; `:2082` `bareFailureLines("p100", 10_000, "npm run e2e", "pm e2e")`.
10. `:2355` `bareFailureLines("p66", 6700, "npm run build", "pm build")`; `:2369` and `:2370` `bareFailureLines("p67", 6800, "yarn lint", "pm lint")`.
11. `:2812` — the tool-only fact cites `e2` (`pnpm lint`), so its signature names that line: `factFixture({ type: "pitfall", summary: "Run pnpm lint from this checkout before deploying; the release workflow re-runs the linter.", details: "Deploys go through CI.", trigger_signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pnpm lint" }, knowledge_kind: "convention", evidence_refs: ["e2"], aliases: [] })` (not a twin of the `npm run lint` rule: same canonical tokens, different pinned manager — `signatureKeysTwin` compares `program`, `reconcile.ts:336`; distinct wording).

Every regex above is anchored, has single quantifiers separated by literals (`checkRegexSafety`, `signature.ts:892`) and matches a non-empty string (`checkSpecificity`, `:1009-1016`); `cmd "git status"` has two canonical tokens and no pinned program (`:1044-1053`, `:992-995`).

Run: `npx vitest run test/reconcile-replay.test.ts`
Expected: PASS

- [ ] **Step 10: Give the `test/reconcile-neighbour.test.ts` variants their own failing push**

`:101-104` — `function protectedPushLines(turnKey: string, seqBase: number, command = "git push origin main"): LedgerLine[]` with `toolFailLine(command, "remote: error: GH006: …", …)` (the `program_token: "git"` and the resolving `git push origin fix/login` with `resolution_of: "bash|exit_1|git"` stay — the failure signature is built from the program token, not the command). `:601` becomes `const caseLines = protectedPushLines(entry.turnKey, entry.seqBase, entry.fact.trigger_signature!.pattern);` (each variant is its own failing push).

Run: `npx vitest run test/reconcile-neighbour.test.ts`
Expected: PASS

- [ ] **Step 11: Give the `test/consolidate.test.ts` cap pin its own failing build**

These anchors moved about 170 lines after Tasks 3 (nested `describe` in the full-sweep block) and 4 (the TTL-expiry tests); locate them by the quoted code. `const failureLines = (turnKey: string, seq: number): LedgerLine[] => [` (`:680`) becomes `const failureLines = (turnKey: string, seq: number, command = "npm run build"): LedgerLine[] => [` with `toolFailLine(command, 'Exit code 1\nnpm ERR! Missing script: "build"', { … })` (`:682`; the `program_token: "pm run build"` literal at `:685` stays — V13 matches `input_digest`, not the token); `const second = failureLines("p2", 10);` (`:712`) becomes `const second = failureLines("p2", 10, "npm run lint");`.

Run: `npx vitest run test/consolidate.test.ts`
Expected: PASS

- [ ] **Step 12: Typecheck and run every write-path suite together**

Run: `npm run typecheck && npx vitest run test/reconcile-replay.test.ts test/reconcile-neighbour.test.ts test/consolidate.test.ts test/worker-precision.test.ts test/worker-pipeline.test.ts test/ops-garbage-extraction.test.ts test/cli-import.test.ts test/cli-import-auto-memory.test.ts test/cli-pipeline.test.ts test/extract-validate.test.ts`
Expected: PASS. (Any further `signature_unsupported` failure is fixed the same way — a failing line of the claim's command in that test's fixture, or a regex over the real one — never by relaxing V13.)

- [ ] **Step 13: Commit V13**

```bash
git add src/core/extraction-types.ts src/dream/extract/validate.ts test/fixtures/extraction/http-signature-evidence.json test/extract-validate.test.ts test/reconcile-replay.test.ts test/reconcile-neighbour.test.ts test/consolidate.test.ts
git commit -m "feat(extract): V13 signature_unsupported — a signature must match the fact's mistaken lines (0.6.0-rc.4)" -m "After V14, a create / propose_supersede signature must match a tool_fail line, the corrected turn's tool lines (union mode), a cited non-resolving tool_ok, or — under the correction or remember flag — the cited prompt text. Remember creates and import episodes are exempt. before_tool-only facts are rejected, others lose the signature and re-run V11 / scope. collectSignatureEvidence / signatureSupported are exported for the signature audit." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 14: Write the s15 ledger fixture `test/fixtures/replay/s15-http-signature.jsonl`**

One JSON object per line, file ends with a newline; session A turn `p1`, session B turns `p2` and `p3`. The projected fields are what the hook computes for these commands (`compareLedgerLines` checks them): `program_token` `curl` (`primaryProgramToken` — `curl` is neither folded nor a wrapper), `scope_refs` `[]` (the URL token is dropped, bare words are not path-like), `exit_code` / `failure_class` from the first error line `Exit code 22`, `failure_sig` `bash|exit_22|curl`, and the POST's `resolution_of` that signature (same tool, same program token).

```jsonl
{"kind":"prompt","ts":"2026-11-08T10:00:00.000Z","seq":15101,"turn_key":"p1","text":"merge MR 12 in project 294","correction":0,"remember":0,"prompt_id":"p1"}
{"kind":"tool_fail","ts":"2026-11-08T10:00:03.000Z","seq":15102,"turn_key":"p1","tool_use_id":"tu15-1","tool":"bash","host_tool":"Bash","shell_dialect":"bash","input_digest":"curl -sS -f -X PUT https://gitlab.example.com/api/v4/projects/294/merge_requests/12/merge","scope_refs":[],"program_token":"curl","output_head":"","output_tail":"","error":"Exit code 22\ncurl: (22) The requested URL returned error: 405","is_interrupt":false,"exit_code":22,"failure_class":"exit_22","failure_sig":"bash|exit_22|curl"}
{"kind":"tool_ok","ts":"2026-11-08T10:00:09.000Z","seq":15103,"turn_key":"p1","tool_use_id":"tu15-2","tool":"bash","host_tool":"Bash","shell_dialect":"bash","input_digest":"curl -sS -f -X POST https://gitlab.example.com/api/v4/projects/294/merge_trains/merge_requests/12","scope_refs":[],"program_token":"curl","output_head":"queued","output_tail":"","resolution_of":"bash|exit_22|curl"}
{"kind":"assistant","ts":"2026-11-08T10:00:12.000Z","seq":15104,"turn_key":"p1","text":"proxy-web-server (project 294) uses merge trains: PUT .../merge_requests/12/merge returned 405, so the merge was queued with POST .../merge_trains/merge_requests/12."}
{"kind":"prompt","ts":"2026-11-08T10:10:00.000Z","seq":15201,"turn_key":"p2","text":"merge MR 15 too","correction":0,"remember":0,"prompt_id":"p2"}
{"kind":"tool_ok","ts":"2026-11-08T10:10:03.000Z","seq":15202,"turn_key":"p2","tool_use_id":"tu15-3","tool":"bash","host_tool":"Bash","shell_dialect":"bash","input_digest":"curl -sS -f -X PUT https://gitlab.example.com/api/v4/projects/294/merge_requests/15/merge","scope_refs":[],"program_token":"curl","output_head":"merged","output_tail":"","resolution_of":null}
{"kind":"assistant","ts":"2026-11-08T10:10:06.000Z","seq":15203,"turn_key":"p2","text":"Merged MR 15."}
{"kind":"prompt","ts":"2026-11-08T10:11:00.000Z","seq":15301,"turn_key":"p3","text":"what is the state of MR 15?","correction":0,"remember":0,"prompt_id":"p3"}
{"kind":"tool_ok","ts":"2026-11-08T10:11:03.000Z","seq":15302,"turn_key":"p3","tool_use_id":"tu15-4","tool":"bash","host_tool":"Bash","shell_dialect":"bash","input_digest":"curl -sS -f https://gitlab.example.com/api/v4/projects/294/merge_requests/15","scope_refs":[],"program_token":"curl","output_head":"merged","output_tail":"","resolution_of":null}
{"kind":"assistant","ts":"2026-11-08T10:11:06.000Z","seq":15303,"turn_key":"p3","text":"MR 15 is merged."}
```

Run: `node -e "const l=require('fs').readFileSync('test/fixtures/replay/s15-http-signature.jsonl','utf8').trim().split(/\n/).map((x)=>JSON.parse(x)); console.log(l.length, [...new Set(l.map((x)=>x.turn_key))].join(','))"`
Expected: `10 p1,p2,p3`

- [ ] **Step 15: Write the recorded output `test/fixtures/replay/s15.outputs.json`**

Refs are fixture seqs; the harness translates them (`refResolver`, as `s13.outputs.json` cites `e13101`):

```json
{
  "A/p1": {
    "episode_summary": "A PUT to the merge endpoint of project 294 returned 405; queueing the merge request on the merge train with POST worked.",
    "nothing_to_learn": false,
    "facts": [
      {
        "action": "create",
        "target_memory_id": null,
        "type": "pitfall",
        "summary": "Queue merges on project 294 through the merge train API; a direct PUT to the merge endpoint returns 405.",
        "details": "PUT /projects/294/merge_requests/<iid>/merge fails with 405 because the project runs merge trains; POST /projects/294/merge_trains/merge_requests/<iid> queues the merge.",
        "scope_glob": "**/*",
        "relevant_tools": ["bash"],
        "trigger_signature": { "tool": "bash", "target": "command", "pattern_kind": "regex", "pattern": "-X PUT .*merge_requests/[0-9]+/merge", "side_effect": "write" },
        "lifecycle_triggers": ["before_tool"],
        "confidence": 0.85,
        "evidence_refs": ["e15102", "e15103"],
        "knowledge_kind": "failure_resolution",
        "rationale": "The failing PUT and the POST that fixed it.",
        "aliases": ["merge train", "merge request"]
      },
      {
        "action": "create",
        "target_memory_id": null,
        "type": "pitfall",
        "summary": "proxy-web-server merges go through the merge train API, never a direct PUT to the merge endpoint.",
        "details": "The service name occurs in the lesson text only, in no tool line.",
        "scope_glob": "**/*",
        "relevant_tools": ["bash"],
        "trigger_signature": { "tool": "bash", "target": "command", "pattern_kind": "substring", "pattern": "proxy-web-server" },
        "lifecycle_triggers": ["before_tool"],
        "confidence": 0.8,
        "evidence_refs": ["e15102", "e15104"],
        "knowledge_kind": "failure_resolution",
        "rationale": "Taken from the lesson text.",
        "aliases": []
      }
    ]
  }
}
```

Run: `node -e "const o=require('./test/fixtures/replay/s15.outputs.json'); console.log(Object.keys(o).join(','), o['A/p1'].facts.length)"`
Expected: `A/p1 2`

- [ ] **Step 16: Write the scenario `src/eval/replay/scenarios/s15-http-signature.ts`**

Follows `s06-cross-session.ts` (learn in A through `run.turn` + `run.extract`, fire in B) and `s01-correction.ts` (`run.read` over `ExtractionRunRepository`):

```ts
/**
 * s15 — (0.6.0-rc.4 §1.1 / §1.2) an HTTP mistake learned with a method + path regex. Session A: `curl -X PUT …/merge_requests/12/merge`
 * fails (405) and a POST to the merge-train endpoint fixes it; the recorded output carries the regex
 * `-X PUT .*merge_requests/[0-9]+/merge` (V13 finds it on the failing line → created, mistake_exact, silent-write soft_deny)
 * and a second fact whose substring `proxy-web-server` comes from the lesson text only (V13 rejects it: signature_unsupported).
 * Session B: the regex fires on the same call shape with another iid and not on a GET of the merge request.
 */

import { ExtractionRunRepository } from "../../../db/repositories/runs";
import { defineScenario } from "../scenario";
import { signatureKeyOf } from "./seeds";
import { suppressionKindOf } from "./util";

const REGEX = "-X PUT .*merge_requests/[0-9]+/merge";

export const s15 = defineScenario({
  id: "s15",
  title: "an HTTP method + path regex passes V13 and fires on the same call shape; a lesson-text substring is rejected",
  asserts: ["rc.4:1.1", "rc.4:1.2"],
  async run(run) {
    const learn = await run.turn("A", "s15-http-signature.jsonl", { turnKey: "p1" });
    run.checkTurn(learn);
    run.equal("A/p1: the failing PUT is resolved by the merge-train POST", learn.descriptor?.flags, { failure: 1, resolution: 1 });
    run.equal("A/p1: evidence_weight 2", learn.descriptor?.evidence_weight, 2);

    const result = await run.extract({ outputs: "s15.outputs.json" });
    run.checkWorker(result, "extract", { processed: 1, statuses: ["ok"] });
    const created = run.createdFor("A", "p1");
    run.equal("(§1.2) exactly one row created: the regex fact", created.length, 1);
    const id = created[0];
    const descriptor = learn.descriptor;
    if (id === undefined || descriptor === null) return;
    await run.read((db) => {
      const runs = new ExtractionRunRepository(db).listForEpisode(descriptor.id);
      run.equal("(§1.2) one ok run: 2 facts, 1 accepted", runs.map((row) => [row.status, row.factsTotal, row.factsAccepted]), [["ok", 2, 1]]);
      const rejected = runs[0]?.outcomes.find((outcome) => outcome.ordinal === 1);
      run.equal("(§1.2) the lesson-text substring is rejected as signature_unsupported", [rejected?.outcome, rejected?.rejection, rejected?.relabel], ["rejected", "signature_unsupported", "signature_unsupported"]);
    });
    const memory = await run.memory(id);
    run.equal("(§1.1) the row carries the method + path regex", memory?.signatureKey, signatureKeyOf({ tool: "bash", target: "command", pattern_kind: "regex", pattern: REGEX }));
    run.equal(
      "(§1.1) the regex hits the failing line only: mistake_exact + write → silent-write birth at soft_deny, active under full",
      [memory?.status, memory?.authority, memory?.enforcement, memory?.signaturePrecision, memory?.sideEffect],
      ["active", "auto", "soft_deny", "mistake_exact", "write"]
    );

    run.advance({ minutes: 5 });
    const put = await run.turn("B", "s15-http-signature.jsonl", { turnKey: "p2" });
    run.checkTurn(put);
    const putPre = put.calls.find((call) => call.event === "pre-tool");
    run.equal("B/p2: a PUT to another merge request's /merge is denied by the learned row (soft_deny)", [putPre?.result?.decision, putPre?.result?.enforcement, putPre?.result?.activated], ["deny", "soft_deny", [id]]);
    run.equal(
      "B/p2: one fired line carrying the regex key",
      put.producedLines.filter((line) => line.kind === "fired").map((line) => (line.kind === "fired" ? line.signature_keys : null)),
      [[memory?.signatureKey]]
    );

    const get = await run.turn("B", "s15-http-signature.jsonl", { turnKey: "p3" });
    run.checkTurn(get);
    const getPre = get.calls.find((call) => call.event === "pre-tool");
    run.equal("B/p3: a GET of the merge request fires nothing", [getPre?.result?.decision, getPre?.result?.activated], ["none", []]);
    run.equal("B/p3: the learned row is a signature_mismatch on the GET", getPre === undefined ? null : suppressionKindOf(getPre, id), "signature_mismatch");
    run.equal("B/p3: no fired line was written", get.producedLines.filter((line) => line.kind === "fired").length, 0);
  },
});
```

Run: `npm run typecheck`
Expected: PASS (the module compiles on its own; it is not registered yet)

- [ ] **Step 17: Pin s15 in `test/eval-replay.test.ts`**

`:29` — add `"s15"` to `NEEDS_EXTRACTION` immediately before `"s16"` (s15 calls the provider); `:38` — the test title's spelled-out count becomes the current count + 1 (sixteen at this point: s01–s13, s14, s15, s16); `:39` — insert `"s15"` between `"s14"` and `"s16"` in the expected id list; `:139` — `expect(selectScenarios([]).length).toBe(16)` (the current count + 1).

Run: `npx vitest run test/eval-replay.test.ts -t "scenarios, each with a ledger fixture|selectScenarios"`
Expected: FAIL — the id list received lacks `"s15"` and `selectScenarios([]).length` is 15.

- [ ] **Step 18: Register s15 in `src/eval/replay/scenarios/index.ts`**

Add `import { s15 } from "./s15-http-signature";` after the `s14` import and insert `s15` between `s14` and `s16` in `REPLAY_SCENARIOS`; the spelled-out count in the `:1` doc comment becomes the current count + 1 (sixteen) and the comment gains `s15 for 0.6.0-rc.4 §1.2 HTTP signatures through V13`.

Run: `npx vitest run test/eval-replay.test.ts -t "scenarios, each with a ledger fixture|selectScenarios"`
Expected: PASS

- [ ] **Step 19: Reword the scenario count in `src/cli/commands/eval-replay.ts`**

`:3` ("drives the … recorded scenarios") and `:21` ("default: all …") — the spelled-out count becomes the registered total, the current count + 1 (sixteen at this point).

Run: `grep -c "sixteen" src/cli/commands/eval-replay.ts src/eval/replay/scenarios/index.ts`
Expected: `src/cli/commands/eval-replay.ts:2` and `src/eval/replay/scenarios/index.ts:1`

- [ ] **Step 20: Run s15**

Run: `npx vitest run test/eval-replay.test.ts -t "s15"`
Expected: PASS — `s15 an HTTP method + path regex …` with every check ok.

- [ ] **Step 21: Run every suite the design names as must-stay-green, plus the whole suite**

Run: `npx vitest run test/eval-replay.test.ts` (s01, s03, s09, s10, s11, s13 unchanged: their signatures name a failing line, a corrected prompt that quotes the command, or an explicit remember request) and then `npm test && npm run typecheck`
Expected: PASS

- [ ] **Step 22: Commit s15**

```bash
git add src/eval/replay/scenarios/s15-http-signature.ts src/eval/replay/scenarios/index.ts src/cli/commands/eval-replay.ts test/fixtures/replay/s15-http-signature.jsonl test/fixtures/replay/s15.outputs.json test/eval-replay.test.ts
git commit -m "test(eval): replay s15 — HTTP method + path regex through V13 and the hook (0.6.0-rc.4)" -m "Session A learns a curl PUT→POST mistake with the §1.1 regex (V13 accepts it, the lesson-text substring is rejected signature_unsupported); session B is denied on the same call shape and untouched on a GET. Registered between s14 and s16." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 9: Advise cooldown (`recentFires`, `recently_fired`, s06 pin, `tailStateFor`)

Design §1.4 (amended in `e242fdf`): an **auto** row at **`advise`** fires at most once per `before_tool.advise_repeat_hours` (default 4, 0 = off) per session, judged from the 256 KiB ledger tail the pre-tool hook already reads (`LEDGER_LIMITS.tail_read_bytes`): `deriveTailState` gains `recentFires` (memory id → newest `fired` `ts`), `evaluateCandidate` suppresses a repeat with the new kind `recently_fired`, and the step-7 rule path withholds the derived rule of a row cooled in the same call (otherwise the cooldown would be a no-op for every auto `advise` policy with a signature). Nothing is appended for a suppressed repeat, so `fire_count` / `last_fired_at` / the TTL extension come from the first fire of each window; a fire that has left the tail no longer cools (never less than today's behaviour). Never cooled: `soft_deny` / `confirm` / `deny` rows (they block), human rows (a human asked for them), manual rules (no row behind them). Replay s06 fires the same two auto advise rows in five turns of one session seconds apart and pins the cooldown off.

Line numbers are from HEAD `05de1a2`; an earlier task may have moved them; locate every edit by the quoted text.

**Files:**
- Modify: `src/dream/ledger.ts:241-253` (`TailState`), `:266-295` (`deriveTailState`)
- Modify: `src/core/ledger-types.ts:29` (the `tail_read_bytes` comment names the derived fields)
- Modify: `src/activation/before-tool.ts:1-9` (docstring), `:45-48` (`BeforeToolSuppressionKind`), `:99` (constants), `:101-107` (`DecideBeforeToolParams`), `:164-166` (the `already_fired` check — the cooldown goes right after it), `:213-220` (candidate loop — the `cooled` map), `:233-239` (step-7 rule loop — the withheld derived rule)
- Modify: `src/cli/commands/memory-why.ts:1-7` (docstring), `:82-83` (`tailStateFor`)
- Modify: `src/eval/replay/scenarios/s06-cross-session.ts:1-9` (docstring), `:31-32` (`defineScenario` head — add `config`)
- Test: `test/ledger.test.ts` (describe `deriveTailState (§6.2 step 4)`, `:176-232`)
- Test: `test/activation-hooks.test.ts` (`emptyTail` `:45`, inline tails `:69`, `:119`, `:125`; two new tests after the `deny fires every time…` test `:114-127`)
- Test: `test/policy-engine-snapshot.test.ts:124` (tail literal)
- Test: `test/hook-core.test.ts` (imports `:11-31`; new test after the manual-rule test `:217-252`)
- Test: `test/cli-pipeline.test.ts` (`:6` import; describe `hm memory:why` `:309-410`; new test after the `--session derives already_fired…` test `:373-409`)
- Must stay green: `test/eval-replay.test.ts` (s06 and the other scenarios), `test/hook-latency.test.ts`

**Interfaces:**
- Consumes (Task 1): `HarnessConfig.before_tool.advise_repeat_hours: number` — default **4** (`DEFAULT_CONFIG.before_tool.advise_repeat_hours === 4`), merged with `pickNumber(…, min 0)`, 0 disables. Read in `decideBeforeTool` through the existing `config: Pick<HarnessConfig, "before_tool">` (`before-tool.ts:105`).
- Consumes (existing): `TailState` / `deriveTailState(lines: readonly OffsetLedgerLine[], options: { turnStartOffset: number }): TailState` / `firedKey` (`src/dream/ledger.ts:241-295`); `decideBeforeTool(params: DecideBeforeToolParams): BeforeToolDecision` (`before-tool.ts:210`); `PolicyWarning.memoryId: string | null` / `.ruleCode` (`src/policy/types.ts:33-42`); `FiredLine` (`ledger-types.ts:56-67`, `ts` from `LedgerLineBase:40`); `summarizeHookResult(result, durationMs)` (`hook-core.ts:146-159`); test helpers `fixtureMemory` / `fixtureRule` / `createHarnessFixture` / `claudeStdin` / `bashStdin` / `recordingRuntime(fixture, { now })` (`test/helpers/snapshot-fixture.ts:59, 109, 245, 324, 335, 350`; the runtime clock defaults to `FIXTURE_NOW`), `load(memories, rules)` (`test/activation-hooks.test.ts:40-43`), `firedLine` / `assistantLine` / `promptLine` / `withOffsets` (`test/helpers/ledger-fixture.ts:118, 133, 65, 152`), `autoMemory` (`test/helpers/memory-fixtures.ts:54`).
- Produces:
  - `TailState.recentFires: Map<string, string>` (`src/dream/ledger.ts`) — memory id → ISO `ts` of the newest `fired` line in the tail naming it; `deriveTailState` fills it from every `fired` line regardless of `turnStartOffset` and of the line's `enforcement`; rule-only fired lines (`memory_ids: []`) add nothing.
  - `BeforeToolSuppressionKind` gains `"recently_fired"`. Two reason texts: for the row itself exactly `` `fired at ${last}; repeats after ${hours} h` `` (`last` = the ISO `ts` from `recentFires`, `hours` = `config.before_tool.advise_repeat_hours`); for a derived rule withheld because its row was cooled in the same call `` `rule ${ruleCode}: ${the row's reason}` ``, under the row's memory id (a cooled policy row with a derived rule therefore has two `recently_fired` entries).
  - `DecideBeforeToolParams.tailState: Pick<TailState, "firedKeys" | "lastScopeRef" | "recentFires">` (`src/activation/before-tool.ts`).
  - `src/cli/commands/memory-why.ts`: `function tailStateFor(ctx: CommandContext, sessionRef: string | null): { tail: Pick<TailState, "firedKeys" | "lastScopeRef" | "recentFires">; session: string | null }` (stays module-private; the empty branch returns `recentFires: new Map<string, string>()`; Task 12 reuses it unchanged).
  - `src/eval/replay/scenarios/s06-cross-session.ts`: `config: { before_tool: { advise_repeat_hours: 0 } }`.

Stated choices (not open): the window test is `nowMs - Date.parse(last) < advise_repeat_hours * 3_600_000` — at exactly the window edge the row is delivered again; a `ts` that does not parse (`Number.isFinite` false) never cools. "Newest" `ts` is the lexicographically greatest ISO string (ISO-8601 UTC strings sort chronologically), so a later line with an older stamp does not move the entry backwards. The cooldown runs after the `already_fired` check in `evaluateCandidate`, so a repeat inside the open turn keeps its `already_fired` kind. Derived rules: `decideBeforeTool` remembers every `recently_fired` suppression of the candidate loop (`cooled: Map<memoryId, reason>`); in the step-7 rule loop a warning whose `memoryId` is in that map is withheld entirely — not pushed to `rules`, no `ruleItem`, so neither `activated` nor the fired line's `rule_codes` carries it; a manual rule (`memoryId === null`) is never cooled; a derived rule whose row was not cooled behaves as today. The hooks.log `suppressed=` count needs no code: `handlePreTool` sets `result.suppressed = decision.suppressed.length` and `result.detail.suppressed = decision.suppressed` (`hook-core.ts:661-662`), `summarizeHookResult` copies it (`:154`) and `formatHookLogLine` prints it (`hook-io.ts:107`); the hook-core test asserts it. `MemoryWhyReport.tail` keeps its three fields (Task 12 reshapes `memory:why`). README / CHANGELOG wording for the cooldown is Task 17's.

- [ ] **Step 1a: Pin the cooldown off in replay s06 (`config`)**

In `src/eval/replay/scenarios/s06-cross-session.ts`, between `asserts: ["c", "13.1:s06", "13.1:powershell"],` (`:31`) and `async run(run) {` (`:32`) insert:

```ts
  // rc.4 §1.4: the five session-B turns fire the same two auto advise rows seconds apart; the subject here is
  // cross-session delivery, not repetition, so the advise cooldown is off for this scenario.
  config: { before_tool: { advise_repeat_hours: 0 } },
```

`ReplayScenario.config?: unknown` (`src/eval/replay/scenario.ts:14-15`) reaches `mergeConfig(DEFAULT_CONFIG, options.config)` (`src/eval/replay/harness.ts:131`), which tolerates the partial object (`pickBudget` falls back to the base `max_items` / `max_bytes`, `config.ts:172-178`; `advise_repeat_hours` is merged by Task 1's `pickNumber(…, 0)`).

Run: `npx vitest run test/eval-replay.test.ts -t "s06"`
Expected: PASS (the scenario's checks are unchanged; with the cooldown not yet built, `advise_repeat_hours: 0` is a no-op).

- [ ] **Step 1b: Say so in the s06 docstring**

Append one sentence to the docstring (`:1-9`, before the closing ` */`): `The scenario pins \`before_tool.advise_repeat_hours: 0\` (rc.4 §1.4): without it the family row would be suppressed as \`recently_fired\` from p62 on.`

Run: `grep -c "advise_repeat_hours" src/eval/replay/scenarios/s06-cross-session.ts`
Expected: `2`.

- [ ] **Step 2: Commit the pin**

```bash
git add src/eval/replay/scenarios/s06-cross-session.ts
git commit -m "test(replay): s06 pins before_tool.advise_repeat_hours 0 — its subject is cross-session delivery, not repetition (0.6.0-rc.4)" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 3: Write the failing `deriveTailState` test**

In `test/ledger.test.ts`, inside `describe("deriveTailState (§6.2 step 4)", …)` (`:176-232`), after the `failureKeyOf prefers scope_refs[0]…` test (`:226-231`). It reuses the describe's `lines` fixture (`:177-186`: `mem-x` fired in the closed turn `t0` at seq 2, `mem-y` / `mem-z` in the open turn `t1` at seq 6; the builder stamps `ts = 2026-11-08T09:00:00Z + seq s`, `ledger-fixture.ts:42, 49-51`) and `secondTurnStart` (`:187`). `firedLine` and `withOffsets` are already imported (`:29, :35`).

```ts
  test("recentFires maps every fired memory id in the tail to its newest fired ts — any turn, any enforcement; rule-only lines add nothing", () => {
    // mem-x fired in the closed turn: outside firedKeys, inside recentFires.
    const state = deriveTailState(lines, { turnStartOffset: secondTurnStart });
    expect([...state.recentFires.entries()].sort()).toEqual([
      ["mem-x", "2026-11-08T09:00:02.000Z"],
      ["mem-y", "2026-11-08T09:00:06.000Z"],
      ["mem-z", "2026-11-08T09:00:06.000Z"],
    ]);
    expect(state.firedKeys.has("mem-x|bash")).toBe(false);

    const repeated = withOffsets([
      firedLine(["mem-a"], { turn_key: "t3", seq: 1, ts: "2026-11-08T09:00:00.000Z", enforcement: "advise", decision: "none", delivery: "with_result" }),
      firedLine(["mem-a", "mem-b"], { turn_key: "t3", seq: 2, ts: "2026-11-08T10:30:00.000Z" }),
      // A later line with an older stamp never moves an entry backwards.
      firedLine(["mem-a"], { turn_key: "t4", seq: 3, ts: "2026-11-08T10:00:00.000Z" }),
      firedLine([], { turn_key: "t4", seq: 4, ts: "2026-11-08T11:00:00.000Z", rule_codes: ["MANUAL_PRUNE"] }),
    ]);
    const recent = deriveTailState(repeated, { turnStartOffset: repeated[3]!.offset }).recentFires;
    expect([...recent.entries()].sort()).toEqual([
      ["mem-a", "2026-11-08T10:30:00.000Z"],
      ["mem-b", "2026-11-08T10:30:00.000Z"],
    ]);
    expect(recent.has("rule:MANUAL_PRUNE")).toBe(false);
    expect(deriveTailState([], { turnStartOffset: 0 }).recentFires.size).toBe(0);
  });
```

Run: `npx vitest run test/ledger.test.ts -t "recentFires"`
Expected: FAIL with `TypeError: Cannot read properties of undefined (reading 'entries')` (`TailState` has no `recentFires` yet).

- [ ] **Step 4a: Widen the `tailState` literals in `test/activation-hooks.test.ts`**

`:45` becomes `const emptyTail = { firedKeys: new Set<string>(), lastScopeRef: null as string | null, recentFires: new Map<string, string>() };`; the three inline tails each gain `recentFires: new Map<string, string>()` as their last property: `tailState: { firedKeys: new Set(), lastScopeRef: "src/db/store.ts", … }` (`:69`), `const fired = { firedKeys: new Set(["deny-1|bash", "soft-1|bash", "confirm-1|bash"]), lastScopeRef: null, … }` (`:119`), `tailState: { firedKeys: new Set(["soft-1|edit"]), lastScopeRef: null, … }` (`:125`). Every other call passes `emptyTail`.

Run: `npx vitest run test/activation-hooks.test.ts`
Expected: PASS (vitest does not type-check and nothing reads the property yet; the literals are there for Step 8a's `Pick`, which will require the field).

- [ ] **Step 4b: Write the failing cooldown matrix**

Inside `describe("decideBeforeTool", …)` (`:51`), after the `deny fires every time…` test (`:114-127`). `FIXTURE_NOW` is `2026-11-08T12:00:00.000Z` (`snapshot-fixture.ts:44`); `fixtureMemory` defaults are `type pitfall / authority auto / enforcement advise / status active / scope **/*` (`:59-104`). The human row is a `workflow` so the three rows fit the type quotas (pitfall 2, workflow 1, `before-tool.ts:88-94`). The unparsable-`ts` case is the Review Focus pin this task owns.

```ts
  test("advise cooldown (rc.4 §1.4): an auto advise row fired within before_tool.advise_repeat_hours is suppressed recently_fired; soft_deny, human, a 0 window and an unparsable ts are not", () => {
    const signature = { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pm test" } as const;
    const autoAdvise = fixtureMemory({ id: "cool-auto", signature });
    const autoSoft = fixtureMemory({ id: "cool-soft", signature, enforcement: "soft_deny" });
    const humanAdvise = fixtureMemory({ id: "cool-human", type: "workflow", authority: "human", enforcement: "advise", signature });
    const loaded = load([autoAdvise, autoSoft, humanAdvise]);
    const threeHoursAgo = "2026-11-08T09:00:00.000Z"; // FIXTURE_NOW is 2026-11-08T12:00:00.000Z
    const tail = (ts: string) => ({ firedKeys: new Set<string>(), lastScopeRef: null, recentFires: new Map([["cool-auto", ts], ["cool-soft", ts], ["cool-human", ts]]) });
    const ids = (decision: ReturnType<typeof decideBeforeTool>) => decision.activated.map((item) => item.id).sort();
    const cooledEntries = (decision: ReturnType<typeof decideBeforeTool>) => decision.suppressed.filter((entry) => entry.kind === "recently_fired");

    const cooled = decideBeforeTool({ loaded, tailState: tail(threeHoursAgo), input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(ids(cooled)).toEqual(["cool-human", "cool-soft"]);
    expect(cooledEntries(cooled)).toEqual([{ id: "cool-auto", kind: "recently_fired", reason: `fired at ${threeHoursAgo}; repeats after 4 h` }]);
    expect([...(cooled.fired?.memory_ids ?? [])].sort()).toEqual(["cool-human", "cool-soft"]);

    // Exactly at the window edge the row is delivered again (`now - last < hours * 3_600_000`).
    const edge = decideBeforeTool({ loaded, tailState: tail("2026-11-08T08:00:00.000Z"), input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(ids(edge)).toEqual(["cool-auto", "cool-human", "cool-soft"]);
    expect(cooledEntries(edge)).toEqual([]);

    // The window is the configured value, not a literal 4: a 1-hour window lets a fire from 3 h ago through …
    const oneHour = decideBeforeTool({ loaded, tailState: tail(threeHoursAgo), input: bashInput("npm test"), config: { before_tool: { ...DEFAULT_CONFIG.before_tool, advise_repeat_hours: 1 } }, now: FIXTURE_NOW });
    expect(ids(oneHour)).toContain("cool-auto");
    // … and 0 disables the cooldown (today's behaviour), even for a fire one minute ago.
    const off = decideBeforeTool({ loaded, tailState: tail("2026-11-08T11:59:00.000Z"), input: bashInput("npm test"), config: { before_tool: { ...DEFAULT_CONFIG.before_tool, advise_repeat_hours: 0 } }, now: FIXTURE_NOW });
    expect(ids(off)).toEqual(["cool-auto", "cool-human", "cool-soft"]);
    expect(cooledEntries(off)).toEqual([]);

    // A fired ts that does not parse never cools (the `Number.isFinite(Date.parse(last))` guard).
    const junk = decideBeforeTool({ loaded, tailState: tail("not-a-date"), input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(ids(junk)).toEqual(["cool-auto", "cool-human", "cool-soft"]);
    expect(cooledEntries(junk)).toEqual([]);

    // A row the tail never named is untouched.
    const fresh = decideBeforeTool({ loaded, tailState: emptyTail, input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(ids(fresh)).toEqual(["cool-auto", "cool-human", "cool-soft"]);
  });
```

Run: `npx vitest run test/activation-hooks.test.ts -t "an auto advise row fired within"`
Expected: FAIL at the first `ids(cooled)` assertion — `expected [ 'cool-auto', 'cool-human', 'cool-soft' ] to deeply equal [ 'cool-human', 'cool-soft' ]` (nothing reads `recentFires` yet).

- [ ] **Step 4c: Write the failing derived-rule / manual-rule test**

Directly after Step 4b's test. A derived rule is a `fixtureRule` whose `memory_id` names a policy row and whose `pattern_kind` / `arg_pattern` repeat the row's compiled signature, as `derivePolicyRules` writes them (`src/policy/derive.ts:5`: `rule_code = 'POL-' + memory_id.slice(0, 8) + '-' + trigger`); `PolicyEngine.fromSnapshotRules(rules, loaded.byId)` then matches it through the row's precompiled signature (`src/policy/engine.ts:77-84`). `fixtureRule` is imported (`:36`); its defaults are `trigger_kind before_tool / scope_glob **/* / severity warning` (`snapshot-fixture.ts:109-128`).

```ts
  test("advise cooldown (rc.4 §1.4): a derived rule of a cooled auto advise policy is withheld with the same kind; a manual rule in the same call is delivered", () => {
    const signature = { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pm test" } as const;
    const policy = fixtureMemory({ id: "cool-policy", type: "policy", signature }); // auto, advise
    const derived = fixtureRule({ id: "rule-cool-policy", rule_code: "POL-cool-pol-before_tool", memory_id: "cool-policy", tool_pattern: "bash", target_kind: "command", pattern_kind: "cmd", arg_pattern: "pm test", enforcement: "advise", message: policy.summary });
    const manual = fixtureRule({ id: "rule-manual-note", rule_code: "MANUAL_TEST_NOTE", memory_id: null, tool_pattern: "bash", target_kind: "command", pattern_kind: "cmd", arg_pattern: "pm test", enforcement: "advise", message: "Run the suite from the package root" });
    const loaded = load([policy], [derived, manual]);
    const threeHoursAgo = "2026-11-08T09:00:00.000Z";
    const rowReason = `fired at ${threeHoursAgo}; repeats after 4 h`;

    const cooled = decideBeforeTool({ loaded, tailState: { firedKeys: new Set<string>(), lastScopeRef: null, recentFires: new Map([["cool-policy", threeHoursAgo]]) }, input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(cooled.activated.map((item) => item.id)).toEqual(["rule:MANUAL_TEST_NOTE"]);
    expect(cooled.rules.map((rule) => rule.ruleCode)).toEqual(["MANUAL_TEST_NOTE"]);
    expect(cooled.suppressed.filter((entry) => entry.id === "cool-policy")).toEqual([
      { id: "cool-policy", kind: "recently_fired", reason: rowReason },
      { id: "cool-policy", kind: "recently_fired", reason: `rule POL-cool-pol-before_tool: ${rowReason}` },
    ]);
    expect(cooled.fired).toMatchObject({ memory_ids: [], rule_codes: ["MANUAL_TEST_NOTE"], enforcement: "advise", decision: "none" });

    // Outside the window the row fires through its own candidacy and the derived rule is listed as today.
    const fresh = decideBeforeTool({ loaded, tailState: emptyTail, input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(fresh.activated.map((item) => item.id)).toEqual(["cool-policy", "rule:MANUAL_TEST_NOTE"]);
    expect(fresh.rules.map((rule) => rule.ruleCode).sort()).toEqual(["MANUAL_TEST_NOTE", "POL-cool-pol-before_tool"]);
    expect(fresh.suppressed.filter((entry) => entry.kind === "recently_fired")).toEqual([]);
  });
```

Run: `npx vitest run test/activation-hooks.test.ts -t "a derived rule of a cooled"`
Expected: FAIL at the first assertion — `expected [ 'cool-policy', 'rule:MANUAL_TEST_NOTE' ] to deeply equal [ 'rule:MANUAL_TEST_NOTE' ]` (the row fires; the signature-matched row ranks before the rule item).

- [ ] **Step 5: Write the failing hook-core case (end to end through `runHook`)**

In `test/hook-core.test.ts`:

(a) Imports (G3: Task 11 verifies these lines and does not rewrite them): `:11` becomes `import { runHook, spawnedByWorker, summarizeHookResult, WORKER_PID_MAX_AGE_MS, type HookResult } from "../src/adapters/hook-core";`; `:15` becomes `import { LEDGER_LIMITS, type FiredLine, type PromptLine, type ToolFailLine, type ToolOkLine } from "../src/core/ledger-types";`; after `:16` (`../src/core/ids`) add `import { appendLedgerLine } from "../src/dream/ledger";`; before the `./helpers/snapshot-fixture` block (`:18`) add `import { assistantLine } from "./helpers/ledger-fixture";`.

(b) Inside `describe("hook core (in-process, synthetic Claude Code stdin)", …)` (`:138`), after the manual-rule test (`:217-252`), in its own-fixture / `try … finally` shape. Mechanics it relies on: a fired line is stamped with the runtime clock (`hook-core.ts:196-202` `lineBase`; `recordingRuntime(own, { now })` sets it), so two runtimes give the two sides of the window; each `UserPromptSubmit` opens a new turn (`turn_start_offset` = the ledger size at prompt time, `:502, :558`), keeping `already_fired` out of the way; the stop hook queues a descriptor for every segment with content (`:261`, `hasEpisodeContent` `:220-222` — `assistant` lines are not content, so the filler never becomes an episode); `own.readLedger()` reads 8 MiB (`snapshot-fixture.ts:288`). `adviseWorkflow` (`:63`) and `normalize` (`:132`) are the file's existing fixture and helper.

```ts
  test("advise cooldown (rc.4 §1.4): an auto advise row fires once per advise_repeat_hours per session — the repeat leaves no fired line and no fired entry, the row is delivered again after the window and once the fire has left the 256 KiB tail", async () => {
    const cooledPitfall = fixtureMemory({
      id: "99999999-cooled-pitfall",
      type: "pitfall",
      authority: "auto",
      enforcement: "advise",
      knowledge_kind: "correction",
      summary: "Rebase onto origin/main before opening the merge request",
      details: "The branch protection rejects merge commits.",
      signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "git rebase" },
      lifecycle_triggers: ["before_tool"],
    });
    const own = createHarnessFixture({ memories: [cooledPitfall, adviseWorkflow] });
    const FIVE_HOURS_LATER = new Date(Date.parse(FIXTURE_NOW) + 5 * 60 * 60 * 1000).toISOString(); // 2026-11-08T17:00:00.000Z
    const nowRuntime = recordingRuntime(own).runtime;
    const laterRuntime = recordingRuntime(own, { now: FIVE_HOURS_LATER }).runtime;
    const runWith = async (runtime: typeof nowRuntime, stdin: ClaudeCodeHookStdin): Promise<HookResult> => {
      const input = normalize(stdin);
      return runHook(input.event, input, runtime);
    };
    const firedLines = (): FiredLine[] => own.readLedger().filter((line): line is FiredLine => line.kind === "fired");
    try {
      // Turn 1: the first fire is delivered as context and leaves a fired line stamped with the hook's clock.
      await runWith(nowRuntime, claudeStdin(own, "UserPromptSubmit", { prompt: "rebase the branch", prompt_id: "p-c1" }));
      const first = await runWith(nowRuntime, bashStdin(own, "git rebase origin/main"));
      expect([first.decision, first.enforcement, first.activated]).toEqual(["none", "advise", [cooledPitfall.id]]);
      expect(firedLines()).toHaveLength(1);
      expect(firedLines()[0]).toMatchObject({ memory_ids: [cooledPitfall.id], enforcement: "advise", ts: FIXTURE_NOW, turn_key: "p-c1" });
      await runWith(nowRuntime, claudeStdin(own, "Stop", { last_assistant_message: "Rebased.", stop_hook_active: false, prompt_id: "p-c1" }));

      // Turn 2 at the same clock (inside the 4 h window): suppressed recently_fired — nothing appended, counted in suppressed=.
      await runWith(nowRuntime, claudeStdin(own, "UserPromptSubmit", { prompt: "rebase again", prompt_id: "p-c2" }));
      const repeat = await runWith(nowRuntime, bashStdin(own, "git rebase origin/main"));
      expect([repeat.decision, repeat.enforcement, repeat.activated]).toEqual(["none", null, []]);
      expect(renderClaudeCode(repeat)).toEqual({});
      expect(repeat.detail.suppressed).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: cooledPitfall.id, kind: "recently_fired", reason: `fired at ${FIXTURE_NOW}; repeats after 4 h` })])
      );
      expect(summarizeHookResult(repeat, 1).suppressed).toBe((repeat.detail.suppressed as unknown[]).length);
      expect(firedLines()).toHaveLength(1);
      await runWith(nowRuntime, claudeStdin(own, "PostToolUse", { tool_name: "Bash", tool_input: { command: "git rebase origin/main" }, tool_use_id: "toolu_rebase_2", tool_response: { stdout: "Successfully rebased", stderr: "" } }));
      await runWith(nowRuntime, claudeStdin(own, "Stop", { last_assistant_message: "Rebased again.", stop_hook_active: false, prompt_id: "p-c2" }));
      // The worker's fire roll-up reads descriptor.fired: the first turn carries the fire, the cooled turn carries nothing → fire_count unchanged.
      const queue = own.readQueue() as EpisodeDescriptor[];
      expect(queue.find((descriptor) => descriptor.turn_key === "p-c1")?.fired).toEqual([{ memory_id: cooledPitfall.id, enforcement: "advise", outcome: "none", tool: "bash" }]);
      expect(queue.find((descriptor) => descriptor.turn_key === "p-c2")?.fired).toEqual([]);

      // Turn 3, five hours later: the window has passed → delivered again, a second fired line.
      await runWith(laterRuntime, claudeStdin(own, "UserPromptSubmit", { prompt: "rebase once more", prompt_id: "p-c3" }));
      const later = await runWith(laterRuntime, bashStdin(own, "git rebase origin/main"));
      expect([later.decision, later.enforcement, later.activated]).toEqual(["none", "advise", [cooledPitfall.id]]);
      expect(firedLines()).toHaveLength(2);
      await runWith(laterRuntime, claudeStdin(own, "Stop", { last_assistant_message: "Done.", stop_hook_active: false, prompt_id: "p-c3" }));

      // Tail bound: more than LEDGER_LIMITS.tail_read_bytes of ledger after the last fire pushes it out of the
      // pre-tool tail → the row fires again at the same clock (never less than today's behaviour).
      const beforeFiller = readFileSync(own.ledgerPath()).length;
      for (let index = 0; index < 140; index += 1) {
        appendLedgerLine(own.ledgerPath(), assistantLine("x".repeat(2_000), { turn_key: "p-c3", seq: 100_000 + index, ts: FIVE_HOURS_LATER }));
      }
      expect(readFileSync(own.ledgerPath()).length - beforeFiller).toBeGreaterThan(LEDGER_LIMITS.tail_read_bytes);
      await runWith(laterRuntime, claudeStdin(own, "UserPromptSubmit", { prompt: "and again", prompt_id: "p-c4" }));
      const beyondTail = await runWith(laterRuntime, bashStdin(own, "git rebase origin/main"));
      expect(beyondTail.activated).toEqual([cooledPitfall.id]);
      expect(firedLines()).toHaveLength(3);
    } finally {
      own.cleanup();
    }
  });
```

Run: `npx vitest run test/hook-core.test.ts -t "advise cooldown"`
Expected: FAIL at the turn-2 assertion — `expected [ 'none', 'advise', [ '99999999-cooled-pitfall' ] ] to deeply equal [ 'none', null, [] ]` (the repeat still fires).

- [ ] **Step 6: Write the failing `hm memory:why --session` pin**

In `test/cli-pipeline.test.ts`: `:6` becomes `import { existsSync, rmSync, statSync } from "node:fs";` (Task 12 later writes the union `{ existsSync, rmSync, statSync, utimesSync, writeFileSync }` — G3). Inside `describe("hm memory:why", …)` (`:309-410`), after the `--session derives already_fired…` test (`:373-409`), mirroring its seeding (`autoMemory` with `triggerSignature` / `signatureKey` / `relevantTools`, `appendLedgerLine`, `writeSessionState`, `clockOptions()` whose clock is `CLI_NOW` = `2026-11-08T12:00:00.000Z`). The state's `turn_start_offset` is placed after the fired line so the fire belongs to a closed turn (`already_fired` cannot apply; only the cooldown can).

```ts
  test("--session derives recently_fired from a fired line of an earlier turn (rc.4 §1.4 advise cooldown)", async () => {
    let pitfallId = "";
    await seedProject(project, (db) => {
      pitfallId = new MemoryRepository(db, { clock: () => CLI_NOW }).create(
        autoMemory({
          summary: "Rebase onto origin/main before opening the merge request",
          status: "active",
          enforcement: "advise",
          triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "git rebase" },
          signatureKey: "bash|command|cmd|git rebase",
          relevantTools: ["bash"],
        })
      ).id;
    });
    const file = ledgerFile(project.paths, "claude-code", SESSION_KEY);
    appendLedgerLine(file, promptLine("rebase the branch", { turn_key: "t1", seq: 1 }));
    appendLedgerLine(file, {
      kind: "fired",
      ts: "2026-11-08T11:00:00.000Z", // one hour before CLI_NOW
      seq: 2,
      turn_key: "t1",
      memory_ids: [pitfallId],
      rule_codes: [],
      tool: "bash",
      target_digest: "git rebase origin/main",
      delivery: "with_result",
      decision: "none",
      enforcement: "advise",
      signature_keys: ["bash|command|cmd|git rebase"],
    });
    const closedTurnEnd = statSync(file).size;
    appendLedgerLine(file, promptLine("rebase again", { turn_key: "t2", seq: 3 }));
    writeSessionState(stateFile(project.paths, "claude-code", SESSION_KEY), { ...createSessionState("claude-code", SESSION_ID, SESSION_KEY, CLI_NOW), turn_key: "t2", turn_start_offset: closedTurnEnd });

    const report = (await runHm(project, ["memory:why", "--tool", "Bash", "--target", "git rebase origin/main", "--session", SESSION_KEY, "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(report.tail.fired_keys).toEqual([]);
    expect(report.decision.activated.map((item) => item.id)).toEqual([]);
    expect(report.decision.suppressed.find((entry) => entry.id === pitfallId)).toEqual({ id: pitfallId, kind: "recently_fired", reason: "fired at 2026-11-08T11:00:00.000Z; repeats after 4 h" });

    const text = await runHm(project, ["memory:why", "--tool", "Bash", "--target", "git rebase origin/main", "--session", SESSION_KEY], clockOptions());
    expect(text.stdout).toContain("recently_fired");
  });
```

Run: `npx vitest run test/cli-pipeline.test.ts -t "recently_fired"`
Expected: FAIL — `expected [ '<pitfallId>' ] to deeply equal []` at the `activated` assertion (the row still fires through `memory:why`).

- [ ] **Step 7a: Implement `TailState.recentFires` in `src/dream/ledger.ts`**

`TailState` (`:241-253`) gains, after `openTurnHasLines: boolean;`:

```ts
  /**
   * memory id → ISO `ts` of the newest `fired` line in the tail naming it — every fired line, any turn, any
   * enforcement (the line records the call's effective level, not the row's). Source of the rc.4 advise cooldown.
   */
  recentFires: Map<string, string>;
```

`deriveTailState` (`:266-295`): declare `const recentFires = new Map<string, string>();` next to `firedKeys` (`:267`), and in `case "fired":` (`:276`) record every memory id before the existing `if (inTurn) {` block (`:277-280`, unchanged) — a later line replaces an entry only when its `ts` is lexicographically greater:

```ts
      case "fired":
        for (const memoryId of line.memory_ids) {
          const previous = recentFires.get(memoryId);
          if (previous === undefined || line.ts > previous) recentFires.set(memoryId, line.ts);
        }
        if (inTurn) {
```

The return (`:294`) becomes `return { firedKeys, lastScopeRef, pendingFailures, openTurnHasLines, recentFires };`.

Run: `npx vitest run test/ledger.test.ts`
Expected: PASS (the new test and every existing `deriveTailState` pin — they assert named fields, so the added field is invisible to them).

- [ ] **Step 7b: Name the field in the `tail_read_bytes` comment**

`src/core/ledger-types.ts:29` becomes `/** Bytes read from the end of the ledger by pre-tool/post-tool hooks (firedKeys, recentFires, lastScopeRef, pending failures). */`.

Run: `grep -c "recentFires" src/core/ledger-types.ts`
Expected: `1`.

- [ ] **Step 8a: Implement `recently_fired` for the row in `src/activation/before-tool.ts`**

One file, one bundle: the kind, the constant, the `Pick` and the check only typecheck together.

- `:45-48`: `export type BeforeToolSuppressionKind = ActivationSuppressionKind | "signature_required" | "already_fired" | "recently_fired";`
- `:99`: after `const LAST_SCOPE_REF_BONUS = 0.25;` add `const HOUR_MS = 60 * 60 * 1000;`
- `:103`: `tailState: Pick<TailState, "firedKeys" | "lastScopeRef" | "recentFires">;`
- In `evaluateCandidate` (`:116-170`), immediately after the `already_fired` check (`:164-166`) and before `const score = …` (`:168`):

```ts
  // rc.4 §1.4 advise cooldown: an auto row at advise fires once per `advise_repeat_hours` per session (tail-bounded).
  // soft_deny / confirm / deny rows block and are not cooled; human rows were asked for; a `ts` that does not parse never cools.
  const repeatHours = params.config.before_tool.advise_repeat_hours;
  if (repeatHours > 0 && memory.authority === "auto" && memory.enforcement === "advise") {
    const last = tailState.recentFires.get(memory.id);
    if (last !== undefined) {
      const lastMs = Date.parse(last);
      if (Number.isFinite(lastMs) && nowMs - lastMs < repeatHours * HOUR_MS) {
        return suppress("recently_fired", `fired at ${last}; repeats after ${String(repeatHours)} h`);
      }
    }
  }
```

`decision.fired` is built from `activated` only (`:314-330`), so a suppressed repeat appends nothing.

Run: `npx vitest run test/activation-hooks.test.ts -t "advise cooldown"`
Expected: the matrix (Step 4b) PASSES; the derived-rule test (Step 4c) still FAILS with `expected [ 'rule:MANUAL_TEST_NOTE', 'cool-policy' ] to deeply equal [ 'rule:MANUAL_TEST_NOTE' ]` — the row was cooled in the candidate loop and the step-7 rule path re-delivered it through `ruleItem` (the no-op §1.4 names; the manual rule item ranks first because it is `human`).

- [ ] **Step 8b: Withhold the derived rule of a cooled row (step 7)**

One file, one bundle: the `cooled` map is written by the candidate loop and read by the rule loop — split, the first half is an unused local and the second references an undeclared name.

In `decideBeforeTool` (`:210`), after `const candidates = new Map<string, InjectedItem>();` (`:214`) declare `const cooled = new Map<string, string>();` (memory id → the row's `recently_fired` reason) and make the candidate loop (`:216-220`) fill it:

```ts
  for (const memory of loaded.snapshot.memories) {
    const outcome = evaluateCandidate(params, memory, nowMs);
    if ("item" in outcome) {
      candidates.set(outcome.item.id, outcome.item);
    } else {
      suppressed.push(outcome.suppression);
      if (outcome.suppression.kind === "recently_fired") cooled.set(outcome.suppression.id, outcome.suppression.reason);
    }
  }
```

In the step-7 rule loop (`:233-245`), right after the `already_fired` branch (`continue;` and its closing `}`, `:237-238`) and before `rules.push(warning);` (`:239`):

```ts
    if (warning.memoryId !== null) {
      const cooledReason = cooled.get(warning.memoryId);
      if (cooledReason !== undefined) {
        // rc.4 §1.4: the row behind this derived rule was cooled in this call; re-delivering it through the rule path
        // would make the cooldown a no-op for every auto advise policy with a signature. Manual rules (memoryId null) are never cooled.
        suppressed.push({ id: warning.memoryId, kind: "recently_fired", reason: `rule ${warning.ruleCode}: ${cooledReason}` });
        continue;
      }
    }
```

The warning is neither pushed to `rules` nor turned into a `ruleItem`, so `activated`, `rules` and the fired line's `rule_codes` (`:315`) all omit it.

Run: `npx vitest run test/activation-hooks.test.ts -t "a derived rule of a cooled"`
Expected: PASS.

- [ ] **Step 8c: Docstring**

`:5-8` become:

```ts
 * Steps 5–6 filter candidates (status/TTL → trigger → relevant_tools → signature or scope) and cool an
 * auto `advise` row fired within `before_tool.advise_repeat_hours` (rc.4 §1.4, `recently_fired`), step 7
 * adds policy rules, drops `(memory|tool)` pairs already fired in this turn (deny stays) and withholds the
 * derived rule of a cooled row (manual rules, human rows and blocking levels are never cooled), step 8
 * ranks (enforcement → signature match → human → score) under the type quotas and the budget, step 9
 * maps the top enforcement onto the host decision and downgrades `confirm` in non-interactive modes.
```

Run: `grep -c "recently_fired" src/activation/before-tool.ts`
Expected: `5` (the kind union, the `suppress` call, the `cooled.set` test, the rule-loop `push`, the docstring).

- [ ] **Step 9: Run the activation, hook-core, policy-engine and CLI suites**

Run: `npx vitest run test/activation-hooks.test.ts test/hook-core.test.ts test/policy-engine-snapshot.test.ts test/cli-pipeline.test.ts`
Expected: PASS — both matrix tests, the hook-core case, both `memory:why --session` pins (the `--session` branch of `tailStateFor` already returns the full `TailState` from `deriveTailState`, so the CLI pin turns green with Steps 7a + 8a; Step 10a only types it) and every existing `already_fired` / ranking pin. `policy-engine-snapshot` passes at runtime although its literal still lacks the field (vitest does not type-check); Step 10b fixes it.

- [ ] **Step 10a: Widen `memory:why`'s `tailStateFor` and its docstring**

`src/cli/commands/memory-why.ts:82-83`:

```ts
function tailStateFor(ctx: CommandContext, sessionRef: string | null): { tail: Pick<TailState, "firedKeys" | "lastScopeRef" | "recentFires">; session: string | null } {
  if (sessionRef === null) return { tail: { firedKeys: new Set<string>(), lastScopeRef: null, recentFires: new Map<string, string>() }, session: null };
```

(`:84-89` stay: a `--session` tail comes from `deriveTailState`, which now carries `recentFires`.) Docstring `:4`: the kinds list `(signature_mismatch, already_fired,` gains `recently_fired,` right after `already_fired,` — additive only; Task 12 later adds the `--prompt` form to the same header (G3).

Run: `grep -c "recentFires\|recently_fired" src/cli/commands/memory-why.ts`
Expected: `3` (the signature, the empty branch, the docstring).

- [ ] **Step 10b: Widen the last `tailState` literal**

`test/policy-engine-snapshot.test.ts:124`: `const tailState = { firedKeys: new Set<string>(), lastScopeRef: null, recentFires: new Map<string, string>() };` (shared by both calls, `:128`, `:139`). With it every `DecideBeforeToolParams.tailState` in the tree carries the field (`src/adapters/hook-core.ts:631` passes the full `TailState`); its checkable result is Step 11.

- [ ] **Step 11: Type-check**

Run: `npm run typecheck`
Expected: PASS (every `tailState` literal carries `recentFires`; `advise_repeat_hours` exists on `HarnessConfig.before_tool` from Task 1).

- [ ] **Step 12: Run every suite this task touches, plus the ones that must stay green**

Run: `npx vitest run test/ledger.test.ts test/activation-hooks.test.ts test/policy-engine-snapshot.test.ts test/hook-core.test.ts test/cli-pipeline.test.ts test/hook-latency.test.ts test/eval-replay.test.ts`
Expected: PASS. s06 is pinned off (Step 1a); the other scenarios are unaffected by construction — s04 and s12 are single-turn (`already_fired` precedes the cooldown), s07 / s08 / s09 / s11 fire each advise row at most once per session (s08: one turn per session; s09's second `git push --force` in session C is 19 days later and `ttl_expired` first; s11's row has climbed to `soft_deny` before its third session), s10's advise rows are before_model-only, s13's row is human; no scenario seeds an auto `advise` policy row (the s03 / s12 policy rows are human), so the withheld derived rule touches none; s16 (Task 6) creates one — its grant row (auto / advise / policy with a derived rule) fires twice in one session-B turn, where `already_fired` precedes the cooldown in both the candidate loop and the rule loop, so it stays `already_fired`; s14 seeds no rows; s15's learned row is `soft_deny`. `hook-latency` still measures the pre-tool path (one `Map.get` per candidate): its timing loop runs inside one open turn (`test/hook-latency.test.ts:49-72`), where `already_fired` already covered repeats; its sanity case (`:74-83`) expects `deny` from the fixture's `soft_deny` rows (`generateMemories` kind 0), which are never cooled — no auto `advise` row of `generateMemories` matches `npm test` (every cmd row is kind 0 = soft_deny; the scoped signature-less pitfalls need a path ref), so the cooldown changes nothing in the sanity run.

- [ ] **Step 13: Commit**

```bash
git add src/dream/ledger.ts src/core/ledger-types.ts src/activation/before-tool.ts src/cli/commands/memory-why.ts test/ledger.test.ts test/activation-hooks.test.ts test/policy-engine-snapshot.test.ts test/hook-core.test.ts test/cli-pipeline.test.ts
git commit -m "feat(activation): advise cooldown — recentFires tail state, recently_fired suppression for auto advise rows (0.6.0-rc.4)" -m "deriveTailState records the newest fired ts per memory id over the whole 256 KiB tail; decideBeforeTool suppresses an auto advise row fired within before_tool.advise_repeat_hours (default 4 h, 0 off) as recently_fired without appending a fired line, so fire_count / last_fired_at / the TTL extension come from the first fire of each window. A derived policy rule of a cooled row is withheld with the same kind (rule <code>: <reason>); manual rules, human rows and blocking levels (soft_deny / confirm / deny) are never cooled; a fired ts that does not parse never cools; a fire that has left the tail no longer cools. memory:why --session reports the kind through tailStateFor.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 10: Lexical hygiene — shared stop words, prefix floors, both option sets, recall split

Design §3 items 1–2 (§3 intro: query-side options only, no stamp bump, no rebuild — unchanged by `e242fdf`, whose only §3 hunk is item 5). Line numbers are from HEAD `05de1a2`; an earlier task may have moved them — Task 9 inserts two tests (~65 lines: a 38-line cooldown matrix and a 24-line derived-rule test) inside `describe("decideBeforeTool", …)` of `test/activation-hooks.test.ts` (after `:127`) and widens four tail literals in place, so everything below `:127` in that file, including the last `});` (`:517`), sits ~65 lines lower; the import lines `:13` and `:16` do not move. No task before this one touches `src/activation/lexical-snapshot.ts`, `src/activation/recall.ts`, `src/activation/index.ts` or `test/snapshot-builder.test.ts`. Locate every edit by the quoted text, never by the number alone.

**Files:**
- Modify: `src/activation/lexical-snapshot.ts:1-7` (header), `:107-122` (`lexicalSnapshotOptions`), `:124-140` (`lexicalDefaultOptions`); new exports inserted after `snapshotTokenize` (`:97-105`). The module keeps its type-only `minisearch` import (`:9`) — no runtime import, `test/hook-bundle-imports.test.ts:13,55-59` guards it; `HANGUL_TOKEN` (`:44`) is reused.
- Modify: `src/activation/recall.ts:18` (import), `:34-48` (`RECALL_STOP_WORDS`); `recallProcessTerm` (`:52-56`) unchanged.
- Modify: `src/activation/index.ts:28-40` (barrel block for `./lexical-snapshot`).
- Test: `test/activation-hooks.test.ts` (imports `:13`, `:16`; new `describe` appended after the file's last `});`, `:517` at HEAD).
- Test: `test/snapshot-builder.test.ts:160` (one literal stamp pin added after it).
- Must stay green (Step 10): `test/recall-hook.test.ts`, `test/recall-hot-path.test.ts`, `test/hook-core.test.ts`, `test/hook-bundle-imports.test.ts`, `test/cli-import-auto-memory.test.ts`, `test/benchmark/hm-activation.test.ts`, `test/benchmark/hm-product.test.ts`.

**Interfaces:**
- Consumes: nothing from earlier tasks (query-side only; `before_model.min_term_matches` from Task 1 is not read here — Task 11 reads it).
- Produces (all exported from `src/activation/lexical-snapshot.ts`, re-exported by `src/activation/index.ts`):
  - `export const LEXICAL_STOP_WORDS: ReadonlySet<string>`
  - `export const LEXICAL_PREFIX_MIN_CHARS = 4`
  - `export const LEXICAL_PREFIX_MIN_HANGUL = 3`
  - `export function lexicalProcessQueryTerm(term: string): string | null`
  - `export function lexicalPrefix(term: string): boolean`
  - `export function lexicalQueryTerms(prompt: string): string[]` — Task 11 (coverage gate) and Task 12 (`memory:why --prompt`) import it from this module.
  - `lexicalSnapshotOptions().searchOptions.processTerm === lexicalProcessQueryTerm` and `.prefix === lexicalPrefix`; the same two on `lexicalDefaultOptions().searchOptions`; `LEXICAL_TOKENIZER_ID` stays `"code-aware-hangul.v1"`; index-time options unchanged.
  - From `src/activation/recall.ts`: `export const RECALL_RENDERER_WORDS: readonly string[]`; `export const RECALL_STOP_WORDS: ReadonlySet<string> = new Set([...LEXICAL_STOP_WORDS, ...RECALL_RENDERER_WORDS])`; `recallProcessTerm` keeps its signature and body.

Stated choices (made here so the implementer writes exactly one thing):
- The English function words are every member of today's `RECALL_STOP_WORDS` (`recall.ts:40-45`) except the renderer line (`:47`): `failed`, `resolved`, `unresolved`, `tools`, `files`, `import`, `prompt`, `empty`, `episode` — those nine are `RECALL_RENDERER_WORDS`, nothing else moves there (`again`, `last`, `time`, `please`, `let`, `lets`, `just`, `also`, `still`, `now` are request fillers and stay function words). `need` is not in the design's list and stays a content word ("do we need a readme?" → `need`, `readme`).
- The Korean list is design §3.1 verbatim plus `하지` — the stem `stripHangulParticles` leaves of `하지만` (it strips the particle `만`, `lexical-snapshot.ts:80-91`); without it the stop word leaks through its stem both in `lexicalQueryTerms` and in MiniSearch's query processing (the tokenizer emits stem and original, `:97-105`). `하지만` is the only member the stripper changes (`또는` keeps the 2-syllable stem floor; every other member ends in no listed particle).
- `lexicalProcessQueryTerm` lower-cases the term first: MiniSearch's default `processTerm` does, and `lexicalDefaultOptions()` indexes with that default, so a query term must be lowered too or `getUserName` stops matching (`test/activation-hooks.test.ts:437-444`). Then the stop-word check, then the 2-char floor for non-Hangul terms (Hangul of any length stays: `앱`, `집`).
- `lexicalQueryTerms` folds every emitted token onto its particle-stripped stem before the stop-word check, so `스크립트` and `스크립트를` count once (design §3.3: "both fold onto the stem"); distinct stems in first-seen order.
- The recall index keeps its own index-time `processTerm` and its 2-char floor for every script (`recallProcessTerm`, `RECALL_PREFIX_MIN_CHARS` unchanged). A `recall.v1.json` built before this change still loads — its Korean stop-word postings are merely never queried.
- Implementation order: the lexical exports first (Step 4), then the recall split (Step 5, it imports `LEXICAL_STOP_WORDS`), then the two `searchOptions` edits (Step 7). The three unit tests of Step 1 need Steps 4 + 5 (the first one reads `RECALL_RENDERER_WORDS` / `recallProcessTerm`); the option-set and searcher tests need Step 7. `npm run typecheck` compiles `test/**/*.ts` too (`tsconfig.json` `include`): after Step 1 it reports seven TS2305 errors (the `RECALL_RENDERER_WORDS` import and the six `lexical-snapshot` names), after Step 4 exactly one (`RECALL_RENDERER_WORDS`), and it is green from Step 5 on.

- [ ] **Step 1: Write the failing tests in `test/activation-hooks.test.ts`**

Extend the two import lines (`:13` and `:16`) to:

```ts
import { buildRecallIndex, RECALL_RENDERER_WORDS, RECALL_STOP_WORDS, recallProcessTerm } from "../src/activation/recall";
```

```ts
import {
  LEXICAL_PREFIX_MIN_CHARS,
  LEXICAL_PREFIX_MIN_HANGUL,
  LEXICAL_STOP_WORDS,
  LEXICAL_TOKENIZER_ID,
  lexicalDefaultOptions,
  lexicalPrefix,
  lexicalProcessQueryTerm,
  lexicalQueryTerms,
  lexicalSnapshotOptions,
  normalizeLexicalScore,
  snapshotTokenize,
  stripHangulParticles,
} from "../src/activation/lexical-snapshot";
```

`createHarnessFixture`, `fixtureMemory`, `HarnessFixture` (`:30-38`) and `readLexicalSnapshot` (`:19-27`) are already imported. Append after the file's last `});` (`:517` at HEAD):

```ts
describe("lexical query hygiene (rc.4 §3.1–3.2)", () => {
  let fixture: HarnessFixture | null = null;

  afterEach(() => {
    fixture?.cleanup();
    fixture = null;
  });

  test("lexicalProcessQueryTerm drops stop words in both scripts (stem and original form) and 1-char Latin terms; Hangul of any length stays", () => {
    for (const word of ["the", "do", "a", "we", "about", "again", "please"]) expect(lexicalProcessQueryTerm(word), word).toBeNull();
    for (const word of ["그", "이", "것", "또는", "그리고", "하지만", "하지", "다시", "어떻게", "해줘", "해주세요", "주세요", "있다", "되다"]) expect(lexicalProcessQueryTerm(word), word).toBeNull();
    expect(lexicalProcessQueryTerm("x")).toBeNull();
    expect(lexicalProcessQueryTerm("앱")).toBe("앱");
    expect(lexicalProcessQueryTerm("집")).toBe("집");
    expect(lexicalProcessQueryTerm("git")).toBe("git");
    expect(lexicalProcessQueryTerm("Docs")).toBe("docs");
    // renderer vocabulary stays recall-only: "why did the import fail?" names content for the memory index
    for (const word of RECALL_RENDERER_WORDS) {
      expect(LEXICAL_STOP_WORDS.has(word), word).toBe(false);
      expect(lexicalProcessQueryTerm(word), word).toBe(word);
      expect(recallProcessTerm(word), word).toBeNull();
    }
    expect([...RECALL_RENDERER_WORDS]).toEqual(["failed", "resolved", "unresolved", "tools", "files", "import", "prompt", "empty", "episode"]);
    expect(RECALL_STOP_WORDS.size).toBe(LEXICAL_STOP_WORDS.size + RECALL_RENDERER_WORDS.length);
    for (const word of ["the", "그리고", "하지"]) expect(RECALL_STOP_WORDS.has(word), word).toBe(true);
    expect(recallProcessTerm("그리고")).toBeNull();
    expect(recallProcessTerm("tests")).toBe("tests");
  });

  test("lexicalPrefix: Latin terms expand at ≥ 4 chars, Hangul at ≥ 3 syllables", () => {
    expect(LEXICAL_PREFIX_MIN_CHARS).toBe(4);
    expect(LEXICAL_PREFIX_MIN_HANGUL).toBe(3);
    expect(lexicalPrefix("doc")).toBe(false);
    expect(lexicalPrefix("pub")).toBe(false);
    expect(lexicalPrefix("docs")).toBe(true);
    expect(lexicalPrefix("어린")).toBe(false);
    expect(lexicalPrefix("고양")).toBe(false);
    expect(lexicalPrefix("어린이")).toBe(true);
  });

  test("lexicalQueryTerms: distinct content stems — inflected Korean folds onto the stem, stop words and 1-char Latin terms are gone", () => {
    expect(lexicalQueryTerms("do we need a readme?")).toEqual(["need", "readme"]);
    expect(lexicalQueryTerms("a")).toEqual([]);
    expect(lexicalQueryTerms("해줘")).toEqual([]);
    expect(lexicalQueryTerms("pnpm test")).toEqual(["pnpm", "test"]);
    expect(lexicalQueryTerms("하지만 테스트를 다시 돌려 주세요")).toEqual(["테스트", "돌려"]);
    expect(lexicalQueryTerms("스크립트 스크립트를")).toEqual(["스크립트"]);
    expect(lexicalQueryTerms("what is the best way to do this in the repo")).toEqual(["best", "way", "repo"]);
  });

  test("both option sets query with the shared processTerm and prefix predicate; the index side and the tokenizer stamp are unchanged", () => {
    const stamped = lexicalSnapshotOptions();
    const plain = lexicalDefaultOptions();
    expect(stamped.searchOptions?.processTerm).toBe(lexicalProcessQueryTerm);
    expect(plain.searchOptions?.processTerm).toBe(lexicalProcessQueryTerm);
    expect(stamped.searchOptions?.prefix).toBe(lexicalPrefix);
    expect(plain.searchOptions?.prefix).toBe(lexicalPrefix);
    expect(stamped.processTerm).toBeUndefined();
    expect(plain.processTerm).toBeUndefined();
    expect(stamped.tokenize).toBe(snapshotTokenize);
    expect(stamped.searchOptions?.boost).toEqual({ summary: 2.5, aliases: 2, details: 1 });
    expect(stamped.searchOptions?.combineWith).toBe("OR");
    expect(LEXICAL_TOKENIZER_ID).toBe("code-aware-hangul.v1");
  });

  test("searcher: function words and short prefixes no longer hit; exact short terms and Korean stems still do", async () => {
    // other fields: `fixtureMemory` defaults — the searcher reads only the lexical file, which `createHarnessFixture` builds from every row it is given (`snapshot-fixture.ts:173`)
    const rows = [
      fixtureMemory({ id: "docs", summary: "Keep the docs folder in sync with the CLI", details: "" }),
      fixtureMemory({ id: "git", summary: "Never run git push --force on main", details: "" }),
      fixtureMemory({ id: "npm-env", summary: "npm reads the env file before every script", details: "" }),
      fixtureMemory({ id: "ko-prince", summary: "어린왕자 프로젝트의 문서는 영어로 유지한다", details: "", aliases: ["어린왕자"] }),
      fixtureMemory({ id: "ko-goyang", summary: "고양시 지사 서버는 별도 VPN을 쓴다", details: "" }),
      fixtureMemory({ id: "ko-menu", summary: "메뉴 변경은 디자인 리뷰를 거친다", details: "" }),
    ];
    fixture = createHarnessFixture({ memories: rows });
    const searcher = (await readLexicalSnapshot(fixture.paths))!;
    const ids = (query: string): string[] => searcher.search(query, 10).map((hit) => hit.id).sort();
    // `do` is a stop word (before rc.4 it prefix-matched `docs`); `doc` is a 3-char prefix and never expands.
    expect(ids("do we need a readme?")).toEqual([]);
    expect(ids("doc")).toEqual([]);
    expect(ids("docs")).toEqual(["docs"]);
    // exact short Latin terms keep matching
    expect(ids("git")).toEqual(["git"]);
    expect(ids("npm")).toEqual(["npm-env"]);
    expect(ids("env")).toEqual(["npm-env"]);
    // exact 2-syllable Korean nouns keep matching (stem of 서버는 = 서버)
    expect(ids("메뉴")).toEqual(["ko-menu"]);
    expect(ids("서버")).toEqual(["ko-goyang"]);
    // 어린이를 → stem 어린 (2 syllables) no longer expands to 어린왕자; 메뉴 still finds the menu row
    expect(ids("어린이를 위한 메뉴 추가")).toEqual(["ko-menu"]);
    // 고양이 → stem 고양 no longer expands to 고양시
    expect(ids("고양이 아이콘 바꿔줘")).toEqual([]);
    expect(ids("어린왕자 문서")).toEqual(["ko-prince"]);
  });
});
```

- [ ] **Step 2: Add the literal stamp pin to `test/snapshot-builder.test.ts`**

After `expect(lexical.tokenizer).toBe(LEXICAL_TOKENIZER_ID);` (`:160`) insert:

```ts
    expect(lexical.tokenizer).toBe("code-aware-hangul.v1"); // rc.4 moved the hygiene to the query side: no stamp bump, no rebuild
```

- [ ] **Step 3: Run the new tests to verify they fail**

Run: `npx vitest run test/activation-hooks.test.ts`
Expected: FAIL — all five tests of the new describe, each at its first use of a missing export (vite-node resolves a missing name to `undefined`): `TypeError: lexicalProcessQueryTerm is not a function`; `expected undefined to be 4`; `TypeError: lexicalQueryTerms is not a function`; `expected true to be undefined` (`searchOptions.prefix` is still `true`); the searcher test with `expected [ 'docs' ] to deeply equal []` (`do` still prefix-matches `docs`). A whole-file `SyntaxError: … does not provide an export named 'LEXICAL_PREFIX_MIN_CHARS'` is the same failure. `npx vitest run test/snapshot-builder.test.ts` still PASSES (the stamp is already `code-aware-hangul.v1`).

- [ ] **Step 4: Implement the shared set, the two predicates and `lexicalQueryTerms` in `src/activation/lexical-snapshot.ts`; add the header sentence**

(One file: one insertion plus one comment line in the same module header.) In the header comment (`:1-7`), after the line ending `MiniSearch serializes the posting lists, not the options.` (`:4`), add the line:

```ts
 * Query-side hygiene (stop words, prefix floors) lives in `searchOptions` so posting lists and the stamp are unchanged.
```

Insert after `snapshotTokenize` (its closing `}` at `:105`) and before `/** MiniSearch constructor options for `lexical.v1.json` …` (`:107`):

```ts
/**
 * Query-side stop words shared by the memory index and the recall index (rc.4 §3.1): English function words and
 * Korean function words / request fillers. Applied through `searchOptions.processTerm` only — posting lists and the
 * tokenizer stamp are untouched, so existing `lexical.v1.json` files stay valid. `하지` is the stem the particle
 * stripper leaves of `하지만`; the set is checked against stems and original forms alike.
 */
export const LEXICAL_STOP_WORDS: ReadonlySet<string> = new Set([
  "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "at", "for", "with", "from", "by", "as", "into", "about", "over",
  "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did", "done", "have", "has", "had", "can", "could",
  "should", "would", "will", "shall", "may", "might", "must", "not", "no", "yes", "if", "then", "than", "so", "too", "very",
  "it", "its", "this", "that", "these", "those", "there", "here", "we", "us", "our", "i", "me", "my", "you", "your", "he", "she",
  "they", "them", "their", "what", "which", "who", "whom", "how", "why", "when", "where", "again", "last", "time", "please",
  "let", "lets", "just", "also", "still", "now", "up", "out", "all", "any", "some", "more",
  // Korean function words and request fillers (design §3.1) + the stem of 하지만
  "그", "이", "저", "것", "수", "등", "및", "또는", "그리고", "하지만", "하지", "좀", "다시", "지금", "뭐", "어떻게", "왜", "언제", "어디",
  "해줘", "해주세요", "주세요", "있다", "없다", "하다", "되다",
]);
/** Prefix expansion only for Latin terms this long (`do → docs`, `pub → publish` must not count as hits). */
export const LEXICAL_PREFIX_MIN_CHARS = 4;
/** Prefix expansion only for Hangul terms this long in syllables (`어린 → 어린왕자`, `고양 → 고양시` must not). */
export const LEXICAL_PREFIX_MIN_HANGUL = 3;

/** Query-side `processTerm`: lower-cases (as MiniSearch's default does), drops stop words and Latin terms under 2 chars; Hangul of any length stays. */
export function lexicalProcessQueryTerm(term: string): string | null {
  const lowered = term.toLowerCase();
  if (LEXICAL_STOP_WORDS.has(lowered)) return null;
  if (!HANGUL_TOKEN.test(lowered) && lowered.length < 2) return null;
  return lowered;
}

/** Query-side `prefix` predicate: Hangul ≥ 3 syllables, otherwise ≥ 4 chars. Exact matches are unaffected. */
export function lexicalPrefix(term: string): boolean {
  return HANGUL_TOKEN.test(term) ? term.length >= LEXICAL_PREFIX_MIN_HANGUL : term.length >= LEXICAL_PREFIX_MIN_CHARS;
}

/** Distinct content stems of a prompt, in first-seen order: every token folds onto its particle-stripped stem, then `lexicalProcessQueryTerm`. */
export function lexicalQueryTerms(prompt: string): string[] {
  const stems = new Set<string>();
  for (const token of snapshotTokenize(prompt)) {
    const stem = lexicalProcessQueryTerm(stripHangulParticles(token));
    if (stem !== null) stems.add(stem);
  }
  return [...stems];
}
```

`lexicalSnapshotOptions` / `lexicalDefaultOptions` still say `prefix: true` after this step (that is Step 7). MiniSearch 7.2's `SearchOptions` type accepts both functions as written (`node_modules/minisearch/dist/es/index.d.ts:319,402`): `SearchOptions.prefix?: boolean | ((term: string, index: number, terms: string[]) => boolean)` and `SearchOptions.processTerm?: (term: string) => string | string[] | null | undefined | false` — the query-side `processTerm` takes no `fieldName`; that second parameter belongs to the index-time `Options.processTerm` (`:546`), which this task never sets.

Run: `npm run typecheck`
Expected: non-zero — exactly one error, and it is Step 1's import, not this file: `test/activation-hooks.test.ts(13,28): error TS2305: Module '"../src/activation/recall"' has no exported member 'RECALL_RENDERER_WORDS'.` (Step 5 adds that export; the typecheck compiles `test/**/*.ts`, `tsconfig.json` `include`). Nothing under `src/` errors: `HANGUL_TOKEN` (`:44`), `stripHangulParticles` and `snapshotTokenize` are defined above the insertion point and the module gains no import.

- [ ] **Step 5: Split `RECALL_STOP_WORDS` in `src/activation/recall.ts`**

Change the import at `:18` to `import { LEXICAL_STOP_WORDS, LEXICAL_TOKENIZER_ID, normalizeLexicalScore, snapshotTokenize } from "./lexical-snapshot";` and replace `:34-48` (the doc comment + `export const RECALL_STOP_WORDS … ]);`) with:

```ts
/** Vocabulary the derived summary renderer itself emits (`failed`, `tools`, `files`, …): noise for recall, content for the memory index. */
export const RECALL_RENDERER_WORDS: readonly string[] = ["failed", "resolved", "unresolved", "tools", "files", "import", "prompt", "empty", "episode"];
/**
 * Terms that carry no recall signal: the shared function words (`LEXICAL_STOP_WORDS`, both scripts) plus the renderer
 * vocabulary. Without this, a 10-word prompt accumulates enough BM25 from "the / with / what" matches to clear
 * `min_score` on an unrelated episode.
 */
export const RECALL_STOP_WORDS: ReadonlySet<string> = new Set([...LEXICAL_STOP_WORDS, ...RECALL_RENDERER_WORDS]);
```

`RECALL_PREFIX_MIN_CHARS` (`:49-50`), `recallProcessTerm` (`:52-56`) and `recallIndexOptions` (`:58-75`) are unchanged (Stated choices).

Run: `npm run typecheck`
Expected: exit 0 (the `RECALL_RENDERER_WORDS` import of Step 1 now resolves; `recall.ts` imports `LEXICAL_STOP_WORDS` from `./lexical-snapshot`, a module already on its import line and on the hook graph, so no new module or package enters the bundle).

- [ ] **Step 6: Run the three unit tests to verify they pass**

Run: `npx vitest run test/activation-hooks.test.ts -t "lexicalProcessQueryTerm|lexicalPrefix|lexicalQueryTerms"`
Expected: PASS — `lexicalProcessQueryTerm drops stop words …`, `lexicalPrefix: Latin terms expand …`, `lexicalQueryTerms: distinct content stems …` (the two other new tests are filtered out here; they still fail until Step 7: `stamped.searchOptions?.processTerm` is `undefined` and `do` still prefix-matches `docs`).

- [ ] **Step 7: Wire both `searchOptions`**

In `lexicalSnapshotOptions()` (`searchOptions` at `:114-120`) replace the line `prefix: true,` with the two lines `processTerm: lexicalProcessQueryTerm,` and `prefix: lexicalPrefix,`; do the same in `lexicalDefaultOptions()` (`searchOptions` at `:133-138`). Nothing else in either object changes (`tokenize: snapshotTokenize`, the boosts, `fuzzy: false`, `combineWith: "OR"` stay; no `processTerm` at the top level of either object — index time keeps MiniSearch's default).

Run: `npx vitest run test/activation-hooks.test.ts -t "both option sets|searcher:"`
Expected: PASS — `both option sets query with the shared processTerm and prefix predicate …` and `searcher: function words and short prefixes no longer hit …` (the searcher goes through `readLexicalSnapshot` → `lexicalOptionsFor("code-aware-hangul.v1")` → `lexicalSnapshotOptions()`, so the fixture's stamped file is queried with the new predicates).

- [ ] **Step 8: Re-export the new names from the barrel `src/activation/index.ts:28-40`**

The `./lexical-snapshot` export block becomes (alphabetical, six names added; Task 11 later edits the snapshot-reader and before-model blocks below it, which move down six lines):

```ts
export {
  LEXICAL_PREFIX_MIN_CHARS,
  LEXICAL_PREFIX_MIN_HANGUL,
  LEXICAL_SNAPSHOT_FIELDS,
  LEXICAL_STOP_WORDS,
  LEXICAL_TOKENIZER_ID,
  codeAwareTokenize,
  lexicalDefaultOptions,
  lexicalOptionsFor,
  lexicalPrefix,
  lexicalProcessQueryTerm,
  lexicalQueryTerms,
  lexicalSnapshotOptions,
  normalizeLexicalScore,
  snapshotTokenize,
  stripHangulParticles,
  toLexicalDocument,
  type LexicalSnapshotDocument,
} from "./lexical-snapshot";
```

The barrel is not on the hook graph (`test/hook-bundle-imports.test.ts:61-63`), so nothing else changes.

Run: `npm run typecheck`
Expected: exit 0 (this is the last code edit of the task; a misspelled re-export fails here).

- [ ] **Step 9: Run the task's tests to verify they pass**

Run: `npx vitest run test/activation-hooks.test.ts test/snapshot-builder.test.ts`
Expected: PASS, every existing case included: `test/activation-hooks.test.ts:221-242` "baseline always, lexical hits above min_score …" (`global` still matches `use`, `pnpm`, `npm` and the alias `패키지 매니저` exactly; `scoped` is judged by scope before retrieval, so its `scope_mismatch` never depended on a lexical hit), `:437-451` the default-tokenizer file (`getUserName` → lowered query term), `test/snapshot-builder.test.ts:163-166` (`테스트` / `테스트를 돌려` / `env` exact; `pnpm` with an explicit `{ prefix: true }` — per-call options override the predicate).

- [ ] **Step 10: Run the must-stay-green files and the benchmarks**

Run: `npx vitest run test/recall-hook.test.ts test/recall-hot-path.test.ts test/hook-core.test.ts test/hook-bundle-imports.test.ts test/cli-import-auto-memory.test.ts`
Expected: PASS (`test/hook-core.test.ts:573-580` — the Korean prompt still reaches `seedPitfall` through the exact alias terms `테스트`, `시드`, `스크립트`; `:582-583` — `prepare`, `statements` are exact terms of `scopedConvention`; `test/cli-import-auto-memory.test.ts:278,336` — `independent` and `sequence` are exact terms of both rows (`run` only of `PARALLEL_SUMMARY` at `:278`; `running` in `PROGRESS_BULLET_2` is no longer reached from the 3-char `run`); `test/hook-bundle-imports.test.ts:55` — `lexical-snapshot.ts` still has no runtime import; the recall tests send no Korean stop word and recall's English set is unchanged).
Run: `npx vitest run test/benchmark/hm-activation.test.ts test/benchmark/hm-product.test.ts`
Expected: PASS — these files hold `test.fails` cases on the before_model path (hm-activation.test.ts:338, :375; hm-product.test.ts:691, :786); if one now passes, remove its `test.fails` and keep it as a regular test, as the file itself instructs at hm-activation.test.ts:337 (then add that benchmark file to Step 11's `git add`). If a `test.fails` was removed: `npm run typecheck` → exit 0.

- [ ] **Step 11: Commit**

```bash
git add src/activation/lexical-snapshot.ts src/activation/recall.ts src/activation/index.ts test/activation-hooks.test.ts test/snapshot-builder.test.ts
git commit -m "feat(activation): shared stop words and prefix floors on the lexical query side, recall split (0.6.0-rc.4)" -m "lexicalSnapshotOptions() and lexicalDefaultOptions() query with lexicalProcessQueryTerm (lower-case; drop LEXICAL_STOP_WORDS and 1-char Latin terms; Hangul of any length stays) and lexicalPrefix (prefix expansion only at >= 4 Latin chars / >= 3 Hangul syllables; exact matches at any length). LEXICAL_STOP_WORDS holds the English function words formerly in RECALL_STOP_WORDS plus the Korean function words and request fillers of design §3.1 and 하지, the stem the particle stripper leaves of 하지만; RECALL_STOP_WORDS is that set plus RECALL_RENDERER_WORDS (failed, tools, files, …), which stay recall-only. lexicalQueryTerms(prompt) returns the distinct particle-stripped content stems for the coverage gate and memory:why --prompt. Query-side only: posting lists, the code-aware-hangul.v1 stamp and existing lexical.v1.json / recall.v1.json files are unchanged.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 11: Coverage gate, `LexicalHit` fields, `low_coverage`, diagnostics in `result.detail`, prompt-path latency test

Line numbers are from HEAD `05de1a2` (the code is identical at `e242fdf`); Tasks 9 and 10 moved several of them (said at the edit); locate every edit by the quoted text, never by the number alone.

**Files:**
- Modify: `src/activation/snapshot-reader.ts:214-236` (`LexicalHit`, `LexicalSearcher`, the private `MiniSearchLike` / `MiniSearchModule`), `:243-273` (`readLexicalSnapshot`; its returned literal `:257-269`)
- Modify: `src/activation/before-model.ts:1-13` (header), `:20` / `:23` (imports), `:36-43` (`BeforeModelSuppressionKind`), `:45-49` (`BeforeModelSuppression`), `:66-75` (`BeforeModelResult`), `:88-91` (`sourceOf`), `:93-225` (`activateBeforeModel`)
- Modify: `src/adapters/hook-core.ts:597-600` (prompt-path `result.detail`)
- Modify: `src/activation/index.ts:41-57` (snapshot-reader block), `:85-93` (before-model block)
- Modify: `.github/workflows/ci.yml:84-95` (`npm test` step comment + env)
- Test: `test/activation-hooks.test.ts:16` (verify Task 10's `lexicalQueryTerms` import), `:30-38` (fixture import), new tests at the end of `describe("activateBeforeModel", …)` (`:209-325`; Task 9 inserted tests above it, so the numbers moved)
- Test: `test/hook-core.test.ts:11` (verify Task 9's `summarizeHookResult` import), new imports after `:11`, new test after the alias test `before_model: a Korean prompt reaches a memory through its aliases; scoped rows need a path token` (`:573-588`, moved by Task 9; the test itself is not edited)
- Test: `test/hook-latency.test.ts` (new `describe` after `:84`)
- Must stay green (run at the end): `test/cli-import-auto-memory.test.ts`, `test/recall-hook.test.ts`, `test/recall-hot-path.test.ts`, `test/hook-adapters.test.ts`, `test/cli-settings.test.ts`, `test/snapshot-builder.test.ts`, `test/hook-bundle-imports.test.ts`, `test/benchmark/hm-activation.test.ts`, `test/benchmark/hm-product.test.ts`

**Interfaces:**
- Consumes:
  - Task 1 — `HarnessConfig.before_model.min_term_matches: number` (default **2**, `pickNumber(…, min 0)`, 0 disables the gate).
  - Task 10 — `lexicalQueryTerms(prompt: string): string[]` (distinct particle-stripped content stems; stop words and 1-char Latin terms gone) and the query-side `processTerm` / `prefix` predicate already wired into `lexicalSnapshotOptions()` / `lexicalDefaultOptions()`; `stripHangulParticles` (existing, `lexical-snapshot.ts:80-91`). Task 10 added `lexicalQueryTerms` to the `../src/activation/lexical-snapshot` import of `test/activation-hooks.test.ts` (`:16`) — keep it.
  - Task 9 — `summarizeHookResult` already in the `../src/adapters/hook-core` import of `test/hook-core.test.ts` (`:11`) — keep it (G3).
- Produces:
  - `src/activation/snapshot-reader.ts`:
    - `export interface LexicalHit { id: string; score: number; queryTerms: string[]; match: Record<string, string[]> }` (`queryTerms` = MiniSearch `SearchResult.queryTerms`, the query terms that matched, each listed once; `match` = `SearchResult.match`, matched index term → field names).
    - `export interface LexicalIndexLike { search(query: string): Array<{ id: unknown; score: number; queryTerms: string[]; match: Record<string, string[]> }>; readonly documentCount: number }` — a loaded `lexical.v1.json` index and a `MiniSearch<LexicalSnapshotDocument>` built in memory both satisfy it (`SearchResult.match: MatchInfo = { [term: string]: string[] }`, `dist/es/index.d.ts:610-640`).
    - `export function lexicalSearcherFromIndex(index: LexicalIndexLike, meta: { dbGeneration: number; recentSummaries?: readonly RecentSummary[]; tokenizer?: string }): LexicalSearcher` — the one place `LexicalHit`s are filled; `readLexicalSnapshot(paths)` keeps its signature and is built on it.
  - `src/activation/before-model.ts`:
    - `BeforeModelSuppressionKind` gains `"low_coverage"` (after `"retrieval_miss"`).
    - `export type BeforeModelDiagnosticSource = "lexical" | "dense" | "both" | "baseline"` (`"both"` = the fused `hybrid` source).
    - `export interface BeforeModelDiagnostics { activated: Array<{ id: string; source: BeforeModelDiagnosticSource; score: number; lexical_raw: number | null; lexical_norm: number | null; query_terms: string[] }>; near_misses: Array<{ id: string; kind: BeforeModelSuppressionKind; lexical_norm: number | null; query_terms: string[] }> }`.
    - `BeforeModelResult.diagnostics: BeforeModelDiagnostics` (required).
    - A rejected hit is suppressed `{ kind: "low_coverage", reason: \`matched ${k} of ${contentStems.length} query terms\` }`.
  - `src/adapters/hook-core.ts` prompt path: `result.detail.activated = activation.diagnostics.activated; result.detail.near_misses = activation.diagnostics.near_misses;` — the hooks.log summary line is unchanged.
  - `test/hook-latency.test.ts`: a prompt-path measurement under `HM_PROMPT_LATENCY_BUDGET_MS` (default `"40"`); `.github/workflows/ci.yml` sets `HM_PROMPT_LATENCY_BUDGET_MS: "160"` on the `npm test` step.

Stated choices:
- `k` = number of distinct **stems** among `hit.queryTerms`, each folded with `stripHangulParticles` (the folding `lexicalQueryTerms` applies to the prompt), so `스크립트` + `스크립트를` count once. MiniSearch already lists each matched query term once (`assignUniqueTerm`, `dist/es/index.js:1739`) and keys `match` by the matched **index** term (`:1745`), so a prefix expansion `suite → suites` is keyed `suites` while `queryTerms` says `suite`.
- 1–2-stem regime: keep iff an alias field matched or at least one matched query term is itself a key of `hit.match` (an exact index term, not a prefix expansion) — the same rule for k = 1 and k = 2. ≥ 3 stems: keep iff an alias field matched or k ≥ `min_term_matches`.
- A prompt with no content stems (Review Focus 1) never reaches `coversPrompt`: Task 10's query `processTerm` drops every term, MiniSearch's `combineResults` returns an empty map for an empty term list (`dist/es/index.js:1646-1648`), so `lexical.search` returns `[]` and the lexical loop body never runs; the helper only compares `contentStemCount`, it never divides by or indexes into the stem list. The pinned prompts are `해줘` (Korean request filler), `a` (1-char Latin) and the function-word-only `do we have it` / `what is this`. The Review Focus wording `do we need it` is **not** zero-stem under Task 10's set (`need` is a content word — Task 10 pins `lexicalQueryTerms("do we need a readme?")` → `["need", "readme"]`), so it is not used.
- `near_misses` lists the lexical rows that failed a gate — `low_coverage`, or `retrieval_miss` whose `lexical_norm < min_score` — sorted by `lexical_norm` desc then `id` asc, first three (design §3.4 "below the gates"). Rows that passed both gates but fell outside the RRF width (`max_items * 2`, `before-model.ts:178`) or the item budget are not near misses; the 300-row `pnpm test` block pins `[]`. `lexical_norm` is always a number there; the field keeps `| null` per the interface table.
- `lexical_raw` / `lexical_norm` are `null` for baseline items and for dense-only items the lexical leg never returned; `score` is the item's combined score (`InjectedItem.score`, always a number).
- `test/hook-core.test.ts:582-583` stays as it is: the prompt "how should I prepare statements in src/db/store.ts?" has the content stems `prepare`, `statements`, `src`, `db`, `store`, `ts` (6) and `scopedConvention` matches two of them exactly — `prepare` in its summary ("… after prepare", `:113`) and `statements` in its details ("Leaked statements keep …", `:114`) — so k = 2 ≥ `min_term_matches` 2 and the row is still injected under the gate. Likewise the Korean alias prompt (`:574`) matches `seedPitfall` on the exact alias terms `테스트`, `시드`, `스크립트` (k = 3, alias field) and the dense-stub prompt (`:603`) matches `scopedConvention` on `statements` + `leak → leaked` (k = 2).
- The 300-row `pnpm test` pin passes `lastScopeRef: "test/hooks.test.ts"`: without a path token only the 13 `**/*` before_model rows of `generateMemories(300)` (indices ≡ 8 mod 24) and `global` are scoped, so the searcher is asked for `max(RETRIEVAL_WIDTH 20, 14) = 20` hits (`before-model.ts:79,147`; the reader slices MiniSearch's score-sorted results at that limit). MiniSearch ranks every `test/**` row above every `**/*` row — the generator writes `test` into both summary and details of a `test/**` row (`… about test/** and …` / `keep the test/** area …`, `test/helpers/snapshot-fixture.ts:406-407`) but only into the summary of a `**/*` row (its command is `pm test`, `:378`) — so the 20 would be `host`, `global` and 18 scope-mismatched `test/**` rows and only two items would be injected. The scope ref brings the 25 `test/**` before_model rows (indices ≡ 5 or 21 mod 24) into scope (39 scoped → limit 39): the 39 best raw hits are `host`, `global` and all 37 `test/**` rows (12 of them before_tool-only), so the `**/*` rows stay outside the limit as `retrieval_miss`, and the three injected generated rows are the best-scoring `test/**` before_model rows. `global` is second because `pnpm` is an exact summary term of two rows out of 304 while `test` occurs in 75.
- CI budget 160 ms = 4× the local default, the ratio the pre-tool budget already uses (15 → 60).
- README.md:450 (what the debug line carries) is README prose: Task 17 (G4).

- [ ] **Step 1: Write the failing tests in `test/activation-hooks.test.ts`**

Verify Task 10's import: `grep -n "lexicalQueryTerms" test/activation-hooks.test.ts` prints the `../src/activation/lexical-snapshot` import block (`:16`, now multi-line) — keep it. Extend the `./helpers/snapshot-fixture` import (`:30-38`) with `generateMemories` (alphabetical, after `fixtureRule`). Append inside `describe("activateBeforeModel", …)` right before the `});` that closes it (directly above `describe("session start and after tool", …)`; `baseline`, `scoped`, `globalRow`, `hostLoaded` are the describe's rows, `:210-213`; `snapshotMemoryScore` is imported at `:17`, `SnapshotMemory` at `:29`, `loaded.byId` is the `LoadedSnapshot` map, `snapshot-reader.ts:210`):

```ts
  const gateRows = () => ({
    release: fixtureMemory({ id: "release", type: "workflow", lifecycle_triggers: ["before_model"], summary: "Run the full vitest suite before every release", details: "" }),
    notes: fixtureMemory({ id: "notes", type: "workflow", lifecycle_triggers: ["before_model"], summary: "Vitest config lives in vitest.config.ts", details: "" }),
    aliasOnly: fixtureMemory({ id: "alias-only", type: "workflow", lifecycle_triggers: ["before_model"], summary: "Deploy with the blue-green script", details: "", aliases: ["release"] }),
    nightly: fixtureMemory({ id: "nightly", type: "workflow", lifecycle_triggers: ["before_model"], summary: "Suites run nightly", details: "" }),
  });
  /** The gate rows (plus `extra`) in a fresh fixture; `base` carries every `activateBeforeModel` argument but the prompt and config. */
  async function gateFixture(extra: SnapshotMemory[] = []) {
    const rows = gateRows();
    fixture = createHarnessFixture({ memories: [...extra, ...Object.values(rows)] });
    const loaded = readActiveSnapshot(fixture.paths, { spawnWorker: null })!;
    const lexical = await readLexicalSnapshot(fixture.paths);
    return { rows, base: { loaded, lexical, lastScopeRef: null, host: "claude-code" as const, now: FIXTURE_NOW } };
  }
  const GATED_PROMPT = "when is the next release of the vitest suite"; // content stems: next, release, vitest, suite
  const OPEN_GATE = { before_model: { ...DEFAULT_CONFIG.before_model, min_term_matches: 0 } };

  test("coverage gate (rc.4 §3.3): a ≥ 3-stem prompt needs two distinct matched stems or an alias hit; min_term_matches 0 restores today's behaviour; dense-only hits are not gated", async () => {
    const { base } = await gateFixture();
    const gated = await activateBeforeModel({ ...base, prompt: GATED_PROMPT, config: DEFAULT_CONFIG });
    expect(gated.items.map((item) => item.id)).toEqual(["release", "alias-only"]);
    expect(gated.suppressed).toContainEqual({ id: "notes", kind: "low_coverage", reason: "matched 1 of 4 query terms" });
    expect(gated.suppressed).toContainEqual({ id: "nightly", kind: "low_coverage", reason: "matched 1 of 4 query terms" });

    const open = await activateBeforeModel({ ...base, prompt: GATED_PROMPT, config: OPEN_GATE });
    expect(open.items.map((item) => item.id)).toEqual(["release", "notes", "alias-only", "nightly"]);
    expect(open.suppressed.filter((entry) => entry.kind === "low_coverage")).toEqual([]);

    const dense = { topk: async () => ({ ids: ["notes"], scores: [0.9] }) };
    const rescued = await activateBeforeModel({ ...base, prompt: GATED_PROMPT, dense, config: DEFAULT_CONFIG });
    expect(rescued.items.find((item) => item.id === "notes")?.source).toBe("dense");
    expect(rescued.suppressed.find((entry) => entry.id === "notes")).toBeUndefined();
  });

  test("coverage gate: a 1–2-stem prompt keeps an exact single match and drops a prefix-only one", async () => {
    const { base } = await gateFixture();
    const two = await activateBeforeModel({ ...base, prompt: "vitest suite", config: DEFAULT_CONFIG });
    expect(two.items.map((item) => item.id)).toEqual(["release", "notes"]);
    expect(two.suppressed).toContainEqual({ id: "nightly", kind: "low_coverage", reason: "matched 1 of 2 query terms" });
    expect(two.suppressed.find((entry) => entry.id === "alias-only")?.kind).toBe("retrieval_miss");

    const one = await activateBeforeModel({ ...base, prompt: "release", config: DEFAULT_CONFIG });
    expect(one.items.map((item) => item.id).sort()).toEqual(["alias-only", "release"]);

    const open = await activateBeforeModel({ ...base, prompt: "vitest suite", config: OPEN_GATE });
    expect(open.items.map((item) => item.id)).toEqual(["release", "notes", "nightly"]);
  });

  test("coverage gate (Review Focus 1): a prompt with no content stems injects baseline rows only — every scoped row is a retrieval_miss, no low_coverage, no exception", async () => {
    const { base } = await gateFixture([baseline, globalRow]);
    // `해줘` is a Korean request filler, `a` a 1-char Latin term, the English prompts are function words only (LEXICAL_STOP_WORDS, Task 10).
    for (const prompt of ["해줘", "a", "do we have it", "what is this"]) {
      expect(lexicalQueryTerms(prompt), prompt).toEqual([]);
      const result = await activateBeforeModel({ ...base, prompt, config: DEFAULT_CONFIG });
      expect(result.items.map((item) => item.id), prompt).toEqual(["baseline"]);
      expect(result.lexicalUsed, prompt).toBe(true);
      expect(result.suppressed.filter((entry) => entry.kind === "retrieval_miss").map((entry) => entry.id).sort(), prompt).toEqual(["alias-only", "global", "nightly", "notes", "release"]);
      expect(result.suppressed.filter((entry) => entry.kind === "low_coverage"), prompt).toEqual([]);
      expect(result.diagnostics.near_misses, prompt).toEqual([]);
    }
  });

  test("diagnostics: activated carries source, scores and matched stems; near_misses lists the gated lexical rows by normalized score", async () => {
    const { rows, base } = await gateFixture();
    const gated = await activateBeforeModel({ ...base, prompt: GATED_PROMPT, config: DEFAULT_CONFIG });
    expect(gated.diagnostics.activated.map((entry) => [entry.id, entry.source, [...entry.query_terms].sort()])).toEqual([
      ["release", "lexical", ["release", "suite", "vitest"]],
      ["alias-only", "lexical", ["release"]],
    ]);
    expect(gated.diagnostics.near_misses.map((miss) => [miss.id, miss.kind, miss.query_terms])).toEqual([
      ["notes", "low_coverage", ["vitest"]],
      ["nightly", "low_coverage", ["suite"]],
    ]);

    const two = await activateBeforeModel({ ...base, prompt: "vitest suite", config: DEFAULT_CONFIG });
    expect(two.diagnostics.near_misses).toEqual([{ id: "nightly", kind: "low_coverage", lexical_norm: expect.any(Number), query_terms: ["suite"] }]);
    const first = two.diagnostics.activated[0]!;
    expect([first.id, first.source, [...first.query_terms].sort()]).toEqual(["release", "lexical", ["suite", "vitest"]]);
    expect(first.lexical_norm).toBeGreaterThanOrEqual(DEFAULT_CONFIG.before_model.min_score);
    expect(first.lexical_raw).toBeGreaterThan(first.lexical_norm!);
    expect(first.score).toBeCloseTo(snapshotMemoryScore(rows.release, Date.parse(FIXTURE_NOW)) * 0.4 + first.lexical_norm! * 0.6, 6);

    const dense = { topk: async () => ({ ids: ["notes"], scores: [0.9] }) };
    const rescued = await activateBeforeModel({ ...base, prompt: GATED_PROMPT, dense, config: DEFAULT_CONFIG });
    const notes = rescued.diagnostics.activated.find((entry) => entry.id === "notes")!;
    expect(notes).toMatchObject({ source: "dense", query_terms: ["vitest"] });
    expect(notes.lexical_norm).toBeGreaterThanOrEqual(DEFAULT_CONFIG.before_model.min_score);

    const open = await activateBeforeModel({ ...base, prompt: "vitest suite", config: OPEN_GATE });
    expect(open.diagnostics.near_misses).toEqual([]);
  });

  test("300-row latency corpus: function-word prompts inject nothing beyond baseline, `pnpm test` keeps its exact `test` hits, diagnostics mirror the injected items", async () => {
    fixture = createHarnessFixture({ memories: [baseline, scoped, globalRow, hostLoaded, ...generateMemories(300)] });
    const loaded = readActiveSnapshot(fixture.paths, { spawnWorker: null })!;
    const lexical = await readLexicalSnapshot(fixture.paths);
    expect(lexical?.documentCount).toBe(304);
    const base = { loaded, lexical, lastScopeRef: null, host: "claude-code" as const, config: DEFAULT_CONFIG, now: FIXTURE_NOW };

    const readme = await activateBeforeModel({ ...base, prompt: "do we need a readme?" });
    expect(readme.items.map((item) => item.id)).toEqual(["baseline"]);
    expect(readme.diagnostics.near_misses).toEqual([]);
    const bare = await activateBeforeModel({ ...base, prompt: "a" });
    expect(bare.items.map((item) => item.id)).toEqual(["baseline"]);

    // Without a path token the 20 best raw hits are out-of-scope `test/**` rows (stated choice); the scope ref puts the 25 `test/**`
    // before_model rows in scope (limit 39) and pins the exact `test` hits.
    const pnpm = await activateBeforeModel({ ...base, prompt: "pnpm test", lastScopeRef: "test/hooks.test.ts" });
    expect(pnpm.items).toHaveLength(DEFAULT_CONFIG.before_model.max_items);
    expect(pnpm.items.map((item) => item.id).slice(0, 2)).toEqual(["baseline", "global"]);
    for (const item of pnpm.items.slice(2)) expect(loaded.byId.get(item.id)?.scope_glob, item.id).toBe("test/**");
    expect(pnpm.suppressed.filter((entry) => entry.kind === "low_coverage")).toEqual([]);
    expect(pnpm.diagnostics.activated.map((entry) => entry.id)).toEqual(pnpm.items.map((item) => item.id));
    expect(pnpm.diagnostics.near_misses).toEqual([]); // every lexical row passed both gates; rows outside the fusion width are not near misses
    for (const entry of pnpm.diagnostics.activated) {
      if (entry.source === "baseline") {
        expect(entry.lexical_norm).toBeNull();
        continue;
      }
      expect(entry.source).toBe("lexical");
      expect(entry.query_terms.every((term) => term === "pnpm" || term === "test")).toBe(true);
      expect(entry.lexical_norm).toBeGreaterThanOrEqual(DEFAULT_CONFIG.before_model.min_score);
    }
  });
```

- [ ] **Step 2: Write the failing test in `test/hook-core.test.ts`**

Verify Task 9's edit: `grep -n "summarizeHookResult" test/hook-core.test.ts` shows it inside the `../src/adapters/hook-core` import (`:11`) — keep it. Add after that import:

```ts
import type { BeforeModelDiagnostics } from "../src/activation/before-model";
import { formatHookLogLine } from "../src/adapters/hook-io";
import { parseHookLogLine } from "../src/cli/lib/hooks-log";
```

Insert after the test `before_model: a Korean prompt reaches a memory through its aliases; scoped rows need a path token` (`:573-588`; `run`, `fixture`, `seedPitfall`, `FIXTURE_NOW` are the describe's / file's existing names):

```ts
  test("before_model: result.detail carries per-hit diagnostics (activated, near_misses); the hooks.log summary line still parses", async () => {
    const korean = await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "테스트 전에 시드 스크립트를 먼저 실행해야 해?", prompt_id: "p-14" }));
    expect(korean.activated).toContain(seedPitfall.id);
    const activated = korean.detail.activated as BeforeModelDiagnostics["activated"];
    const seed = activated.find((entry) => entry.id === seedPitfall.id)!;
    expect(seed.source).toBe("lexical");
    expect(seed.lexical_norm).toBeGreaterThanOrEqual(0.35);
    expect(seed.lexical_raw).toBeGreaterThan(seed.lexical_norm!);
    expect([...seed.query_terms].sort()).toEqual(["스크립트", "시드", "테스트"]);
    const misses = korean.detail.near_misses as BeforeModelDiagnostics["near_misses"];
    expect(misses.length).toBeLessThanOrEqual(3);
    for (const miss of misses) {
      expect(["retrieval_miss", "low_coverage"]).toContain(miss.kind);
      expect(typeof miss.lexical_norm).toBe("number");
    }
    const line = formatHookLogLine(summarizeHookResult(korean, 5), FIXTURE_NOW);
    expect(parseHookLogLine(line)).toMatchObject({ event: "prompt", activated: korean.activated.length, suppressed: korean.suppressed, status: "ok" });
  });
```

- [ ] **Step 3: Run the new tests to verify they fail**

Run: `npx vitest run test/activation-hooks.test.ts -t "coverage gate|diagnostics"`
Expected: FAIL — all five new tests, each at its first gate- or diagnostics-dependent assertion: the ≥ 3-stem test with `expected [ 'release', 'notes', 'alias-only', 'nightly' ] to deeply equal [ 'release', 'alias-only' ]` (no gate yet: `min_term_matches` from Task 1 is present but unread); the 1–2-stem test with `expected [ 'release', 'notes', 'nightly' ] to deeply equal [ 'release', 'notes' ]`; the Review Focus 1 test and the 300-row test with `TypeError: Cannot read properties of undefined (reading 'near_misses')` (their `items` / `suppressed` assertions already hold thanks to Task 10's stop words; `result.diagnostics` does not exist); the diagnostics test with `TypeError: Cannot read properties of undefined (reading 'activated')`.
Run: `npx vitest run test/hook-core.test.ts -t "per-hit diagnostics"`
Expected: FAIL with `TypeError: Cannot read properties of undefined (reading 'find')` (`detail.activated` is undefined).

- [ ] **Step 4: Fill `queryTerms` / `match` in `src/activation/snapshot-reader.ts`**

Replace `export interface LexicalHit {` … through the `MiniSearchModule` interface (`:214-236`; `LexicalSearcher` in between is unchanged — keep it verbatim) with:

```ts
export interface LexicalHit {
  id: string;
  /** Raw MiniSearch BM25 score. */
  score: number;
  /** MiniSearch `SearchResult.queryTerms`: the query terms that matched this row, each once (a prefix query `moto` is listed as `moto`). */
  queryTerms: string[];
  /** MiniSearch `SearchResult.match`: matched index term → fields (`summary`, `details`, `aliases`) it occurred in. */
  match: Record<string, string[]>;
}

// `export interface LexicalSearcher { … }` stays here exactly as at HEAD (:220-227).

/** What a `LexicalSearcher` needs from MiniSearch: a loaded `lexical.v1.json` index or one built in memory (CLI fallback). */
export interface LexicalIndexLike {
  search(query: string): Array<{ id: unknown; score: number; queryTerms: string[]; match: Record<string, string[]> }>;
  readonly documentCount: number;
}

interface MiniSearchModule {
  default: { loadJS(js: unknown, options: unknown): LexicalIndexLike };
}

/** Wraps a MiniSearch index as the searcher the hooks and `hm memory:why --prompt` use; the only place `LexicalHit`s are filled. */
export function lexicalSearcherFromIndex(index: LexicalIndexLike, meta: { dbGeneration: number; recentSummaries?: readonly RecentSummary[]; tokenizer?: string }): LexicalSearcher {
  return {
    documentCount: index.documentCount,
    dbGeneration: meta.dbGeneration,
    recentSummaries: [...(meta.recentSummaries ?? [])],
    tokenizer: meta.tokenizer,
    search(query: string, limit: number): LexicalHit[] {
      if (query.trim().length === 0 || limit <= 0) return [];
      return index
        .search(query)
        .slice(0, limit)
        .map((hit) => ({ id: String(hit.id), score: hit.score, queryTerms: [...hit.queryTerms], match: { ...hit.match } }));
    },
  };
}
```

In `readLexicalSnapshot`, replace the returned object literal (`return { documentCount: index.documentCount, …, search(query, limit) … }`, HEAD `:257-269`) with `return lexicalSearcherFromIndex(index, { dbGeneration: parsed.db_generation, recentSummaries: parsed.recent_summaries, tokenizer });` — keep the surrounding `try` / `catch → null` and the `tokenizer` / `index` locals, and drop the now-unused `recentSummaries` / `dbGeneration` locals (`:255-256`). One file, one bundle: `MiniSearchModule.loadJS` returns `LexicalIndexLike`, which `lexicalSearcherFromIndex` consumes and `readLexicalSnapshot` calls — the parts only typecheck together.

Run: `npm run typecheck`
Expected: exit 2: errors only in the two test files of Steps 1–2 — `test/hook-core.test.ts` TS2305 `Module '"../src/activation/before-model"' has no exported member 'BeforeModelDiagnostics'`, `test/activation-hooks.test.ts` TS2339 `Property 'diagnostics' does not exist on type 'BeforeModelResult'` and TS2367 on each `entry.kind === "low_coverage"` comparison, and TS7006 `Parameter 'entry' implicitly has an 'any' type` (also 'miss', 'term') on the callbacks that hang off `.diagnostics` in the diagnostics and 300-row tests — `gated.diagnostics.activated.map((entry) …)`, `gated.diagnostics.near_misses.map((miss) …)`, `rescued.diagnostics.activated.find((entry) …)`, `pnpm.diagnostics.activated.map((entry) …)`, `entry.query_terms.every((term) …)` — plus one TS7006 in `test/hook-core.test.ts` at `activated.find((entry) …)` (the unresolved `BeforeModelDiagnostics` makes `activated` `any`; an `any` receiver gives a callback parameter no contextual type under `strict`); nothing under `src/` — `npx tsc --noEmit -p tsconfig.json 2>&1 | grep -c '^src/'` prints 0 (`before-model.ts` reads only `hit.id` / `hit.score` so far; `recall.ts:93,113` has its own `RecallHit` searcher and is unaffected). The typecheck (`package.json:84`, `tsconfig.json:12` includes `test/**/*.ts`) stays red until Step 6a adds `BeforeModelResult.diagnostics`.

- [ ] **Step 5: Add the types and the three helpers to `src/activation/before-model.ts`**

Imports: `:20` becomes `import { lexicalQueryTerms, normalizeLexicalScore, stripHangulParticles } from "./lexical-snapshot";`; `:23` becomes `import { scopeMatches, type LexicalHit, type LexicalSearcher, type LoadedSnapshot } from "./snapshot-reader";`. Kind union (`:36-43`): add `| "low_coverage"` after `| "retrieval_miss"` (nothing in `src/` switches exhaustively over the kind; `before-model.ts` is its only producer). After `BeforeModelSuppression` (`:45-49`) add:

```ts
export type BeforeModelDiagnosticSource = "lexical" | "dense" | "both" | "baseline";

/** Per-hit detail for `hooks.log` (debug line) and `hm memory:why --prompt`; never part of the injected text. */
export interface BeforeModelDiagnostics {
  activated: Array<{ id: string; source: BeforeModelDiagnosticSource; score: number; lexical_raw: number | null; lexical_norm: number | null; query_terms: string[] }>;
  /** Top three lexical rows that failed `min_score` or the coverage gate, by normalized score. */
  near_misses: Array<{ id: string; kind: BeforeModelSuppressionKind; lexical_norm: number | null; query_terms: string[] }>;
}
```

Below `sourceOf` (`:88-91`) add the three helpers:

```ts
/** Distinct particle-stripped stems of the matched query terms (the folding `lexicalQueryTerms` applies to the prompt). */
function matchedStems(hit: LexicalHit): string[] {
  return [...new Set(hit.queryTerms.map((term) => stripHangulParticles(term)))];
}

/**
 * Coverage gate (rc.4 §3.3). `min` 0 disables it. An alias hit always passes (an alias is a deliberate recall hook).
 * ≥ 3 content stems: at least `min` distinct matched stems. 1–2 content stems: some matched query term must be an
 * exact index term of the row (a key of `match`), not a prefix expansion. Never called with `contentStemCount` 0:
 * such a prompt has no query terms left, so the searcher returns no hit; the helper only compares `contentStemCount`
 * and never divides by or indexes into the stem list.
 */
function coversPrompt(hit: LexicalHit, stems: readonly string[], contentStemCount: number, min: number): boolean {
  if (min <= 0) return true;
  if (Object.values(hit.match).some((fields) => fields.includes("aliases"))) return true;
  if (contentStemCount >= 3) return stems.length >= min;
  return hit.queryTerms.some((term) => Object.prototype.hasOwnProperty.call(hit.match, term));
}
```

and `function diagnosticSource(source: InjectionSource): BeforeModelDiagnosticSource` — `"hybrid"` → `"both"`, `"dense"` and `"baseline"` → themselves, anything else → `"lexical"`.

`BeforeModelResult` and `activateBeforeModel` are untouched in this step. One file, one bundle: the helpers need the new imports and `LexicalHit`'s fields; `BeforeModelDiagnostics` needs the widened kind.

Run: `npm run typecheck`
Expected: exit 2: only the TS2339 `diagnostics` errors and the five TS7006 callback parameters that hang off them in `test/activation-hooks.test.ts` remain (the export cleared TS2305 and the hook-core TS7006, the kind member cleared TS2367); nothing under `src/` — the same grep prints 0 (the helpers and `lexicalQueryTerms` are unused until Step 6, and `tsconfig.json:2-11` sets no `noUnusedLocals`, so that is not an error; `LexicalHit.queryTerms` / `.match` exist since Step 4).

- [ ] **Step 6a: `BeforeModelResult.diagnostics` and the new locals of `activateBeforeModel` (`src/activation/before-model.ts`)**

`BeforeModelResult` (`:66-75`) gains `diagnostics: BeforeModelDiagnostics;` after `recall`. In `activateBeforeModel`: next to `const suppressed: BeforeModelSuppression[] = [];` (`:96`) add `const lexicalSeen = new Map<string, { raw: number; norm: number; queryTerms: string[] }>();` and `const lowCoverage = new Map<string, string>();`; after the two `pathTokens` lines (`:100-101`) add `const contentStems = lexicalQueryTerms(prompt);` and `const minTerms = config.before_model.min_term_matches;`. Directly above the `return` (`:224`) add the placeholder `const diagnostics: BeforeModelDiagnostics = { activated: [], near_misses: [] };` and return `{ items: budget.included, suppressed, text, lexicalUsed, denseUsed, recall, diagnostics }` — a required field must be returned for the typecheck to pass; Step 6c replaces the placeholder with the real assembly.

Run: `npm run typecheck`
Expected: exit 0 — the first green typecheck since Step 1 (no other code constructs a `BeforeModelResult`; the four locals are unused until Step 6b).

- [ ] **Step 6b: The gate in the lexical loop and `low_coverage` in the miss loop**

Lexical loop (`for (const hit of lexical.search(prompt, Math.max(RETRIEVAL_WIDTH, scoped.length)))`, `:147-153`), keeping the order "record, then `min_score`, then coverage": after the unchanged `const normalized = normalizeLexicalScore(hit.score);` add `const stems = matchedStems(hit);` and `lexicalSeen.set(hit.id, { raw: hit.score, norm: normalized, queryTerms: stems });`; keep the unchanged `if (normalized < config.before_model.min_score) continue;`; then add

```ts
        if (!coversPrompt(hit, stems, contentStems.length, minTerms)) {
          lowCoverage.set(hit.id, `matched ${String(stems.length)} of ${String(contentStems.length)} query terms`);
          continue;
        }
```

before the unchanged `lexicalById.set(…)` / `lexicalList.push(…)` pair. Miss loop (`for (const memory of scoped) { if (!hitIds.has(memory.id)) { suppressed.push({ … "retrieval_miss" … }) } }`, `:188-192`) becomes (a dense rescue puts the row in `hitIds`, so a gated lexical hit the helper rescued is not suppressed):

```ts
    for (const memory of scoped) {
      if (hitIds.has(memory.id)) continue;
      const low = lowCoverage.get(memory.id);
      suppressed.push(
        low === undefined
          ? { id: memory.id, kind: "retrieval_miss", reason: `no lexical hit ≥ ${config.before_model.min_score} and no dense hit ≥ ${DENSE_HIT_THRESHOLD}` }
          : { id: memory.id, kind: "low_coverage", reason: low }
      );
    }
```

Run: `npx vitest run test/activation-hooks.test.ts -t "coverage gate"`
Expected: PASS — the ≥ 3-stem, the 1–2-stem and the Review Focus 1 tests (the last one's `near_misses` assertion holds against the Step 6a placeholder; it becomes a real check in Step 6c). The diagnostics, 300-row and hook-core tests still fail.

- [ ] **Step 6c: Build the diagnostics and update the header**

Replace the Step 6a placeholder with:

```ts
  const minScore = config.before_model.min_score;
  const diagnostics: BeforeModelDiagnostics = {
    activated: budget.included.map((item) => {
      const seen = lexicalSeen.get(item.id);
      return { id: item.id, source: diagnosticSource(item.source), score: item.score, lexical_raw: seen?.raw ?? null, lexical_norm: seen?.norm ?? null, query_terms: seen?.queryTerms ?? [] };
    }),
    near_misses: suppressed
      .flatMap((entry) => {
        const seen = lexicalSeen.get(entry.id);
        if (seen === undefined) return [];
        if (entry.kind !== "low_coverage" && !(entry.kind === "retrieval_miss" && seen.norm < minScore)) return [];
        return [{ id: entry.id, kind: entry.kind, lexical_norm: seen.norm, query_terms: seen.queryTerms }];
      })
      .sort((left, right) => (right.lexical_norm ?? 0) - (left.lexical_norm ?? 0) || left.id.localeCompare(right.id))
      .slice(0, 3),
  };
```

(the `return` line from Step 6a stays). Header (`:1-13`): add one sentence — "rc.4: a lexical hit must also cover the prompt (`before_model.min_term_matches` distinct matched stems on a ≥ 3-stem prompt, an exact or alias match on a shorter one), else `low_coverage`; `diagnostics` carries per-hit scores and matched terms for hooks.log and `hm memory:why --prompt`."

Run: `npx vitest run test/activation-hooks.test.ts -t "coverage gate|diagnostics"`
Expected: PASS (all five; the hook-core test still fails until Step 7).

- [ ] **Step 7: Copy the diagnostics into the prompt hook's detail — `src/adapters/hook-core.ts:597-600`**

After `result.detail.suppressed = activation.suppressed;` add `result.detail.activated = activation.diagnostics.activated;` and `result.detail.near_misses = activation.diagnostics.near_misses;`. `summarizeHookResult` (`:146-159`) and the summary line are untouched.

Run: `npx vitest run test/hook-core.test.ts -t "per-hit diagnostics"`
Expected: PASS.

- [ ] **Step 8: Barrel — `src/activation/index.ts`**

Add `lexicalSearcherFromIndex` and `type LexicalIndexLike` to the `./snapshot-reader` block (`:41-57`); add `type BeforeModelDiagnosticSource`, `type BeforeModelDiagnostics`, `type BeforeModelSuppressionKind` to the `./before-model` block (`:85-93`); alphabetical within each block.

Run: `npm run typecheck`
Expected: exit 0.

- [ ] **Step 9: Run the task's tests to verify they pass**

Run: `npx vitest run test/activation-hooks.test.ts test/hook-core.test.ts`
Expected: PASS, including the unchanged pins: `test/activation-hooks.test.ts:221-242` ("should I use pnpm or npm for scripts?" matches `use`, `pnpm`, `npm` exactly; the Korean alias prompt `:233` matches `패키지`, `매니저` in the alias field; `:236` matches `finally`, `blocks`, `statements`), `:244-263` the dense rescue, Task 10's new describe; `test/hook-core.test.ts:573-580` (the Korean alias row, k = 3), `:582-583` (`scopedConvention` with k = 2: `prepare`, `statements`), `:590-610` (the dense stub; `scopedConvention` also hits lexically on `statements` + `leak`).

- [ ] **Step 10a: Run the must-stay-green files**

Run: `npx vitest run test/cli-import-auto-memory.test.ts test/recall-hook.test.ts test/recall-hot-path.test.ts test/hook-adapters.test.ts test/cli-settings.test.ts test/snapshot-builder.test.ts test/hook-bundle-imports.test.ts`
Expected: PASS (`test/cli-import-auto-memory.test.ts:278` — "Should I run the independent test suites in sequence, one after another?" matches `run`, `independent`, `sequence` in "Run independent work in parallel rather than in sequence"; `:336` matches `independent`, `sequence` in "Parallelize independent work instead of running it in sequence"; `test/cli-settings.test.ts:152-171` the hooks.log reader; `test/hook-bundle-imports.test.ts` — `before-model.ts` only widened an import from `./lexical-snapshot`, which it already had).
Run: `npx vitest run test/benchmark/hm-activation.test.ts test/benchmark/hm-product.test.ts`
Expected: PASS — these files hold `test.fails` cases on the before_model path (hm-activation.test.ts:338, :375; hm-product.test.ts:691, :786); if one now passes, remove its `test.fails` and keep it as a regular test, as the file itself instructs at hm-activation.test.ts:337.

- [ ] **Step 10b: Typecheck**

Run: `npm run typecheck`
Expected: exit 0 (no other `LexicalSearcher` implementation exists in `src/`; `test/` constructs none).

- [ ] **Step 11: Commit the gate**

```bash
git add src/activation/snapshot-reader.ts src/activation/before-model.ts src/adapters/hook-core.ts src/activation/index.ts test/activation-hooks.test.ts test/hook-core.test.ts
git commit -m "feat(activation): coverage gate on query stems (low_coverage), LexicalHit queryTerms/match, before_model diagnostics in result.detail (0.6.0-rc.4)" -m "A lexical hit must also cover the prompt: before_model.min_term_matches distinct matched stems on a prompt of three or more content stems, an exact or alias match on a shorter one; a rejected hit is suppressed low_coverage and min_term_matches 0 disables the gate. A prompt with no content stems reaches no hit and injects baseline rows only. LexicalHit carries MiniSearch's queryTerms and match (lexicalSearcherFromIndex is the one place hits are filled). BeforeModelResult.diagnostics (activated with source / score / lexical_raw / lexical_norm / query_terms; the top three near_misses below the gates) is copied into result.detail of the prompt hook; the hooks.log summary line is unchanged." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 12: Add the prompt-path latency measurement to `test/hook-latency.test.ts`**

After `const BUDGET_MS = …` (`:15`) add `const PROMPT_BUDGET_MS = Number.parseFloat(process.env.HM_PROMPT_LATENCY_BUDGET_MS ?? "40");`. Extend the header comment (`:1-6`) with: "The `prompt` path (MiniSearch load + lexical query over the same 300 rows) has its own budget, `HM_PROMPT_LATENCY_BUDGET_MS` (default 40 ms; CI sets its own)." Append after the first `describe` (`:84`; `normalize`, `median`, `RUNS`, `claudeStdin`, `generateMemories`, `recordingRuntime`, `HarnessFixture`, `RecordingRuntime`, `NormalizedHookInput` are the file's existing names):

```ts
describe("prompt latency smoke (300 memories)", () => {
  let fixture: HarnessFixture;
  let recording: RecordingRuntime;
  let counter = 0;
  const prompts = ["do we need a readme?", "why did the build fail yesterday", "write a unit test for the patch service", "테스트 전에 시드 스크립트를 먼저 실행해야 해?"];

  function nextPrompt(): NormalizedHookInput {
    counter += 1;
    return normalize(claudeStdin(fixture, "UserPromptSubmit", { prompt: prompts[counter % prompts.length]!, prompt_id: `p-lat-prompt-${String(counter)}` }));
  }

  beforeAll(() => {
    fixture = createHarnessFixture({ memories: generateMemories(300) });
    recording = recordingRuntime(fixture);
  });

  afterAll(() => {
    fixture.cleanup();
  });

  test(`median in-process prompt run ≤ ${String(PROMPT_BUDGET_MS)} ms for English and Korean prompts`, async () => {
    // Warm-up: minisearch import, index load, module caches.
    for (let index = 0; index < 5; index += 1) {
      const input = nextPrompt();
      await runHook(input.event, input, recording.runtime);
    }
    const samples: number[] = [];
    for (let index = 0; index < RUNS; index += 1) {
      const input = nextPrompt();
      const started = performance.now();
      const result = await runHook(input.event, input, recording.runtime);
      samples.push(performance.now() - started);
      expect(result.status).toBe("ok");
    }
    const p50 = median(samples);
    const max = Math.max(...samples);
    // eslint-disable-next-line no-console
    console.info(`prompt in-process: p50 ${p50.toFixed(2)} ms, max ${max.toFixed(2)} ms over ${String(RUNS)} runs / 300 memories`);
    expect(p50).toBeLessThanOrEqual(PROMPT_BUDGET_MS);
  });
});
```

Run: `npx vitest run test/hook-latency.test.ts`
Expected: PASS, printing `prompt in-process: p50 … ms`. Every prompt opens a new turn; the previous prompt-only segment is closed as `interrupted` and written to queue/ (`hasEpisodeContent` counts the prompt line) but never spawns extract (`no_signal`) — the per-run cost includes one queue-file and one state-file write, which the real hook pays too; `fixture.cleanup()` removes the files. Both describes use their own fixture directory.

- [ ] **Step 13: Give CI its own prompt budget — `.github/workflows/ci.yml:92-95`**

Add `HM_PROMPT_LATENCY_BUDGET_MS: "160"` under `env:` after `HM_LATENCY_BUDGET_MS: "60"` (`:94`), and extend the comment block (`:84-91`) with one line: `# HM_PROMPT_LATENCY_BUDGET_MS relaxes the prompt-path p50 (default 40 ms) by the same factor: the prompt hook loads MiniSearch and the index on every call.`

Run: `grep -n "LATENCY_BUDGET_MS" .github/workflows/ci.yml`
Expected: five lines — the top-of-file note (`:26`, unchanged), the step's existing comment line (`… against HM_LATENCY_BUDGET_MS`), the new `HM_PROMPT_LATENCY_BUDGET_MS relaxes …` comment line, and the two `env:` entries `HM_LATENCY_BUDGET_MS: "60"` / `HM_PROMPT_LATENCY_BUDGET_MS: "160"` (HEAD has three).

- [ ] **Step 14: Commit the latency measurement**

```bash
git add test/hook-latency.test.ts .github/workflows/ci.yml
git commit -m "test(hooks): prompt-path latency budget HM_PROMPT_LATENCY_BUDGET_MS, CI sets 160 ms (0.6.0-rc.4)" -m "The prompt hook loads MiniSearch and lexical.v1.json on every call and never shared the pre-tool budget; its in-process p50 over 31 runs / 300 memories (English and Korean prompts) now has its own budget: default 40 ms locally, 160 ms in CI (the 4x the pre-tool budget already uses)." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 12: `hm memory:why --prompt "<text>"` — explain the before_model injection offline

Design §3.5 (amended 2026-12-03): `--prompt` runs the hooks' own `activateBeforeModel` offline over the snapshot files (dense null) and explains the result; when `active.v1.json` **or `lexical.v1.json`** is missing or unreadable the same data is built from the database and the report says so, as `--tool` does today. Review Focus 5 is pinned here.

Line numbers are from HEAD `05de1a2`; an earlier task may have moved them; locate every edit by the quoted text. Known movers: Task 9 edited `memory-why.ts` `:4-5` (docstring) and `:82-89` (`tailStateFor`) in place, and appended a `recently_fired` test inside `describe("hm memory:why", …)` of `test/cli-pipeline.test.ts`, so that describe's closing `});` is no longer `:410` — it is the last line of the file.

**Files:**
- Modify: `src/cli/commands/memory-why.ts:1-7` (header), `:9-26` (imports), `:28-34` (`memoryWhyOptions`), `:120-162` (`runMemoryWhy`); new code after `MemoryWhyReport` (`:36-42`), after `loadSnapshotForWhy` (`:69-80`) and after `renderWhyReport` (`:91-118`); `tailStateFor` (`:82-89`, Task 9's shape) is reused unchanged
- Modify: `src/cli/registry.ts:118-125` (`memory:why` entry: `summary`, `usage`)
- Modify: `README.md:401`, `README.ko.md:401` (the `hm memory:why` row of the CLI reference table — this task is the row's sole owner, G4; Task 17 only greps it)
- Test: `test/cli-pipeline.test.ts:6` (`node:fs` import), `:11` (type import), a helper and two tests inside `describe("hm memory:why", …)` before its closing `});`
- Must stay green (run at the end): `test/cli-import-auto-memory.test.ts` (uses `memory:why --tool` through `whyBash`, `:163`), `test/cli-pipeline.test.ts` unfiltered; `test/docs-cli-reference.test.ts` and `test/cli-registry.test.ts` are run by the steps that satisfy them

**Interfaces:**
- Consumes:
  - Task 11 — `BeforeModelResult.diagnostics: BeforeModelDiagnostics` (`activated[]` with `source: BeforeModelDiagnosticSource`, `score`, `lexical_raw`, `lexical_norm`, `query_terms`; `near_misses[]` with `id`, `kind`, `lexical_norm`, `query_terms`), `BeforeModelSuppressionKind` incl. `"low_coverage"`, the `low_coverage` reason `matched ${k} of ${n} query terms`, `lexicalSearcherFromIndex(index: LexicalIndexLike, meta: { dbGeneration: number; recentSummaries?: readonly RecentSummary[]; tokenizer?: string }): LexicalSearcher`; `readLexicalSnapshot(paths)` keeps returning `null` for a missing or corrupt file.
  - Task 10 — `lexicalQueryTerms(prompt: string): string[]` (`src/activation/lexical-snapshot.ts`).
  - Task 9 — `tailStateFor(ctx, sessionRef: string | null): { tail: Pick<TailState, "firedKeys" | "lastScopeRef" | "recentFires">; session: string | null }` (module-private, `memory-why.ts:82-89`; only `tail.lastScopeRef` is read here).
  - Task 1 — `HarnessConfig.before_model.min_term_matches` (reported under `gates`).
  - Existing: `readActiveSnapshot` / `isSnapshotStale` / `readLexicalSnapshot` (`src/activation/snapshot-reader.ts:192`, `:138`, `:243`), `LexicalSearcher.documentCount` (`:220-227`), `readRecallSnapshot` (`src/activation/recall.ts:168`), `activateBeforeModel` + `BeforeModelParams` (`src/activation/before-model.ts:51-64`, `:93`; `recall` / `sessionKey` optional), `InjectedItem` (`src/activation/injection.ts:22`: `id`, `type`, `summary`, `authority`, `score`), `extractScopeRefs(text, root?)` (`src/activation/tool-vocabulary.ts:256`; strips trailing punctuation), `buildSnapshotData(db, paths, { now, config })` → `data.active`, `data.lexicalDocuments`, `data.recentSummaries` (`src/db/snapshot.ts:266`), `createLexicalIndex(): MiniSearch<LexicalDocument>` (`:359`; `buildLexicalSnapshot` at `:363-365` is the `addAll` model), `LEXICAL_TOKENIZER_ID` (`lexical-snapshot.ts:16`), `readDb`, `guard` / `usageError(message, hint = null)` (`src/cli/lib/cli-error.ts:31-58`), `flagString`, `shortId` (`src/cli/lib/lookup.ts:17`, 8 chars), `clip` (`src/cli/lib/memory-render.ts:33`), `ctx.out.result(value, render)` (`src/cli/lib/output.ts:28`), `MemoryType` / `Authority` re-exported by `src/core/vocabulary.ts:19`, `:67`.
- Produces (`src/cli/commands/memory-why.ts`):
  - `memoryWhyOptions.prompt: { type: "string", description: "Prompt text: explain the before_model (UserPromptSubmit) injection instead of a tool call", placeholder: "<text>" }`.
  - `export interface MemoryWhyPromptReport { prompt: string; path_tokens: string[]; content_stems: string[]; gates: { min_score: number; min_term_matches: number }; tail: { session: string | null; last_scope_ref: string | null }; snapshot: { source: "file" | "database"; built_at: string; db_generation: number; memories: number; stale: boolean }; lexical: { source: "file" | "database"; documents: number }; activated: Array<{ id: string; type: MemoryType; authority: Authority; summary: string; source: BeforeModelDiagnosticSource; score: number; lexical_raw: number | null; lexical_norm: number | null; query_terms: string[] }>; near_misses: BeforeModelDiagnostics["near_misses"]; suppressed: BeforeModelSuppression[]; suppressed_by_kind: Array<{ kind: BeforeModelSuppressionKind; count: number; ids: string[] }>; recall: string[]; text: string | null }`.
  - `export function renderWhyPromptReport(report: MemoryWhyPromptReport): string[]` — its third line reads `snapshot from <source> (gen N, N active rows); lexical from <source> (N documents); gates min_score …, min_term_matches …`, so a database-built index prints `lexical from database` (Review Focus 5's wording); a stale snapshot adds the line `snapshot predates the database (the hooks request a reindex on their next run; hm snapshot:rebuild refreshes it now)`.
  - `runMemoryWhy`: `--prompt` runs the prompt path; `--tool` + `--prompt` → usage error `--tool and --prompt are mutually exclusive` (exit 2); neither → `--tool or --prompt is required` (exit 2; replaces `--tool is required` — no test or doc pins the old text); blank `--prompt` → `--prompt needs text` (exit 2). `--json` prints the report object as today.
  - Registry usage `"--tool <name> --target <text> [--input <json>] [--session <key>] [--permission-mode <m>] | --prompt <text>"`; both README rows carry `--prompt`.
- Shared lines (G3): `test/cli-pipeline.test.ts:6` becomes `import { existsSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";` — Task 9 added `statSync`; keep it; `utimesSync` (stale pin) and `writeFileSync` (unparsable-file pin) are this task's. The `memory-why.ts` docstring edit is additive after Task 9's `recently_fired` addition at `:4-5`; neither task restates the HEAD header.

Stated choices:
- `suppressed_by_kind` lists kinds in the fixed order `status_inactive, ttl_expired, trigger_mismatch, host_loaded, scope_mismatch, retrieval_miss, low_coverage, budget_limit`, omits kinds with no rows, and carries `ids` only for `retrieval_miss`, `low_coverage`, `scope_mismatch` (the interface table's three; `trigger_mismatch` would list every before_tool-only row).
- Database fallback for the lexical index (design §3.5 amended, Review Focus 5): `readLexicalSnapshot` already returns `null` for a missing or corrupt `lexical.v1.json` (`snapshot-reader.ts:243-250` — a failed `JSON.parse` and a failed `isLexicalSnapshot` both return null; Task 11 keeps that contract), so `loadLexicalForWhy` needs no `existsSync` and no try/catch. It builds the index in memory from `buildSnapshotData(...).lexicalDocuments` with `createLexicalIndex()` + `addAll` (what `buildLexicalSnapshot` does) wrapped by Task 11's `lexicalSearcherFromIndex`, and reports `lexical.source: "database"` — the same fallback `--tool` already has for `active.v1.json` (`loadSnapshotForWhy`, `:69-80`); without it a missing index would print every scoped row as `retrieval_miss`. The active and lexical fallbacks each call `buildSnapshotData` (two read sessions in the rare both-missing case; acceptable for a debugging command).
- Staleness is `isSnapshotStale(loaded.snapshot, ctx.paths)` for a file-backed snapshot and `false` for a database-built one — exactly what `readSnapshotFacts` computes (`src/cli/lib/diagnostics.ts:126-141`); no reindex is requested (`checkStale: false`, `spawnWorker: null`, as `loadSnapshotForWhy` does today). A stale snapshot is still explained (exit 0) with the note.
- `host` is `"claude-code"` and `sessionKey` is `null` (the CLI excludes no session from recall, `recall.ts:239`); `dense` is `null` (no helper from the CLI); `recall` is `readRecallSnapshot(ctx.paths)` when `config.recall.enabled`, else `null` (as `hook-core.ts:578`). `--session` is accepted with `--prompt` and contributes the last scope ref, as the hook would.
- The implementation is three single-file steps (3, 4, 5), each ending in a check: the option, the report type, the two constants and the lexical loader (typecheck); the renderer and `runPromptWhy` (typecheck); the `runMemoryWhy` dispatch and the header (the Step 1 tests). Between them the new code is unreferenced, which `tsc` accepts: `tsconfig.json` sets no `noUnusedLocals` / `noUnusedParameters`, and the repository has no lint script (`package.json` `scripts`).
- The troubleshooting table (`README.md:436`) and the autonomy sections of the READMEs belong to Task 17; this task changes only the CLI-reference row in each README (both languages in one step: the docs guard checks the two files together).

- [ ] **Step 1: Write the failing tests in `test/cli-pipeline.test.ts`**

Change `:6` to the G3 union above and `:11` to `import type { MemoryWhyPromptReport, MemoryWhyReport } from "../src/cli/commands/memory-why";`. Insert before the `});` that closes `describe("hm memory:why", …)` (the last line of the file; after Task 9's `recently_fired` test):

```ts
  /** Four active before_model rows: a baseline row, a global row with a Korean alias, a `src/db/**`-scoped row and a row only the prefix expansion `test` → `testing` reaches. Other fields: `humanMemory` defaults. */
  async function seedPromptCorpus(): Promise<{ baselineId: string; globalId: string; scopedId: string; prefixOnlyId: string }> {
    const ids = { baselineId: "", globalId: "", scopedId: "", prefixOnlyId: "" };
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      ids.baselineId = memories.create(humanMemory({ type: "policy", summary: "Always run eslint before committing", scopeGlob: "**/*", activationClass: "baseline", lifecycleTriggers: ["before_model"] })).id;
      ids.globalId = memories.create(humanMemory({ type: "workflow", summary: "Use pnpm instead of npm for every script", scopeGlob: "**/*", aliases: ["패키지 매니저"], lifecycleTriggers: ["before_model"] })).id;
      ids.scopedId = memories.create(humanMemory({ type: "workflow", summary: "Free sql.js statements in finally blocks", scopeGlob: "src/db/**", lifecycleTriggers: ["before_model"] })).id;
      ids.prefixOnlyId = memories.create(humanMemory({ type: "workflow", summary: "Publishing needs a green testing pipeline", scopeGlob: "**/*", lifecycleTriggers: ["before_model"] })).id;
    });
    return ids;
  }

  test("--prompt explains the before_model injection: items with matched terms, near misses, grouped suppressions, path tokens, content stems", async () => {
    const { baselineId, globalId, scopedId, prefixOnlyId } = await seedPromptCorpus();

    const hit = (await runHm(project, ["memory:why", "--prompt", "should I use pnpm or npm for scripts?", "--json"], clockOptions())).json<MemoryWhyPromptReport>();
    expect(hit.snapshot).toMatchObject({ source: "file", stale: false, memories: 4 });
    expect(hit.lexical).toEqual({ source: "file", documents: 4 });
    expect(hit.gates).toEqual({ min_score: 0.35, min_term_matches: 2 });
    expect(hit.tail).toEqual({ session: null, last_scope_ref: null });
    expect(hit.path_tokens).toEqual([]);
    expect(hit.content_stems).toEqual(["use", "pnpm", "npm", "scripts"]);
    expect(hit.activated.map((item) => item.id)).toEqual([baselineId, globalId]);
    expect(hit.activated[0]).toMatchObject({ source: "baseline", lexical_norm: null, query_terms: [] });
    const globalItem = hit.activated[1]!;
    expect(globalItem.source).toBe("lexical");
    expect([...globalItem.query_terms].sort()).toEqual(["npm", "pnpm", "use"]);
    expect(globalItem.lexical_norm).toBeGreaterThanOrEqual(0.35);
    expect(hit.suppressed_by_kind).toEqual([
      { kind: "scope_mismatch", count: 1, ids: [scopedId] },
      { kind: "retrieval_miss", count: 1, ids: [prefixOnlyId] },
    ]);
    expect(hit.near_misses).toEqual([]);
    expect(hit.recall).toEqual([]);
    expect(hit.text).toContain("[harness-memory] WORKFLOW (human): Use pnpm instead of npm for every script");

    const gated = (await runHm(project, ["memory:why", "--prompt", "pnpm test", "--json"], clockOptions())).json<MemoryWhyPromptReport>();
    expect(gated.content_stems).toEqual(["pnpm", "test"]);
    expect(gated.activated.map((item) => item.id)).toEqual([baselineId, globalId]);
    expect(gated.suppressed_by_kind).toContainEqual({ kind: "low_coverage", count: 1, ids: [prefixOnlyId] });
    expect(gated.suppressed.find((entry) => entry.id === prefixOnlyId)?.reason).toBe("matched 1 of 2 query terms");
    expect(gated.near_misses).toEqual([{ id: prefixOnlyId, kind: "low_coverage", lexical_norm: expect.any(Number), query_terms: ["test"] }]);

    const text = await runHm(project, ["memory:why", "--prompt", "pnpm test"], clockOptions());
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("content stems [pnpm, test]");
    expect(text.stdout).toContain("lexical from file (4 documents)");
    expect(text.stdout).toContain("activated (2):");
    expect(text.stdout).toContain("near misses (1):");
    expect(text.stdout).toContain(`low_coverage (1): ${prefixOnlyId.slice(0, 8)}`);
    expect(text.stdout).toContain("additionalContext:");
    expect(text.stdout).not.toContain("snapshot predates the database");

    const withPath = (await runHm(project, ["memory:why", "--prompt", "finally blocks for statements in src/db/store.ts?", "--json"], clockOptions())).json<MemoryWhyPromptReport>();
    expect(withPath.path_tokens).toEqual(["src/db/store.ts"]);
    expect(withPath.activated.map((item) => item.id)).toContain(scopedId);

    expect((await runHm(project, ["memory:why", "--tool", "Bash", "--prompt", "pnpm test"])).code).toBe(2);
    expect((await runHm(project, ["memory:why", "--prompt", "   "])).code).toBe(2);
  });

  test("--prompt without a lexical snapshot (Review Focus 5): a missing or unparsable lexical.v1.json is built from the database and reported as such; a stale snapshot prints the note and exits 0", async () => {
    const { baselineId, globalId } = await seedPromptCorpus();
    const promptArgs = ["memory:why", "--prompt", "pnpm test"];

    // lexical.v1.json missing (a project that never ran snapshot:rebuild); active.v1.json is still read from the file.
    rmSync(project.paths.snapshotLexical);
    const missing = (await runHm(project, [...promptArgs, "--json"], clockOptions())).json<MemoryWhyPromptReport>();
    expect(missing.snapshot).toMatchObject({ source: "file", stale: false });
    expect(missing.lexical).toEqual({ source: "database", documents: 4 });
    expect(missing.activated.map((item) => item.id)).toEqual([baselineId, globalId]);
    const missingText = await runHm(project, promptArgs, clockOptions());
    expect(missingText.code).toBe(0);
    expect(missingText.stdout).toContain("lexical from database (4 documents)");

    // lexical.v1.json unparsable.
    writeFileSync(project.paths.snapshotLexical, "{", "utf8");
    const corrupt = (await runHm(project, [...promptArgs, "--json"], clockOptions())).json<MemoryWhyPromptReport>();
    expect(corrupt.lexical).toEqual({ source: "database", documents: 4 });
    expect(corrupt.activated.map((item) => item.id)).toEqual([baselineId, globalId]);
    expect((await runHm(project, promptArgs, clockOptions())).stdout).toContain("lexical from database (4 documents)");

    // The database file changed after the snapshot was built.
    const stat = statSync(project.paths.db);
    const later = new Date(stat.mtimeMs + 60_000);
    utimesSync(project.paths.db, later, later);
    const stale = await runHm(project, promptArgs, clockOptions());
    expect(stale.code).toBe(0);
    expect(stale.stdout).toContain("snapshot predates the database");
    expect((await runHm(project, [...promptArgs, "--json"], clockOptions())).json<MemoryWhyPromptReport>().snapshot).toMatchObject({ source: "file", stale: true });

    // Without either snapshot file everything is built from the database (read-only); a database-built snapshot is never stale.
    rmSync(project.paths.snapshotActive);
    rmSync(project.paths.snapshotLexical);
    const fromDb = (await runHm(project, [...promptArgs, "--json"], clockOptions())).json<MemoryWhyPromptReport>();
    expect(fromDb.snapshot).toMatchObject({ source: "database", stale: false });
    expect(fromDb.lexical).toEqual({ source: "database", documents: 4 });
    expect(fromDb.activated.map((item) => item.id)).toEqual([baselineId, globalId]);
  });
```

(`humanMemory`, `MemoryRepository`, `seedProject`, `runHm`, `clockOptions`, `CLI_NOW` are already imported at `:26-30`; `project` is the file-level `CliProject`. `seedProject` rebuilds both snapshot files on every write, and the four active rows are four lexical documents. The stale pin uses the database file's real mtime — `isSnapshotStale` compares against `snapshot.source.mtime_ms` with a 1 ms tolerance, `snapshot-reader.ts:30`, `:138-147` — not `CLI_NOW`, which is unrelated to the file's mtime.)

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run test/cli-pipeline.test.ts -t "prompt"` (no other test name in the file contains `prompt`; a `--prompt` filter would be read as a flag)
Expected: FAIL, both tests at their first `runHm(... "--prompt" ...)`: the dispatcher exits 2 (`main.ts:131-136`: `error: unknown option --prompt` on stderr, empty stdout), so `.json<MemoryWhyPromptReport>()` throws `SyntaxError: Unexpected end of JSON input`.

- [ ] **Step 3: Add the option, the report type, the two constants and the lexical loader to `src/cli/commands/memory-why.ts`**

Imports (`:9-26`, kept sorted by module path): add
`import { activateBeforeModel, type BeforeModelDiagnostics, type BeforeModelDiagnosticSource, type BeforeModelSuppression, type BeforeModelSuppressionKind } from "../../activation/before-model";` before `:11`,
`import { LEXICAL_TOKENIZER_ID, lexicalQueryTerms } from "../../activation/lexical-snapshot";` and `import { readRecallSnapshot } from "../../activation/recall";` between `:11` and `:12`;
`:12` → `import { compileSnapshotRegexes, isSnapshotStale, lexicalSearcherFromIndex, readActiveSnapshot, readLexicalSnapshot, type LexicalSearcher, type LoadedSnapshot } from "../../activation/snapshot-reader";`,
`:13` → add `extractScopeRefs` (after `canonicalizeHostTool`), `:16` → `import { toolFamily, type Authority, type CanonicalTool, type MemoryType, type ShellDialect } from "../../core/vocabulary";`, `:18` → `import { buildSnapshotData, createLexicalIndex } from "../../db/snapshot";`.
(`activateBeforeModel`, `lexicalQueryTerms`, `readRecallSnapshot`, `isSnapshotStale`, `extractScopeRefs` are first used in Step 4 — see the stated choice on unreferenced code.)

Options (`:28-34`): after the `tool` line add `prompt: { type: "string", description: "Prompt text: explain the before_model (UserPromptSubmit) injection instead of a tool call", placeholder: "<text>" },`.

After `MemoryWhyReport` (`:36-42`) add the `MemoryWhyPromptReport` interface from **Produces** verbatim, then:

```ts
const KIND_ORDER: readonly BeforeModelSuppressionKind[] = ["status_inactive", "ttl_expired", "trigger_mismatch", "host_loaded", "scope_mismatch", "retrieval_miss", "low_coverage", "budget_limit"];
/** Kinds whose rows are worth naming one by one; the rest are counts (trigger_mismatch would list every before_tool-only row). */
const ID_LISTED_KINDS: ReadonlySet<BeforeModelSuppressionKind> = new Set(["retrieval_miss", "low_coverage", "scope_mismatch"]);
```

After `loadSnapshotForWhy` (`:80`) add:

```ts
/** `lexical.v1.json`, or the same index built in memory from the database when the file is missing or unreadable (readLexicalSnapshot returns null for both). */
async function loadLexicalForWhy(ctx: CommandContext, now: string): Promise<{ lexical: LexicalSearcher; source: "file" | "database" }> {
  const fromFile = await readLexicalSnapshot(ctx.paths);
  if (fromFile !== null) return { lexical: fromFile, source: "file" };
  const data = await readDb(ctx, (db) => buildSnapshotData(db, ctx.paths, { now, config: ctx.config }));
  const index = createLexicalIndex();
  index.addAll(data.lexicalDocuments);
  return { lexical: lexicalSearcherFromIndex(index, { dbGeneration: data.active.db_generation, recentSummaries: data.recentSummaries, tokenizer: LEXICAL_TOKENIZER_ID }), source: "database" };
}
```

Run: `npm run typecheck`
Expected: exit 0 — this is where `MiniSearch<LexicalDocument>` from `createLexicalIndex()` is checked against Task 11's `LexicalIndexLike` (`search(query)` returns `SearchResult[]`, whose `queryTerms: string[]` and `match: MatchInfo` satisfy the shape; `documentCount` is a number getter). `KIND_ORDER`, `ID_LISTED_KINDS` and `loadLexicalForWhy` are still unreferenced.

- [ ] **Step 4: Add `renderWhyPromptReport` and `runPromptWhy` to `src/cli/commands/memory-why.ts`**

After `renderWhyReport` (`:118`) add:

```ts
export function renderWhyPromptReport(report: MemoryWhyPromptReport): string[] {
  const lines = [
    `prompt: ${clip(report.prompt, 120)}`,
    `path tokens [${report.path_tokens.join(", ")}]; content stems [${report.content_stems.join(", ")}]${report.tail.session === null ? "" : `; session ${report.tail.session}, last scope ref ${report.tail.last_scope_ref ?? "-"}`}`,
    `snapshot from ${report.snapshot.source} (gen ${String(report.snapshot.db_generation)}, ${String(report.snapshot.memories)} active rows); lexical from ${report.lexical.source} (${String(report.lexical.documents)} documents); gates min_score ${String(report.gates.min_score)}, min_term_matches ${String(report.gates.min_term_matches)}`,
  ];
  if (report.snapshot.stale) lines.push("snapshot predates the database (the hooks request a reindex on their next run; hm snapshot:rebuild refreshes it now)");
  lines.push(`activated (${String(report.activated.length)}):`);
  for (const item of report.activated) {
    lines.push(`  ${shortId(item.id)} ${item.type} ${item.authority} ${item.source} score ${item.score.toFixed(2)}${item.lexical_norm === null ? "" : ` lexical ${item.lexical_norm.toFixed(2)}`} terms [${item.query_terms.join(", ")}]  ${clip(item.summary, 80)}`);
  }
  if (report.activated.length === 0) lines.push("  none");
  lines.push(`near misses (${String(report.near_misses.length)}):`);
  for (const miss of report.near_misses) lines.push(`  ${shortId(miss.id)} ${miss.kind} lexical ${miss.lexical_norm === null ? "-" : miss.lexical_norm.toFixed(2)} terms [${miss.query_terms.join(", ")}]`);
  if (report.near_misses.length === 0) lines.push("  none");
  lines.push(`suppressed (${String(report.suppressed.length)}):`);
  for (const group of report.suppressed_by_kind) lines.push(`  ${group.kind} (${String(group.count)})${group.ids.length === 0 ? "" : `: ${group.ids.map(shortId).join(", ")}`}`);
  if (report.suppressed.length === 0) lines.push("  none");
  if (report.recall.length > 0) lines.push(`recall: ${report.recall.join(", ")}`);
  if (report.text !== null) {
    lines.push("additionalContext:");
    for (const line of report.text.split("\n")) lines.push(`  ${line}`);
  }
  return lines;
}

/** `--prompt`: the hook's own `activateBeforeModel` over the snapshot files (dense null, no reindex request), explained. */
async function runPromptWhy(ctx: CommandContext, promptText: string): Promise<number> {
  const now = ctx.clock();
  const { loaded, source } = await loadSnapshotForWhy(ctx, now);
  const stale = source === "file" && isSnapshotStale(loaded.snapshot, ctx.paths);
  const lexical = await loadLexicalForWhy(ctx, now);
  const recall = ctx.config.recall.enabled ? await readRecallSnapshot(ctx.paths) : null;
  const { tail, session } = tailStateFor(ctx, flagString(ctx.args, "session"));
  const result = await activateBeforeModel({ loaded, lexical: lexical.lexical, dense: null, prompt: promptText, lastScopeRef: tail.lastScopeRef, host: "claude-code", config: ctx.config, now, recall, sessionKey: null });
  const diagnosticById = new Map(result.diagnostics.activated.map((entry) => [entry.id, entry]));
  const report: MemoryWhyPromptReport = {
    prompt: promptText,
    path_tokens: extractScopeRefs(promptText),
    content_stems: lexicalQueryTerms(promptText),
    gates: { min_score: ctx.config.before_model.min_score, min_term_matches: ctx.config.before_model.min_term_matches },
    tail: { session, last_scope_ref: tail.lastScopeRef },
    snapshot: { source, built_at: loaded.snapshot.built_at, db_generation: loaded.snapshot.db_generation, memories: loaded.snapshot.memories.length, stale },
    lexical: { source: lexical.source, documents: lexical.lexical.documentCount },
    activated: result.items.map((item) => {
      const diagnostic = diagnosticById.get(item.id);
      return { id: item.id, type: item.type, authority: item.authority, summary: item.summary, source: diagnostic?.source ?? "lexical", score: item.score, lexical_raw: diagnostic?.lexical_raw ?? null, lexical_norm: diagnostic?.lexical_norm ?? null, query_terms: diagnostic?.query_terms ?? [] };
    }),
    near_misses: result.diagnostics.near_misses,
    suppressed: result.suppressed,
    suppressed_by_kind: KIND_ORDER.map((kind) => {
      const rows = result.suppressed.filter((entry) => entry.kind === kind);
      return { kind, count: rows.length, ids: ID_LISTED_KINDS.has(kind) ? rows.map((entry) => entry.id) : [] };
    }).filter((group) => group.count > 0),
    recall: result.recall.map((item) => item.id),
    text: result.text,
  };
  ctx.out.result(report, renderWhyPromptReport);
  return EXIT_CODES.ok;
}
```

Run: `npm run typecheck`
Expected: exit 0 (`runPromptWhy` is unreferenced until Step 5; the report literal is checked against `MemoryWhyPromptReport`, and `config: ctx.config` satisfies `Pick<HarnessConfig, "before_model">`).

- [ ] **Step 5: Dispatch on `--prompt` in `runMemoryWhy` and extend the header of `src/cli/commands/memory-why.ts`**

In `runMemoryWhy` replace the two lines `const toolName = flagString(ctx.args, "tool");` / `if (toolName === null) throw usageError("--tool is required", …);` (`:122-123`) with:

```ts
    const toolName = flagString(ctx.args, "tool");
    const promptText = flagString(ctx.args, "prompt");
    if (toolName !== null && promptText !== null) throw usageError("--tool and --prompt are mutually exclusive", "explain a tool call with --tool/--target, or a prompt with --prompt");
    if (promptText !== null) {
      if (promptText.trim().length === 0) throw usageError("--prompt needs text");
      return runPromptWhy(ctx, promptText);
    }
    if (toolName === null) throw usageError("--tool or --prompt is required", "examples: hm memory:why --tool Bash --target \"npm test\"; hm memory:why --prompt \"do we need a readme?\"");
```

The rest of the tool path (`:124-161`) is unchanged. Header (`:1-7`): leave lines 1-6 as Task 9 left them (its `recently_fired` is in the kind list at `:4-5`) and add these lines before the closing ` */`:

```
 * `hm memory:why --prompt <text> [--session <key>]` runs the hooks' own before_model activation (`activateBeforeModel`)
 * over active.v1.json / lexical.v1.json / recall.v1.json with the dense leg off and prints the injected items with their
 * matched query terms, the near misses, every suppression by kind, the prompt's path tokens and content stems, and a note
 * when the snapshot predates the database; a missing or unreadable lexical.v1.json is built from the database like
 * active.v1.json above and reported as `lexical from database`.
```

Run: `npx vitest run test/cli-pipeline.test.ts -t "prompt"`
Expected: PASS, both tests (the parser reads the command's `options` object, so the new flag is accepted before the registry usage string changes in Step 6).

- [ ] **Step 6: Registry entry — `src/cli/registry.ts:118-125`**

In the `memory:why` object: `summary: "Explain what would fire for a tool call, or what before_model injects for a prompt"`, `usage: "--tool <name> --target <text> [--input <json>] [--session <key>] [--permission-mode <m>] | --prompt <text>"`.

Run: `npx vitest run test/cli-registry.test.ts`
Expected: PASS (since Step 3 its test `every declared option appears in the command's usage synopsis` failed with `hm memory:why: usage "…" lacks --prompt`; `--prompt` is now both an option and a usage flag).

- [ ] **Step 7: README rows (both languages)**

Replace `README.md:401` (the row starting `` | `hm memory:why --tool <name> `` ) with:

```markdown
| `hm memory:why --tool <name> --target <text> [--input <json>] [--session <key>] [--permission-mode <m>] \| --prompt <text>` | Explain what would fire for a tool call: activated items, suppressed ones with the reason (`signature_mismatch`, `already_fired`, `scope_mismatch`, …) and matching policy rules. `--tool` takes the host name (`Bash`, `Edit`, `mcp__server__tool`) or the canonical one; `--input` passes raw `tool_input` JSON instead of `--target`; `--session` derives "already fired this turn" from that session's ledger; `--permission-mode` simulates `bypassPermissions` / `dontAsk`. `--prompt <text>` (mutually exclusive with `--tool`) explains the `before_model` injection for a prompt instead, offline over the snapshot files: the injected items with source, score and matched query terms, the near misses, the suppressions grouped by kind (ids for `retrieval_miss`, `low_coverage`, `scope_mismatch`), the prompt's path tokens and content stems, and `snapshot predates the database` when the snapshot is stale; a missing or unreadable snapshot file is rebuilt from the database and reported as such (`lexical from database`); `--session` contributes the last scope ref. |
```

Replace `README.ko.md:401` (same row start) with:

```markdown
| `hm memory:why --tool <name> --target <text> [--input <json>] [--session <key>] [--permission-mode <m>] \| --prompt <text>` | 툴 호출에 무엇이 발화할지 설명한다: 활성화된 항목, 이유와 함께 억제된 항목(`signature_mismatch`, `already_fired`, `scope_mismatch`, …), 일치한 정책 규칙. `--tool`은 호스트 이름(`Bash`, `Edit`, `mcp__server__tool`) 또는 정규 이름을 받는다; `--input`은 `--target` 대신 원시 `tool_input` JSON을 넘긴다; `--session`은 그 세션의 ledger에서 "이 턴에 이미 발화함"을 끌어온다; `--permission-mode`는 `bypassPermissions` / `dontAsk`를 흉내 낸다. `--prompt <text>`(`--tool`과 함께 쓸 수 없음)는 대신 프롬프트에 대한 `before_model` 주입을 스냅샷 파일만으로 오프라인에서 설명한다: 주입된 항목(출처, 점수, 일치한 질의어), near miss, 종류별로 묶은 억제(`retrieval_miss`, `low_coverage`, `scope_mismatch`는 id 포함), 프롬프트의 경로 토큰과 내용 어간, 스냅샷이 오래되었으면 `snapshot predates the database`; 스냅샷 파일이 없거나 읽을 수 없으면 데이터베이스에서 다시 만들고 그렇다고 표시한다(`lexical from database`); `--session`은 마지막 scope ref를 더한다. |
```

(The `\|` inside the command cell is the table's escaped pipe, as the `memory:enforce` row at `:396` already uses; the docs guard's row regex `/\|\s*`hm ([a-z:-]+)/` matches cell starts only, so the row count and order are unchanged.)

Run: `npx vitest run test/docs-cli-reference.test.ts`
Expected: PASS (since Step 3 its test `every option of an implemented command is documented in both READMEs` failed on `--prompt`; the command order in both tables is unchanged).

- [ ] **Step 8: Run the task's test file and the must-stay-green file**

Run: `npx vitest run test/cli-pipeline.test.ts test/cli-import-auto-memory.test.ts`
Expected: PASS — the whole `hm memory:why` describe (the two `--tool` cases, Task 9's `recently_fired` case, the two new ones; `["memory:why", "--target", "npm test"]` still exits 2, now with `--tool or --prompt is required`) and `whyBash` (`cli-import-auto-memory.test.ts:163`, keeps using `--tool`).

- [ ] **Step 9: Typecheck**

Run: `npm run typecheck`
Expected: exit 0.

- [ ] **Step 10: Commit**

```bash
git add src/cli/commands/memory-why.ts src/cli/registry.ts README.md README.ko.md test/cli-pipeline.test.ts
git commit -m "feat(cli): hm memory:why --prompt explains the before_model injection offline (0.6.0-rc.4)" -m "runMemoryWhy dispatches on --prompt: activateBeforeModel over active.v1.json / lexical.v1.json / recall.v1.json with the dense leg off and no reindex request. The report carries the injected items with source, score and matched query terms, the near misses, the suppressions grouped by kind (ids for retrieval_miss / low_coverage / scope_mismatch), the prompt's path tokens and content stems, the gates and a staleness flag; a stale snapshot is still explained with a note. A missing or unreadable lexical.v1.json is built in memory from the database and reported as 'lexical from database' — the fallback --tool already had for active.v1.json. --tool and --prompt are mutually exclusive; --json as before; the registry usage and both README rows document the new form." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 13: `hm memory:edit` (narrow a stored trigger signature)

Design §1.3 as amended in `e242fdf` (active rows only; `relevant_tools` kept when it already covers the new tool; an unknown id is the shared `no memory with id <id>` error). Line numbers are from HEAD `05de1a2`; an earlier task may have moved them; locate every edit by the quoted text. Review Focus 4 (G10) is pinned here (Step 6).

**Files:**
- Create: `src/cli/commands/memory-edit.ts`
- Modify: `src/cli/lib/memory-actions.ts:10-20` (imports); the new helpers go right after `enforceMemory` (`:65-71`, the precedent)
- Modify: `src/cli/commands/memory-add.ts:9` (drop the `compileSignature` import), `:13-27` (drop `PATTERN_KINDS`, `SIGNATURE_TARGETS`, `PatternKind`, `SignatureTarget`), `:34` (import `compileSignatureSpec`), `:56-77` (`parseSignatureSpec` moves to memory-actions.ts; re-export), `:107-114` (use `compileSignatureSpec`)
- Modify: `src/memory/repository.ts:330-341` (`SetScopeInput`), `:1312-1362` (`setScope`)
- Modify: `src/cli/registry.ts:18-19` (import; the block `:8-44` is alphabetical by module path), `:113` (entry right after `memory:enforce`)
- Modify: `test/cli-db.test.ts:128-133` (count pins 34 → 35, 33 → 34)
- Modify: `README.md:396`, `README.ko.md:396` (new table row right after the `memory:enforce` row; Task 13 owns this row, Task 17 only greps it — G4)
- Modify: `docs/redesign/spec-v0.6.md:525` only (the `:532` table row is Task 17's — G4)
- Test: `test/memory-core.test.ts` (new test after the `setScope` test that ends at `:487`)
- Test: `test/cli-memory.test.ts` (imports `:11-28`; new `describe("hm memory:edit")` after the transitions describe that ends at `:224`; Task 14 edits this file later and keeps the two imports added here — G3)

**Interfaces:**
- Consumes (nothing from Tasks 1–12; existing code only): `parseSignatureSpec(spec): TriggerSignature` (`memory-add.ts:57`), `compileSignature(sig): CompileSignatureResult` (`src/activation/signature.ts:1022`; `ok: false` codes `regex_unsafe | signature_unspecific | invalid` (`SignatureRejectCode`, `:969`; `CompileSignatureResult` `:971`)), `toolGlobFamilies(pattern): string[]` and `toolGlobMatches(pattern, canonical): boolean` (`src/activation/tool-vocabulary.ts:425 / :409`), `MemoryRepository.setScope / setFlags / setAuthority` (`src/memory/repository.ts:1313 / 1395 / 1368`; `setAuthority("human")` clears `ttl_expires_at` / `revalidate_after`), `resolveMemory(db, ref)` (`src/cli/lib/lookup.ts:45`; throws `CliInputError` exit 1 — `no memory with id <ref>` at `:36` (shorter than 4 chars, with the hint `prefixes need at least 4 characters`), `:40`, `:48`; `memory id prefix <ref> is ambiguous: …` at `:41`), `shortId` (`lookup.ts:17`, 8 chars), `CliInputError` / `usageError` / `guard` (`src/cli/lib/cli-error.ts:19 / 31 / 48`; `guard` prints `error: <message>` and `hint: <hint>` to stderr, `:54-55`; a `DuplicateMemoryContentError` becomes `Memory content already exists by semantic_key <key> (memory <id>)` with the hint `a live memory already holds this fact: hm memory:show <id>`, `:41-43`), `writeDb(ctx, { purpose, kind, subject }, body)` (`src/cli/lib/db-access.ts:74`; a thrown error rolls the session back, `src/db/store.ts:273-275`, so no `write_ops` row is written), `requirePositional` / `parseEnumList` (`src/cli/lib/options.ts:30 / 25`), `flagString` (`src/cli/lib/args.ts:154`), `normalizeScopeGlob` (`src/core/ids.ts:34`; `./src/**` → `src/**`), `formatSignature` / `memoryLine` / `memoryToJson` (`src/cli/lib/memory-render.ts:27 / 75 / 17`), `serializeRelevantTools` (`src/memory/utils.ts:94`; stores sorted and de-duplicated).
- Produces (Task 17 greps the README rows; Task 18 runs the command):
  - `src/memory/repository.ts`: `SetScopeInput.relevantTools?: readonly string[] | null` (`undefined` keeps, array replaces, `null` clears); `setScope` writes `signature_precision = NULL` and `side_effect = NULL` whenever `input.triggerSignature !== undefined` (signature replaced or removed) and keeps both on a scope-only call.
  - `src/cli/lib/memory-actions.ts`: `export function parseSignatureSpec(spec: string): TriggerSignature` (moved, unchanged); `export function compileSignatureSpec(spec: string): { signature: TriggerSignature; compiled: CompiledSignature }` (parse + V5/V10 via `compileSignature`; a rejection throws `usageError(\`--signature rejected (${code}): ${detail}\`)`, the message `memory:add` prints today); `export interface EditSignatureInput { signature: TriggerSignature; compiled: CompiledSignature; scopeGlob?: string; lifecycleTriggers?: readonly LifecycleTrigger[] }`; `export function editMemorySignature(db: SqlJsDatabase, memory: MemoryRecord, input: EditSignatureInput, now: string): MemoryRecord` — throws `CliInputError` (exit 1) before any write unless `memory.status === "active"`: `memory <id8> is candidate: promote it first` (hint `hm memory:promote <id>`, the full id), `memory <id8> is stale: restore it first` (hint `hm memory:restore <id>`), `memory <id8> is <superseded|rejected> and cannot be edited` (no hint).
  - `src/cli/commands/memory-add.ts`: `export { parseSignatureSpec } from "../lib/memory-actions";` (the module keeps its public name; no other module imports it today).
  - `src/cli/commands/memory-edit.ts`: `export const memoryEditOptions: OptionSpecs` (keys `signature`, `scope`, `triggers`, all `type: "string"`); `export interface MemoryEditReport { before: MemoryJson; after: MemoryJson; signature_key: string }`; `export function renderEditReport(before: MemoryRecord, after: MemoryRecord): string[]`; `export async function runMemoryEdit(ctx: CommandContext): Promise<number>`.
  - `src/cli/registry.ts`: `{ name: "memory:edit", group: "memory", summary: "Narrow a memory's trigger signature (makes it human)", usage: "<id> --signature <spec> [--scope <glob>] [--triggers <a,b>]", options: memoryEditOptions, run: runMemoryEdit }` right after `memory:enforce` → `COMMANDS.length === 35`, `implementedCommands().length === 34`.
  - Exit codes: missing or rejected `--signature`, bad `--triggers`, missing `<id>` → 2; unknown id → 1 with the shared `no memory with id <id>`; row not `active` → 1 (the three messages above); twin collision → 1, stderr names the twin.

Stated choices (decided here so the implementer writes one thing):
- **Status rule (design §1.3 amended; RF4):** only `active` rows are edited — the postcondition (a human rule outside TTL expiry and §5.1) only makes sense for a live rule. The message names the short id (`shortId`, 8 chars); the hints carry the full id (`hm memory:promote <id>` / `hm memory:restore <id>`, design §1.3), which `resolveMemory` accepts like any prefix.
- `--scope` omitted → the row's scope stays; `--triggers` omitted → the row's triggers stay; `activation_class` becomes `"event"` (what `memory:add` gives every signature row, `memory-add.ts:152`).
- **`relevant_tools`:** kept when it already covers the new signature's tool — `memory.relevantTools === null` (null means every tool, `before-tool.ts:111-113`) or every family of `toolGlobFamilies(compiled.tool)` satisfies `relevantTools.some((p) => toolGlobMatches(p, family))`; otherwise replaced by `toolGlobFamilies(compiled.tool)` (what `memory:add` defaults to, `memory-add.ts:125`), so the row is not suppressed `tool_mismatch` (`before-tool.ts:126`) before the signature is consulted. (An `mcp:<server>/*` entry does not match the bare family `mcp` under this test; such a row is widened to `["mcp"]`, which is what `memory:add` gives it.)
- `needs_scope` is always written to 0 (`setFlags`); `setAuthority("human")` only when the row is not human yet (the `enforceMemory` precedent, `memory-actions.ts:69`): a human active row is edited and stays human — no authority write, `ttl_expires_at` untouched.
- Unknown id: `resolveMemory`, as every other memory command; its messages pass through untranslated.
- Text output is four lines: `edit: <id8> signature <before> → <after>`, `  authority <before> → <after>[ (ttl cleared)]` (the suffix only when `before.ttlExpiresAt !== null && after.ttlExpiresAt === null`; a human row prints `authority human → human`), `  <memoryLine(after)>`, `  check: hm memory:why --tool <family> --target "<the command, path or url the hook would see>"` where `<family>` is `toolGlobFamilies(after.triggerSignature.tool)[0]` (canonical names are accepted by `memory:why --tool`), falling back to the raw tool glob.
- Order of writes in `editMemorySignature`: status check → `setScope` → `setFlags` → `setAuthority` (conditional). A `DuplicateMemoryContentError` from `setScope` propagates; the session rolls back and `guard` renders it with the twin's id.

- [ ] **Step 1: Write the failing repository test (setScope nulling + relevant_tools)**

In `test/memory-core.test.ts`, right after the test `"setScope recomputes identity and semantic keys and rejects live collisions"` (ends at `:487`), inside the same describe:

```ts
    test("setScope with a new signature clears signature_precision / side_effect and can replace relevant_tools; a scope-only call keeps them", () => {
      const memory = repository.create(
        autoMemory({
          status: "active",
          triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" },
          signatureKey: "bash|command|cmd|npm test",
          signaturePrecision: "noun",
          sideEffect: "write",
          relevantTools: ["bash"],
        })
      );

      const scopeOnly = repository.setScope(memory.id, { scopeGlob: "src/**" });
      expect(scopeOnly).toMatchObject({ scopeGlob: "src/**", signatureKey: "bash|command|cmd|npm test", signaturePrecision: "noun", sideEffect: "write", relevantTools: ["bash"] });

      const narrowed = repository.setScope(memory.id, {
        scopeGlob: "src/**",
        triggerSignature: { tool: "bash", target: "command", pattern_kind: "regex", pattern: "npm test --coverage" },
        signatureKey: "bash|command|regex|npm test --coverage",
        relevantTools: ["edit", "bash"],
      });
      expect(narrowed).toMatchObject({ signatureKey: "bash|command|regex|npm test --coverage", signaturePrecision: null, sideEffect: null, relevantTools: ["bash", "edit"] });

      const removed = repository.setScope(memory.id, { scopeGlob: "src/**", triggerSignature: null, relevantTools: null });
      expect(removed).toMatchObject({ triggerSignature: null, signatureKey: "", signaturePrecision: null, sideEffect: null, relevantTools: null });
    });
```

(`relevantTools` is stored sorted and de-duplicated by `serializeRelevantTools`, hence `["bash", "edit"]`.)

- [ ] **Step 2: Run the repository test to verify it fails**

Run: `npx vitest run test/memory-core.test.ts -t "setScope with a new signature"`
Expected: FAIL — `narrowed` still has `signaturePrecision: "noun"` (`expected … toMatchObject … signaturePrecision: null`); `npm run typecheck` would also report that `relevantTools` is not in `SetScopeInput`.

- [ ] **Step 3: Implement the `setScope` change in `src/memory/repository.ts`**

`SetScopeInput` (`:330-341`): replace the `triggerSignature` doc comment with `/** \`undefined\` keeps the current signature; a signature replaces it, \`null\` removes it (signature_key becomes ''). Either change also clears signature_precision / side_effect — they described the old signature (0.6.0-rc.4 §1.3). */` and add after `signatureKey?: string;`:

```ts
  /** `undefined` keeps relevant_tools; an array replaces it (memory:edit passes the new signature's tool families), `null` clears it. */
  relevantTools?: readonly string[] | null;
```

`setScope` (locate `setScope(id: string, input: SetScopeInput): MemoryRecord {`, HEAD `:1313`): after the `signatureKey` constant add `const signatureChanged = input.triggerSignature !== undefined;`; add three SET lines to the UPDATE (after `signature_key = $signatureKey,`) — `relevant_tools_json = $relevantToolsJson,`, `signature_precision = $signaturePrecision,`, `side_effect = $sideEffect,` — and the parameters

```ts
        $relevantToolsJson: serializeRelevantTools(input.relevantTools === undefined ? existing.relevantTools : input.relevantTools),
        $signaturePrecision: signatureChanged ? null : existing.signaturePrecision,
        $sideEffect: signatureChanged ? null : existing.sideEffect,
```

(`serializeRelevantTools` is already imported at `:59`.) Update the method's doc comment (`:1312`) to `/** Scope / trigger / signature change; recomputes identity_key and (by default) semantic_key; a signature change forgets the old signature's precision / side effect. */`.

Run: `npx vitest run test/memory-core.test.ts`
Expected: PASS (the existing `setScope` test at `:454-487` included).

- [ ] **Step 4: Commit the repository change**

```bash
git add src/memory/repository.ts test/memory-core.test.ts
git commit -m "feat(memory): setScope forgets the old signature's precision and can set relevant_tools (0.6.0-rc.4)" -m "A signature change (replaced or removed) nulls signature_precision / side_effect — they described the old signature; a scope-only call keeps them. SetScopeInput.relevantTools: undefined keeps, an array replaces, null clears (for hm memory:edit, design §1.3)." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 5: Write the failing CLI tests (edit paths, usage refusals, twin)**

In `test/cli-memory.test.ts` add to the imports (`:11-28`, alphabetical by module path): `import type { MemoryEditReport } from "../src/cli/commands/memory-edit";` after the `memory-add` line (`:11`) and `import type { MemoryWhyReport } from "../src/cli/commands/memory-why";` after the `memory-transitions` line (`:17`). After the describe that ends at `:224` (`"hm memory:promote|demote|reject|restore|enforce"`), add:

```ts
describe("hm memory:edit", () => {
  const NPM_TEST = { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" } as const;
  const NPM_TEST_KEY = "bash|command|cmd|npm test";
  const NARROW_SPEC = "bash:command:regex:-X PUT .*merge_requests/[0-9]+/merge";
  const NARROW_KEY = "bash|command|regex|-X PUT .*merge_requests/[0-9]+/merge";

  /** One seeded row (the fixture defaults of autoMemory / humanMemory apply to every field not named). */
  async function seedRow(input: Parameters<MemoryRepository["create"]>[0]): Promise<string> {
    let id = "";
    await seedProject(project, (db) => {
      id = new MemoryRepository(db, { clock: () => CLI_NOW }).create(input).id;
    });
    return id;
  }

  test("narrows the signature in one write: the row becomes human, TTL / precision / side effect / needs_scope are cleared, relevant_tools that already cover the tool are kept and the hooks see the new pattern", async () => {
    const id = await seedRow(
      autoMemory({
        summary: "Merge requests are merged with PUT on the merge endpoint, never PATCH",
        status: "active",
        triggerSignature: { tool: "bash", target: "command", pattern_kind: "substring", pattern: "proxy-web-server" },
        signatureKey: "bash|command|substring|proxy-web-server",
        relevantTools: ["bash", "edit"],
        signaturePrecision: "noun",
        sideEffect: "write",
        needsScope: 1,
        ttlExpiresAt: "2026-12-08T12:00:00.000Z",
      })
    );

    const edited = await runHm(project, ["memory:edit", id.slice(0, 8), "--signature", NARROW_SPEC], clockOptions());
    expect(edited.code).toBe(0);
    expect(edited.stdout).toContain(`edit: ${id.slice(0, 8)} signature bash:command:substring:proxy-web-server → ${NARROW_SPEC}`);
    expect(edited.stdout).toContain("authority auto → human (ttl cleared)");
    expect(edited.stdout).toContain("hm memory:why --tool bash");

    const shown = (await runHm(project, ["memory:show", id, "--json"])).json<MemoryShowReport>();
    expect(shown.memory).toMatchObject({
      authority: "human",
      status: "active",
      ttlExpiresAt: null,
      revalidateAfter: null,
      signaturePrecision: null,
      sideEffect: null,
      needsScope: 0,
      activationClass: "event",
      scopeGlob: "**/*",
      lifecycleTriggers: ["before_tool"],
      relevantTools: ["bash", "edit"],
      signatureKey: NARROW_KEY,
    });
    expect(shown.memory.triggerSignature).toEqual({ tool: "bash", target: "command", pattern_kind: "regex", pattern: "-X PUT .*merge_requests/[0-9]+/merge" });

    const hit = (await runHm(project, ["memory:why", "--tool", "Bash", "--target", "curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(hit.snapshot.source).toBe("file");
    expect(hit.decision.activated.map((item) => item.id)).toEqual([id]);
    const miss = (await runHm(project, ["memory:why", "--tool", "Bash", "--target", "curl https://gitlab.example/api/v4/projects/12/merge_requests", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(miss.decision.activated).toEqual([]);
    expect(miss.decision.suppressed.find((entry) => entry.id === id)?.kind).toBe("signature_mismatch");

    const recorded = await readProject(project, (db) => {
      const rows = db.exec("SELECT id FROM write_ops WHERE kind = 'memory:edit'");
      return rows.length === 0 ? [] : rows[0]!.values.map((row) => String(row[0]));
    });
    expect(recorded).toHaveLength(1);
  });

  test("--scope and --triggers are applied with the signature; relevant_tools that excluded the new tool are replaced by its families; --json reports before / after and the key", async () => {
    const id = await seedRow(
      autoMemory({ summary: "Never force-push to shared branches", status: "active", triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "git push" }, signatureKey: "bash|command|cmd|git push", relevantTools: ["edit"] })
    );
    const edited = await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:git push --force", "--scope", "./src/**", "--triggers", "before_tool,before_model", "--json"], clockOptions());
    expect(edited.code).toBe(0);
    const report = edited.json<MemoryEditReport>();
    expect(report.signature_key).toBe("bash|command|cmd|git push --force");
    expect(report.before).toMatchObject({ authority: "auto", status: "active", signatureKey: "bash|command|cmd|git push", relevantTools: ["edit"] });
    expect(report.after).toMatchObject({ authority: "human", status: "active", scopeGlob: "src/**", lifecycleTriggers: ["before_model", "before_tool"], activationClass: "event", signatureKey: "bash|command|cmd|git push --force", relevantTools: ["bash"] });
  });

  test("refuses a missing --signature (2), an unknown id (1), a V10-broad or V5-unsafe pattern (2), a bad kind (2) and a bad trigger (2), leaving the row untouched", async () => {
    const id = await seedRow(autoMemory({ summary: "Run pnpm test instead of npm test here", status: "active", triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY }));

    const noSignature = await runHm(project, ["memory:edit", id], clockOptions());
    expect(noSignature.code).toBe(2);
    expect(noSignature.stderr).toContain("--signature is required");

    const unknown = await runHm(project, ["memory:edit", "ffffffff", "--signature", "bash:command:cmd:npm test"], clockOptions());
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain("no memory with id ffffffff");

    const broad = await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:npm"], clockOptions());
    expect(broad.code).toBe(2);
    expect(broad.stderr).toContain("--signature rejected (signature_unspecific)");

    const unsafe = await runHm(project, ["memory:edit", id, "--signature", "bash:command:regex:(a+)+$"], clockOptions());
    expect(unsafe.code).toBe(2);
    expect(unsafe.stderr).toContain("--signature rejected (regex_unsafe)");

    const badKind = await runHm(project, ["memory:edit", id, "--signature", "bash:command:fuzzy:abcdefgh"], clockOptions());
    expect(badKind.code).toBe(2);
    expect(badKind.stderr).toContain("allowed: cmd, glob, regex, substring");

    expect((await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:npm test", "--triggers", "sometimes"], clockOptions())).code).toBe(2);
    expect((await runHm(project, ["memory:edit"], clockOptions())).code).toBe(2);

    expect(await memoryById(id)).toMatchObject({ authority: "auto", signatureKey: NPM_TEST_KEY });
  });

  test("a twin collision is refused naming the twin and leaves the row untouched", async () => {
    let aId = "";
    let bId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      aId = memories.create(autoMemory({ summary: "Run pnpm test instead of npm test here", details: "Learned in session one.", status: "active", lifecycleTriggers: ["before_tool"], triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY })).id;
      bId = memories.create(autoMemory({ summary: "Run pnpm test instead of npm test here", details: "Learned in session two.", status: "active", lifecycleTriggers: ["before_tool", "before_model"], triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pnpm test" }, signatureKey: "bash|command|cmd|pnpm test" })).id;
    });
    const dup = await runHm(project, ["memory:edit", bId, "--signature", "bash:command:cmd:npm test"], clockOptions());
    expect(dup.code).toBe(1);
    expect(dup.stderr).toContain("already exists by semantic_key");
    expect(dup.stderr).toContain(aId);
    expect(await memoryById(bId)).toMatchObject({ authority: "auto", signatureKey: "bash|command|cmd|pnpm test" });
  });
});
```

(Rows A and B differ in `details` and `lifecycleTriggers`, so their identity keys differ and both are created; the semantic key ignores details, so the edit makes B's `sha(type|scope|bash|command|cmd|npm test|summary)` equal to A's → `DuplicateMemoryContentError(…, "semantic_key")`, `repository.ts:1483-1484`, thrown before the UPDATE. Every `signature_key` literal above is what `compileSignature` produces for its spec.)

- [ ] **Step 6: Write the failing RF4 test (status rule; a human row stays human)**

Inside the same `describe("hm memory:edit")`, after the twin test:

```ts
  test("RF4: only active rows are edited — candidate / stale / superseded / rejected are refused (exit 1, status named, promote / restore hint) and left untouched; a human active row is edited and stays human", async () => {
    const ids: Record<string, string> = {};
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      for (const status of ["candidate", "stale", "superseded", "rejected"] as const) {
        ids[status] = memories.create(autoMemory({ status, triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY })).id;
      }
      ids.human = memories.create(humanMemory({ lifecycleTriggers: ["before_tool"], triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY })).id;
    });

    const refuse = async (status: "candidate" | "stale" | "superseded" | "rejected", message: string, hint: string | null) => {
      const id = ids[status]!;
      const refused = await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:npm test --coverage"], clockOptions());
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain(`error: memory ${id.slice(0, 8)} ${message}`);
      if (hint === null) expect(refused.stderr).not.toContain("hint:");
      else expect(refused.stderr).toContain(`hint: ${hint} ${id}`);
      expect(await memoryById(id)).toMatchObject({ status, authority: "auto", signatureKey: NPM_TEST_KEY });
    };
    await refuse("candidate", "is candidate: promote it first", "hm memory:promote");
    await refuse("stale", "is stale: restore it first", "hm memory:restore");
    await refuse("superseded", "is superseded and cannot be edited", null);
    await refuse("rejected", "is rejected and cannot be edited", null);
    const editOps = await readProject(project, (db) => Number(db.exec("SELECT COUNT(*) FROM write_ops WHERE kind = 'memory:edit'")[0]!.values[0]![0]));
    expect(editOps).toBe(0);

    const human = await runHm(project, ["memory:edit", ids.human!, "--signature", "bash:command:cmd:npm test --coverage"], clockOptions());
    expect(human.code).toBe(0);
    expect(human.stdout).toContain("authority human → human");
    expect(human.stdout).not.toContain("(ttl cleared)");
    expect(await memoryById(ids.human!)).toMatchObject({ authority: "human", status: "active", ttlExpiresAt: null, relevantTools: null, needsScope: 0, activationClass: "event", signatureKey: "bash|command|cmd|npm test --coverage" });
  });
```

(The four auto rows carry the fixture's counter-unique summaries, so no two are live twins; the human row (`humanMemory`: `policy`, `src/**/*.ts`, no `relevant_tools`) pins that `null` relevant_tools stay null — null already covers every tool.)

- [ ] **Step 7: Run the CLI tests to verify they fail**

Run: `npx vitest run test/cli-memory.test.ts -t "hm memory:edit"`
Expected: FAIL — five tests; the dispatcher answers `error: unknown command 'memory:edit'` (exit 2), so the first test fails with `expected 2 to be 0` and the RF4 test with `expected 2 to be 1`.

- [ ] **Step 8: Add the shared helpers to `src/cli/lib/memory-actions.ts`**

One file, one step: the helpers only typecheck together and Step 9 imports them all. Add imports: `compileSignature` from `"../../activation/signature"`; `toolGlobFamilies, toolGlobMatches` from `"../../activation/tool-vocabulary"`; `type CompiledSignature` from `"../../core/snapshot-types"`; `PATTERN_KINDS, SIGNATURE_TARGETS, type LifecycleTrigger, type PatternKind, type SignatureTarget, type TriggerSignature` added to the existing `"../../core/vocabulary"` import (`:13`); `usageError` added to the `"./cli-error"` import (`:19`); `parseEnum` from `"./options"` (`shortId` is already imported at `:20`). Then, after `enforceMemory` (`:71`):

```ts
/** `[!]tool:target:kind:pattern` → TriggerSignature (the pattern may itself contain colons). Shared by memory:add and memory:edit. */
export function parseSignatureSpec(spec: string): TriggerSignature {
  // body moved verbatim from src/cli/commands/memory-add.ts:58-76
}

/** parseSignatureSpec + compileSignature (V5 safety, V10 specificity); a rejection is a usage error, as memory:add reports it. */
export function compileSignatureSpec(spec: string): { signature: TriggerSignature; compiled: CompiledSignature } {
  const parsed = parseSignatureSpec(spec);
  const result = compileSignature(parsed);
  if (!result.ok) throw usageError(`--signature rejected (${result.code}): ${result.detail}`);
  return { signature: { ...parsed, tool: result.compiled.tool }, compiled: result.compiled };
}

export interface EditSignatureInput {
  signature: TriggerSignature;
  compiled: CompiledSignature;
  /** `undefined` keeps the row's scope. */
  scopeGlob?: string;
  /** `undefined` keeps the row's triggers. */
  lifecycleTriggers?: readonly LifecycleTrigger[];
}

/** 0.6.0-rc.4 §1.3: only an active row is narrowed (the postcondition is a live human rule). */
function assertEditable(memory: MemoryRecord): void {
  const id8 = shortId(memory.id);
  switch (memory.status) {
    case "active":
      return;
    case "candidate":
      throw new CliInputError(`memory ${id8} is candidate: promote it first`, { hint: `hm memory:promote ${memory.id}` });
    case "stale":
      throw new CliInputError(`memory ${id8} is stale: restore it first`, { hint: `hm memory:restore ${memory.id}` });
    default:
      throw new CliInputError(`memory ${id8} is ${memory.status} and cannot be edited`);
  }
}

/** relevant_tools covers the new tool when it is null (every tool) or matches every family the tool glob resolves to. */
function coversTool(relevantTools: readonly string[] | null, families: readonly string[]): boolean {
  return relevantTools === null || families.every((family) => relevantTools.some((pattern) => toolGlobMatches(pattern, family)));
}

/**
 * 0.6.0-rc.4 §1.3 (`hm memory:edit`): narrows the signature of an ACTIVE row in one session — setScope (signature, key,
 * activation class `event`; precision / side effect forgotten; relevant_tools replaced only when they excluded the tool)
 * → needs_scope cleared → human (§7.1 "any human edit", the `enforceMemory` precedent; no authority write on a human row).
 */
export function editMemorySignature(db: SqlJsDatabase, memory: MemoryRecord, input: EditSignatureInput, now: string): MemoryRecord {
  assertEditable(memory);
  const families = toolGlobFamilies(input.compiled.tool);
  const repository = new MemoryRepository(db, { clock: () => now });
  let updated = repository.setScope(memory.id, {
    scopeGlob: input.scopeGlob ?? memory.scopeGlob,
    lifecycleTriggers: input.lifecycleTriggers,
    activationClass: "event",
    triggerSignature: input.signature,
    signatureKey: input.compiled.signature_key,
    relevantTools: coversTool(memory.relevantTools, families) ? undefined : families,
    updatedAt: now,
  });
  updated = repository.setFlags(memory.id, { needsScope: 0, updatedAt: now });
  if (updated.authority !== "human") updated = repository.setAuthority(memory.id, "human", now);
  return updated;
}
```

Run: `npm run typecheck`
Expected: PASS (`memory-add.ts` keeps its own `parseSignatureSpec` until Step 11 — two modules, no conflict).

- [ ] **Step 9: Create `src/cli/commands/memory-edit.ts`**

Header comment: `hm memory:edit <id> --signature <spec> [--scope <glob>] [--triggers <a,b>]` (0.6.0-rc.4 §1.3): narrows a stored signature of an active row; one lock session; the row becomes human. Imports: `EXIT_CODES` (`../../core/errors`), `normalizeScopeGlob` (`../../core/ids`), `LIFECYCLE_TRIGGERS, type LifecycleTrigger` (`../../core/vocabulary`), `toolGlobFamilies` (`../../activation/tool-vocabulary`), `type MemoryRecord` (`../../memory/repository`), `type CommandContext` (`../context`), `flagString, type OptionSpecs` (`../lib/args`), `guard, usageError` (`../lib/cli-error`), `writeDb` (`../lib/db-access`), `resolveMemory, shortId` (`../lib/lookup`), `compileSignatureSpec, editMemorySignature` (`../lib/memory-actions`), `formatSignature, memoryLine, memoryToJson, type MemoryJson` (`../lib/memory-render`), `parseEnumList, requirePositional` (`../lib/options`).

```ts
export const memoryEditOptions: OptionSpecs = {
  signature: { type: "string", description: "New trigger signature `[!]tool:target:kind:pattern` (same form and checks as memory:add)", placeholder: "<spec>" },
  scope: { type: "string", description: "New scope glob (default: unchanged)", placeholder: "<glob>" },
  triggers: { type: "string", description: `Comma list of lifecycle triggers (${LIFECYCLE_TRIGGERS.join(", ")}); default: unchanged`, placeholder: "<a,b>" },
};

export interface MemoryEditReport {
  before: MemoryJson;
  after: MemoryJson;
  signature_key: string;
}

export function renderEditReport(before: MemoryRecord, after: MemoryRecord): string[] {
  const tool = after.triggerSignature === null ? "*" : after.triggerSignature.tool;
  const family = toolGlobFamilies(tool)[0] ?? tool;
  const ttlCleared = before.ttlExpiresAt !== null && after.ttlExpiresAt === null;
  return [
    `edit: ${shortId(after.id)} signature ${formatSignature(before.triggerSignature)} → ${formatSignature(after.triggerSignature)}`,
    `  authority ${before.authority} → ${after.authority}${ttlCleared ? " (ttl cleared)" : ""}`,
    `  ${memoryLine(after)}`,
    `  check: hm memory:why --tool ${family} --target "<the command, path or url the hook would see>"`,
  ];
}

export async function runMemoryEdit(ctx: CommandContext): Promise<number> {
  return guard(ctx, async () => {
    const ref = requirePositional(ctx, 0, "id");
    const spec = flagString(ctx.args, "signature");
    if (spec === null) throw usageError("--signature is required", 'example: hm memory:edit <id> --signature "bash:command:regex:-X PUT .*merge_requests/[0-9]+/merge"');
    const { signature, compiled } = compileSignatureSpec(spec);
    const scopeRaw = flagString(ctx.args, "scope");
    const scopeGlob = scopeRaw === null ? undefined : normalizeScopeGlob(scopeRaw);
    const triggersRaw = flagString(ctx.args, "triggers");
    const lifecycleTriggers = triggersRaw === null ? undefined : parseEnumList<LifecycleTrigger>(triggersRaw, LIFECYCLE_TRIGGERS, "--triggers");
    if (lifecycleTriggers !== undefined && lifecycleTriggers.length === 0) throw usageError("--triggers must name at least one trigger");

    const { value } = await writeDb(ctx, { purpose: "memory:edit", kind: "memory:edit", subject: ref }, (db, write) => {
      const before = resolveMemory(db, ref);
      const after = editMemorySignature(db, before, { signature, compiled, scopeGlob, lifecycleTriggers }, write.now);
      return { before, after };
    });
    const report: MemoryEditReport = { before: memoryToJson(value.before), after: memoryToJson(value.after), signature_key: compiled.signature_key };
    ctx.out.result(report, () => renderEditReport(value.before, value.after));
    return EXIT_CODES.ok;
  });
}
```

Run: `npm run typecheck`
Expected: PASS (the module is not registered yet).

- [ ] **Step 10: Register the command**

`src/cli/registry.ts`: insert `import { memoryEditOptions, runMemoryEdit } from "./commands/memory-edit";` between the `./commands/memory-add` line (`:18`) and the `./commands/memory-export` line (`:19`). Insert after the `memory:enforce` entry (`:113`):

```ts
  { name: "memory:edit", group: "memory", summary: "Narrow a memory's trigger signature (makes it human)", usage: "<id> --signature <spec> [--scope <glob>] [--triggers <a,b>]", options: memoryEditOptions, run: runMemoryEdit },
```

Run: `npx vitest run test/cli-memory.test.ts -t "hm memory:edit"`
Expected: PASS (all five tests, the RF4 test included).

- [ ] **Step 11: Point `memory:add` at the shared helpers**

`src/cli/commands/memory-add.ts`: delete `:56-77` (`parseSignatureSpec`, moved verbatim in Step 8) and put `export { parseSignatureSpec } from "../lib/memory-actions";` in their place; replace `:107-114` (from `const signatureSpec = flagString(ctx.args, "signature");` to the closing `}`) with

```ts
  const signatureSpec = flagString(ctx.args, "signature");
  if (signatureSpec !== null) {
    const compiled = compileSignatureSpec(signatureSpec);
    triggerSignature = compiled.signature;
    signatureKey = compiled.compiled.signature_key;
  }
```

Import `compileSignatureSpec` next to `promoteMemory` (`:34`); remove the `compileSignature` import (`:9`) and the now-unused `PATTERN_KINDS`, `SIGNATURE_TARGETS`, `type PatternKind`, `type SignatureTarget` names from `:13-27` (`parseEnum` stays: `:101, :128, :135`; `type TriggerSignature` stays: `:105`).

Run: `npx vitest run test/cli-memory.test.ts -t "hm memory:add"`
Expected: PASS (`signature rejected` is still printed for `bash:command:cmd:npm`, `test/cli-memory.test.ts:77-79`).

- [ ] **Step 12: Move the registry count pins**

`test/cli-db.test.ts:128-133`: title `"registers the 35 commands (spec §11 plus recall and memory:edit); only eval:live (a later release) is not in this build"`, `expect(COMMANDS).toHaveLength(35)`, `new Set(…).size).toBe(35)`, `expect(implementedCommands()).toHaveLength(34)`.

Run: `npx vitest run test/cli-db.test.ts`
Expected: PASS.

- [ ] **Step 13: Document the command in both READMEs**

`README.md`: insert after `:396` (the `hm memory:enforce` row):

```markdown
| `hm memory:edit <id> --signature <spec> [--scope <glob>] [--triggers <a,b>]` | Narrow a stored trigger signature to a new `tool:target:kind:pattern` spec (the form and the V5 / V10 checks of `memory:add`); `--scope` and `--triggers` default to the row's current values; active rows only (promote / restore first). The one content edit the spec allows on a stored row is its trigger signature (the automatic path never edits a row's text): the row becomes `human` (TTL cleared), `needs_scope` is cleared, the old signature's precision / side-effect verdicts are dropped and `relevant_tools` is widened only when the new tool was excluded; a twin collision is refused naming the twin. Prints the signature before and after and a `hm memory:why` hint. |
```

`README.ko.md`: insert after `:396`:

```markdown
| `hm memory:edit <id> --signature <spec> [--scope <glob>] [--triggers <a,b>]` | 저장된 트리거 시그니처를 새 `tool:target:kind:pattern` 스펙으로 좁힌다(`memory:add`와 같은 형식과 V5 / V10 검사); `--scope`와 `--triggers`는 생략하면 행의 현재 값을 유지한다; active 행만 편집한다(먼저 promote / restore). 저장된 행의 내용 편집 중 스펙이 허용하는 유일한 것은 트리거 시그니처다(자동 경로는 행의 텍스트를 편집하지 않는다): 행은 `human`이 되고(TTL 해제) `needs_scope`가 지워지며 옛 시그니처의 precision / side-effect 판정은 버려지고 `relevant_tools`는 새 툴이 제외돼 있었을 때만 넓어진다; 쌍둥이 충돌은 쌍둥이 id를 밝히며 거부된다. 변경 전후 시그니처와 `hm memory:why` 힌트를 출력한다. |
```

(The Korean row renders "active rows only (promote / restore first)" as `active 행만 편집한다(먼저 promote / restore)` — no English literal; Task 17 greps README.md for `active rows only` and both READMEs for `promote`, `--scope` and `--triggers`, so the Latin tokens `promote`, `restore`, `--scope`, `--triggers` must stay on the Korean row.)

Run: `npx vitest run test/docs-cli-reference.test.ts`
Expected: PASS — both READMEs list `hm memory:edit` right after `hm memory:enforce` (registry order), every `--flag` on the rows is known (`--signature`, `--scope`, `--triggers` are module options).

- [ ] **Step 14: Revise `docs/redesign/spec-v0.6.md:525`**

In line `:525` replace the parenthesis

```
(`episodes:*`/`queue *`는 `queue` 하나로 합치고 `memory:edit`·`proposals:withdraw`·`bench:hook`은 두지 않는다).
```

with

```
(`episodes:*`/`queue *`는 `queue` 하나로 합치고 `proposals:withdraw`·`bench:hook`은 두지 않는다). `memory:edit`은 0.6.0-rc.4부터 한 가지 편집만 허용한다 — 저장된 트리거 시그니처를 좁히는 `--signature`(선택 `--scope`/`--triggers`; active 행만); 그 편집으로 행은 `human`이 된다. 자동 경로는 여전히 어떤 텍스트도 편집하지 않는다.
```

Nothing else on the page changes here (the `:532` table row is Task 17's).

Run: `grep -n "memory:edit" docs/redesign/spec-v0.6.md`
Expected: exactly one line, `:525`, carrying the new sentence (`:532` does not mention `edit` until Task 17).

- [ ] **Step 15: Run the task's tests**

Run: `npx vitest run test/cli-memory.test.ts test/memory-core.test.ts`
Expected: PASS.

- [ ] **Step 16: Run the registry, docs and setScope-caller guards**

Run: `npx vitest run test/cli-db.test.ts test/cli-registry.test.ts test/docs-cli-reference.test.ts test/proposals.test.ts test/reconcile-neighbour.test.ts test/reconcile-replay.test.ts`
Expected: PASS — 35 / 34 counts, the `memory:edit` usage names every option, the README rows in registry order, and the other two `setScope` callers — `fix_scope` / `fix_signature` accept (`src/promotion/proposals.ts:403`, `test/proposals.test.ts:174-242`) and signature adoption onto a signature-less twin (`src/dream/reconcile.ts:1025`) — keep their assertions under the nulling (`fix_scope` / `fix_signature` pass the payload's signature when it has one — otherwise `undefined`, which keeps the verdicts — and adoption writes a signature onto a row that never had one, whose verdicts are already null, so neither test asserts a verdict the nulling could change).

- [ ] **Step 17: Typecheck**

Run: `npm run typecheck`
Expected: clean.

- [ ] **Step 18: Commit the command**

```bash
git add src/cli/commands/memory-edit.ts src/cli/commands/memory-add.ts src/cli/lib/memory-actions.ts src/cli/registry.ts test/cli-db.test.ts test/cli-memory.test.ts README.md README.ko.md docs/redesign/spec-v0.6.md
git commit -m "feat(cli): hm memory:edit narrows a stored trigger signature and makes the row human (0.6.0-rc.4)" -m "Active rows only: a candidate is refused with the hint hm memory:promote, a stale row with hm memory:restore, superseded / rejected rows outright (exit 1). One session: setScope (signature, key, activation class event; relevant_tools replaced only when they excluded the new tool), needs_scope cleared, setAuthority(human) unless the row is human already. parseSignatureSpec / compileSignatureSpec move to memory-actions.ts; memory:add uses them. Design §1.3." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 14: `hm memory:list --never-fired` / `--signature-unsupported`, `memory:stats` never-fired count

Design §6.2 (amended: V13's own predicate over the provenance excerpts; rows without an evidence excerpt skipped and counted), §6.3. Line numbers are from HEAD `05de1a2` (code unchanged at `e242fdf`); an earlier task may have moved them — locate every edit by the quoted text. Task 13 moves three of them: a field inside `SetScopeInput` (`repository.ts:330-341`, above `ListMemoriesInput`), the `memory:edit` README row after `:396` (`memory:stats` becomes `:401`), a describe after `test/cli-memory.test.ts:224`.

**Files:**
- Create: `src/cli/lib/signature-audit.ts`
- Modify: `src/memory/repository.ts:373-393` (`ListMemoriesInput`), `:933-936` (the `importUnconfirmed` clause of `list()`; the new clause goes right after it)
- Modify: `src/cli/commands/memory-list.ts:1-5` (header), `:19` (import), `:27-36` (options), `:40-44` (report), `:68-69` (filter), `:73-85` (run)
- Modify: `src/cli/commands/memory-stats.ts:2-4` (header), `:10` (vocabulary import), `:68-69` (the top-level `never_fired` field between the `fires` and `episodes` lines), `:96-116` (count loop), `:189-190` (report, between `fires` and `episodes`), `:213-214` (render)
- Modify: `src/cli/registry.ts:95` (`memory:list` usage)
- Modify: `README.md:389`, `:400` (`memory:list`, `memory:stats` rows; `:401` once Task 13's row is in), `README.ko.md:389`, `:400`
- Test: `test/memory-core.test.ts` (new test after `"filters by TTL expiry and revalidation due dates"`, `:184-191`)
- Test: `test/cli-memory.test.ts` (new describes after `"hm memory:list / memory:show"`, `:102-145`; the stats test `"stats report counts, review load and recent activations"`, `:285-309`)

**Interfaces:**
- Consumes (Task 8, `src/dream/extract/validate.ts`; shapes final per decisions.md T8): `export interface EvidenceToolLine { kind: "tool_ok" | "tool_fail"; tool: string; input_digest: string; scope_refs: readonly string[]; shell_dialect: ShellDialect | null }`; `export interface SignatureEvidence { toolLines: EvidenceToolLine[]; promptText: string | null; promptFlagged: boolean }`; `export function signatureSupported(compiled: CompiledSignature, evidence: SignatureEvidence): boolean` (tool lines via `matchSignature` — `input_digest` for command / any / url, each `scope_refs` entry for path; the prompt leg only when `promptFlagged`, via `patternCited()` / `textCitesCommand()` for command targets and `extractScopeRefs(promptText)` for path targets). Existing code: `compileSignature` (`src/activation/signature.ts:1022`; result `{ ok: true; compiled } | { ok: false; code; detail }`, `:971-973`), `extractScopeRefs(text, root?)` / `toolGlobMatches(pattern, canonical)` (`src/activation/tool-vocabulary.ts:256 / :409`; the hook's first signature check is `before-tool.ts:137`), `CompiledSignature` (`src/core/snapshot-types.ts:28-41`), `SHELL_DIALECTS` / `ShellDialect` / `TriggerSignature` / `ProvenanceRelation` / `LIVE_STATUSES` (`src/core/vocabulary.ts:259-260 / :246 / :166 / :38`), `ProvenanceRepository.listForMemory(memoryId): ProvenanceRecord[]` (`src/db/repositories/provenance.ts:152-163`; `excerpt` = `oneLine(renderEventLine(line, ref), 500)`, `src/dream/reconcile.ts:676-680`, clipped at `PROVENANCE_EXCERPT_MAX_CHARS` = 500, `provenance.ts:64`), `MemoryRepository.list / recordFire` (`src/memory/repository.ts:880 / :1275`), `MemoryRecord` (`:161`), `readDb` (`src/cli/lib/db-access.ts:31`), `Printer.result(value, render)` (`src/cli/lib/output.ts:28`).
- Produces (Task 17 documents the flags in the autonomy section and verifies the README rows by grep; Task 18 runs both flags on the dump):
  - `src/memory/repository.ts`: `ListMemoriesInput.neverFired?: boolean` — `true` adds the SQL clause `fire_count = 0 AND lifecycle_triggers LIKE '%"before_tool"%'` (`lifecycle_triggers` is compact JSON, `src/memory/utils.ts:62-66`; the `LIKE` on it is migration 024's precedent); `false` / `undefined` add nothing.
  - `src/cli/lib/signature-audit.ts`: `export const AUDIT_RELATIONS: readonly ProvenanceRelation[] = ["origin", "reinforce"]`; `export interface ExcerptMatchText { kind: "tool_ok" | "tool_fail" | "prompt"; text: string; tool: string | null; dialect: ShellDialect | null; correction: boolean; remember: boolean }`; `export function excerptMatchText(excerpt: string): ExcerptMatchText | null` (null for `fired` / `marker` / `assistant` excerpts and for any other shape); `export function citedExcerpts(rows: readonly Pick<ProvenanceRecord, "relation" | "excerpt">[]): string[]`; `export function excerptEvidence(excerpts: readonly string[]): SignatureEvidence`; `export type SignatureAudit = "unsupported" | "supported" | "no_signature" | "no_evidence"`; `export function auditSignature(signature: TriggerSignature | null, excerpts: readonly string[]): SignatureAudit`; `export function hasUnsupportedSignature(signature: TriggerSignature | null, excerpts: readonly string[]): boolean` (= `auditSignature(...) === "unsupported"`). No `excerptsSupportSignature`: the judgement is Task 8's `signatureSupported`.
  - `src/cli/commands/memory-list.ts`: options `"never-fired"` and `"signature-unsupported"` (both `type: "boolean"`); `MemoryListReport.signature_unsupported: boolean` and `MemoryListReport.skipped_without_evidence: number` (0 unless `--signature-unsupported`); `parseMemoryListFilter` sets `filter.neverFired = true` for `--never-fired`; text output under `--signature-unsupported` ends with the line `skipped N rows without an evidence excerpt`.
  - `src/cli/commands/memory-stats.ts`: `MemoryStatsReport.never_fired: number` (top level, right after `fires`); text line `never fired (before_tool rows): N`.
  - `src/cli/registry.ts`: `memory:list` usage `"[--status <s>] [--type <t>] [--authority <a>] [--source <k>] [--scope <glob>] [--unconfirmed] [--contested] [--never-fired] [--signature-unsupported] [--limit <n>]"`.

Stated choices (decided here so the implementer writes one thing):
- `--never-fired` is a plain SQL filter on whatever statuses the listing selects (default live: candidates included unless `--status` narrows), exactly like `--contested`. `memory:stats` counts **live** rows (`LIVE_STATUSES` = candidate / active / stale, the statuses the listing selects by default) with `fireCount === 0` and `before_tool` among `lifecycleTriggers`, any authority: §6.3 describes one count printed by both surfaces, so the stats number is the size of the default `--never-fired` listing (`--status active` narrows it to the rows that could have fired; candidates and stale rows are not in the snapshot). The JSON field is the top-level `never_fired`, right after `fires`.
- `--signature-unsupported` is CLI-side: the SQL runs without `limit`, every row gets a verdict, then `limit` (default 200) slices the `unsupported` rows — `--limit` bounds the rows listed, not the rows examined. Verdicts: `no_signature` for a null, negated (it fires on absence) or no longer compiling (`fix_signature` territory) signature; `no_evidence` when the row's `origin` / `reinforce` excerpts hold no tool line and no prompt (manual `memory:add` rows; rows cited only by `fired` / `marker` / `assistant` lines — a `fired` line's `target=` digest is the hook's own output, not a cited call); otherwise `signatureSupported` decides `supported` / `unsupported`. Only `no_evidence` rows are counted (`skipped_without_evidence`; the text line): they are the rows the audit was asked about and could not judge; rows without a signature were never asked.
- The evidence is V13's, rebuilt from the row's own cited lines (design §6.2): each `tool_ok` / `tool_fail` excerpt becomes an `EvidenceToolLine { kind, tool, input_digest: text, scope_refs: extractScopeRefs(text), shell_dialect }`; the FIRST `[prompt]` excerpt becomes `promptText` with `promptFlagged = correction || remember` read from its `correction=\d remember=\d` header (§1.2 leg (d), amended); an excerpt whose text is empty is dropped; anything else (`fired`, `marker`, `assistant`, an unknown shape) is not evidence. Before the judgement, tool lines of a tool the signature's glob does not cover are withheld from `signatureSupported` (`toolGlobMatches`, the hook's first check and leg (a)'s selection rule — `collectSignatureEvidence` selects by it for fresh facts; the audit selects its own lines); they still count as evidence, so a `bash` signature cited only by `edit` lines is `unsupported`, not skipped. The audit sees only the cited lines, where V13 (a)/(b) see every failing line of the episode: a row whose support was an uncited failure can be listed — report-only, the human decides (`hm memory:edit` / `hm memory:demote`).
- Excerpt shapes (`src/dream/extract/prompt.ts:127-160`, flattened by `oneLine` — whitespace runs → one space — then the 500-char clip): summarized `tool_ok` `e5 [tool_ok] bash(bash): <input_digest> → <output>` (`:154`; command clipped at `SUMMARY_LINE_CHARS` = 240, `:48`) — the ` → <output>` tail is cut because the hook never matches tool output; `tool_fail` / resolving `tool_ok` (`:133-151`: `… class=… sig=… input: <input_digest> error: …`, `… resolves=… input: <input_digest> output_head: …`) — the text after ` input: ` up to the first ` error:` / ` output_head:` / ` output_tail:`; `[prompt]` (`:130`) — `e1 [prompt] correction=1 remember=0 <text>`. The parenthesised header part is the shell dialect (`renderToolHeader`, `:121-124`), passed through so `cmd` patterns fold case for PowerShell excerpts; the header's tool is the ledger's canonical tool (`bash`, `edit`, `mcp:gitlab/merge`). Lossy by construction: 240 characters of a summarized `tool_ok` command, 500 of a failure / resolving line.

- [ ] **Step 1: Write the failing repository test (`neverFired`)**

In `test/memory-core.test.ts`, right after the test `"filters by TTL expiry and revalidation due dates"` (`:184-191`):

```ts
  test("neverFired keeps before_tool rows with fire_count 0", () => {
    const unfired = repository.create(autoMemory({ status: "active", lifecycleTriggers: ["before_tool"] }));
    const fired = repository.create(autoMemory({ status: "active", lifecycleTriggers: ["before_tool", "before_model"] }));
    repository.recordFire(fired.id, { at: T0 });
    repository.create(humanMemory({ status: "active", lifecycleTriggers: ["before_model"] }));

    expect(repository.list({ neverFired: true }).map((m) => m.id)).toEqual([unfired.id]);
    expect(repository.list({ neverFired: false })).toHaveLength(3);
    expect(repository.list()).toHaveLength(3);
  });
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run test/memory-core.test.ts -t "neverFired"`
Expected: FAIL — `neverFired` is unknown to `list()`, so the filtered call returns all three rows (`expected [ 'memory:…', 'memory:…', 'memory:…' ] to equal [ 'memory:…' ]`).

- [ ] **Step 3: Implement `ListMemoriesInput.neverFired` in `src/memory/repository.ts`**

One step for one file: the clause reads `input.neverFired`, which the field declares — they only typecheck together.

Add to `ListMemoriesInput` (locate `importUnconfirmed?: 0 | 1;`, HEAD `:390`), after it:

```ts
  /** 0.6.0-rc.4 §6.3: rows with a `before_tool` trigger that never fired (`fire_count = 0`). */
  neverFired?: boolean;
```

In `list()` after the `importUnconfirmed` block (locate `if (input.importUnconfirmed !== undefined) {`, HEAD `:933`):

```ts
    if (input.neverFired === true) {
      where.push(`fire_count = 0 AND lifecycle_triggers LIKE '%"before_tool"%'`);
    }
```

Run: `npx vitest run test/memory-core.test.ts`
Expected: PASS.

- [ ] **Step 4: Write the failing unit tests for the excerpt audit helpers**

In `test/cli-memory.test.ts` add to the imports (`:11-28`, sorted by module path), after the last `../src/cli/commands/…` import (Task 13 added the `memory-edit` and `memory-why` report imports there; keep them):

```ts
import { auditSignature, citedExcerpts, excerptEvidence, excerptMatchText, hasUnsupportedSignature } from "../src/cli/lib/signature-audit";
```

and, after the describe `"hm memory:list / memory:show"` (ends at `:145`), add:

```ts
describe("signature audit helpers (memory:list --signature-unsupported)", () => {
  const FAIL_EXCERPT = "e2 [tool_fail] bash(bash) class=exit_code sig=bash:exit_code:curl input: curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge error: 405 Method Not Allowed";
  const PROMPT_EXCERPT = "e1 [prompt] correction=1 remember=0 merge the request with PUT on the merge endpoint";
  const FIRED_EXCERPT = "e3 [fired] tool=bash decision=none enforcement=advise memories=mem-a target=curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge";
  const EDIT_EXCERPT = "e4 [tool_ok] edit: src/config/.env.local → ok";
  const PUT_REGEX = { tool: "bash", target: "command", pattern_kind: "regex", pattern: "-X PUT .*merge_requests/[0-9]+/merge" } as const;
  const SCENARIOS = { tool: "bash", target: "command", pattern_kind: "substring", pattern: "scenarios" } as const;
  const NPM_TEST = { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" } as const;
  const ENV_GLOB = { tool: "edit|write", target: "path", pattern_kind: "glob", pattern: "**/.env*" } as const;
  const noFlags = { correction: false, remember: false };

  test("excerptMatchText: tool excerpts yield the command, tool and dialect; a prompt excerpt its flags and text; fired / marker / assistant excerpts are not evidence", () => {
    expect(excerptMatchText("e5 [tool_ok] bash(bash): curl https://gitlab.example/api/v4/projects/12/merge_requests → ok")).toEqual({ kind: "tool_ok", text: "curl https://gitlab.example/api/v4/projects/12/merge_requests", tool: "bash", dialect: "bash", ...noFlags });
    expect(excerptMatchText("e5 [tool_ok] bash(bash): curl https://gitlab.example/health → proxy-web-server up")).toEqual({ kind: "tool_ok", text: "curl https://gitlab.example/health", tool: "bash", dialect: "bash", ...noFlags });
    expect(excerptMatchText("e7 [tool_fail] bash(powershell) class=exit_code sig=bash:exit_code:curl input: curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge error: 405 Method Not Allowed")).toEqual({ kind: "tool_fail", text: "curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge", tool: "bash", dialect: "powershell", ...noFlags });
    expect(excerptMatchText("e8 [tool_ok] bash(bash) resolves=bash:exit_code:npm input: pnpm test output_head: 12 passed")).toEqual({ kind: "tool_ok", text: "pnpm test", tool: "bash", dialect: "bash", ...noFlags });
    expect(excerptMatchText(EDIT_EXCERPT)).toEqual({ kind: "tool_ok", text: "src/config/.env.local", tool: "edit", dialect: null, ...noFlags });
    expect(excerptMatchText("e9 [tool_ok] mcp:gitlab/merge: {\"id\":12} → ok")).toEqual({ kind: "tool_ok", text: '{"id":12}', tool: "mcp:gitlab/merge", dialect: null, ...noFlags });
    expect(excerptMatchText(PROMPT_EXCERPT)).toEqual({ kind: "prompt", text: "merge the request with PUT on the merge endpoint", tool: null, dialect: null, correction: true, remember: false });
    expect(excerptMatchText("e1 [prompt] correction=0 remember=1 always run pnpm test here")).toEqual({ kind: "prompt", text: "always run pnpm test here", tool: null, dialect: null, correction: false, remember: true });
    expect(excerptMatchText(FIRED_EXCERPT)).toBeNull();
    expect(excerptMatchText("e6 [assistant] run pnpm test instead of npm test")).toBeNull();
    expect(excerptMatchText("e0 [marker] session_start")).toBeNull();
    expect(excerptMatchText("")).toBeNull();
  });

  test("excerptEvidence rebuilds V13's evidence: every tool excerpt a tool line, the first prompt excerpt the prompt leg with its flags", () => {
    const evidence = excerptEvidence([PROMPT_EXCERPT, FAIL_EXCERPT, EDIT_EXCERPT, FIRED_EXCERPT, "e1 [prompt] correction=0 remember=0 a later prompt"]);
    expect(evidence.toolLines).toHaveLength(2);
    expect(evidence.toolLines[0]).toMatchObject({ kind: "tool_fail", tool: "bash", input_digest: "curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge", shell_dialect: "bash" });
    expect(evidence.toolLines[1]).toEqual({ kind: "tool_ok", tool: "edit", input_digest: "src/config/.env.local", scope_refs: ["src/config/.env.local"], shell_dialect: null });
    expect(evidence.promptText).toBe("merge the request with PUT on the merge endpoint");
    expect(evidence.promptFlagged).toBe(true);
    expect(excerptEvidence(["e1 [prompt] correction=0 remember=0 just a prompt"])).toEqual({ toolLines: [], promptText: "just a prompt", promptFlagged: false });
    expect(excerptEvidence([FIRED_EXCERPT, "", "   "])).toEqual({ toolLines: [], promptText: null, promptFlagged: false });
  });

  test("auditSignature: unsupported when the pattern is in none of the cited lines; supported by the failing command, a path token or a flagged prompt quoting a cmd pattern; skipped rows told apart", () => {
    expect(auditSignature(SCENARIOS, [FAIL_EXCERPT, PROMPT_EXCERPT])).toBe("unsupported");
    expect(auditSignature(PUT_REGEX, [FAIL_EXCERPT, PROMPT_EXCERPT])).toBe("supported");
    // the prompt leg uses the text-citation rule: a regex is never quoted
    expect(auditSignature(PUT_REGEX, [PROMPT_EXCERPT])).toBe("unsupported");
    // tool output is not a cited command
    expect(auditSignature({ tool: "bash", target: "command", pattern_kind: "substring", pattern: "proxy-web-server" }, ["e5 [tool_ok] bash(bash): curl https://gitlab.example/health → proxy-web-server up"])).toBe("unsupported");
    expect(auditSignature({ tool: "bash", target: "command", pattern_kind: "substring", pattern: "proxy-web-server" }, ["e5 [tool_ok] bash(bash): curl https://proxy-web-server.internal/health → ok"])).toBe("supported");
    // path targets are matched over the excerpt's path tokens
    expect(auditSignature(ENV_GLOB, [EDIT_EXCERPT])).toBe("supported");
    expect(auditSignature(ENV_GLOB, ["e4 [tool_ok] edit: src/config/settings.ts → ok"])).toBe("unsupported");
    // the prompt leg counts under the correction or the remember flag, never unflagged
    expect(auditSignature(NPM_TEST, ["e1 [prompt] correction=0 remember=1 never run npm test here, use pnpm test"])).toBe("supported");
    expect(auditSignature(NPM_TEST, ["e1 [prompt] correction=1 remember=0 never run npm test here, use pnpm test"])).toBe("supported");
    expect(auditSignature(NPM_TEST, ["e1 [prompt] correction=0 remember=0 never run npm test here, use pnpm test"])).toBe("unsupported");
    // a line of a tool the glob does not cover supports nothing (the hook's first check) but is still evidence; a fired line is not
    expect(auditSignature(SCENARIOS, ["e4 [tool_ok] edit: test/scenarios/foo.ts → ok"])).toBe("unsupported");
    expect(auditSignature(PUT_REGEX, [PROMPT_EXCERPT, FIRED_EXCERPT])).toBe("unsupported");
    // never judged: no signature, uncompilable (V10 unspecific), negated; nothing to judge
    expect(auditSignature(null, [FAIL_EXCERPT])).toBe("no_signature");
    expect(auditSignature({ tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm" }, [PROMPT_EXCERPT])).toBe("no_signature");
    expect(auditSignature({ ...PUT_REGEX, negate: true }, [PROMPT_EXCERPT])).toBe("no_signature");
    expect(auditSignature(PUT_REGEX, [])).toBe("no_evidence");
    expect(auditSignature(PUT_REGEX, [FIRED_EXCERPT, "", "   "])).toBe("no_evidence");
    expect(hasUnsupportedSignature(SCENARIOS, [FAIL_EXCERPT])).toBe(true);
    expect(hasUnsupportedSignature(PUT_REGEX, [FAIL_EXCERPT])).toBe(false);
    expect(hasUnsupportedSignature(PUT_REGEX, [])).toBe(false);
  });

  test("citedExcerpts keeps origin / reinforce rows only", () => {
    expect(
      citedExcerpts([
        { relation: "origin", excerpt: "a" },
        { relation: "contradict", excerpt: "b" },
        { relation: "reinforce", excerpt: "c" },
        { relation: "import", excerpt: "d" },
      ])
    ).toEqual(["a", "c"]);
  });
});
```

- [ ] **Step 5: Run the helper tests to verify they fail**

Run: `npx vitest run test/cli-memory.test.ts -t "signature audit helpers"`
Expected: FAIL — `Failed to load url ../src/cli/lib/signature-audit` (the module does not exist; the import at the top of the file fails the whole file, so the other suites in it report as failed too until Step 6 is in).

- [ ] **Step 6: Create `src/cli/lib/signature-audit.ts`**

Header comment: `hm memory:list --signature-unsupported` (0.6.0-rc.4 §6.2) asks of a stored row what V13 asks of a fresh fact — does its signature match one of its own cited lines? The lines survive as `memory_provenance.excerpt` (`reconcile.ts:676-680`); the evidence is rebuilt from them and judged by V13's own `signatureSupported`. Report-only and lossy by construction: 240 characters of a summarized `tool_ok` command, 500 of a failure / resolving line (`SUMMARY_LINE_CHARS`, `prompt.ts:48,154`; `PROVENANCE_EXCERPT_MAX_CHARS`).

```ts
import { compileSignature } from "../../activation/signature";
import { extractScopeRefs, toolGlobMatches } from "../../activation/tool-vocabulary";
import { SHELL_DIALECTS, type ProvenanceRelation, type ShellDialect, type TriggerSignature } from "../../core/vocabulary";
import type { ProvenanceRecord } from "../../db/repositories/provenance";
import { signatureSupported, type EvidenceToolLine, type SignatureEvidence } from "../../dream/extract/validate";

/** Relations whose excerpts are the row's own cited lines (`contradict` and `import` are not). */
export const AUDIT_RELATIONS: readonly ProvenanceRelation[] = ["origin", "reinforce"];

/** `e5 [tool_ok] bash(bash): <input_digest> → <output>` — the summarized tool_ok shape (prompt.ts:154, command clipped at 240). */
const SUMMARIZED_TOOL_LINE = /^e\d+ \[tool_ok\] (\S+?)(?:\(([a-z]+)\))?: (.*)$/;
/** `e7 [tool_fail] bash(bash) class=… sig=… input: <input_digest> error: …` and `e8 [tool_ok] bash(bash) resolves=… input: <input_digest> output_head: …` (prompt.ts:133-151, flattened by oneLine). */
const INPUT_TOOL_LINE = /^e\d+ \[(tool_fail|tool_ok)\] (\S+?)(?:\(([a-z]+)\))? .*? input: (.*)$/;
/** `e1 [prompt] correction=1 remember=0 <text>` (prompt.ts:130; `remember=` optional for excerpts written before the flag existed). */
const PROMPT_LINE = /^e\d+ \[prompt\] correction=([01])(?: remember=([01]))?(?: (.*))?$/;
/** The first output field after the input; `(?: |$)` because an empty `error:` block flattens to a bare ` error:` at the end of the line. */
const OUTPUT_FIELD = / (?:error|output_head|output_tail):(?: |$)/;

export interface ExcerptMatchText {
  kind: "tool_ok" | "tool_fail" | "prompt";
  /** What the hook would have matched: the command / path / digest of a tool line, the text of a prompt line. */
  text: string;
  /** The ledger's canonical tool (`bash`, `edit`, `mcp:gitlab/merge`); null for a prompt line. */
  tool: string | null;
  dialect: ShellDialect | null;
  /** The prompt line's recorded flags; false on tool lines. */
  correction: boolean;
  remember: boolean;
}

function dialectOf(value: string | undefined): ShellDialect | null {
  return value !== undefined && (SHELL_DIALECTS as readonly string[]).includes(value) ? (value as ShellDialect) : null;
}

/** null for `fired` / `marker` / `assistant` excerpts and for any shape the renderer never wrote — not evidence. */
export function excerptMatchText(excerpt: string): ExcerptMatchText | null {
  const summarized = SUMMARIZED_TOOL_LINE.exec(excerpt);
  if (summarized !== null) {
    const rest = summarized[3]!;
    const arrow = rest.indexOf(" → ");
    return { kind: "tool_ok", text: arrow === -1 ? rest : rest.slice(0, arrow), tool: summarized[1]!, dialect: dialectOf(summarized[2]), correction: false, remember: false };
  }
  const input = INPUT_TOOL_LINE.exec(excerpt);
  if (input !== null) {
    const rest = input[4]!;
    const cut = rest.search(OUTPUT_FIELD);
    return { kind: input[1] === "tool_fail" ? "tool_fail" : "tool_ok", text: cut === -1 ? rest : rest.slice(0, cut), tool: input[2]!, dialect: dialectOf(input[3]), correction: false, remember: false };
  }
  const prompt = PROMPT_LINE.exec(excerpt);
  if (prompt !== null) return { kind: "prompt", text: prompt[3] ?? "", tool: null, dialect: null, correction: prompt[1] === "1", remember: prompt[2] === "1" };
  return null;
}

export function citedExcerpts(rows: readonly Pick<ProvenanceRecord, "relation" | "excerpt">[]): string[] {
  return rows.filter((row) => AUDIT_RELATIONS.includes(row.relation)).map((row) => row.excerpt);
}

/** V13's evidence set rebuilt from the cited lines: every tool excerpt (empty commands dropped), the first prompt excerpt with its flags. */
export function excerptEvidence(excerpts: readonly string[]): SignatureEvidence {
  const toolLines: EvidenceToolLine[] = [];
  let promptText: string | null = null;
  let promptFlagged = false;
  for (const excerpt of excerpts) {
    const item = excerptMatchText(excerpt);
    if (item === null || item.text.trim().length === 0) continue;
    if (item.kind === "prompt") {
      if (promptText === null) {
        promptText = item.text;
        promptFlagged = item.correction || item.remember;
      }
      continue;
    }
    toolLines.push({ kind: item.kind, tool: item.tool ?? "", input_digest: item.text, scope_refs: extractScopeRefs(item.text), shell_dialect: item.dialect });
  }
  return { toolLines, promptText, promptFlagged };
}

export type SignatureAudit = "unsupported" | "supported" | "no_signature" | "no_evidence";

/**
 * `no_signature`: null, negated (it fires on absence) or no longer compiling (fix_signature territory). `no_evidence`: no tool
 * line and no prompt among the excerpts (manual rows; rows cited only by fired / marker / assistant lines). Otherwise V13's
 * predicate over the rebuilt evidence; tool lines of a tool the signature's glob does not cover are withheld from it, as the
 * hook withholds the signature from such calls (before-tool.ts:137) — they still count as evidence.
 */
export function auditSignature(signature: TriggerSignature | null, excerpts: readonly string[]): SignatureAudit {
  if (signature === null) return "no_signature";
  const compiled = compileSignature(signature);
  if (!compiled.ok || compiled.compiled.negate) return "no_signature";
  const evidence = excerptEvidence(excerpts);
  if (evidence.toolLines.length === 0 && evidence.promptText === null) return "no_evidence";
  const covered = { ...evidence, toolLines: evidence.toolLines.filter((line) => toolGlobMatches(compiled.compiled.tool, line.tool)) };
  return signatureSupported(compiled.compiled, covered) ? "supported" : "unsupported";
}

/** The listing predicate (design §6.2): exactly the `unsupported` verdict. */
export function hasUnsupportedSignature(signature: TriggerSignature | null, excerpts: readonly string[]): boolean {
  return auditSignature(signature, excerpts) === "unsupported";
}
```

Run: `npx vitest run test/cli-memory.test.ts -t "signature audit helpers"`
Expected: PASS (four tests).

- [ ] **Step 7: Write the failing CLI tests for the `memory:list` flags**

In `test/cli-memory.test.ts`, after the helper describe from Step 4, add:

```ts
describe("hm memory:list --never-fired / --signature-unsupported", () => {
  test("--never-fired lists before_tool rows with fire_count 0 and excludes before_model-only and fired rows", async () => {
    let unfiredId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      unfiredId = memories.create(autoMemory({ summary: "A before_tool pitfall that never fired", status: "active" })).id;
      memories.create(humanMemory({ summary: "A before_model-only policy" }));
      const fired = memories.create(autoMemory({ summary: "A before_tool pitfall that fired once", status: "active" })).id;
      memories.recordFire(fired, { at: CLI_NOW });
    });

    const listed = (await runHm(project, ["memory:list", "--never-fired", "--json"])).json<MemoryListReport>();
    expect(listed.filter.neverFired).toBe(true);
    expect(listed).toMatchObject({ signature_unsupported: false, skipped_without_evidence: 0 });
    expect(listed.memories.map((memory) => memory.id)).toEqual([unfiredId]);
    expect((await runHm(project, ["memory:list", "--json"])).json<MemoryListReport>().total).toBe(3);
    const text = await runHm(project, ["memory:list", "--never-fired"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("never fired");
    expect(text.stdout).not.toContain("fired once");
    expect(text.stdout).not.toContain("skipped");
  });

  test("--signature-unsupported lists a row whose pattern is in none of its cited excerpts, not one supported by its tool_fail excerpt, and counts rows without an evidence excerpt", async () => {
    const FAIL_EXCERPT = "e2 [tool_fail] bash(bash) class=exit_code sig=bash:exit_code:curl input: curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge error: 405 Method Not Allowed";
    const PROMPT_EXCERPT = "e1 [prompt] correction=1 remember=0 merge the request with PUT on the merge endpoint";
    let unsupportedId = "";
    let supportedId = "";
    let manualId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      const provenance = new ProvenanceRepository(db);
      const episode = insertEpisode(db, {}, CLI_NOW);
      unsupportedId = memories.create(autoMemory({ summary: "Run the scenarios through the replay runner, not directly", status: "active", triggerSignature: { tool: "bash", target: "command", pattern_kind: "substring", pattern: "scenarios" } })).id;
      supportedId = memories.create(autoMemory({ summary: "Merge requests are merged with PUT on the merge endpoint", status: "active", triggerSignature: { tool: "bash", target: "command", pattern_kind: "regex", pattern: "-X PUT .*merge_requests/[0-9]+/merge" } })).id;
      for (const [memoryId, seq, excerpt] of [
        [unsupportedId, 1, PROMPT_EXCERPT],
        [unsupportedId, 2, FAIL_EXCERPT],
        [supportedId, 1, PROMPT_EXCERPT],
        [supportedId, 2, FAIL_EXCERPT],
      ] as const) {
        provenance.insert({ memoryId, episodeId: episode.id, eventSeq: seq, relation: seq === 1 ? "origin" : "reinforce", confidence: 0.8, excerpt, extractionRunId: null, createdAt: CLI_NOW });
      }
      // a manual row: signature, no provenance → nothing to judge
      manualId = memories.create(humanMemory({ summary: "A manual rule with a signature and no cited lines", type: "pitfall", lifecycleTriggers: ["before_tool"], scopeGlob: "**/*", triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" } })).id;
    });

    const listed = (await runHm(project, ["memory:list", "--signature-unsupported", "--json"])).json<MemoryListReport>();
    expect(listed).toMatchObject({ signature_unsupported: true, total: 1, skipped_without_evidence: 1 });
    expect(listed.memories.map((memory) => memory.id)).toEqual([unsupportedId]);
    expect(listed.memories.map((memory) => memory.id)).not.toContain(supportedId);
    expect(listed.memories.map((memory) => memory.id)).not.toContain(manualId);

    const text = await runHm(project, ["memory:list", "--signature-unsupported"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("Run the scenarios");
    expect(text.stdout).not.toContain("Merge requests");
    expect(text.stdout.trimEnd().endsWith("skipped 1 rows without an evidence excerpt")).toBe(true);

    const none = (await runHm(project, ["memory:list", "--signature-unsupported", "--status", "candidate", "--json"])).json<MemoryListReport>();
    expect(none).toMatchObject({ total: 0, skipped_without_evidence: 0, memories: [] });
  });
});
```

(`create()` derives `signatureKey` from the signature when it is omitted, `repository.ts:766`; other fields: the `autoMemory` / `humanMemory` defaults — `autoMemory` = `before_tool` / candidate / auto, `humanMemory` = `before_model` / active / human, `test/helpers/memory-fixtures.ts:34-72`.)

- [ ] **Step 8: Extend the stats test**

In `"stats report counts, review load and recent activations"` (`:285-309`): add to the seed, after the `noisy` row's `recordFire` (`:291`), `memories.create(autoMemory({ summary: "An unfired before_tool pitfall", status: "active" }));`, and change / add the assertions:

```ts
    expect(report.memories.by_status).toMatchObject({ active: 3, candidate: 1 });
    expect(report.memories.by_authority).toEqual({ human: 2, auto: 2 });
    …
    expect(report.fires).toMatchObject({ fires: 4, overrides: 2 });
    expect(report.never_fired).toBe(1);
    …
    expect(text.stdout).toContain("never fired (before_tool rows): 1");
```

(`review.items` stays 2: an unfired active auto row is neither a human candidate nor noisy. The `humanMemory` rows carry `before_model` only — the human candidate is live but does not count — and the `noisy` row fired, so exactly one live `before_tool` row is unfired.)

- [ ] **Step 9: Run the CLI tests to verify they fail**

Run: `npx vitest run test/cli-memory.test.ts -t "never-fired"` and `npx vitest run test/cli-memory.test.ts -t "stats report"`
Expected: FAIL — `unknown option --never-fired` (exit 2 → `json()` throws on empty stdout / `expected 2 to be 0`); the stats JSON has no `never_fired` (`expected undefined to be 1`).

- [ ] **Step 10: Implement the `memory:list` flags in `src/cli/commands/memory-list.ts`**

One step for one file: the option specs, the report fields and the run body only typecheck together (`MemoryListReport` gains two required fields the literal in `runMemoryList` must set).

Header (`:1-5`): the usage line gains `[--never-fired] [--signature-unsupported]` before `[--limit <n>]`; append one sentence: "0.6.0-rc.4 §6.2 / §6.3: `--never-fired` is a SQL filter (`ListMemoriesInput.neverFired`); `--signature-unsupported` asks V13's predicate of each row over its provenance excerpts (`src/cli/lib/signature-audit.ts`) — CLI-side, report-only, `--limit` bounds the rows listed, rows without an evidence excerpt skipped and counted." Imports: `:19` becomes `import { MemoryRepository, type ListMemoriesInput, type MemoryRecord } from "../../memory/repository";`; add `import { ProvenanceRepository } from "../../db/repositories/provenance";` after the `../../core/vocabulary` import and `import { auditSignature, citedExcerpts } from "../lib/signature-audit";` after the `../lib/options` import.

Options (`:27-36`), after `contested`:

```ts
  "never-fired": { type: "boolean", description: "Only rows with a before_tool trigger that never fired (fire_count = 0)" },
  "signature-unsupported": { type: "boolean", description: "Only rows whose stored signature matches none of their own cited lines (provenance excerpts); report-only" },
```

Report (`:40-44`): add `signature_unsupported: boolean;` and `/** Rows with a judgeable signature but no evidence excerpt (manual rows); 0 unless --signature-unsupported. */ skipped_without_evidence: number;` after `total`. Filter (`:68-69`): add `if (flagBoolean(ctx.args, "never-fired")) filter.neverFired = true;` after the `contested` line. Run (`:73-85`) becomes:

```ts
export async function runMemoryList(ctx: CommandContext): Promise<number> {
  return guard(ctx, async () => {
    const filter = parseMemoryListFilter(ctx);
    const signatureUnsupported = flagBoolean(ctx.args, "signature-unsupported");
    let skippedWithoutEvidence = 0;
    const memories = await readDb(ctx, (db) => {
      const repository = new MemoryRepository(db);
      if (!signatureUnsupported) return repository.list(filter);
      const provenance = new ProvenanceRepository(db);
      const { limit, ...unbounded } = filter;
      const listed: MemoryRecord[] = [];
      for (const memory of repository.list(unbounded)) {
        const verdict = auditSignature(memory.triggerSignature, citedExcerpts(provenance.listForMemory(memory.id)));
        if (verdict === "unsupported") listed.push(memory);
        else if (verdict === "no_evidence") skippedWithoutEvidence += 1;
      }
      return listed.slice(0, limit ?? MEMORY_LIST_DEFAULT_LIMIT);
    });
    const report: MemoryListReport = { filter, total: memories.length, signature_unsupported: signatureUnsupported, skipped_without_evidence: skippedWithoutEvidence, memories: memories.map(memoryToJson) };
    ctx.out.result(report, () => {
      const lines = renderMemoryTable(memories);
      if (memories.length >= (filter.limit ?? MEMORY_LIST_DEFAULT_LIMIT)) lines.push(`(showing the first ${String(memories.length)}; raise --limit for more)`);
      if (signatureUnsupported) lines.push(`skipped ${String(skippedWithoutEvidence)} rows without an evidence excerpt`);
      return lines;
    });
    return EXIT_CODES.ok;
  });
}
```

Run: `npx vitest run test/cli-memory.test.ts -t "never-fired"`
Expected: PASS (both tests of the describe; the dispatcher parses options from `memoryListOptions`, so the flags work before the usage string is updated).

- [ ] **Step 11: Name the flags in the `memory:list` usage string**

`src/cli/registry.ts:95`: usage becomes `"[--status <s>] [--type <t>] [--authority <a>] [--source <k>] [--scope <glob>] [--unconfirmed] [--contested] [--never-fired] [--signature-unsupported] [--limit <n>]"`.

Run: `npx vitest run test/cli-registry.test.ts`
Expected: PASS (every declared option of `memory:list` appears in its usage; before this step the suite fails with `hm memory:list: usage "…" lacks --never-fired`).

- [ ] **Step 12: Implement the `memory:stats` count in `src/cli/commands/memory-stats.ts`**

One step for one file: the report field, the counter and the literal only typecheck together.

`:10`: the vocabulary import becomes a value import — `import { LIVE_STATUSES, type EpisodeStatus, type MemoryStatus, type MemoryType, type ProposalKind, type RunStatus } from "../../core/vocabulary";`. Between `:68` (`fires: {…}`) and `:69` (`episodes: {…}`) add the top-level field:

```ts
  /** 0.6.0-rc.4 §6.3: live rows (candidate / active / stale) with a before_tool trigger and fire_count 0 — what `memory:list --never-fired` lists by default. */
  never_fired: number;
```

In `collectMemoryStats`: `let neverFired = 0;` next to `let firedRows = 0;` (`:96`), and inside the loop after `if (memory.fireCount > 0) firedRows += 1;` (`:112`):

```ts
    if (LIVE_STATUSES.includes(memory.status) && memory.fireCount === 0 && memory.lifecycleTriggers.includes("before_tool")) neverFired += 1;
```

Between `:189` (`fires: { fired_rows: firedRows, fires, overrides, noisy: noisy.slice(0, 10) },`) and `:190` (`episodes: …`) add `never_fired: neverFired,`. In `renderMemoryStats`, after the `noisy` loop (`:214`): `lines.push(\`never fired (before_tool rows): ${String(report.never_fired)}\`);`. Header comment (`:2-4`): append "and the live before_tool rows that never fired (0.6.0-rc.4 §6.3)".

Run: `npx vitest run test/cli-memory.test.ts -t "stats report"`
Expected: PASS.

- [ ] **Step 13: Document the `memory:list` flags (both README CLI tables)**

`README.md:389` → replace the row with:

```markdown
| `hm memory:list [--status <s>] [--type <t>] [--authority <a>] [--source <k>] [--scope <glob>] [--unconfirmed] [--contested] [--never-fired] [--signature-unsupported] [--limit <n>]` | List memories — live ones (`candidate`, `active`, `stale`) by default, `--status all` for every status — filtered by type, authority, source kind, exact scope, unconfirmed imports or contested rows (200 rows max by default). `--never-fired` keeps rows with a `before_tool` trigger and `fire_count = 0`; `--signature-unsupported` keeps rows whose stored signature matches none of their own cited lines (V13's check asked of a stored row over its provenance excerpts — 240 characters of a summarized `tool_ok` command, 500 of a failure / resolving line; rows without an evidence excerpt are skipped and counted). Report-only: decide with `hm memory:edit` or `hm memory:demote`. |
```

`README.ko.md:389` → replace with:

```markdown
| `hm memory:list [--status <s>] [--type <t>] [--authority <a>] [--source <k>] [--scope <glob>] [--unconfirmed] [--contested] [--never-fired] [--signature-unsupported] [--limit <n>]` | 메모리를 나열한다 — 기본은 살아 있는 행(`candidate`, `active`, `stale`), `--status all`이면 모든 상태 — 타입, authority, source kind, 정확한 scope, 미확인 import, contested 행으로 필터링한다(기본 최대 200행). `--never-fired`는 `before_tool` 트리거가 있고 `fire_count = 0`인 행만, `--signature-unsupported`는 저장된 시그니처가 자기 인용 줄 어느 것에도 일치하지 않는 행만 남긴다(저장된 행에 V13의 검사를 출처 발췌 위에서 다시 묻는다 — 요약된 `tool_ok` 명령은 240자, 실패 / 해결 줄은 500자; 증거 발췌가 없는 행은 건너뛰고 수를 센다). 보고 전용: `hm memory:edit` 또는 `hm memory:demote`로 사람이 결정한다. |
```

Run: `npx vitest run test/docs-cli-reference.test.ts`
Expected: PASS — before this step the suite fails with `README.md mentions --never-fired of memory:list`; the new flags are known to the guard from `memoryListOptions` (`test/docs-cli-reference.test.ts:39-59`).

- [ ] **Step 14: Document the `memory:stats` count (both README CLI tables)**

`README.md:400` (`:401` after Task 13) → replace the `memory:stats` row with:

```markdown
| `hm memory:stats [--since <iso>]` | Counts by status / authority / type, review load per day (gate: ≤ 3), recent auto activations, override distribution over the window (default: the last 7 days) and the number of live `before_tool` rows that never fired (the rows `hm memory:list --never-fired` lists by default). |
```

`README.ko.md:400` (`:401` after Task 13) → replace with:

```markdown
| `hm memory:stats [--since <iso>]` | 상태 / authority / 타입별 카운트, 하루 리뷰 부하(게이트: ≤ 3), 최근 자동 활성화, 기간 내 override 분포(기본: 최근 7일), 그리고 한 번도 발화하지 않은(never fired) 살아 있는 `before_tool` 행의 수(`hm memory:list --never-fired`가 기본으로 나열하는 행). |
```

(The guard checks README flags against the union of every command's options, so the stats row may name `--never-fired`; the Korean row keeps the English `never fired` because the CLI prints that label in every locale; Task 17 greps README.md's row for `never fired` and README.ko.md's for `--never-fired` — the Korean row carries both.)

Run: `npx vitest run test/docs-cli-reference.test.ts`
Expected: PASS.

- [ ] **Step 15: Run the task's tests to verify they pass**

Run: `npx vitest run test/cli-memory.test.ts test/memory-core.test.ts`
Expected: PASS.

- [ ] **Step 16: Run the guards and the suite that reads `memory:list --json`**

Run: `npx vitest run test/cli-registry.test.ts test/docs-cli-reference.test.ts test/cli-db.test.ts test/cli-pipeline.test.ts`
Expected: PASS — every declared option is in the `memory:list` usage and in both READMEs, no unknown flag, the command count unchanged (no new command), and `test/cli-pipeline.test.ts:162-164` still matches its one listed row (`toMatchObject` ignores the two new report fields).

- [ ] **Step 17: Typecheck**

Run: `npm run typecheck`
Expected: clean.

- [ ] **Step 18: Commit**

```bash
git add src/cli/lib/signature-audit.ts src/cli/commands/memory-list.ts src/cli/commands/memory-stats.ts src/cli/registry.ts src/memory/repository.ts test/memory-core.test.ts test/cli-memory.test.ts README.md README.ko.md
git commit -m "feat(cli): memory:list --never-fired / --signature-unsupported and the memory:stats never-fired count (0.6.0-rc.4)" -m "--never-fired is a SQL filter (fire_count = 0, before_tool among the triggers); memory:stats prints the live count. --signature-unsupported asks V13's own predicate (signatureSupported) of a stored row over the evidence rebuilt from its origin / reinforce provenance excerpts: report-only, lossy by the excerpt clip (240 / 500 chars), rows without an evidence excerpt skipped and counted." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

Dump expectation for Task 18 (not a unit test): `node dist/bin/harness-memory.js memory:list --signature-unsupported` on the migrated copy — design §6.2 / §9 expect about 17 of the 106 live signatures (`scenarios` among them); an expectation to re-measure, since the rules above (skipped rows, negated signatures, the ` → output` cut, the prompt leg under either flag, the tool-glob rule) may move it by a few rows. Task 18 records the actual figure and the `skipped N rows` line.

### Task 15: `hm install` allow-list default when auto-memory is detected; auto-memory comment / `test.todo` cleanup

Line numbers are from HEAD `05de1a2`; an earlier task may have moved them (Task 1 inserts six assertion lines directly after `:145` and five directly after `:317` in `test/cli-install.test.ts`, so `:147`, `:312` and the start of `:306-340` sit 6 lines lower and every anchor from `:318` on — the end of `:306-340`, `:346`, `:456-476`, `:469`, `:497`, `:499` — 11 lines lower; `:78-103` and `:105` are unmoved); locate every edit by the quoted text.

**Files:**
- Modify: `src/cli/lib/auto-memory.ts:33-39` (header paragraph), `:42-47` (imports), after `:57` (new constant after `AUTO_MEMORY_DEFAULT_TYPES`)
- Modify: `src/cli/commands/install.ts:23` and `:29` (imports), after `:88` (`InstallReport.config` → new field), after `:224` (new helper after `autonomyLevelMigration`), `:334-338` (config line of `renderInstallReport`), `:395` and `:418-420` (`runInstall` config step), `:512-525` (report literal)
- Modify: `src/cli/commands/import.ts:37-39` (header paragraph)
- Test: `test/cli-install.test.ts` (import at `:24` verified, not edited; one helper + one constant after `:103`; two assertions added inside the test at `:456-476`; a new `describe` inserted before `:499`)
- Test: `test/cli-import-auto-memory.test.ts` (header `:6-7`; imports `:17-23`; two constants after `:73`; the `test.todo` at `:298` becomes a test)

**Interfaces:**
- Consumes (Task 1): `HarnessConfig.extraction.auto_activate_types: MemoryType[]`; `DEFAULT_CONFIG.extraction.auto_activate_types = [...MEMORY_TYPES]`; `mergeConfig` via `pickEnumList`, so a config file **without** the key loads as all five types (`MEMORY_TYPES` order: policy, workflow, pitfall, architecture_constraint, decision — `src/core/vocabulary.ts:21-27`); the `test/cli-install.test.ts:24` import `import { MEMORY_TYPES, type ProbeResult } from "../src/core/vocabulary";` (Task 1 made it; this task only verifies it, G3).
- Consumes (existing, unchanged): `detectAutoMemory(ctx: Pick<CommandContext, "paths" | "env" | "platform">): { dir: string; notes: number } | null` (`install.ts:294-303`) — non-null whenever the `<config>/projects/<slug>/memory` **directory** exists (`locateAutoMemory` tests the directory only, `auto-memory.ts:229`), so an empty `memory/` directory is detected with `notes: 0`; `AUTO_MEMORY_INDEX_FILE = "MEMORY.md"` (`auto-memory.ts:53`); `readConfigRecord(file)` (`install.ts:147-154`, private, null for a missing / malformed file); `ensureConfigFile(paths, patch)` (`install.ts:157-172`: a missing file gets `structuredClone(DEFAULT_CONFIG)`, then `patch` is merged one object level deep; nothing is written when the file exists and `patch` is null); `isHostLoadedFile(host, sourceFile)` (`src/activation/injection.ts:173-186`, `AUTO_MEMORY_INDEX = /(^|\/)memory\/memory\.md$/i` at `:167`, tested at `:179` — recognised since 0.6.0-rc.1, CHANGELOG `:67`); `importSourcePath(root, file)` (`src/cli/lib/import-file.ts:107-112`: absolute forward-slash path when the file is outside `root`); `sourceFileOf(sourceRef)` (`src/db/snapshot.ts:96-101`).
- Produces:
  - `export const AUTO_MEMORY_ACTIVATE_TYPES: readonly MemoryType[] = ["pitfall", "policy", "workflow"]` — `src/cli/lib/auto-memory.ts`
  - `export function autoActivateTypesMigration(configFile: string, autoMemory: InstallReport["auto_memory"]): MemoryType[] | null` — `src/cli/commands/install.ts`; `[...AUTO_MEMORY_ACTIVATE_TYPES]` when `autoMemory !== null` **and** `existsSync(join(autoMemory.dir, AUTO_MEMORY_INDEX_FILE))` **and** the config file is missing or its `extraction` object has no `auto_activate_types` key; `null` otherwise (an explicit value — any value, even an invalid one — is never overridden). Called before `ensureConfigFile` writes, so it judges the pre-existing file. Task 16's `pendingInstallChanges` calls it with `detectAutoMemory(ctx)` — the index-file rule reaches `hm doctor` through this one helper.
  - `InstallReport.auto_activate_types_defaulted: MemoryType[] | null` — top-level field of the install JSON (the nested `config` object is unchanged, so the `expect(report.config).toEqual(...)` pins at `test/cli-install.test.ts:147, :312, :346` stay valid). `InstallReport.auto_memory` keeps `detectAutoMemory`'s directory rule.
  - Config-line suffix (Task 17 copies it verbatim): `; extraction.auto_activate_types defaulted to pitfall, policy, workflow (auto-memory detected)`.

Stated choices (design §4.2 as amended; §13 "judged on the pre-existing file, requires `memory/MEMORY.md` itself"):
1. **Judged on the pre-existing file.** `autoActivateTypesMigration` runs before `ensureConfigFile` and reads the file the previous install left: a missing file (`created === true`) or a file without the key gets the list. `ensureConfigFile` keeps writing the **whole** `DEFAULT_CONFIG` into a fresh `config.json`, so a fresh install **without** auto-memory writes all five types explicitly, and that is an explicit value from then on: a later `hm install` after auto-memory appears defaults nothing — INV-1's shape. "Key absent → all five at load" is the rc.1-file case. Pinned in (a), (b), (e).
2. **The index itself, not the directory.** The default requires `memory/MEMORY.md` to exist in the detected directory (`existsSync(join(autoMemory.dir, AUTO_MEMORY_INDEX_FILE))`); `auto_memory` (the import hint) is unchanged and still reports a directory without the index. Pinned in (f).
3. An explicit value is never overridden (c); the one-level-deep merge keeps the other `extraction` keys and the hand-set retention (d).
4. The two "requested, not yet in the tree" comments and the `test.todo` describe a change that shipped in 0.6.0-rc.1 (`isHostLoadedFile` matches any path ending in `memory/MEMORY.md`, `injection.ts:166-167`, `:179`); the todo becomes a passing test, the comments state the behaviour.

- [ ] **Step 1: Write the failing install tests (`test/cli-install.test.ts`)**

Verify the Task 1 import first: `grep -n 'from "../src/core/vocabulary"' test/cli-install.test.ts` prints `import { MEMORY_TYPES, type ProbeResult } from "../src/core/vocabulary";` — do not edit it. After `seedPreviousInstall` (`:78-103`) and before `const INSTALL_ARGS = …` (`:105`) add:

```ts
/**
 * Claude Code's auto-memory directory of `target` — the directory `detectAutoMemory` finds under CLAUDE_CONFIG_DIR — with its
 * index file (`withIndex` false: the bare directory). Returns the directory as written (compare through `canonicalDirectory`).
 */
function seedAutoMemory(target: CliProject, withIndex = true): string {
  const dir = join(target.configDir, "projects", projectSlug(target.root), "memory");
  mkdirSync(dir, { recursive: true });
  if (withIndex) writeFileSync(join(dir, "MEMORY.md"), "# Memory index\n\n- [Terminals](no-terminating-terminals.md) — never close terminals without asking\n", "utf8");
  return dir;
}

const AUTO_MEMORY_LIST = ["pitfall", "policy", "workflow"];
```

Insert the new block between the closing `});` of `describe("hm install --host claude", …)` (`:497`) and `describe("isPreFullAutonomyVersion", …)` (`:499`):

```ts
describe("hm install: extraction.auto_activate_types default (design §4.2)", () => {
  test("(a) a fresh install with Claude Code auto-memory present writes the recommended list and says so on the config line", async () => {
    const dir = seedAutoMemory(project);
    const result = await runHm(project, [...INSTALL_ARGS, "--json"]);
    expect(result.code).toBe(0);
    const report = result.json<InstallReport>();
    expect(report.config.created).toBe(true);
    expect(report.auto_memory).toEqual({ dir: canonicalDirectory(dir), notes: 0 });
    expect(report.auto_activate_types_defaulted).toEqual(AUTO_MEMORY_LIST);
    expect(readJson<{ extraction: { auto_activate_types: string[] } }>(project.paths.config).extraction.auto_activate_types).toEqual(AUTO_MEMORY_LIST);
    expect(loadConfig(project.paths.config).extraction.auto_activate_types).toEqual(AUTO_MEMORY_LIST);

    // The text line, on a second fresh project (a re-run on the first would find the key present and say nothing).
    const fresh = createCliProject();
    try {
      seedAutoMemory(fresh);
      const text = await runHm(fresh, [...INSTALL_ARGS]);
      expect(text.code).toBe(0);
      const configLine = text.stdout.split("\n").find((line) => line.trim().startsWith("config")) ?? "";
      expect(configLine.trim()).toBe(
        `config      ${fresh.paths.config} (created); embeddings off; autonomy_level full; extraction.auto_activate_types defaulted to pitfall, policy, workflow (auto-memory detected)`
      );
    } finally {
      fresh.cleanup();
    }
  });

  test("(b) without auto-memory an rc.1 config keeps the key absent, and the loader supplies all five types", async () => {
    const before = seedPreviousInstall(project, "0.6.0-rc.1", RC1_CONFIG);
    const result = await runHm(project, [...INSTALL_ARGS, "--json"]);
    expect(result.code).toBe(0);
    expect(result.json<InstallReport>().auto_memory).toBeNull();
    expect(result.json<InstallReport>().auto_activate_types_defaulted).toBeNull();
    // Only the rc.1 → rc.2 autonomy flip touched the file; the allow-list key is still absent …
    expect(readFileSync(project.paths.config, "utf8")).toBe(before.replace('"autonomy_level": "standard"', '"autonomy_level": "full"'));
    expect(readJson<{ extraction: Record<string, unknown> }>(project.paths.config).extraction).not.toHaveProperty("auto_activate_types");
    // … and the loader's default is all five types in the vocabulary's order.
    expect(loadConfig(project.paths.config).extraction.auto_activate_types).toEqual([...MEMORY_TYPES]);
    const text = await runHm(project, [...INSTALL_ARGS]);
    const configLine = text.stdout.split("\n").find((line) => line.trim().startsWith("config")) ?? "";
    expect(configLine).not.toContain("auto_activate_types");
  });

  test("(c) an explicit value is never overridden, even with auto-memory present", async () => {
    seedAutoMemory(project);
    const before = seedPreviousInstall(project, "0.6.0-rc.3", {
      ...RC1_CONFIG,
      autonomy_level: "full",
      extraction: { ...(RC1_CONFIG.extraction as Record<string, unknown>), auto_activate_types: ["decision"] },
    });
    const result = await runHm(project, [...INSTALL_ARGS, "--json"]);
    expect(result.code).toBe(0);
    expect(result.json<InstallReport>().auto_memory).not.toBeNull();
    expect(result.json<InstallReport>().auto_activate_types_defaulted).toBeNull();
    expect(readFileSync(project.paths.config, "utf8")).toBe(before);
    expect(loadConfig(project.paths.config).extraction.auto_activate_types).toEqual(["decision"]);
  });

  test("(d) an rc.1 config without the key gets the list once; the re-run finds the key present and leaves the file alone", async () => {
    seedAutoMemory(project);
    seedPreviousInstall(project, "0.6.0-rc.1", RC1_CONFIG);
    const first = await runHm(project, [...INSTALL_ARGS, "--json"]);
    expect(first.code).toBe(0);
    expect(first.json<InstallReport>().config.autonomy_level_migrated_from).toBe("standard");
    expect(first.json<InstallReport>().auto_activate_types_defaulted).toEqual(AUTO_MEMORY_LIST);
    const written = readJson<{ autonomy_level: string; extraction: { auto_activate_types: string[]; max_runs_per_day: number }; retention: { candidate_days: number } }>(project.paths.config);
    expect(written.autonomy_level).toBe("full");
    expect(written.extraction.auto_activate_types).toEqual(AUTO_MEMORY_LIST);
    // The merge is one level deep: `extraction` keeps its other keys, the hand-set retention survives.
    expect(written.extraction.max_runs_per_day).toBe(40);
    expect(written.retention.candidate_days).toBe(60);
    const afterFirst = readFileSync(project.paths.config, "utf8");

    const second = await runHm(project, [...INSTALL_ARGS, "--json"]);
    expect(second.code).toBe(0);
    expect(second.json<InstallReport>().auto_activate_types_defaulted).toBeNull();
    expect(readFileSync(project.paths.config, "utf8")).toBe(afterFirst);
  });

  test("(f) a memory/ directory without its MEMORY.md index is reported for the import hint but does not default the list", async () => {
    const dir = seedAutoMemory(project, false);
    const result = await runHm(project, [...INSTALL_ARGS, "--json"]);
    expect(result.code).toBe(0);
    const report = result.json<InstallReport>();
    // `locateAutoMemory` needs only the directory; the default needs the index Claude Code actually loads.
    expect(report.auto_memory).toEqual({ dir: canonicalDirectory(dir), notes: 0 });
    expect(report.auto_activate_types_defaulted).toBeNull();
    // A fresh file: DEFAULT_CONFIG whole, all five types written explicitly.
    expect(readJson<{ extraction: { auto_activate_types: string[] } }>(project.paths.config).extraction.auto_activate_types).toEqual([...MEMORY_TYPES]);
  });
});
```

(`mkdirSync`, `writeFileSync`, `readFileSync`, `join`, `canonicalDirectory`, `projectSlug`, `loadConfig`, `createCliProject`, `CliProject` are already imported at `:10-28`.)

- [ ] **Step 2: Run the new tests to verify they fail**

Run: `npx vitest run test/cli-install.test.ts -t "auto_activate_types"`
Expected: FAIL, five tests — (a) and (d) with `expected undefined to deeply equal [ 'pitfall', 'policy', 'workflow' ]` (`auto_activate_types_defaulted` is not in the report yet); (b), (c) and (f) with `expected undefined to be null` (`toBeNull` on a missing field). The assertions before those pass, so the failures are the new field's alone.

- [ ] **Step 3: Amend the existing auto-memory install test — pin (e): a fresh install without auto-memory wrote the key, so a later run with auto-memory defaults nothing**

Inside the test `"names Claude Code's auto-memory feedback notes of this project as an import source"` (`:456-476`), right after `expect(result.json<InstallReport>().auto_memory).toEqual({ dir: canonicalDirectory(memoryDir), notes: 1 });` (`:469`) add:

```ts
    // The first run (no auto-memory yet) wrote DEFAULT_CONFIG whole, key included — an explicit value, so this run defaults nothing (design §4.2).
    expect(result.json<InstallReport>().auto_activate_types_defaulted).toBeNull();
    expect(readJson<{ extraction: { auto_activate_types: string[] } }>(project.paths.config).extraction.auto_activate_types).toEqual([...MEMORY_TYPES]);
```

Run: `npx vitest run test/cli-install.test.ts -t "import source"`
Expected: FAIL with `expected undefined to be null` (the second assertion already holds through Task 1's `DEFAULT_CONFIG`; the first needs the report field).

- [ ] **Step 4: Add `AUTO_MEMORY_ACTIVATE_TYPES` to `src/cli/lib/auto-memory.ts`**

Add `import type { MemoryType } from "../../core/vocabulary";` to the imports (`:42-47`: after the `node:` imports and the blank line, before `./import-file`). After `AUTO_MEMORY_DEFAULT_TYPES` (`:56-57`) add:

```ts
/**
 * `extraction.auto_activate_types` that `hm install` writes when this project's auto-memory index (`memory/MEMORY.md`) exists
 * and the key is absent (design §4.2): harness-memory keeps the enforcing and procedural rows; MEMORY.md keeps the decisions
 * and architecture notes the user already reads.
 */
export const AUTO_MEMORY_ACTIVATE_TYPES: readonly MemoryType[] = ["pitfall", "policy", "workflow"];
```

Run: `npm run typecheck`
Expected: FAIL — seven TS2339 errors, all in `test/cli-install.test.ts` (`Property 'auto_activate_types_defaulted' does not exist on type 'InstallReport'`: the assertions of Steps 1 ((a), (b), (c), (d) ×2, (f)) and 3 reference the field Step 5 adds; `tsconfig.json` includes `test/**/*.ts`, so `tsc` sees them, while vitest's esbuild does not typecheck — which is why Steps 2-3 ran); nothing under `src/` errors — the new constant and its `MemoryType` import compile.

- [ ] **Step 5: `src/cli/commands/install.ts` — imports and the `InstallReport` field**

1. `:23` → `import type { AutonomyLevel, MemoryType, ProbeResult } from "../../core/vocabulary";`
2. `:29` → `import { AUTO_MEMORY_ACTIVATE_TYPES, AUTO_MEMORY_DEFAULT_TYPES, AUTO_MEMORY_INDEX_FILE, listAutoMemoryNotes, locateAutoMemory, selectAutoMemoryNotes } from "../lib/auto-memory";` (Task 16 later edits `:22` and `:46-57` of this import block and adds a `../lib/version` line after `:58`; `:29` stays as written here.)
3. `InstallReport` (`:70-101`): after the `config` field (`:88`) add
   ```ts
     /** The `extraction.auto_activate_types` this run wrote because the project's auto-memory index exists and the key was absent (`autoActivateTypesMigration`); null when nothing was written. */
     auto_activate_types_defaulted: MemoryType[] | null;
   ```

Run: `npm run typecheck`
Expected: FAIL with exactly one error, TS2741 at `const report: InstallReport = {` (`:499`): `Property 'auto_activate_types_defaulted' is missing in type '{ ok: boolean; … }' but required in type 'InstallReport'` — Step 7 adds it (the seven test-file errors of Step 4 are gone: the field now exists on the type). (The two new imports are unused until Steps 6-7; `tsconfig.json` sets no `noUnusedLocals`, so they are not errors.)

- [ ] **Step 6: `src/cli/commands/install.ts` — `autoActivateTypesMigration`**

After `autonomyLevelMigration` (`:221-224`; Task 16 later inserts `pendingInstallChanges` after this helper) add:

```ts
/**
 * Design §4.2: where Claude Code's auto-memory is on, the recommended allow-list is AUTO_MEMORY_ACTIVATE_TYPES. Written only
 * when the project's auto-memory INDEX exists (`memory/MEMORY.md` itself — `detectAutoMemory` needs only the directory) and
 * the pre-existing config file (if any) has no `extraction.auto_activate_types` key, so an explicit value (hand-written, or
 * the whole DEFAULT_CONFIG an earlier install wrote) is never overridden. Runs before `ensureConfigFile` writes. Returns the
 * list to write, or null for "leave the file".
 */
export function autoActivateTypesMigration(configFile: string, autoMemory: InstallReport["auto_memory"]): MemoryType[] | null {
  if (autoMemory === null || !existsSync(join(autoMemory.dir, AUTO_MEMORY_INDEX_FILE))) return null;
  const extraction = readConfigRecord(configFile)?.extraction;
  if (typeof extraction === "object" && extraction !== null && !Array.isArray(extraction) && "auto_activate_types" in extraction) return null;
  return [...AUTO_MEMORY_ACTIVATE_TYPES];
}
```

(`existsSync` and `join` are imported at `:17-18`; `readConfigRecord` is the private helper at `:147`.)

Run: `npm run typecheck`
Expected: FAIL with the same single TS2741 error as Step 5 (the helper compiles; nothing calls it yet).

- [ ] **Step 7: `src/cli/commands/install.ts` — `runInstall` wiring and the report literal**

1. Directly after `const previous = readManifest(ctx.paths.manifest);` (`:395`) add
   ```ts
     // Read-only look under the host's config directory: drives the §4.2 allow-list default below and the import hint in the report.
     const autoMemory = detectAutoMemory(ctx);
   ```
2. After the autonomy flip (`:418-419`, ending `… autonomy_level: "full" satisfies AutonomyLevel };`) and before `const configFile = ensureConfigFile(ctx.paths, configPatch);` (`:420`) add
   ```ts
     const autoActivateDefault = autoActivateTypesMigration(ctx.paths.config, autoMemory);
     if (autoActivateDefault !== null) configPatch = { ...(configPatch ?? {}), extraction: { auto_activate_types: autoActivateDefault } };
   ```
   (`ensureConfigFile` spreads `patch.extraction` over the file's `extraction` object, so the other extraction keys survive — pinned by (d).)
3. Report literal (`:499-530`): add `auto_activate_types_defaulted: autoActivateDefault,` right after the `config: { … }` entry (`:512-518`); replace `auto_memory: detectAutoMemory(ctx),` (`:525`) with `auto_memory: autoMemory,`.

Run: `npm run typecheck && npx vitest run test/cli-install.test.ts -t "auto_activate_types"`
Expected: typecheck PASS; (b), (c), (d), (f) PASS; (a) fails only at the config-line `toBe` — the actual line ends with `autonomy_level full` (no suffix yet).

- [ ] **Step 8: `src/cli/commands/install.ts` — the config line of `renderInstallReport`**

In the `lines.push(` of the config line (`:334-338`), inside the template literal, directly after the migration-hint expression `${migratedLevel === null ? "" : ` … `}` and before the closing backtick, add:

```ts
${report.auto_activate_types_defaulted === null ? "" : `; extraction.auto_activate_types defaulted to ${report.auto_activate_types_defaulted.join(", ")} (auto-memory detected)`}
```

Run: `npx vitest run test/cli-install.test.ts`
Expected: PASS — the five new tests, the amended `:456-476`, and every existing pin: `:147`, `:312`, `:346` (`report.config` is unchanged — the new field is top-level), `:306-340` byte-for-byte (no auto-memory there).

- [ ] **Step 9: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 10: Commit the install default**

```bash
git add src/cli/lib/auto-memory.ts src/cli/commands/install.ts test/cli-install.test.ts
git commit -m "feat(install): default extraction.auto_activate_types to pitfall, policy, workflow when Claude Code auto-memory is detected (0.6.0-rc.4)" -m "Design §4.2: judged on the pre-existing config file (missing, or without the key) and only when the project's memory/MEMORY.md index itself exists — a bare memory/ directory still yields the import hint but no default. An explicit value is never overridden; a fresh install without auto-memory writes the full default like every other key. Reported as InstallReport.auto_activate_types_defaulted and printed on the config line." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 11: Resolve the stale comment in `src/cli/lib/auto-memory.ts:36-39`**

Replace those four lines (from `* index of the topic files). A plain …` to `… read only.`) with these five (the header's ~120-column wrap):

```
 * index of the topic files). A plain `hm import --from <…>/memory/MEMORY.md` is skipped at session_start /
 * before_model as well: `isHostLoadedFile` (src/activation/injection.ts) recognises any path ending in
 * `memory/MEMORY.md` beside the `CLAUDE.md` / `CLAUDE.local.md` basenames (0.6.0-rc.1), and `importSourcePath`
 * keeps the absolute path of a file outside the repository as the row's `source_file`.
 * Nothing under the config directory is ever written or deleted here — read only.
```

This replacement comment and Step 12's are deliberately reworded rather than copied: they state the shipped behaviour (`isHostLoadedFile` matches any path ending in `memory/MEMORY.md` — `AUTO_MEMORY_INDEX`, `src/activation/injection.ts:167`, applied at `:179`), not the request the old paragraphs made.

Run: `grep -c "not yet in the tree" src/cli/lib/auto-memory.ts`
Expected: `0`.

- [ ] **Step 12: Resolve the stale comment in `src/cli/commands/import.ts:37-39`**

Replace those three lines (from `* before_model and enforce at before_tool …` to `… is ever written.`) with:

```
 * before_model and enforce at before_tool like any other import; a plain `--from <…>/memory/MEMORY.md` import is
 * skipped at session_start / before_model, since `isHostLoadedFile` (src/activation/injection.ts) recognises that
 * path (0.6.0-rc.1). Nothing under `~/.claude/` is ever written.
```

Run: `grep -n "injection.ts, requested" src/cli/commands/import.ts`
Expected: no output.

- [ ] **Step 13: Turn the `test.todo` into a test (`test/cli-import-auto-memory.test.ts`)**

Single-file bundle: the imports, constants and header exist only for this test.

Imports: after `:17` (`import { activateBeforeModel } from "../src/activation/before-model";`) add `import { isHostLoadedFile } from "../src/activation/injection";`; change `:23` to `import { bulletHash, importEpisodeId, importSourcePath, importSourceRef } from "../src/cli/lib/import-file";`. After `MEMORY_INDEX` (`:73`) add:

```ts
/** The two bullets of MEMORY_INDEX as `parseImportBullets` reads them (file lines 3 and 4; the link markup is part of the text). */
const INDEX_BULLET_TERMINALS = "[Terminals](no-terminating-terminals.md) — never close terminals without asking";
const INDEX_BULLET_PROGRESS = "[Progress](progress-updates.md) — short status unprompted";
```

Header `:6-7`: change `(no host_loaded suppression for topic files)` to `(no host_loaded suppression for topic files; the MEMORY.md index imported as a plain file is host-loaded)`, rewrapping the paragraph.

Replace the `test.todo(...)` line (`:298`) with:

```ts
  test("a plain `--from <dir>/MEMORY.md` import keeps the absolute path as its source file and is suppressed as host_loaded at session_start / before_model", async () => {
    const dir = writeNotes(project);
    const before = snapshotOfDir(dir);
    await seedProject(project, () => {});
    const indexFile = join(dir, "MEMORY.md");
    // importSourcePath keeps absolute paths outside the repository (forward slashes): the index lives in CLAUDE_CONFIG_DIR, not the project.
    const sourcePath = importSourcePath(project.root, indexFile);
    expect(sourcePath).toBe(indexFile.split("\\").join("/"));
    expect(isHostLoadedFile("claude-code", sourcePath)).toBe(true);
    const id = (text: string): string => importEpisodeId(sourcePath, { hash: bulletHash(text) });
    const provider = createReplayProvider({
      answers: {
        [id(INDEX_BULLET_TERMINALS)]: outputFixture([workflowFact()], "Index line: terminals."),
        [id(INDEX_BULLET_PROGRESS)]: outputFixture([policyFact(PARALLEL_SUMMARY, "Index line: progress.")], "Index line: progress."),
      },
    });

    const result = await runHm(project, ["import", "--from", indexFile, "--yes", "--json"], clockOptions(CLI_NOW, { seams: { provider } }));
    expect(result.code).toBe(0);
    const report = result.json<ImportReport>();
    expect(report).toMatchObject({ source_kind: "file", source_path: sourcePath, located: null, files: null, bullets: 2 });
    expect(report.rows.map((row) => [row.line, row.text])).toEqual([
      [3, INDEX_BULLET_TERMINALS],
      [4, INDEX_BULLET_PROGRESS],
    ]);
    expect(report.created).toHaveLength(2);
    expect(report.verbatim).toEqual([]);

    // Every row's source_file is the index path, which the host loads itself.
    const snapshot = JSON.parse(readFileSync(project.paths.snapshotActive, "utf8")) as { memories: Array<{ id: string; type: string; source_file: string | null }> };
    expect(snapshot.memories).toHaveLength(2);
    for (const memory of snapshot.memories) expect(memory.source_file).toBe(sourcePath);
    const workflowId = snapshot.memories.find((memory) => memory.type === "workflow")!.id;

    const loaded = readActiveSnapshot(project.paths, { spawnWorker: null, checkStale: false })!;
    const session = selectSessionStartItems({ loaded, host: "claude-code", config: DEFAULT_CONFIG, now: CLI_NOW });
    expect(session.items).toEqual([]);
    expect(session.suppressed).toContainEqual({ id: workflowId, kind: "host_loaded", reason: `${sourcePath} is loaded by the host` });

    const beforeModel = await activateBeforeModel({ loaded, lexical: await readLexicalSnapshot(project.paths), prompt: "Should I run the independent test suites in sequence?", lastScopeRef: null, host: "claude-code", config: DEFAULT_CONFIG, now: CLI_NOW });
    expect(beforeModel.items).toEqual([]);
    expect(beforeModel.suppressed.filter((entry) => entry.kind === "host_loaded").map((entry) => entry.id).sort()).toEqual([...report.created].sort());
    expect(snapshotOfDir(dir)).toEqual(before);
  });
```

Shape: a file path goes through `fileSource` (`import.ts:197-214`, `--from <directory>` is the auto-memory branch at `:290`), so `source_kind` is `file` and `located` / `files` are null. The verbatim path (`verbatimImportInput`, `import.ts:392`) would give before_model-only rows, so the session_start leg needs a typed `workflow` row (a `SESSION_START_TYPES` member, `session-start.ts:15`) — the file's own `workflowFact()` (`:116-129`, triggers `session_start` + `before_model`) through `createReplayProvider` keyed like `notesProvider` (`:149-160`). `host_loaded` is decided after the status / TTL / trigger (/ type) checks and before any scope or lexical scoring in both hooks (`session-start.ts:71`, `before-model.ts:116`); the policy row is `trigger_mismatch` at session_start, so only the workflow row is asserted there.

Run: `npx vitest run test/cli-import-auto-memory.test.ts -t "plain"`
Expected: PASS on the first run — the behaviour has existed since rc.1; this step pins it instead of leaving a `test.todo` that claims it is missing. (If `report.verbatim` is not `[]`, the recorded answer keys did not match: the replay provider returns `no_provider` for an unknown episode id and the bullets fall back to verbatim rows — the keys must be `importEpisodeId(importSourcePath(root, indexFile), { hash: bulletHash(<bullet text>) })`.)

- [ ] **Step 14: Run the files this task touched**

Run: `npx vitest run test/cli-install.test.ts test/cli-import-auto-memory.test.ts test/auto-memory.test.ts test/activation-hooks.test.ts`
Expected: PASS (the last two pin `isHostLoadedFile` and the auto-memory refs and are untouched).

- [ ] **Step 15: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 16: Commit the cleanup**

```bash
git add src/cli/lib/auto-memory.ts src/cli/commands/import.ts test/cli-import-auto-memory.test.ts
git commit -m "test(import): a plain MEMORY.md import is host-loaded; drop the stale \"requested, not yet in the tree\" comments (0.6.0-rc.4)" -m "isHostLoadedFile has recognised memory/MEMORY.md since 0.6.0-rc.1; the test.todo becomes a test (importSourcePath keeps the absolute path outside the repository as source_file; both hooks suppress the rows as host_loaded) and the two module headers state the behaviour instead of requesting it." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 16: `compareSemver`, doctor `install.version` + `config.auto_activate_types`, status suffix / json

Line numbers are from HEAD `05de1a2`; an earlier task may have moved them (Task 15 edits `install.ts`, Task 1 `config.ts`); locate every edit by the quoted text.

**Files:**
- Create: `src/cli/lib/version.ts`
- Create: `test/cli-version.test.ts` (conventions of `test/cli-settings.test.ts:1-25`: pure-function tests, `import { describe, expect, test } from "vitest"`, one `describe` per function)
- Modify: `src/cli/commands/install.ts` — imports (`:22`, `:46-57`, a new `../lib/version` line after `:58`), the private prerelease helper (`:174-197`) and the body of `isPreFullAutonomyVersion` (`:207-211`); new exports after Task 15's `autoActivateTypesMigration` (which follows `autonomyLevelMigration`, `:213-224`): first `compareRegistration` (moved in), then `pendingInstallChanges`
- Modify: `src/cli/commands/doctor.ts` — imports (`:14-37`), `compareRegistration` removed (`:136-152`), `install.version` after the `install.manifest` push (`:160-164`), `config.auto_activate_types` before `// hooks log` (`:225`); `buildChecks` (`:175`) and `applyFixes` (`:396`) keep calling `compareRegistration`, now through the import
- Modify: `src/cli/commands/status.ts` — imports (`:9-15`), `StatusReport` (`:19-43`), `buildStatusLine` (`:45-64`), `collectStatus` (`:66-120`)
- Test: `test/cli-doctor-status.test.ts` (imports `:7-25`; helpers after `writeHookLog`, `:66-71`; new tests in both `describe` blocks); `test/cli-install.test.ts:499-513` must stay green unchanged

**Interfaces:**
- Consumes (Task 15): `autoActivateTypesMigration(configFile: string, autoMemory: InstallReport["auto_memory"]): MemoryType[] | null` and `detectAutoMemory(ctx: Pick<CommandContext, "paths" | "env" | "platform">): { dir: string; notes: number } | null` (`src/cli/commands/install.ts`). The migration answers `["pitfall", "policy", "workflow"]` only when `autoMemory !== null`, `<autoMemory.dir>/MEMORY.md` exists and the config file is missing or has no `extraction.auto_activate_types` key — judged on the file as it is on disk, which is exactly what doctor sees.
- Consumes (Task 1): `ctx.config.extraction.auto_activate_types: MemoryType[]` — `[]` when the file says `[]`; the default (all five) when the key is absent or every name is unknown (`pickEnumList`).
- Consumes (existing, unchanged): `DbFacts.installedVersion: string | null` (`src/cli/lib/diagnostics.ts:59`, read at `:96` — stays null while a migration is pending, `:94`), `DbFacts.migrationNeeded` / `.userVersion`; `readManifest` / `writeManifest` / `InstallManifest` (`src/cli/lib/manifest.ts:25-42, :59-73`; `isInstallManifest` only requires `version` to be a string); `autonomyLevelMigration` (`install.ts:221-224`); `readSettingsFile` (`src/cli/lib/settings.ts:251-267` — a missing file is `{ settings: {}, existed: false }`, invalid JSON throws `SettingsParseError`), `listHarnessHooks` (`:152`), `HarnessHookEntry` (`:122`); `CommandContext.version` (`src/cli/context.ts:58`, set from `readPackageVersion(packageRoot)` in `src/cli/main.ts:97-98`: `"unknown"` when the package root is null or its package.json has no `version`, `src/cli/lib/paths.ts:76-85`; `RunCliOptions.packageRoot` (`main.ts:28-29`) lets a test choose the root and `RunHmOptions` (`test/helpers/cli-run.ts`) passes it through); `TARGET_USER_VERSION` (`src/core/paths.ts:16`); `Store.withWriteLock` creates the state directories and builds the snapshot after a saved write (`src/db/store.ts:186, :303`), so a seeded database reports `snapshot fresh` without `hm install`.
- Produces (`src/cli/lib/version.ts`):
  - `export interface ParsedSemver { core: [number, number, number]; prerelease: string[] }`
  - `export function parseSemver(version: string): ParsedSemver | null` — `major.minor.patch[-pre.release][+build]` after `trim()`; build metadata dropped; null for `unknown`, `""`, a leading `v`, two- and four-part versions and garbage (Review Focus 3).
  - `export function compareSemver(left: string, right: string): -1 | 0 | 1` — numeric core first; a version without prerelease is greater than the same core with one; prerelease identifiers per semver §11.4 (numeric < alphanumeric, numeric compared numerically, alphanumeric in ASCII order, shorter list smaller); build metadata ignored; an unparsable side sorts lowest and two unparsable sides are equal.
  - `export function versionDrift(installed: string | null, running: string): "older" | "newer" | "equal" | null` — null when `installed` is null or either side does not parse (so `running === "unknown"` → null); otherwise `compareSemver(installed, running)` mapped `-1 → "older"`, `1 → "newer"`, `0 → "equal"`.
- Produces (`src/cli/commands/install.ts`):
  - `export function compareRegistration(manifest: InstallManifest, entries: readonly HarnessHookEntry[]): { missing: string[]; mismatched: string[]; duplicates: string[] }` — moved verbatim from `doctor.ts:136-152`; doctor imports it from `./install` (install never imports doctor, so the dependency stays one-way).
  - `export function pendingInstallChanges(ctx: Pick<CommandContext, "paths" | "env" | "platform">, manifest: InstallManifest | null, db: { migrationNeeded: boolean; userVersion: number | null }): string[]` — in this order, each only when it applies: `autonomy_level standard → full`; `extraction.auto_activate_types → ["pitfall","policy","workflow"] (auto-memory detected)`; `schema v${userVersion} → v${TARGET_USER_VERSION}`; `hook registration differs (${n} events)` where `n` = distinct events in `missing ∪ mismatched ∪ duplicates` of `compareRegistration(manifest, listHarnessHooks(readSettingsFile(manifest.settings_file).settings))` (skipped when the manifest is null or the settings file does not parse).
- Produces (`src/cli/commands/doctor.ts`): check `install.version` — `warn` `installed ${installed}, running ${running}: run \`hm install --host ${host}\`` with `detail` = `pendingInstallChanges(…)` when the recorded install is older; `warn` `installed ${installed}, running ${running}: the recorded hooks and schema are ahead of this build` when newer; `ok` `installed ${installed} matches the running package` when equal; no check when `versionDrift` is null. Check `config.auto_activate_types` — `warn` `extraction.auto_activate_types is empty — nothing auto-activates`, only when the effective list is empty.
- Produces (`src/cli/commands/status.ts`): `StatusReport.version: { running: string; manifest: string | null; installed: string | null }` (`manifest` = `install-manifest.json`'s `version`, `installed` = `meta.installed_version`); the line suffix ` | upgrade: run hm install` when `versionDrift(installed ?? manifest, running) === "older"`; exit code unchanged. README / CHANGELOG / spec prose for both commands → Task 17 (G4).

Stated choices: the installed version both commands compare is `db.installedVersion ?? manifest?.version ?? null` (meta wins; null = both absent). `versionDrift` null means no check and no suffix: installed null, running `unknown`, or either side unparsable (`0.6.0.1`, `v0.6.0-rc.4`, …) — a version string the install never wrote is never a reason to warn. The newer case warns in doctor but adds no status suffix (the suffix names one action, `hm install`, which a downgrade does not want). `hm install --host ${manifest?.host ?? "claude"}` names the manifest's host (always `claude` in this build). `install.version` sits between `install.manifest` and `install.settings`. The tests pin the running version by passing a `packageRoot` whose package.json says `0.6.0-rc.4`, so the assertions do not move when Task 17 bumps package.json; the existing tests keep the default root, so after `install()` both versions are the package's own and the check is `ok`.

- [ ] **Step 1: Write the failing version tests (`test/cli-version.test.ts`, new file)**

```ts
/**
 * `src/cli/lib/version.ts`: the prerelease-aware comparison `hm doctor` / `hm status` use for the installed-vs-running
 * version check (design §6.1) and `hm install` uses for the rc.1 → rc.2 autonomy flip. Semver §11 ordering, build
 * metadata ignored, `unknown` and garbage unparsable (Review Focus 3).
 */

import { describe, expect, test } from "vitest";

import { compareSemver, parseSemver, versionDrift } from "../src/cli/lib/version";

describe("parseSemver", () => {
  test("splits core and prerelease, drops build metadata, trims", () => {
    expect(parseSemver("0.6.0-rc.4")).toEqual({ core: [0, 6, 0], prerelease: ["rc", "4"] });
    expect(parseSemver("1.2.3")).toEqual({ core: [1, 2, 3], prerelease: [] });
    expect(parseSemver("0.6.0-rc.1+build.7")).toEqual({ core: [0, 6, 0], prerelease: ["rc", "1"] });
    expect(parseSemver("1.0.0-alpha.beta")).toEqual({ core: [1, 0, 0], prerelease: ["alpha", "beta"] });
    expect(parseSemver(" 0.6.0-rc.1\n")).toEqual({ core: [0, 6, 0], prerelease: ["rc", "1"] });
  });

  test("RF3: version strings the install never wrote are null — unknown, empty, a leading v, two and four parts, garbage", () => {
    for (const version of ["unknown", "", "v0.6.0", "v0.6.0-rc.4", "0.6", "0.6.0.1", "0.6.0-", "0.6.0-rc..1", "rc.1", "garbage"]) {
      expect(parseSemver(version), JSON.stringify(version)).toBeNull();
    }
  });
});

describe("compareSemver", () => {
  function expectChain(chain: readonly string[]): void {
    for (let index = 0; index < chain.length - 1; index += 1) {
      expect(compareSemver(chain[index]!, chain[index + 1]!), `${chain[index]!} < ${chain[index + 1]!}`).toBe(-1);
      expect(compareSemver(chain[index + 1]!, chain[index]!), `${chain[index + 1]!} > ${chain[index]!}`).toBe(1);
    }
    for (const version of chain) expect(compareSemver(version, version)).toBe(0);
  }

  test("orders the release-candidate chain: 0.6.0-rc.1 < 0.6.0-rc.2 < 0.6.0-rc.10 < 0.6.0", () => {
    expectChain(["0.6.0-rc.1", "0.6.0-rc.2", "0.6.0-rc.10", "0.6.0"]);
  });

  test("semver §11 example: 1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0", () => {
    expectChain(["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"]);
  });

  test("the numeric core decides before any prerelease", () => {
    expectChain(["0.5.9", "0.6.0-rc.1", "0.6.0", "0.6.1-rc.1", "0.6.1", "0.7.0", "1.0.0-alpha"]);
  });

  test("build metadata is ignored", () => {
    expect(compareSemver("0.6.0-rc.2+sha.abc", "0.6.0-rc.2")).toBe(0);
    expect(compareSemver("1.0.0+1", "1.0.0+2")).toBe(0);
    expect(compareSemver("0.6.0-rc.1+build.7", "0.6.0-rc.2")).toBe(-1);
  });

  test("an unparsable side sorts lowest; two unparsable sides are equal", () => {
    expect(compareSemver("unknown", "0.0.1")).toBe(-1);
    expect(compareSemver("0.0.1", "unknown")).toBe(1);
    expect(compareSemver("unknown", "garbage")).toBe(0);
  });
});

describe("versionDrift", () => {
  test("older / newer / equal, null when a side is missing or unparsable", () => {
    expect(versionDrift("0.6.0-rc.1", "0.6.0-rc.4")).toBe("older");
    expect(versionDrift("0.6.0-rc.5", "0.6.0-rc.4")).toBe("newer");
    expect(versionDrift("0.6.0-rc.4", "0.6.0-rc.4")).toBe("equal");
    expect(versionDrift("0.6.0-rc.4+sha.abc", "0.6.0-rc.4")).toBe("equal");
    expect(versionDrift(null, "0.6.0-rc.4")).toBeNull();
    expect(versionDrift("0.6.0-rc.1", "unknown")).toBeNull();
    expect(versionDrift("garbage", "0.6.0-rc.4")).toBeNull();
    expect(versionDrift("0.6.0.1", "0.6.0-rc.4")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the version tests to verify they fail**

Run: `npx vitest run test/cli-version.test.ts`
Expected: FAIL — `Failed to load url ../src/cli/lib/version` (the module does not exist).

- [ ] **Step 3: Create `src/cli/lib/version.ts`**

```ts
/**
 * Prerelease-aware version comparison for the CLI (design §6.1): `hm doctor` / `hm status` compare the recorded install
 * (`install-manifest.json`, `meta.installed_version`) with the running package, and `hm install` decides which 0.6.0
 * pre-release wrote `autonomy_level: standard`. `compareVersions` in ./settings.ts stays digit-only: it orders Claude Code's
 * own version string and would sort `0.6.0` before `0.6.0-rc.2`.
 */

export interface ParsedSemver {
  core: [number, number, number];
  prerelease: string[];
}

/** `major.minor.patch`, optional `-identifiers` (dot-separated, non-empty, `[0-9A-Za-z-]`), optional `+build` (dropped). */
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Null for anything that is not `major.minor.patch[-pre][+build]` after trimming: `unknown`, `""`, `v1.2.3`, `0.6`, `0.6.0.1`. */
export function parseSemver(version: string): ParsedSemver | null {
  const match = SEMVER.exec(version.trim());
  if (match === null) return null;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], prerelease: match[4] === undefined ? [] : match[4].split(".") };
}

/**
 * Semver §11.4 for pre-release identifier lists: numeric identifiers compare numerically and sort before alphanumeric
 * ones, alphanumeric ones compare in ASCII order, and when every shared identifier is equal the shorter list sorts first.
 */
function comparePrereleaseIdentifiers(left: readonly string[], right: readonly string[]): -1 | 0 | 1 {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined) return a === undefined ? -1 : 1;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    if (aNumeric) {
      const delta = Number(a) - Number(b);
      if (delta !== 0) return delta < 0 ? -1 : 1;
    } else if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Semver §11 precedence; build metadata ignored. An unparsable side sorts lowest and two unparsable sides are equal, so
 * a caller that must not warn on garbage checks `parseSemver` first (`versionDrift` does).
 */
export function compareSemver(left: string, right: string): -1 | 0 | 1 {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (a === null || b === null) return a === null && b === null ? 0 : a === null ? -1 : 1;
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index]! < b.core[index]! ? -1 : 1;
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length === 0 ? 1 : -1;
  }
  return comparePrereleaseIdentifiers(a.prerelease, b.prerelease);
}

/** How the recorded install relates to this build; null when `installed` is null or either side does not parse. */
export function versionDrift(installed: string | null, running: string): "older" | "newer" | "equal" | null {
  if (installed === null || parseSemver(installed) === null || parseSemver(running) === null) return null;
  const order = compareSemver(installed, running);
  return order < 0 ? "older" : order > 0 ? "newer" : "equal";
}
```

(`comparePrereleaseIdentifiers` is `install.ts:181-197` with the return type narrowed to `-1 | 0 | 1`; Step 5 deletes the original.)

- [ ] **Step 4: Run the version tests to verify they pass**

Run: `npx vitest run test/cli-version.test.ts`
Expected: PASS (three describes, eight tests).

- [ ] **Step 5: Replace install.ts's private prerelease helper with the import**

In `src/cli/commands/install.ts`:
1. Add `import { compareSemver, parseSemver } from "../lib/version";` after the `../lib/store` import line (`:58`).
2. Delete `FULL_AUTONOMY_PRERELEASE` and `comparePrereleaseIdentifiers` (`:174-197`); in their place keep one constant:
   ```ts
   /** The pre-release that made `full` the default: every 0.6.0 pre-release sorting before it wrote `standard` instead. */
   const FULL_AUTONOMY_VERSION = "0.6.0-rc.2";
   ```
3. Keep the doc comment of `isPreFullAutonomyVersion` (`:199-206`) but drop its last two sentences (from "Build metadata" on: the `compareVersions` remark now lives in `lib/version.ts`), and replace the body (`:207-211`) with:
   ```ts
   export function isPreFullAutonomyVersion(version: string): boolean {
     const parsed = parseSemver(version);
     if (parsed === null || parsed.prerelease.length === 0) return false;
     const [major, minor, patch] = parsed.core;
     if (major !== 0 || minor !== 6 || patch !== 0) return false;
     return compareSemver(version, FULL_AUTONOMY_VERSION) < 0;
   }
   ```

Run: `npx vitest run test/cli-install.test.ts -t "isPreFullAutonomyVersion"`
Expected: PASS (both tests at `test/cli-install.test.ts:499-513`, including `"0.6.0-rc"` → true, `"0.6.0-rc.2.1"` → false, `" 0.6.0-rc.1\n"` → true, `"v0.6.0-rc.1"` → false).

- [ ] **Step 6: Type-check the version module and the install edit**

Run: `npm run typecheck`
Expected: exit 0 (the deleted helper had no other caller).

- [ ] **Step 7: Commit the version module**

```bash
git add src/cli/lib/version.ts test/cli-version.test.ts src/cli/commands/install.ts
git commit -m "refactor(cli): prerelease-aware compareSemver / parseSemver in lib/version; install's private helper replaced (0.6.0-rc.4)" -m "parseSemver / compareSemver / versionDrift: semver §11 ordering, build metadata ignored, unknown and garbage (a leading v, two or four parts) unparsable and never a warning. isPreFullAutonomyVersion goes through them; comparePrereleaseIdentifiers moves in from install.ts." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 8: Move `compareRegistration` from doctor.ts to install.ts (exported)**

1. `src/cli/commands/install.ts`: add `type HarnessHookEntry` to the `../lib/settings` import (`:46-57`, before `type HookCommandSpec`). Paste `compareRegistration` with its doc comment (`doctor.ts:136-152`, body unchanged) after Task 15's `autoActivateTypesMigration` (which follows `autonomyLevelMigration`, `:213-224`), adding `export`.
2. `src/cli/commands/doctor.ts`: delete `/** \`settings\` entries that match the manifest exactly …` through its closing `}` (`:136-152`); add `import { compareRegistration } from "./install";` after the `../lib/store` import (`:37`). The two call sites (`buildChecks` `:175`, `applyFixes` `:396`) are unchanged; `HarnessHookEntry`, `listHarnessHooks` and `readSettingsFile` stay imported in doctor.ts (`readSettingsFacts` uses them).

Run: `npx vitest run test/cli-doctor-status.test.ts`
Expected: PASS — a pure move; `"flags a vanished node binary and a stale lock; --fix rewrites the hooks …"` exercises it through `install.settings` and `applyFixes`.

- [ ] **Step 9: Write the failing doctor tests (`test/cli-doctor-status.test.ts`)**

Imports: change `:15` to `import { writeManifest, type InstallManifest } from "../src/cli/lib/manifest";`; add `import { projectSlug } from "../src/cli/lib/auto-memory";` (alphabetically before the `../src/cli/lib/diagnostics` line); change `:23` to `import { createCliProject, runHm, type CliProject, type RunHmOptions } from "./helpers/cli-run";`. After `writeHookLog` (`:66-71`) add:

```ts
const INSTALL_ARGS = ["install", "--host", "claude", "--skip-probe", "--skip-self-test"] as const;
/** The build under test for the version checks: pinned, so the assertions do not move with package.json. */
const RUNNING = "0.6.0-rc.4";
const AT_NOW: RunHmOptions = { clock: () => NOW, seams: { nowMs: () => NOW_MS } };

/** A package directory whose package.json carries `version`; passed as `packageRoot`, it is what `hm` reports as the running version. */
function packageRootAt(version: string): string {
  const dir = join(project.root, "..", `pkg-${version}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "harness-memory", version }), "utf8");
  return dir;
}

/** `hm install` as build `version`: the manifest and `meta.installed_version` record it. */
async function installAs(version: string): Promise<void> {
  const result = await runHm(project, [...INSTALL_ARGS], { packageRoot: packageRootAt(version) });
  expect(result.code).toBe(0);
}

/**
 * What a 0.6.0-rc.1 install left behind: `autonomy_level: standard`, no `extraction.auto_activate_types`, a manifest stamped
 * `version`. `node` and `hook_script` must exist (`install.node` / `install.hook_script` would otherwise FAIL and doctor exit 1).
 */
function seedPreviousInstall(version: string, events: string[] = []): void {
  mkdirSync(project.paths.dir, { recursive: true });
  writeFileSync(project.paths.config, `${JSON.stringify({ schema: "config.v1", autonomy_level: "standard", extraction: { provider: "auto" } }, null, 2)}\n`, "utf8");
  writeManifest(project.paths.manifest, {
    schema: "install-manifest.v1",
    version,
    installed_at: "2026-11-01T00:00:00.000Z",
    host: "claude",
    scope: "project",
    root: project.root,
    node: stableExecPath(),
    hook_script: project.hookScript,
    hook_form: "exec",
    shell: null,
    settings_file: join(project.root, ".claude", "settings.local.json"),
    events,
    claude_version: null,
    git_exclude: null,
    files: [],
  });
}

/** Claude Code's auto-memory directory of this project (index only), which `detectAutoMemory` finds under CLAUDE_CONFIG_DIR. */
function seedAutoMemory(): void {
  const dir = join(project.configDir, "projects", projectSlug(project.root), "memory");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "MEMORY.md"), "# Memory index\n", "utf8");
}
```

Append inside `describe("hm doctor", …)` (before its closing `});` at `:271`):

```ts
  test("install.version warns when the recorded install is older than this build and lists what `hm install` would change", async () => {
    seedPreviousInstall("0.6.0-rc.1");
    await seedDatabase();
    seedAutoMemory();
    const result = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(result.code).toBe(0);
    const check = checkOf(result.json<DoctorReport>(), "install.version");
    expect(check.status).toBe("warn");
    expect(check.summary).toBe("installed 0.6.0-rc.1, running 0.6.0-rc.4: run `hm install --host claude`");
    expect(check.detail).toEqual(["autonomy_level standard → full", 'extraction.auto_activate_types → ["pitfall","policy","workflow"] (auto-memory detected)']);
    const text = await runHm(project, ["doctor"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("WARN  install.version");
    expect(text.stdout).toContain("autonomy_level standard → full");

    // A database behind the schema adds the migration line; a manifest event missing from the settings file adds the hook line.
    copyFileSync(LEGACY_FIXTURES.v9, project.paths.db);
    seedPreviousInstall("0.6.0-rc.1", ["PreToolUse"]);
    const pending = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(checkOf(pending.json<DoctorReport>(), "install.version").detail).toEqual([
      "autonomy_level standard → full",
      'extraction.auto_activate_types → ["pitfall","policy","workflow"] (auto-memory detected)',
      "schema v9 → v24",
      "hook registration differs (1 events)",
    ]);
  });

  test("install.version: meta.installed_version beats the manifest; a newer recorded install warns with its own text; equal is ok", async () => {
    await installAs("0.6.0-rc.5");
    const newer = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(newer.code).toBe(0);
    expect(checkOf(newer.json<DoctorReport>(), "install.version")).toEqual({ id: "install.version", status: "warn", summary: "installed 0.6.0-rc.5, running 0.6.0-rc.4: the recorded hooks and schema are ahead of this build" });
    // The manifest now claims this build while meta still says rc.5: meta wins.
    const manifest = JSON.parse(readFileSync(project.paths.manifest, "utf8")) as InstallManifest;
    writeManifest(project.paths.manifest, { ...manifest, version: RUNNING });
    const metaWins = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(checkOf(metaWins.json<DoctorReport>(), "install.version").summary).toBe("installed 0.6.0-rc.5, running 0.6.0-rc.4: the recorded hooks and schema are ahead of this build");

    await installAs(RUNNING);
    const equal = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(checkOf(equal.json<DoctorReport>(), "install.version")).toEqual({ id: "install.version", status: "ok", summary: "installed 0.6.0-rc.4 matches the running package" });
  });

  test("install.version is absent when the installed version is unknown (no manifest, no installed_version) or unparsable (RF3), or the running version is unknown", async () => {
    await seedDatabase();
    const noManifest = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(noManifest.json<DoctorReport>().checks.some((check) => check.id === "install.version")).toBe(false);
    // A four-part version the install never wrote: no check, no exception, exit 0.
    seedPreviousInstall("0.6.0.1");
    const fourPart = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(fourPart.code).toBe(0);
    expect(fourPart.json<DoctorReport>().checks.some((check) => check.id === "install.version")).toBe(false);
    seedPreviousInstall("0.6.0-rc.1");
    const unknownRunning = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: null });
    expect(unknownRunning.json<DoctorReport>().checks.some((check) => check.id === "install.version")).toBe(false);
  });

  test("config.auto_activate_types warns only when the effective allow-list is empty", async () => {
    await install();
    const fresh = await runHm(project, ["doctor", "--json"], AT_NOW);
    expect(fresh.json<DoctorReport>().checks.some((check) => check.id === "config.auto_activate_types")).toBe(false);
    const config = JSON.parse(readFileSync(project.paths.config, "utf8")) as Record<string, unknown>;
    const extraction = (config.extraction ?? {}) as Record<string, unknown>;
    writeFileSync(project.paths.config, `${JSON.stringify({ ...config, extraction: { ...extraction, auto_activate_types: [] } }, null, 2)}\n`);
    const empty = await runHm(project, ["doctor", "--json"], AT_NOW);
    expect(empty.code).toBe(0);
    expect(checkOf(empty.json<DoctorReport>(), "config.auto_activate_types")).toEqual({ id: "config.auto_activate_types", status: "warn", summary: "extraction.auto_activate_types is empty — nothing auto-activates" });
    // Unknown names fall back to the default list (pickEnumList), so a typo is not "empty".
    writeFileSync(project.paths.config, `${JSON.stringify({ ...config, extraction: { ...extraction, auto_activate_types: ["bogus"] } }, null, 2)}\n`);
    const typo = await runHm(project, ["doctor", "--json"], AT_NOW);
    expect(typo.json<DoctorReport>().checks.some((check) => check.id === "config.auto_activate_types")).toBe(false);
  });
```

- [ ] **Step 10: Run the doctor tests to verify they fail**

Run: `npx vitest run test/cli-doctor-status.test.ts -t "install.version"`
Expected: FAIL in the first two tests with `no check install.version in install.manifest, install.settings, …` (thrown by `checkOf`); the third passes vacuously (no such check exists yet) — acceptable, it pins the absence.
Run: `npx vitest run test/cli-doctor-status.test.ts -t "config.auto_activate_types"`
Expected: FAIL with `no check config.auto_activate_types in …`.

- [ ] **Step 11: Implement `pendingInstallChanges` in `src/cli/commands/install.ts`**

1. Imports: `:22` → `import { stateDirectories, TARGET_USER_VERSION, type HarnessPaths } from "../../core/paths";`; add `listHarnessHooks` to the `../lib/settings` import (alphabetically after `HOOK_REGISTRATIONS`).
2. Directly after `compareRegistration` (moved in Step 8) add:
   ```ts
   /**
    * What a re-run of `hm install` would change in this project, one line each — the detail of `hm doctor`'s `install.version`
    * warning (design §6.1): the rc.1 → rc.2 `autonomy_level` flip, the §4.2 allow-list default, a pending schema migration,
    * hook registrations that differ from the manifest. Computed from the same functions install uses; read-only.
    */
   export function pendingInstallChanges(
     ctx: Pick<CommandContext, "paths" | "env" | "platform">,
     manifest: InstallManifest | null,
     db: { migrationNeeded: boolean; userVersion: number | null }
   ): string[] {
     const lines: string[] = [];
     if (autonomyLevelMigration(ctx.paths.config, manifest) === "standard") lines.push("autonomy_level standard → full");
     const allowList = autoActivateTypesMigration(ctx.paths.config, detectAutoMemory(ctx));
     if (allowList !== null) lines.push(`extraction.auto_activate_types → ${JSON.stringify(allowList)} (auto-memory detected)`);
     if (db.migrationNeeded) lines.push(`schema v${String(db.userVersion ?? "?")} → v${String(TARGET_USER_VERSION)}`);
     if (manifest !== null) {
       try {
         const diff = compareRegistration(manifest, listHarnessHooks(readSettingsFile(manifest.settings_file).settings));
         const differing = new Set([...diff.missing, ...diff.mismatched, ...diff.duplicates]).size;
         if (differing > 0) lines.push(`hook registration differs (${String(differing)} events)`);
       } catch {
         // an unparsable settings file is `install.settings`'s finding, not this list's
       }
     }
     return lines;
   }
   ```
   (`detectAutoMemory` is declared further down the file, `:290-303`; function declarations hoist, no reorder needed.)

Run: `npm run typecheck`
Expected: exit 0 (the function is exported and not yet called).

- [ ] **Step 12: Implement the `install.version` check in `src/cli/commands/doctor.ts`**

1. Imports: extend Step 8's line to `import { compareRegistration, pendingInstallChanges } from "./install";`; add `import { versionDrift } from "../lib/version";` directly after the `../lib/store` import, i.e. before Step 8's `./install` line (the `../lib/*` block stays contiguous).
2. In `buildChecks`, directly after the `install.manifest` `if/else` (`:160-164`) and before `if (settings.error !== null)` (`:166`):
   ```ts
     // version drift between the recorded install and this build (design §6.1); meta.installed_version wins over the manifest
     const installed = db.installedVersion ?? manifest?.version ?? null;
     const drift = versionDrift(installed, ctx.version);
     if (installed !== null && drift === "older") {
       checks.push({
         id: "install.version",
         status: "warn",
         summary: `installed ${installed}, running ${ctx.version}: run \`hm install --host ${manifest?.host ?? "claude"}\``,
         detail: pendingInstallChanges(ctx, manifest, { migrationNeeded: db.migrationNeeded, userVersion: db.userVersion }),
       });
     } else if (installed !== null && drift === "newer") {
       checks.push({ id: "install.version", status: "warn", summary: `installed ${installed}, running ${ctx.version}: the recorded hooks and schema are ahead of this build` });
     } else if (installed !== null && drift === "equal") {
       checks.push({ id: "install.version", status: "ok", summary: `installed ${installed} matches the running package` });
     }
   ```
   (`drift === null` adds no check — the null rule in Stated choices.)

Run: `npx vitest run test/cli-doctor-status.test.ts -t "install.version"`
Expected: PASS (three tests).

- [ ] **Step 13: Implement the `config.auto_activate_types` check in `src/cli/commands/doctor.ts`**

After the `install.state_ignore` block (`:209-223`) and before `// hooks log` (`:225`):
```ts
  // config (design §4.2): an effective empty allow-list switches automatic activation off entirely — say so
  if (ctx.config.extraction.auto_activate_types.length === 0) {
    checks.push({ id: "config.auto_activate_types", status: "warn", summary: "extraction.auto_activate_types is empty — nothing auto-activates" });
  }
```

Run: `npx vitest run test/cli-doctor-status.test.ts -t "config.auto_activate_types"`
Expected: PASS.

- [ ] **Step 14: Run every doctor test**

Run: `npx vitest run test/cli-doctor-status.test.ts -t "hm doctor"`
Expected: PASS — the four new tests and the existing ones (`"a fresh install has no failures"` now also carries `install.version` ok, since install stamps `meta.installed_version` with the running version).

- [ ] **Step 15: Write the failing status test (`test/cli-doctor-status.test.ts`, inside `describe("hm status", …)` before its closing `});` at `:121`)**

```ts
  test("exposes the versions in --json and appends `upgrade: run hm install` when the recorded install is older than this build", async () => {
    seedPreviousInstall("0.6.0-rc.1");
    await seedDatabase();
    const json = await runHm(project, ["status", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(json.code).toBe(0);
    expect(json.json<StatusReport>().version).toEqual({ running: RUNNING, manifest: "0.6.0-rc.1", installed: null });
    const text = await runHm(project, ["status"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(text.code).toBe(0);
    expect(text.stdout.split("\n")[0]).toBe("active 2 (auto 0) | candidates 1 | proposals 0 | queue 0 | last extraction 1h ago ok | probe none | snapshot fresh | p95 - | upgrade: run hm install");

    // RF3: an unparsable manifest version (meta.installed_version still null) shows in the json but is never a reason for the suffix.
    seedPreviousInstall("0.6.0.1");
    const garbage = await runHm(project, ["status", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(garbage.code).toBe(0);
    expect(garbage.json<StatusReport>().version.manifest).toBe("0.6.0.1");
    expect(garbage.json<StatusReport>().line).not.toContain("upgrade");

    // Same build: no suffix. A newer recorded install: no suffix either (doctor carries that warning), the versions still show.
    await installAs(RUNNING);
    const equal = await runHm(project, ["status", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(equal.json<StatusReport>().version).toEqual({ running: RUNNING, manifest: RUNNING, installed: RUNNING });
    expect(equal.json<StatusReport>().line).not.toContain("upgrade");
    await installAs("0.6.0-rc.5");
    const newer = await runHm(project, ["status", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(newer.json<StatusReport>().version).toEqual({ running: RUNNING, manifest: "0.6.0-rc.5", installed: "0.6.0-rc.5" });
    expect(newer.json<StatusReport>().line).not.toContain("upgrade");
  });
```

Run: `npx vitest run test/cli-doctor-status.test.ts -t "upgrade: run hm install"`
Expected: FAIL at the first `version` assertion — `expected undefined to deeply equal { running: '0.6.0-rc.4', manifest: '0.6.0-rc.1', installed: null }`.

- [ ] **Step 16: Add `StatusReport.version` and read the manifest in `collectStatus` (`src/cli/commands/status.ts`)**

1. Imports: add `import { readManifest } from "../lib/manifest";` after the `../lib/hooks-log` import (`:13`).
2. `StatusReport` (`:19-43`): after `installed: boolean;` (`:21`) add
   ```ts
     /** The running package, the install manifest's `version` and `meta.installed_version` (null when absent or unreadable). */
     version: { running: string; manifest: string | null; installed: string | null };
   ```
3. `collectStatus` (`:66-120`): after `const worker = readWorkerLogFacts(ctx.paths);` (`:73`) add `const manifest = readManifest(ctx.paths.manifest);`; in the report literal, after `installed: db.exists,` (`:83`) add `version: { running: ctx.version, manifest: manifest?.version ?? null, installed: db.installedVersion },`.

Run: `npx vitest run test/cli-doctor-status.test.ts -t "upgrade: run hm install"`
Expected: FAIL now at the line assertion only — `expected 'active 2 (auto 0) | … | p95 -' to be '… | p95 - | upgrade: run hm install'` (the `version` assertion passes).

- [ ] **Step 17: Append the upgrade suffix in `buildStatusLine` (`src/cli/commands/status.ts`)**

Add `import { versionDrift } from "../lib/version";` after the `../lib/store` import (`:15`). In `buildStatusLine` (`:45-64`), after the `unreachable` part (`:62`) and before `return parts.join(" | ")` add
```ts
  if (versionDrift(report.version.installed ?? report.version.manifest, report.version.running) === "older") parts.push("upgrade: run hm install");
```
(The early `return report.problem` at `:46` is untouched: a not-installed project prints the problem alone. `runStatus`'s exit code, `:129`, is untouched.)

Run: `npx vitest run test/cli-doctor-status.test.ts -t "hm status"`
Expected: PASS — the new test and the exact-line pins at `:84` and `:103` (equal versions after `install()`: no suffix).

- [ ] **Step 18: Run every file this task touches or that pins the status line**

Run: `npx vitest run test/cli-version.test.ts test/cli-doctor-status.test.ts test/cli-install.test.ts test/cli-settings.test.ts test/cli-recall.test.ts`
Expected: PASS (`cli-settings` keeps `compareVersions`; `cli-recall:172` pins a same-version status line with `recall 3 episodes` and no suffix).

- [ ] **Step 19: Type-check**

Run: `npm run typecheck`
Expected: exit 0 (the moved `compareRegistration`, `pendingInstallChanges` and the `StatusReport` field are the only type-surface changes).

- [ ] **Step 20: Commit the doctor and status changes**

```bash
git add src/cli/commands/install.ts src/cli/commands/doctor.ts src/cli/commands/status.ts test/cli-doctor-status.test.ts
git commit -m "feat(doctor): install.version and config.auto_activate_types checks; hm status upgrade suffix and version json (0.6.0-rc.4)" -m "install.version compares meta.installed_version (else the manifest's version) with the running package: older → warn with what hm install would change (pendingInstallChanges: autonomy_level flip, auto_activate_types default, schema migration, hook registration diff); newer → warn 'ahead of this build'; equal → ok; unknown or unparsable on either side → no check. compareRegistration moves to install.ts, exported. config.auto_activate_types warns on an effective empty list. hm status appends 'upgrade: run hm install' on an older install and exposes version {running, manifest, installed}; exit code unchanged." -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

### Task 17: Docs, CHANGELOG, upgrade note, spec, version bump (0.6.0-rc.4)

**Files:**
- Modify: `README.md:10,65,70-71,87` (version banner / install URLs), `:186` (ledger `prompt` row), `:198` (signals list — two bullets appended), `:205` (evidence formula), `:228-230` (validation V1–V14), `:236` (consolidation TTL clause), `:258` (human edits), `:285,287,290` (auto tier), `:300` (`autonomy_level`), `:307,311` (before_model / before_tool detail), `:338,341,353,358` (configuration table — four rows inserted after these lines), `:377,382,406,413` (CLI table rows for `doctor`, `status`, `dream`, `eval:replay`), `:431,436` (troubleshooting rows), `:450` (debug-line sentence)
- Modify: `README.ko.md:10,65,70-71,87,186,198,205,228-230,236,258,285,287,290,300,307,311,341,344,354,358,377,382,406,413,431,436,450` (the Korean mirror; its configuration table is ordered differently, hence 341 / 344 / 354 / 358)
- Modify: `CHANGELOG.md:5` (new `## 0.6.0-rc.4 — unreleased` block inserted above the rc.3 block)
- Modify: `docs/redesign/upgrade-from-0.5.md:18` (new section inserted above `## Upgrading from 0.6.0-rc.2 to 0.6.0-rc.3`), `:41-42` (tarball URL), `:116-121` (known gaps)
- Modify: `docs/redesign/spec-v0.6.md:237` (§5.1), `:247` (§5.3), `:292` (§5.6), `:307` (§5.8 (2) and (4)), `:322` (§6.1), `:337` (§6.2 step 7), `:358` (§6.5), `:366` (§7.1), `:402` (§7.4 — a paragraph appended after it), `:532` (§11 `| 메모리 |` row — this task is its sole owner; `:525` is Task 13's revision and is only verified here)
- Modify: `docs/setup-new-machine.ko.md:1,24-25,117` (rc.3 → rc.4, the precedent of commit 861152a finding 16)
- Modify: `package.json:3`, `package-lock.json:3,9` (`"version": "0.6.0-rc.4"`)
- Test: `test/docs-cli-reference.test.ts` (unchanged — the guard: README ↔ registry parity, CHANGELOG `## <pkg.version>`, upgrade-note flags inside backticked `hm …` spans), `test/cli-registry.test.ts`
- Not touched: the README CLI rows of `memory:list` / `memory:stats` (Task 14), `memory:edit` (Task 13), `memory:why` (Task 12) — verified by grep in Step 1, never rewritten (G4); `src/db/README.md` (no schema change).

Line numbers are from HEAD `05de1a2`; an earlier task may have moved them; locate every edit by the quoted text. Three things move README lines before or during this task: Task 13's `memory:edit` CLI-table row (after the `hm memory:enforce` row at README.md:396 / README.ko.md:396 — +1 for every line below it; Tasks 12 and 14 only extend existing rows), Step 3's two bullets after :198 (+2 below), and Step 6's four configuration rows after :338 / :341 / :353 / :358 (+4 below the table, progressively inside it). Every other README edit of this task replaces text inside one existing line (each paragraph is one line) and moves nothing. So by Step 4 the autonomy-section lines are HEAD + 2 (`:258` → `:260`, `:285` → `:287`, `:300` → `:302`); by Step 7 the CLI-table lines above :396 are HEAD + 6 (`:377` → `:383`, `:382` → `:388`) and everything below :396 is HEAD + 7 (`:406` → `:413`, `:413` → `:420`, `:431` → `:438`, `:436` → `:443`, `:450` → `:457`) — Step 7 inserts its troubleshooting row LAST so these hold for all its other edits; README.ko.md shifts the same way as Step 8 makes the mirrored insertions.

**Interfaces:**
- Consumes: Task 1 (`before_tool.advise_repeat_hours` 4, `before_model.min_term_matches` 2, `extraction.auto_activate_types` = all five, `TtlConfig` / `DEFAULT_TTL` 30 / 30 / 7 / 7 / 14 / 90, `pickEnumList`: unknown names dropped, `[]` allowed, all-unknown → default); Task 3 (`TierReason` `"type_disabled"`, `replacement:left_candidate(type_disabled)`); Task 4 (`DreamReport.staledUnused`, `hm dream` line `staled unused: N`, reason `ttl_expired (never fired, single episode)`); Task 5 (`FailureSignatureEntry.transient`, `EpisodeFlags.transient_retry`, rejection `transient_retry`, renderer suffix `(transient retry: same command, nothing changed between)`); Task 6 (`detectPermissionGrant` with the amended lexicon — `써도|해도|사용해도 (돼|됨|된다|됩니다|괜찮)` (suffix required), `허락|허용(해|했|함|됨)`, negations incl. `않` and a standalone `안`, a sentence ending in `?` is never a grant — `EpisodeFlags.grant`, `PromptLine.grant`, relabel `permission_grant`, a grant-only turn `no_signal`); Task 7 (`EXTRACTOR_VERSION` `"2026.12.v3"`, `CONTEXT_FIELD_CHARS` 500, the four prompt rules); Task 8 (V13 after V14; exempt: facts citing an explicit remember request and import episodes; the prompt leg counts under the correction OR the remember flag; rejection / relabel `signature_unsupported`; exports `signatureSupported`, `SignatureEvidence`, `EvidenceToolLine`, `collectSignatureEvidence` from `src/dream/extract/validate.ts`); Task 9 (`TailState.recentFires`, suppression `recently_fired`; a derived rule of a row cooled in the same call is withheld with the same kind; manual rules, human rows and `soft_deny` / `confirm` / `deny` rows are never cooled; an unparsable `fired` `ts` never cools); Task 11 (`low_coverage`, `BeforeModelResult.diagnostics` → `result.detail.activated` / `near_misses`, `HM_PROMPT_LATENCY_BUDGET_MS`); Task 12 (`hm memory:why --prompt`, its README rows; a missing / unreadable `active.v1.json` or `lexical.v1.json` → built from the database, text line `lexical from database`; the staleness note `snapshot predates the database`); Task 13 (`hm memory:edit <id> --signature <spec> [--scope <glob>] [--triggers <a,b>]`; active rows only — `candidate` → exit 1 `memory <id8> is candidate: promote it first` + hint `hm memory:promote <id>`, `stale` → `… is stale: restore it first` + hint `hm memory:restore <id>`, `superseded` / `rejected` → `… is <status> and cannot be edited`; unknown id → the shared `no memory with id <id>` (exit 1); missing `--signature` exit 2; `relevant_tools` kept when it already covers the new tool's families, else replaced by `toolGlobFamilies(compiled.tool)`; its README rows carry "active rows only (promote / restore first)"; its revision of the `spec-v0.6.md:525` sentence — verified here, not redone); Task 14 (`hm memory:list --never-fired` / `--signature-unsupported` rows — the audit is `hasUnsupportedSignature` over V13's `signatureSupported`, excerpts clipped at 240 characters of a summarized `tool_ok` command / 500 of a failure / resolving line (`SUMMARY_LINE_CHARS`, `PROVENANCE_EXCERPT_MAX_CHARS`), rows without an evidence excerpt skipped and counted: text `skipped N rows without an evidence excerpt`, JSON `skipped_without_evidence`; `memory:stats` line `never fired (before_tool rows): N`, JSON `never_fired`); Task 15 (`AUTO_MEMORY_ACTIVATE_TYPES`; the default is judged on the pre-existing `config.json` (or no file) and requires `memory/MEMORY.md` itself; a fresh install without auto-memory writes all five explicitly; the install `config` line suffix `extraction.auto_activate_types defaulted to pitfall, policy, workflow (auto-memory detected)`); Task 16 (`compareSemver`, doctor check `install.version` with summary `installed ${installed}, running ${running}: run \`hm install --host ${host}\``, the "ahead of this build" variant, `pendingInstallChanges` lines `autonomy_level standard → full` / `extraction.auto_activate_types → ["pitfall","policy","workflow"] (auto-memory detected)` / `schema v${userVersion} → v${TARGET_USER_VERSION}` / `hook registration differs (${n} events)`, check `config.auto_activate_types`, status suffix ` | upgrade: run hm install`, status `--json` `version: { running, manifest, installed }`).
- Produces: `package.json` `"version": "0.6.0-rc.4"` (what `hm --version`, `hm doctor`'s `running 0.6.0-rc.4` and `test/docs-cli-reference.test.ts` read — Task 18 depends on it); `CHANGELOG.md` heading `## 0.6.0-rc.4 — unreleased`; `docs/redesign/upgrade-from-0.5.md` section `## Upgrading from 0.6.0-rc.3 to 0.6.0-rc.4`; the README / README.ko / spec texts below. No code, no types.

Stated choices (not open questions): the rc.3 CHANGELOG heading stays `## 0.6.0-rc.3 — unreleased` (rc.3 is PR #3, unmerged; whichever ships first dates its heading at release — the release step's job, not this task's); `docs/setup-new-machine.ko.md` moves to rc.4 because the rc.3 release commits moved it to rc.3; the README `eval:replay` rows said `s01–s12` while thirteen scenarios existed — they now say `s01–s16`; ownership follows G4 — the `memory:list` / `memory:stats` rows are Task 14's, `memory:edit` Task 13's, `memory:why` Task 12's (Step 1 greps them, nothing here rewrites them), the spec `:532` row is this task's alone and the `:525` sentence Task 13's; the amended design texts (§1.2 exemptions and V13-after-V14, §1.3 active-only + `relevant_tools`, §1.4 derived rules withheld, §2 lexicon + `?` + `no_signal`, §3.5 database fallback, §4.2 pre-existing file + `MEMORY.md` itself, §6.2 V13's predicate + skipped rows) are copied into every place that states the rule, in both languages; the Korean mirror is checked by the identifier-parity loop of Step 8, not by translation review; all edits are one commit, mirroring `d3f8314` (`docs(release): …; version bump`).

- [ ] **Step 1: Verify the CLI-table rows Tasks 12–14 own are present in both READMEs (verify only — G4)**

Run:
```bash
cd C:/Users/choey/harness-memory-repo
grep -c '^| `hm memory:edit ' README.md README.ko.md
grep -n '^| `hm memory:enforce \|^| `hm memory:edit \|^| `hm memory:history ' README.md README.ko.md
for f in README.md README.ko.md; do grep '^| `hm memory:edit ' "$f" | grep -c -- '--scope'; grep '^| `hm memory:edit ' "$f" | grep -c -- '--triggers'; grep '^| `hm memory:edit ' "$f" | grep -c 'promote'; done
grep '^| `hm memory:edit ' README.md | grep -c 'active rows only'
grep '^| `hm memory:why ' README.md README.ko.md | grep -c -- '--prompt'
grep '^| `hm memory:list ' README.md README.ko.md | grep -c -- '--never-fired'
grep '^| `hm memory:list ' README.md README.ko.md | grep -c -- '--signature-unsupported'
grep '^| `hm memory:stats ' README.md | grep -c 'never fired'
grep '^| `hm memory:stats ' README.ko.md | grep -c -- '--never-fired'
```
Expected: line 1 prints `README.md:1` and `README.ko.md:1`; line 2 prints three consecutive line numbers per file in the order `enforce`, `edit`, `history` (the registry position); the loop prints `1 1 1` per file (the `memory:edit` row names `--scope`, `--triggers` and the `promote` hint — Task 13's "active rows only (promote / restore first)"); the remaining six commands print `1`, `2`, `2`, `2`, `1`, `1` (the `memory:why` row carries `--prompt`, the `memory:list` row both new flags, the `memory:stats` row the never-fired count — Korean rows carry the Latin tokens, hence `--never-fired` there). Any `0`: stop and report which task's row (12 / 13 / 14) is incomplete; do not add or rewrite the row here.

- [ ] **Step 2: README.md — version banner and install URLs rc.3 → rc.4**

Replace, in `README.md`:
- `:10` `> **0.6.0-rc.3 — Claude Code only.**` → `> **0.6.0-rc.4 — Claude Code only.**`
- `:65` `0.6.0-rc.3 is not on npm yet:` → `0.6.0-rc.4 is not on npm yet:`
- `:70` `npm install -g https://github.com/smc2315/harness-memory/releases/download/v0.6.0-rc.3/harness-memory-0.6.0-rc.3.tgz` → `npm install -g https://github.com/smc2315/harness-memory/releases/download/v0.6.0-rc.4/harness-memory-0.6.0-rc.4.tgz`
- `:71` `hm --version                        # 0.6.0-rc.3` → `hm --version                        # 0.6.0-rc.4`
- `:87` `harness-memory 0.6.0-rc.3 installed for Claude Code` → `harness-memory 0.6.0-rc.4 installed for Claude Code`

Expected: `grep -n "0\.6\.0-rc\.3" README.md` prints exactly two lines, both historical references that stay: `:285` (`… or, since 0.6.0-rc.3, born from a decision-only episode …`) and `:294` (`Since 0.6.0-rc.3 those two sessions are …`). No banner, no install line, no version comment.

- [ ] **Step 3: README.md — "How memory is captured and saved" claims that rc.4 changes**

Edit `README.md` (exact replacements; the surrounding text stays):

1. `:186` ledger table row `| \`prompt\` | \`prompt\` | \`text\` (4,000 chars), \`correction\`, \`remember\` |` → `| \`prompt\` | \`prompt\` | \`text\` (4,000 chars), \`correction\`, \`remember\`, \`grant\` |`
2. After `:198` (the `**decision marker**` bullet) append two bullets:

```markdown
- **permission grant** — a grant verb form in the prompt (`is allowed to`, `you can use`, `ok to`, `go ahead and`, `feel free to`; `써도 돼`, `해도 됨`, `사용해도 됩니다`, `허락`, `허용` — the Korean cues need their verb suffix (`돼`, `됨`, `된다`, `됩니다`, `괜찮`; `허락해 / 했 / 함 / 됨`), so `사용해도 안 돼` is no cue) with no negation earlier in the same sentence (`not`, `never`, `don't`, `without`, `no longer`, `않`, a standalone `안`, `없이`, `금지`, `불가`, `말 것`, `지 마`); a sentence ending in `?` is a question, not a grant; `말고` ("instead of") is a correction cue, not a negation, and the bare adjective `allowed` does not count. The flag weighs nothing by itself (a grant-only turn is `no_signal`); when the episode is extracted for other reasons, its `pitfall` / `policy` facts that carry no prohibition cue are born `policy` / `convention` at `advise` (relabel `permission_grant`), never a pitfall at `soft_deny`; a fact stating a prohibition in the same turn keeps its type.
- **transient retry** — a `tool_ok` that resolves a `tool_fail` of the same turn with the identical command (whitespace-normalized; neither clipped at 500 chars) and no other `tool_ok` / `tool_fail` between them. It weighs 0 and is never a lesson: `npm test` → `pnpm test` is a resolution, `npm test` → `npm test` a retry.
```

3. `:205` formula line: `(resolution 2 | unresolved failure 1 per failure)` → `(resolution 2 | unresolved failure 1 | transient retry 0 per failure)`
4. `:228` heading `### 4. Validation — V1 to V12` → `### 4. Validation — V1 to V14`
5. `:230`: insert, immediately before the sentence `A run that is not JSON, has more than 8 facts …`, the two sentences:

```markdown
A `failure_resolution` / `pitfall` fact whose cited failures are all transient retries is rejected (`transient_retry`, V14). A `create` / `propose_supersede` signature must then also match at least one of the fact's mistaken lines — a `tool_fail` line its tool covers, a tool line of the corrected turn (union mode), a cited `tool_ok` that resolved nothing (outside union mode) or, when the turn carries the correction or the remember flag and the fact cites the prompt, the user's own words — otherwise it is dropped as a V10 failure is, and a `before_tool`-only fact is rejected (`signature_unsupported`); facts citing an explicit remember request and facts of an import episode are exempt (V13, which runs after V14).
```

6. `:236`: `TTL expiry (correction/failure-derived rows get a \`revalidate\` proposal first)` → `TTL expiry (correction/failure-derived rows get a \`revalidate\` proposal first — except, under \`full\`, a row that never fired and rests on a single episode, which goes \`stale\` directly; the \`hm dream\` line shows \`staled unused: N\`)`

Expected: `grep -n "V1 to V14\|transient retry 0\|staled unused\|permission grant" README.md` prints four lines.

- [ ] **Step 4: README.md — authority model (allow-list, TTL keys, cooldown cost, level-dependent expiry, version check)**

Edit `README.md` (on disk HEAD + 2 after Step 3):

1. `:258`: `and *any* human edit (\`memory:enforce\`, scope changes)` → `and *any* human edit (\`memory:enforce\`, \`memory:edit\`, scope changes)`
2. `:285`: after the sentence ending `so the backlog drains by itself.` insert, in the same line:

```markdown
`extraction.auto_activate_types` (default: all five types) names the types the automatic path may activate at all, under every level: a row of a type not on the list stays `candidate` (`type_disabled`) — no `activate_*` proposal is opened for it and `shadow` writes no audit row — and a replacement row of such a type still supersedes its target without being activated. With Claude Code's auto memory on, the recommended list is `["pitfall", "policy", "workflow"]` — harness-memory keeps the enforcing and procedural rows, `MEMORY.md` keeps the decisions and architecture notes you already read — and `hm install --host claude` writes it when the `config.json` it finds lacks the key (or no file exists yet) and the project's auto-memory index file (`~/.claude/projects/<slug>/memory/MEMORY.md` itself, not merely the directory) exists; an explicit value is never overridden, and a fresh install without auto-memory writes the full default like every other key.
```

3. `:287`: `The row gets \`ttl_expires_at = now + 30 d\` for correction / failure-resolution knowledge (7 d for conventions)` → `The row gets \`ttl_expires_at = now + ttl.correction_days\` (30) for correction / failure-resolution knowledge (\`ttl.convention_days\` = 7 for conventions)`
4. `:290`: replace the two sentences `The cost side is the TTL, the 0.65 trust multiplier at first activation, the 2-session rule for demotion, V10 specificity, the override downgrade and the daily cap. Reinforcement never shrinks a TTL (\`ttl = max(existing, now + max(7·2^validations, base))\`, capped at 90 d); a fired memory is extended by 14 d. A \`task\`-horizon row keeps its 7-day ceiling through both.` with:

```markdown
The cost side is the TTL, the 0.65 trust multiplier at first activation, the 2-session rule for demotion, V10 specificity, the override downgrade, the daily cap and, for an auto `advise` row, the delivery cooldown (`before_tool.advise_repeat_hours`, default 4 h: the row fires at most once per window per session). Reinforcement never shrinks a TTL (`ttl = max(existing, now + max(ttl.convention_days · 2^validations, base))`, capped at `ttl.max_days` = 90) — since 0.6.0-rc.4 `base` is the TTL the row would get at activation (`ttl.knowledge_days` = 30 for `decision` / `architecture_constraint`, `ttl.correction_days` = 30 for correction / failure-resolution rules, `ttl.convention_days` = 7 otherwise), so a reinforced knowledge row is extended to at least 30 days from the reinforce; a fired memory is extended by `ttl.fire_extension_days` = 14. A `task`-horizon row keeps its `ttl.task_days` = 7 ceiling through both.
```

5. `:300`: after the sentence ending `by the two-session rule otherwise.` insert, in the same line:

```markdown
Under `full` an auto `correction` / `failure_resolution` row that never fired and rests on a single episode goes `stale` at its TTL (`status_reason ttl_expired`, so a later reinforce can revive it; `hm dream` prints `staled unused: N`, `hm memory:history <id>` shows the transition) instead of opening a 30-day `revalidate` proposal nobody reads; every other row keeps the `revalidate` grace, and `standard` / `shadow` / `off` keep it for every row. `hm memory:list --never-fired` deliberately shows a different set — live rows with a `before_tool` trigger that never fired.
```

and after the sentence ending `and prints it.` (the rc.1 → rc.2 flip) insert, in the same line:

```markdown
`hm doctor` (`install.version`) warns when the installed version is older than the running package and lists what the re-run would change (`autonomy_level standard → full`, the `extraction.auto_activate_types` default, pending migrations, hook paths); `hm status` appends `| upgrade: run hm install` until then.
```

Expected: `grep -c "auto_activate_types" README.md` prints `2` (the `decideTier` paragraph and the `autonomy_level` paragraph — both insertions of edit 5 land on the one `autonomy_level` line; the configuration row and the troubleshooting row come in Steps 6–7); `grep -n "staled unused" README.md` prints two lines (on disk :238 / :302).

- [ ] **Step 5: README.md — "What gets injected, when" (coverage gate, cooldown mechanics, `memory:why --prompt`)**

Edit `README.md` (on disk :309 / :313):

1. `:307` (`before_model` row): `**and** BM25 over summary / details / aliases ≥ \`before_model.min_score\`` → `**and** BM25 over summary / details / aliases ≥ \`before_model.min_score\` with at least \`before_model.min_term_matches\` (2) distinct query stems matched — stop words and short prefixes (\`do\` → \`docs\`) do not count, an \`aliases\` hit always passes, a 1–2-stem prompt needs an exact or alias match (a rejected hit is suppressed as \`low_coverage\`)`
2. `:311`: append to the paragraph (after `… prints every activation and suppression reason.`):

```markdown
An auto row at `advise` that already fired in this session within the last `before_tool.advise_repeat_hours` (4) hours is suppressed as `recently_fired` instead of firing again — nothing is appended, so `fire_count` and the TTL extension come from the first fire of each window; a policy rule derived from a row cooled in the same call is withheld with it, while `soft_deny` / `confirm` / `deny` rows, human rows and manual policy rules are never cooled, and the window is bounded by the 256 KiB ledger tail the hook reads. `hm memory:why --prompt "<text>"` runs the `before_model` selection the same way offline (from the snapshot files, or from the database when they are missing or unreadable — it says which) and prints the injected items (source, score, matched query terms), every suppression by kind (`retrieval_miss`, `low_coverage`, `scope_mismatch`, …), the prompt's path tokens and content stems.
```

Expected: `grep -n "recently_fired\|low_coverage" README.md` prints three lines — the `before_model` row (on disk :309), the `before_tool` paragraph (:313) and the `memory:why` CLI row Task 12 wrote (it names `low_coverage` among the suppression kinds).

- [ ] **Step 6: README.md — configuration table (four new rows)**

Insert these rows into the table at `README.md:332-359` (pipes inside backticks need no escaping; one row per line):

after `:338` (`before_tool.auto_escalation.enabled` / `sessions`):
```markdown
| `before_tool.advise_repeat_hours` | 4 | an auto `advise` row fires at most once per this many hours per session (`recently_fired`); `0` disables the cooldown; `soft_deny` / `confirm` / `deny` rows, human rows and manual policy rules are never cooled, while a policy rule derived from a cooled row is withheld with it |
```
after `:341` (`before_model.min_score`):
```markdown
| `before_model.min_term_matches` | 2 | distinct query stems a lexical hit must match on a prompt of ≥ 3 content stems (an `aliases` hit always passes; a 1–2-stem prompt needs an exact or alias match); `0` disables the coverage gate |
```
after `:353` (`extraction.max_auto_activations_per_day` / `_per_episode`):
```markdown
| `extraction.auto_activate_types` | all five types | the types the automatic path may activate (`pitfall`, `workflow`, `policy`, `architecture_constraint`, `decision`); other types stay candidates (`type_disabled`) under every level. Unknown names are dropped, `[]` activates nothing, a list of only unknown names falls back to the default (`hm doctor` warns when the effective list is empty). Recommended with Claude Code auto memory: `["pitfall", "policy", "workflow"]` — `hm install` writes it when the `config.json` it finds lacks the key (or there is none yet) and the project's `memory/MEMORY.md` exists; a fresh install without auto-memory writes all five explicitly |
```
after `:358` (`retention.*`):
```markdown
| `ttl.knowledge_days` / `correction_days` / `convention_days` / `task_days` / `fire_extension_days` / `max_days` | 30 / 30 / 7 / 7 / 14 / 90 | TTL days for auto rows: `decision` / `architecture_constraint`, correction / failure-resolution rules, conventions (also the base of the reinforce doubling ladder), `task`-horizon rows, the extension per fire, the ceiling (clamped to at least every base); minimum 1 each |
```

Expected: `grep -c '^| `' README.md` prints `125` — HEAD's 120 plus Task 13's `memory:edit` row (121 when this task started) plus these four.

- [ ] **Step 7: README.md — CLI table rows, the `:436` cell, the debug-line sentence, then the troubleshooting row**

Single-file bundle (one table and one paragraph; the Expected greps check it as a whole). HEAD numbers; on disk HEAD + 6 above :396 and HEAD + 7 below (the line-number note above); locate by text. The `memory:stats` row (`:400`) is Task 14's and was verified in Step 1 — do not touch it. Edit in this order:

1. `hm doctor` row (`:377`): append before the closing ` |`: ` \`install.version\` compares the installed version (manifest / \`meta.installed_version\`) with the running package and, when older, warns and lists what \`hm install\` would change.`
2. `hm status` row (`:382`): append before the closing ` |`: ` Appends \` \| upgrade: run hm install\` when the installed version is older than the running package; \`--json\` carries \`version: {running, manifest, installed}\`.` (the `\|` keeps the table intact)
3. `hm dream` row (`:406`): `… merge proposals, embedding backfill, GC).` → `… merge proposals, embedding backfill, GC); under \`full\` it prints \`staled unused: N\` when never-fired single-episode correction rows went stale at their TTL.`
4. `hm eval:replay` row (`:413`): `Replay the recorded ledger fixtures s01–s12` → `Replay the recorded ledger fixtures s01–s16`
5. Row `Memories fire too often / wrong memory` (`:436`): replace its second cell with: `\`hm memory:why --tool bash --target "<command>"\` explains every suppression (\`recently_fired\` = the advise cooldown); \`hm memory:list --signature-unsupported\` lists stored signatures that match none of the row's own cited lines (V13's check over the stored excerpts; report only), \`hm memory:edit <id> --signature <spec>\` narrows one (active rows only; the row becomes \`human\`), \`hm memory:enforce <id> advise\` lowers a row, \`hm memory:demote <id>\` retires it; an auto row overridden three times downgrades itself. For \`before_model\`, \`hm memory:why --prompt "<text>"\` shows the lexical gates (\`low_coverage\`).`
6. `:450`: replace `\`HARNESS_MEMORY_DEBUG=1\` (or \`log.debug: true\`) adds a JSON line with the full detail (activated ids, suppression kinds, rule hits).` with:

```markdown
`HARNESS_MEMORY_DEBUG=1` (or `log.debug: true`) adds a JSON line per call with the hook's detail: for `prompt`, `activated` (id, source `lexical` / `dense` / `both` / `baseline`, score, lexical raw and normalized scores, matched query terms) and the top three `near_misses` below the gates (id, suppression kind, normalized score, matched terms) next to every suppression with its kind; for `pre-tool`, every suppression with its kind (`signature_mismatch`, `already_fired`, `recently_fired`, …). The summary line itself carries counts, not ids.
```

7. Last — troubleshooting table: insert after the `install.node FAIL` row (`:431`, on disk :438; everything below it is HEAD + 8 from here on):

```markdown
| `install.version WARN` in `hm doctor`, `\| upgrade: run hm install` in `hm status` | The install manifest / `meta.installed_version` is older than the running package; the WARN's detail lines list what `hm install --host claude` would change (`autonomy_level standard → full`, the `extraction.auto_activate_types` default, pending migrations, hook paths). Run it with Claude Code closed. `… the recorded hooks and schema are ahead of this build` means a downgraded package: reinstall the newer one, or re-run `hm install`. |
```

Expected: `grep -n "near_misses\|install.version WARN\|s01–s16" README.md` prints three lines; `grep -c "auto_activate_types" README.md` prints `4` (the two paragraphs of Step 4, the configuration row of Step 6, the troubleshooting row); `grep -c '^| `' README.md` prints `126`.

- [ ] **Step 8: README.ko.md — mirror every edit of Steps 2–7 in Korean**

Single-file bundle: one mirrored file whose checkable result is the parity loop below. Same HEAD positions; the Korean file shifts as README.md did (the line-number note above; insert the troubleshooting row last), so locate by text. Version strings (`:10`, `:65`, `:70`, `:71`, `:87`) are byte-identical replacements of `0.6.0-rc.3` → `0.6.0-rc.4`. Fixed Korean texts:

- `:186`: `| \`prompt\` | \`prompt\` | \`text\`(4,000자), \`correction\`, \`remember\`, \`grant\` |`
- `:205`: `(실패마다 resolution 2 | 미해결 failure 1 | 일시적 재시도 0)`
- `:228`: `### 4. 검증 — V1에서 V14까지`
- `:236`: `TTL 만료(교정/실패 유래 행은 먼저 \`revalidate\` 제안을 받는다)` → `TTL 만료(교정/실패 유래 행은 먼저 \`revalidate\` 제안을 받는다 — 단 \`full\`에서 한 번도 발화하지 않았고 에피소드 하나에 기댄 행은 바로 \`stale\`이 된다; \`hm dream\` 줄이 \`staled unused: N\`을 보인다)`
- `:258`: `사람 편집(\`memory:enforce\`, scope 변경)` → `사람 편집(\`memory:enforce\`, \`memory:edit\`, scope 변경)`
- `:287`: `\`ttl_expires_at = now + 30 d\`(관습은 7 d)` → `\`ttl_expires_at = now + ttl.correction_days\`(30)(관습은 \`ttl.convention_days\` = 7)`
- `:290`: replace from `비용 쪽은 TTL,` through `7 d 상한을 유지한다.` with: `비용 쪽은 TTL, 첫 활성화의 신뢰 배수 0.65, 강등에만 적용되는 2-세션 규칙, V10 구체성, override 강등, 일일 캡, 그리고 auto \`advise\` 행의 전달 쿨다운(\`before_tool.advise_repeat_hours\`, 기본 4 h: 행은 세션당 창마다 한 번만 발화한다)이다. 강화는 TTL을 줄이지 않는다(\`ttl = max(기존, now + max(ttl.convention_days · 2^validations, base))\`, 상한 \`ttl.max_days\` = 90) — 0.6.0-rc.4부터 \`base\`는 행이 활성화 때 받을 TTL(\`decision\` / \`architecture_constraint\`는 \`ttl.knowledge_days\` = 30, 교정 / 실패→해결 규칙은 \`ttl.correction_days\` = 30, 그 외는 \`ttl.convention_days\` = 7)이라 강화된 지식 행은 강화 시점부터 최소 30일로 연장된다; 발화한 메모리는 \`ttl.fire_extension_days\` = 14 d 연장된다. \`task\` horizon 행은 둘 다에서 \`ttl.task_days\` = 7 d 상한을 유지한다.`
- `:307`: `BM25 ≥ \`before_model.min_score\`일 때` → `BM25 ≥ \`before_model.min_score\`이고 서로 다른 질의 어간이 \`before_model.min_term_matches\`(2)개 이상 맞을 때(불용어와 짧은 접두어 — \`do\` → \`docs\` — 는 세지 않는다; \`aliases\` 일치는 항상 통과; 어간 1–2개인 프롬프트는 정확 일치 또는 alias 일치만; 탈락한 일치는 \`low_coverage\`로 억제된다)`
- configuration table — insert after `:341` (`before_tool.auto_escalation`), `:344` (`before_model.min_score`), `:354` (`extraction.max_auto_activations_per_day`), `:358` (`retention.*`):

```markdown
| `before_tool.advise_repeat_hours` | 4 | auto `advise` 행은 세션당 이 시간(h)마다 한 번만 발화한다(`recently_fired`); `0`이면 쿨다운 끔; `soft_deny` / `confirm` / `deny` 행, human 행, 수동 정책 규칙은 쿨다운하지 않고, 쿨다운된 행에서 파생된 정책 규칙은 함께 보류된다 |
| `before_model.min_term_matches` | 2 | 내용 어간이 3개 이상인 프롬프트에서 lexical 일치 행이 맞춰야 하는 서로 다른 질의 어간의 수(`aliases` 일치는 항상 통과; 어간 1–2개인 프롬프트는 정확 일치 또는 alias 일치만); `0`이면 커버리지 게이트 끔 |
| `extraction.auto_activate_types` | 다섯 타입 전부 | 자동 경로가 활성화할 수 있는 타입(`pitfall`, `workflow`, `policy`, `architecture_constraint`, `decision`); 목록에 없는 타입은 어느 레벨에서든 후보로 남는다(`type_disabled`). 모르는 이름은 버리고, `[]`는 아무것도 활성화하지 않으며, 모르는 이름뿐인 목록은 기본값으로 돌아간다(유효 목록이 비면 `hm doctor`가 경고). Claude Code auto memory를 쓰면 권장값은 `["pitfall", "policy", "workflow"]` — 실행 전의 `config.json`에 키가 없고(또는 파일이 아직 없고) 프로젝트의 `memory/MEMORY.md`가 있으면 `hm install`이 써 넣는다; auto-memory가 없는 새 설치는 다섯 타입 전부를 명시적으로 쓴다 |
| `ttl.knowledge_days` / `correction_days` / `convention_days` / `task_days` / `fire_extension_days` / `max_days` | 30 / 30 / 7 / 7 / 14 / 90 | auto 행의 TTL 일수: `decision` / `architecture_constraint`, 교정 / 실패→해결 규칙, 관습(강화 배가 사다리의 밑수이기도 하다), `task` horizon 행, 발화당 연장, 상한(모든 밑수 이상으로 보정); 각각 최소 1 |
```

- CLI rows: `hm doctor` (`:377`) append before the closing ` |`: ` \`install.version\`은 설치된 버전(manifest / \`meta.installed_version\`)을 실행 중인 패키지와 비교해, 더 오래됐으면 경고하고 \`hm install\`이 바꿀 것을 나열한다.`; `hm status` (`:382`) append: ` 설치된 버전이 실행 중인 패키지보다 오래됐으면 \` \| upgrade: run hm install\`을 덧붙인다; \`--json\`에는 \`version: {running, manifest, installed}\`가 실린다.`; `hm dream` (`:406`): `… 임베딩 백필, GC).` → `… 임베딩 백필, GC); \`full\`에서 한 번도 발화하지 않은 단일 에피소드 교정 행이 TTL에서 stale이 되면 \`staled unused: N\`을 출력한다.`; `hm eval:replay` (`:413`): `s01–s12` → `s01–s16`.
- `:436` row `| 메모리가 너무 자주 / 엉뚱하게 발화 | … |`, second cell: `\`hm memory:why --tool bash --target "<command>"\`가 모든 억제를 설명한다(\`recently_fired\` = advise 쿨다운); \`hm memory:list --signature-unsupported\`는 행 자신의 인용 줄 어디에도 맞지 않는 저장된 시그니처를 나열하고(저장된 발췌에 대한 V13의 검사; 보고만), \`hm memory:edit <id> --signature <spec>\`가 하나를 좁히며(active 행만; 행은 \`human\`이 된다), \`hm memory:enforce <id> advise\`가 행을 낮추고, \`hm memory:demote <id>\`가 은퇴시킨다; 세 번 override된 auto 행은 스스로 강등된다. \`before_model\`은 \`hm memory:why --prompt "<text>"\`가 lexical 게이트(\`low_coverage\`)를 보여 준다.`
- `:450`: replace `\`HARNESS_MEMORY_DEBUG=1\`(또는 \`log.debug: true\`)은 전체 상세(활성화된 id, 억제 종류, 규칙 일치)를 담은 JSON 줄을 추가한다.` with: `\`HARNESS_MEMORY_DEBUG=1\`(또는 \`log.debug: true\`)은 호출마다 훅의 상세를 담은 JSON 줄을 추가한다: \`prompt\`에는 \`activated\`(id, 소스 \`lexical\` / \`dense\` / \`both\` / \`baseline\`, 점수, lexical 원점수·정규화 점수, 일치한 질의 어간)와 게이트 아래 상위 세 건의 \`near_misses\`(id, 억제 종류, 정규화 점수, 일치 어간)가 모든 억제와 그 종류 옆에 실리고, \`pre-tool\`에는 억제 항목과 그 종류(\`signature_mismatch\`, \`already_fired\`, \`recently_fired\`, …)가 실린다. 요약 줄 자체는 id가 아니라 개수를 담는다.`
- troubleshooting, last, after `:431` (`| \`install.node FAIL\` / \`install.hook_script FAIL\` | …`):

```markdown
| `hm doctor`의 `install.version WARN`, `hm status`의 `\| upgrade: run hm install` | install-manifest / `meta.installed_version`이 실행 중인 패키지보다 오래됐다; WARN의 상세 줄이 `hm install --host claude`가 바꿀 것(`autonomy_level standard → full`, `extraction.auto_activate_types` 기본값, 대기 중인 마이그레이션, 훅 경로)을 나열한다. Claude Code를 닫고 실행한다. `… the recorded hooks and schema are ahead of this build`는 다운그레이드된 패키지다: 새 쪽을 다시 설치하거나 `hm install`을 다시 실행한다. |
```

The remaining five edits are the Korean rendering of the English text of Steps 3–5, inserted at the mirrored place; keep every identifier, key name, number, quoted CLI string and CLI output (`staled unused: N`, `| upgrade: run hm install`) exactly as in the English text:
- `:198`: the two bullets (`**permission grant(권한 허용)**`, `**transient retry(일시적 재시도)**`) after the `**decision marker(결정 마커)**` bullet;
- `:230`: the two V14 / V13 sentences immediately before `JSON이 아니거나, fact가 8개를 넘거나, …`;
- `:285`: the allow-list sentences after the sentence ending `— 밀린 것은 스스로 소진된다.`;
- `:300`: the never-fired-expiry sentences after the sentence ending `그 외에는 2세션 규칙으로 \`supersede\` 제안을 해결한다.`, and the `hm doctor` / `hm status` sentence after the sentence ending `그 값 하나를 \`full\`로 고쳐 쓰고 출력에 알린다.`;
- `:311`: the cooldown and `memory:why --prompt` sentences after `… 모든 활성화와 억제 이유를 출력한다.`

Expected: `grep -n "0\.6\.0-rc\.3" README.ko.md` prints exactly two lines — the `decideTier` paragraph (`— 0.6.0-rc.3부터 — decision 전용 에피소드에서 태어난 …`, HEAD :285) and the proposal-kinds paragraph (`0.6.0-rc.3부터 이 두 세션은 …`, HEAD :294). `grep -c "auto_activate_types" README.ko.md` prints `4`; `grep -n "near_misses\|s01–s16\|install.version WARN" README.ko.md` prints three lines; `grep -c '^| `' README.ko.md` prints `126`. Parity: `for w in recently_fired low_coverage type_disabled "staled unused" signature_unsupported transient_retry permission_grant ttl.correction_days V13 V14 memory:edit; do grep -c "$w" README.md README.ko.md; done` prints an equal count for both files on every word.

- [ ] **Step 9: Run the docs guard (still at version rc.3 — the guard must stay green at every point)**

Run: `npx vitest run test/docs-cli-reference.test.ts test/cli-registry.test.ts`
Expected: PASS (every registered command in both CLI tables in registry order; no unknown `--flag` in the READMEs or in backticked `hm …` spans of the upgrade note; `## 0.6.0-rc.3` still present in the CHANGELOG).

- [ ] **Step 10: CHANGELOG.md — the 0.6.0-rc.4 block**

Insert at `CHANGELOG.md:5`, above `## 0.6.0-rc.3 — unreleased`, exactly the block below. The rc.3 heading and block stay byte-for-byte as they are: rc.3 is PR #3, unmerged, and whichever release ships first dates its heading at release time.

```markdown
## 0.6.0-rc.4 — unreleased

Precision under full autonomy. The author's 2026-12-01 review of the 17-day dogfood run kept `autonomy_level: full` and asked for fewer wrong fires and fewer wrong activations: substring signatures (`proxy-web-server`, `scenarios`) firing on every call that mentions the word (184 `advise` fires over 137 episodes, zero overrides), `before_model` picking rows on function words (`do` → `docs`, `a` → `alias`), one exit-127 retry extracted as a lesson, 48 active correction rows of which 21 never fired, and an install manifest still at rc.1 while the package was rc.2 (so the machine still ran `standard`). Design and numbers: [docs/redesign/precision-0.6.0-rc.4.md](docs/redesign/precision-0.6.0-rc.4.md).

### Changed

- **Extraction prompt (`EXTRACTOR_VERSION` 2026.12.v3; the raw-output cache is not reused).** The `trigger_signature` pattern is a token of the tool call that was the mistake — the `tool_fail` line, the tool line of the turn the user corrected or the command the user quotes in the correction — never a word from the summary, the fix or a `tool_ok` line that merely mentions the thing (no such token: omit the signature, use `before_model`); an HTTP call (curl, wget, httpie, Invoke-WebRequest / Invoke-RestMethod, a Python or Node client run through bash) gets `pattern_kind: regex` over the command text naming the method and the wrong path segment (`-X PUT .*merge_requests/[0-9]+/merge`), never the host, port, service name or a prefix correct calls also use; a fact states one lesson; a permission or allowance is a `policy` with `knowledge_kind: convention`, never a pitfall. The corrected turn's tool lines reach the extractor at the ledger's 500-character digest length (`CONTEXT_FIELD_CHARS`, was 200), so queue files and `episodes.context_ref` grow accordingly.
- **V13 `signature_evidence`.** A `create` / `propose_supersede` fact's signature must match, with the hook's own `matchSignature`, at least one element of its evidence set: every `tool_fail` line of the episode its tool glob covers, every tool line of the corrected turn in union mode, outside union mode every cited `tool_ok` line that resolved nothing (the silent mistake), and — when the episode carries the correction or the remember flag and the fact cites the prompt — the prompt text under the V4 text-citation rule (`extractScopeRefs` for path targets). Otherwise V10's sequence: relabel `signature_unsupported`, a `before_tool`-only fact is rejected with the new code `signature_unsupported`, any other fact loses the signature and is re-checked by V11 and `checkScope`. Exempt: facts citing an explicit remember request, and import episodes (V4's quotation check is their evidence). V12 is unchanged and runs first; V14 (below) runs before V13, so a transient non-lesson is rejected before its signature is judged. Stored rows are not re-validated: `hm memory:list --signature-unsupported` asks the same question of their stored excerpts and `hm memory:edit` is the path.
- **Advise cooldown.** An auto row at `advise` fires at most once per `before_tool.advise_repeat_hours` (default 4; `0` disables) per session: `deriveTailState` records every `fired` line's memory ids with the line's `ts` (`TailState.recentFires`) and `decideBeforeTool` suppresses a repeat as `recently_fired` without appending anything, so `fire_count`, `last_fired_at` and the TTL extension come from the first fire of each window. A policy rule derived from a row cooled in the same call is withheld with the same kind (otherwise the cooldown would be a no-op for every auto `advise` policy with a signature); `soft_deny` / `confirm` / `deny` rows, human rows and manual policy rules are never cooled; a `fired` `ts` that does not parse never cools; the window is bounded by the 256 KiB ledger tail. On the dogfood dump 184 fires become 113 (4-hour sliding window). Replay s06 pins `advise_repeat_hours: 0`.
- **Permission grants are born `policy` / `convention` / `advise`.** `detectPermissionGrant` — grant verb forms in English and Korean (`is|are|'s (allowed|permitted|fine|ok|okay) to`, `(you|we) (may|can) use`, `ok to`, `go ahead and`, `feel free to`; `써도|해도|사용해도 (돼|됨|된다|됩니다|괜찮)` with the suffix required, so `사용해도 안 돼` is no cue; `허락|허용(해|했|함|됨)`) with a same-sentence negation guard (`not|never|isn't|aren't|don't|without|no longer`; `않`, a standalone `안`, `없이|금지|불가|말 것|지 마`); a sentence ending in `?` is a question, not a grant; `말고` is a correction cue, not a negation, and the bare adjective `allowed` does not count — sets `grant` on the prompt line and `flags.grant` on the episode; `normalizeFact` relabels a `pitfall` / `policy` fact of a grant episode whose summary and details carry no prohibition cue to `policy` / `convention` (relabel `permission_grant`); `enforcementDefault`, `rememberEnforcement` and `adoptRememberTwin` return `advise` for it with `policy_subtype` null. A fact that states a prohibition in the same turn keeps its type. A turn whose only signal is the grant stays `no_signal` and is never extracted. No column; no stored row is touched.
- **`before_model` lexical hygiene, query side only (no index rebuild, tokenizer stamp unchanged).** The query drops Latin terms shorter than 2 characters and the shared stop words (`LEXICAL_STOP_WORDS`: the English function words moved out of `RECALL_STOP_WORDS`, plus Korean function words and request fillers; Hangul terms of any length stay); prefix expansion needs ≥ 4 Latin characters or ≥ 3 Hangul syllables (`do` no longer reaches `docs`, `어린` no longer reaches `어린왕자`; exact `git`, `npm`, `메뉴` still match); a hit on a prompt of ≥ 3 content stems must match ≥ `before_model.min_term_matches` (default 2; `0` disables) distinct query stems or the `aliases` field, and a 1–2-stem prompt keeps only an exact or alias match — anything else is suppressed as `low_coverage`. `before_model.min_score` stays 0.35. On the dump's 52 active rows "do we need a readme?" goes from 51 rows above the threshold to 2, "a" from 51 to 0, "need to ship the package" from 48 to 0, while multi-term prompts keep their hits; the recall index keeps its renderer-only words (`RECALL_RENDERER_WORDS`) on top of the shared set.
- **Transient retries weigh 0.** When a `tool_ok` resolves a `tool_fail` of the same turn with an identical `input_digest` (whitespace-normalized; neither clipped at the 500-character ledger cap; two empty digests are not "identical") and no other `tool_ok` / `tool_fail` lies between them (`prompt`, `assistant` and `fired` lines may), the failure entry is `transient` and the episode carries `flags.transient_retry`: `computeEvidenceWeight` adds 0 for it (a turn with only such a pair is `no_signal` and never reaches the extractor), the prompt renders the resolving line with `(transient retry: same command, nothing changed between)`, and the validator rejects a `failure_resolution` / `pitfall` fact whose cited failure evidence is entirely transient (`transient_retry`, V14). `npm test` → `pnpm test` is not a retry (literal equality, not `canonicalizeCommand`); cross-turn pairs keep their weight.
- **Type allow-list `extraction.auto_activate_types`** (default all five types). `decideTier` returns `candidate(type_disabled)` for a type not on the list, right after the replacement check and under every level — no `activate_policy` / `activate_global` proposal, no `auto_activation_shadow` audit row; `decideProposal`'s `auto_rule` supersede branch leaves a disabled-type replacement a candidate (`replacement:left_candidate(type_disabled)`) while the target is still superseded; the `dream` sweep follows through `passesTier`. Unknown names are dropped, `[]` activates nothing, a list of only unknown names falls back to the default (`hm doctor` warns when the effective list is empty). Facts of a disabled type are still stored as candidates (`hm memory:list --status candidate`, `hm memory:promote`) and expire after `retention.candidate_days`. `hm install --host claude` writes `["pitfall", "policy", "workflow"]` when the `config.json` that exists before the run lacks the key (or no file exists yet) and the project's Claude Code auto-memory index file (`memory/MEMORY.md` itself, not merely the directory) exists, and says so on its `config` line; an explicit value is never overridden, and a fresh install without auto-memory writes the full default explicitly like every other key. Sweep activations still consume neither daily cap.
- **Under `full`, a never-fired single-episode correction row goes stale at its TTL.** `ttlExpiry` stales an auto `correction` / `failure_resolution` row with `fire_count = 0` and `evidence_count ≤ 1` directly — actor `expiry`, reason `ttl_expired (never fired, single episode)`, `status_reason ttl_expired`, so a later reinforce can still revive it — instead of opening a 30-day `revalidate` proposal (`DreamReport.staledUnused`; `hm dream` prints `staled unused: N`). Every other row, and every row under `standard` / `shadow` / `off`, keeps the grace; a `revalidate` proposal already open runs to its own expiry. 21 of the dump's 48 active correction rows take this path between 2026-12-10 and 2026-12-25.
- **Configurable TTL (`ttl.*`).** `knowledge_days` 30, `correction_days` 30, `convention_days` 7 (also the base of the reinforce doubling ladder), `task_days` 7, `fire_extension_days` 14, `max_days` 90 (clamped to at least every base; minimum 1 each) are threaded as one `TtlConfig` through `decideTier`, `decideProposal`, the replacement resolution, the auto demotion rule, `computeRevalidation` / `revalidateMemory` and `extendTtlOnFire` — the parameter is required, the exported constants remain as the defaults. One semantic change rides along: `computeRevalidation` floors at the type-aware `tierTtlDays`, so a reinforced `decision` / `architecture_constraint` row is extended to at least `knowledge_days` from the reinforce (a 30-day knowledge row reinforced on day 10 used to gain nothing and staled on day 30). Stored `ttl_expires_at` values are untouched; human rows keep no TTL.

### Added

- `hm memory:edit <id> --signature <spec> [--scope <glob>] [--triggers <a,b>]` narrows a stored trigger signature (`hm memory:add`'s `[!]tool:target:kind:pattern` form; V10 specificity and V5 safety apply) in one write session: `setScope` (which now also clears `signature_precision` / `side_effect`, the verdicts on the old signature), `needs_scope` cleared, `authority = human` (TTL cleared) — following spec §7.1 and the `hm memory:enforce` precedent, so the narrowed rule leaves TTL expiry, the ladder, the override downgrade and the never-fired expiry. Only an `active` row is edited: a `candidate` is refused with `memory <id> is candidate: promote it first` (hint `hm memory:promote <id>`), a `stale` row with `… is stale: restore it first` (hint `hm memory:restore <id>`), a `superseded` / `rejected` row with `… is <status> and cannot be edited` — exit 1, nothing written; a human active row is edited and stays human. `relevant_tools` is kept when it already covers the new signature's tool and replaced by the tool's families otherwise, so the row is not suppressed `tool_mismatch` before its signature is consulted. Prints the signature before and after, the authority change and a `hm memory:why --tool` hint; a twin collision is an error naming the twin; an unknown id is the shared `no memory with id <id>` (exit 1), a missing `--signature` exits 2. The spec's "`memory:edit` is deliberately absent" is revised: the automatic path still never edits text; a human narrowing a trigger is the one edit allowed. `fix_signature` proposals stay prose.
- `hm memory:why --prompt "<text>"` runs `activateBeforeModel` offline over the snapshot files (dense off; when `active.v1.json` or `lexical.v1.json` is missing or unreadable the same data is built from the database and the report says so — `lexical from database` — as `--tool` already does) and prints the injected items (id, source, score, matched query terms), every suppression grouped by kind with ids for `retrieval_miss` / `low_coverage` / `scope_mismatch`, the prompt's path tokens and content stems, and `snapshot predates the database` when the snapshot is stale; mutually exclusive with `--tool`; `--json` as today.
- `hm memory:list --never-fired` (`fire_count = 0` with `before_tool` among the triggers) and `--signature-unsupported`: live rows whose signature, judged by V13's own predicate (`signatureSupported`) over evidence rebuilt from the row's `origin` / `reinforce` provenance excerpts — `tool_ok` / `tool_fail` excerpts as tool lines, a `[prompt]` excerpt as the prompt leg with its recorded `correction=` / `remember=` flags — matches none of them. Report only and lossy by construction: an excerpt keeps 240 characters of a summarized `tool_ok` command and 500 of a failure / resolving line, so a pattern in the clipped tail is listed as unsupported; rows without a signature, or with a negated or no longer compiling one, are outside the audit (nothing to judge: neither listed nor counted); rows with a judgeable signature but no evidence excerpt (manual `memory:add` rows) are skipped and counted (`skipped N rows without an evidence excerpt`; JSON `skipped_without_evidence`). First estimate on the dump: 17 of 106 live signatures, `scenarios` among them. `hm memory:stats` prints `never fired (before_tool rows): N` (JSON `never_fired`).
- `hm doctor` check `install.version`: `warn` when the installed version (`meta.installed_version`, else the manifest's) is older than the running package — `installed 0.6.0-rc.1, running 0.6.0-rc.4: run hm install --host claude` — with the pending changes as detail lines (`autonomy_level standard → full`, `extraction.auto_activate_types → ["pitfall","policy","workflow"] (auto-memory detected)`, `schema vN → vM`, `hook registration differs (N events)`); `warn` with `the recorded hooks and schema are ahead of this build` when newer; `ok` when equal; no check when either version is unknown or does not parse. New check `config.auto_activate_types` warns when the effective list is empty. `hm status` appends ` | upgrade: run hm install` when the installed version is older and exposes `version: { running, manifest, installed }` in `--json`; its exit code is unchanged. `compareSemver` / `parseSemver` in `src/cli/lib/version.ts` (prerelease-aware, semver §11) replace `install.ts`'s private helper.
- Prompt-hook detail: `result.detail.activated` (id, source, score, lexical raw / normalized score, query terms) and `near_misses` (the top three by normalized score among `retrieval_miss` / `low_coverage`) in the `HARNESS_MEMORY_DEBUG` JSON line; the hooks.log summary line is unchanged. `test/hook-latency.test.ts` measures the prompt path under its own budget (`HM_PROMPT_LATENCY_BUDGET_MS`, default 40 ms).
- Replay scenarios s14 (transient retry: exit 127, identical loop succeeds, nothing queued), s15 (HTTP regex signature through V13; the lesson-text substring is dropped), s16 (a Korean grant turn: the grant fact is born `policy` / `convention` / `advise`, the prohibition in the same turn keeps `pitfall`); `hm eval:replay` replays s01–s16.
- Types and codes: `EpisodeFlags.grant` / `transient_retry`, `FailureSignatureEntry.transient`, `PromptLine.grant`, rejection codes `signature_unsupported` / `transient_retry`, relabels `signature_unsupported` / `permission_grant`, `TierReason` `type_disabled`, suppression kinds `recently_fired` (before_tool) / `low_coverage` (before_model), `TailState.recentFires`, `LexicalHit.queryTerms` / `match`, `LEXICAL_STOP_WORDS` / `LEXICAL_PREFIX_MIN_CHARS` / `LEXICAL_PREFIX_MIN_HANGUL` / `lexicalQueryTerms`, `SignatureEvidence` / `EvidenceToolLine` / `signatureSupported` / `collectSignatureEvidence` (exported from `src/dream/extract/validate.ts`, reused by the CLI audit), `DreamReport.staledUnused`, `InstallReport.auto_activate_types_defaulted`, `pendingInstallChanges`, `AUTO_MEMORY_ACTIVATE_TYPES`, `TtlConfig` / `DEFAULT_TTL`, `pickEnumList`.

### Fixed

- The README said the `HARNESS_MEMORY_DEBUG` line carried activated ids; it carried the activation count and the suppressed entries (id, kind, reason) — no activated ids, scores or matched terms. It now carries the per-hit detail above, and the README describes what is there.
- The "requested, not yet in the tree" comments about `MEMORY.md` recognition (`src/cli/lib/auto-memory.ts`, `src/cli/commands/import.ts`) described a change that has shipped since 0.6.0-rc.1 (`isHostLoadedFile` recognises `memory/MEMORY.md`); the `test.todo` in `test/cli-import-auto-memory.test.ts` is a real test (`importSourcePath` keeps absolute paths outside the repository).
- `spec-v0.6.md` §6.5's `hm memory:list --noisy` (`fire_count ≥ 20 ∧ evidence_score < 3`) is dropped in favour of `--never-fired` / `--signature-unsupported`: one row qualified on the dump, and none would once fires are counted per cooldown window.
```

Expected: `grep -n "^## 0.6.0-rc" CHANGELOG.md` prints `5:## 0.6.0-rc.4 — unreleased` and the rc.3 / rc.2 / rc.1 headings below it; `git diff CHANGELOG.md | grep '^-'` shows only the `---` file header (nothing removed).

- [ ] **Step 11: docs/redesign/upgrade-from-0.5.md — rc.3 → rc.4 section, URL, known gaps**

1. Insert at `:18`, above `## Upgrading from 0.6.0-rc.2 to 0.6.0-rc.3`:

```markdown
## Upgrading from 0.6.0-rc.3 to 0.6.0-rc.4

- No schema change: `user_version` stays 24 and no backup is taken. `EXTRACTOR_VERSION` is 2026.12.v3, so the 24-hour raw-output cache is not reused; episodes already extracted are not re-run.
- Run `hm install --host claude` with Claude Code closed. It re-registers the hooks and stamps `meta.installed_version`; when the install manifest says the previous install was pre-rc.2 and `config.json` still says `"autonomy_level": "standard"`, it flips that one value to `full` (the rc.2 rule, see below); when the `config.json` it finds lacks `extraction.auto_activate_types` (or no file exists yet) and the project's Claude Code auto-memory index file (`~/.claude/projects/<slug>/memory/MEMORY.md` itself) exists, it writes `["pitfall", "policy", "workflow"]` and prints it on the `config` line — harness-memory keeps the enforcing and procedural rows, `MEMORY.md` keeps the decisions and architecture notes you already read. Without auto-memory the key is written as all five types, explicitly; set the list yourself when the detection does not apply; an explicit value is never overridden. Before the run, `hm doctor` (`install.version`) lists exactly these pending changes and `hm status` shows `| upgrade: run hm install`.
- New keys, all optional, the old behaviour as default: `before_tool.advise_repeat_hours` (4 — an auto `advise` row fires at most once per window per session), `before_model.min_term_matches` (2 — the lexical coverage gate), `extraction.auto_activate_types` (all five types), `ttl.*` (30 / 30 / 7 / 7 / 14 / 90). Under `full`, an auto correction row that never fired and rests on one episode now goes `stale` at its TTL instead of opening a `revalidate` proposal; a `revalidate` proposal already open runs to its own expiry.
- Stored signatures are not re-validated. Once, after the install: `hm memory:list --signature-unsupported` lists the live rows whose signature matches none of their own cited lines (V13's check over the stored excerpts; 17 of 106 on the author's dump by the first estimate; rows without an evidence excerpt are skipped and counted; lossy at the excerpt clip — 240 characters of a summarized `tool_ok` command, 500 of a failure / resolving line — so read the list before acting); keep the rows worth keeping with a narrower pattern — `hm memory:edit <id> --signature bash:command:regex:<pattern>` makes the row `human` (active rows only: promote or restore a candidate / stale row first) — and `hm memory:demote <id>` the rest. `hm memory:why --prompt "<a recent question>"` shows the new `before_model` gates on your own rows.
```

2. `:41-42`: `# 0.6.0-rc.3 is a GitHub pre-release, not on npm yet: …` → `# 0.6.0-rc.4 is a GitHub pre-release, not on npm yet: …`; the URL → `npm install -g https://github.com/smc2315/harness-memory/releases/download/v0.6.0-rc.4/harness-memory-0.6.0-rc.4.tgz`
3. `:116` `## Known gaps (0.6.0-rc.3)` → `## Known gaps (0.6.0-rc.4)`; `:120` append to the `fix_scope` bullet: ` A stored trigger signature is narrowed directly with \`hm memory:edit <id> --signature <spec>\` (active rows only; the row becomes human); \`fix_signature\` proposals stay prose.`; append after `:121` three bullets:

```markdown
- The advise cooldown's window is bounded by the 256 KiB ledger tail the `PreToolUse` hook reads: in a very busy session an `advise` row fires again sooner than `before_tool.advise_repeat_hours` — never less often than before rc.4.
- `hm memory:list --signature-unsupported` is lossy by construction: a provenance excerpt keeps 240 characters of a summarized `tool_ok` command and 500 of a failure / resolving line, so a pattern that sits in the clipped tail of a long command is listed as unsupported, and rows without an evidence excerpt (manual `memory:add` rows) are skipped and counted rather than judged. The drop stays a human decision (`hm memory:edit` / `hm memory:demote`).
- Under `full` nobody is told when a never-fired single-episode row goes stale at its TTL (the daily digest is suppressed); `hm dream` (`staled unused: N`) and `hm memory:history <id>` show it. `standard` keeps the `revalidate` grace for such rows by design.
```

Expected: `grep -n "0\.6\.0-rc\.3" docs/redesign/upgrade-from-0.5.md` prints exactly five lines: the new heading (`:18`), the old `## Upgrading from 0.6.0-rc.2 to 0.6.0-rc.3` heading, that section's migration-024 bullet (`full-autonomy-0.6.0-rc.3.md` §1.2 link), the `| 024 |` row of the migrations table (same link) and the `Known gaps` cycle bullet (`full-autonomy-0.6.0-rc.3.md` §3 link). Nothing in the `## Upgrade steps (Claude Code)` block and not the `Known gaps` heading.

- [ ] **Step 12: docs/redesign/spec-v0.6.md — §5.1, §5.3, §5.6, §5.8, §6.1, §6.2, §6.5, §7.1, §7.4, §11 (Korean)**

Single-file bundle (ten edits of one spec; the Expected greps check it as a whole). Each edit appends to or replaces part of one long line; locate by the quoted fragment.

1. `:237` (§5.1, the paragraph ending `정규식은 시그니처와 플래그만 뽑는다(R6).`) — append:

```markdown
 **권한 허용 감지**(`prompt` 훅, 0.6.0-rc.4): 허용 동사형(`is|are|'s (allowed|permitted|fine|ok|okay) to`, `(you|we) (may|can) use`, `ok to`, `go ahead and`, `feel free to`; `써도 (돼|됨|된다|됩니다|괜찮)`, `해도 (돼|됨|된다|됩니다|괜찮)`, `사용해도 (돼|됨|된다|됩니다|괜찮)` — 접미가 필수라 `사용해도 안 돼`는 단서가 아니다 —, `허락(해|했|함|됨)`, `허용(해|했|함|됨)`)이 같은 문장(`.`·`!`·`?`·줄바꿈으로 나눈다) 안에서 앞선 부정(`not|never|isn't|aren't|don't|without|no longer`; `않`, 단독 `안`, `없이|금지|불가|말 것|지 마`) 없이 맞으면 `prompt` 라인 `grant=1`, 에피소드 `flags.grant=1`; `?`로 끝나는 문장은 질문이지 허용이 아니고, `말고`는 교정 단서이지 부정이 아니며, 형용사 `allowed`만으로는 세지 않는다. 허용만이 신호인 턴은 가중치가 없어 `no_signal`이고(추출되지 않는다), 플래그는 에피소드가 다른 이유로 fact를 낼 때만 작용한다(§7.4 (C)). **일시적 재시도 표시**(`stop` 훅, 0.6.0-rc.4): `tool_ok`가 같은 세그먼트의 `tool_fail`을 해결하는데 두 `input_digest`가 공백 정규화(`trim` + 연속 공백 → 한 칸) 뒤 같고(빈 digest 둘은 "같은" 것으로 치지 않는다), 둘 다 500자 상한에 잘리지 않았으며, 둘 사이에 다른 `tool_ok`/`tool_fail` 라인이 없으면(`prompt`·`assistant`·`fired` 라인은 있어도 된다) 그 실패 항목은 `transient: true`, 에피소드 `flags.transient_retry=1`(큐 파일 호환을 위해 둘 다 선택 필드).
```

2. `:247` (§5.3, the paragraph beginning `LLM 추출 자격:`) — append: ` 0.6.0-rc.4: `transient` 실패 항목은 `evidence_weight`에 0을 더한다(해결의 2도 미해결의 1도 아니다) — 일시적 재시도 쌍만 있는 턴은 `no_signal`이다.`
3. `:292` (§5.6) — insert immediately before ` 브레이커: 비 JSON,`:

```markdown
 **V14 일시적 재시도**(0.6.0-rc.4; V11 뒤 — 코드에서는 V12 블록 뒤): `knowledge_kind: failure_resolution` 또는 `type: pitfall`인 `create`·`propose_supersede` fact의 인용 실패 증거(인용된 `tool_fail` 라인, `resolution_of`가 `transient` 항목을 가리키는 인용 `tool_ok` 라인)가 비어 있지 않고 전부 `transient`면 `transient_retry`로 거부. **V13 시그니처 증거**(0.6.0-rc.4; `create`·`propose_supersede`, V14 뒤 — 일시적 비교훈은 시그니처를 따지기 전에 거부된다 —, `normalizedScope`/`semanticKey` 계산 전): 시그니처는 fact의 증거 집합 — (a) 시그니처의 툴 glob이 덮는 에피소드의 모든 `tool_fail` 라인(precision 라인, 버려진 라인 포함), (b) union 모드(`correction_for`)면 교정된 턴의 모든 툴 라인, (c) union 모드 밖에서 인용된 해결 없는 `tool_ok` 라인(fact가 말하는 조용한 실수), (d) 에피소드에 `flags.correction` 또는 `flags.remember`가 있고 fact가 prompt 라인을 인용하면 prompt 텍스트(명령 대상은 V4의 `patternCited()`/`textCitesCommand()`, 경로 대상은 `extractScopeRefs`) — 중 하나에 훅의 `matchSignature()`(command/any/url 대상은 `input_digest`, path 대상은 `scope_refs` 각각)로 맞아야 한다; 아니면 V10의 순서를 따른다(relabel `signature_unsupported`; before_tool 전용이면 거부 코드 `signature_unsupported`, 아니면 시그니처 제거 후 V11과 `checkScope` 재실행). 예외: remember 요청을 인용한 fact(`citesRememberPrompt`)와 import 에피소드(`mode.kind === "import"`; V4의 인용 검사가 그 증거다). 저장된 행은 재검증하지 않는다 — §6.5의 `memory:list --signature-unsupported`가 같은 술어를 발췌에 적용한다.
```

4. `:307` (§5.8): in `(2) TTL:`, after `그 외 auto 행은 바로 \`stale(ttl_expired)\`;` insert: ` 0.6.0-rc.4, `full`에서만: `fire_count = 0`이고 `evidence_count ≤ 1`인 auto `correction`/`failure_resolution` 행은 제안 없이 바로 `stale`(actor `expiry`, 사유 `ttl_expired (never fired, single episode)`, `status_reason ttl_expired` — 뒤의 강화가 되살릴 수 있다; `DreamReport.staledUnused`, `hm dream`의 `staled unused: N`), `standard`·`shadow`·`off`는 그대로 제안을 연다;`; in `(4)` replace `last_fired_at + 14 d` with `last_fired_at + ttl.fire_extension_days(기본 14) d`.
5. `:322` (§6.1, the paragraph ending `dense 레그는 훅에서 끈다.`) — append:

```markdown
 **0.6.0-rc.4 lexical 게이트**(질의 쪽만; 인덱스·토크나이저 stamp `code-aware-hangul.v1` 불변): 질의 `processTerm`(`lexicalProcessQueryTerm`)이 2자 미만 라틴 토큰과 공유 불용어 `LEXICAL_STOP_WORDS`(`RECALL_STOP_WORDS`에서 옮긴 영어 기능어 + 한국어 기능어·요청 어미; 한글은 길이와 무관하게 남는다)를 버리고, prefix 확장(`lexicalPrefix`)은 라틴 ≥ 4자(`LEXICAL_PREFIX_MIN_CHARS`)·한글 ≥ 3음절(`LEXICAL_PREFIX_MIN_HANGUL`)에서만 한다(`do → docs`, `어린 → 어린왕자`는 끝, 정확 일치 `git`·`npm`·`메뉴`는 그대로); `lexicalSnapshotOptions()`와 `lexicalDefaultOptions()` 둘 다. 커버리지 게이트(`before_model.min_term_matches`, 기본 2, 0이면 끔): 내용 어간(`lexicalQueryTerms(prompt)`)이 3개 이상이면 MiniSearch `queryTerms`의 서로 다른 어간 ≥ min 또는 `match`에 `aliases` 필드 일치가 있어야 하고, 어간 1–2개면 정확 일치(질의 어간 자체가 `match`의 키) 또는 alias 일치만 통과 — 아니면 `low_coverage`(`matched k of n query terms`); 내용 어간이 없는 프롬프트는 baseline 행만 받는다; dense 전용 일치는 게이트 밖. `min_score`는 0.35 그대로. `result.detail`에 `activated`(id, source, score, lexical_raw, lexical_norm, query_terms)와 `near_misses` 상위 3건; `hm memory:why --prompt "<text>"`가 같은 선택을 오프라인으로 보여 준다(스냅샷 파일이 없거나 읽을 수 없으면 데이터베이스에서 만들고 `lexical from database`라고 밝힌다; 스냅샷이 DB보다 오래됐으면 그 사실을 적고 계속한다).
```

6. `:337` (§6.2 step `7  PolicyEngine.evaluate(…); firedKeys에 (memory|tool)이 있으면 제외(deny는 유지)`) — append to the line: `; 0.6.0-rc.4: authority=auto·enforcement=advise 행이 ledger 꼬리의 fired 라인(TailState.recentFires: memory id → 최신 ts, 모든 fired 라인)에 before_tool.advise_repeat_hours(기본 4 h; 0이면 끔) 안에 있으면 recently_fired로 제외하고 아무 라인도 append하지 않는다; 같은 호출에서 그렇게 제외된 행의 파생 정책 규칙도 같은 종류로 보류한다(soft_deny·confirm·deny 행, human 행, 수동 규칙(memory_id 없음)은 제외하지 않는다; 파싱되지 않는 fired ts는 쿨다운하지 않는다)`
7. `:358` (§6.5) — replace `\`fire_count ≥ 20 ∧ evidence_score < 3\`은 \`status\`/\`review\`에 "noisy";` with: `\`fire_count ≥ 20 ∧ evidence_score < 3\`은 \`review\`에 "noisy"(0.6.0-rc.4: \`memory:list --noisy\`는 두지 않는다 — 덤프에서 한 행만 해당하고 쿨다운 창으로 세면 없다; 대신 \`hm memory:list --never-fired\`(\`fire_count = 0\`이고 \`before_tool\` 트리거가 있는 살아 있는 행, \`memory:stats\`가 수를 보고)와 \`hm memory:list --signature-unsupported\`(저장된 시그니처가 자기 provenance 발췌 어디에도 맞지 않는 행 — V13의 \`signatureSupported\`를 발췌로 재구성한 증거에 적용한다; 시그니처가 없거나 부정·비컴파일 시그니처인 행은 판정 대상이 아니고(목록에도 수에도 넣지 않는다), 판정 가능한 시그니처가 있으나 증거 발췌가 없는 행은 건너뛰고 센다(\`skipped N rows without an evidence excerpt\`; JSON \`skipped_without_evidence\`); 보고만), auto \`advise\` 행의 반복 발화는 §6.2 7단계의 쿨다운이 줄인다);`
8. `:366` (§7.1) — `**어떤 사람 편집이든**(\`memory:enforce\`, scope 변경)` → `**어떤 사람 편집이든**(\`memory:enforce\`, \`memory:edit\`의 시그니처 좁히기 — active 행만 —, scope 변경)`
9. After `:402` (the `**0.6.0-rc.3**` paragraph of §7.4) insert a blank line and a new paragraph:

```markdown
**0.6.0-rc.4** (`docs/redesign/precision-0.6.0-rc.4.md`): (A) 타입 허용 목록 `extraction.auto_activate_types`(기본 다섯 타입 전부; `pickEnumList`: 모르는 이름은 버리고 `[]`는 아무것도 활성화하지 않으며 모르는 이름뿐이면 기본값) — `decideTier`는 대체 행 검사 직후, 모든 레벨에서 목록에 없는 타입을 `candidate(type_disabled)`로 돌려보낸다(제안을 열지 않고 `shadow`의 `auto_activation_shadow` 감사 행도 쓰지 않는다); `decideProposal`의 `auto_rule` supersede 분기는 `human_row` 선례대로 대상을 superseded로 두되 금지된 타입의 대체 행은 후보로 남긴다(`replacement:left_candidate(type_disabled)`); `AutoDemotionInput`·`ApplySupersedeInput`도 같은 목록을 받고 스윕은 `passesTier`로 따른다. 추출 자체는 그대로(후보로 저장, `retention.candidate_days` 만료). `hm install --host claude`는 실행 전에 있던 `config.json`에 키가 없고(또는 파일이 없고) 프로젝트의 auto-memory 인덱스 파일(`memory/MEMORY.md` 자체, 디렉터리만으로는 안 된다)이 있으면 `["pitfall", "policy", "workflow"]`를 써 넣는다(명시된 값은 덮지 않는다; auto-memory가 없는 새 설치는 다른 키처럼 다섯 타입 전부를 명시적으로 쓴다). (B) TTL 설정 `ttl.*`(`knowledge_days` 30, `correction_days` 30, `convention_days` 7 — 강화 배가 사다리의 밑수이기도 하다 —, `task_days` 7, `fire_extension_days` 14, `max_days` 90(모든 밑수 이상으로 보정); 각각 `pickNumber` 최소 1)을 `TtlConfig` 하나로 `DecideTierInput`·`DecideProposalInput`·`AutoDemotionInput`·`ApplySupersedeInput`·`RevalidateOptions`·`ExtendTtlOnFireOptions`에 필수 인자로 꿰며 상수는 기본값으로 남는다; `computeRevalidation`의 하한은 타입 인식 `tierTtlDays(kind, horizon, type, ttl)`라 강화된 정보성 행은 강화 시점부터 최소 `knowledge_days`를 받는다. (C) 허용(`flags.grant`, §5.1) 에피소드의 `pitfall`/`policy` fact 중 금지 단서(`never|do not|don't|must not|avoid|stop|하지 마|금지|말 것|않도록|안 된다`)가 없는 것은 `normalizeFact`가 `kind_without_signal` 뒤·`policy_to_pitfall` 앞에서 `policy`/`convention`으로 바꾸고(relabel `permission_grant`), `enforcementDefault`는 규칙 1보다 먼저 `advise`를 돌려주며 `rememberEnforcement`·`adoptRememberTwin`도 같다(`policy_subtype`은 null). (D) `full`에서만 §5.8 (2)의 미발화 단일 에피소드 행은 TTL에서 바로 `stale`.
```

10. §11 — first verify Task 13's sentence by fragment (edit 9 pushed the section two lines down, so HEAD's `:525` is now `:527`; never locate by number): `grep -n '`memory:edit`·`proposals:withdraw`' docs/redesign/spec-v0.6.md` prints nothing (the HEAD wording `\`memory:edit\`·\`proposals:withdraw\`·\`bench:hook\`은 두지 않는다` is gone — Task 13 revised it) and `grep -n "memory:edit" docs/redesign/spec-v0.6.md` prints exactly two lines: §7.1 (edit 8, `:366`) and the §11 sentence that begins `바이너리 \`harness-memory\`(별칭 \`hm\`)` (`:527`, Task 13's `\`memory:edit\`은 0.6.0-rc.4부터 한 가지 편집만 허용한다 …`). If the old wording is still there, Task 13 is incomplete: stop and report, do not revise it here. Then replace the `| 메모리 |` row of the §11 table (the line beginning `| 메모리 | \`memory:list\|show\|add\|`, HEAD `:532`, on disk `:534`) — this task's row alone — with the whole row:

```markdown
| 메모리 | `memory:list [--never-fired] [--signature-unsupported]\|show\|add\|promote\|demote\|reject\|restore\|enforce <id> <level>\|edit <id> --signature <spec>\|history\|export\|export-skill\|stats [--since]\|why --tool … \| --prompt <text>\|trace <id>` |
```

Expected: `grep -c "0.6.0-rc.4" docs/redesign/spec-v0.6.md` ≥ 8 (0 at HEAD); `grep -n "edit <id> --signature" docs/redesign/spec-v0.6.md` prints exactly one line (the §11 row, on disk `:534`); `grep -c "signature_unsupported" docs/redesign/spec-v0.6.md` prints `1` (the §5.6 line).

- [ ] **Step 13: docs/setup-new-machine.ko.md — rc.3 → rc.4**

Replace `0.6.0-rc.3` with `0.6.0-rc.4` at `:1` (title), `:24` (the tarball URL, both occurrences), `:25` (`hm --version      # 0.6.0-rc.4`) and `:117` (`# latest 0.5.1, next 0.6.0-rc.4`).
Expected: `grep -n "0\.6\.0-rc\.3" docs/setup-new-machine.ko.md` prints nothing.

- [ ] **Step 14: package.json version**

`package.json:3` `"version": "0.6.0-rc.3",` → `"version": "0.6.0-rc.4",` (edited by hand, as `d3f8314` did; do not run `npm install` or `npm version`).
Expected: `node -p "require('./package.json').version"` prints `0.6.0-rc.4`.

- [ ] **Step 15: package-lock.json version**

`package-lock.json:3` (the root `"version"`) and `:9` (`packages[""].version`) `"0.6.0-rc.3"` → `"0.6.0-rc.4"`, by hand.
Expected: `grep -n '"version": "0.6.0-rc' package.json package-lock.json` prints three lines, all `0.6.0-rc.4`; `git grep -n "0\.6\.0-rc\.3" -- . ':!docs/redesign/*rc.3.md' ':!docs/redesign/precision-0.6.0-rc.4.md' ':!docs/redesign/precision-0.6.0-rc.4-plan.md' ':!CHANGELOG.md' ':!docs/redesign/upgrade-from-0.5.md' ':!docs/redesign/spec-v0.6.md'` (an exclusion for a file that does not exist yet is harmless) prints exactly the four historical README lines (README.md and README.ko.md, HEAD :285 / :294 in each — `since 0.6.0-rc.3` / `0.6.0-rc.3부터 — decision 전용` and `Since 0.6.0-rc.3 those two sessions` / `0.6.0-rc.3부터 이 두 세션은`) plus the design-reference comments under `src/**` and `test/**` — every remaining hit cites rc.3 as a design reference (`0.6.0-rc.3 §…`, `0.6.0-rc.3 (design §…)`, `full-autonomy-0.6.0-rc.3.md`, `since 0.6.0-rc.3`, the migration-024 header `(0.6.0-rc.3, full autonomy)`); at HEAD e.g. `src/promotion/authority.ts:5`, `src/db/migrations/024_knowledge_kind_signal.sql:1`, `test/authority.test.ts:312`). No install URL, no `"version"` field, nothing in `docs/setup-new-machine.ko.md`.

- [ ] **Step 16: Run the docs guard and the registry test again**

Run: `npx vitest run test/docs-cli-reference.test.ts test/cli-registry.test.ts`
Expected: PASS — including `release metadata › CHANGELOG has an entry for the package version` (`## 0.6.0-rc.4`) and `the READMEs document no flag the dispatcher does not know` (the texts of this task name only `--prompt`, `--never-fired`, `--signature-unsupported`, `--signature`, `--scope`, `--triggers`, `--host`, `--json`, `--tool`, `--target`, which Tasks 12–14 and the registry define).

- [ ] **Step 17: Full gate**

Run: `npm run build && npm test && npm run typecheck`
Expected: build writes `dist/` (migrations copied); `npm test` PASS (the whole suite, including `test/eval-replay.test.ts` with sixteen scenarios and `test/hook-latency.test.ts` under the default budgets — on this machine `HM_LATENCY_BUDGET_MS` is unset, default 15 ms; a latency flake is re-run once before anything is investigated); `npm run typecheck` PASS. Also: `node dist/bin/harness-memory.js --version` prints `0.6.0-rc.4`.

- [ ] **Step 18: Commit**

```bash
git add README.md README.ko.md CHANGELOG.md docs/redesign/upgrade-from-0.5.md docs/redesign/spec-v0.6.md docs/setup-new-machine.ko.md package.json package-lock.json
git commit -m "docs(release): changelog, READMEs, spec and upgrade notes for precision under full autonomy; version bump (0.6.0-rc.4)" -m "- CHANGELOG: 0.6.0-rc.4 section (Changed / Added / Fixed, one bullet per design §0 row, dogfood numbers); the rc.3 heading stays unreleased
- README / README.ko: rc.4 install URLs, grant (verb-suffix lexicon, '?' is a question, grant-only turn no_signal) and transient-retry signals, V14 then V13 (remember facts and import episodes exempt), type allow-list with the install default judged on the pre-existing config.json and memory/MEMORY.md itself, ttl.* keys, advise cooldown (derived rules of a cooled row withheld; manual rules, human rows and blocking levels never cooled), level-dependent never-fired expiry, lexical coverage gate (low_coverage), memory:why --prompt with the database fallback, four configuration rows, doctor / status / dream / eval:replay rows, install.version troubleshooting, the HARNESS_MEMORY_DEBUG line contents; the memory:list / memory:stats / memory:edit / memory:why rows are Tasks 14 / 13 / 12's and were only verified
- upgrade-from-0.5: Upgrading from 0.6.0-rc.3 to 0.6.0-rc.4, rc.4 tarball URL, known gaps (cooldown window, lossy audit over 240 / 500-character excerpts with skipped rows, silent never-fired expiry)
- spec-v0.6 §5.1 / §5.3 / §5.6 / §5.8 / §6.1 / §6.2 / §6.5 / §7.1 / §7.4 / §11 (memory:edit is the one allowed edit, active rows only; the audit reuses V13's predicate)
- setup-new-machine.ko: rc.4
- package.json / package-lock.json: 0.6.0-rc.4" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

Expected: one commit on `fix/precision-rc4`; `git status --porcelain` prints nothing (dist/ is ignored).

### Task 18: Dogfood measurement on a copy of the author's dump (local only, nothing committed, nothing posted)

**Files:**
- Modify: nothing under `C:/Users/choey/harness-memory-repo` — this task builds `dist/` (git-ignored, `.gitignore:2`) and runs the built CLI; it ends with `git status --porcelain` empty, no commit, no `gh` call.
- Create (scratch, private, never committed, never a fixture): under `C:/Users/choey/AppData/Local/Temp/claude/382dcdc93219d62b/cd06f4ba-bc85-4d95-a290-51597b483a88/scratchpad/rc4/dogfood/` (`D` below) — `hm.sh` (CLI wrapper), `shift-clock.cjs` (`node -r` preload that pins the clock), `write-fixture.mjs` (writes `proj/`), `write-copies.mjs` (writes `copy-default/`, `copy-recommended/`), `proj/.harness-memory/{memory.sqlite,config.json,install-manifest.json}` plus the empty state directories, `copy-default/.harness-memory/{memory.sqlite,config.json}`, `copy-recommended/.harness-memory/{memory.sqlite,config.json}`, `home/` (`HARNESS_MEMORY_HOME`), `claude-config/` (empty `CLAUDE_CONFIG_DIR`), `out/*.json|txt` (captured outputs), `measurement.md` (the numbers).
- Read: `C:/Users/choey/AppData/Local/Temp/claude/382dcdc93219d62b/cd06f4ba-bc85-4d95-a290-51597b483a88/scratchpad/full/candidates/dogfood.sqlite` (4,071,424 bytes; the 2026-11-27 dump restored from plain SQL by `load-dump.cjs` — schema v22, no `config.json` / manifest came with it). It is copied, never opened in place.
- Test: none (a measurement, not a unit test; the design's §9 figures are recorded next to the measured ones, not asserted by vitest).

**Interfaces:**
- Consumes:
  - Task 17: `package.json` `"version": "0.6.0-rc.4"` → `hm --version`, doctor's `running 0.6.0-rc.4`; its commit `docs(release): changelog, READMEs, spec and upgrade notes for precision under full autonomy; version bump (0.6.0-rc.4)` is HEAD when this task starts.
  - Task 16: `hm doctor` check `install.version` — `warn`, summary `installed ${installed}, running ${running}: run \`hm install --host ${host}\``, `detail` = `pendingInstallChanges(ctx, manifest, db)` lines in this order, each only when it applies: `autonomy_level standard → full`; `extraction.auto_activate_types → ["pitfall","policy","workflow"] (auto-memory detected)`; `schema v${userVersion} → v${TARGET_USER_VERSION}`; `hook registration differs (${n} events)`. `installed` = `meta.installed_version` when present, else `manifest.version`. `hm status` suffix ` | upgrade: run hm install` when the installed version is older; `--json` `version: { running, manifest, installed }`. Check `config.auto_activate_types` (warn only when the effective list is empty).
  - Task 14: `hm memory:list --signature-unsupported` (text ends with `skipped N rows without an evidence excerpt`, JSON `skipped_without_evidence: number`), `hm memory:list --never-fired`; `memory:stats` text line `never fired (before_tool rows): N`, JSON top-level `never_fired`.
  - Task 12: `hm memory:why --prompt "<text>"` — text carries `path tokens […]; content stems […]`, `lexical from database` only when `lexical.v1.json` is missing / unreadable, `snapshot predates the database` only when stale; `--json` = `MemoryWhyPromptReport` with `activated[]` (`id`, `source`, `score`, `query_terms`), `suppressed_by_kind[]` (`{ kind, count, ids }`, ids for `retrieval_miss` / `low_coverage` / `scope_mismatch`), `content_stems`, `path_tokens`, `snapshot.{source,stale}`, `lexical.{source,documents}`.
  - Task 4: `hm dream`'s first report line ends `, staled unused: N` when `DreamReport.staledUnused` is non-empty (`renderDreamReport`, `src/cli/lib/worker-run.ts:94`).
  - Tasks 1 / 3: `extraction.auto_activate_types` (`pickEnumList`, default all five) is read by `sweepTierInput`, so the allow-list of each dream copy is its `config.json` key.
  - Existing code (HEAD): `autonomyLevelMigration(configFile, previous)` (`src/cli/commands/install.ts:221-224`: `"standard"` only when a previous manifest exists, `isPreFullAutonomyVersion(previous.version)` and the config file literally holds `autonomy_level: "standard"`); `detectAutoMemory` (`install.ts:294-303`, resolves `CLAUDE_CONFIG_DIR` → `<home>/.claude`); `isInstallManifest` (`src/cli/lib/manifest.ts:44-57`: `schema`, string `version` / `root` / `node` / `hook_script` / `settings_file`, arrays `events` / `files`); `readSettingsFile` (`src/cli/lib/settings.ts:251-267`: a missing file is empty settings, so `install.settings` reports `lacks 9 of 9 registered events`); `siblingScripts` (`src/cli/lib/paths.ts:121-128`) behind doctor's `install.hook_script` (`doctor.ts:191-193`: ok when the three sibling bundles `worker.js`, `embed-helper.js`, `hook-bundle.js` sit next to the hook script); `readDbFacts` (`src/cli/lib/diagnostics.ts:65-110`: `installedVersion` is read only once no migration is pending); `hm db:migrate` (`src/cli/commands/db-migrate.ts:1-4, :30-43`: backup `.bak-v<from>`, pending files, post-migrate, save, snapshot rebuilt); `readDb` (`src/cli/lib/db-access.ts:31-47`: a pending migration is a `CliInputError` (exit 1) with the hint `run \`hm db:migrate\` first`); `stateDirectories` (`src/core/paths.ts:126-128`); `hm dream` = `runDream` (`src/cli/commands/extract.ts`, registry `:130`, usage `[--provider <name>]`, no clock flag — `extract --now` is a boolean meaning "in this process") → `runCliWorker(ctx, { command: "dream" })` → `extractLoop` then `runDream` under the write lock (`src/dream/worker.ts:1268-1276`); `selectProvider` (`src/dream/extract/providers/index.ts:49-75`: `HARNESS_MEMORY_PROVIDER=opencode` → `null`, which `extractLoop` turns into `waiting (no_provider)` and a `probe missing` meta row, `worker.ts:492-499`, consolidation still runs); the CLI clock `ctx.clock = () => new Date().toISOString()` and `nowMs = Date.now` (`src/cli/main.ts:147, :162`; `src/bin/harness-memory.ts` passes no options); `dream.full_sweep_per_run` (`src/core/config.ts:150`, default 50, `pickNumber` min 0); `renderWorkerResult` / `renderDreamReport` (`worker-run.ts:94-139`).
- Produces: `measurement.md` (numbers only). Nothing a later task relies on; nothing is posted.

Line numbers are from HEAD `05de1a2`; an earlier task may have moved them; the citations locate code to read — this task edits nothing in the tree.

Stated choices:
- Why `proj/` carries a synthesized rc.1 manifest and a `standard` config: the dump is a bare SQL restore; the author's machine has `install-manifest.json` at `0.6.0-rc.1` and a `config.json` written by rc.1 (`"autonomy_level": "standard"`, no rc.2+ keys — the `RC1_CONFIG` shape of `test/cli-install.test.ts:59-71`). `autonomyLevelMigration` needs both to name `standard → full`, so the scratch project reproduces them; `hook_script` points at the freshly built `dist/hook.js` and `node` at the running binary so `install.node` / `install.hook_script` stay OK and only the absent settings file fails, as a project whose hooks were never registered here would. If the author provides the dogfood machine's own `.harness-memory/config.json` and `install-manifest.json`, `write-fixture.mjs` copies those two files instead of writing the literals below, with the manifest's `root`, `node`, `hook_script` and `settings_file` rewritten to this machine's paths; otherwise the synthesized rc.1 manifest and rc.1-shaped config stand.
- `CLAUDE_CONFIG_DIR` points at an empty directory, so no auto-memory is detected here (on the author's machine the `extraction.auto_activate_types → […] (auto-memory detected)` line appears in addition) and nothing under the user's `~/.claude` is read; `HARNESS_MEMORY_HOME` points at a scratch directory so nothing under `~/.harness-memory` is touched.
- The two `hm dream` copies (design §9, amended): both are byte copies of the migrated `proj` database with a minimal `config.json` — `autonomy_level: "full"`, `dream.full_sweep_per_run: 1000`, and for `copy-recommended/` `extraction.auto_activate_types: ["pitfall", "policy", "workflow"]` (`copy-default/` has no `extraction` key → the default list, all five) — every other key is the rc.4 default through `mergeConfig`. `full_sweep_per_run` 1000 lets ONE run drain the whole backlog, so the `full sweep:` line is the list's total (the default 50 paces live installs; what is measured is how many rows the list lets through). Both run once at the fixed clock `2026-12-26T00:00:00Z`: it is after the last §5.1 TTL (2026-12-25) and the last open-proposal expiry (§12 step 5: 2026-12-25), so `staled unused` is comparable to §5.1's 21, and only two days into the candidate-expiry window (§9: 2026-12-24 → 2027-01-10); the sweep runs before candidate expiry inside `runDream` (`src/dream/consolidate.ts:7-20`: "(S) … runs before (2)/(3)"), so it still sees every eligible candidate. The clock is pinned with `shift-clock.cjs` (a `node -r` preload that shifts `Date` by a constant offset — `hm dream` has no clock flag). The extraction drain that precedes consolidation is disabled with `HARNESS_MEMORY_PROVIDER=opencode` (`selectProvider` → `null`): no provider binary is looked up or run, nothing leaves the machine, the queue merely reports `waiting (no_provider)`; the `--provider` flag cannot do this (`resolveCliProvider` exits 1 on an unavailable flag provider). `embeddings.enabled` stays `false`, so `createCliEmbed` is null and no model is downloaded. The copies carry no `install-manifest.json`, but the byte copy keeps the dump's `meta.installed_version` = `0.6.0-rc.1` (stamped by rc.1's `hm install`; the dump's `meta` keys are `db_generation`, `installed_version`, `last_dream_at`, `last_probe_at`, `last_probe_result`, `semantic_key_backfill`; `hm db:migrate` is `noopOp("migrate")`, `src/cli/commands/db-migrate.ts:47`, and the only writer is `migrateForInstall`, `install.ts:260`), and Task 16 compares `db.installedVersion ?? manifest?.version` — so `hm status` on both copies still ends with ` | upgrade: run hm install` and its `--json` `version` is `{ running: "0.6.0-rc.4", manifest: null, installed: "0.6.0-rc.1" }`. Expected, not a deviation: under Task 16's rule (task-16.md:28, `db.installedVersion ?? manifest?.version ?? null`, null = both absent) the version is `unknown` — no suffix — only when both the manifest and `meta.installed_version` are absent; that is how Task 16 reads design §6.1's `unknown`.
- Privacy rule for every step: the dump never leaves the machine; `measurement.md` and any chat message carry counts and the presence of the pattern `scenarios` (yes / no) only — never a memory summary, id, command text or excerpt. Commits: none.

- [ ] **Step 1: Confirm the tree is clean and the build is rc.4**

Run:
```bash
cd C:/Users/choey/harness-memory-repo && git status --porcelain && git log -1 --format='%h %s' && npm run build && node dist/bin/harness-memory.js --version
```
Expected: `git status --porcelain` prints nothing; the last commit is Task 17's `docs(release): changelog, READMEs, spec and upgrade notes for precision under full autonomy; version bump (0.6.0-rc.4)`; the build ends with `copy-assets: migrations + eval fixtures copied; runtime bundles: …`; the last line is `0.6.0-rc.4`.

- [ ] **Step 2: Write the CLI wrapper and the clock preload (one step: the wrapper execs the preload, so they are checked together)**

Create `C:/Users/choey/AppData/Local/Temp/claude/382dcdc93219d62b/cd06f4ba-bc85-4d95-a290-51597b483a88/scratchpad/rc4/dogfood/hm.sh`:

```bash
#!/usr/bin/env bash
# rc.4 CLI against a scratch copy of the dogfood dump. Never the user's home, never ~/.claude.
#   HM_ROOT         project root (default $S/proj; the dream copies pass theirs)
#   HM_NOW          ISO instant: pins the CLI clock through shift-clock.cjs (the dream runs and the status after them)
#   HM_NO_PROVIDER  1: no extraction provider — HARNESS_MEMORY_PROVIDER=opencode is the value selectProvider maps to null
S="C:/Users/choey/AppData/Local/Temp/claude/382dcdc93219d62b/cd06f4ba-bc85-4d95-a290-51597b483a88/scratchpad/rc4/dogfood"
export HARNESS_MEMORY_HOME="$S/home"
export CLAUDE_CONFIG_DIR="$S/claude-config"
unset HARNESS_MEMORY_DISABLE HARNESS_MEMORY_DEBUG HARNESS_MEMORY_PROVIDER
[ "${HM_NO_PROVIDER:-}" = "1" ] && export HARNESS_MEMORY_PROVIDER=opencode
PRELOAD=()
[ -n "${HM_NOW:-}" ] && PRELOAD=(-r "$S/shift-clock.cjs")
exec node "${PRELOAD[@]}" "C:/Users/choey/harness-memory-repo/dist/bin/harness-memory.js" "$@" --root "${HM_ROOT:-$S/proj}"
```

Create `…/scratchpad/rc4/dogfood/shift-clock.cjs`:

```js
// `node -r` preload: shifts the process clock so `new Date()` / `Date.now()` read as if it were HM_NOW, still advancing
// (lock waits and timeouts keep working). The CLI clock is `() => new Date().toISOString()` and nowMs is `Date.now`
// (src/cli/main.ts:147, :162); no repository asks SQLite for its own time. Everything else on `Date` is untouched.
const RealDate = Date;
const target = RealDate.parse(process.env.HM_NOW ?? "");
if (!Number.isFinite(target)) throw new Error("HM_NOW must be an ISO instant, e.g. 2026-12-26T00:00:00Z");
const offset = target - RealDate.now();
const shiftedNow = () => RealDate.now() + offset;
globalThis.Date = new Proxy(RealDate, {
  construct(T, args, newTarget) { return Reflect.construct(T, args.length === 0 ? [shiftedNow()] : args, newTarget); },
  apply() { return new RealDate(shiftedNow()).toString(); },
  get(T, prop, receiver) { return prop === "now" ? shiftedNow : Reflect.get(T, prop, receiver); },
});
```

Run (`D` = `C:/Users/choey/AppData/Local/Temp/claude/382dcdc93219d62b/cd06f4ba-bc85-4d95-a290-51597b483a88/scratchpad/rc4/dogfood`):
```bash
bash $D/hm.sh --version
HM_NOW=2026-12-26T00:00:00Z node -r $D/shift-clock.cjs -e 'console.log(new Date().toISOString().slice(0,10), new Date(Date.now()).toISOString().slice(0,10), Date.parse("2026-01-01T00:00:00Z"))'
HM_NOW=2026-12-26T00:00:00Z bash $D/hm.sh --version
```
Expected: `0.6.0-rc.4`; `2026-12-26 2026-12-26 1767225600000` (the shifted now, the shifted `Date.now`, and `Date.parse` untouched); `0.6.0-rc.4` again (the preload is harmless to the wrapper).

- [ ] **Step 3: Write and run the scratch-project writer (`proj/`)**

Create `…/scratchpad/rc4/dogfood/write-fixture.mjs` (ESM; it reads nothing untrusted — it copies the dump and writes the two files):

```js
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const S = "C:/Users/choey/AppData/Local/Temp/claude/382dcdc93219d62b/cd06f4ba-bc85-4d95-a290-51597b483a88/scratchpad";
const DUMP = join(S, "full", "candidates", "dogfood.sqlite");
const ROOT = join(S, "rc4", "dogfood", "proj");
const DIR = join(ROOT, ".harness-memory");
for (const d of ["", "snapshot", "ledger", "state", "queue", "raw", "locks", "logs"]) mkdirSync(join(DIR, d), { recursive: true });
mkdirSync(join(S, "rc4", "dogfood", "home"), { recursive: true });
mkdirSync(join(S, "rc4", "dogfood", "claude-config"), { recursive: true });
mkdirSync(join(S, "rc4", "dogfood", "out"), { recursive: true });
copyFileSync(DUMP, join(DIR, "memory.sqlite"));

// What 0.6.0-rc.1's `hm install` wrote (the RC1_CONFIG shape of test/cli-install.test.ts:59-71, candidate_days at its default 45).
const config = {
  schema: "config.v1",
  autonomy_level: "standard",
  before_tool: { max_items: 3, max_bytes: 2048, auto_enforcement: "advise", hard_policy: "confirm", auto_escalation: { enabled: true, sessions: 2 } },
  before_model: { max_items: 5, max_bytes: 3072, min_score: 0.35, dense: "helper", dense_timeout_ms: 80, recall: { max_items: 2, max_bytes: 1024, min_score: 0.5 } },
  session_start: { max_items: 5, max_bytes: 3072 },
  after_tool: { max_items: 2, max_bytes: 1024 },
  extraction: { provider: "auto", model: null, max_runs_per_day: 40, max_auto_activations_per_day: 10, max_auto_activations_per_episode: 3, timeout_ms: 120000, probe_timeout_ms: 20000, lease_seconds: 180 },
  embeddings: { enabled: false, model: "Xenova/multilingual-e5-small", idle_exit_minutes: 15, cache_dir: null },
  dream: { interval_hours: 6 },
  recall: { enabled: false, keep_episodes: 300 },
  retention: { ledger_days: 14, raw_hours: 24, audit_days: 30, candidate_days: 45, proposal_days: 30 },
  log: { debug: false, max_bytes: 5242880, rotations: 3 },
};
writeFileSync(join(DIR, "config.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8");

// The rc.1 install manifest of the author's machine, with this machine's node and the freshly built hook script.
const manifest = {
  schema: "install-manifest.v1",
  version: "0.6.0-rc.1",
  installed_at: "2026-11-13T00:00:00.000Z",
  host: "claude",
  scope: "project",
  root: ROOT,
  node: process.execPath,
  hook_script: "C:/Users/choey/harness-memory-repo/dist/hook.js",
  hook_form: "exec",
  shell: null,
  settings_file: join(ROOT, ".claude", "settings.local.json"),
  events: ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop", "StopFailure", "PreCompact", "SessionEnd"],
  claude_version: null,
  git_exclude: null,
  files: [],
};
writeFileSync(join(DIR, "install-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ root: ROOT, db: join(DIR, "memory.sqlite"), node: process.execPath }));
```

Run: `node $D/write-fixture.mjs && ls -la $D/proj/.harness-memory/`
Expected: one JSON line with `root`, `db`, `node`; the listing shows `memory.sqlite` (4,071,424 bytes), `config.json`, `install-manifest.json` and the seven state directories.

- [ ] **Step 4: `hm status` before the migration (the machine's state today)**

Run:
```bash
bash $D/hm.sh status | tee $D/out/status-pre.txt; echo "exit ${PIPESTATUS[0]}"
bash $D/hm.sh status --json > $D/out/status-pre.json; node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(JSON.stringify({version:r.version,user_version:r.user_version,migration_needed:r.migration_needed,line:r.line}))' $D/out/status-pre.json
```
Expected: the text line is `db v22 (migration pending: run hm db:migrate) | last extraction never | probe none | snapshot missing | p95 - | upgrade: run hm install` (installed `0.6.0-rc.1` from the manifest < running `0.6.0-rc.4`); exit 0; the JSON shows `version: { running: "0.6.0-rc.4", manifest: "0.6.0-rc.1", installed: null }` (meta is not read while a migration is pending), `user_version: 22`, `migration_needed: true`. Record the line verbatim.

- [ ] **Step 5: `hm doctor` before the migration — the `install.version` warning naming `standard → full` and the schema**

Run:
```bash
bash $D/hm.sh doctor | tee $D/out/doctor-pre.txt; echo "exit ${PIPESTATUS[0]}"
bash $D/hm.sh doctor --json > $D/out/doctor-pre.json; node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const id of ["install.manifest","install.settings","install.node","install.hook_script","install.version","db.file"]){const c=r.checks.find(c=>c.id===id);console.log(id,"→",c?c.status:"(absent)",c?c.summary:"",JSON.stringify(c?.detail??null))}' $D/out/doctor-pre.json
```
Expected:
- `install.manifest` ok (`harness-memory 0.6.0-rc.1 installed for claude (project) …`); `install.settings` fail (`… lacks 9 of 9 registered events` — the scratch project has no hooks, expected); `install.node` ok; `install.hook_script` ok (`hook script … with worker/hook-bundle/embed-helper bundles`: the three sibling bundles `worker.js`, `embed-helper.js`, `hook-bundle.js` are next to `dist/hook.js`);
- `install.version` **warn**, summary `installed 0.6.0-rc.1, running 0.6.0-rc.4: run \`hm install --host claude\``, detail exactly `["autonomy_level standard → full", "schema v22 → v24", "hook registration differs (9 events)"]` (no `extraction.auto_activate_types → …` line: `CLAUDE_CONFIG_DIR` is empty here);
- `db.file` warn (`database at v22 (target v24); run \`hm db:migrate\` …`); exit 1 (the `install.settings` FAIL — expected in a hook-less scratch project; the measurement is the WARN line). Record the WARN summary and detail verbatim.

- [ ] **Step 6: Migrate the copy (v22 → v24; this also builds the snapshot files `memory:why` reads)**

Run: `bash $D/hm.sh db:migrate | tee $D/out/migrate.txt; ls -la C:/Users/choey/AppData/Local/Temp/claude/382dcdc93219d62b/cd06f4ba-bc85-4d95-a290-51597b483a88/scratchpad/full/candidates/dogfood.sqlite`
Expected: `migrated …/proj/.harness-memory/memory.sqlite v22 → v24 (2 files)`, `  applied   023_signature_precision.sql`, `  applied   024_knowledge_kind_signal.sql`, `  backup    …/memory.sqlite.bak-v22`, `  snapshot  rebuilt`. The original dump under `scratchpad/full/candidates/` still shows 4,071,424 bytes and its Step 3 mtime.

- [ ] **Step 7: Write and run the copy writer (`copy-default/`, `copy-recommended/` — byte copies of the migrated database)**

Create `…/scratchpad/rc4/dogfood/write-copies.mjs`:

```js
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const D = "C:/Users/choey/AppData/Local/Temp/claude/382dcdc93219d62b/cd06f4ba-bc85-4d95-a290-51597b483a88/scratchpad/rc4/dogfood";
const SRC = join(D, "proj", ".harness-memory", "memory.sqlite"); // migrated to v24 in Step 6
const copies = {
  "copy-default": {}, // no auto_activate_types key → the default list (all five types)
  "copy-recommended": { auto_activate_types: ["pitfall", "policy", "workflow"] },
};
for (const [name, extraction] of Object.entries(copies)) {
  const dir = join(D, name, ".harness-memory");
  for (const d of ["", "snapshot", "ledger", "state", "queue", "raw", "locks", "logs"]) mkdirSync(join(dir, d), { recursive: true });
  copyFileSync(SRC, join(dir, "memory.sqlite"));
  // Only what the measurement varies; every other key is the rc.4 default (mergeConfig). full_sweep_per_run 1000: one run drains the backlog.
  const config = { schema: "config.v1", autonomy_level: "full", dream: { interval_hours: 6, full_sweep_per_run: 1000 }, extraction };
  writeFileSync(join(dir, "config.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8");
  console.log(name, JSON.stringify(config.extraction));
}
```

Run: `node $D/write-copies.mjs && ls -la $D/copy-default/.harness-memory/ $D/copy-recommended/.harness-memory/ && cmp $D/proj/.harness-memory/memory.sqlite $D/copy-default/.harness-memory/memory.sqlite && echo same`
Expected: two lines (`copy-default {}`, `copy-recommended {"auto_activate_types":["pitfall","policy","workflow"]}`); each listing shows `memory.sqlite` (the migrated size, larger than or equal to the dump's), `config.json` and the seven state directories; `same`.

- [ ] **Step 8: `hm doctor` and `hm status` after the migration**

Run:
```bash
bash $D/hm.sh doctor | tee $D/out/doctor-post.txt; echo "exit ${PIPESTATUS[0]}"
bash $D/hm.sh doctor --json > $D/out/doctor-post.json; node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const id of ["install.version","db.file","snapshot.active","config.auto_activate_types"]){const c=r.checks.find(c=>c.id===id);console.log(id,"→",c?c.status:"(absent)",c?c.summary:"",JSON.stringify(c?.detail??null))}' $D/out/doctor-post.json
bash $D/hm.sh status | tee $D/out/status-post.txt; bash $D/hm.sh status --json > $D/out/status-post.json; node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(JSON.stringify({version:r.version,counts:r.counts}))' $D/out/status-post.json
```
Expected: `install.version` warn with detail exactly `["autonomy_level standard → full", "hook registration differs (9 events)"]` (the schema line is gone); `db.file` ok, summary `memory.sqlite v24, db_generation N, quick_check ok, installed_version 0.6.0-rc.1` (the dump's `meta` row; `db:migrate` keeps it); `snapshot.active` ok (fresh); `config.auto_activate_types` absent (the effective list is the default, not empty). The status line now starts `active N (auto M) | candidates C | proposals P …` and still ends with ` | upgrade: run hm install`; `version.installed` is `"0.6.0-rc.1"`. Record `counts` (active, auto_active, candidates, open_proposals) and the line.

- [ ] **Step 9: Denominator — live rows and live signatures**

Run:
```bash
bash $D/hm.sh memory:list --limit 1000 --json > $D/out/live.json
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const m=r.memories;const by=s=>m.filter(x=>x.status===s).length;console.log(JSON.stringify({total:r.total,rows:m.length,active:by("active"),candidate:by("candidate"),stale:by("stale"),with_signature:m.filter(x=>x.triggerSignature!==null).length,active_with_signature:m.filter(x=>x.status==="active"&&x.triggerSignature!==null).length}))' $D/out/live.json
```
Expected: `with_signature` = **106** (the design's "106 live signatures"); `rows` well under 1000 (the limit is not clipping). Record every number.

- [ ] **Step 10: `memory:list --signature-unsupported` — the design's 17 of 106 is re-measured, not asserted**

Run:
```bash
bash $D/hm.sh memory:list --signature-unsupported --limit 1000 | tee $D/out/unsupported.txt | tail -n 1
bash $D/hm.sh memory:list --signature-unsupported --limit 1000 --json > $D/out/unsupported.json
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const m=r.memories;const by=s=>m.filter(x=>x.status===s).length;console.log(JSON.stringify({rows:m.length,skipped_without_evidence:r.skipped_without_evidence,active:by("active"),candidate:by("candidate"),stale:by("stale"),scenarios_present:m.some(x=>x.triggerSignature!==null&&x.triggerSignature.pattern==="scenarios"),substring_kind:m.filter(x=>x.triggerSignature?.pattern_kind==="substring").length,fired_rows:m.filter(x=>x.fireCount>0).length}))' $D/out/unsupported.json
```
Expected: the text ends with `skipped N rows without an evidence excerpt`; `rows` ≈ **17**, `scenarios_present` = **true**; `fired_rows` ≥ 2 (the design notes two never-touched active rows with 14 and 12 fires in this set). Record the numbers (including `skipped_without_evidence`) and the yes / no. A count other than 17 is not a failure of this task: Task 14's predicate (V13's `signatureSupported` over the 500-character excerpts, rows without an evidence excerpt skipped) may count differently from the design's SQL-side estimate — record both figures and the difference under "deviations"; nothing is changed here.

- [ ] **Step 11: `memory:list --never-fired`**

Run:
```bash
bash $D/hm.sh memory:list --never-fired --limit 1000 --json > $D/out/never-fired.json
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const m=r.memories;const by=s=>m.filter(x=>x.status===s).length;console.log(JSON.stringify({rows:m.length,active:by("active"),candidate:by("candidate"),stale:by("stale"),all_fire_count_zero:m.every(x=>x.fireCount===0),all_have_before_tool:m.every(x=>x.lifecycleTriggers.includes("before_tool"))}))' $D/out/never-fired.json
```
Expected: `all_fire_count_zero` and `all_have_before_tool` both `true`; the counts are recorded (no design figure pins them — the design's "21 never fired" counts active correction rows regardless of trigger, a different set by intent).

- [ ] **Step 12: `memory:why --prompt` — the lexical gates on the dump's active rows**

Run (three prompts; the file suffix is the word after `|`):
```bash
for p in "do we need a readme?|readme" "a|a" "need to ship the package|ship"; do P="${p%%|*}"; F="${p##*|}"
  bash $D/hm.sh memory:why --prompt "$P" | tee $D/out/why-$F.txt | grep -n "content stems\|lexical from database\|snapshot predates the database"
  bash $D/hm.sh memory:why --prompt "$P" --json > $D/out/why-$F.json
  node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(JSON.stringify({prompt:r.prompt,injected:r.activated.length,sources:r.activated.map(a=>a.source),kinds:r.suppressed_by_kind.map(k=>k.kind+" "+k.count),stems:r.content_stems,path_tokens:r.path_tokens,stale:r.snapshot.stale,snapshot_source:r.snapshot.source,lexical_source:r.lexical.source}))' $D/out/why-$F.json
done
```
Expected (design §3 / §9 on the 2026-11-27 dump): `"do we need a readme?"` → `stems` `["need","readme"]` (`do`, `we`, `a` are stop words, Task 10's `lexicalQueryTerms` pin), `injected` **≤ 1**, and at most 2 rows clear both lexical gates (the injected ones plus any row suppressed for a non-lexical reason such as `scope_mismatch`); `"a"` → `stems` `[]`, `injected` **0** (every candidate `retrieval_miss` / `low_coverage`); `"need to ship the package"` → `stems` `["need","ship","package"]`, `injected` **0**. For all three: `path_tokens` `[]`, `stale` `false`, `snapshot_source` and `lexical_source` `"file"` (Step 6 rebuilt the snapshot; `lexical from database` must not be printed). Record per prompt: injected count, count per suppression kind, stems as printed.

- [ ] **Step 13: `memory:stats`**

Run: `bash $D/hm.sh memory:stats | tee $D/out/stats.txt | grep -n "never fired\|^fires:\|^memories:"`
Expected: a line `never fired (before_tool rows): N`; a `fires: F on R row(s), overrides O` line (the design's dump figures: 184 fires, 0 overrides — the exact numbers are the dump's and are recorded). Note whether `N` equals Step 11's `rows` (it does when Task 14 counts the same live population; a difference is recorded, not fixed here).

- [ ] **Step 14: `hm dream` on `copy-default/` (the default allow-list) at 2026-12-26, then `hm status`**

Run:
```bash
HM_ROOT=$D/copy-default HM_NOW=2026-12-26T00:00:00Z HM_NO_PROVIDER=1 bash $D/hm.sh dream > $D/out/dream-default.txt; echo "exit $?"; cat $D/out/dream-default.txt
HM_ROOT=$D/copy-default HM_NOW=2026-12-26T00:00:00Z bash $D/hm.sh status | tee $D/out/status-dream-default.txt
HM_ROOT=$D/copy-default HM_NOW=2026-12-26T00:00:00Z bash $D/hm.sh status --json > $D/out/status-dream-default.json; node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(JSON.stringify({version:r.version,counts:r.counts,probe:r.probe?.result??null}))' $D/out/status-dream-default.json
```
Expected: exit 0; the first line `dream: provider none; inserted 0 episodes from queue, processed 0 runs, skipped 0, loops 1`, then — only when the dump holds due queued episodes — `  waiting: N episodes (no_provider)` and its guidance line (nothing was extracted); then `dream: ttl extended A, downgraded B, revalidate proposals C, staled D, staled unused: E` (the suffix appears because E > 0 — expectation E ≈ **21**, §5.1: every never-fired single-episode correction / failure row crossed its TTL by 2026-12-25), `  candidates rejected N, proposals expired N (staled by expiry N), merge proposals N, fix_signature N`, `  embedded 0, idle turns closed 0, gc …`, `  full sweep: activated N, superseded S, proposals closed P, errors 0` (expectation N ≈ **167**, §4.2 / §9: 173 eligible, 6 held in open contests), `  snapshot rebuilt`. The status line `active A (auto M) | candidates C | proposals P | queue 0 | last extraction … | probe missing | snapshot fresh | p95 - | upgrade: run hm install` still carries the suffix: the copy has no manifest, but the copied database's `meta.installed_version` is `0.6.0-rc.1` (the dump's `meta` row; `db:migrate` keeps it) and Task 16 compares `db.installedVersion ?? manifest?.version` — `--json` `version` = `{ running: "0.6.0-rc.4", manifest: null, installed: "0.6.0-rc.1" }`. `proposals P` may read `proposals P (N expiring)` (open proposals expiring within 7 days) and an `unreachable N` part may precede the suffix (`status.ts:54, :62`); neither is a deviation — the check is that the line ends with ` | upgrade: run hm install`. `queue 0` reads `queue 0 (waiting: no_provider)` exactly when the dream report printed its `waiting:` line (the worker's lease log line carries the reason); `last extraction` names the dump's own last run, not `never`. The second line `  probe: no extraction CLI found (claude or codex); install one or set HARNESS_MEMORY_CLAUDE_BIN` is the `missing` probe the no-provider drain wrote (`writeProbeCache(db, { at: now, result: "missing" })`, `src/dream/worker.ts:492-499`; no detail, so no ` — ` prefix). Neither is a deviation; record the counts. Record every count of the four `dream` lines, the status counts and the `version` object; a `  error:` line is recorded as a count only.

- [ ] **Step 15: `hm dream` on `copy-recommended/` (`["pitfall", "policy", "workflow"]`) at the same clock, then `hm status`**

Run:
```bash
HM_ROOT=$D/copy-recommended HM_NOW=2026-12-26T00:00:00Z HM_NO_PROVIDER=1 bash $D/hm.sh dream > $D/out/dream-recommended.txt; echo "exit $?"; cat $D/out/dream-recommended.txt
HM_ROOT=$D/copy-recommended HM_NOW=2026-12-26T00:00:00Z bash $D/hm.sh status | tee $D/out/status-dream-recommended.txt
HM_ROOT=$D/copy-recommended HM_NOW=2026-12-26T00:00:00Z bash $D/hm.sh status --json > $D/out/status-dream-recommended.json; node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(JSON.stringify({version:r.version,counts:r.counts,probe:r.probe?.result??null}))' $D/out/status-dream-recommended.json
```
Expected: the same line shapes as Step 14 (the status line's ` | upgrade: run hm install` suffix, the `probe missing` part and the `  probe: …` second line included — same database, same `meta.installed_version`); `full sweep: activated N` with N ≈ **38** (§9: 24 pitfall, 8 policy, 6 workflow eligible); `staled unused: E` equal to Step 14's E (§5.1 is level-dependent, not list-dependent); `candidates rejected` higher than Step 14's (the disabled-type candidates created before 2026-11-11 reach `retention.candidate_days` 45 in the same run); the status `candidates C` higher than Step 14's (the decision / architecture_constraint rows stay candidates). Record every count and the `version` object.

- [ ] **Step 16: Write `measurement.md` (numbers only)**

Create `C:/Users/choey/AppData/Local/Temp/claude/382dcdc93219d62b/cd06f4ba-bc85-4d95-a290-51597b483a88/scratchpad/rc4/dogfood/measurement.md` from this template, every `<…>` filled from `out/*` (no summaries, no ids, no command text, no excerpts):

```markdown
## Dogfood measurement (rc.4, local copy of the author's 2026-11-27 dump)

Measured on <YYYY-MM-DD> with `node dist/bin/harness-memory.js` at `0.6.0-rc.4` (commit <sha>) against a scratch copy of the dump (schema v22 → v24 through `hm db:migrate`, migrations 023 + 024; an rc.1 install manifest and an rc.1-shaped `config.json` with `autonomy_level: standard` reproduced the machine's install state; `CLAUDE_CONFIG_DIR` empty, so no auto-memory default was offered here). The dump stays on the author's machine.

| what | measured | design §9 expectation |
|---|---|---|
| `hm doctor` `install.version` before `db:migrate` | WARN `installed 0.6.0-rc.1, running 0.6.0-rc.4: run \`hm install --host claude\``; detail: <lines joined by `;`> | WARN naming `autonomy_level standard → full` (§6.1) |
| `hm doctor` `install.version` after `db:migrate` | WARN; detail: <lines>; `db.file` with `installed_version 0.6.0-rc.1` | same, schema line gone |
| `hm status` suffix | <present / absent>; `--json` `version` = <object> | `\| upgrade: run hm install` present |
| live rows | <rows> (active <a>, candidates <c>, stale <s>); with signature <n> (active with signature <m>) | 106 live signatures |
| `memory:list --signature-unsupported` | <n> rows (active <a> / candidate <c> / stale <s>); skipped without evidence <k>; `scenarios` among them: <yes / no>; <f> of them fired | 17 of 106, `scenarios` among them (§6.2) |
| `memory:list --never-fired` | <n> rows (active <a> / candidate <c> / stale <s>) | — (reported, no estimate) |
| `memory:stats` `never fired (before_tool rows)` | <n>; fires <f> on <r> rows, overrides <o> | — |
| `memory:why --prompt "do we need a readme?"` | injected <n>; retrieval_miss <a>, low_coverage <b>, scope_mismatch <c>, other <d>; stems: <…> | ≤ 1 injected, ≤ 2 above the gates (§3) |
| `memory:why --prompt "a"` | injected <n>; <kinds…> | 0 (§3) |
| `memory:why --prompt "need to ship the package"` | injected <n>; <kinds…> | 0 (§3) |

### `hm dream` at 2026-12-26T00:00:00Z (two copies of the migrated dump, `autonomy_level: full`, one run each, sweep budget 1000, no extraction provider)

| copy | `auto_activate_types` | full sweep: activated / superseded / proposals closed / errors | ttl extended / downgraded / revalidate / staled / staled unused | candidates rejected / proposals expired (staled by expiry) | `hm status` after: active (auto) / candidates / proposals | design expectation |
|---|---|---|---|---|---|---|
| `copy-default` | all five (key absent) | <n> / <s> / <p> / <e> | <a> / <b> / <c> / <d> / <u> | <r> / <x> (<y>) | <A> (<M>) / <C> / <P> | ≈ 167 activated, 6 left in open contests (§4.2); 21 staled unused (§5.1) |
| `copy-recommended` | pitfall, policy, workflow | <n> / <s> / <p> / <e> | <a> / <b> / <c> / <d> / <u> | <r> / <x> (<y>) | <A> (<M>) / <C> / <P> | 38 eligible (24 / 8 / 6) (§4.2 / §9); 21 staled unused (§5.1) |

`hm status --json` `version` after the run, both copies: <object> (expected `{ running: "0.6.0-rc.4", manifest: null, installed: "0.6.0-rc.1" }` — the copies have no manifest, but the copied database keeps the dump's `meta.installed_version`, so the ` | upgrade: run hm install` suffix stays).

Deviations from the design's figures: <none | one line per row that differs, with both numbers>.
Not measured here (needs live ledgers): the §1.4 cooldown on real sessions (design upper bound 184 → 113 fires), the §4.1 identical-command share of the 37 quick resolutions.
```

Expected: the file exists, every `<…>` is filled, and `grep -c "<" $D/measurement.md` prints `0`. This step ends with `measurement.md` in the scratch directory: the author reviews the section and decides whether and where it is posted — no `gh` command runs in this task.

- [ ] **Step 17: Prove nothing in the repository changed and nothing private left the scratch directory**

Run:
```bash
cd C:/Users/choey/harness-memory-repo && git status --porcelain && git log -1 --format='%h %s'
grep -rIl "dogfood.sqlite\|scratchpad/rc4/dogfood" --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.git --exclude=precision-0.6.0-rc.4-plan.md . ; echo "grep exit $?"
```
Expected: `git status --porcelain` prints nothing; the last commit is still Task 17's (this task makes no commit); the grep finds no repository file naming the dump or the scratch directory (`grep exit 1`). The one allowed mention is the assembled plan `docs/redesign/precision-0.6.0-rc.4-plan.md`, whose Task 18 text (this task) names both strings by design — the `--exclude` skips it, and `grep -l "dogfood.sqlite" docs/redesign/precision-0.6.0-rc.4-plan.md` printing that path (or nothing, when the plan is not yet in the tree) is expected, not a leak. At HEAD `05de1a2` the unexcluded grep already exits 1, so any other hit is something this task's run wrote and must be removed. The scratch directory `scratchpad/rc4/dogfood/` stays on the machine for the author (`proj/`, the two copies, `.bak-v22`, `out/*`, `measurement.md`); it is never copied into `test/fixtures/` or any committed path.
