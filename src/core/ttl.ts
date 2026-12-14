/**
 * Dependency-free TTL arithmetic shared by the promotion layer (src/promotion/authority.ts, src/promotion/revalidate.ts)
 * and the hook-side scorer (src/activation/scoring.ts). Lives under src/core so the hook bundle reaches the one
 * multiplier and the two day-count helpers it needs without dragging the repository-bound promotion modules along
 * (test/hook-bundle-imports.test.ts pins the hook graph free of src/db, src/memory and src/promotion). Types only
 * from the sibling core modules; no I/O, no database.
 */

import type { TtlConfig } from "./config";
import type { Authority, Horizon, KnowledgeKind, MemoryType } from "./vocabulary";

/** correction / failure_resolution → ttl.correction_days, everything else → ttl.convention_days. */
export function baseTtlDays(kind: KnowledgeKind | null | undefined, ttl: TtlConfig): number {
  return kind === "correction" || kind === "failure_resolution" ? ttl.correction_days : ttl.convention_days;
}

/**
 * TTL (days) decideTier gives a row it activates: horizon `task` → ttl.task_days whatever the type; decision /
 * architecture_constraint → ttl.knowledge_days; everything else → baseTtlDays(kind, ttl). `revalidate_after` is half of
 * it. A null / undefined horizon is unknown and read as durable (rows from before migration 023).
 */
export function tierTtlDays(kind: KnowledgeKind | null | undefined, horizon: Horizon | null | undefined, type: MemoryType, ttl: TtlConfig): number {
  if (horizon === "task") return ttl.task_days;
  if (type === "decision" || type === "architecture_constraint") return ttl.knowledge_days;
  return baseTtlDays(kind, ttl);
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
