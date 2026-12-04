/**
 * TTL / revalidation math for authority='auto' rows (spec §5.7 step 5, §5.8 (2)(4), §6.4, §12 D4).
 *
 * - ttlDays(v) = min(ttl.max_days, ttl.convention_days · 2^v) with v = validation_count = evidence_count − 1
 * - baseTtlDays(kind) = ttl.correction_days for correction / failure_resolution, else ttl.convention_days; tierTtlDays(kind,
 *   horizon, type) (./authority) is ttl.knowledge_days for decision / architecture_constraint, else baseTtlDays(kind)
 * - a reinforce never shrinks a TTL: ttl_expires_at = max(existing, now + max(ttlDays(v), tierTtlDays(kind, horizon, type))) —
 *   a reinforced decision / architecture_constraint row gets at least knowledge_days (0.6.0-rc.4 design §5.2)
 * - a fire extends it: ttl_expires_at = max(existing, last_fired_at + ttl.fire_extension_days)
 *   (defaults: 90 / 7 / 14)
 * - 0.6.0-rc.2 (design §2): a `task`-horizon row never gets more than TASK_HORIZON_TTL_DAYS from a reinforce or a fire
 *   (the ceiling decideTier gave it at activation); the TTL still never shrinks
 * - human rows carry no TTL and are never touched here.
 */

import type { Database as SqlJsDatabase } from "sql.js";

import { DEFAULT_TTL, type TtlConfig } from "../core/config";
import type { Authority, Horizon, KnowledgeKind } from "../core/vocabulary";
import { MemoryRepository, type MemoryRecord } from "../memory/repository";
import { tierTtlDays } from "./authority";

/** 0.6.0-rc.3's constants, kept exported as the defaults; the live values come from `config.ttl` (0.6.0-rc.4 design §5.2). */
export const TTL_BASE_DAYS = DEFAULT_TTL.convention_days;
export const TTL_MAX_DAYS = DEFAULT_TTL.max_days;
export const CORRECTION_TTL_DAYS = DEFAULT_TTL.correction_days;
export const FIRE_TTL_EXTENSION_DAYS = DEFAULT_TTL.fire_extension_days;
/** 0.6.0-rc.2 (design §2): TTL ceiling of a `task`-horizon row, from reinforce and fire alike (= authority.ts TASK_TTL_DAYS). */
export const TASK_HORIZON_TTL_DAYS = DEFAULT_TTL.task_days;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function ttlDays(validationCount: number, ttl: TtlConfig): number {
  const v = Math.max(0, Math.floor(validationCount));

  return Math.min(ttl.max_days, ttl.convention_days * 2 ** v);
}

export function baseTtlDays(kind: KnowledgeKind | null | undefined, ttl: TtlConfig): number {
  return kind === "correction" || kind === "failure_resolution" ? ttl.correction_days : ttl.convention_days;
}

/** §6.4: human 1.0; auto 0.65 (never revalidated), 0.8 (once), 0.95 (twice or more). */
export function trustMultiplier(authority: Authority, validationCount: number): number {
  if (authority === "human") {
    return 1;
  }

  if (validationCount <= 0) {
    return 0.65;
  }

  return validationCount === 1 ? 0.8 : 0.95;
}

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * MS_PER_DAY).toISOString();
}

export function laterIso(left: string | null, right: string): string {
  if (left === null) {
    return right;
  }

  return Date.parse(right) > Date.parse(left) ? right : left;
}

export function midpointIso(start: string, end: string): string {
  return new Date(Math.round((Date.parse(start) + Date.parse(end)) / 2)).toISOString();
}

export interface RevalidationPlan {
  validationCount: number;
  /** Days granted by this revalidation (before the max with the existing TTL). */
  days: number;
  ttlExpiresAt: string;
  revalidateAfter: string;
}

/** Pure part of revalidateMemory: what the TTL columns become for an auto row reinforced at `now`. */
export function computeRevalidation(
  memory: Pick<MemoryRecord, "evidenceCount" | "knowledgeKind" | "ttlExpiresAt" | "revalidateAfter" | "type"> & { horizon?: Horizon | null },
  now: string,
  ttl: TtlConfig
): RevalidationPlan {
  const validationCount = Math.max(0, memory.evidenceCount - 1);
  // A `task` row is knowledge about the current task's state (design §2): a reinforce never takes it past
  // now + ttl.task_days whatever its kind or validation count. A null / undefined horizon is durable.
  const days = memory.horizon === "task" ? ttl.task_days : Math.max(ttlDays(validationCount, ttl), tierTtlDays(memory.knowledgeKind, memory.horizon, memory.type, ttl));
  const ttlExpiresAt = laterIso(memory.ttlExpiresAt, addDays(now, days));
  const revalidateAfter = laterIso(memory.revalidateAfter, midpointIso(now, ttlExpiresAt));

  return { validationCount, days, ttlExpiresAt, revalidateAfter };
}

export type RevalidateSkipReason = "not_found" | "human" | "status";

export interface RevalidateResult {
  applied: boolean;
  skipped: RevalidateSkipReason | null;
  memory: MemoryRecord | null;
}

export interface RevalidateOptions {
  now: string;
  /** closed_at of the reinforcing episode: becomes last_verified_at. */
  closedAt: string;
  /** 0.6.0-rc.4: `config.ttl`. */
  ttl: TtlConfig;
}

/**
 * §5.7 step 5 for an authority='auto' row in status active or stale: validation_count = evidence_count − 1,
 * ttl_expires_at = max(existing, now + max(ttlDays(v), tierTtlDays(kind, horizon, type))) (a `task` row: now + ttl.task_days; a
 * reinforced decision / architecture_constraint row gets at least knowledge_days, 0.6.0-rc.4 design §5.2), revalidate_after moves to the
 * midpoint of now and the TTL (never earlier than before), last_verified_at = closedAt. The caller decides
 * whether a stale(ttl_expired) row goes back to active (transitionMemory, actor auto_rule).
 */
export function revalidateMemory(db: SqlJsDatabase, memoryId: string, options: RevalidateOptions): RevalidateResult {
  const repository = new MemoryRepository(db, { clock: () => options.now });
  const memory = repository.getById(memoryId);

  if (memory === null) {
    return { applied: false, skipped: "not_found", memory: null };
  }

  if (memory.authority !== "auto") {
    return { applied: false, skipped: "human", memory };
  }

  if (memory.status !== "active" && memory.status !== "stale") {
    return { applied: false, skipped: "status", memory };
  }

  const plan = computeRevalidation(memory, options.now, options.ttl);
  const updated = repository.setTtl(memory.id, {
    ttlExpiresAt: plan.ttlExpiresAt,
    revalidateAfter: plan.revalidateAfter,
    validationCount: plan.validationCount,
    lastVerifiedAt: options.closedAt,
    updatedAt: options.now,
  });

  return { applied: true, skipped: null, memory: updated };
}

export interface ExtendTtlOnFireOptions {
  lastFiredAt: string;
  ttl: TtlConfig;
}

/**
 * §5.8 (4): an auto active row that fired is "in use": ttl_expires_at = max(existing, last_fired_at + `ttl.fire_extension_days`) — a
 * `task`-horizon row gets last_fired_at + `ttl.task_days` instead, so a fire never lifts it above its ceiling.
 * revalidate_after follows to the midpoint of the fire and the new TTL (never earlier than before).
 * `applied` is false when nothing changed.
 */
export function extendTtlOnFire(db: SqlJsDatabase, memoryId: string, options: ExtendTtlOnFireOptions): RevalidateResult {
  const repository = new MemoryRepository(db, { clock: () => options.lastFiredAt });
  const memory = repository.getById(memoryId);

  if (memory === null) {
    return { applied: false, skipped: "not_found", memory: null };
  }

  if (memory.authority !== "auto") {
    return { applied: false, skipped: "human", memory };
  }

  if (memory.status !== "active") {
    return { applied: false, skipped: "status", memory };
  }

  const extensionDays = memory.horizon === "task" ? Math.min(options.ttl.fire_extension_days, options.ttl.task_days) : options.ttl.fire_extension_days;
  const ttlExpiresAt = laterIso(memory.ttlExpiresAt, addDays(options.lastFiredAt, extensionDays));

  if (ttlExpiresAt === memory.ttlExpiresAt) {
    return { applied: false, skipped: null, memory };
  }

  const revalidateAfter = laterIso(memory.revalidateAfter, midpointIso(options.lastFiredAt, ttlExpiresAt));
  const updated = repository.setTtl(memory.id, {
    ttlExpiresAt,
    revalidateAfter,
  });

  return { applied: true, skipped: null, memory: updated };
}
