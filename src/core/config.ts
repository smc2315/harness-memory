/**
 * `.harness-memory/config.json` schema, defaults and a tolerant loader (spec §6.1, §6.5, §7.3, §7.6, §5.3).
 * Unknown keys are ignored; invalid enum values fall back to the default so a bad config never breaks a hook.
 */

import { readFileSync } from "node:fs";

import {
  AUTONOMY_LEVELS,
  MEMORY_TYPES,
  PROVIDERS,
  type AutonomyLevel,
  type MemoryType,
  type ProviderName,
} from "./vocabulary";

export interface TriggerBudget {
  max_items: number;
  max_bytes: number;
}

/**
 * 0.6.0-rc.4 (design §5.2): the TTL day counts the promotion layer reads; the defaults are 0.6.0-rc.3's constants in
 * src/promotion/authority.ts and src/promotion/revalidate.ts.
 */
export interface TtlConfig {
  /** Auto-activated decision / architecture_constraint rows (KNOWLEDGE_TTL_DAYS). */
  knowledge_days: number;
  /** Correction / failure_resolution rows (CORRECTION_TTL_DAYS). */
  correction_days: number;
  /** Every other kind, and the base of the reinforce doubling ladder min(max_days, convention_days · 2^v) (TTL_BASE_DAYS). */
  convention_days: number;
  /** `task`-horizon rows, from activation, reinforce and fire alike (TASK_TTL_DAYS / TASK_HORIZON_TTL_DAYS). */
  task_days: number;
  /** A fire extends the TTL to last_fired_at + this (FIRE_TTL_EXTENSION_DAYS). */
  fire_extension_days: number;
  /** Ceiling of the reinforce ladder (TTL_MAX_DAYS); mergeConfig raises it to the largest base. */
  max_days: number;
}

export const DEFAULT_TTL: TtlConfig = { knowledge_days: 30, correction_days: 30, convention_days: 7, task_days: 7, fire_extension_days: 14, max_days: 90 };

export interface HarnessConfig {
  schema: "config.v1";
  autonomy_level: AutonomyLevel;
  before_tool: TriggerBudget & {
    /**
     * Enforcement an auto pitfall (correction / failure-derived, specific signature) is born with. `advise` since A′:
     * the ladder below raises it; `soft_deny` restores the pre-A′ behaviour of blocking on the first evidence.
     */
    auto_enforcement: "soft_deny" | "advise";
    /**
     * 0.6.0-rc.2: enforcement an auto pitfall / policy is born with when its signature is `mistake_exact`, the matched
     * call is a `write` into a shared system, the knowledge came from a correction or a failure → resolution pair and
     * the evidence score is ≥ 2 — a mistake that succeeds silently. `advise` turns the rule off.
     */
    auto_enforcement_silent_write: "soft_deny" | "advise";
    /** Enforcement for approved hard policies with a signature. */
    hard_policy: "confirm" | "advise" | "deny";
    /**
     * The autonomy ladder (src/promotion/escalation.ts): an active auto pitfall at `advise` whose evidence spans
     * ≥ `sessions` distinct sessions is raised to `soft_deny` by the reconciler when another session reinforces it.
     * `autonomy_level` `shadow` disables the climb (auto rows never exceed advise); human rows are never touched.
     */
    auto_escalation: { enabled: boolean; sessions: number };
    /**
     * 0.6.0-rc.4 (design §1.4): an auto row at `advise` fires at most once per this many hours per session (read from
     * the ledger tail); 0 disables the cooldown. A derived rule of a cooled row is withheld too; soft_deny / confirm /
     * deny rows, human rows and manual policy rules are never cooled.
     */
    advise_repeat_hours: number;
  };
  before_model: TriggerBudget & {
    /** BM25 threshold for non-baseline rows (scope intersection is also required). */
    min_score: number;
    /**
     * 0.6.0-rc.4 (design §3.3): distinct query stems a lexical hit must match on a prompt of ≥ 3 content stems (an
     * alias hit always passes; a 1–2-stem prompt needs an exact or alias match). 0 disables the coverage gate.
     */
    min_term_matches: number;
    /** `helper` = idle-exit embedding helper over a named pipe; `off` = lexical only. */
    dense: "helper" | "off";
    /** How long before_model waits for the helper's dense top-k before continuing lexical-only (ms). */
    dense_timeout_ms: number;
    /**
     * Recall items (past episode summaries, plain context) appended after the memory items: at most `max_items`
     * within `max_bytes` — and only inside what the memory items left of `before_model.max_bytes`. `min_score` is the
     * normalized BM25 threshold (`s / (s + 1)`) a summary must reach; stricter than the memory path because recall
     * text is never enforced and competes for the same budget.
     */
    recall: TriggerBudget & { min_score: number };
  };
  session_start: TriggerBudget;
  after_tool: TriggerBudget;
  extraction: {
    provider: "auto" | ProviderName;
    model: string | null;
    max_runs_per_day: number;
    max_auto_activations_per_day: number;
    max_auto_activations_per_episode: number;
    /** 0.6.0-rc.2 (`autonomy_level` full): daily cap on decision / architecture_constraint rows activated at advise. */
    max_auto_knowledge_activations_per_day: number;
    /** 0.6.0-rc.2: episodes eligible only through the decision marker (evidence 0) extracted per day; the rest skip with `decision_cap`. */
    decision_only_per_day: number;
    /**
     * 0.6.0-rc.4 (design §4.2): the types decideTier may activate automatically; a candidate of any other type stays
     * `candidate(type_disabled)` under every level. Default all five; `[]` means nothing auto-activates; a list of
     * unknown names only falls back to the default.
     */
    auto_activate_types: MemoryType[];
    timeout_ms: number;
    probe_timeout_ms: number;
    /** Lease duration for a queued episode taken by a worker. */
    lease_seconds: number;
  };
  embeddings: {
    enabled: boolean;
    model: string;
    idle_exit_minutes: number;
    /** Null = ~/.harness-memory/models */
    cache_dir: string | null;
  };
  dream: {
    interval_hours: number;
    /**
     * 0.6.0-rc.2 (`autonomy_level` full): auto candidates activated by decideTier per dream run (waiting candidates are
     * re-evaluated oldest first until this many have activated; a row that does not pass costs nothing) — the backlog drain.
     */
    full_sweep_per_run: number;
  };
  recall: {
    /** False skips everything: no summaries in the snapshot, nothing injected, `hm recall` reports it off. */
    enabled: boolean;
    /** Newest episodes with a summary kept in `snapshot/recall.v1.json` (≈ 500 B each). */
    keep_episodes: number;
  };
  retention: {
    ledger_days: number;
    raw_hours: number;
    audit_days: number;
    candidate_days: number;
    proposal_days: number;
  };
  /** 0.6.0-rc.4 (design §5.2): see TtlConfig. */
  ttl: TtlConfig;
  log: {
    debug: boolean;
    max_bytes: number;
    rotations: number;
  };
}

export const DEFAULT_CONFIG: HarnessConfig = {
  schema: "config.v1",
  autonomy_level: "full",
  before_tool: {
    max_items: 3,
    max_bytes: 2_048,
    auto_enforcement: "advise",
    auto_enforcement_silent_write: "soft_deny",
    hard_policy: "confirm",
    auto_escalation: { enabled: true, sessions: 2 },
    advise_repeat_hours: 4,
  },
  before_model: {
    max_items: 5,
    max_bytes: 3_072,
    min_score: 0.35,
    min_term_matches: 2,
    dense: "helper",
    dense_timeout_ms: 80,
    recall: { max_items: 2, max_bytes: 1_024, min_score: 0.5 },
  },
  session_start: { max_items: 5, max_bytes: 3_072 },
  after_tool: { max_items: 2, max_bytes: 1_024 },
  extraction: {
    provider: "auto",
    model: null,
    max_runs_per_day: 40,
    max_auto_activations_per_day: 10,
    max_auto_activations_per_episode: 3,
    max_auto_knowledge_activations_per_day: 10,
    decision_only_per_day: 5,
    auto_activate_types: [...MEMORY_TYPES],
    timeout_ms: 120_000,
    probe_timeout_ms: 20_000,
    lease_seconds: 180,
  },
  embeddings: {
    enabled: false,
    model: "Xenova/multilingual-e5-small",
    idle_exit_minutes: 15,
    cache_dir: null,
  },
  dream: { interval_hours: 6, full_sweep_per_run: 50 },
  recall: { enabled: false, keep_episodes: 300 },
  retention: { ledger_days: 14, raw_hours: 24, audit_days: 30, candidate_days: 45, proposal_days: 30 },
  ttl: DEFAULT_TTL,
  log: { debug: false, max_bytes: 5 * 1024 * 1024, rotations: 3 },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickNumber(value: unknown, fallback: number, min = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min ? value : fallback;
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function pickBudget(value: unknown, fallback: TriggerBudget): TriggerBudget {
  if (!isRecord(value)) return { ...fallback };
  return {
    max_items: pickNumber(value.max_items, fallback.max_items),
    max_bytes: pickNumber(value.max_bytes, fallback.max_bytes),
  };
}

/**
 * 0.6.0-rc.4: a tolerant list of enum names — unknown members are dropped, a repeat keeps its first position, `[]` is a
 * valid empty list; a non-empty list with no known name falls back to the default, because a typo must not switch a
 * feature off silently.
 */
function pickEnumList<T extends string>(value: unknown, allowed: readonly T[], fallback: readonly T[]): T[] {
  if (!Array.isArray(value)) return [...fallback];
  const seen = new Set<string>();
  const known: T[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !(allowed as readonly string[]).includes(item) || seen.has(item)) continue;
    seen.add(item);
    known.push(item as T);
  }
  return value.length > 0 && known.length === 0 ? [...fallback] : known;
}

/** Each key through pickNumber (minimum 1 day); then max_days is raised to the largest base so the ladder's ceiling never sits below its floor. */
function mergeTtl(value: Record<string, unknown>, base: TtlConfig): TtlConfig {
  const knowledge_days = pickNumber(value.knowledge_days, base.knowledge_days, 1);
  const correction_days = pickNumber(value.correction_days, base.correction_days, 1);
  const convention_days = pickNumber(value.convention_days, base.convention_days, 1);
  const task_days = pickNumber(value.task_days, base.task_days, 1);
  const fire_extension_days = pickNumber(value.fire_extension_days, base.fire_extension_days, 1);
  const max_days = Math.max(pickNumber(value.max_days, base.max_days, 1), knowledge_days, correction_days, convention_days, task_days);
  return { knowledge_days, correction_days, convention_days, task_days, fire_extension_days, max_days };
}

export function mergeConfig(base: HarnessConfig, override: unknown): HarnessConfig {
  if (!isRecord(override)) return structuredClone(base);
  const beforeTool = isRecord(override.before_tool) ? override.before_tool : {};
  const autoEscalation = isRecord(beforeTool.auto_escalation) ? beforeTool.auto_escalation : {};
  const beforeModel = isRecord(override.before_model) ? override.before_model : {};
  const extraction = isRecord(override.extraction) ? override.extraction : {};
  const embeddings = isRecord(override.embeddings) ? override.embeddings : {};
  const dream = isRecord(override.dream) ? override.dream : {};
  const recall = isRecord(override.recall) ? override.recall : {};
  const beforeModelRecall = isRecord(beforeModel.recall) ? beforeModel.recall : {};
  const retention = isRecord(override.retention) ? override.retention : {};
  const ttl = isRecord(override.ttl) ? override.ttl : {};
  const log = isRecord(override.log) ? override.log : {};

  return {
    schema: "config.v1",
    autonomy_level: pickEnum(override.autonomy_level, AUTONOMY_LEVELS, base.autonomy_level),
    before_tool: {
      ...pickBudget(override.before_tool, base.before_tool),
      auto_enforcement: pickEnum(beforeTool.auto_enforcement, ["soft_deny", "advise"] as const, base.before_tool.auto_enforcement),
      auto_enforcement_silent_write: pickEnum(beforeTool.auto_enforcement_silent_write, ["soft_deny", "advise"] as const, base.before_tool.auto_enforcement_silent_write),
      hard_policy: pickEnum(beforeTool.hard_policy, ["confirm", "advise", "deny"] as const, base.before_tool.hard_policy),
      auto_escalation: {
        enabled: pickBoolean(autoEscalation.enabled, base.before_tool.auto_escalation.enabled),
        sessions: pickNumber(autoEscalation.sessions, base.before_tool.auto_escalation.sessions, 1),
      },
      advise_repeat_hours: pickNumber(beforeTool.advise_repeat_hours, base.before_tool.advise_repeat_hours),
    },
    before_model: {
      ...pickBudget(override.before_model, base.before_model),
      min_score: pickNumber(beforeModel.min_score, base.before_model.min_score),
      min_term_matches: pickNumber(beforeModel.min_term_matches, base.before_model.min_term_matches),
      dense: pickEnum(beforeModel.dense, ["helper", "off"] as const, base.before_model.dense),
      dense_timeout_ms: pickNumber(beforeModel.dense_timeout_ms, base.before_model.dense_timeout_ms, 1),
      recall: {
        ...pickBudget(beforeModel.recall, base.before_model.recall),
        min_score: pickNumber(beforeModelRecall.min_score, base.before_model.recall.min_score),
      },
    },
    session_start: pickBudget(override.session_start, base.session_start),
    after_tool: pickBudget(override.after_tool, base.after_tool),
    extraction: {
      provider: pickEnum(extraction.provider, ["auto", ...PROVIDERS] as const, base.extraction.provider),
      model: typeof extraction.model === "string" && extraction.model.length > 0 ? extraction.model : base.extraction.model,
      max_runs_per_day: pickNumber(extraction.max_runs_per_day, base.extraction.max_runs_per_day),
      max_auto_activations_per_day: pickNumber(extraction.max_auto_activations_per_day, base.extraction.max_auto_activations_per_day),
      max_auto_activations_per_episode: pickNumber(extraction.max_auto_activations_per_episode, base.extraction.max_auto_activations_per_episode),
      max_auto_knowledge_activations_per_day: pickNumber(extraction.max_auto_knowledge_activations_per_day, base.extraction.max_auto_knowledge_activations_per_day),
      decision_only_per_day: pickNumber(extraction.decision_only_per_day, base.extraction.decision_only_per_day),
      auto_activate_types: pickEnumList(extraction.auto_activate_types, MEMORY_TYPES, base.extraction.auto_activate_types),
      timeout_ms: pickNumber(extraction.timeout_ms, base.extraction.timeout_ms, 1_000),
      probe_timeout_ms: pickNumber(extraction.probe_timeout_ms, base.extraction.probe_timeout_ms, 1_000),
      lease_seconds: pickNumber(extraction.lease_seconds, base.extraction.lease_seconds, 10),
    },
    embeddings: {
      enabled: pickBoolean(embeddings.enabled, base.embeddings.enabled),
      model: typeof embeddings.model === "string" && embeddings.model.length > 0 ? embeddings.model : base.embeddings.model,
      idle_exit_minutes: pickNumber(embeddings.idle_exit_minutes, base.embeddings.idle_exit_minutes, 1),
      cache_dir: typeof embeddings.cache_dir === "string" && embeddings.cache_dir.length > 0 ? embeddings.cache_dir : base.embeddings.cache_dir,
    },
    dream: {
      interval_hours: pickNumber(dream.interval_hours, base.dream.interval_hours),
      full_sweep_per_run: pickNumber(dream.full_sweep_per_run, base.dream.full_sweep_per_run),
    },
    recall: {
      enabled: pickBoolean(recall.enabled, base.recall.enabled),
      keep_episodes: pickNumber(recall.keep_episodes, base.recall.keep_episodes),
    },
    retention: {
      ledger_days: pickNumber(retention.ledger_days, base.retention.ledger_days, 1),
      raw_hours: pickNumber(retention.raw_hours, base.retention.raw_hours, 1),
      audit_days: pickNumber(retention.audit_days, base.retention.audit_days, 1),
      candidate_days: pickNumber(retention.candidate_days, base.retention.candidate_days, 1),
      proposal_days: pickNumber(retention.proposal_days, base.retention.proposal_days, 1),
    },
    ttl: mergeTtl(ttl, base.ttl),
    log: {
      debug: pickBoolean(log.debug, base.log.debug),
      max_bytes: pickNumber(log.max_bytes, base.log.max_bytes, 1024),
      rotations: pickNumber(log.rotations, base.log.rotations, 1),
    },
  };
}

/** Synchronous and tolerant: a missing or malformed file yields the defaults. */
export function loadConfig(configPath: string): HarnessConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(configPath, "utf8"));
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
  return mergeConfig(DEFAULT_CONFIG, parsed);
}
