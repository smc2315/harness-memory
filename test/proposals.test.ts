/**
 * Proposal operations (spec §5.7 step 6, §7.5): open-or-support, decisions per kind, the auto demotion
 * rule and expiry side effects.
 */

import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import type { Database as SqlJsDatabase } from "sql.js";

import { DEFAULT_CONFIG, DEFAULT_TTL } from "../src/core/config";
import { AuthorityViolationError } from "../src/core/errors";
import { resolvePaths } from "../src/core/paths";
import type { MemoryType, ProposalKind } from "../src/core/vocabulary";
import { ProposalRepository, type ProposalSupportRecord } from "../src/db/repositories/proposals";
import { ProvenanceRepository } from "../src/db/repositories/provenance";
import { TransitionRepository } from "../src/db/repositories/transitions";
import { runDream } from "../src/dream/consolidate";
import { type CreateMemoryInput, InvalidMemoryTransitionError, MemoryRepository } from "../src/memory/repository";
import {
  ProposalNotApplicableError,
  decideProposal,
  evaluateAutoDemotion,
  expireProposals,
  humanRejectedContest,
  openOrSupportProposal,
  parseProposalPayload,
  supportersCarryHumanSignal,
  targetOriginHasHumanSignal,
  withProposalPayload,
} from "../src/promotion/proposals";
import { transitionMemory } from "../src/promotion/transitions";
import { createTestDb } from "./helpers/create-test-db";
import { T0, autoMemory, humanMemory, insertEpisode, isoPlus } from "./helpers/memory-fixtures";

let db: SqlJsDatabase;
let memories: MemoryRepository;
let proposals: ProposalRepository;

beforeEach(async () => {
  db = await createTestDb({ now: T0 });
  memories = new MemoryRepository(db, { clock: () => T0 });
  proposals = new ProposalRepository(db);
});

function support(episodeId: string, sessionId: string, extra: { hasHumanSignal?: 0 | 1; deterministic?: 0 | 1 } = {}) {
  return { episodeId, sessionId, confidence: 0.8, ...extra };
}

/** `worker dream` on the database only (skipFiles: nothing under these paths is ever touched). */
const dreamPaths = resolvePaths(join(tmpdir(), "hm-proposals-dream-unused"));
async function dream(now: string) {
  db.run("BEGIN");
  try {
    const op = await runDream(db, { paths: dreamPaths, config: DEFAULT_CONFIG, now, skipFiles: true });
    db.run("COMMIT");
    return op;
  } catch (error) {
    db.run("ROLLBACK");
    throw error;
  }
}

function captureError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

describe("openOrSupportProposal", () => {
  test("opens once, then only adds support; derived counts follow; the target is flagged", () => {
    const target = memories.create(autoMemory({ status: "active" }));
    const first = openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.7, createdBy: "extractor", now: T0, support: support("ep-a", "s1") });
    expect(first).toMatchObject({ created: true, supportCount: 1, supportSessions: 1, skipped: null });
    const second = openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.7, createdBy: "extractor", now: isoPlus(T0, { hours: 1 }), support: support("ep-b", "s2") });
    expect(second).toMatchObject({ created: false, proposalId: first.proposalId, supportCount: 2, supportSessions: 2 });
    const flagged = memories.getById(target.id)!;
    expect(flagged.contested).toBe(1);
    expect(flagged.openProposalId).toBe(first.proposalId);
    expect(flagged.updatedAt).toBe(target.updatedAt);
  });

  test("a claim rejected within 30 days is skipped; after 30 days it opens again", () => {
    const target = memories.create(autoMemory({ status: "active" }));
    const first = openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.7, createdBy: "extractor", now: T0 });
    decideProposal(db, { proposalId: first.proposalId!, decidedBy: "human", accept: false, now: isoPlus(T0, { days: 1 }), ttl: DEFAULT_TTL });
    const soon = openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.7, createdBy: "extractor", now: isoPlus(T0, { days: 10 }) });
    expect(soon).toMatchObject({ proposalId: null, created: false, skipped: "recent_reject" });
    const later = openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.7, createdBy: "extractor", now: isoPlus(T0, { days: 40 }) });
    expect(later.created).toBe(true);
  });

  test("payload helpers round-trip", () => {
    const rationale = withProposalPayload("fix the scope", { scope_glob: "src/**", lifecycle_triggers: ["before_model"] });
    expect(parseProposalPayload(rationale)).toEqual({ scope_glob: "src/**", lifecycle_triggers: ["before_model"] });
    expect(parseProposalPayload("no payload here")).toBeNull();
  });
});

describe("decideProposal", () => {
  test("accepting a supersede by a human supersedes the target and makes the replacement an active human row", () => {
    const target = memories.create(humanMemory({ summary: "Old rule" }));
    const replacement = memories.create(autoMemory({ summary: "New rule", supersedesMemoryId: target.id }));
    const opened = openOrSupportProposal(db, { kind: "supersede", targetMemoryId: target.id, candidateMemoryId: replacement.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    const result = decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: true, now: isoPlus(T0, { hours: 1 }), note: "ok", ttl: DEFAULT_TTL });
    expect(result.effects).toEqual(["target:superseded", "replacement:active"]);
    expect(result.proposal.status).toBe("accepted");
    const oldRow = memories.getById(target.id)!;
    expect(oldRow.status).toBe("superseded");
    expect(oldRow.supersededByMemoryId).toBe(replacement.id);
    expect(oldRow.contested).toBe(0);
    expect(oldRow.openProposalId).toBeNull();
    const newRow = memories.getById(replacement.id)!;
    expect(newRow.status).toBe("active");
    expect(newRow.authority).toBe("human");
    expect(newRow.ttlExpiresAt).toBeNull();
    expect(new TransitionRepository(db).listForMemory(target.id)[0]).toMatchObject({ toStatus: "superseded", actor: "human", proposalId: opened.proposalId });
  });

  test("rejecting a supersede by a human rejects the still-candidate replacement", () => {
    const target = memories.create(humanMemory());
    const replacement = memories.create(autoMemory({ supersedesMemoryId: target.id }));
    const opened = openOrSupportProposal(db, { kind: "supersede", targetMemoryId: target.id, candidateMemoryId: replacement.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    const result = decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: false, now: T0, ttl: DEFAULT_TTL });
    expect(result.effects).toEqual(["replacement:rejected"]);
    expect(memories.getById(replacement.id)?.status).toBe("rejected");
    expect(memories.getById(target.id)?.status).toBe("active");
  });

  test("accepting a supersede whose replacement is no longer live is refused before anything is written", () => {
    const target = memories.create(humanMemory({ summary: "Old rule that must not dangle" }));
    const replacement = memories.create(autoMemory({ summary: "Replacement the user already rejected", supersedesMemoryId: target.id }));
    const opened = openOrSupportProposal(db, { kind: "supersede", targetMemoryId: target.id, candidateMemoryId: replacement.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    // `hm memory:reject <replacement>` while the proposal is still open
    transitionMemory(db, { memoryId: replacement.id, to: "rejected", actor: "human", reason: "cli:memory:reject", now: isoPlus(T0, { hours: 1 }) });

    const error = captureError(() => decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: true, now: isoPlus(T0, { hours: 2 }), ttl: DEFAULT_TTL }));
    expect(error).toBeInstanceOf(ProposalNotApplicableError);
    expect(error).toBeInstanceOf(InvalidMemoryTransitionError);
    expect(error).toMatchObject({ code: "candidate_not_live", proposalId: opened.proposalId, kind: "supersede" });
    expect((error as Error).message).toContain("is rejected");

    expect(memories.getById(target.id)).toMatchObject({ status: "active", supersededByMemoryId: null, contested: 1, openProposalId: opened.proposalId });
    expect(memories.getById(replacement.id)?.status).toBe("rejected");
    expect(proposals.getById(opened.proposalId!)?.status).toBe("open");
    expect(new TransitionRepository(db).listForMemory(target.id)).toEqual([]);

    // the way out is a reject: the proposal closes and the target is unflagged
    const rejected = decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: false, now: isoPlus(T0, { hours: 3 }), ttl: DEFAULT_TTL });
    expect(rejected.proposal.status).toBe("rejected");
    expect(rejected.effects).toEqual([]);
    expect(memories.getById(target.id)).toMatchObject({ status: "active", contested: 0, openProposalId: null });
  });

  test("auto_rule may not accept activate_policy / activate_global / merge", () => {
    const target = memories.create(autoMemory({ type: "policy" }));
    const opened = openOrSupportProposal(db, { kind: "activate_policy", targetMemoryId: target.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    expect(() => decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "auto_rule", accept: true, now: T0, ttl: DEFAULT_TTL })).toThrow(AuthorityViolationError);
    expect(proposals.getById(opened.proposalId!)?.status).toBe("open");
  });

  test("accepting activate_policy promotes the candidate to an active human row", () => {
    const target = memories.create(autoMemory({ type: "policy", ttlExpiresAt: isoPlus(T0, { days: 7 }) }));
    const opened = openOrSupportProposal(db, { kind: "activate_policy", targetMemoryId: target.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    const result = decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: true, now: T0, ttl: DEFAULT_TTL });
    expect(result.effects).toEqual(["target:active(human)"]);
    const row = memories.getById(target.id)!;
    expect(row).toMatchObject({ status: "active", authority: "human", ttlExpiresAt: null, promotionSource: "manual" });
  });

  test("accepting fix_scope applies the payload, clears needs_scope and makes the row human", () => {
    const target = memories.create(autoMemory({ scopeGlob: "**/*", needsScope: 1, lifecycleTriggers: ["before_model"] }));
    const rationale = withProposalPayload("set the scope", {
      scope_glob: "src/db/**",
      lifecycle_triggers: ["before_tool", "before_model"],
      trigger_signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" },
    });
    const opened = openOrSupportProposal(db, { kind: "fix_scope", targetMemoryId: target.id, rationale, confidence: 0.5, createdBy: "migration", now: T0 });
    const result = decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: true, now: T0, ttl: DEFAULT_TTL });
    expect(result.effects).toEqual(["target:scope_applied", "target:authority_human"]);
    const row = memories.getById(target.id)!;
    expect(row.scopeGlob).toBe("src/db/**");
    expect(row.lifecycleTriggers).toEqual(["before_model", "before_tool"]);
    expect(row.signatureKey).toBe("bash|command|cmd|npm test");
    expect(row.needsScope).toBe(0);
    expect(row.authority).toBe("human");
  });

  test("fix_signature with an uncompilable signature drops it and reports the reason", () => {
    const target = memories.create(humanMemory({ triggerSignature: { tool: "bash", target: "command", pattern_kind: "regex", pattern: "(a+)+$" } }));
    const rationale = withProposalPayload("fix", { trigger_signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm" } });
    const opened = openOrSupportProposal(db, { kind: "fix_signature", targetMemoryId: target.id, rationale, confidence: 0.5, createdBy: "consolidator", now: T0 });
    const result = decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: true, now: T0, ttl: DEFAULT_TTL });
    expect(result.effects[0]).toMatch(/^signature_dropped:signature_unspecific/);
    expect(memories.getById(target.id)?.triggerSignature).toBeNull();
  });

  test("a fix_scope / fix_signature proposal without a payload cannot be accepted: nothing is cleared, promoted or decided", () => {
    // Exactly what migration 019 inserts for an R2 victim (needs_scope = 1): prose, no @payload.
    const legacy = memories.create(autoMemory({ status: "active", scopeGlob: "**/*", needsScope: 1, lifecycleTriggers: ["before_model"], summary: "Legacy v0.5 row without a scope" }));
    const fixScope = openOrSupportProposal(db, {
      kind: "fix_scope",
      targetMemoryId: legacy.id,
      rationale: "v0.5 stored scope **/* and trigger before_model only; set scope, trigger and signature",
      confidence: 0.5,
      createdBy: "migration",
      now: T0,
      expiresInDays: 90,
    });
    const error = captureError(() => decideProposal(db, { proposalId: fixScope.proposalId!, decidedBy: "human", accept: true, now: T0, ttl: DEFAULT_TTL }));
    expect(error).toBeInstanceOf(ProposalNotApplicableError);
    expect(error).toMatchObject({ code: "payload_missing", kind: "fix_scope" });
    expect(memories.getById(legacy.id)).toMatchObject({ scopeGlob: "**/*", lifecycleTriggers: ["before_model"], needsScope: 1, authority: "auto", status: "active", openProposalId: fixScope.proposalId });
    expect(proposals.getById(fixScope.proposalId!)?.status).toBe("open");

    // The consolidator's fix_signature rationale is prose as well.
    const broken = { tool: "bash", target: "command", pattern_kind: "regex", pattern: "(a+)+$" } as const;
    const human = memories.create(humanMemory({ triggerSignature: broken }));
    const fixSignature = openOrSupportProposal(db, {
      kind: "fix_signature",
      targetMemoryId: human.id,
      rationale: "stored signature does not compile (signature_regex_unsafe: catastrophic backtracking); the hooks ignore it",
      confidence: 0.5,
      createdBy: "consolidator",
      now: T0,
    });
    expect(() => decideProposal(db, { proposalId: fixSignature.proposalId!, decidedBy: "human", accept: true, now: T0, ttl: DEFAULT_TTL })).toThrow(ProposalNotApplicableError);
    expect(memories.getById(human.id)?.triggerSignature).toEqual(broken);
    expect(proposals.getById(fixSignature.proposalId!)?.status).toBe("open");

    // Rejecting stays possible and is the only decision such a proposal takes.
    expect(decideProposal(db, { proposalId: fixSignature.proposalId!, decidedBy: "human", accept: false, now: T0, ttl: DEFAULT_TTL }).proposal.status).toBe("rejected");

    // With a payload the same kind still applies it (the 019 proposal could be re-opened with one by a future editor).
    const withPayload = openOrSupportProposal(db, { kind: "fix_scope", targetMemoryId: legacy.id, rationale: withProposalPayload("set the scope", { scope_glob: "src/db/**" }), confidence: 0.5, createdBy: "migration", now: isoPlus(T0, { hours: 1 }), rejectSkipDays: 0 });
    expect(withPayload.created).toBe(false);
    expect(withPayload.proposalId).toBe(fixScope.proposalId);
  });

  test("accepting revalidate extends the TTL and returns a stale row to active", () => {
    const target = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: -1 }), validationCount: 0 }));
    insertEpisode(db, { id: "ep-origin", session_id: "s1" });
    new ProvenanceRepository(db).insert({ memoryId: target.id, episodeId: "ep-origin", eventSeq: 1, relation: "origin", confidence: 0.8, createdAt: T0 });
    const opened = openOrSupportProposal(db, { kind: "revalidate", targetMemoryId: target.id, rationale: "ttl", confidence: 0.8, createdBy: "consolidator", now: T0 });
    const result = decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: true, now: T0, ttl: DEFAULT_TTL });
    expect(result.effects).toEqual(["target:revalidated"]);
    const row = memories.getById(target.id)!;
    expect(Date.parse(row.ttlExpiresAt!)).toBeGreaterThan(Date.parse(T0));
    expect(row.status).toBe("active");
  });

  test("rejecting a revalidate by a human stales the row as ttl_expired and the next dream does not re-propose it", async () => {
    const target = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: 30 }), summary: "Correction whose TTL ran out" }));
    // 0.6.0-rc.4 §5.1: under the default `full` a never-fired single-episode row would stale directly at its TTL; one fire keeps the revalidate path this test is about.
    memories.recordFire(target.id, { at: isoPlus(T0, { days: 1 }) });
    const atTtl = await dream(isoPlus(T0, { days: 31 }));
    expect(atTtl.report.revalidateProposals).toHaveLength(1);
    const proposalId = atTtl.report.revalidateProposals[0]!;

    const rejectedAt = isoPlus(T0, { days: 31, hours: 1 });
    const result = decideProposal(db, { proposalId, decidedBy: "human", accept: false, now: rejectedAt, ttl: DEFAULT_TTL });
    expect(result.proposal).toMatchObject({ status: "rejected", decidedBy: "human" });
    expect(result.effects).toEqual(["target:stale(ttl_expired)"]);
    expect(result.memories.map((memory) => memory.id)).toEqual([target.id]);
    expect(memories.getById(target.id)).toMatchObject({ status: "stale", statusReason: "ttl_expired", authority: "auto", contested: 0, openProposalId: null });
    expect(new TransitionRepository(db).listForMemory(target.id)).toEqual([
      expect.objectContaining({ fromStatus: "active", toStatus: "stale", actor: "human", proposalId, reason: "proposal:revalidate rejected", createdAt: rejectedAt }),
    ]);

    // Six hours later (dream.interval_hours) the consolidator finds no active row at its TTL: no second proposal.
    const next = await dream(isoPlus(T0, { days: 31, hours: 7 }));
    expect(next.report.revalidateProposals).toEqual([]);
    expect(next.report.staled).toEqual([]);
    expect(proposals.listOpen({ targetId: target.id })).toEqual([]);
    expect(proposals.listForMemory(target.id)).toHaveLength(1);
    expect(memories.getById(target.id)?.status).toBe("stale");

    // A revalidate rejected on a row that is no longer active changes nothing.
    const other = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: -1 }), summary: "Already demoted meanwhile" }));
    const opened = openOrSupportProposal(db, { kind: "revalidate", targetMemoryId: other.id, rationale: "ttl", confidence: 0.8, createdBy: "consolidator", now: T0 });
    transitionMemory(db, { memoryId: other.id, to: "stale", actor: "human", reason: "cli:memory:demote", now: T0 });
    const unchanged = decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: false, now: isoPlus(T0, { hours: 1 }), ttl: DEFAULT_TTL });
    expect(unchanged.effects).toEqual([]);
    expect(memories.getById(other.id)).toMatchObject({ status: "stale", statusReason: "human" });
  });

  test("accepting merge keeps the older row with the max enforcement and merged aliases; the loser is superseded", () => {
    const older = memories.create(autoMemory({ status: "active", summary: "Older", enforcement: "advise", aliases: ["a"], createdAt: T0, updatedAt: T0 }));
    const newer = memories.create(autoMemory({ status: "active", summary: "Newer", enforcement: "soft_deny", aliases: ["b"], createdAt: isoPlus(T0, { hours: 1 }), updatedAt: isoPlus(T0, { hours: 1 }) }));
    const opened = openOrSupportProposal(db, { kind: "merge", targetMemoryId: older.id, candidateMemoryId: newer.id, rationale: "dup", confidence: 0.9, createdBy: "consolidator", now: T0 });
    const result = decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "human", accept: true, now: isoPlus(T0, { hours: 2 }), ttl: DEFAULT_TTL });
    expect(result.effects).toEqual([`merge:survivor=${older.id}`]);
    const survivor = memories.getById(older.id)!;
    expect(survivor.enforcement).toBe("soft_deny");
    expect(survivor.aliases).toEqual(["a", "b"]);
    expect(survivor.status).toBe("active");
    const loser = memories.getById(newer.id)!;
    expect(loser.status).toBe("superseded");
    expect(loser.supersededByMemoryId).toBe(older.id);
  });

  test("stale accepted by auto_rule on a human row is refused before anything is written", () => {
    const target = memories.create(humanMemory());
    const opened = openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    expect(() => decideProposal(db, { proposalId: opened.proposalId!, decidedBy: "auto_rule", accept: true, now: T0, ttl: DEFAULT_TTL })).toThrow(AuthorityViolationError);
    expect(memories.getById(target.id)?.status).toBe("active");
    expect(proposals.getById(opened.proposalId!)?.status).toBe("open");
  });

  test("a given transitionReason is written to every transition the decision makes; proposal:<kind> otherwise (0.6.0-rc.3 §2.5)", () => {
    const reasonsOf = (memoryId: string) => new TransitionRepository(db).listForMemory(memoryId).map((entry) => entry.reason);
    const contest = (summary: string) => {
      const target = memories.create(autoMemory({ status: "active", summary: `${summary} target` }));
      const replacement = memories.create(autoMemory({ summary: `${summary} replacement`, supersedesMemoryId: target.id }));
      const opened = openOrSupportProposal(db, {
        kind: "supersede",
        targetMemoryId: target.id,
        candidateMemoryId: replacement.id,
        rationale: "r",
        confidence: 0.8,
        createdBy: "extractor",
        now: T0,
      });
      return { target, replacement, proposalId: opened.proposalId! };
    };

    const byDefault = contest("Default reason");
    decideProposal(db, { proposalId: byDefault.proposalId, decidedBy: "auto_rule", accept: true, now: T0, ttl: DEFAULT_TTL });
    expect(reasonsOf(byDefault.target.id)).toEqual(["proposal:supersede"]);
    expect(reasonsOf(byDefault.replacement.id)).toEqual(["proposal:supersede"]);

    const sweep = contest("Sweep reason");
    decideProposal(db, { proposalId: sweep.proposalId, decidedBy: "auto_rule", accept: true, now: T0, transitionReason: "full_sweep", ttl: DEFAULT_TTL });
    expect(reasonsOf(sweep.target.id)).toEqual(["full_sweep"]);
    expect(reasonsOf(sweep.replacement.id)).toEqual(["full_sweep"]);

    const demoted = memories.create(autoMemory({ status: "active", summary: "Stale with the default reason" }));
    const stale = openOrSupportProposal(db, { kind: "stale", targetMemoryId: demoted.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    decideProposal(db, { proposalId: stale.proposalId!, decidedBy: "auto_rule", accept: true, now: T0, ttl: DEFAULT_TTL });
    expect(reasonsOf(demoted.id)).toEqual(["proposal:stale"]);

    // the reject path (a human reject drops the still-candidate replacement) carries a given reason as well
    const rejected = contest("Rejected with a reason");
    decideProposal(db, { proposalId: rejected.proposalId, decidedBy: "human", accept: false, now: T0, transitionReason: "cli:review", ttl: DEFAULT_TTL });
    expect(reasonsOf(rejected.replacement.id)).toEqual(["cli:review"]);
    expect(reasonsOf(rejected.target.id)).toEqual([]);
  });

  test("auto_rule accept supersedes a candidate or ttl_expired-stale target; a human-demoted stale target is refused before writing (0.6.0-rc.3 §2.2)", () => {
    const transitions = new TransitionRepository(db);
    const contest = (targetId: string, summary: string) => {
      const replacement = memories.create(autoMemory({ summary, supersedesMemoryId: targetId }));
      const opened = openOrSupportProposal(db, {
        kind: "supersede",
        targetMemoryId: targetId,
        candidateMemoryId: replacement.id,
        rationale: "r",
        confidence: 0.8,
        createdBy: "extractor",
        now: T0,
      });
      return { replacement, proposalId: opened.proposalId! };
    };
    const now = isoPlus(T0, { hours: 1 });

    const candidateTarget = memories.create(autoMemory({ summary: "Candidate target" }));
    const first = contest(candidateTarget.id, "Replaces the candidate");
    const resolved = decideProposal(db, { proposalId: first.proposalId, decidedBy: "auto_rule", accept: true, now, note: "full_autonomy", ttl: DEFAULT_TTL });
    expect(resolved.effects).toEqual(["target:superseded", "replacement:active"]);
    expect(resolved.proposal).toMatchObject({ status: "accepted", decidedBy: "auto_rule", decisionNote: "full_autonomy" });
    expect(memories.getById(candidateTarget.id)).toMatchObject({
      status: "superseded",
      statusReason: "auto_rule",
      supersededByMemoryId: first.replacement.id,
      contested: 0,
      openProposalId: null,
    });
    expect(memories.getById(first.replacement.id)).toMatchObject({
      status: "active",
      authority: "auto",
      promotionSource: "auto",
      ttlExpiresAt: isoPlus(now, { days: 30 }),
    });

    const expiredTarget = memories.create(autoMemory({ status: "active", summary: "Expired target" }));
    transitionMemory(db, { memoryId: expiredTarget.id, to: "stale", actor: "expiry", reason: "ttl", now: T0 });
    const second = contest(expiredTarget.id, "Replaces the expired row");
    expect(decideProposal(db, { proposalId: second.proposalId, decidedBy: "auto_rule", accept: true, now, ttl: DEFAULT_TTL }).effects).toEqual([
      "target:superseded",
      "replacement:active",
    ]);
    expect(memories.getById(expiredTarget.id)).toMatchObject({ status: "superseded", statusReason: "auto_rule", supersededByMemoryId: second.replacement.id });
    expect(transitions.listForMemory(expiredTarget.id).map((entry) => entry.toStatus)).toEqual(["stale", "superseded"]);
    expect(memories.getById(second.replacement.id)?.status).toBe("active");

    const demotedTarget = memories.create(autoMemory({ status: "active", summary: "Demoted target" }));
    transitionMemory(db, { memoryId: demotedTarget.id, to: "stale", actor: "human", reason: "cli:memory:demote", now: T0 });
    const third = contest(demotedTarget.id, "Would replace the demoted row");
    expect(() => decideProposal(db, { proposalId: third.proposalId, decidedBy: "auto_rule", accept: true, now, ttl: DEFAULT_TTL })).toThrow(InvalidMemoryTransitionError);
    expect(memories.getById(demotedTarget.id)).toMatchObject({
      status: "stale",
      statusReason: "human",
      supersededByMemoryId: null,
      contested: 1,
      openProposalId: third.proposalId,
    });
    expect(memories.getById(third.replacement.id)).toMatchObject({ status: "candidate", ttlExpiresAt: null });
    expect(proposals.getById(third.proposalId)?.status).toBe("open");
    expect(transitions.listForMemory(demotedTarget.id)).toHaveLength(1);
    expect(transitions.listForMemory(third.replacement.id)).toEqual([]);
  });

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
});

describe("evaluateAutoDemotion", () => {
  function activeAuto(summary: string, originEpisode: { id: string; flags?: Record<string, 1> }) {
    const target = memories.create(autoMemory({ status: "active", summary, knowledgeKind: "convention" }));
    insertEpisode(db, { id: originEpisode.id, session_id: `origin-${originEpisode.id}`, flags: originEpisode.flags ?? {} });
    new ProvenanceRepository(db).insert({ memoryId: target.id, episodeId: originEpisode.id, eventSeq: 1, relation: "origin", confidence: 0.8, createdAt: T0 });
    return target;
  }

  test("two sessions demote an auto row whose origin was not a human-signal episode", () => {
    const target = activeAuto("Plain auto row", { id: "ep-o1" });
    insertEpisode(db, { id: "ep-s1", session_id: "s1" });
    insertEpisode(db, { id: "ep-s2", session_id: "s2" });
    const one = openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-s1", "s1") });
    expect(evaluateAutoDemotion(db, { proposalId: one.proposalId!, now: T0, ttl: DEFAULT_TTL })).toMatchObject({ applied: false, reason: "support_sessions" });
    openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-s2", "s2") });
    const result = evaluateAutoDemotion(db, { proposalId: one.proposalId!, now: T0, ttl: DEFAULT_TTL });
    expect(result.applied).toBe(true);
    expect(memories.getById(target.id)?.status).toBe("stale");
    expect(proposals.getById(one.proposalId!)).toMatchObject({ status: "accepted", decidedBy: "auto_rule" });
  });

  test("a correction-born row needs a human-signal or deterministic supporter", () => {
    const target = activeAuto("Correction-born row", { id: "ep-o2", flags: { correction: 1 } });
    insertEpisode(db, { id: "ep-s3", session_id: "s3" });
    insertEpisode(db, { id: "ep-s4", session_id: "s4" });
    const opened = openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-s3", "s3") });
    openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-s4", "s4") });
    expect(evaluateAutoDemotion(db, { proposalId: opened.proposalId!, now: T0, ttl: DEFAULT_TTL })).toMatchObject({ applied: false, reason: "origin_human_signal_unmatched" });
    expect(memories.getById(target.id)?.status).toBe("active");

    openOrSupportProposal(db, { kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-s4", "s4", { hasHumanSignal: 1 }) });
    expect(evaluateAutoDemotion(db, { proposalId: opened.proposalId!, now: T0, ttl: DEFAULT_TTL }).applied).toBe(true);
    expect(memories.getById(target.id)?.status).toBe("stale");
  });

  test("a supersede whose replacement expired as a candidate is not applied by the auto rule", () => {
    const target = activeAuto("Auto row with a dead replacement", { id: "ep-o3" });
    const replacement = memories.create(autoMemory({ summary: "Replacement that expired first", supersedesMemoryId: target.id, createdAt: isoPlus(T0, { days: -50 }), updatedAt: isoPlus(T0, { days: -50 }) }));
    insertEpisode(db, { id: "ep-s5", session_id: "s5" });
    insertEpisode(db, { id: "ep-s6", session_id: "s6" });
    const opened = openOrSupportProposal(db, { kind: "supersede", targetMemoryId: target.id, candidateMemoryId: replacement.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-s5", "s5") });
    openOrSupportProposal(db, { kind: "supersede", targetMemoryId: target.id, candidateMemoryId: replacement.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-s6", "s6") });
    // consolidate (3) with retention.proposal_days >= candidate_days: the candidate expires before the proposal does
    transitionMemory(db, { memoryId: replacement.id, to: "rejected", actor: "expiry", reason: "candidate older than 45 d", now: T0, statusReason: "expiry" });

    expect(evaluateAutoDemotion(db, { proposalId: opened.proposalId!, now: T0, ttl: DEFAULT_TTL })).toEqual({ applied: false, reason: "candidate_not_live" });
    expect(memories.getById(target.id)).toMatchObject({ status: "active", supersededByMemoryId: null });
    expect(proposals.getById(opened.proposalId!)?.status).toBe("open");
  });

  test("an auto-rule supersede gives a task-horizon replacement the 7-day ceiling, a durable correction its 30 days and a decision KNOWLEDGE_TTL_DAYS", () => {
    const activate = (replacementRow: Partial<CreateMemoryInput>, ids: { origin: string; s1: string; s2: string }) => {
      const target = activeAuto(`Auto row replaced through ${ids.origin}`, { id: ids.origin });
      const replacement = memories.create(autoMemory({ supersedesMemoryId: target.id, knowledgeKind: "correction", ...replacementRow }));
      insertEpisode(db, { id: ids.s1, session_id: "s1" });
      insertEpisode(db, { id: ids.s2, session_id: "s2" });
      const opened = openOrSupportProposal(db, { kind: "supersede", targetMemoryId: target.id, candidateMemoryId: replacement.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support(ids.s1, "s1") });
      openOrSupportProposal(db, { kind: "supersede", targetMemoryId: target.id, candidateMemoryId: replacement.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support(ids.s2, "s2") });
      const result = evaluateAutoDemotion(db, { proposalId: opened.proposalId!, now: T0, ttl: DEFAULT_TTL });
      expect(result).toMatchObject({ applied: true, reason: "accepted" });
      expect(result.decision?.effects).toEqual(["target:superseded", "replacement:active"]);
      expect(memories.getById(target.id)).toMatchObject({ status: "superseded", supersededByMemoryId: replacement.id });
      return memories.getById(replacement.id)!;
    };

    // design §2: a `task` row never gets more than TASK_HORIZON_TTL_DAYS from any activation path, this one included
    // (decideTier, the dream sweep, computeRevalidation and extendTtlOnFire already stop at 7 days).
    const task = activate({ horizon: "task" }, { origin: "ep-o7", s1: "ep-s7", s2: "ep-s8" });
    expect(task).toMatchObject({ status: "active", authority: "auto", horizon: "task", knowledgeKind: "correction" });
    expect(task.ttlExpiresAt).toBe(isoPlus(T0, { days: 7 }));
    expect(task.revalidateAfter).toBe(isoPlus(T0, { hours: 84 }));

    // A durable correction keeps baseTtlDays: CORRECTION_TTL_DAYS, revalidate at the midpoint.
    const durable = activate({ horizon: "durable" }, { origin: "ep-o8", s1: "ep-s9", s2: "ep-s10" });
    expect(durable).toMatchObject({ status: "active", authority: "auto", horizon: "durable", knowledgeKind: "correction" });
    expect(durable.ttlExpiresAt).toBe(isoPlus(T0, { days: 30 }));
    expect(durable.revalidateAfter).toBe(isoPlus(T0, { days: 15 }));

    // 0.6.0-rc.3 §2.7: tierTtlDays — a decision / architecture_constraint replacement gets KNOWLEDGE_TTL_DAYS like every
    // other knowledge activation; baseTtlDays alone would have given this non-correction kind 7 days.
    const decision = activate(
      { type: "decision", knowledgeKind: "decision", horizon: "durable", lifecycleTriggers: ["before_model"] },
      { origin: "ep-o9", s1: "ep-s11", s2: "ep-s12" }
    );
    expect(decision).toMatchObject({ status: "active", authority: "auto", type: "decision", knowledgeKind: "decision" });
    expect(decision.ttlExpiresAt).toBe(isoPlus(T0, { days: 30 }));
    expect(decision.revalidateAfter).toBe(isoPlus(T0, { days: 15 }));
  });

  test("human targets and policy rows are never demoted automatically", () => {
    const human = memories.create(humanMemory());
    const opened = openOrSupportProposal(db, { kind: "stale", targetMemoryId: human.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-h1", "s1") });
    openOrSupportProposal(db, { kind: "stale", targetMemoryId: human.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-h2", "s2") });
    expect(evaluateAutoDemotion(db, { proposalId: opened.proposalId!, now: T0, ttl: DEFAULT_TTL })).toMatchObject({ applied: false, reason: "human_target" });
    expect(memories.getById(human.id)).toMatchObject({ status: "active", contested: 1 });

    const policy = memories.create(autoMemory({ type: "policy", status: "active" }));
    const p = openOrSupportProposal(db, { kind: "stale", targetMemoryId: policy.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-p1", "s1") });
    openOrSupportProposal(db, { kind: "stale", targetMemoryId: policy.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0, support: support("ep-p2", "s2") });
    expect(evaluateAutoDemotion(db, { proposalId: p.proposalId!, now: T0, ttl: DEFAULT_TTL })).toMatchObject({ applied: false, reason: "policy" });
  });

  /** A supersede T → R supported from two sessions, written straight to the repository (openOrSupportProposal's 30-day skip is not in the way). */
  function twoSessionSupersede(targetId: string, candidateId: string, episodes: [string, string], now: string): string {
    for (const [episodeId, sessionId] of [[episodes[0], `${episodes[0]}-session`], [episodes[1], `${episodes[1]}-session`]] as const) {
      insertEpisode(db, { id: episodeId, session_id: sessionId });
    }
    const created = proposals.create({ kind: "supersede", targetMemoryId: targetId, candidateMemoryId: candidateId, rationale: "r", confidence: 0.8, createdBy: "extractor", now });
    for (const episodeId of episodes) proposals.addSupport(created.id, { episodeId, sessionId: `${episodeId}-session`, confidence: 0.8, createdAt: now });
    expect(proposals.recomputeDerived(created.id)).toEqual({ supportCount: 2, supportSessions: 2 });
    return created.id;
  }

  test("0.6.0-rc.3 §7: a stale / supersede on the target a human rejected blocks the two-session rule for good (target_human_rejected); an auto_rule reject does not", () => {
    const defended = activeAuto("Row a human defended", { id: "ep-o-def" });
    const replacement = memories.create(autoMemory({ summary: "Replacement of the defended row", supersedesMemoryId: defended.id }));
    // hm review, day 1: the user keeps the row; the extractor claims the replacement from two sessions afterwards.
    const staleClaim = proposals.create({ kind: "stale", targetMemoryId: defended.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    decideProposal(db, { proposalId: staleClaim.id, decidedBy: "human", accept: false, now: isoPlus(T0, { hours: 1 }), ttl: DEFAULT_TTL });
    const later = isoPlus(T0, { hours: 2 });
    const contest = twoSessionSupersede(defended.id, replacement.id, ["ep-def-1", "ep-def-2"], later);

    expect(evaluateAutoDemotion(db, { proposalId: contest, now: later, ttl: DEFAULT_TTL })).toEqual({ applied: false, reason: "target_human_rejected" });
    expect(memories.getById(defended.id)).toMatchObject({ status: "active", supersededByMemoryId: null });
    expect(memories.getById(replacement.id)).toMatchObject({ status: "candidate", ttlExpiresAt: null });
    expect(proposals.getById(contest)).toMatchObject({ status: "open", supportSessions: 2 });
    expect(new TransitionRepository(db).listForMemory(defended.id)).toEqual([]);
    expect(new TransitionRepository(db).listForMemory(replacement.id)).toEqual([]);

    // The automatic paths close proposals as `expired` and reject by auto_rule: neither is a human verdict.
    const undefended = activeAuto("Row the auto rule declined to stale", { id: "ep-o-und" });
    const other = memories.create(autoMemory({ summary: "Replacement of the undefended row", supersedesMemoryId: undefended.id }));
    const autoReject = proposals.create({ kind: "stale", targetMemoryId: undefended.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    decideProposal(db, { proposalId: autoReject.id, decidedBy: "auto_rule", accept: false, now: isoPlus(T0, { hours: 1 }), ttl: DEFAULT_TTL });
    const applied = evaluateAutoDemotion(db, { proposalId: twoSessionSupersede(undefended.id, other.id, ["ep-und-1", "ep-und-2"], later), now: later, ttl: DEFAULT_TTL });
    expect(applied).toMatchObject({ applied: true, reason: "accepted" });
    expect(memories.getById(undefended.id)).toMatchObject({ status: "superseded", supersededByMemoryId: other.id });
    expect(memories.getById(other.id)?.status).toBe("active");
  });

  test("0.6.0-rc.3 §7: a replacement whose activate_* proposal a human rejected is never activated by the two-session rule (candidate_human_rejected)", () => {
    const target = activeAuto("Row with a declined replacement", { id: "ep-o-dec" });
    const declined = memories.create(autoMemory({ summary: "Replacement a human declined to activate", supersedesMemoryId: target.id }));
    const activateGlobal = proposals.create({ kind: "activate_global", targetMemoryId: declined.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    decideProposal(db, { proposalId: activateGlobal.id, decidedBy: "human", accept: false, now: isoPlus(T0, { hours: 1 }), ttl: DEFAULT_TTL });
    const later = isoPlus(T0, { hours: 2 });
    const contest = twoSessionSupersede(target.id, declined.id, ["ep-dec-1", "ep-dec-2"], later);

    expect(evaluateAutoDemotion(db, { proposalId: contest, now: later, ttl: DEFAULT_TTL })).toEqual({ applied: false, reason: "candidate_human_rejected" });
    expect(memories.getById(target.id)).toMatchObject({ status: "active", supersededByMemoryId: null });
    expect(memories.getById(declined.id)).toMatchObject({ status: "candidate", ttlExpiresAt: null });
    expect(proposals.getById(contest)).toMatchObject({ status: "open", supportSessions: 2 });
    expect(new TransitionRepository(db).listForMemory(target.id)).toEqual([]);
    expect(new TransitionRepository(db).listForMemory(declined.id)).toEqual([]);

    // A stale claim on the same target names no replacement: the declined row does not shield its target from the rule.
    insertEpisode(db, { id: "ep-dec-3", session_id: "s-dec-3" });
    insertEpisode(db, { id: "ep-dec-4", session_id: "s-dec-4" });
    const staleClaim = proposals.create({ kind: "stale", targetMemoryId: target.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: later });
    proposals.addSupport(staleClaim.id, { episodeId: "ep-dec-3", sessionId: "s-dec-3", confidence: 0.8, createdAt: later });
    proposals.addSupport(staleClaim.id, { episodeId: "ep-dec-4", sessionId: "s-dec-4", confidence: 0.8, createdAt: later });
    proposals.recomputeDerived(staleClaim.id);
    expect(evaluateAutoDemotion(db, { proposalId: staleClaim.id, now: later, ttl: DEFAULT_TTL })).toMatchObject({ applied: true, reason: "accepted" });
    expect(memories.getById(target.id)?.status).toBe("stale");
    expect(memories.getById(declined.id)?.status).toBe("candidate");
  });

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
});

describe("shared proposal helpers (0.6.0-rc.3 §2.1)", () => {
  function provenance(memoryId: string, episodeId: string, flags: Record<string, 1> = {}, relation: "origin" | "reinforce" = "origin"): void {
    insertEpisode(db, { id: episodeId, session_id: `session-${episodeId}`, flags });
    new ProvenanceRepository(db).insert({ memoryId, episodeId, eventSeq: 1, relation, confidence: 0.8, createdAt: T0 });
  }

  test("targetOriginHasHumanSignal reads correction / remember on the origin episodes only", () => {
    const plain = memories.create(autoMemory({ status: "active", summary: "Plain origin" }));
    provenance(plain.id, "ep-h-plain");
    expect(targetOriginHasHumanSignal(db, plain.id)).toBe(false);

    const corrected = memories.create(autoMemory({ status: "active", summary: "Correction origin" }));
    provenance(corrected.id, "ep-h-correction", { correction: 1 });
    expect(targetOriginHasHumanSignal(db, corrected.id)).toBe(true);

    const remembered = memories.create(autoMemory({ status: "active", summary: "Remember origin" }));
    provenance(remembered.id, "ep-h-remember", { remember: 1 });
    expect(targetOriginHasHumanSignal(db, remembered.id)).toBe(true);

    // a correction that only reinforced the row later is not where it came from
    provenance(plain.id, "ep-h-reinforce", { correction: 1 }, "reinforce");
    expect(targetOriginHasHumanSignal(db, plain.id)).toBe(false);

    const orphan = memories.create(autoMemory({ status: "active", summary: "No provenance at all" }));
    expect(targetOriginHasHumanSignal(db, orphan.id)).toBe(false);
  });

  test("supportersCarryHumanSignal: one supporter with has_human_signal or deterministic is enough", () => {
    const supporter = (extra: Partial<ProposalSupportRecord> = {}): ProposalSupportRecord => ({
      proposalId: "p",
      episodeId: "e",
      sessionId: "s",
      extractionRunId: null,
      confidence: 0.8,
      createdAt: T0,
      hasHumanSignal: 0,
      deterministic: 0,
      ...extra,
    });
    expect(supportersCarryHumanSignal([])).toBe(false);
    expect(supportersCarryHumanSignal([supporter(), supporter({ episodeId: "e2" })])).toBe(false);
    expect(supportersCarryHumanSignal([supporter(), supporter({ episodeId: "e2", hasHumanSignal: 1 })])).toBe(true);
    expect(supportersCarryHumanSignal([supporter({ deterministic: 1 })])).toBe(true);
  });

  test("humanRejectedContest: a supersede / stale on the target rejected by a human; auto_rule rejects, expiries and activate_* do not count", () => {
    const target = memories.create(autoMemory({ status: "active", summary: "Contested target" }));
    const replacement = memories.create(autoMemory({ summary: "Contested replacement", supersedesMemoryId: target.id }));
    const open = (kind: ProposalKind, now: string, candidateMemoryId: string | null = null): string =>
      openOrSupportProposal(db, {
        kind,
        targetMemoryId: target.id,
        candidateMemoryId,
        rationale: "r",
        confidence: 0.8,
        createdBy: "extractor",
        now,
        rejectSkipDays: 0,
      }).proposalId!;
    expect(humanRejectedContest(proposals, target.id)).toBe(false);

    decideProposal(db, { proposalId: open("stale", T0), decidedBy: "auto_rule", accept: false, now: T0, ttl: DEFAULT_TTL });
    expect(humanRejectedContest(proposals, target.id)).toBe(false);

    open("supersede", T0, replacement.id);
    expect(expireProposals(db, { now: isoPlus(T0, { days: 31 }) }).expired).toHaveLength(1);
    expect(humanRejectedContest(proposals, target.id)).toBe(false);

    // a declined activation is humanRejectedActivation's business (checked on the replacement), not a contest
    decideProposal(db, { proposalId: open("activate_global", T0), decidedBy: "human", accept: false, now: T0, ttl: DEFAULT_TTL });
    expect(humanRejectedContest(proposals, target.id)).toBe(false);

    // the memory as the rejected proposal's candidate is not a contest on it
    const otherTarget = memories.create(autoMemory({ status: "active", summary: "Other target" }));
    const asCandidate = openOrSupportProposal(db, {
      kind: "supersede",
      targetMemoryId: otherTarget.id,
      candidateMemoryId: target.id,
      rationale: "r",
      confidence: 0.8,
      createdBy: "extractor",
      now: T0,
    });
    decideProposal(db, { proposalId: asCandidate.proposalId!, decidedBy: "human", accept: false, now: T0, ttl: DEFAULT_TTL });
    expect(humanRejectedContest(proposals, target.id)).toBe(false);
    expect(humanRejectedContest(proposals, otherTarget.id)).toBe(true);

    const later = isoPlus(T0, { hours: 1 });
    decideProposal(db, { proposalId: open("stale", later), decidedBy: "human", accept: false, now: later, ttl: DEFAULT_TTL });
    expect(humanRejectedContest(proposals, target.id)).toBe(true);
  });
});

describe("expireProposals", () => {
  test("expired revalidate proposals stale their auto rows; other kinds only clear the flags", () => {
    const corr = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", ttlExpiresAt: isoPlus(T0, { days: -1 }) }));
    const other = memories.create(autoMemory({ status: "active", knowledgeKind: "convention" }));
    const reval = openOrSupportProposal(db, { kind: "revalidate", targetMemoryId: corr.id, rationale: "ttl", confidence: 0.8, createdBy: "consolidator", now: T0 });
    const stale = openOrSupportProposal(db, { kind: "stale", targetMemoryId: other.id, rationale: "r", confidence: 0.8, createdBy: "extractor", now: T0 });
    const result = expireProposals(db, { now: isoPlus(T0, { days: 31 }) });
    expect(result.expired.sort()).toEqual([reval.proposalId!, stale.proposalId!].sort());
    expect(result.staled).toEqual([corr.id]);
    expect(memories.getById(corr.id)).toMatchObject({ status: "stale", statusReason: "ttl_expired", contested: 0, openProposalId: null });
    expect(memories.getById(other.id)).toMatchObject({ status: "active", contested: 0, openProposalId: null });
    expect(proposals.getById(reval.proposalId!)).toMatchObject({ status: "expired", decidedBy: "expiry" });
  });
});
