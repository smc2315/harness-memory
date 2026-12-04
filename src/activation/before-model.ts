/**
 * `before_model` activation for the `prompt` hook (spec §6.1): baseline rows always; non-baseline
 * rows need a scope intersection with the path tokens of the prompt (or the last tool's scope ref)
 * AND a lexical BM25 hit over the snapshot index (summary / details / aliases) above
 * `before_model.min_score` — or a dense hit ≥ 0.80 when the embedding helper answered in time. Lexical
 * and dense lists are fused with RRF (`fusion.ts`). Rows imported from a host-loaded file (CLAUDE.md,
 * AGENTS.md) are skipped. Budget 5 items / 3 KB from config.
 *
 * Recall (A′): after the memory items, at most `before_model.recall.max_items` past-episode summaries from
 * `recall.v1.json` that score ≥ `before_model.recall.min_score`, excluding the current session, within
 * `before_model.recall.max_bytes` and only inside what the memory items left of `before_model.max_bytes`.
 * Plain context — no enforcement, no fired line.
 *
 * rc.4: a lexical hit must also cover the prompt (`before_model.min_term_matches` distinct matched stems on a
 * ≥ 3-stem prompt, an exact or alias match on a shorter one), else `low_coverage`; `diagnostics` carries per-hit
 * scores and matched terms for hooks.log and `hm memory:why --prompt`.
 */

import type { HarnessConfig } from "../core/config";
import type { SnapshotMemory } from "../core/snapshot-types";
import type { Host } from "../core/vocabulary";
import { RRF_K, rrfFusion, type FusionCandidate } from "./fusion";
import { applyBudget, isHostLoadedFile, isTtlExpired, itemFromSnapshotMemory, type InjectedItem, type InjectionSource } from "./injection";
import { lexicalQueryTerms, normalizeLexicalScore, stripHangulParticles } from "./lexical-snapshot";
import { selectRecallItems, type RecallIndex, type RecallItem } from "./recall";
import { compareSnapshotMemories, snapshotMemoryScore } from "./scoring";
import { scopeMatches, type LexicalHit, type LexicalSearcher, type LoadedSnapshot } from "./snapshot-reader";
import { extractScopeRefs } from "./tool-vocabulary";

export interface DenseHits {
  ids: string[];
  scores: number[];
}

/** Minimal client surface: the embedding helper over the named pipe, or a stub in tests. */
export interface DenseClient {
  topk(text: string, k: number): Promise<DenseHits | null>;
}

export type BeforeModelSuppressionKind =
  | "status_inactive"
  | "ttl_expired"
  | "trigger_mismatch"
  | "host_loaded"
  | "scope_mismatch"
  | "retrieval_miss"
  | "low_coverage"
  | "budget_limit";

export interface BeforeModelSuppression {
  id: string;
  kind: BeforeModelSuppressionKind;
  reason: string;
}

export type BeforeModelDiagnosticSource = "lexical" | "dense" | "both" | "baseline";

/** Per-hit detail for `hooks.log` (debug line) and `hm memory:why --prompt`; never part of the injected text. */
export interface BeforeModelDiagnostics {
  activated: Array<{ id: string; source: BeforeModelDiagnosticSource; score: number; lexical_raw: number | null; lexical_norm: number | null; query_terms: string[] }>;
  /** Top three lexical rows that failed `min_score` or the coverage gate, by normalized score. */
  near_misses: Array<{ id: string; kind: BeforeModelSuppressionKind; lexical_norm: number | null; query_terms: string[] }>;
}

export interface BeforeModelParams {
  loaded: LoadedSnapshot;
  lexical: LexicalSearcher | null;
  dense?: DenseClient | null;
  prompt: string;
  lastScopeRef: string | null;
  host: Host;
  config: Pick<HarnessConfig, "before_model">;
  now: string;
  /** Recall index over `recall.v1.json`; null / absent = no recall items (file missing, `recall.enabled` false). */
  recall?: RecallIndex | null;
  /** Current session key: its own episodes are never recalled into it. */
  sessionKey?: string | null;
}

export interface BeforeModelResult {
  items: InjectedItem[];
  suppressed: BeforeModelSuppression[];
  /** Memory items followed by the recall items, newline-joined; null when nothing is injected. */
  text: string | null;
  lexicalUsed: boolean;
  denseUsed: boolean;
  /** Past-episode summaries appended after the memory items (plain context, never enforced). */
  recall: RecallItem[];
  diagnostics: BeforeModelDiagnostics;
}

export const DENSE_HIT_THRESHOLD = 0.8;
/** How many candidates each retrieval leg is asked for before fusion. */
const RETRIEVAL_WIDTH = 20;

/** Retrieval score in [0, 1] for the fused source, mirroring `normalizeStartupRetrievalScore`. */
function retrievalScore(candidate: FusionCandidate, lexicalById: Map<string, number>, denseById: Map<string, number>): number {
  if (candidate.source === "hybrid") return Math.min(1, candidate.score * (RRF_K + 1));
  if (candidate.source === "vector") return denseById.get(candidate.id) ?? 0;
  return lexicalById.get(candidate.id) ?? 0;
}

function sourceOf(candidate: FusionCandidate): InjectionSource {
  if (candidate.source === "hybrid") return "hybrid";
  return candidate.source === "vector" ? "dense" : "lexical";
}

/** Distinct particle-stripped stems of the matched query terms (the folding `lexicalQueryTerms` applies to the prompt). */
function matchedStems(hit: LexicalHit): string[] {
  return [...new Set(hit.queryTerms.map((term) => stripHangulParticles(term)))];
}

/**
 * Coverage gate (rc.4 §3.3). `min` 0 disables it. An alias hit always passes (an alias is a deliberate recall hook).
 * ≥ 3 content stems: at least `min(min, contentStemCount)` distinct matched stems — a raised `min_term_matches` means
 * "at least N of the prompt's terms", never more terms than the prompt has (final review HOOK-4). 1–2 content stems:
 * some matched query term must be an exact index term of the row (a key of `match`), not a prefix expansion. Never
 * called with `contentStemCount` 0: such a prompt has no query terms left (`lexicalProcessQueryTerm` drops a stop
 * word in its stem and its inflected form alike), so the searcher returns no hit; the helper only compares
 * `contentStemCount` and never divides by or indexes into the stem list.
 */
function coversPrompt(hit: LexicalHit, stems: readonly string[], contentStemCount: number, min: number): boolean {
  if (min <= 0) return true;
  if (Object.values(hit.match).some((fields) => fields.includes("aliases"))) return true;
  if (contentStemCount >= 3) return stems.length >= Math.min(min, contentStemCount);
  return hit.queryTerms.some((term) => Object.prototype.hasOwnProperty.call(hit.match, term));
}

/** The `low_coverage` reason, regime-specific: what was counted in the ≥ 3-stem regime, what was missing in the 1–2-stem one. */
function lowCoverageReason(matchedStems: number, contentStemCount: number): string {
  return contentStemCount >= 3
    ? `matched ${String(matchedStems)} of ${String(contentStemCount)} query terms`
    : `no exact term match among ${String(matchedStems)} prefix hit(s) of ${String(contentStemCount)} query terms (1–2-stem prompt)`;
}

/** The fused `hybrid` source reads `both` in the diagnostics; the other sources keep their names. */
function diagnosticSource(source: InjectionSource): BeforeModelDiagnosticSource {
  if (source === "hybrid") return "both";
  if (source === "dense" || source === "baseline") return source;
  return "lexical";
}

export async function activateBeforeModel(params: BeforeModelParams): Promise<BeforeModelResult> {
  const { loaded, lexical, prompt, host, config } = params;
  const nowMs = Date.parse(params.now);
  const suppressed: BeforeModelSuppression[] = [];
  const lexicalSeen = new Map<string, { raw: number; norm: number; queryTerms: string[] }>();
  const lowCoverage = new Map<string, string>();
  const baseline: SnapshotMemory[] = [];
  const scoped: SnapshotMemory[] = [];

  const pathTokens = extractScopeRefs(prompt);
  if (params.lastScopeRef !== null && params.lastScopeRef.length > 0) pathTokens.push(params.lastScopeRef);
  const minTerms = config.before_model.min_term_matches;

  for (const memory of loaded.snapshot.memories) {
    if (memory.status !== "active") {
      suppressed.push({ id: memory.id, kind: "status_inactive", reason: `status ${memory.status}` });
      continue;
    }
    if (isTtlExpired(memory.ttl_expires_at, nowMs)) {
      suppressed.push({ id: memory.id, kind: "ttl_expired", reason: `ttl expired at ${memory.ttl_expires_at ?? ""}` });
      continue;
    }
    if (!memory.lifecycle_triggers.includes("before_model")) {
      suppressed.push({ id: memory.id, kind: "trigger_mismatch", reason: "not a before_model memory" });
      continue;
    }
    if (isHostLoadedFile(host, memory.source_file)) {
      suppressed.push({ id: memory.id, kind: "host_loaded", reason: `${memory.source_file ?? ""} is loaded by the host` });
      continue;
    }
    if (memory.activation_class === "baseline") {
      baseline.push(memory);
      continue;
    }
    const intersects = memory.scope_regex === null || pathTokens.some((ref) => scopeMatches(loaded, memory, ref));
    if (!intersects) {
      suppressed.push({ id: memory.id, kind: "scope_mismatch", reason: `scope ${memory.scope_glob} does not intersect the prompt paths` });
      continue;
    }
    scoped.push(memory);
  }

  const scoreOf = new Map<string, number>();
  for (const memory of [...baseline, ...scoped]) scoreOf.set(memory.id, snapshotMemoryScore(memory, nowMs));

  const items: InjectedItem[] = baseline
    .sort((left, right) => compareSnapshotMemories(left, right, scoreOf.get(left.id) ?? 0, scoreOf.get(right.id) ?? 0))
    .map((memory) => itemFromSnapshotMemory(memory, { score: scoreOf.get(memory.id) ?? 0, source: "baseline" }));

  let lexicalUsed = false;
  let denseUsed = false;
  if (scoped.length > 0 && prompt.trim().length > 0) {
    const scopedIds = new Set(scoped.map((memory) => memory.id));
    const lexicalById = new Map<string, number>();
    const lexicalList: FusionCandidate[] = [];
    if (lexical !== null) {
      lexicalUsed = true;
      // The prompt's content stems are read by the coverage gate only, so a long paste pays the tokenizer here and not
      // when the lexical file is missing or nothing is in scope (final review HOOK-3).
      const contentStems = lexicalQueryTerms(prompt);
      for (const hit of lexical.search(prompt, Math.max(RETRIEVAL_WIDTH, scoped.length))) {
        if (!scopedIds.has(hit.id)) continue;
        const normalized = normalizeLexicalScore(hit.score);
        const stems = matchedStems(hit);
        lexicalSeen.set(hit.id, { raw: hit.score, norm: normalized, queryTerms: stems });
        if (normalized < config.before_model.min_score) continue;
        if (!coversPrompt(hit, stems, contentStems.length, minTerms)) {
          lowCoverage.set(hit.id, lowCoverageReason(stems.length, contentStems.length));
          continue;
        }
        lexicalById.set(hit.id, normalized);
        lexicalList.push({ id: hit.id, score: normalized, source: "lexical" });
      }
    }

    const denseById = new Map<string, number>();
    const denseList: FusionCandidate[] = [];
    const dense = params.dense ?? null;
    if (dense !== null) {
      let hits: DenseHits | null = null;
      try {
        hits = await dense.topk(prompt, Math.min(RETRIEVAL_WIDTH, Math.max(1, scoped.length)));
      } catch {
        hits = null;
      }
      if (hits !== null) {
        denseUsed = true;
        hits.ids.forEach((id, index) => {
          const score = hits.scores[index] ?? 0;
          if (!scopedIds.has(id) || score < DENSE_HIT_THRESHOLD) return;
          denseById.set(id, score);
          denseList.push({ id, score, source: "vector" });
        });
      }
    }

    const lists = [lexicalList, denseList].filter((list) => list.length > 0);
    const fused = lists.length === 0 ? [] : rrfFusion(lists, config.before_model.max_items * 2);
    const hitIds = new Set<string>();
    for (const candidate of fused) {
      const memory = loaded.byId.get(candidate.id);
      if (memory === undefined) continue;
      hitIds.add(candidate.id);
      const retrieval = retrievalScore(candidate, lexicalById, denseById);
      const score = (scoreOf.get(memory.id) ?? 0) * 0.4 + retrieval * 0.6;
      items.push(itemFromSnapshotMemory(memory, { score, source: sourceOf(candidate) }));
    }
    for (const memory of scoped) {
      if (hitIds.has(memory.id)) continue;
      const low = lowCoverage.get(memory.id);
      suppressed.push(
        low === undefined
          ? { id: memory.id, kind: "retrieval_miss", reason: `no lexical hit ≥ ${config.before_model.min_score} and no dense hit ≥ ${DENSE_HIT_THRESHOLD}` }
          : { id: memory.id, kind: "low_coverage", reason: low }
      );
    }
  } else {
    for (const memory of scoped) suppressed.push({ id: memory.id, kind: "retrieval_miss", reason: "empty prompt" });
  }

  const budget = applyBudget(items, config.before_model.max_items, config.before_model.max_bytes);
  for (const item of budget.dropped) {
    suppressed.push({ id: item.id, kind: "budget_limit", reason: `budget ${config.before_model.max_items} items / ${config.before_model.max_bytes} bytes` });
  }

  // Recall items come last and only inside what the memory items left of the before_model byte budget.
  let text = budget.text;
  let recall: RecallItem[] = [];
  const recallIndex = params.recall ?? null;
  if (recallIndex !== null && recallIndex.episodeCount > 0 && prompt.trim().length > 0) {
    const recallConfig = config.before_model.recall;
    const separator = budget.included.length > 0 ? 1 : 0;
    const remainingBytes = config.before_model.max_bytes - budget.bytes - separator;
    const selection = selectRecallItems({
      index: recallIndex,
      prompt,
      sessionKey: params.sessionKey ?? null,
      maxItems: recallConfig.max_items,
      maxBytes: Math.min(recallConfig.max_bytes, remainingBytes),
      minScore: recallConfig.min_score,
    });
    if (selection.text !== null) {
      recall = selection.items;
      text = text === null ? selection.text : `${text}\n${selection.text}`;
    }
  }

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
  return { items: budget.included, suppressed, text, lexicalUsed, denseUsed, recall, diagnostics };
}
