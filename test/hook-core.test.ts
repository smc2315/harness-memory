/**
 * In-process hook runs with synthetic Claude Code stdin against a fixture snapshot (plan §4 B2 tests).
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { createRuntime, runHook, spawnedByWorker, summarizeHookResult, WORKER_PID_MAX_AGE_MS, type HookResult } from "../src/adapters/hook-core";
import type { BeforeModelDiagnostics } from "../src/activation/before-model";
import { formatHookLogLine } from "../src/adapters/hook-io";
import { parseHookLogLine } from "../src/cli/lib/hooks-log";
import { normalizeClaudeCode, renderClaudeCode } from "../src/adapters/hosts/claude-code";
import type { EpisodeDescriptor } from "../src/core/episode-types";
import type { ClaudeCodeHookStdin, NormalizedHookInput } from "../src/core/hook-types";
import { LEDGER_LIMITS, type FiredLine, type PromptLine, type SessionState, type ToolFailLine, type ToolOkLine } from "../src/core/ledger-types";
import { episodeId } from "../src/core/ids";
import { resolveWorkspace } from "../src/core/workspace";
import { appendLedgerLine } from "../src/dream/ledger";
import { main } from "../src/hook";
import { readSessionState, sessionMoved, writeSessionState } from "../src/adapters/session-state";
import { assistantLine, promptLine } from "./helpers/ledger-fixture";
import { writeLinkedWorktree } from "./helpers/worktree-fixture";
import {
  bashStdin,
  claudeStdin,
  createHarnessFixture,
  FIXTURE_NOW,
  FIXTURE_SESSION_ID,
  fixtureMemory,
  fixtureRule,
  isoBefore,
  recordingRuntime,
  writeStdin,
  type HarnessFixture,
  type RecordingRuntime,
} from "./helpers/snapshot-fixture";

const envPolicy = fixtureMemory({
  id: "11111111-env-policy",
  type: "policy",
  authority: "human",
  enforcement: "confirm",
  policy_subtype: "hard",
  knowledge_kind: "manual",
  summary: "Never write secrets into .env files from the agent",
  details: "Secrets go through the vault CLI; .env edits need a human.",
  signature: { tool: "write|edit", target: "path", pattern_kind: "glob", pattern: "**/.env*" },
  lifecycle_triggers: ["before_tool"],
  importance: 0.9,
  confidence: 0.95,
});

const seedPitfall = fixtureMemory({
  id: "22222222-seed-pitfall",
  type: "pitfall",
  authority: "auto",
  enforcement: "soft_deny",
  knowledge_kind: "correction",
  summary: "Run scripts/seed.js before the test script",
  details: "The integration tests read seeded rows; without the seed step the suite fails with empty tables.",
  signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pm test" },
  lifecycle_triggers: ["before_tool", "before_model"],
  aliases: ["시드 스크립트", "테스트 전 시드", "seed first"],
  importance: 0.7,
  confidence: 0.85,
});

const adviseWorkflow = fixtureMemory({
  id: "33333333-push-workflow",
  type: "workflow",
  authority: "human",
  enforcement: "advise",
  knowledge_kind: "manual",
  summary: "Run the full test suite before pushing",
  details: "CI is slow; pushing red commits blocks the team.",
  signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "git push" },
  lifecycle_triggers: ["before_tool"],
});

const startupDecision = fixtureMemory({
  id: "44444444-startup-decision",
  type: "decision",
  authority: "human",
  activation_class: "startup",
  knowledge_kind: "decision",
  summary: "We decided to use sql.js instead of better-sqlite3 for portability",
  details: "No native build step on install.",
  lifecycle_triggers: ["session_start", "before_model"],
  importance: 0.8,
  confidence: 0.9,
});

const beforeToolOnlyPitfall = fixtureMemory({
  id: "55555555-bt-only",
  type: "pitfall",
  summary: "Do not run migrations against the production database",
  details: "Use the staging copy.",
  scope_glob: "src/db/**",
  lifecycle_triggers: ["before_tool"],
});

const hostLoadedRow = fixtureMemory({
  id: "66666666-claude-md",
  type: "workflow",
  authority: "human",
  activation_class: "startup",
  summary: "Prefer small commits (from CLAUDE.md)",
  details: "",
  source_file: "CLAUDE.md",
  lifecycle_triggers: ["session_start", "before_model"],
});

const scopedConvention = fixtureMemory({
  id: "77777777-scoped-convention",
  type: "workflow",
  authority: "human",
  knowledge_kind: "convention",
  summary: "Free every sql.js statement in a finally block after prepare",
  details: "Leaked statements keep the database file locked on Windows.",
  scope_glob: "src/db/**",
  lifecycle_triggers: ["before_model"],
});

const failureHint = fixtureMemory({
  id: "88888888-enoent-hint",
  type: "pitfall",
  authority: "auto",
  knowledge_kind: "failure_resolution",
  summary: "Install dependencies with npm ci before running the CLI",
  details: "ENOENT on package.json means the command ran outside the repo root.",
  lifecycle_triggers: ["after_tool"],
  failure_classes: ["enoent"],
});

const ALL_MEMORIES = [envPolicy, seedPitfall, adviseWorkflow, startupDecision, beforeToolOnlyPitfall, hostLoadedRow, scopedConvention, failureHint];

function normalize(stdin: ClaudeCodeHookStdin): NormalizedHookInput {
  const input = normalizeClaudeCode(stdin, null);
  if (input === null) throw new Error(`cannot normalize ${stdin.hook_event_name}`);
  return input;
}

describe("hook core (in-process, synthetic Claude Code stdin)", () => {
  let fixture: HarnessFixture;
  let recording: RecordingRuntime;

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

  async function run(stdin: ClaudeCodeHookStdin): Promise<HookResult> {
    const input = normalize(stdin);
    return runHook(input.event, input, recording.runtime);
  }

  beforeEach(() => {
    fixture = createHarnessFixture({
      memories: ALL_MEMORIES,
      failureIndex: { enoent: [failureHint.id] },
      counts: { open_proposals: 3, expiring_7d: 1 },
    });
    recording = recordingRuntime(fixture);
  });

  afterEach(() => {
    fixture.cleanup();
  });

  test("s03: writing .env hits the confirm policy → ask with a reason and a systemMessage", async () => {
    const result = await run(writeStdin(fixture, ".env", "SECRET=1"));
    expect(result.status).toBe("ok");
    expect(result.decision).toBe("ask");
    expect(result.enforcement).toBe("confirm");
    expect(result.delivery).toBe("before");
    expect(result.reason).toContain("[harness-memory] POLICY (human)");
    expect(result.reason).toContain("Never write secrets");
    expect(result.systemMessage).toBe(`harness-memory: policy ${envPolicy.id.slice(0, 8)} fired (confirm)`);
    expect(result.activated).toEqual([envPolicy.id]);

    const stdout = renderClaudeCode(result);
    expect(stdout?.hookSpecificOutput).toMatchObject({ hookEventName: "PreToolUse", permissionDecision: "ask" });
    expect(stdout?.hookSpecificOutput?.permissionDecisionReason?.length ?? 0).toBeLessThanOrEqual(600);

    const fired = fixture.readLedger().filter((line): line is FiredLine => line.kind === "fired");
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({
      memory_ids: [envPolicy.id],
      tool: "write",
      decision: "ask",
      delivery: "before",
      enforcement: "confirm",
      signature_keys: [envPolicy.signature!.signature_key],
    });
    expect(fired[0]!.target_digest).toBe(".env");
  });

  test("soft_deny: the first `npm test` is denied, the same-turn retry passes, both leave the right ledger trail", async () => {
    await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "run the tests", prompt_id: "p-1" }));

    const first = await run(bashStdin(fixture, "npm test"));
    expect(first.decision).toBe("deny");
    expect(first.enforcement).toBe("soft_deny");
    expect(first.delivery).toBe("before");
    expect(first.reason).toContain("PITFALL (auto, provisional)");
    expect(first.reason).toContain("call the tool again to proceed");
    expect(first.systemMessage).toContain("fired (soft_deny)");
    const stdout = renderClaudeCode(first);
    expect(stdout?.hookSpecificOutput?.permissionDecision).toBe("deny");

    const retry = await run(bashStdin(fixture, "npm test"));
    expect(retry.decision).toBe("none");
    expect(retry.activated).toEqual([]);
    expect(retry.detail.suppressed).toEqual(expect.arrayContaining([expect.objectContaining({ id: seedPitfall.id, kind: "already_fired" })]));
    expect(renderClaudeCode(retry)).toEqual({});

    const fired = fixture.readLedger().filter((line): line is FiredLine => line.kind === "fired");
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({ enforcement: "soft_deny", decision: "deny", tool: "bash", turn_key: "p-1" });
    expect(fired[0]!.signature_keys).toEqual([seedPitfall.signature!.signature_key]);

    // A different package manager spelling is the same canonical command → still the same turn's retry.
    const pnpm = await run(bashStdin(fixture, "pnpm test"));
    expect(pnpm.decision).toBe("none");
  });

  test("a manual soft_deny rule without a memory row also fires once per turn: the same-turn retry passes with an already_fired suppression", async () => {
    const manualRule = fixtureRule({
      rule_code: "MANUAL_PRUNE",
      memory_id: null,
      tool_pattern: "bash",
      target_kind: "command",
      pattern_kind: "cmd",
      arg_pattern: "docker system prune",
      enforcement: "soft_deny",
      message: "Pruning docker state needs a human",
    });
    const own = createHarnessFixture({ memories: ALL_MEMORIES, rules: [manualRule] });
    const ownRecording = recordingRuntime(own);
    const runOwn = async (stdin: ClaudeCodeHookStdin): Promise<HookResult> => {
      const input = normalize(stdin);
      return runHook(input.event, input, ownRecording.runtime);
    };
    try {
      await runOwn(claudeStdin(own, "UserPromptSubmit", { prompt: "clean up docker", prompt_id: "p-9" }));
      const first = await runOwn(bashStdin(own, "docker system prune"));
      expect(first.decision).toBe("deny");
      expect(first.enforcement).toBe("soft_deny");
      expect(first.activated).toContain("rule:MANUAL_PRUNE");

      const retry = await runOwn(bashStdin(own, "docker system prune"));
      expect(retry.decision).toBe("none");
      expect(retry.activated).toEqual([]);
      expect(retry.detail.suppressed).toEqual(expect.arrayContaining([expect.objectContaining({ id: "rule:MANUAL_PRUNE", kind: "already_fired" })]));

      const fired = own.readLedger().filter((line): line is FiredLine => line.kind === "fired");
      expect(fired).toHaveLength(1);
      expect(fired[0]).toMatchObject({ memory_ids: [], rule_codes: ["MANUAL_PRUNE"], tool: "bash", decision: "deny", enforcement: "soft_deny" });
    } finally {
      own.cleanup();
    }
  });

  test("advise cooldown (rc.4 §1.4): an auto advise row fires once per advise_repeat_hours per session — the repeat leaves no fired line and no fired entry, the row is delivered again after the window and once the fire has left the 256 KiB tail", async () => {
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
    // The repeat sits in a second turn, as in the cooldown test above, so that it meets the cooldown and not the once-per-turn rule.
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
      expect((await runOwn(rebase("a2"))).activated).toEqual([cooledPitfall.id]); // another agent: its own window
      expect((await runOwn(rebase())).activated).toEqual([cooledPitfall.id]); // the main thread: its own window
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

  test("bypassPermissions downgrades confirm to soft_deny with delivery before_downgraded", async () => {
    const result = await run(writeStdin(fixture, "config/.env.local", "X=1", { permission_mode: "bypassPermissions" }));
    expect(result.decision).toBe("deny");
    expect(result.enforcement).toBe("soft_deny");
    expect(result.delivery).toBe("before_downgraded");
    expect(result.detail.downgraded).toBe(true);
    expect(result.reason).toContain("call the tool again");
    const fired = fixture.readLedger().filter((line): line is FiredLine => line.kind === "fired");
    expect(fired[0]).toMatchObject({ delivery: "before_downgraded", enforcement: "soft_deny", decision: "deny" });
  });

  test("advise rows produce additionalContext only — no permission decision, no systemMessage", async () => {
    const result = await run(bashStdin(fixture, "git push origin main"));
    expect(result.decision).toBe("none");
    expect(result.enforcement).toBe("advise");
    expect(result.delivery).toBe("with_result");
    expect(result.additionalContext).toContain("WORKFLOW (human)");
    expect(result.systemMessage).toBeNull();
    const stdout = renderClaudeCode(result);
    expect(stdout).toEqual({
      hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: result.additionalContext },
    });
    const fired = fixture.readLedger().filter((line): line is FiredLine => line.kind === "fired");
    expect(fired[0]).toMatchObject({ delivery: "with_result", decision: "none", enforcement: "advise" });
  });

  test("a non-matching command is a signature_mismatch, not a scope rescue", async () => {
    const result = await run(bashStdin(fixture, "npm run build"));
    expect(result.decision).toBe("none");
    expect(result.activated).toEqual([]);
    expect(result.detail.suppressed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: seedPitfall.id, kind: "signature_mismatch" }),
        expect.objectContaining({ id: adviseWorkflow.id, kind: "signature_mismatch" }),
      ])
    );
    expect(fixture.readLedger().filter((line) => line.kind === "fired")).toHaveLength(0);
  });

  test("stop closes the segment into queue/<id>.json with fired outcome, evidence weight and advanced state", async () => {
    await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "don't run npm test directly, seed first instead", prompt_id: "p-2" }));
    const denied = await run(bashStdin(fixture, "npm test"));
    expect(denied.decision).toBe("deny");
    await run(bashStdin(fixture, "npm test"));
    await run(claudeStdin(fixture, "PostToolUse", { tool_name: "Bash", tool_input: { command: "npm test" }, tool_use_id: "toolu_ok_1", tool_response: { stdout: "42 passing", stderr: "" } }));
    const stop = await run(claudeStdin(fixture, "Stop", { last_assistant_message: "Tests pass after seeding.", stop_hook_active: false, prompt_id: "p-2" }));

    expect(stop.status).toBe("ok");
    expect(stop.episodeId).toBe(episodeId("claude-code", FIXTURE_SESSION_ID, "p-2", 0));
    const queue = fixture.readQueue() as EpisodeDescriptor[];
    expect(queue).toHaveLength(1);
    const descriptor = queue[0]!;
    expect(descriptor.close_reason).toBe("stop");
    expect(descriptor.flags).toEqual({ correction: 1 });
    // rc.2 §5: no previous turn is corrected here, so the cue in the prompt is a bare cue (1), not the full 2.
    expect(descriptor.evidence_weight).toBe(1);
    expect(descriptor.tools).toEqual(["bash"]);
    expect(descriptor.fired).toEqual([{ memory_id: seedPitfall.id, enforcement: "soft_deny", outcome: "override", tool: "bash" }]);
    expect(descriptor.last_assistant_message).toBe("Tests pass after seeding.");
    expect(descriptor.ledger_ref).toBe(`ledger/${basename(fixture.ledgerPath())}#0-${String(descriptor.ledger_ref.split("-").pop())}`);
    expect(stop.spawned).toEqual(["extract"]);

    const state = fixture.readState();
    expect(state).toMatchObject({ turn_key: "p-2", segment: 1, last_episode_id: descriptor.id });
    expect(state!.turn_start_offset).toBe(readFileSync(fixture.ledgerPath()).length);
    expect(state!.last_episode_range).toEqual({ start: 0, end: state!.turn_start_offset });

    // A second Stop with stop_hook_active (another Stop hook continued the turn) has nothing new → no junk episode.
    const again = await run(claudeStdin(fixture, "Stop", { last_assistant_message: "Done.", stop_hook_active: true, prompt_id: "p-2" }));
    expect(again.status).toBe("skipped:empty_segment");
    expect(fixture.queueFiles()).toHaveLength(1);
  });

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

  test("a prompt after a failed tool closes the previous turn as interrupted and flags correction", async () => {
    await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "run the integration tests", prompt_id: "p-3" }));
    await run(bashStdin(fixture, "npm run build"));
    const failure = await run(
      claudeStdin(fixture, "PostToolUseFailure", {
        tool_name: "Bash",
        tool_input: { command: "npm run build" },
        tool_use_id: "toolu_fail_1",
        error: "Exit code 1\nTypeError: cannot read properties of undefined",
      })
    );
    expect(failure.detail.failure_class).toBe("exit_1");
    expect(fixture.queueFiles()).toHaveLength(0);

    const prompt = await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "please fix the build", prompt_id: "p-4" }));
    expect(prompt.status).toBe("ok");
    expect(prompt.detail.closed_as).toBe("interrupted");
    expect(prompt.detail.correction).toBe(1);
    // rc.2 §5: an interrupted turn of a prompt plus one failed call is no_signal, so nothing is spawned for it;
    // the queue file is still written (the worker marks it skipped) and the correction context below still works.
    expect(prompt.spawned).toEqual([]);

    const queue = fixture.readQueue() as EpisodeDescriptor[];
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ turn_key: "p-3", close_reason: "interrupted", evidence_weight: 1, event_count: 2 });
    expect(queue[0]!.failure_signatures[0]).toMatchObject({ class: "exit_1", tool: "bash", program_token: "pm build", resolved_seq: null });

    const promptLines = fixture.readLedger().filter((line): line is PromptLine => line.kind === "prompt");
    expect(promptLines).toHaveLength(2);
    expect(promptLines[1]).toMatchObject({ text: "please fix the build", correction: 1, remember: 0, turn_key: "p-4" });

    const state = fixture.readState();
    expect(state).toMatchObject({ turn_key: "p-4", segment: 0, correction_for: queue[0]!.id, last_episode_id: queue[0]!.id });

    // Closing the correcting turn carries the corrected episode's tool lines as context.
    await run(claudeStdin(fixture, "PostToolUse", { tool_name: "Bash", tool_input: { command: "npm run build" }, tool_use_id: "toolu_ok_2", tool_response: "ok" }));
    const stop = await run(claudeStdin(fixture, "Stop", { last_assistant_message: "Fixed the undefined access.", prompt_id: "p-4" }));
    const second = (fixture.readQueue() as EpisodeDescriptor[]).find((entry) => entry.id === stop.episodeId);
    expect(second).toBeDefined();
    expect(second!.correction_for).toBe(queue[0]!.id);
    expect(second!.context_ref).toContain("(prev) tool_fail bash(bash): npm run build");
    expect(second!.flags).toEqual({ correction: 1 });
    // A correction of a turn that ran tools carries the full correction weight (rc.2 §5) and is extracted.
    expect(second!.evidence_weight).toBe(2);
    expect(stop.spawned).toEqual(["extract"]);
    // The build success resolves the earlier failure of the same program token.
    const okLines = fixture.readLedger().filter((line): line is ToolOkLine => line.kind === "tool_ok");
    expect(okLines[0]!.resolution_of).toBe("bash|exit_1|pm build");
  });

  test("a marker-only tail after Stop (compact / resume) does not hide the failed turn from the correction check", async () => {
    const failRun = async (prompt: string, promptId: string, useId: string) => {
      await run(claudeStdin(fixture, "UserPromptSubmit", { prompt, prompt_id: promptId }));
      await run(claudeStdin(fixture, "PostToolUseFailure", { tool_name: "Bash", tool_input: { command: "npm test" }, tool_use_id: useId, error: "Exit code 1\n3 failing" }));
      return run(claudeStdin(fixture, "Stop", { last_assistant_message: "The tests fail.", prompt_id: promptId }));
    };

    // Manual /compact between turns: PreCompact + SessionStart(compact) append markers after the closed segment.
    const first = await failRun("run the tests", "p-10", "toolu_fail_c1");
    expect(first.episodeId).not.toBeNull();
    const precompact = await run(claudeStdin(fixture, "PreCompact", { trigger: "manual" }));
    expect(precompact.status).toBe("skipped:empty_segment");
    await run(claudeStdin(fixture, "SessionStart", { source: "compact" }));

    // No correction vocabulary: the flag must come from the previous turn's tool_fail.
    const prompt = await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "use pnpm", prompt_id: "p-11" }));
    expect(prompt.status).toBe("ok");
    expect(prompt.detail.correction).toBe(1);
    expect(prompt.detail.closed_as).toBeUndefined();
    expect(fixture.queueFiles()).toHaveLength(1);
    expect(fixture.readState()).toMatchObject({ turn_key: "p-11", segment: 0, correction_for: first.episodeId });

    const stop = await run(claudeStdin(fixture, "Stop", { last_assistant_message: "Switched to pnpm.", prompt_id: "p-11" }));
    const correcting = (fixture.readQueue() as EpisodeDescriptor[]).find((entry) => entry.id === stop.episodeId);
    expect(correcting).toMatchObject({ correction_for: first.episodeId, flags: { correction: 1 } });
    expect(correcting!.context_ref).toContain("(prev) tool_fail bash(bash): npm test");

    // Exit + `claude --resume`: SessionEnd + SessionStart(resume) is the same marker-only shape.
    const second = await failRun("run them again", "p-12", "toolu_fail_c2");
    await run(claudeStdin(fixture, "SessionEnd", { reason: "prompt_input_exit" } as Partial<ClaudeCodeHookStdin>));
    await run(claudeStdin(fixture, "SessionStart", { source: "resume" }));
    const resumed = await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "use pnpm", prompt_id: "p-13" }));
    expect(resumed.detail.correction).toBe(1);
    expect(fixture.readState()).toMatchObject({ turn_key: "p-13", correction_for: second.episodeId });

    const promptLines = fixture.readLedger().filter((line): line is PromptLine => line.kind === "prompt");
    expect(promptLines.map((line) => line.correction)).toEqual([0, 1, 0, 1]);
  });

  test("session-start injects startup rows only, skips before_tool-only pitfalls and host-loaded rows; under autonomy_level full the proposal digest is not shown", async () => {
    expect(fixture.config.autonomy_level).toBe("full");
    const first = await run(claudeStdin(fixture, "SessionStart", { source: "startup" }));
    expect(first.status).toBe("ok");
    expect(first.activated).toEqual([startupDecision.id]);
    expect(first.additionalContext).toContain("DECISION (human)");
    expect(first.additionalContext).not.toContain("production database");
    expect(first.additionalContext).not.toContain("CLAUDE.md");
    // rc.2 §1: nothing waits on `hm review` under full — the fixture's 3 open proposals produce no systemMessage.
    expect(first.systemMessage).toBeNull();
    expect(first.spawned).toEqual([]);
    expect(fixture.readLedger()[0]).toMatchObject({ kind: "marker", marker: "session_start", detail: "startup" });

    const stdout = renderClaudeCode(first);
    expect(stdout?.hookSpecificOutput?.hookEventName).toBe("SessionStart");
    expect(stdout?.systemMessage).toBeUndefined();
    // Nothing was said, so no throttle date was stamped (the state file is not even created).
    expect(fixture.readState()).toBeNull();

    const second = await run(claudeStdin(fixture, "SessionStart", { source: "resume" }));
    expect(second.systemMessage).toBeNull();
    expect(second.activated).toEqual([startupDecision.id]);
  });

  test("session-start digests open proposals once a day under autonomy_level standard (the rc.1 review gate)", async () => {
    const own = createHarnessFixture({ memories: ALL_MEMORIES, failureIndex: { enoent: [failureHint.id] }, counts: { open_proposals: 3, expiring_7d: 1 }, config: { autonomy_level: "standard" } });
    const ownRecording = recordingRuntime(own);
    try {
      expect(own.config.autonomy_level).toBe("standard");
      const input = normalize(claudeStdin(own, "SessionStart", { source: "startup" }));
      const first = await runHook(input.event, input, ownRecording.runtime);
      expect(first.status).toBe("ok");
      expect(first.activated).toEqual([startupDecision.id]);
      expect(first.systemMessage).toBe("harness-memory: 3 proposals open, 1 expiring within 7 days — run `hm review`");
      expect(renderClaudeCode(first)?.systemMessage).toContain("3 proposals");

      const resume = normalize(claudeStdin(own, "SessionStart", { source: "resume" }));
      const second = await runHook(resume.event, resume, ownRecording.runtime);
      expect(second.systemMessage).toBeNull();
      expect(own.readState()?.last_digest_date).toBe(FIXTURE_NOW.slice(0, 10));
    } finally {
      own.cleanup();
    }
  });

  test("session-start names rules born from a remember turn in the last 24 h with the one-command undo (A′), under the daily throttle", async () => {
    const rememberRule = fixtureMemory({
      id: "33333333-remember-rule",
      type: "policy",
      authority: "human",
      enforcement: "confirm",
      policy_subtype: "hard",
      knowledge_kind: "convention",
      status_reason: "remember",
      summary: "Run pnpm lint before every git commit in this repository.",
      details: "Lint must pass before a commit is made.",
      signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "git commit" },
      lifecycle_triggers: ["before_tool"],
      created_at: isoBefore(FIXTURE_NOW, 0.5),
      updated_at: isoBefore(FIXTURE_NOW, 0.5),
    });
    const oldRememberRule = fixtureMemory({
      id: "44444444-old-remember",
      type: "pitfall",
      authority: "human",
      enforcement: "soft_deny",
      status_reason: "remember",
      summary: "Never run npm run lint here; the lint script exists for pnpm only.",
      signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm run lint" },
      created_at: isoBefore(FIXTURE_NOW, 3),
      updated_at: isoBefore(FIXTURE_NOW, 3),
      last_verified_at: isoBefore(FIXTURE_NOW, 3),
    });
    // An auto row the user's request ADOPTED an hour ago: created days earlier, but the adoption's reinforce set
    // last_verified_at to that episode's close — the notice keys on the later of the two and names it first.
    const adoptedTwin = fixtureMemory({
      id: "55555555-adopted-twin",
      type: "pitfall",
      authority: "human",
      enforcement: "soft_deny",
      status_reason: "remember",
      summary: "Run pnpm test instead of npm test in this repository.",
      signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" },
      created_at: isoBefore(FIXTURE_NOW, 3),
      updated_at: isoBefore(FIXTURE_NOW, 1 / 24),
      last_verified_at: isoBefore(FIXTURE_NOW, 1 / 24),
    });
    const own = createHarnessFixture({ memories: [...ALL_MEMORIES, rememberRule, oldRememberRule, adoptedTwin], counts: { open_proposals: 0, expiring_7d: 0 } });
    const ownRecording = recordingRuntime(own);
    try {
      const input = normalize(claudeStdin(own, "SessionStart", { source: "startup" }));
      const first = await runHook(input.event, input, ownRecording.runtime);
      expect(first.status).toBe("ok");
      expect(first.systemMessage).toBe(
        "harness-memory: 2 rules from your request are active — Run pnpm test instead of npm test in this repository. (undo: hm memory:demote 55555555); Run pnpm lint before every git commit in this repository. (undo: hm memory:demote 33333333)"
      );
      expect(first.systemMessage).not.toContain("44444444");
      expect(first.detail.remember_notice).toBe(true);
      // The remembered policy is a before_tool row: never injected at session start, but it asks before the commit.
      expect(first.activated).toEqual([startupDecision.id]);
      expect(own.readState()?.last_digest_date).toBe(FIXTURE_NOW.slice(0, 10));
      const commitInput = normalize(bashStdin(own, 'git commit -m "lint first"'));
      const commit = await runHook(commitInput.event, commitInput, ownRecording.runtime);
      expect([commit.decision, commit.enforcement, commit.activated]).toEqual(["ask", "confirm", [rememberRule.id]]);
      // Same session, same day: the notice is throttled like the digest.
      const resume = normalize(claudeStdin(own, "SessionStart", { source: "resume" }));
      const second = await runHook(resume.event, resume, ownRecording.runtime);
      expect(second.systemMessage).toBeNull();
    } finally {
      own.cleanup();
    }

    // Under standard, with proposals open, the digest and the notice share one systemMessage, digest first.
    const both = createHarnessFixture({ memories: [rememberRule], counts: { open_proposals: 2, expiring_7d: 0 }, config: { autonomy_level: "standard" } });
    const bothRecording = recordingRuntime(both);
    try {
      const input = normalize(claudeStdin(both, "SessionStart", { source: "startup" }));
      const result = await runHook(input.event, input, bothRecording.runtime);
      expect(result.systemMessage?.split("\n")).toEqual([
        "harness-memory: 2 proposals open — run `hm review`",
        "harness-memory: 1 rule from your request is active — Run pnpm lint before every git commit in this repository. (undo: hm memory:demote 33333333)",
      ]);
      expect(renderClaudeCode(result)?.systemMessage).toContain("from your request");
    } finally {
      both.cleanup();
    }

    // Under full (the default) the digest is gone; the notice stands alone and keeps the once-a-day throttle.
    const fullOnly = createHarnessFixture({ memories: [rememberRule], counts: { open_proposals: 2, expiring_7d: 0 } });
    const fullRecording = recordingRuntime(fullOnly);
    try {
      expect(fullOnly.config.autonomy_level).toBe("full");
      const input = normalize(claudeStdin(fullOnly, "SessionStart", { source: "startup" }));
      const result = await runHook(input.event, input, fullRecording.runtime);
      expect(result.systemMessage).toBe(
        "harness-memory: 1 rule from your request is active — Run pnpm lint before every git commit in this repository. (undo: hm memory:demote 33333333)"
      );
      expect(result.detail.remember_notice).toBe(true);
      expect(fullOnly.readState()?.last_digest_date).toBe(FIXTURE_NOW.slice(0, 10));
      const resume = normalize(claudeStdin(fullOnly, "SessionStart", { source: "resume" }));
      const second = await runHook(resume.event, resume, fullRecording.runtime);
      expect(second.systemMessage).toBeNull();
    } finally {
      fullOnly.cleanup();
    }
  });

  test("session-start spawns the worker when the queue is non-empty or the snapshot predates the schema", async () => {
    writeFileSync(`${fixture.paths.queueDir}/pending.json`, "{}", "utf8");
    const result = await run(claudeStdin(fixture, "SessionStart", { source: "startup" }));
    expect(result.spawned).toEqual(["extract"]);

    fixture.rewriteSnapshot({ userVersion: 16 });
    const old = await run(claudeStdin(fixture, "SessionStart", { source: "startup" }));
    expect(old.spawned).toEqual(expect.arrayContaining(["reindex", "extract"]));
  });

  test("before_model: a Korean prompt reaches a memory through its aliases; scoped rows need a path token", async () => {
    const korean = await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "테스트 전에 시드 스크립트를 먼저 실행해야 해?", prompt_id: "p-5" }));
    expect(korean.status).toBe("ok");
    expect(korean.activated).toContain(seedPitfall.id);
    expect(korean.activated).not.toContain(hostLoadedRow.id);
    expect(korean.activated).not.toContain(scopedConvention.id);
    expect(korean.detail.lexical).toBe(true);
    expect(renderClaudeCode(korean)?.hookSpecificOutput?.hookEventName).toBe("UserPromptSubmit");

    const scoped = await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "how should I prepare statements in src/db/store.ts?", prompt_id: "p-6" }));
    expect(scoped.activated).toContain(scopedConvention.id);

    const unscoped = await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "how should I prepare statements?", prompt_id: "p-7" }));
    expect(unscoped.activated).not.toContain(scopedConvention.id);
    expect(unscoped.detail.suppressed).toEqual(expect.arrayContaining([expect.objectContaining({ id: scopedConvention.id, kind: "scope_mismatch" })]));
  });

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

  test("before_model consumes the worker notify file into a systemMessage and uses the dense client when configured", async () => {
    const dense = { topk: async () => ({ ids: [scopedConvention.id], scores: [0.91] }) };
    const withDense = recordingRuntime(fixture, {
      dense,
      config: { ...fixture.config, embeddings: { ...fixture.config.embeddings, enabled: true } },
    });
    const state = fixture.readState();
    expect(state).toBeNull();
    writeFileSync(
      `${fixture.paths.stateDir}/claude-code-${basename(fixture.ledgerPath(), ".jsonl").replace("claude-code-", "")}.notify.json`,
      JSON.stringify({ schema: "notify.v1", messages: ["harness-memory: 1 memory activated from your correction"], created_at: FIXTURE_NOW }),
      "utf8"
    );
    const input = normalize(claudeStdin(fixture, "UserPromptSubmit", { prompt: "statements in src/db/store.ts leak", prompt_id: "p-8" }));
    const result = await runHook(input.event, input, withDense.runtime);
    expect(result.systemMessage).toBe("harness-memory: 1 memory activated from your correction");
    expect(result.detail.dense).toBe(true);
    expect(withDense.denseCalls).toHaveLength(1);
    expect(result.activated).toContain(scopedConvention.id);
    expect(existsSync(`${fixture.paths.stateDir}/${basename(fixture.ledgerPath(), ".jsonl")}.notify.json`)).toBe(false);
  });

  test("after_tool: an ENOENT failure gets the failure-index hint as additionalContext", async () => {
    const result = await run(
      claudeStdin(fixture, "PostToolUseFailure", {
        tool_name: "Bash",
        tool_input: { command: "hm status" },
        tool_use_id: "toolu_fail_2",
        error: "ENOENT: no such file or directory, open 'package.json'",
      })
    );
    expect(result.status).toBe("ok");
    expect(result.detail.failure_class).toBe("enoent");
    expect(result.activated).toEqual([failureHint.id]);
    expect(result.additionalContext).toContain("npm ci");
    expect(renderClaudeCode(result)?.hookSpecificOutput).toMatchObject({ hookEventName: "PostToolUseFailure" });
    const failLines = fixture.readLedger().filter((line): line is ToolFailLine => line.kind === "tool_fail");
    expect(failLines[0]).toMatchObject({ failure_class: "enoent", failure_sig: "bash|enoent|hm", program_token: "hm", host_tool: "Bash" });
  });

  test("post-tool de-duplicates by tool_use_id and records scope refs / program tokens", async () => {
    const stdin = claudeStdin(fixture, "PostToolUse", {
      tool_name: "Edit",
      tool_input: { file_path: `${fixture.root}/src/db/store.ts`, old_string: "a", new_string: "b" },
      tool_use_id: "toolu_edit_1",
      tool_response: { filePath: "src/db/store.ts" },
    });
    const first = await run(stdin);
    expect(first.status).toBe("ok");
    const second = await run(stdin);
    expect(second.status).toBe("skipped:duplicate");
    const okLines = fixture.readLedger().filter((line): line is ToolOkLine => line.kind === "tool_ok");
    expect(okLines).toHaveLength(1);
    expect(okLines[0]).toMatchObject({ tool: "edit", input_digest: "src/db/store.ts", scope_refs: ["src/db/store.ts"], program_token: null });
  });

  test("session-end appends a marker, closes an open turn and spawns dream when due; stop-failure only marks", async () => {
    await run(claudeStdin(fixture, "UserPromptSubmit", { prompt: "remember: always seed before tests", prompt_id: "p-9" }));
    const stopFailure = await run(claudeStdin(fixture, "StopFailure", { error: "API overloaded" }));
    expect(stopFailure.status).toBe("ok");
    expect(renderClaudeCode(stopFailure)).toBeNull();

    const end = await run(claudeStdin(fixture, "SessionEnd", { reason: "prompt_input_exit" } as Partial<ClaudeCodeHookStdin>));
    expect(end.status).toBe("ok");
    expect(end.episodeId).not.toBeNull();
    expect(end.spawned).toEqual(["extract", "dream"]);
    const markers = fixture.readLedger().filter((line) => line.kind === "marker");
    expect(markers.map((line) => (line.kind === "marker" ? line.marker : ""))).toEqual(["stop_failure", "session_end"]);
    const descriptor = (fixture.readQueue() as EpisodeDescriptor[])[0]!;
    expect(descriptor.close_reason).toBe("session_end");
    expect(descriptor.flags).toEqual({ remember: 1 });
    expect(descriptor.evidence_weight).toBe(3);
  });

  test("missing, corrupt and stale snapshots never throw and request one reindex per minute", async () => {
    writeFileSync(fixture.paths.snapshotActive, "{not json", "utf8");
    const corrupt = await run(bashStdin(fixture, "npm test"));
    expect(corrupt.status).toBe("snapshot_missing");
    expect(corrupt.decision).toBe("none");
    expect(recording.spawns).toEqual(["reindex"]);
    expect(renderClaudeCode(corrupt)).toEqual({});

    const again = await run(bashStdin(fixture, "npm test"));
    expect(again.status).toBe("snapshot_missing");
    expect(recording.spawns).toEqual(["reindex"]);

    fixture.rewriteSnapshot();
    fixture.touchDb();
    const stale = await run(bashStdin(fixture, "git push"));
    expect(stale.status).toBe("ok");
    expect(stale.detail.stale).toBe(true);
    expect(stale.activated).toEqual([adviseWorkflow.id]);
  });

  test("a corrupt state file and odd inputs degrade gracefully", async () => {
    writeFileSync(`${fixture.paths.stateDir}/garbage.json`, "garbage", "utf8");
    const noTool = await run(claudeStdin(fixture, "PreToolUse", {}));
    expect(noTool.status).toBe("skipped:no_tool");
    const mcp = await run(
      claudeStdin(fixture, "PreToolUse", { tool_name: "mcp__github__create_issue", tool_input: { title: "x", body: "y" }, tool_use_id: "toolu_mcp" })
    );
    expect(mcp.status).toBe("ok");
    expect(mcp.tool).toBe("mcp:github/create_issue");
    const noOpenTurn = await run(claudeStdin(fixture, "Stop", { last_assistant_message: "hi" }));
    expect(noOpenTurn.status).toBe("skipped:no_open_turn");
  });
  test("an Edit in a sibling worktree is recorded with the main checkout's digest, ref and failure signature", async () => {
    mkdirSync(join(fixture.root, ".git"), { recursive: true });
    const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
    try {
      const runtime = createRuntime(fixture.paths, fixture.config, { clock: () => FIXTURE_NOW, spawnWorker: null, workspace: resolveWorkspace(wt) });
      const runIn = async (stdin: ClaudeCodeHookStdin): Promise<HookResult> => {
        const input = normalize(stdin);
        return runHook(input.event, input, runtime);
      };
      const edit = { tool_name: "Edit", tool_input: { file_path: join(wt, "src", "db", "store.ts"), old_string: "a", new_string: "b" }, cwd: wt };
      await runIn(claudeStdin(fixture, "PostToolUse", { ...edit, tool_use_id: "t1", tool_response: "ok" }));
      await runIn(claudeStdin(fixture, "PostToolUseFailure", { ...edit, tool_use_id: "t2", error: "ENOENT: no such file" }));
      const [ok, fail] = fixture.readLedger().filter((line) => line.kind === "tool_ok" || line.kind === "tool_fail");
      expect(ok).toMatchObject({ kind: "tool_ok", input_digest: "src/db/store.ts", scope_refs: ["src/db/store.ts"] });
      expect(fail).toMatchObject({ kind: "tool_fail", scope_refs: ["src/db/store.ts"] });
      expect((fail as { failure_sig: string }).failure_sig.endsWith("|src/db/store.ts")).toBe(true);
    } finally {
      rmSync(wt, { recursive: true, force: true });
    }
  });

  test("a fork keeps today's refs", async () => {
    const origin = `${fixture.root}-origin`; // a main checkout that has no store
    writeLinkedWorktree(origin, fixture.root, "fork"); // fixture.root becomes a linked worktree of it
    try {
      const workspace = resolveWorkspace(fixture.root);
      expect(workspace).toMatchObject({ origin: "fork", store: fixture.root });
      const runtime = createRuntime(fixture.paths, fixture.config, { clock: () => FIXTURE_NOW, spawnWorker: null, workspace });
      const input = normalize(
        claudeStdin(fixture, "PostToolUse", {
          tool_name: "Edit",
          tool_input: { file_path: join(fixture.root, "src", "a.ts"), old_string: "a", new_string: "b" },
          tool_use_id: "t1",
          tool_response: "ok",
        })
      );
      await runHook(input.event, input, runtime);
      expect(fixture.readLedger().find((line) => line.kind === "tool_ok")).toMatchObject({ input_digest: "src/a.ts", scope_refs: ["src/a.ts"] });
      expect(readdirSync(fixture.paths.stateDir).filter((name) => name.startsWith("worktrees-"))).toEqual([]); // a fork builds no worktree list
    } finally {
      rmSync(origin, { recursive: true, force: true });
    }
  });
});

describe("hook idle sweep (rc.5 §4.2)", () => {
  const OTHER = "other-session";
  const TWO_HOURS_AGO = new Date(Date.parse(FIXTURE_NOW) - 2 * 60 * 60 * 1000);
  let fixture: HarnessFixture;
  let recording: RecordingRuntime;

  async function run(stdin: ClaudeCodeHookStdin): Promise<HookResult> {
    const input = normalize(stdin);
    return runHook(input.event, input, recording.runtime);
  }

  beforeEach(() => {
    fixture = createHarnessFixture({ memories: ALL_MEMORIES });
    recording = recordingRuntime(fixture);
  });

  afterEach(() => {
    fixture.cleanup();
  });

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
      beforeIdleClose: (file) => {
        resume(file);
        after = readSessionState(file);
      },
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
    const state = fixture.readState(OTHER)!; // any valid SessionState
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
      // Each field the check compares, changed alone (M7.1): any one of them means another call moved the session.
      for (const changed of [
        { updated_at: "2026-11-08T11:59:59.000Z" },
        { turn_key: `${state.turn_key ?? ""}-other` },
        { turn_start_offset: state.turn_start_offset + 1 },
        { segment: state.segment + 1 },
      ]) {
        writeSessionState(file, { ...state, ...changed });
        expect(sessionMoved(file, ledger, state, size), JSON.stringify(changed)).toBe(true);
      }
      writeSessionState(file, state);
      expect(sessionMoved(file, ledger, state, size)).toBe(false);
      rmSync(file);
      expect(sessionMoved(file, ledger, state, size)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("hook main (process wrapper)", () => {
  let fixture: HarnessFixture;

  beforeEach(() => {
    fixture = createHarnessFixture({ memories: ALL_MEMORIES });
  });

  afterEach(() => {
    fixture.cleanup();
  });

  function io(stdin: unknown, env: NodeJS.ProcessEnv = {}) {
    const printed: Array<unknown> = [];
    return {
      printed,
      overrides: {
        readStdin: async () => (typeof stdin === "string" ? stdin : JSON.stringify(stdin)),
        writeStdout: (output: unknown) => {
          printed.push(output);
        },
        env,
        cwd: () => fixture.root,
        clock: () => FIXTURE_NOW,
        spawnWorker: null,
        dense: null,
      },
    };
  }

  test("a session in a sibling worktree uses the repository's store", async () => {
    const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
    try {
      const { printed, overrides } = io(writeStdin({ root: wt }, ".env", "SECRET=1", { cwd: wt }));
      const outcome = await main(["pre-tool"], { ...overrides, cwd: () => wt });
      expect(printed).toHaveLength(1);
      expect(outcome.result).not.toBeNull();
      expect(readFileSync(fixture.paths.hooksLog, "utf8").trim().split("\n")).toHaveLength(1);
      expect(existsSync(join(wt, ".harness-memory"))).toBe(false);
    } finally {
      rmSync(wt, { recursive: true, force: true });
    }
  });

  test("a path rule fires on the same file in a worktree", async () => {
    // the `.env` confirm rule the first main() test relies on
    const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
    try {
      const { overrides } = io(writeStdin({ root: wt }, ".env", "SECRET=1", { cwd: wt }));
      const outcome = await main(["pre-tool"], { ...overrides, cwd: () => wt });
      expect(outcome.stdout?.hookSpecificOutput?.permissionDecision).toBe("ask");
      expect(fixture.readLedger().find((line) => line.kind === "fired")).toMatchObject({ target_digest: ".env" });
    } finally {
      rmSync(wt, { recursive: true, force: true });
    }
  });

  test("log lines and the prompt line name the worktree; the main checkout stays ws=- and has no ws on the prompt line", async () => {
    const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt x`);
    try {
      await main(["prompt"], { ...io(claudeStdin({ root: wt }, "UserPromptSubmit", { cwd: wt, prompt: "run the tests", prompt_id: "p1" })).overrides, cwd: () => wt });
      await main(["prompt"], io(claudeStdin(fixture, "UserPromptSubmit", { session_id: "other-session", prompt: "run the tests", prompt_id: "p2" })).overrides);
      const log = readFileSync(fixture.paths.hooksLog, "utf8").trim().split("\n");
      expect(log[0]).toMatch(new RegExp(` dur=\\d+ms ws=${basename(fixture.root)}-wt_x ok$`));
      expect(log[1]).toMatch(/ dur=\d+ms ws=- ok$/);
      const worktreePrompt = fixture.readLedger().find((line) => line.kind === "prompt");
      const mainPrompt = fixture.readLedger("other-session").find((line) => line.kind === "prompt");
      expect(worktreePrompt).toMatchObject({ ws: `${basename(fixture.root)}-wt_x` });
      expect(mainPrompt).toBeDefined();
      expect(mainPrompt).not.toHaveProperty("ws");
    } finally {
      rmSync(`${fixture.root}-wt x`, { recursive: true, force: true });
    }
  });

  test("bad stdin from a worktree is logged with its ws", async () => {
    const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
    try {
      await main(["pre-tool"], { ...io("not json").overrides, cwd: () => wt });
      expect(readFileSync(fixture.paths.hooksLog, "utf8")).toMatch(new RegExp(` ws=${basename(fixture.root)}-wt bad_stdin`));
    } finally {
      rmSync(wt, { recursive: true, force: true });
    }
  });

  test("a session in a nested worktree uses the repository's store", async () => {
    const wt = writeLinkedWorktree(fixture.root, join(fixture.root, ".claude", "worktrees", "n"));
    const outcome = await main(["session-start"], { ...io(claudeStdin({ root: wt }, "SessionStart", { cwd: wt, source: "startup" })).overrides, cwd: () => wt });
    expect(outcome.result).not.toBeNull();
    expect(readdirSync(fixture.paths.ledgerDir).length).toBeGreaterThan(0);
  });

  test("a store at the worktree root is ignored while the repository has one", async () => {
    const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
    try {
      mkdirSync(join(wt, ".harness-memory"), { recursive: true });
      await main(["session-start"], { ...io(claudeStdin({ root: wt }, "SessionStart", { cwd: wt, source: "startup" })).overrides, cwd: () => wt });
      expect(readdirSync(join(wt, ".harness-memory"))).toEqual([]);
      expect(readFileSync(fixture.paths.hooksLog, "utf8")).toContain(" session-start ");
    } finally {
      rmSync(wt, { recursive: true, force: true });
    }
  });

  test("the process cwd is the fallback when stdin cwd has no store", async () => {
    const outcome = await main(["pre-tool"], io(bashStdin(fixture, "npm test", { cwd: `${fixture.root}-elsewhere` })).overrides);
    expect(outcome.result).not.toBeNull();
  });

  // Review Focus 2
  test("a stdin cwd that no longer exists resolves through its ancestors, then falls back, and never throws", async () => {
    const wt = writeLinkedWorktree(fixture.root, `${fixture.root}-wt`);
    // The process cwd has no store, so only the ancestor walk from the removed directory can find one (M2.1).
    const storeless = `${fixture.root}-storeless`;
    mkdirSync(storeless, { recursive: true });
    try {
      const deep = await main(["pre-tool"], { ...io(bashStdin(fixture, "npm test", { cwd: join(wt, "removed", "deeper") })).overrides, cwd: () => storeless });
      expect(deep.result).not.toBeNull();
      expect(readFileSync(fixture.paths.hooksLog, "utf8").trimEnd().split("\n").at(-1)).toContain(` ws=${basename(wt)} `);
      const gone = io(bashStdin(fixture, "npm test", { cwd: join(`${fixture.root}-gone`, "x") }));
      const outcome = await main(["pre-tool"], gone.overrides);
      expect(gone.printed).toHaveLength(1);
      expect(outcome.result).not.toBeNull();
    } finally {
      rmSync(wt, { recursive: true, force: true });
      rmSync(storeless, { recursive: true, force: true });
    }
  });

  test("the user-level directory is not a project store, however it is spelled", async () => {
    const home = join(fixture.root, "home");
    mkdirSync(join(home, ".harness-memory"), { recursive: true });
    mkdirSync(join(home, "proj"));
    const saved = process.env.HARNESS_MEMORY_HOME;
    const spelled = join(home, ".harness-memory");
    process.env.HARNESS_MEMORY_HOME = process.platform === "win32" ? spelled.toUpperCase() : spelled;
    try {
      const { printed, overrides } = io(bashStdin(fixture, "npm test", { cwd: join(home, "proj") }));
      const outcome = await main(["pre-tool"], overrides);
      expect(printed).toHaveLength(1);
      expect(outcome.result).not.toBeNull();
      expect(readdirSync(join(home, ".harness-memory"))).toEqual([]);
      expect(readFileSync(fixture.paths.hooksLog, "utf8").trim().split("\n")).toHaveLength(1);
    } finally {
      if (saved === undefined) delete process.env.HARNESS_MEMORY_HOME;
      else process.env.HARNESS_MEMORY_HOME = saved;
    }
  });

  test("prints exactly one JSON object for PreToolUse and logs one line", async () => {
    const { printed, overrides } = io(writeStdin(fixture, ".env", "SECRET=1"));
    const outcome = await main(["pre-tool"], overrides);
    expect(printed).toHaveLength(1);
    expect(outcome.stdout).toEqual(printed[0]);
    expect(outcome.stdout?.hookSpecificOutput?.permissionDecision).toBe("ask");
    const log = readFileSync(fixture.paths.hooksLog, "utf8").trim().split("\n");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^2026-11-08T12:00:00\.000Z pre-tool tool=write gen=7 activated=1 suppressed=\d+ decision=ask delivery=before enforcement=confirm dur=\d+ms ws=- ok$/);
  });

  test("bad stdin prints {} and logs bad_stdin; the disable flag prints nothing before reading", async () => {
    const bad = io("this is not json");
    const outcome = await main(["pre-tool"], bad.overrides);
    expect(outcome.stdout).toEqual({});
    expect(bad.printed).toEqual([{}]);
    expect(readFileSync(fixture.paths.hooksLog, "utf8")).toContain("bad_stdin");

    const disabled = io(bashStdin(fixture, "npm test"), { HARNESS_MEMORY_DISABLE: "1" });
    const silent = await main(["pre-tool"], disabled.overrides);
    expect(silent.stdout).toBeNull();
    expect(disabled.printed).toEqual([]);
  });

  test("silent events print nothing; an uninstalled project prints {}", async () => {
    const stop = io(claudeStdin(fixture, "Stop", { last_assistant_message: "x" }));
    const outcome = await main(["stop"], stop.overrides);
    expect(outcome.stdout).toBeNull();
    expect(stop.printed).toEqual([null]);

    const elsewhere = createHarnessFixture({ withActive: false, withDb: false, withLexical: false });
    try {
      const outside = io({ ...bashStdin(fixture, "npm test"), cwd: `${elsewhere.root}-nope` });
      outside.overrides.cwd = () => `${elsewhere.root}-nope`;
      const result = await main(["pre-tool"], outside.overrides);
      expect(result.stdout).toEqual({});
      expect(result.result).toBeNull();
    } finally {
      elsewhere.cleanup();
    }
  });

  test("unknown argv falls back to hook_event_name and never throws on a broken config", async () => {
    writeFileSync(fixture.paths.config, "{broken", "utf8");
    const { overrides } = io(claudeStdin(fixture, "SessionStart", { source: "startup" }));
    const outcome = await main([], overrides);
    expect(outcome.result?.event).toBe("session-start");
    expect(outcome.stdout?.hookSpecificOutput?.hookEventName).toBe("SessionStart");
  });
});

describe("recursion guard 2: locks/worker.pid against the ppid chain (fake /proc)", () => {
  /** Boot time of the fake machine (seconds since the epoch); process starts are USER_HZ ticks after it. */
  const BTIME_S = 1_762_600_000;
  const WORKER_PID = 4123;
  const WORKER_START_TICKS = 500_000;
  let root: string;
  let procRoot: string;
  let pidFile: string;

  const startMs = (ticks: number): number => BTIME_S * 1000 + ticks * 10;

  /** `/proc/<pid>/stat`: after `(comm)` come state, ppid, … and starttime at index 19. */
  function writeProcStat(pid: number, ppid: number, startTicks: number): void {
    mkdirSync(join(procRoot, String(pid)), { recursive: true });
    writeFileSync(join(procRoot, String(pid), "stat"), `${String(pid)} (node) S ${String(ppid)} 1 1 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 ${String(startTicks)} 0 0\n`, "utf8");
  }

  function writePidFile(pid: number, mtimeMs: number): void {
    writeFileSync(pidFile, String(pid), "utf8");
    utimesSync(pidFile, new Date(mtimeMs), new Date(mtimeMs));
  }

  function guard(options: { platform?: NodeJS.Platform; ppid?: number; nowMs: number }): boolean {
    return spawnedByWorker({ workerPid: pidFile }, { platform: "linux", ppid: 9001, procRoot, ...options });
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "hm-pid-"));
    procRoot = join(root, "proc");
    mkdirSync(procRoot, { recursive: true });
    writeFileSync(join(procRoot, "stat"), `cpu  1 2 3 4\nbtime ${String(BTIME_S)}\nprocesses 100\n`, "utf8");
    pidFile = join(root, "worker.pid");
    // hook's parent shell (9001) → headless claude (9000) → worker (4123) → init
    writeProcStat(9001, 9000, 600_000);
    writeProcStat(9000, WORKER_PID, 590_000);
    writeProcStat(WORKER_PID, 1, WORKER_START_TICKS);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test("a live worker that wrote the pid file is found through the ppid chain; an unrelated chain is not", () => {
    writePidFile(WORKER_PID, startMs(WORKER_START_TICKS) + 5_000); // written 5 s after the worker started (lock wait)
    const nowMs = startMs(600_000) + 60_000;
    expect(guard({ nowMs })).toBe(true);
    writeProcStat(9000, 1, 590_000); // claude no longer under the worker
    expect(guard({ nowMs })).toBe(false);
  });

  test("a reused pid (the matching ancestor started after the file was written) never disables the hook", () => {
    // The worker that wrote the file was killed; pid 4123 now belongs to a process born two minutes later.
    writePidFile(WORKER_PID, startMs(WORKER_START_TICKS) - 120_000);
    expect(guard({ nowMs: startMs(600_000) + 60_000 })).toBe(false);
  });

  test("a pid file older than the worker lifetime bound is ignored even when the chain matches", () => {
    const writtenMs = startMs(WORKER_START_TICKS) + 5_000;
    writePidFile(WORKER_PID, writtenMs);
    expect(guard({ nowMs: writtenMs + WORKER_PID_MAX_AGE_MS })).toBe(true);
    expect(guard({ nowMs: writtenMs + WORKER_PID_MAX_AGE_MS + 1 })).toBe(false);
  });

  test("windows, a garbage pid and a missing file are never 'disabled'", () => {
    writePidFile(WORKER_PID, startMs(WORKER_START_TICKS) + 5_000);
    const nowMs = startMs(600_000);
    expect(guard({ platform: "win32", nowMs })).toBe(false);
    writePidFile(Number.NaN, startMs(WORKER_START_TICKS) + 5_000);
    expect(guard({ nowMs })).toBe(false);
    rmSync(pidFile);
    expect(guard({ nowMs })).toBe(false);
  });
});
