/**
 * Pure read-path functions over snapshot rows: before_tool ranking/quotas/decisions, before_model
 * thresholds and fusion, session_start filters and digest, after_tool hints, the snapshot reader and
 * the shared rendering / tokenizer helpers.
 */

import { readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";

import { afterEach, describe, expect, test } from "vitest";

import { selectAfterToolHints } from "../src/activation/after-tool";
import { activateBeforeModel } from "../src/activation/before-model";
import { buildRecallIndex, RECALL_RENDERER_WORDS, RECALL_STOP_WORDS, recallProcessTerm } from "../src/activation/recall";
import { decideBeforeTool, type BeforeToolInput } from "../src/activation/before-tool";
import { applyBudget, isHostLoadedFile, itemFromSnapshotMemory, renderItemText, renderReason, stripControlCharacters } from "../src/activation/injection";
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
import { snapshotMemoryScore, trustMultiplier } from "../src/activation/scoring";
import { buildDigestMessage, selectSessionStartItems } from "../src/activation/session-start";
import {
  compileSnapshotRegexes,
  isActiveSnapshot,
  readActiveSnapshot,
  readLexicalSnapshot,
  requestReindex,
  scopeMatches,
  type LoadedSnapshot,
} from "../src/activation/snapshot-reader";
import { DEFAULT_CONFIG } from "../src/core/config";
import type { SnapshotMemory } from "../src/core/snapshot-types";
import {
  buildActiveSnapshot,
  buildLexicalSnapshot,
  createHarnessFixture,
  FIXTURE_NOW,
  fixtureMemory,
  fixtureRule,
  generateMemories,
  type HarnessFixture,
} from "./helpers/snapshot-fixture";

function load(memories: SnapshotMemory[], rules = [] as ReturnType<typeof fixtureRule>[], failureIndex: Record<string, string[]> = {}): LoadedSnapshot {
  const snapshot = buildActiveSnapshot({ memories, rules, failureIndex });
  return { snapshot, compiled: compileSnapshotRegexes(memories), stale: false, byId: new Map(memories.map((memory) => [memory.id, memory])) };
}

const emptyTail = { firedKeys: new Set<string>(), lastScopeRef: null as string | null, recentFires: new Map<string, string>() };

function bashInput(command: string, overrides: Partial<BeforeToolInput> = {}): BeforeToolInput {
  return { canonical: "bash", dialect: "bash", targetKind: "command", target: command, scopeRefs: [], permissionMode: "default", ...overrides };
}

describe("decideBeforeTool", () => {
  test("signature memories fire on a path-less command even with a narrow scope (R2), scope-less pitfalls need a global scope", () => {
    const narrowSignature = fixtureMemory({ id: "narrow-sig", scope_glob: "src/db/**", signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pm test" }, enforcement: "soft_deny" });
    const narrowPlain = fixtureMemory({ id: "narrow-plain", type: "pitfall", scope_glob: "src/db/**", lifecycle_triggers: ["before_tool"] });
    const globalPlain = fixtureMemory({ id: "global-plain", type: "pitfall", scope_glob: "**/*", lifecycle_triggers: ["before_tool"] });
    const loaded = load([narrowSignature, narrowPlain, globalPlain]);

    const decision = decideBeforeTool({ loaded, tailState: emptyTail, input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(decision.activated.map((item) => item.id)).toEqual(["narrow-sig", "global-plain"]);
    expect(decision.suppressed).toContainEqual(expect.objectContaining({ id: "narrow-plain", kind: "scope_mismatch" }));
    expect(decision.decision).toBe("deny");
    expect(decision.fired?.memory_ids).toEqual(["narrow-sig", "global-plain"]);

    // With scope refs that miss the narrow scope, the signature row is suppressed too (scope and signature are complementary, not conjunctive only when refs are absent).
    const withRefs = decideBeforeTool({ loaded, tailState: emptyTail, input: bashInput("npm test -- src/memory/a.test.ts", { scopeRefs: ["src/memory/a.test.ts"] }), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(withRefs.suppressed).toContainEqual(expect.objectContaining({ id: "narrow-sig", kind: "scope_mismatch" }));

    // lastScopeRef inside the scope adds the +0.25 bonus but never suppresses.
    const bonus = decideBeforeTool({ loaded, tailState: { firedKeys: new Set(), lastScopeRef: "src/db/store.ts", recentFires: new Map<string, string>() }, input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    const plain = decideBeforeTool({ loaded, tailState: emptyTail, input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(bonus.activated[0]!.score).toBeCloseTo(plain.activated[0]!.score + 0.25, 6);
  });

  test("ranking: deny > confirm > soft_deny > advise, signature match, human first, then score; quotas and budget apply", () => {
    const base = { signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pm test" } as const, type: "pitfall" as const };
    const adviseHuman = fixtureMemory({ id: "advise-human", ...base, authority: "human", enforcement: "advise", importance: 0.2 });
    const softAuto = fixtureMemory({ id: "soft-auto", ...base, enforcement: "soft_deny" });
    const softHuman = fixtureMemory({ id: "soft-human", ...base, authority: "human", enforcement: "soft_deny", importance: 0.1 });
    const softAutoHighScore = fixtureMemory({ id: "soft-auto-hi", ...base, enforcement: "soft_deny", importance: 0.99, validation_count: 3 });
    const denyPolicy = fixtureMemory({ id: "deny-policy", ...base, type: "policy", authority: "human", enforcement: "deny" });
    const loaded = load([adviseHuman, softAuto, softHuman, softAutoHighScore, denyPolicy]);

    const decision = decideBeforeTool({ loaded, tailState: emptyTail, input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    // deny first; then the pitfall quota (2) keeps the human soft_deny and the high-score auto one; advise and the low auto fall out.
    expect(decision.activated.map((item) => item.id)).toEqual(["deny-policy", "soft-human", "soft-auto-hi"]);
    expect(decision.suppressed).toContainEqual(expect.objectContaining({ id: "soft-auto", kind: "type_balance_limit" }));
    expect(decision.decision).toBe("deny");
    expect(decision.enforcement).toBe("deny");
    expect(decision.reason).toContain("blocked by a human-set policy");
    expect(decision.additionalContext).toContain("soft-human".length > 0 ? "PITFALL" : "");

    const tight = decideBeforeTool({
      loaded,
      tailState: emptyTail,
      input: bashInput("npm test"),
      config: { before_tool: { ...DEFAULT_CONFIG.before_tool, max_items: 1, max_bytes: 2048 } },
      now: FIXTURE_NOW,
    });
    expect(tight.activated.map((item) => item.id)).toEqual(["deny-policy"]);
    expect(tight.suppressed.filter((entry) => entry.kind === "budget_limit")).toHaveLength(2);

    const tinyBytes = decideBeforeTool({
      loaded,
      tailState: emptyTail,
      input: bashInput("npm test"),
      config: { before_tool: { ...DEFAULT_CONFIG.before_tool, max_items: 3, max_bytes: 10 } },
      now: FIXTURE_NOW,
    });
    expect(tinyBytes.activated).toEqual([]);
    expect(tinyBytes.decision).toBe("none");
    expect(tinyBytes.fired).toBeNull();
  });

  test("deny fires every time; soft_deny and confirm are excluded once fired for the same (memory|tool)", () => {
    const deny = fixtureMemory({ id: "deny-1", type: "policy", authority: "human", enforcement: "deny", signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "rm -rf" } });
    const soft = fixtureMemory({ id: "soft-1", enforcement: "soft_deny", signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "rm -rf" } });
    const confirm = fixtureMemory({ id: "confirm-1", type: "policy", authority: "human", enforcement: "confirm", signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "rm -rf" } });
    const loaded = load([deny, soft, confirm]);
    const fired = { firedKeys: new Set(["deny-1|bash", "soft-1|bash", "confirm-1|bash"]), lastScopeRef: null, recentFires: new Map<string, string>() };
    const decision = decideBeforeTool({ loaded, tailState: fired, input: bashInput("rm -rf dist"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(decision.activated.map((item) => item.id)).toEqual(["deny-1"]);
    expect(decision.suppressed.filter((entry) => entry.kind === "already_fired").map((entry) => entry.id).sort()).toEqual(["confirm-1", "soft-1"]);

    // Same memory, different tool → not excluded.
    const otherTool = decideBeforeTool({ loaded, tailState: { firedKeys: new Set(["soft-1|edit"]), lastScopeRef: null, recentFires: new Map<string, string>() }, input: bashInput("rm -rf dist"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(otherTool.activated.map((item) => item.id)).toContain("soft-1");
  });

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

  test("filters: status, ttl, trigger, relevant_tools (mcp prefix), signature target kind and signature-less types", () => {
    const stale = fixtureMemory({ id: "stale", status: "stale", signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pm test" } });
    const expired = fixtureMemory({ id: "expired", ttl_expires_at: "2026-11-01T00:00:00.000Z", signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pm test" } });
    const wrongTrigger = fixtureMemory({ id: "wrong-trigger", lifecycle_triggers: ["before_model"], signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pm test" } });
    const toolMismatch = fixtureMemory({ id: "tool-mismatch", relevant_tools: ["edit", "write"], scope_glob: "**/*" });
    const mcpOnly = fixtureMemory({ id: "mcp-only", relevant_tools: ["mcp"], scope_glob: "**/*" });
    const pathSig = fixtureMemory({ id: "path-sig", signature: { tool: "*", target: "path", pattern_kind: "glob", pattern: "**/*.env" } });
    const decision = fixtureMemory({ id: "decision-no-sig", type: "decision", scope_glob: "**/*" });
    const loaded = load([stale, expired, wrongTrigger, toolMismatch, mcpOnly, pathSig, decision]);

    const bash = decideBeforeTool({ loaded, tailState: emptyTail, input: bashInput("npm test"), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    const kinds = Object.fromEntries(bash.suppressed.map((entry) => [entry.id, entry.kind]));
    expect(kinds).toMatchObject({
      stale: "status_inactive",
      expired: "ttl_expired",
      "wrong-trigger": "trigger_mismatch",
      "tool-mismatch": "tool_mismatch",
      "mcp-only": "tool_mismatch",
      "path-sig": "signature_mismatch",
      "decision-no-sig": "signature_required",
    });
    expect(bash.activated).toEqual([]);

    const mcp = decideBeforeTool({
      loaded,
      tailState: emptyTail,
      input: { canonical: "mcp:github/create_issue", dialect: null, targetKind: "any", target: '{"title":"x"}', scopeRefs: [], permissionMode: null },
      config: DEFAULT_CONFIG,
      now: FIXTURE_NOW,
    });
    expect(mcp.activated.map((item) => item.id)).toEqual(["mcp-only"]);
  });

  test("policy rules join through the shared matcher and show up as rule items / rule codes", () => {
    const memory = fixtureMemory({ id: "pol-mem", type: "policy", authority: "human", enforcement: "confirm", scope_glob: "**/*", signature: { tool: "write|edit", target: "path", pattern_kind: "glob", pattern: "**/.env*" } });
    const derived = fixtureRule({ rule_code: "POL-pol-mem-before_tool", memory_id: "pol-mem", tool_pattern: "write|edit", target_kind: "path", pattern_kind: "glob", arg_pattern: "**/.env*", enforcement: "confirm", message: memory.summary });
    const manual = fixtureRule({ rule_code: "MANUAL_DB", scope_glob: "src/db/**", tool_pattern: "edit", enforcement: "advise", message: "Database edits need a migration file" });
    const loaded = load([memory], [derived, manual]);

    const env = decideBeforeTool({
      loaded,
      tailState: emptyTail,
      input: { canonical: "write", dialect: null, targetKind: "path", target: ".env", scopeRefs: [".env"], permissionMode: "default" },
      config: DEFAULT_CONFIG,
      now: FIXTURE_NOW,
    });
    expect(env.activated.map((item) => item.id)).toEqual(["pol-mem"]);
    expect(env.rules.map((rule) => rule.ruleCode)).toEqual(["POL-pol-mem-before_tool"]);
    expect(env.fired).toMatchObject({ memory_ids: ["pol-mem"], rule_codes: ["POL-pol-mem-before_tool"], decision: "ask" });

    const db = decideBeforeTool({
      loaded,
      tailState: emptyTail,
      input: { canonical: "edit", dialect: null, targetKind: "path", target: "src/db/store.ts", scopeRefs: ["src/db/store.ts"], permissionMode: "default" },
      config: DEFAULT_CONFIG,
      now: FIXTURE_NOW,
    });
    expect(db.activated.map((item) => item.id)).toEqual(["rule:MANUAL_DB"]);
    expect(db.decision).toBe("none");
    expect(db.additionalContext).toContain("Database edits need a migration file");
    expect(db.fired).toMatchObject({ memory_ids: [], rule_codes: ["MANUAL_DB"], delivery: "with_result" });
  });

  test("permission modes: dontAsk downgrades confirm, plan/default/acceptEdits keep ask", () => {
    const confirm = fixtureMemory({ id: "c", type: "policy", authority: "human", enforcement: "confirm", signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "git push --force" } });
    const loaded = load([confirm]);
    for (const [mode, expected] of [
      ["dontAsk", "deny"],
      ["bypassPermissions", "deny"],
      ["plan", "ask"],
      ["acceptEdits", "ask"],
      [null, "ask"],
    ] as const) {
      const decision = decideBeforeTool({ loaded, tailState: emptyTail, input: bashInput("git push --force", { permissionMode: mode }), config: DEFAULT_CONFIG, now: FIXTURE_NOW });
      expect(decision.decision, String(mode)).toBe(expected);
      expect(decision.downgraded).toBe(expected === "deny");
    }
  });
});

describe("activateBeforeModel", () => {
  const baseline = fixtureMemory({ id: "baseline", type: "policy", activation_class: "baseline", lifecycle_triggers: ["before_model", "session_start"], summary: "Always run eslint before committing", authority: "human" });
  const scoped = fixtureMemory({ id: "scoped", type: "workflow", scope_glob: "src/db/**", lifecycle_triggers: ["before_model"], summary: "Free sql.js statements in finally blocks", authority: "human" });
  const globalRow = fixtureMemory({ id: "global", type: "workflow", lifecycle_triggers: ["before_model"], summary: "Use pnpm instead of npm for every script", aliases: ["패키지 매니저"] });
  const hostLoaded = fixtureMemory({ id: "host", type: "workflow", lifecycle_triggers: ["before_model"], source_file: "CLAUDE.md", summary: "Use pnpm for scripts (CLAUDE.md copy)" });
  let fixture: HarnessFixture | null = null;

  afterEach(() => {
    fixture?.cleanup();
    fixture = null;
  });

  test("baseline always, lexical hits above min_score, host-loaded skipped, scope intersection required", async () => {
    fixture = createHarnessFixture({ memories: [baseline, scoped, globalRow, hostLoaded] });
    const loaded = readActiveSnapshot(fixture.paths, { spawnWorker: null })!;
    const lexical = await readLexicalSnapshot(fixture.paths);
    expect(lexical?.documentCount).toBe(4);

    const result = await activateBeforeModel({ loaded, lexical, prompt: "should I use pnpm or npm for scripts?", lastScopeRef: null, host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(result.items.map((item) => item.id)).toEqual(["baseline", "global"]);
    expect(result.suppressed).toContainEqual(expect.objectContaining({ id: "host", kind: "host_loaded" }));
    expect(result.suppressed).toContainEqual(expect.objectContaining({ id: "scoped", kind: "scope_mismatch" }));
    expect(result.text).toContain("[harness-memory] POLICY (human)");

    const korean = await activateBeforeModel({ loaded, lexical, prompt: "패키지 매니저는 뭘 써야 해?", lastScopeRef: null, host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(korean.items.map((item) => item.id)).toContain("global");

    const viaLastScope = await activateBeforeModel({ loaded, lexical, prompt: "finally blocks for statements?", lastScopeRef: "src/db/store.ts", host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(viaLastScope.items.map((item) => item.id)).toContain("scoped");

    const strict = await activateBeforeModel({ loaded, lexical, prompt: "unrelated question about pancakes", lastScopeRef: null, host: "claude-code", config: { before_model: { ...DEFAULT_CONFIG.before_model, min_score: 0.99 } }, now: FIXTURE_NOW });
    expect(strict.items.map((item) => item.id)).toEqual(["baseline"]);
    expect(strict.suppressed.filter((entry) => entry.kind === "retrieval_miss").length).toBeGreaterThanOrEqual(1);
  });

  test("a dense hit ≥ 0.80 rescues a lexical miss and fuses with RRF; below the threshold it does not", async () => {
    fixture = createHarnessFixture({ memories: [baseline, globalRow] });
    const loaded = readActiveSnapshot(fixture.paths, { spawnWorker: null })!;
    const lexical = await readLexicalSnapshot(fixture.paths);
    const dense = { topk: async () => ({ ids: ["global"], scores: [0.86] }) };
    const hit = await activateBeforeModel({ loaded, lexical, dense, prompt: "which tool installs packages here", lastScopeRef: null, host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(hit.denseUsed).toBe(true);
    expect(hit.items.map((item) => item.id)).toEqual(["baseline", "global"]);
    expect(hit.items[1]!.source).toBe("dense");

    const weak = { topk: async () => ({ ids: ["global"], scores: [0.5] }) };
    const miss = await activateBeforeModel({ loaded, lexical, dense: weak, prompt: "which tool installs packages here", lastScopeRef: null, host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(miss.items.map((item) => item.id)).toEqual(["baseline"]);

    const failing = { topk: async () => null };
    const noHelper = await activateBeforeModel({ loaded, lexical, dense: failing, prompt: "pnpm or npm", lastScopeRef: null, host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(noHelper.denseUsed).toBe(false);
    expect(noHelper.items.map((item) => item.id)).toContain("global");
    expect(noHelper.items.find((item) => item.id === "global")!.source).toBe("lexical");
  });

  test("budget: max_items and max_bytes cut the list in rank order", async () => {
    const many = Array.from({ length: 8 }, (_, index) => fixtureMemory({ id: `b-${String(index)}`, activation_class: "baseline", lifecycle_triggers: ["before_model"], importance: 0.1 * (index + 1) }));
    const loaded = load(many);
    const result = await activateBeforeModel({ loaded, lexical: null, prompt: "anything", lastScopeRef: null, host: "claude-code", config: { before_model: { ...DEFAULT_CONFIG.before_model, max_items: 3 } }, now: FIXTURE_NOW });
    expect(result.items).toHaveLength(3);
    expect(result.items.map((item) => item.id)).toEqual(["b-7", "b-6", "b-5"]);
    expect(result.suppressed.filter((entry) => entry.kind === "budget_limit")).toHaveLength(5);
    expect(result.recall).toEqual([]);
  });

  test("recall: at most two past-episode summaries after the memory items, within budget, never from the current session", async () => {
    const episodeOf = (id: string, session_key: string, closed_at: string, summary: string) => ({ id, session_key, host: "claude-code", closed_at, summary, summary_kind: "derived" as const, tools: ["bash"], scope_refs: [], failure_classes: [] });
    const index = await buildRecallIndex(
      [
        episodeOf("ep-a", "key-a", "2026-11-05T10:00:00.000Z", '"should we use pnpm or npm for the scripts" | tools bash×2'),
        episodeOf("ep-b", "key-b", "2026-11-04T10:00:00.000Z", '"pnpm scripts failed with npm" | failed exit_1 pm test → resolved | tools bash×3'),
        episodeOf("ep-c", "key-c", "2026-11-03T10:00:00.000Z", '"npm scripts, pnpm or yarn?" | tools bash×1'),
        episodeOf("ep-me", "key-me", "2026-11-06T10:00:00.000Z", '"use pnpm for the scripts" | tools bash×1'),
        episodeOf("ep-x", "key-x", "2026-11-02T10:00:00.000Z", '"draw the architecture diagram" | tools edit×3'),
      ],
      { dbGeneration: 7, builtAt: FIXTURE_NOW }
    );
    fixture = createHarnessFixture({ memories: [baseline, globalRow] });
    const loaded = readActiveSnapshot(fixture.paths, { spawnWorker: null })!;
    const lexical = await readLexicalSnapshot(fixture.paths);
    const prompt = "should I use pnpm or npm for scripts?";

    const result = await activateBeforeModel({ loaded, lexical, prompt, lastScopeRef: null, host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW, recall: index, sessionKey: "key-me" });
    expect(result.items.map((item) => item.id)).toEqual(["baseline", "global"]);
    expect(result.recall).toHaveLength(2);
    expect(result.recall.map((item) => item.id)).not.toContain("ep-me");
    expect(result.recall.map((item) => item.id)).not.toContain("ep-x");
    for (const item of result.recall) expect(item.score).toBeGreaterThanOrEqual(DEFAULT_CONFIG.before_model.recall.min_score);
    const lines = result.text!.split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain("[harness-memory] POLICY (human)");
    expect(lines[1]).toContain("[harness-memory] WORKFLOW");
    expect(lines[2]).toMatch(/^\[harness-memory\] RECALL 2026-11-0[345]: /);
    expect(lines[3]).toMatch(/^\[harness-memory\] RECALL 2026-11-0[345]: /);
    expect(Buffer.byteLength(lines.slice(2).join("\n"), "utf8")).toBeLessThanOrEqual(DEFAULT_CONFIG.before_model.recall.max_bytes);
    expect(Buffer.byteLength(result.text!, "utf8")).toBeLessThanOrEqual(DEFAULT_CONFIG.before_model.max_bytes);
    // Recall adds no enforced item: the memory list and suppression reasons are untouched.
    expect(result.suppressed.find((entry) => entry.id.startsWith("ep-"))).toBeUndefined();

    // Only what the memory items leave of the before_model byte budget is available to recall.
    const memoryBytes = Buffer.byteLength(lines.slice(0, 2).join("\n"), "utf8");
    const tight = await activateBeforeModel({ loaded, lexical, prompt, lastScopeRef: null, host: "claude-code", config: { before_model: { ...DEFAULT_CONFIG.before_model, max_bytes: memoryBytes + 20 } }, now: FIXTURE_NOW, recall: index, sessionKey: "key-me" });
    expect(tight.items.map((item) => item.id)).toEqual(["baseline", "global"]);
    expect(tight.recall).toEqual([]);
    expect(tight.text!.split("\n")).toHaveLength(2);

    // recall.max_items 1 / a null index / an empty prompt.
    const one = await activateBeforeModel({ loaded, lexical, prompt, lastScopeRef: null, host: "claude-code", config: { before_model: { ...DEFAULT_CONFIG.before_model, recall: { ...DEFAULT_CONFIG.before_model.recall, max_items: 1 } } }, now: FIXTURE_NOW, recall: index, sessionKey: "key-me" });
    expect(one.recall).toHaveLength(1);
    const none = await activateBeforeModel({ loaded, lexical, prompt, lastScopeRef: null, host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW, recall: null, sessionKey: "key-me" });
    expect(none.recall).toEqual([]);
    expect(none.text!.split("\n")).toHaveLength(2);
    const empty = await activateBeforeModel({ loaded, lexical, prompt: "", lastScopeRef: null, host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW, recall: index, sessionKey: "key-me" });
    expect(empty.recall).toEqual([]);
  });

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
    expect(two.suppressed).toContainEqual({ id: "nightly", kind: "low_coverage", reason: "no exact term match among 1 prefix hit(s) of 2 query terms (1–2-stem prompt)" });
    expect(two.suppressed.find((entry) => entry.id === "alias-only")?.kind).toBe("retrieval_miss");

    const one = await activateBeforeModel({ ...base, prompt: "release", config: DEFAULT_CONFIG });
    expect(one.items.map((item) => item.id).sort()).toEqual(["alias-only", "release"]);

    const open = await activateBeforeModel({ ...base, prompt: "vitest suite", config: OPEN_GATE });
    expect(open.items.map((item) => item.id)).toEqual(["release", "notes", "nightly"]);
  });

  test("coverage gate (Review Focus 1): a prompt with no content stems injects baseline rows only — every scoped row is a retrieval_miss, no low_coverage, no exception", async () => {
    // A Korean-summary row that contains the inflected function words `지금은` / `저는` verbatim (final review HOOK-1 / HOOK-5).
    const koNow = fixtureMemory({ id: "ko-now", type: "workflow", lifecycle_triggers: ["before_model"], summary: "저는 지금은 테스트 환경만 쓴다", details: "" });
    const { base } = await gateFixture([baseline, globalRow, koNow]);
    // `해줘` is a Korean request filler, `a` a 1-char Latin term, the English prompts are function words only (LEXICAL_STOP_WORDS, Task 10);
    // `지금은` / `저는` / `다시는` / `지금도` are inflected stop words — the query side tests the stop set against the particle-stripped stem too.
    for (const prompt of ["해줘", "a", "do we have it", "what is this", "지금은 해줘", "저는 지금은 뭐 해줘", "다시는 지금도"]) {
      expect(lexicalQueryTerms(prompt), prompt).toEqual([]);
      const result = await activateBeforeModel({ ...base, prompt, config: DEFAULT_CONFIG });
      expect(result.items.map((item) => item.id), prompt).toEqual(["baseline"]);
      expect(result.lexicalUsed, prompt).toBe(true);
      expect(result.suppressed.filter((entry) => entry.kind === "retrieval_miss").map((entry) => entry.id).sort(), prompt).toEqual(["alias-only", "global", "ko-now", "nightly", "notes", "release"]);
      expect(result.suppressed.filter((entry) => entry.kind === "low_coverage"), prompt).toEqual([]);
      expect(result.diagnostics.near_misses, prompt).toEqual([]);
    }
    // In the ≥ 3-stem regime the stop-word stem `지금` no longer counts as a matched stem: `테스트` alone is one of three.
    const three = await activateBeforeModel({ ...base, prompt: "지금은 테스트 스크립트 돌려", config: DEFAULT_CONFIG });
    expect(lexicalQueryTerms("지금은 테스트 스크립트 돌려")).toEqual(["테스트", "스크립트", "돌려"]);
    expect(three.items.map((item) => item.id)).toEqual(["baseline"]);
    expect(three.suppressed.find((entry) => entry.id === "ko-now")).toEqual({ id: "ko-now", kind: "low_coverage", reason: "matched 1 of 3 query terms" });
  });

  test("coverage gate (final review HOOK-4): a raised min_term_matches is capped at the prompt's own stem count, so a 3-stem prompt can still inject a row matching all three", async () => {
    const { base } = await gateFixture();
    const strict = { before_model: { ...DEFAULT_CONFIG.before_model, min_term_matches: 5 } };
    const result = await activateBeforeModel({ ...base, prompt: "release vitest suite", config: strict });
    expect(lexicalQueryTerms("release vitest suite")).toEqual(["release", "vitest", "suite"]);
    expect(result.items.map((item) => item.id)).toEqual(["release", "alias-only"]);
    expect(result.suppressed).toContainEqual({ id: "notes", kind: "low_coverage", reason: "matched 1 of 3 query terms" });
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
});

describe("session start and after tool", () => {
  test("selectSessionStartItems keeps baseline/decision/constraint/workflow rows that opt into session_start", () => {
    const rows = [
      fixtureMemory({ id: "baseline", type: "policy", activation_class: "baseline", lifecycle_triggers: ["session_start"] }),
      fixtureMemory({ id: "decision", type: "decision", lifecycle_triggers: ["session_start"] }),
      fixtureMemory({ id: "constraint", type: "architecture_constraint", lifecycle_triggers: ["session_start"], importance: 0.9 }),
      fixtureMemory({ id: "workflow", type: "workflow", lifecycle_triggers: ["session_start"] }),
      fixtureMemory({ id: "pitfall", type: "pitfall", lifecycle_triggers: ["session_start"] }),
      fixtureMemory({ id: "no-trigger", type: "decision", lifecycle_triggers: ["before_model"] }),
      fixtureMemory({ id: "agents", type: "workflow", lifecycle_triggers: ["session_start"], source_file: "docs/AGENTS.md" }),
      fixtureMemory({ id: "claude", type: "workflow", lifecycle_triggers: ["session_start"], source_file: ".claude/CLAUDE.md" }),
    ];
    const result = selectSessionStartItems({ loaded: load(rows), host: "claude-code", config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    // baseline first, then score (constraint has the highest importance), then the id tie-break.
    expect(result.items.map((item) => item.id)).toEqual(["baseline", "constraint", "agents", "decision", "workflow"]);
    const kinds = Object.fromEntries(result.suppressed.map((entry) => [entry.id, entry.kind]));
    expect(kinds).toMatchObject({ pitfall: "type_excluded", "no-trigger": "trigger_mismatch", claude: "host_loaded" });

    const codex = selectSessionStartItems({ loaded: load(rows), host: "codex", config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(codex.items.map((item) => item.id)).toContain("claude");
    expect(codex.items.map((item) => item.id)).not.toContain("agents");
  });

  test("buildDigestMessage is throttled per day and silent when nothing is pending", () => {
    expect(buildDigestMessage({ open_proposals: 0, expiring_7d: 0 }, undefined, FIXTURE_NOW)).toBeNull();
    expect(buildDigestMessage({ open_proposals: 1, expiring_7d: 0 }, undefined, FIXTURE_NOW)).toBe("harness-memory: 1 proposal open — run `hm review`");
    expect(buildDigestMessage({ open_proposals: 2, expiring_7d: 2 }, "2026-11-07", FIXTURE_NOW)).toContain("2 proposals open, 2 expiring");
    expect(buildDigestMessage({ open_proposals: 2, expiring_7d: 2 }, "2026-11-08", FIXTURE_NOW)).toBeNull();
  });

  test("selectAfterToolHints follows failure_index, respects relevant_tools and the 2 / 1 KB budget", () => {
    const rows = [
      fixtureMemory({ id: "h1", lifecycle_triggers: ["after_tool"], failure_classes: ["enoent"], importance: 0.9 }),
      fixtureMemory({ id: "h2", lifecycle_triggers: ["after_tool"], failure_classes: ["enoent"], importance: 0.5 }),
      fixtureMemory({ id: "h3", lifecycle_triggers: ["after_tool"], failure_classes: ["enoent"], importance: 0.7 }),
      fixtureMemory({ id: "edit-only", lifecycle_triggers: ["after_tool"], failure_classes: ["enoent"], relevant_tools: ["edit"], importance: 0.99 }),
      fixtureMemory({ id: "inactive", status: "stale", failure_classes: ["enoent"] }),
    ];
    const loaded = load(rows, [], { enoent: ["edit-only", "h1", "h2", "h3", "inactive", "missing-id"] });
    const result = selectAfterToolHints({ loaded, failureClass: "enoent", canonical: "bash", config: DEFAULT_CONFIG, now: FIXTURE_NOW });
    expect(result.items.map((item) => item.id)).toEqual(["h1", "h3"]);
    expect(result.skipped.sort()).toEqual(["edit-only", "h2", "inactive", "missing-id"]);
    expect(selectAfterToolHints({ loaded, failureClass: "timeout", canonical: "bash", config: DEFAULT_CONFIG, now: FIXTURE_NOW }).items).toEqual([]);
  });
});

describe("snapshot reader", () => {
  let fixture: HarnessFixture | null = null;

  afterEach(() => {
    fixture?.cleanup();
    fixture = null;
  });

  test("validates the schema, precompiles regexes and detects staleness", () => {
    const memory = fixtureMemory({ id: "m", scope_glob: "src/**/*.ts", signature: { tool: "edit", target: "path", pattern_kind: "glob", pattern: "**/*.sqlite" } });
    fixture = createHarnessFixture({ memories: [memory] });
    const loaded = readActiveSnapshot(fixture.paths, { spawnWorker: null });
    expect(loaded).not.toBeNull();
    expect(loaded!.stale).toBe(false);
    // regexes are compiled lazily: nothing before the first scope check, cached afterwards
    expect(loaded!.compiled.scopeRegex.size).toBe(0);
    expect(scopeMatches(loaded!, memory, "src/db/store.ts")).toBe(true);
    expect(loaded!.compiled.scopeRegex.get("m")).toBeInstanceOf(RegExp);
    expect(loaded!.compiled.scopeRegex.size).toBe(1);
    const eager = compileSnapshotRegexes(loaded!.snapshot.memories);
    expect(eager.scopeRegex.get("m")).toBeInstanceOf(RegExp);
    expect(eager.signatureRegex.get("m")).toBeInstanceOf(RegExp);
    expect(scopeMatches(loaded!, memory, "docs/readme.md")).toBe(false);
    expect(scopeMatches(loaded!, memory, "src\\db\\store.ts")).toBe(true);

    fixture.touchDb();
    const spawns: string[] = [];
    const stale = readActiveSnapshot(fixture.paths, { spawnWorker: (command) => (spawns.push(command), 1) });
    expect(stale!.stale).toBe(true);
    expect(spawns).toEqual(["reindex"]);

    expect(isActiveSnapshot({ schema: "active.v1" })).toBe(false);
    expect(isActiveSnapshot(JSON.parse(readFileSync(fixture.paths.snapshotActive, "utf8")))).toBe(true);
  });

  test("requestReindex is throttled by the touch file and skipped without a database", () => {
    fixture = createHarnessFixture({ memories: [] });
    const spawns: string[] = [];
    const spawnWorker = (command: string): number => (spawns.push(command), 1);
    expect(requestReindex(fixture.paths, { spawnWorker, nowMs: Date.parse(FIXTURE_NOW) })).toBe(true);
    expect(requestReindex(fixture.paths, { spawnWorker, nowMs: Date.parse(FIXTURE_NOW) + 30_000 })).toBe(false);
    const old = new Date(Date.parse(FIXTURE_NOW) - 120_000);
    utimesSync(fixture.paths.reindexRequested, old, old);
    expect(requestReindex(fixture.paths, { spawnWorker, nowMs: Date.parse(FIXTURE_NOW) })).toBe(true);
    expect(spawns).toEqual(["reindex", "reindex"]);
    expect(statSync(fixture.paths.reindexRequested).mtimeMs).toBeGreaterThan(old.getTime());

    const noDb = createHarnessFixture({ withDb: false, withActive: false });
    try {
      expect(requestReindex(noDb.paths, { spawnWorker })).toBe(false);
      expect(readActiveSnapshot(noDb.paths, { spawnWorker })).toBeNull();
      expect(spawns).toHaveLength(2);
    } finally {
      noDb.cleanup();
    }
  });

  test("readLexicalSnapshot returns null for a missing or malformed file", async () => {
    fixture = createHarnessFixture({ memories: [], withLexical: false });
    expect(await readLexicalSnapshot(fixture.paths)).toBeNull();
    writeFileSync(fixture.paths.snapshotLexical, JSON.stringify({ schema: "lexical.v1", index: "nope", recent_summaries: [] }), "utf8");
    expect(await readLexicalSnapshot(fixture.paths)).toBeNull();
  });

  test("an index built with MiniSearch defaults (no tokenizer stamp) is queried with default tokenization", async () => {
    const memory = fixtureMemory({ id: "camel", summary: "Call getUserName before rendering", details: "", aliases: ["테스트를"] });
    fixture = createHarnessFixture({ memories: [memory], withLexical: false });
    writeFileSync(fixture.paths.snapshotLexical, JSON.stringify(buildLexicalSnapshot([memory], [], { defaultTokenizer: true })), "utf8");
    const searcher = await readLexicalSnapshot(fixture.paths);
    expect(searcher?.tokenizer).toBeUndefined();
    expect(searcher!.search("getUserName", 5).map((hit) => hit.id)).toEqual(["camel"]);
    expect(searcher!.search("테스트를", 5).map((hit) => hit.id)).toEqual(["camel"]);

    writeFileSync(fixture.paths.snapshotLexical, JSON.stringify(buildLexicalSnapshot([memory])), "utf8");
    const stamped = await readLexicalSnapshot(fixture.paths);
    expect(stamped?.tokenizer).toBe(LEXICAL_TOKENIZER_ID);
    expect(stamped!.search("user name", 5).map((hit) => hit.id)).toEqual(["camel"]);
    expect(stamped!.search("테스트", 5).map((hit) => hit.id)).toEqual(["camel"]);
  });
});

describe("injection helpers, scoring and tokenizer", () => {
  test("renderItemText / renderReason / applyBudget", () => {
    const memory = fixtureMemory({ id: "x", type: "architecture_constraint", authority: "auto", summary: "Keep adapters thin", details: "Boundaries stay in src/adapters.", contested: 1 });
    const item = itemFromSnapshotMemory(memory, { score: 1, source: "scope" });
    expect(item.text).toBe("[harness-memory] CONSTRAINT (auto, provisional): Keep adapters thin — Boundaries stay in src/adapters.");
    expect(item.contested).toBe(false);
    const contestedHuman = itemFromSnapshotMemory({ ...memory, authority: "human", enforcement: "advise" }, { score: 1, source: "scope" });
    expect(contestedHuman.text).toContain("(human, contested)");
    expect(renderReason(item, "soft_deny").endsWith("call the tool again to proceed.")).toBe(true);
    expect(renderReason({ ...item, text: "x".repeat(900) }, "confirm").length).toBeLessThanOrEqual(600);
    expect(renderItemText({ type: "policy", authority: "human", unconfirmed: true, summary: "S", details: "", contested: false })).toBe("[harness-memory] POLICY (human, unconfirmed import): S");

    const budget = applyBudget([item, item, item], 2, 10_000);
    expect(budget.included).toHaveLength(2);
    expect(budget.dropped).toHaveLength(1);
    expect(applyBudget([item], 5, item.bytes - 1).included).toEqual([]);
    expect(applyBudget([item, item], 5, item.bytes * 2).included).toHaveLength(1);
  });

  test("rendered text drops ANSI escapes and control characters, so a row shows exactly its visible text", () => {
    const text = renderItemText({
      type: "workflow",
      authority: "human",
      unconfirmed: false,
      summary: "Run pnpm test\u001b[2K\u001b[1A before\u0007 committing",
      details: "\u001b[31mred\u001b[0m\ttext\u000b",
      contested: false,
    });
    expect(text).toBe("[harness-memory] WORKFLOW (human): Run pnpm test before committing — red text");
    expect(text).not.toMatch(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/);
    const item = itemFromSnapshotMemory(fixtureMemory({ summary: "Keep going\u001b[2K", details: "" }), { score: 1, source: "scope" });
    expect(renderReason(item, "soft_deny")).not.toContain("\u001b");
    expect(stripControlCharacters("a\u0085b\u009bc\u007fd")).toBe("abcd");
    expect(stripControlCharacters("plain\n\ttext")).toBe("plain\n\ttext");
  });

  test("isHostLoadedFile per host; scoring trust ladder", () => {
    expect(isHostLoadedFile("claude-code", "CLAUDE.md")).toBe(true);
    expect(isHostLoadedFile("claude-code", "sub/dir/claude.local.md")).toBe(true);
    expect(isHostLoadedFile("claude-code", "AGENTS.md")).toBe(false);
    expect(isHostLoadedFile("codex", "AGENTS.md")).toBe(true);
    expect(isHostLoadedFile("import", "CLAUDE.md")).toBe(false);
    expect(isHostLoadedFile("claude-code", null)).toBe(false);

    const now = Date.parse(FIXTURE_NOW);
    const human = fixtureMemory({ authority: "human", importance: 1, confidence: 1, updated_at: FIXTURE_NOW });
    expect(snapshotMemoryScore(human, now)).toBeCloseTo(1, 6);
    expect(trustMultiplier("auto", 0)).toBe(0.65);
    expect(trustMultiplier("auto", 1)).toBe(0.8);
    expect(trustMultiplier("auto", 5)).toBe(0.95);
    const old = fixtureMemory({ authority: "auto", validation_count: 1, importance: 1, confidence: 1, updated_at: "2020-01-01T00:00:00.000Z" });
    expect(snapshotMemoryScore(old, now)).toBeCloseTo(0.75 * 0.8, 6);
  });

  test("snapshot tokenizer strips Korean particles and keeps code identifiers", () => {
    expect(stripHangulParticles("테스트를")).toBe("테스트");
    expect(stripHangulParticles("스크립트에서는")).toBe("스크립트");
    expect(stripHangulParticles("회의")).toBe("회의");
    expect(stripHangulParticles("어린이를")).toBe("어린");
    expect(snapshotTokenize("getUserName 테스트를 run_tests")).toEqual(["get", "user", "name", "테스트", "테스트를", "run", "tests"]);
    expect(normalizeLexicalScore(0)).toBe(0);
    expect(normalizeLexicalScore(1)).toBeCloseTo(0.5, 6);
  });
});

describe("lexical query hygiene (rc.4 §3.1–3.2)", () => {
  let fixture: HarnessFixture | null = null;

  afterEach(() => {
    fixture?.cleanup();
    fixture = null;
  });

  test("lexicalProcessQueryTerm drops stop words in both scripts (stem and original form) and 1-char Latin terms; Hangul of any length stays", () => {
    for (const word of ["the", "do", "a", "we", "about", "again", "please"]) expect(lexicalProcessQueryTerm(word), word).toBeNull();
    for (const word of ["그", "이", "것", "또는", "그리고", "하지만", "하지", "다시", "어떻게", "해줘", "해주세요", "주세요", "있다", "되다"]) expect(lexicalProcessQueryTerm(word), word).toBeNull();
    // final review HOOK-1: an inflected stop word is judged on its particle-stripped stem too (snapshotTokenize emits stem + original, so the original must go as well)
    for (const word of ["지금은", "지금도", "다시는", "그리고는"]) expect(lexicalProcessQueryTerm(word), word).toBeNull();
    for (const word of ["지금은", "지금도", "다시는"]) expect(recallProcessTerm(word), word).toBeNull();
    // HOOK-5: the one-syllable function words cannot be stripped (the stem would be one syllable), so their common inflected forms are listed
    for (const word of ["것을", "것이", "것은", "것도", "수가", "수는", "등을", "등의", "등은", "저는", "이는", "그는", "제가", "저희"]) expect(lexicalProcessQueryTerm(word), word).toBeNull();
    expect(lexicalProcessQueryTerm("테스트를")).toBe("테스트를");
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
    // deferred T10 F1: one strip per raw token — exactly the first term snapshotTokenize emits, so 고양이에게는 folds onto 고양이, never 고양
    expect(lexicalQueryTerms("고양이에게는")).toEqual(["고양이"]);
    // HOOK-5: `등을` is a listed inflected function word; `확인해줘` itself shows the `-해줘` suffix is stopped only as a standalone token
    expect(lexicalQueryTerms("등을 확인해줘")).toEqual(["확인해줘"]);
    // final fix-up RR-4: `수도` is the content noun (capital city, water supply) at least as often as `수 + 도`, so it is not stopped
    expect(LEXICAL_STOP_WORDS.has("수도")).toBe(false);
    expect(lexicalQueryTerms("수도 요금 처리 스크립트")).toEqual(["수도", "요금", "처리", "스크립트"]);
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
      fixtureMemory({ id: "ko-menu", summary: "메뉴 변경은 디자인 리뷰를 거친다", details: "지금은 메뉴 변경을 받지 않는다" }),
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
    // HOOK-1: an inflected stop word in the query (`지금은`) hits nothing, even a row that contains it verbatim
    expect(ids("지금은 해줘")).toEqual([]);
    expect(ids("지금은 메뉴 바꿔줘")).toEqual(["ko-menu"]);
  });
});
