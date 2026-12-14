import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Database as SqlJsDatabase } from "sql.js";

import { DEFAULT_TTL, type TtlConfig } from "../src/core/config";
import { MemoryRepository } from "../src/memory";
import {
  TASK_HORIZON_TTL_DAYS,
  baseTtlDays,
  computeRevalidation,
  extendTtlOnFire,
  revalidateMemory,
  trustMultiplier,
  ttlDays,
} from "../src/promotion";
import { createTestDb } from "./helpers/create-test-db";
import { T0, autoMemory, humanMemory, isoPlus } from "./helpers/memory-fixtures";

describe("TTL math", () => {
  test("ttlDays doubles from 7 and caps at 90", () => {
    expect(ttlDays(0, DEFAULT_TTL)).toBe(7);
    expect(ttlDays(1, DEFAULT_TTL)).toBe(14);
    expect(ttlDays(2, DEFAULT_TTL)).toBe(28);
    expect(ttlDays(3, DEFAULT_TTL)).toBe(56);
    expect(ttlDays(4, DEFAULT_TTL)).toBe(90);
    expect(ttlDays(10, DEFAULT_TTL)).toBe(90);
    expect(ttlDays(-3, DEFAULT_TTL)).toBe(7);
  });

  test("baseTtlDays is 30 for correction / failure_resolution and 7 otherwise", () => {
    expect(baseTtlDays("correction", DEFAULT_TTL)).toBe(30);
    expect(baseTtlDays("failure_resolution", DEFAULT_TTL)).toBe(30);
    expect(baseTtlDays("convention", DEFAULT_TTL)).toBe(7);
    expect(baseTtlDays("decision", DEFAULT_TTL)).toBe(7);
    expect(baseTtlDays("import", DEFAULT_TTL)).toBe(7);
    expect(baseTtlDays(null, DEFAULT_TTL)).toBe(7);
    expect(baseTtlDays(undefined, DEFAULT_TTL)).toBe(7);
  });

  test("trustMultiplier follows §6.4", () => {
    expect(trustMultiplier("human", 0)).toBe(1);
    expect(trustMultiplier("human", 5)).toBe(1);
    expect(trustMultiplier("auto", 0)).toBe(0.65);
    expect(trustMultiplier("auto", 1)).toBe(0.8);
    expect(trustMultiplier("auto", 2)).toBe(0.95);
    expect(trustMultiplier("auto", 7)).toBe(0.95);
  });

  test("computeRevalidation never shrinks the TTL (D4)", () => {
    const fresh = computeRevalidation({ evidenceCount: 1, knowledgeKind: "correction", type: "pitfall", ttlExpiresAt: null, revalidateAfter: null }, T0, DEFAULT_TTL);
    expect(fresh.validationCount).toBe(0);
    expect(fresh.days).toBe(30);
    expect(fresh.ttlExpiresAt).toBe(isoPlus(T0, { days: 30 }));
    expect(fresh.revalidateAfter).toBe(isoPlus(T0, { days: 15 }));

    const convention = computeRevalidation({ evidenceCount: 3, knowledgeKind: "convention", type: "pitfall", ttlExpiresAt: null, revalidateAfter: null }, T0, DEFAULT_TTL);
    expect(convention.validationCount).toBe(2);
    expect(convention.days).toBe(28);

    const far = isoPlus(T0, { days: 80 });
    const kept = computeRevalidation({ evidenceCount: 2, knowledgeKind: "convention", type: "pitfall", ttlExpiresAt: far, revalidateAfter: isoPlus(T0, { days: 70 }) }, T0, DEFAULT_TTL);
    expect(kept.ttlExpiresAt).toBe(far);
    expect(kept.revalidateAfter).toBe(isoPlus(T0, { days: 70 }));
  });

  test("a task-horizon row is capped at TASK_HORIZON_TTL_DAYS whatever its kind or validation count (0.6.0-rc.2 design §2)", () => {
    expect(TASK_HORIZON_TTL_DAYS).toBe(7);
    const task = computeRevalidation({ evidenceCount: 4, knowledgeKind: "correction", type: "pitfall", ttlExpiresAt: null, revalidateAfter: null, horizon: "task" }, T0, DEFAULT_TTL);
    expect(task.validationCount).toBe(3);
    expect(task.days).toBe(7);
    expect(task.ttlExpiresAt).toBe(isoPlus(T0, { days: 7 }));
    expect(task.revalidateAfter).toBe(isoPlus(T0, { days: 3, hours: 12 }));
    // The TTL still never shrinks.
    const kept = computeRevalidation({ evidenceCount: 1, knowledgeKind: "correction", type: "pitfall", ttlExpiresAt: isoPlus(T0, { days: 9 }), revalidateAfter: null, horizon: "task" }, T0, DEFAULT_TTL);
    expect(kept.ttlExpiresAt).toBe(isoPlus(T0, { days: 9 }));
    // durable (or unknown) horizons keep the kind-based grant.
    expect(computeRevalidation({ evidenceCount: 1, knowledgeKind: "correction", type: "pitfall", ttlExpiresAt: null, revalidateAfter: null, horizon: "durable" }, T0, DEFAULT_TTL).days).toBe(30);
    expect(computeRevalidation({ evidenceCount: 1, knowledgeKind: "correction", type: "pitfall", ttlExpiresAt: null, revalidateAfter: null, horizon: null }, T0, DEFAULT_TTL).days).toBe(30);
  });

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
});

describe("revalidateMemory / extendTtlOnFire", () => {
  let db: SqlJsDatabase;
  let memories: MemoryRepository;

  beforeEach(async () => {
    db = await createTestDb();
    memories = new MemoryRepository(db, { clock: () => T0 });
  });

  afterEach(() => {
    db.close();
  });

  test("revalidates an auto active row from its evidence count and never shrinks an existing TTL", () => {
    const memory = memories.create(autoMemory({ status: "active", knowledgeKind: "convention", ttlExpiresAt: isoPlus(T0, { days: 7 }), revalidateAfter: isoPlus(T0, { days: 3 }) }));
    memories.updateDerived(memory.id, { evidenceScore: 4, evidenceCount: 3, distinctSessionCount: 2 });
    const now = isoPlus(T0, { days: 2 });
    const closedAt = isoPlus(T0, { days: 2, hours: -1 });

    const result = revalidateMemory(db, memory.id, { now, closedAt, ttl: DEFAULT_TTL });

    expect(result.applied).toBe(true);
    expect(result.skipped).toBeNull();
    expect(result.memory?.validationCount).toBe(2);
    expect(result.memory?.ttlExpiresAt).toBe(isoPlus(now, { days: 28 }));
    expect(result.memory?.revalidateAfter).toBe(isoPlus(now, { days: 14 }));
    expect(result.memory?.lastVerifiedAt).toBe(closedAt);
    expect(result.memory?.updatedAt).toBe(now);
    expect(result.memory?.status).toBe("active");

    const later = isoPlus(now, { days: 1 });
    const again = revalidateMemory(db, memory.id, { now: later, closedAt: later, ttl: DEFAULT_TTL });
    expect(again.memory?.ttlExpiresAt).toBe(isoPlus(later, { days: 28 }));

    const farTtl = isoPlus(T0, { days: 85 });
    memories.setTtl(memory.id, { ttlExpiresAt: farTtl, revalidateAfter: isoPlus(T0, { days: 60 }) });
    const kept = revalidateMemory(db, memory.id, { now: later, closedAt: later, ttl: DEFAULT_TTL });
    expect(kept.memory?.ttlExpiresAt).toBe(farTtl);
    expect(kept.memory?.revalidateAfter).toBe(isoPlus(T0, { days: 60 }));
  });

  test("correction-derived rows get at least 30 days and stale(ttl_expired) rows are revalidated too", () => {
    const correction = memories.create(autoMemory({ status: "active", knowledgeKind: "correction" }));
    memories.updateDerived(correction.id, { evidenceScore: 2, evidenceCount: 1, distinctSessionCount: 1 });
    const result = revalidateMemory(db, correction.id, { now: T0, closedAt: T0, ttl: DEFAULT_TTL });
    expect(result.memory?.validationCount).toBe(0);
    expect(result.memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 30 }));

    const stale = memories.create(autoMemory({ status: "stale", summary: "Stale auto", statusReason: "ttl_expired", ttlExpiresAt: isoPlus(T0, { days: -1 }) }));
    const revived = revalidateMemory(db, stale.id, { now: T0, closedAt: T0, ttl: DEFAULT_TTL });
    expect(revived.applied).toBe(true);
    expect(revived.memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 30 }));
    expect(revived.memory?.status).toBe("stale");
  });

  test("skips human rows, candidates and missing rows without writing", () => {
    const human = memories.create(humanMemory());
    const candidate = memories.create(autoMemory());

    expect(revalidateMemory(db, human.id, { now: T0, closedAt: T0, ttl: DEFAULT_TTL })).toMatchObject({ applied: false, skipped: "human" });
    expect(memories.getById(human.id)).toEqual(human);
    expect(revalidateMemory(db, candidate.id, { now: T0, closedAt: T0, ttl: DEFAULT_TTL })).toMatchObject({ applied: false, skipped: "status" });
    expect(memories.getById(candidate.id)).toEqual(candidate);
    expect(revalidateMemory(db, "missing", { now: T0, closedAt: T0, ttl: DEFAULT_TTL })).toEqual({ applied: false, skipped: "not_found", memory: null });
  });

  test("extendTtlOnFire pushes the TTL to last_fired_at + 14 d but never back", () => {
    const memory = memories.create(autoMemory({ status: "active", ttlExpiresAt: isoPlus(T0, { days: 3 }), revalidateAfter: isoPlus(T0, { days: 1 }) }));

    const extended = extendTtlOnFire(db, memory.id, { lastFiredAt: T0, ttl: DEFAULT_TTL });
    expect(extended.applied).toBe(true);
    expect(extended.memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 14 }));
    expect(extended.memory?.revalidateAfter).toBe(isoPlus(T0, { days: 7 }));

    const unchanged = extendTtlOnFire(db, memory.id, { lastFiredAt: isoPlus(T0, { days: -5 }), ttl: DEFAULT_TTL });
    expect(unchanged.applied).toBe(false);
    expect(unchanged.skipped).toBeNull();
    expect(unchanged.memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 14 }));

    const noTtl = memories.create(autoMemory({ status: "active", summary: "No TTL yet" }));
    expect(extendTtlOnFire(db, noTtl.id, { lastFiredAt: T0, ttl: DEFAULT_TTL }).memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 14 }));

    const human = memories.create(humanMemory());
    expect(extendTtlOnFire(db, human.id, { lastFiredAt: T0, ttl: DEFAULT_TTL })).toMatchObject({ applied: false, skipped: "human" });
    const candidate = memories.create(autoMemory());
    expect(extendTtlOnFire(db, candidate.id, { lastFiredAt: T0, ttl: DEFAULT_TTL })).toMatchObject({ applied: false, skipped: "status" });
    expect(extendTtlOnFire(db, "missing", { lastFiredAt: T0, ttl: DEFAULT_TTL }).skipped).toBe("not_found");
  });

  test("a task-horizon row keeps its 7-day ceiling through reinforce and fire (AUTH-1)", () => {
    const task = memories.create(autoMemory({ status: "active", knowledgeKind: "correction", horizon: "task", ttlExpiresAt: isoPlus(T0, { days: 7 }), revalidateAfter: isoPlus(T0, { days: 3, hours: 12 }) }));
    memories.updateDerived(task.id, { evidenceScore: 3, evidenceCount: 3, distinctSessionCount: 2 });
    // Day 2 reinforce: a durable correction row would jump to ≥ 30 days; the task row moves to now + 7 d only.
    const reinforced = revalidateMemory(db, task.id, { now: isoPlus(T0, { days: 2 }), closedAt: isoPlus(T0, { days: 2 }), ttl: DEFAULT_TTL });
    expect(reinforced.applied).toBe(true);
    expect(reinforced.memory?.validationCount).toBe(2);
    expect(reinforced.memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 9 }));
    // Day 3 fire: + 7 d from the fire instead of + 14 d.
    const fired = extendTtlOnFire(db, task.id, { lastFiredAt: isoPlus(T0, { days: 3 }), ttl: DEFAULT_TTL });
    expect(fired.applied).toBe(true);
    expect(fired.memory?.ttlExpiresAt).toBe(isoPlus(T0, { days: 10 }));
    // A fire that would not move the ceiling changes nothing.
    expect(extendTtlOnFire(db, task.id, { lastFiredAt: isoPlus(T0, { days: 2 }), ttl: DEFAULT_TTL }).applied).toBe(false);
  });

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
});
