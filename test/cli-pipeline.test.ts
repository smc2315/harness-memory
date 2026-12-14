/**
 * `hm queue`, `hm extract` (replay provider, in-process worker), `hm dream`, `hm trace` and `hm memory:why`
 * (spec §9.3, §9.4 F3, §6.2, §11) against a temp `.harness-memory` created through the Store.
 */

import { existsSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import type { ExtractDryRunReport } from "../src/cli/commands/extract";
import type { MemoryListReport } from "../src/cli/commands/memory-list";
import type { MemoryWhyPromptReport, MemoryWhyReport } from "../src/cli/commands/memory-why";
import type { QueueListReport, QueueMutationReport, QueueShowReport } from "../src/cli/commands/queue";
import type { TraceReport } from "../src/cli/commands/trace";
import { renderDreamReport, renderWorkerResult } from "../src/cli/lib/worker-run";
import { createSessionState, writeQueueFile, writeSessionState } from "../src/adapters/session-state";
import type { EpisodeDescriptor } from "../src/core/episode-types";
import type { LedgerLine } from "../src/core/ledger-types";
import { ledgerFile, queueFile, sessionKey, stateFile } from "../src/core/paths";
import { EpisodeRepository } from "../src/db/repositories/episodes";
import type { DreamReport } from "../src/dream/consolidate";
import { buildEpisodeDescriptor } from "../src/dream/episode";
import { buildExtractionPrompt } from "../src/dream/extract/prompt";
import { createReplayProvider } from "../src/dream/extract/providers";
import { appendLedgerLine } from "../src/dream/ledger";
import type { ProcessedEpisode, WorkerResult } from "../src/dream/worker";
import { MemoryRepository } from "../src/memory/repository";
import { createCliProject, runHm, type CliProject } from "./helpers/cli-run";
import { CLI_NOW, clockOptions, readProject, seedProject } from "./helpers/cli-seed";
import { assistantLine, loadLedgerFixture, promptLine, toolFailLine, toolOkLine, withOffsets } from "./helpers/ledger-fixture";
import { autoMemory, humanMemory, insertEpisode } from "./helpers/memory-fixtures";
import { factFixture, outputFixture } from "./helpers/replay-run";
import { writeLinkedWorktree } from "./helpers/worktree-fixture";

let project: CliProject;

beforeEach(() => {
  project = createCliProject();
});

afterEach(() => {
  project.cleanup();
});

const SESSION_ID = "session-cli-1";
const SESSION_KEY = sessionKey("claude-code", SESSION_ID);

/** Appends the lines to the session ledger and queues the descriptor the stop hook would have written. */
function queueFromLedger(lines: readonly LedgerLine[], now: string = CLI_NOW): EpisodeDescriptor {
  const file = ledgerFile(project.paths, "claude-code", SESSION_KEY);
  for (const line of lines) appendLedgerLine(file, line);
  const offsets = withOffsets(lines, 0);
  const last = offsets[offsets.length - 1]!;
  const descriptor = buildEpisodeDescriptor({
    host: "claude-code",
    sessionId: SESSION_ID,
    sessionKey: SESSION_KEY,
    turnKey: lines[0]!.turn_key,
    segment: 0,
    lines,
    byteStart: 0,
    byteEnd: last.offset + last.length,
    ledgerFileName: `claude-code-${SESSION_KEY}.jsonl`,
    closeReason: "stop",
    now,
  });
  writeQueueFile(project.paths, descriptor);
  return descriptor;
}

const s01 = loadLedgerFixture("s01-correction-only.jsonl").lines.filter((line) => line.turn_key === "p1");

/** The `e<…>` ref the extraction prompt gives the s01 prompt line (independent of the numbering scheme). */
function promptRefOf(descriptor: EpisodeDescriptor, lines: readonly LedgerLine[]): string {
  const built = buildExtractionPrompt({ descriptor, lines, host: "claude-code" });
  const entry = [...built.seqMap.entries()].find(([, line]) => line.kind === "prompt");
  if (entry === undefined) throw new Error("the prompt line is not citable");
  return entry[0];
}

describe("hm queue", () => {
  test("lists queue files and episodes, shows one, retries failed/dead rows and drops files or rows", async () => {
    let failedId = "";
    let deadId = "";
    let extractedId = "";
    await seedProject(project, (db) => {
      const episodes = new EpisodeRepository(db);
      failedId = insertEpisode(db, { session_id: "s-failed" }, CLI_NOW).id;
      episodes.markFailed(failedId, "provider timed out", { retryAt: "2026-11-09T00:00:00.000Z" });
      deadId = insertEpisode(db, { session_id: "s-dead" }, CLI_NOW).id;
      episodes.markFailed(deadId, "gave up", { retryAt: null, dead: true });
      db.run("UPDATE episodes SET attempt_count = 3 WHERE id = ?", [deadId]);
      extractedId = insertEpisode(db, { session_id: "s-done" }, CLI_NOW).id;
      episodes.markExtracted(extractedId, "run-done");
    });
    const pending = queueFromLedger(s01);

    const list = await runHm(project, ["queue", "--json"], clockOptions());
    expect(list.code).toBe(0);
    const report = list.json<QueueListReport>();
    expect(report.files).toHaveLength(1);
    expect(report.files[0]).toMatchObject({ id: pending.id, eligible: true, inserted: false });
    expect(report.episodes.map((episode) => episode.status).sort()).toEqual(["dead", "failed"]);
    expect(report.counts).toMatchObject({ failed: 1, dead: 1, extracted: 1 });
    const text = await runHm(project, ["queue", "list"], clockOptions());
    expect(text.stdout).toContain("pending queue files");
    expect(text.stdout).toContain("provider timed out");

    const shown = await runHm(project, ["queue", "show", failedId.slice(0, 8), "--json"]);
    expect(shown.code).toBe(0);
    expect(shown.json<QueueShowReport>().episode?.id).toBe(failedId);
    const shownFile = await runHm(project, ["queue", "show", pending.id, "--json"]);
    expect(shownFile.json<QueueShowReport>()).toMatchObject({ episode: null, queue_file: queueFile(project.paths, pending.id) });
    expect(shownFile.json<QueueShowReport>().descriptor?.id).toBe(pending.id);

    const retried = await runHm(project, ["queue", "retry", failedId, "--json"], clockOptions());
    expect(retried.code).toBe(0);
    expect(retried.json<QueueMutationReport>()).toMatchObject({ action: "retry", before: "failed", after: "queued" });
    const retriedDead = await runHm(project, ["queue", "retry", deadId, "--json"], clockOptions());
    expect(retriedDead.json<QueueMutationReport>()).toMatchObject({ before: "dead", after: "queued" });
    const deadRow = await readProject(project, (db) => new EpisodeRepository(db).getById(deadId));
    expect(deadRow).toMatchObject({ status: "queued", attemptCount: 0, nextAttemptAt: CLI_NOW });
    const retryDone = await runHm(project, ["queue", "retry", extractedId]);
    expect(retryDone.code).toBe(1);
    expect(retryDone.stderr).toContain("extracted");

    const droppedFile = await runHm(project, ["queue", "drop", pending.id, "--json"], clockOptions());
    expect(droppedFile.code).toBe(0);
    expect(droppedFile.json<QueueMutationReport>().removed_file).toBe(queueFile(project.paths, pending.id));
    expect(existsSync(queueFile(project.paths, pending.id))).toBe(false);
    const droppedRow = await runHm(project, ["queue", "drop", failedId, "--json"], clockOptions());
    expect(droppedRow.json<QueueMutationReport>()).toMatchObject({ before: "queued", after: "skipped" });
    expect(await readProject(project, (db) => new EpisodeRepository(db).getById(failedId)?.skipReason)).toBe("dropped");

    expect((await runHm(project, ["queue", "drop", "nothing-here"])).code).toBe(1);
    expect((await runHm(project, ["queue", "retry"])).code).toBe(2);
    expect((await runHm(project, ["queue", "flush"])).code).toBe(2);
  });
});

describe("hm extract / hm dream", () => {
  test("--dry-run lists pending files and due episodes; extract runs the worker in-process with the replay provider", async () => {
    await seedProject(project, () => {});
    const descriptor = queueFromLedger(s01);
    const provider = createReplayProvider({ answers: { [descriptor.id]: outputFixture([factFixture({ evidence_refs: [promptRefOf(descriptor, s01)] })]) } });

    const dry = await runHm(project, ["extract", "--dry-run", "--json"], clockOptions(CLI_NOW, { seams: { provider } }));
    expect(dry.code).toBe(0);
    const dryReport = dry.json<ExtractDryRunReport>();
    expect(dryReport.provider).toBe("replay");
    expect(dryReport.queue_files).toHaveLength(1);
    expect(dryReport.queue_files[0]).toMatchObject({ id: descriptor.id, eligible: true, inserted: false });
    expect(dryReport.due).toEqual([]);
    expect(existsSync(queueFile(project.paths, descriptor.id))).toBe(true);

    const run = await runHm(project, ["extract", "--now", "--json"], clockOptions(CLI_NOW, { seams: { provider } }));
    expect(run.code).toBe(0);
    const result = run.json<WorkerResult>();
    expect(result.command).toBe("extract");
    expect(result.inserted).toBe(1);
    expect(result.processed).toHaveLength(1);
    expect(result.processed[0]).toMatchObject({ episodeId: descriptor.id, status: "ok", created: [expect.any(String)], activated: [expect.any(String)], superseded: [] });
    expect(existsSync(queueFile(project.paths, descriptor.id))).toBe(false);
    const memories = (await runHm(project, ["memory:list", "--json"])).json<MemoryListReport>();
    expect(memories.memories).toHaveLength(1);
    expect(memories.memories[0]).toMatchObject({ status: "active", authority: "auto", type: "pitfall", enforcement: "advise" });
    const text = await runHm(project, ["extract"], clockOptions(CLI_NOW, { seams: { provider } }));
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("extract: provider replay");
  });

  test("without a provider the episodes wait and the guidance is printed; unknown --provider is a usage error", async () => {
    await seedProject(project, () => {});
    queueFromLedger(s01);
    const result = await runHm(project, ["extract", "--json"], clockOptions(CLI_NOW, { seams: { provider: null } }));
    expect(result.code).toBe(0);
    const report = result.json<WorkerResult>();
    expect(report.inserted).toBe(1);
    expect(report.processed).toEqual([]);
    expect(report.waiting).toEqual({ count: 1, reason: "no_provider" });
    const text = await runHm(project, ["extract"], clockOptions(CLI_NOW, { seams: { provider: null } }));
    expect(text.stdout).toContain("no extraction CLI found");
    expect((await runHm(project, ["extract", "--provider", "nope"])).code).toBe(2);
    // Without the test seam the flag is resolved for real: opencode has no provider in this release.
    const opencode = await runHm(project, ["extract", "--provider", "opencode"], { seams: { provider: undefined } });
    expect(opencode.code).toBe(1);
    expect(opencode.stderr).toContain("not available");
  });

  test("extract refuses to run without a database; dream runs consolidation and reports", async () => {
    const missing = await runHm(project, ["extract"], clockOptions(CLI_NOW, { seams: { provider: null } }));
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("no database");

    await seedProject(project, (db) => {
      // A convention row: an expired TTL stales it — correction rows get a revalidate proposal instead (§5.8) unless the rc.4 §5.1 gate stales them directly (never fired, single episode, under full).
      new MemoryRepository(db, { clock: () => CLI_NOW }).create(autoMemory({ summary: "Expired auto row for dream", status: "active", knowledgeKind: "convention", ttlExpiresAt: "2026-11-01T00:00:00.000Z" }));
    });
    const dream = await runHm(project, ["dream", "--json"], clockOptions(CLI_NOW, { seams: { provider: null } }));
    expect(dream.code).toBe(0);
    const result = dream.json<WorkerResult>();
    expect(result.command).toBe("dream");
    expect(result.dream).not.toBeNull();
    expect(result.dream!.staled).toHaveLength(1);
    const text = await runHm(project, ["dream"], clockOptions(CLI_NOW, { seams: { provider: null } }));
    expect(text.stdout).toContain("dream:");
  });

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

  test("renderDreamReport counts the full sweep's activations, supersedes, closed proposals and per-row errors on one line", () => {
    const report: DreamReport = {
      ttlExtended: [],
      downgraded: [],
      revalidateProposals: [],
      staled: ["m-stale"],
      staledUnused: [],
      rejectedCandidates: [],
      expiredProposals: [],
      staledByExpiry: [],
      mergeProposals: [],
      fixSignatureProposals: [],
      sweptActivated: ["m-replacement", "m-plain"],
      sweptSuperseded: ["m-target"],
      sweptProposalsClosed: ["p-activate"],
      sweptErrors: ["resolution p-contest: simulated write failure"],
      embedded: 0,
      idleClosed: [],
      gc: { ledgers: 0, states: 0, raw: 0, tmp: 0, audit: 0 },
      errors: ["ttl: disk full"],
    };
    const lines = renderDreamReport(report);
    expect(lines[0]).toContain("staled 1");
    expect(lines[0]).not.toContain("staled unused");
    expect(renderDreamReport({ ...report, staledUnused: ["m-unused"] })[0]).toContain("staled 1, staled unused: 1");
    expect(lines[3]).toBe("  full sweep: activated 2, superseded 1, proposals closed 1, errors 1");
    expect(lines.slice(4)).toEqual(["  error: ttl: disk full"]);
  });

  test("renderWorkerResult prints one line per processed episode: created, activated, superseded (0.6.0-rc.3 §2.4), proposals, outcomes, then the non-zero ladder / remember counts", () => {
    const episode: ProcessedEpisode = {
      episodeId: "ep1a2b3c4d5e6f7a8b9c",
      runId: "run9f8e7d6c5b4a3b2c1",
      status: "ok",
      fromCache: true,
      op: { id: "run9f8e7d6c5b4a3b2c1", kind: "extract", noop: false, wrote: true },
      outcomes: 3,
      created: ["m-replacement"],
      activated: ["m-replacement"],
      superseded: ["m-target"],
      proposals: [],
      escalated: ["m-ladder"],
      remembered: [],
    };
    const result: WorkerResult = {
      command: "extract",
      exitCode: 0,
      busy: false,
      loops: 1,
      inserted: 1,
      processed: [episode],
      skipped: [],
      waiting: null,
      dream: null,
      snapshotBuilt: false,
      errors: [],
    };
    expect(renderWorkerResult(result, "replay")).toEqual([
      "extract: provider replay; inserted 1 episode from queue, processed 1 run, skipped 0, loops 1",
      "  episode ep1a2b3c run run9f8e7 ok (raw cache): created 1, activated 1, superseded 1, proposals 0, outcomes 3, escalated 1",
    ]);
  });
});

describe("hm trace", () => {
  test("prints the ledger timeline grouped by turn with the state and the session's episodes", async () => {
    const lines: LedgerLine[] = [
      promptLine("fix the failing build", { turn_key: "t1", seq: 1 }),
      toolFailLine("npm run build", "Exit code 1\nmissing script", { turn_key: "t1", seq: 2 }),
      toolOkLine("pnpm run build", { turn_key: "t1", seq: 3 }),
      assistantLine("Built with pnpm.", { turn_key: "t1", seq: 4 }),
      promptLine("now run the tests", { turn_key: "t2", seq: 5 }),
    ];
    const file = ledgerFile(project.paths, "claude-code", SESSION_KEY);
    let offset = 0;
    for (const line of lines) offset += appendLedgerLine(file, line);
    const state = createSessionState("claude-code", SESSION_ID, SESSION_KEY, CLI_NOW);
    writeSessionState(stateFile(project.paths, "claude-code", SESSION_KEY), { ...state, turn_key: "t2", segment: 1, turn_start_offset: offset });
    await seedProject(project, (db) => {
      insertEpisode(db, { session_id: SESSION_ID, turn_key: "t1" }, CLI_NOW);
    });

    const traced = await runHm(project, ["trace", SESSION_KEY, "--json"]);
    expect(traced.code).toBe(0);
    const report = traced.json<TraceReport>();
    expect(report).toMatchObject({ host: "claude-code", session_key: SESSION_KEY, total_lines: 5, bad_lines: 0 });
    expect(report.state?.session_id).toBe(SESSION_ID);
    expect(report.lines.map((line) => line.kind)).toEqual(["prompt", "tool_fail", "tool_ok", "assistant", "prompt"]);
    expect(report.episodes).toHaveLength(1);

    const text = await runHm(project, ["trace", `claude-code-${SESSION_KEY}`]);
    expect(text.stdout).toContain("--- turn t1 ---");
    expect(text.stdout).toContain("--- turn t2 ---");
    expect(text.stdout).toContain("tool_fail bash");
    const limited = (await runHm(project, ["trace", SESSION_ID, "--limit", "2", "--json"])).json<TraceReport>();
    expect(limited.lines).toHaveLength(2);
    expect(limited.lines[0]!.kind).toBe("assistant");

    const unknown = await runHm(project, ["trace", "0123456789abcdef"]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain(`claude-code-${SESSION_KEY}`);
    expect((await runHm(project, ["trace"])).code).toBe(2);
  });
});

describe("hm trace: worktree label", () => {
  test("a prompt line with ws shows it in text and in --json", async () => {
    const file = ledgerFile(project.paths, "claude-code", SESSION_KEY);
    appendLedgerLine(file, promptLine("run the tests", { turn_key: "t1", seq: 1, ws: "wt1" }));
    const text = await runHm(project, ["trace", SESSION_KEY]);
    expect(text.stdout).toContain("prompt [ws wt1]: run the tests");
    const report = (await runHm(project, ["trace", SESSION_KEY, "--json"])).json<TraceReport>();
    expect(report.lines[0]).toMatchObject({ kind: "prompt", ws: "wt1" });
  });
});

describe("hm memory:why", () => {
  test("replays the before_tool decision over the snapshot and explains suppressions", async () => {
    let pitfallId = "";
    let policyId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      pitfallId = memories.create(
        autoMemory({
          summary: "Run pnpm test instead of npm test",
          status: "active",
          enforcement: "soft_deny",
          triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" },
          signatureKey: "bash|command|cmd|pm test",
          relevantTools: ["bash"],
        })
      ).id;
      policyId = memories.create(
        humanMemory({
          summary: "Confirm before editing the lockfile",
          type: "policy",
          policySubtype: "hard",
          enforcement: "confirm",
          scopeGlob: "**/*",
          lifecycleTriggers: ["before_tool"],
          triggerSignature: { tool: "edit", target: "path", pattern_kind: "glob", pattern: "**/pnpm-lock.yaml" },
        })
      ).id;
    });

    const fired = await runHm(project, ["memory:why", "--tool", "Bash", "--target", "npm test", "--json"], clockOptions());
    expect(fired.code).toBe(0);
    const report = fired.json<MemoryWhyReport>();
    expect(report.tool).toEqual({ host_name: "Bash", canonical: "bash", dialect: "bash" });
    expect(report.snapshot.source).toBe("file");
    expect(report.decision.decision).toBe("deny");
    expect(report.decision.enforcement).toBe("soft_deny");
    expect(report.decision.activated.map((item) => item.id)).toEqual([pitfallId]);
    expect(report.decision.suppressed.find((entry) => entry.id === policyId)?.kind).toBe("signature_mismatch");
    expect(report.decision.fired?.signature_keys).toEqual(["bash|command|cmd|npm test"]);

    const miss = (await runHm(project, ["memory:why", "--tool", "bash", "--target", "npm run build", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(miss.decision.decision).toBe("none");
    expect(miss.decision.suppressed.find((entry) => entry.id === pitfallId)?.kind).toBe("signature_mismatch");

    const confirm = (await runHm(project, ["memory:why", "--tool", "Edit", "--target", "pnpm-lock.yaml", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(confirm.decision.decision).toBe("ask");
    expect(confirm.decision.activated.map((item) => item.id)).toEqual([policyId]);
    const downgraded = (await runHm(project, ["memory:why", "--tool", "Edit", "--target", "pnpm-lock.yaml", "--permission-mode", "bypassPermissions", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(downgraded.decision).toMatchObject({ decision: "deny", enforcement: "soft_deny", downgraded: true, delivery: "before_downgraded" });

    // a worktree path is evaluated as the main checkout's file (`runHm` passes `--root <project.root>`)
    const wt = writeLinkedWorktree(project.root, `${project.root}-wt`);
    try {
      const fromWorktree = await runHm(project, ["memory:why", "--tool", "Edit", "--target", join(wt, "pnpm-lock.yaml"), "--json"], clockOptions(CLI_NOW, { cwd: wt }));
      expect(fromWorktree.code).toBe(0);
      const report = fromWorktree.json<MemoryWhyReport>();
      expect(report.target).toMatchObject({ target: "pnpm-lock.yaml", scopeRefs: ["pnpm-lock.yaml"] });
      expect(report.decision.decision).toBe("ask");
    } finally {
      rmSync(wt, { recursive: true, force: true });
    }

    const text = await runHm(project, ["memory:why", "--tool", "Bash", "--target", "npm test"], clockOptions());
    expect(text.stdout).toContain("decision: deny (soft_deny)");
    expect(text.stdout).toContain("signature_mismatch");

    rmSync(project.paths.snapshotActive);
    const fromDb = (await runHm(project, ["memory:why", "--tool", "Bash", "--target", "npm test", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(fromDb.snapshot.source).toBe("database");
    expect(fromDb.decision.activated.map((item) => item.id)).toEqual([pitfallId]);

    const neither = await runHm(project, ["memory:why", "--target", "npm test"]);
    expect(neither.code).toBe(2);
    expect(neither.stderr).toContain("--tool or --prompt is required");
    expect((await runHm(project, ["memory:why", "--tool", "Bash"])).code).toBe(2);
    expect((await runHm(project, ["memory:why", "--tool", "Bash", "--input", "not json"])).code).toBe(2);
  });

  test("--session derives already_fired from the session's ledger tail", async () => {
    let pitfallId = "";
    await seedProject(project, (db) => {
      pitfallId = new MemoryRepository(db, { clock: () => CLI_NOW }).create(
        autoMemory({
          summary: "Run pnpm test instead of npm test",
          status: "active",
          enforcement: "soft_deny",
          triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" },
          signatureKey: "bash|command|cmd|pm test",
          relevantTools: ["bash"],
        })
      ).id;
    });
    const file = ledgerFile(project.paths, "claude-code", SESSION_KEY);
    appendLedgerLine(file, promptLine("run the tests", { turn_key: "t1", seq: 1 }));
    appendLedgerLine(file, {
      kind: "fired",
      ts: CLI_NOW,
      seq: 2,
      turn_key: "t1",
      memory_ids: [pitfallId],
      rule_codes: [],
      tool: "bash",
      target_digest: "npm test",
      delivery: "before",
      decision: "deny",
      enforcement: "soft_deny",
      signature_keys: ["bash|command|cmd|pm test"],
    });
    writeSessionState(stateFile(project.paths, "claude-code", SESSION_KEY), { ...createSessionState("claude-code", SESSION_ID, SESSION_KEY, CLI_NOW), turn_key: "t1", turn_start_offset: 0 });

    const report = (await runHm(project, ["memory:why", "--tool", "Bash", "--target", "npm test", "--session", SESSION_KEY, "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(report.tail.fired_keys).toEqual([`${pitfallId}|bash`]);
    expect(report.decision.decision).toBe("none");
    expect(report.decision.suppressed.find((entry) => entry.id === pitfallId)?.kind).toBe("already_fired");
  });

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
    expect(gated.suppressed.find((entry) => entry.id === prefixOnlyId)?.reason).toBe("no exact term match among 1 prefix hit(s) of 2 query terms (1–2-stem prompt)");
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

    // --session contributes the last scope ref of that session's ledger tail (deriveTailState: the last tool line's first scope ref),
    // so the `src/db/**` row intersects through it although the prompt names no path (design §3 item 5; final review CLI-5 / T12 F4).
    const file = ledgerFile(project.paths, "claude-code", SESSION_KEY);
    appendLedgerLine(file, promptLine("edit the store", { turn_key: "t9", seq: 1 }));
    appendLedgerLine(file, toolOkLine("src/db/store.ts", { seq: 2, turn_key: "t9", tool: "edit", host_tool: "Edit", shell_dialect: null, scope_refs: ["src/db/store.ts"] }));
    appendLedgerLine(file, toolOkLine("cat src/other.ts", { seq: 3, turn_key: "t9", agent_id: "a1", scope_refs: ["src/other.ts"] }));
    writeSessionState(stateFile(project.paths, "claude-code", SESSION_KEY), { ...createSessionState("claude-code", SESSION_ID, SESSION_KEY, CLI_NOW), turn_key: "t9", turn_start_offset: 0 });
    const withSession = (await runHm(project, ["memory:why", "--prompt", "finally blocks", "--session", SESSION_KEY, "--json"], clockOptions())).json<MemoryWhyPromptReport>();
    expect(withSession.tail).toEqual({ session: `claude-code-${SESSION_KEY}`, last_scope_ref: "src/db/store.ts" });
    expect(withSession.path_tokens).toEqual([]);
    expect(withSession.activated.map((item) => item.id)).toContain(scopedId);
    const sessionText = await runHm(project, ["memory:why", "--prompt", "finally blocks", "--session", SESSION_KEY], clockOptions());
    expect(sessionText.code).toBe(0);
    expect(sessionText.stdout).toContain(`; session claude-code-${SESSION_KEY}, last scope ref src/db/store.ts`);

    const both = await runHm(project, ["memory:why", "--tool", "Bash", "--prompt", "pnpm test"]);
    expect(both.code).toBe(2);
    expect(both.stderr).toContain("--tool and --prompt are mutually exclusive");
    const blank = await runHm(project, ["memory:why", "--prompt", "   "]);
    expect(blank.code).toBe(2);
    expect(blank.stderr).toContain("--prompt needs text");
    // the tool-call flags are a usage error with --prompt (deferred T12 F3), not silently ignored
    const ignored = await runHm(project, ["memory:why", "--prompt", "pnpm test", "--permission-mode", "bypassPermissions"]);
    expect(ignored.code).toBe(2);
    expect(ignored.stderr).toContain("--prompt takes no --permission-mode");
    expect(ignored.stderr).toContain("those flags describe a tool call: use them with --tool");
    const all = await runHm(project, ["memory:why", "--prompt", "pnpm test", "--target", "npm test", "--input", "{}", "--permission-mode", "default"]);
    expect(all.code).toBe(2);
    expect(all.stderr).toContain("--prompt takes no --target, --input, --permission-mode");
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
});
