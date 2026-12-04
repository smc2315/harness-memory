import { describe, expect, test } from "vitest";

import { BARE_CORRECTION_WEIGHT, EVIDENCE_WEIGHT_CAP, EVIDENCE_WEIGHTS, computeEvidenceWeight } from "../src/core/episode-types";
import { episodeId } from "../src/core/ids";
import { LEDGER_LIMITS, type LedgerLine } from "../src/core/ledger-types";
import {
  buildEpisodeDescriptor,
  classifyFiredOutcome,
  isEligibleForExtraction,
  normalizeDigest,
  renderContextRef,
  type BuildEpisodeInput,
} from "../src/dream/episode";
import type { OffsetLedgerLine } from "../src/dream/ledger";
import { assistantLine, firedLine, loadLedgerFixture, promptLine, toolFailLine, toolOkLine } from "./helpers/ledger-fixture";

const NOW = "2026-11-08T23:59:59.000Z";

function turnLines(fixture: string, turnKey: string): OffsetLedgerLine[] {
  return loadLedgerFixture(fixture).lines.filter((line) => line.turn_key === turnKey);
}

function build(lines: readonly LedgerLine[], overrides: Partial<BuildEpisodeInput> = {}) {
  const offsets = lines as readonly OffsetLedgerLine[];
  const first = offsets[0];
  const last = offsets[offsets.length - 1];
  return buildEpisodeDescriptor({
    host: "claude-code",
    sessionId: "session-1",
    sessionKey: "k1",
    turnKey: lines[0]?.turn_key ?? "t1",
    segment: 0,
    lines,
    byteStart: typeof first?.offset === "number" ? first.offset : 0,
    byteEnd: typeof last?.offset === "number" ? last.offset + last.length : 0,
    ledgerFileName: "claude-code-k1.jsonl",
    closeReason: "stop",
    now: NOW,
    ...overrides,
  });
}

describe("buildEpisodeDescriptor", () => {
  test("s01: a turn with only a correction prompt has flags.correction=1 and evidence_weight 1 — a bare cue, no corrected turn (rc.2 §5)", () => {
    const lines = turnLines("s01-correction-only.jsonl", "p1");
    const descriptor = build(lines);
    expect(descriptor.flags).toEqual({ correction: 1 });
    expect(descriptor.evidence_weight).toBe(BARE_CORRECTION_WEIGHT);
    expect(descriptor.evidence_weight).toBe(1);
    expect(descriptor.tools).toEqual([]);
    expect(descriptor.scope_refs).toEqual([]);
    expect(descriptor.failure_signatures).toEqual([]);
    expect(descriptor.fired).toEqual([]);
    expect(descriptor.event_count).toBe(2);
    expect(descriptor.prompt_text).toContain("pnpm test");
    expect(descriptor.last_assistant_message).toContain("pnpm test");
    expect(descriptor.id).toBe(episodeId("claude-code", "session-1", "p1", 0));
    expect(descriptor.ledger_ref).toBe(`ledger/claude-code-k1.jsonl#${lines[0]!.offset}-${lines[1]!.offset + lines[1]!.length}`);
    expect(descriptor.started_at).toBe("2026-11-08T10:00:01.000Z");
    expect(descriptor.closed_at).toBe(NOW);
    expect(descriptor.correction_for).toBeNull();
    expect(descriptor.context_ref).toBeNull();
    expect(descriptor.schema).toBe("episode.v1");
    expect(isEligibleForExtraction(descriptor)).toEqual({ eligible: true, reason: "evidence" });
  });

  test("s02: failure resolved by the pnpm equivalent, not by the ls in between", () => {
    const descriptor = build(turnLines("s02-fail-then-resolve.jsonl", "p2"));
    expect(descriptor.failure_signatures).toEqual([
      { sig: "bash|exit_1|pm test", class: "exit_1", tool: "bash", scope_ref: null, program_token: "pm test", failed_seq: 2002, resolved_seq: 2004 },
    ]);
    expect(descriptor.flags).toEqual({ failure: 1, resolution: 1 });
    expect(descriptor.evidence_weight).toBe(2);
    expect(descriptor.tools).toEqual(["bash"]);
    expect(descriptor.event_count).toBe(5);
  });

  test("s07: PowerShell failure resolved after an edit; scope refs and tools collected", () => {
    const descriptor = build(turnLines("s07-powershell-fail.jsonl", "p7"));
    expect(descriptor.failure_signatures[0]).toMatchObject({ sig: "bash|exit_1|pm build", failed_seq: 7002, resolved_seq: 7004 });
    expect(descriptor.scope_refs).toEqual(["src/index.ts"]);
    expect(descriptor.tools).toEqual(["bash", "edit"]);
    expect(descriptor.evidence_weight).toBe(2);
  });

  test("an unresolved failure weighs 1; bare correction + remember + three resolutions are capped at 10", () => {
    const bare = build([promptLine("run it", { seq: 1 }), toolFailLine("npm test", "Exit code 1", { seq: 2, program_token: "pm test", failure_class: "exit_1" })]);
    expect(bare.flags).toEqual({ failure: 1 });
    expect(bare.evidence_weight).toBe(1);

    const heavy = build([
      promptLine("no, remember to use pnpm", { seq: 1, correction: 1, remember: 1 }),
      toolFailLine("npm test", "Exit code 1", { seq: 2, program_token: "pm test", failure_class: "exit_1" }),
      toolOkLine("pnpm test", { seq: 3, program_token: "pm test" }),
      toolFailLine("npm run lint", "Exit code 1", { seq: 4, program_token: "pm lint", failure_class: "exit_1" }),
      toolOkLine("pnpm lint", { seq: 5, program_token: "pm lint" }),
      toolFailLine("npm run build", "Exit code 1", { seq: 6, program_token: "pm build", failure_class: "exit_1" }),
      toolOkLine("pnpm build", { seq: 7, program_token: "pm build" }),
    ]);
    expect(heavy.flags).toEqual({ correction: 1, remember: 1, failure: 1, resolution: 1 });
    expect(heavy.evidence_weight).toBe(EVIDENCE_WEIGHT_CAP);
  });

  test("flags are re-derived from the text when the prompt line flags are 0; the regex alone is a bare cue (1)", () => {
    const descriptor = build([promptLine("don't do that, use pnpm", { seq: 1 })]);
    expect(descriptor.flags.correction).toBe(1);
    expect(descriptor.evidence_weight).toBe(1);
  });

  test("a decision marker in the last assistant message makes a weight-0 turn eligible", () => {
    const descriptor = build([promptLine("which runner?", { seq: 1 }), assistantLine("We'll use vitest for all packages.", { seq: 2 })]);
    expect(descriptor.flags).toEqual({ decision: 1 });
    expect(descriptor.evidence_weight).toBe(0);
    expect(isEligibleForExtraction(descriptor)).toEqual({ eligible: true, reason: "decision" });
  });

  test("a read-only turn has no signal", () => {
    const descriptor = build([promptLine("show me the config", { seq: 1 }), toolOkLine("cat package.json", { seq: 2, scope_refs: ["package.json"] }), assistantLine("Here it is.", { seq: 3 })]);
    expect(descriptor.evidence_weight).toBe(0);
    expect(descriptor.flags).toEqual({});
    expect(isEligibleForExtraction(descriptor)).toEqual({ eligible: false, reason: "no_signal" });
    expect(isEligibleForExtraction({ host: "import", evidence_weight: 0, flags: {}, close_reason: "import", event_count: 1 })).toEqual({ eligible: true, reason: "import" });
  });

  test("subagent lines are excluded unless includeAgentLines is set", () => {
    const lines = [promptLine("go", { seq: 1 }), toolOkLine("src/sub.ts", { seq: 2, tool: "edit", scope_refs: ["src/sub.ts"], agent_id: "agent-1" }), assistantLine("done", { seq: 3 })];
    const excluded = build(lines);
    expect(excluded.tools).toEqual([]);
    expect(excluded.scope_refs).toEqual([]);
    expect(excluded.event_count).toBe(2);
    const included = build(lines, { includeAgentLines: true });
    expect(included.tools).toEqual(["edit"]);
    expect(included.event_count).toBe(3);
  });

  test("correction_for carries the corrected episode's tool lines as uncitable context, and only then does the correction weigh 2", () => {
    const corrected = turnLines("s02-fail-then-resolve.jsonl", "p2");
    const lines = turnLines("s01-correction-only.jsonl", "p1");
    const descriptor = build(lines, { correctionFor: "episode-prev", contextLines: corrected });
    expect(descriptor.correction_for).toBe("episode-prev");
    expect(descriptor.context_ref).toContain("(prev) tool_fail bash(bash): npm test — exit_1:");
    expect(descriptor.context_ref).toContain("(prev) tool_ok bash(bash): pnpm test — resolves bash|exit_1|pm test");
    expect(descriptor.context_ref).not.toContain("e2002");
    expect(descriptor.flags.correction).toBe(1);
    // rc.2 §5: a correction of a previous turn that ran tools is the full correction signal.
    expect(descriptor.evidence_weight).toBe(EVIDENCE_WEIGHTS.correction);

    expect(build(lines, { contextLines: corrected }).context_ref).toBeNull();
    // Context without correction_for is not a correction of that turn: bare cue.
    expect(build(lines, { contextLines: corrected }).evidence_weight).toBe(1);
    // A pre-rendered context (import / replay) stands for the corrected turn's tool lines.
    const prerendered = build(lines, { correctionFor: "episode-prev", contextRef: "pre-rendered" });
    expect(prerendered.context_ref).toBe("pre-rendered");
    expect(prerendered.evidence_weight).toBe(2);
    // correction_for whose corrected turn had no tool line (or whose lines are unknown) stays a bare cue.
    expect(build(lines, { correctionFor: "episode-prev", contextLines: [promptLine("earlier", { seq: 1 }), assistantLine("talk only", { seq: 2 })] }).evidence_weight).toBe(1);
    expect(build(lines, { correctionFor: "episode-prev", contextLines: null }).evidence_weight).toBe(1);
    expect(build(lines, { correctionFor: "episode-prev" }).evidence_weight).toBe(1);
  });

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

  test("scope refs are unioned in first-appearance order and capped at 50", () => {
    const lines: LedgerLine[] = [promptLine("edit everything", { seq: 1 })];
    for (let i = 0; i < 70; i += 1) {
      lines.push(toolOkLine(`src/f${i}.ts`, { seq: 2 + i, tool: "edit", scope_refs: [`src/f${i}.ts`, "src/shared.ts"] }));
    }
    const descriptor = build(lines);
    expect(descriptor.scope_refs).toHaveLength(50);
    expect(descriptor.scope_refs.slice(0, 3)).toEqual(["src/f0.ts", "src/shared.ts", "src/f1.ts"]);
  });

  test("the same signature failing twice is one entry; a failure after a resolution is a new entry", () => {
    const twice = build([
      promptLine("x", { seq: 1 }),
      toolFailLine("npm test", "Exit code 1", { seq: 2, program_token: "pm test", failure_class: "exit_1" }),
      toolFailLine("npm test", "Exit code 1", { seq: 3, program_token: "pm test", failure_class: "exit_1" }),
      toolOkLine("pnpm test", { seq: 4, program_token: "pm test" }),
    ]);
    expect(twice.failure_signatures).toHaveLength(1);
    expect(twice.failure_signatures[0]).toMatchObject({ failed_seq: 2, resolved_seq: 4 });
    // the success is `pnpm test` — a manager switch, so this pair is no transient retry; the duplicate-failure case is pinned in the rc.4 §4.1 boundary test below.
    expect(twice.failure_signatures[0]).not.toHaveProperty("transient");
    expect(twice.evidence_weight).toBe(2);

    const regression = build([
      promptLine("x", { seq: 1 }),
      toolFailLine("npm test", "Exit code 1", { seq: 2, program_token: "pm test", failure_class: "exit_1" }),
      toolOkLine("npm test", { seq: 3, program_token: "pm test" }),
      toolFailLine("npm test", "Exit code 1", { seq: 4, program_token: "pm test", failure_class: "exit_1" }),
    ]);
    // rc.4 §4.1: the identical `npm test` succeeding right after its failure is a transient retry (entry marked, weight 0);
    // the failure that follows is a new, open entry (1). Today's 3 becomes 1 — the pinned transient case.
    expect(regression.failure_signatures.map((entry) => [entry.failed_seq, entry.resolved_seq, entry.transient === true])).toEqual([
      [2, 3, true],
      [4, null, false],
    ]);
    expect(regression.flags).toEqual({ failure: 1, resolution: 1, transient_retry: 1 });
    expect(regression.evidence_weight).toBe(1);
  });

  test("rc.4 §4.1: the unchanged command succeeding right after its failure is a transient retry (weight 0); a manager switch, a tool line between, a repeated failure, a sub-agent line between, a path-digest tool or a clipped digest is not", () => {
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

    // a second failure of the same signature between the first failure and the success blocks the mark too: the tool line right before the success is that duplicate tool_fail (seq 3), not the entry's own (seq 2).
    const repeated = build([
      promptLine("run it", { seq: 1 }),
      fail("npm test", 2),
      fail("npm test", 3),
      toolOkLine("npm test", { seq: 4, program_token: "pm test", resolution_of: "bash|exit_127|pm test" }),
    ]);
    expect(repeated.failure_signatures).toHaveLength(1);
    expect(repeated.failure_signatures[0]).toMatchObject({ failed_seq: 2, resolved_seq: 4 });
    expect(repeated.failure_signatures[0]).not.toHaveProperty("transient");
    expect(repeated.evidence_weight).toBe(2);

    // a sub-agent's tool line between is work too (not part of this descriptor, but it lies between): no mark.
    const delegated = build([
      promptLine("run it", { seq: 1 }),
      fail("npm test", 2),
      toolOkLine("npm install", { seq: 3, program_token: "pm install", agent_id: "sub-1" }),
      toolOkLine("npm test", { seq: 4, program_token: "pm test", resolution_of: "bash|exit_127|pm test" }),
    ]);
    expect(delegated.failure_signatures[0]).toMatchObject({ failed_seq: 2, resolved_seq: 4 });
    expect(delegated.failure_signatures[0]).not.toHaveProperty("transient");
    expect(delegated.evidence_weight).toBe(2);
    expect(delegated.tools).toEqual(["bash"]);
    expect(delegated.event_count).toBe(3);

    // a path-digest tool (edit / write / read / glob / grep): the digest is the file, not the call, so a failed Edit followed by a
    // different Edit of the same file that succeeds is a changed call by construction — never transient (final review BIRTH-1).
    const editPair = build([
      promptLine("fix the import", { seq: 1 }),
      toolFailLine("src/app.ts", "String to replace not found", { seq: 2, tool: "edit", host_tool: "Edit", shell_dialect: null, scope_refs: ["src/app.ts"] }),
      toolOkLine("src/app.ts", { seq: 3, tool: "edit", host_tool: "Edit", shell_dialect: null, scope_refs: ["src/app.ts"], resolution_of: "edit|other|src/app.ts" }),
    ]);
    expect(editPair.failure_signatures).toEqual([
      { sig: "edit|other|src/app.ts", class: "other", tool: "edit", scope_ref: "src/app.ts", program_token: null, failed_seq: 2, resolved_seq: 3 },
    ]);
    expect(editPair.flags).toEqual({ failure: 1, resolution: 1 });
    expect(editPair.evidence_weight).toBe(2);
    expect(isEligibleForExtraction(editPair)).toEqual({ eligible: true, reason: "evidence" });
    // a fetch digest is the url, i.e. the call: the identical fetch succeeding next is a retry.
    const fetchPair = build([
      promptLine("check the status page", { seq: 1 }),
      toolFailLine("https://status.example.com/api", "503 Service Unavailable", { seq: 2, tool: "fetch", host_tool: "WebFetch", shell_dialect: null }),
      toolOkLine("https://status.example.com/api", { seq: 3, tool: "fetch", host_tool: "WebFetch", shell_dialect: null, resolution_of: "fetch|other|" }),
    ]);
    expect(fetchPair.failure_signatures[0]).toMatchObject({ transient: true });
    expect(fetchPair.evidence_weight).toBe(0);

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

  test("ledgerRef override for import episodes", () => {
    const descriptor = build([promptLine("- Never commit .env files", { seq: 1, turn_key: "import-1" })], {
      host: "import",
      ledgerRef: "import:docs/CLAUDE.md",
      closeReason: "import",
    });
    expect(descriptor.ledger_ref).toBe("import:docs/CLAUDE.md");
    expect(descriptor.close_reason).toBe("import");
  });
});

describe("computeEvidenceWeight (rc.2 §5)", () => {
  test("the correction flag adds 2 only when the correction references a tool-bearing previous turn, else 1", () => {
    expect(computeEvidenceWeight({ correction: 1 }, [])).toBe(1);
    expect(computeEvidenceWeight({ correction: 1 }, [], {})).toBe(1);
    expect(computeEvidenceWeight({ correction: 1 }, [], { correctionReferencesPreviousTurn: false })).toBe(1);
    expect(computeEvidenceWeight({ correction: 1 }, [], { correctionReferencesPreviousTurn: true })).toBe(2);
    // The option only concerns the correction flag: remember and failures are unchanged.
    expect(computeEvidenceWeight({ remember: 1 }, [{ resolved_seq: null }], { correctionReferencesPreviousTurn: true })).toBe(4);
    expect(computeEvidenceWeight({ correction: 1, remember: 1 }, [{ resolved_seq: 5 }])).toBe(6);
    expect(computeEvidenceWeight({ correction: 1, remember: 1 }, [{ resolved_seq: 5 }], { correctionReferencesPreviousTurn: true })).toBe(7);
  });

  test("rc.4 §4.1: a transient entry adds 0 — neither the 2 of a resolution nor the 1 of an open failure", () => {
    expect(computeEvidenceWeight({ failure: 1, resolution: 1, transient_retry: 1 }, [{ resolved_seq: 3, transient: true }])).toBe(0);
    expect(computeEvidenceWeight({ failure: 1, resolution: 1 }, [{ resolved_seq: 3 }])).toBe(2);
    expect(computeEvidenceWeight({ failure: 1, resolution: 1, transient_retry: 1 }, [{ resolved_seq: 3, transient: true }, { resolved_seq: null }])).toBe(1);
    expect(computeEvidenceWeight({ correction: 1, failure: 1, resolution: 1, transient_retry: 1 }, [{ resolved_seq: 3, transient: true }])).toBe(BARE_CORRECTION_WEIGHT);
  });
});

describe("isEligibleForExtraction (§5.3, rc.2 §5 interrupted closes)", () => {
  const corrected = turnLines("s02-fail-then-resolve.jsonl", "p2");

  test("an interrupted close with the prompt plus at most one event is no_signal whatever its flags", () => {
    const cueOnly = build([promptLine("no, don't do that", { seq: 1, correction: 1 })], { closeReason: "interrupted" });
    expect(cueOnly.event_count).toBe(1);
    expect(cueOnly.flags).toEqual({ correction: 1 });
    expect(cueOnly.evidence_weight).toBe(1);
    expect(isEligibleForExtraction(cueOnly)).toEqual({ eligible: false, reason: "no_signal" });

    const promptAndFailure = build([promptLine("run the build", { seq: 1 }), toolFailLine("npm run build", "Exit code 1", { seq: 2, program_token: "pm build", failure_class: "exit_1" })], { closeReason: "interrupted" });
    expect(promptAndFailure.event_count).toBe(2);
    expect(promptAndFailure.evidence_weight).toBe(1);
    expect(isEligibleForExtraction(promptAndFailure)).toEqual({ eligible: false, reason: "no_signal" });

    // Even a full correction of a tool-bearing turn, or a remember cue, is noise when the user interrupted at once.
    const fullCorrection = build([promptLine("use pnpm instead", { seq: 1, correction: 1, remember: 1 })], { closeReason: "interrupted", correctionFor: "episode-prev", contextLines: corrected });
    expect(fullCorrection.evidence_weight).toBe(5);
    expect(isEligibleForExtraction(fullCorrection)).toEqual({ eligible: false, reason: "no_signal" });
    const decision = build([promptLine("which runner?", { seq: 1 }), assistantLine("We'll use vitest for all packages.", { seq: 2 })], { closeReason: "interrupted" });
    expect(decision.flags).toEqual({ decision: 1 });
    expect(isEligibleForExtraction(decision)).toEqual({ eligible: false, reason: "no_signal" });
  });

  test("an interrupted close with three or more events is judged as before", () => {
    const lines = [
      promptLine("run the build", { seq: 1 }),
      toolFailLine("npm run build", "Exit code 1", { seq: 2, program_token: "pm build", failure_class: "exit_1" }),
      assistantLine("Investigating the failure.", { seq: 3 }),
    ];
    const withFailure = build(lines, { closeReason: "interrupted" });
    expect(withFailure.event_count).toBe(3);
    expect(isEligibleForExtraction(withFailure)).toEqual({ eligible: true, reason: "evidence" });

    const readOnly = build([promptLine("show me the config", { seq: 1 }), toolOkLine("cat package.json", { seq: 2 }), assistantLine("Here it is.", { seq: 3 })], { closeReason: "interrupted" });
    expect(isEligibleForExtraction(readOnly)).toEqual({ eligible: false, reason: "no_signal" });
    const decided = build([promptLine("which runner?", { seq: 1 }), toolOkLine("cat package.json", { seq: 2 }), assistantLine("We'll use vitest for all packages.", { seq: 3 })], { closeReason: "interrupted" });
    expect(isEligibleForExtraction(decided)).toEqual({ eligible: true, reason: "decision" });
  });

  test("a stop (or any other close) with a single prompt line is unchanged: a bare cue is still evidence", () => {
    const cueOnly = build([promptLine("no, don't do that", { seq: 1, correction: 1 })]);
    expect(cueOnly.close_reason).toBe("stop");
    expect(cueOnly.event_count).toBe(1);
    expect(isEligibleForExtraction(cueOnly)).toEqual({ eligible: true, reason: "evidence" });
    for (const closeReason of ["precompact", "session_end", "idle"] as const) {
      expect(isEligibleForExtraction(build([promptLine("remember: seed first", { seq: 1, remember: 1 })], { closeReason }))).toEqual({ eligible: true, reason: "evidence" });
    }
    // Import episodes qualify whatever their shape.
    expect(isEligibleForExtraction({ host: "import", evidence_weight: 0, flags: {}, close_reason: "interrupted", event_count: 1 })).toEqual({ eligible: true, reason: "import" });
  });
});

describe("fired outcomes (§9.3 B)", () => {
  test("s04: override when the same signature re-runs ok, heed when another tool runs first, none otherwise", () => {
    const descriptor = build(turnLines("s04-soft-deny-override.jsonl", "p4"));
    expect(descriptor.fired).toEqual([
      { memory_id: "mem-a", enforcement: "soft_deny", outcome: "override", tool: "bash" },
      { memory_id: "mem-b", enforcement: "soft_deny", outcome: "heed", tool: "bash" },
      { memory_id: "mem-c", enforcement: "advise", outcome: "none", tool: "bash" },
      { memory_id: "mem-d", enforcement: "soft_deny", outcome: "none", tool: "bash" },
    ]);
    expect(descriptor.tools).toEqual(["bash", "edit"]);
  });

  test("a soft_deny with no later tool call is none; a different command for the same tool is heed", () => {
    const noTool = [firedLine(["m"], { seq: 1, signature_keys: ["bash|command|cmd|pm test"] }), assistantLine("stopped", { seq: 2 })];
    expect(classifyFiredOutcome(noTool, 0)).toBe("none");
    const otherCommand = [firedLine(["m"], { seq: 1, signature_keys: ["bash|command|cmd|pm test"] }), toolOkLine("git status", { seq: 2, program_token: "git" })];
    expect(classifyFiredOutcome(otherCommand, 0)).toBe("heed");
    const noKeys = [firedLine(["m"], { seq: 1 }), toolOkLine("git status", { seq: 2 })];
    expect(classifyFiredOutcome(noKeys, 0)).toBe("override");
    const pathSignature = [
      firedLine(["m"], { seq: 1, tool: "edit", signature_keys: ["edit|path|glob|**/.env*"] }),
      toolOkLine(".env", { seq: 2, tool: "edit", shell_dialect: null, scope_refs: [".env"] }),
    ];
    expect(classifyFiredOutcome(pathSignature, 0)).toBe("override");
    expect(classifyFiredOutcome([promptLine("x", { seq: 1 })], 0)).toBe("none");
  });
});

describe("renderContextRef", () => {
  test("keeps the last 12 tool lines and ignores other kinds", () => {
    const lines: LedgerLine[] = [promptLine("x", { seq: 0 })];
    for (let i = 1; i <= 15; i += 1) lines.push(toolOkLine(`cmd-${i}`, { seq: i }));
    lines.push(assistantLine("done", { seq: 99 }));
    const rendered = renderContextRef(lines);
    expect(rendered?.split("\n")).toHaveLength(12);
    expect(rendered).toContain("cmd-4");
    expect(rendered).not.toContain("cmd-3\n");
    expect(renderContextRef([promptLine("x"), assistantLine("y")])).toBeNull();
  });
});
