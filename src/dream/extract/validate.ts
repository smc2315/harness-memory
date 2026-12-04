/**
 * Fact validation V1–V14 (spec §5.6; V12 from the verification round; V13 / V14 from 0.6.0-rc.4 §1.2 / §4.1) with the precedence rules for the scope/tool intersection
 * sets (correction_for union → import rule → tool-less correction/remember episodes) and the
 * run-level circuit breaker (non-JSON, > 8 facts, > 50 % hallucinated refs → `suspect`).
 *
 * 0.6.0-rc.2 (design §2): every accepted fact also carries `signature_precision` (the compiled signature tested
 * against the episode's `tool_ok` lines the way the hooks would), `side_effect` and `horizon` (extractor fields
 * normalized to their defaults). The reconciler stores the three in their own columns (migration 023).
 *
 * Pure: no database. The worker supplies the existing memory ids and, for `correction_for`
 * episodes, the corrected episode's scope_refs / tools.
 */

import {
  canonicalizeCommand,
  commandPatternHasPath,
  compileSignature,
  globMatchesPath,
  matchSignature,
  normalizeSignatureTool,
  primaryLiteralProgram,
} from "../../activation/signature";
import { extractScopeRefs, toolGlobFamilies, toolGlobMatches } from "../../activation/tool-vocabulary";
import type { EpisodeDescriptor, FailureSignatureEntry } from "../../core/episode-types";
import {
  EXTRACTION_LIMITS,
  SUSPECT_THRESHOLDS,
  type ExtractionFact,
  type ExtractionOutput,
  type FactOutcome,
  type RejectionCode,
} from "../../core/extraction-types";
import { normalizeScopeGlob, normalizeSummary, semanticKey } from "../../core/ids";
import type { LedgerLine, ToolFailLine, ToolOkLine } from "../../core/ledger-types";
import type { CompiledSignature } from "../../core/snapshot-types";
import {
  CANONICAL_TOOL_FAMILIES,
  GLOBAL_SCOPE,
  PRE_TOOL_HOOKED_FAMILIES,
  isGlobalScope,
  toolFamily,
  type CanonicalToolFamily,
  type Horizon,
  type LifecycleTrigger,
  type ShellDialect,
  type SideEffect,
  type SignaturePrecision,
  type TriggerSignature,
} from "../../core/vocabulary";
import { citesRememberPrompt } from "../../promotion/remember";
import { scanMemoryContent } from "../../security/scanner";
import { parseExtractionOutput, type InvalidFact } from "./schema";

export type Scanner = (summary: string, details: string) => { safe: boolean };

export interface CorrectionForEpisode {
  scope_refs: readonly string[];
  tools: readonly string[];
}

export interface ValidateExtractionInput {
  output: ExtractionOutput;
  descriptor: EpisodeDescriptor;
  /** Citable event id → rendered line (V2, V12, remember citations, the hallucinated-refs breaker). */
  seqMap: ReadonlyMap<string, LedgerLine>;
  /**
   * Event id → line for EVERY line of the episode, those the prompt dropped for the character cap included
   * (`eventIdMap(lines)`); used only by `signaturePrecision` and V13's evidence set, so a sibling `tool_ok` the render
   * dropped still makes the signature a noun and the fresh and the raw-cache path label the same output alike.
   * Defaults to `seqMap`.
   */
  precisionLines?: ReadonlyMap<string, LedgerLine>;
  /**
   * Tool lines of the corrected episode when `descriptor.correction_for` is set — the prompt's non-citable context.
   * `signaturePrecision` counts the distinct `tool_ok` calls the signature hits among them (rule 2); V13 counts them
   * as the mistaken lines of a union-mode fact (leg b).
   */
  contextLines?: readonly LedgerLine[] | null;
  existingMemoryIds: ReadonlySet<string>;
  scanner?: Scanner;
  nowIso: string;
  /** scope_refs / tools of the corrected episode when `descriptor.correction_for` is set (§5.6 union rule). */
  correctionForEpisode?: CorrectionForEpisode | null;
  /** From parseExtractionOutput: original index of `output.facts[i]` (defaults to `i`). */
  factOrdinals?: readonly number[];
  /** Facts that failed V1 in parseExtractionOutput; recorded as `rejected(schema)`. */
  schemaRejects?: readonly InvalidFact[];
  /** Number of facts before V1 (breaker: more than EXTRACTION_LIMITS.max_facts → suspect). */
  rawFactCount?: number;
}

export interface ValidatedFact extends ExtractionFact {
  /** Index in the provider's facts array. */
  ordinal: number;
  compiledSignature: CompiledSignature | null;
  semanticKey: string;
  /** Normalized scope; `**\/*` for command signatures whose pattern names no path (reconcile step 2). */
  normalizedScope: string;
  /** e.g. `signature_dropped`, `tool_not_hooked`, `no_target_create` */
  relabels: string[];
  /**
   * 0.6.0-rc.2 (design §2): is `compiledSignature` the mistaken token (`mistake_exact`) or the name of an operation
   * (`noun`)? Judged over every `tool_ok` line of the episode — lines the prompt dropped for the character cap included
   * — and never over `tool_fail` lines, by three rules (`signaturePrecision`):
   *   1. a hit on a `tool_ok` line the fact does not cite, or on a cited line that resolved a failure, → `noun`; in a
   *      correction_for (union-mode) episode every hit on the episode's own `tool_ok` lines counts, cited or not, because
   *      the correcting turn's calls are the fix, not the mistake;
   *   2. when the corrected turn's tool lines are known, hits on two or more distinct calls among its `tool_ok` lines →
   *      `noun` (the pattern covers the mistake and a sibling; one call, however often repeated, does not);
   *   3. otherwise `mistake_exact`, the vacuous case (no `tool_ok` line anywhere, a correction-only turn) included.
   * `null` when the fact ends without a signature (none, or V10 dropped it). Only `mistake_exact` rows may be born at
   * or climb to soft_deny (§3).
   */
  signature_precision: SignaturePrecision | null;
  /** 0.6.0-rc.2: `trigger_signature.side_effect` of the signature the fact ends with, `read` when absent or without a signature. */
  side_effect: SideEffect;
  /** 0.6.0-rc.2: the extractor's `horizon`, `durable` when absent (`task` = 7-day TTL, never above advise). */
  horizon: Horizon;
}

export type SuspectReason = "not_json" | "schema" | "too_many_facts" | "hallucinated_refs";

export interface ValidationResult {
  accepted: ValidatedFact[];
  /** One entry per rejected or skipped fact (accepted facts carry their relabels themselves). */
  outcomes: FactOutcome[];
  suspect: boolean;
  suspectReason?: SuspectReason;
}

type ScopeMode =
  | { kind: "normal"; scopeRefs: readonly string[]; tools: readonly string[] }
  | { kind: "union"; scopeRefs: readonly string[]; tools: readonly string[] }
  | { kind: "import"; scopeRefs: readonly string[]; tools: readonly string[] }
  | { kind: "toolless"; scopeRefs: readonly string[]; tools: readonly string[] };

interface FactContext {
  descriptor: EpisodeDescriptor;
  seqMap: ReadonlyMap<string, LedgerLine>;
  /** Every event id of the episode → line (dropped lines included); `signaturePrecision` and V13 only. */
  precisionLines: ReadonlyMap<string, LedgerLine>;
  /** The corrected turn's tool lines (correction_for episodes), else null; `signaturePrecision` and V13 only. */
  contextLines: readonly LedgerLine[] | null;
  existingMemoryIds: ReadonlySet<string>;
  scanner: Scanner;
  mode: ScopeMode;
}

type FactResult = { ok: true; fact: ValidatedFact } | { ok: false; outcome: FactOutcome };

const ALL_TOOLS: readonly string[] = CANONICAL_TOOL_FAMILIES.map((family) => (family === "mcp" ? "mcp:server/tool" : family));
const PACKAGE_MANAGER_WORDS = new Set(["npm", "pnpm", "yarn", "bun", "npx", "bunx"]);
const SELF_REFERENCE =
  /harness[-_ ]?memory|\.harness-memory|\bhm\s+(?:review|memory(?::[a-z-]+)?|proposals?(?::[a-z-]+)?|status|doctor|install|uninstall|import|queue|extract|dream|trace|snapshot(?::[a-z-]+)?|db:[a-z-]+)\b|\[M:[^\]]*\]|\bmemory[_ ]ids?\b/i;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const RESTATEMENT_OVERLAP = 0.8;
const RESTATEMENT_MIN_TOKENS = 8;
const WORD = /[\p{L}\p{N}_]+/gu;
const PATH_WORD = /[\\/]|^\.{1,2}$|^[\w@.-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/;

function defaultScanner(summary: string, details: string): { safe: boolean } {
  return scanMemoryContent(summary, details);
}

function union(a: readonly string[], b: readonly string[]): string[] {
  return [...new Set([...a, ...b])];
}

function resolveMode(descriptor: EpisodeDescriptor, correctionFor: CorrectionForEpisode | null | undefined): ScopeMode {
  if (descriptor.correction_for !== null) {
    const scopeRefs = union(descriptor.scope_refs, correctionFor?.scope_refs ?? []);
    const tools = union(descriptor.tools, correctionFor?.tools ?? []);
    if (scopeRefs.length > 0 || tools.length > 0) return { kind: "union", scopeRefs, tools };
  }
  if (descriptor.host === "import") return { kind: "import", scopeRefs: descriptor.scope_refs, tools: ALL_TOOLS };
  if (descriptor.tools.length === 0 && (descriptor.flags.correction === 1 || descriptor.flags.remember === 1)) {
    return { kind: "toolless", scopeRefs: descriptor.scope_refs, tools: ALL_TOOLS };
  }
  return { kind: "normal", scopeRefs: descriptor.scope_refs, tools: descriptor.tools };
}

function tokensOf(text: string): string[] {
  return (text.match(WORD) ?? []).filter((token) => token.length >= 2);
}

/** V8: a verbatim copy of the prompt, or a long summary whose tokens are ≥ 80 % prompt tokens. */
export function isRestatement(summary: string, promptText: string | null | undefined): boolean {
  if (promptText === null || promptText === undefined || promptText.trim().length === 0) return false;
  const normalizedSummary = normalizeSummary(summary);
  const normalizedPrompt = normalizeSummary(promptText);
  if (normalizedSummary.length >= EXTRACTION_LIMITS.summary_min && normalizedPrompt.includes(normalizedSummary)) return true;
  const summaryTokens = [...new Set(tokensOf(normalizedSummary))];
  if (summaryTokens.length < RESTATEMENT_MIN_TOKENS) return false;
  const promptTokens = new Set(tokensOf(normalizedPrompt));
  const overlap = summaryTokens.filter((token) => promptTokens.has(token)).length / summaryTokens.length;
  return overlap >= RESTATEMENT_OVERLAP;
}

/** V6 self-reference: facts about harness-memory, its CLI or memory ids are never stored. */
export function isSelfReference(text: string, existingMemoryIds: ReadonlySet<string>): boolean {
  if (SELF_REFERENCE.test(text) || UUID.test(text)) return true;
  for (const id of existingMemoryIds) {
    if (id.length >= 8 && text.includes(id)) return true;
  }
  return false;
}

/** Repository-relative glob: no absolute path, drive letter, home prefix or `..` segment. */
export function isRepoRelativeGlob(glob: string): boolean {
  if (glob.length === 0) return false;
  if (glob.startsWith("/") || glob.startsWith("~") || /^[A-Za-z]:/.test(glob) || glob.includes("\u0000")) return false;
  return !glob.split("/").includes("..");
}

function scopeIntersects(glob: string, refs: readonly string[]): boolean {
  return refs.some((ref) => globMatchesPath(glob, ref) || glob.startsWith(`${ref.replace(/\/+$/, "")}/`));
}

type ScopeCheck = { ok: true; normalized: string } | { ok: false; rejection: RejectionCode; detail: string };

function checkScope(scopeGlob: string, type: ExtractionFact["type"], hasSignature: boolean, mode: ScopeMode): ScopeCheck {
  const normalized = normalizeScopeGlob(scopeGlob);
  if (!isRepoRelativeGlob(normalized)) return { ok: false, rejection: "scope_outside_repo", detail: `scope ${normalized} is outside the repository` };
  if (mode.kind === "import" || mode.kind === "toolless") return { ok: true, normalized };
  if (hasSignature) return { ok: true, normalized };
  if (isGlobalScope(normalized)) {
    if (type === "decision" || type === "architecture_constraint") return { ok: true, normalized };
    return { ok: false, rejection: "scope_mismatch", detail: "global scope without a signature is only allowed for decision / architecture_constraint" };
  }
  if (scopeIntersects(normalized, mode.scopeRefs)) return { ok: true, normalized };
  return {
    ok: false,
    rejection: "scope_mismatch",
    detail: `scope ${normalized} does not intersect episode files [${mode.scopeRefs.join(", ")}]`,
  };
}

function patternTokens(signature: TriggerSignature): string[] {
  const command = canonicalizeCommand(signature.pattern, "bash");
  return command.segments[0] ?? [];
}

/** Does free text contain the command pattern in canonical form (`pnpm test` cites `pm test`)? */
export function textCitesCommand(text: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  const program = tokens[0]!;
  const words = text.split(/[\s,.;:!?()"'`“”‘’]+/).filter((word) => word.length > 0);
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!.toLowerCase();
    const candidate = word === program || ((program === "pm" || program === "bin") && PACKAGE_MANAGER_WORDS.has(word));
    if (!candidate) continue;
    const window = words.slice(i, i + tokens.length + 3).join(" ");
    const canonical = canonicalizeCommand(window, "bash");
    if (canonical.segments.some((segment) => segment[0] === program && tokens.slice(1).every((token) => segment.includes(token)))) {
      return true;
    }
  }
  return false;
}

function patternCited(signature: TriggerSignature, promptText: string): boolean {
  const text = promptText;
  if (text.trim().length === 0) return false;
  if (signature.pattern_kind === "cmd") {
    if (text.toLowerCase().includes(signature.pattern.trim().toLowerCase())) return true;
    return textCitesCommand(text, patternTokens(signature));
  }
  return text.toLowerCase().includes(signature.pattern.trim().toLowerCase());
}

function checkSignatureTool(signature: TriggerSignature, ctx: FactContext): { ok: true } | { ok: false; detail: string } {
  const toolGlob = normalizeSignatureTool(signature.tool);
  if (!ctx.mode.tools.some((tool) => toolGlobMatches(toolGlob, tool))) {
    return { ok: false, detail: `signature tool ${toolGlob} is not in the episode tool set [${ctx.mode.tools.join(", ")}]` };
  }
  if ((ctx.mode.kind === "import" || ctx.mode.kind === "toolless") && !patternCited(signature, ctx.descriptor.prompt_text ?? "")) {
    return { ok: false, detail: "signature pattern is not quoted in the prompt text" };
  }
  return { ok: true };
}

function isBeforeToolOnly(triggers: readonly LifecycleTrigger[]): boolean {
  return triggers.length > 0 && triggers.every((trigger) => trigger === "before_tool");
}

function signatureReachesHook(signature: TriggerSignature): boolean {
  return toolGlobFamilies(signature.tool).some((family) => (PRE_TOOL_HOOKED_FAMILIES as readonly string[]).includes(family));
}

/**
 * V11 — before_tool must be reachable: with a signature its tool glob must resolve to a hooked family, without one
 * only a scope-only policy / pitfall reaches the hook. An unreachable `before_tool` moves to `before_model` with the
 * relabel `tool_not_hooked`. Judged on the extractor's declared triggers; V13 runs it again for the signature-less
 * fact after dropping an unsupported signature.
 */
function applyReachability(fact: ExtractionFact, signature: TriggerSignature | null, relabels: string[]): LifecycleTrigger[] {
  const triggers: LifecycleTrigger[] = [...fact.lifecycle_triggers];
  if (!triggers.includes("before_tool")) return triggers;
  const reachable = signature !== null ? signatureReachesHook(signature) : fact.type === "policy" || fact.type === "pitfall";
  if (reachable) return triggers;
  relabels.push("tool_not_hooked");
  return [...new Set(triggers.map((trigger) => (trigger === "before_tool" ? ("before_model" as LifecycleTrigger) : trigger)))];
}

function commandSignatureNamesPath(compiled: CompiledSignature): boolean {
  if (compiled.target !== "command") return true;
  if (compiled.pattern_kind === "cmd") return commandPatternHasPath(compiled.tokens ?? []);
  return compiled.pattern.split(/\s+/).some((token) => token.length > 0 && !token.startsWith("-") && PATH_WORD.test(token));
}

function normalizeRelevantTools(tools: readonly string[]): CanonicalToolFamily[] {
  return [...new Set(tools.map((tool) => toolFamily(String(tool).trim().toLowerCase())))];
}

/**
 * V14 (0.6.0-rc.4 §4.1): the fact's cited failure evidence — cited `tool_fail` lines, and cited `tool_ok` lines that
 * are the recorded resolving line of a transient entry of the descriptor (`FailureSignatureEntry.transient`, matched
 * by `sig` AND `seq === resolved_seq`) — and the subset of it that is transient (a `tool_fail` whose entry is
 * transient, matched by `failed_seq`; every `tool_ok` of the set is transient by construction). The `seq` clause
 * deliberately tightens §4.1's "whose resolution_of names a transient entry" to the one line the descriptor
 * recorded: a `tool_ok` that resolved a non-transient entry, or one whose entry lies outside this segment (a
 * cross-turn pair), is not failure evidence for V14.
 */
function citedFailureEvidence(refs: readonly string[], seqMap: ReadonlyMap<string, LedgerLine>, entries: readonly FailureSignatureEntry[]): { cited: string[]; transient: string[] } {
  const cited: string[] = [];
  const transient: string[] = [];
  for (const ref of refs) {
    const line = seqMap.get(ref);
    if (line === undefined) continue;
    if (line.kind === "tool_fail") {
      cited.push(ref);
      if (entries.some((entry) => entry.transient === true && entry.failed_seq === line.seq)) transient.push(ref);
    } else if (
      line.kind === "tool_ok" &&
      line.resolution_of !== null &&
      entries.some((entry) => entry.transient === true && entry.sig === line.resolution_of && entry.resolved_seq === line.seq)
    ) {
      cited.push(ref);
      transient.push(ref);
    }
  }
  return { cited, transient };
}

/**
 * V12: among the cited lines, a `tool_ok` that resolved a failure of a *different program* and whose command the
 * signature also matches (`npm test` failed, `pnpm test` fixed it, pattern `pm test`). A fix that keeps the program
 * (flags, environment, a `cd`) is not a conflict, and when the failing line lies outside this episode nothing can be
 * proven. Returns the rejection detail, else null.
 */
function resolutionConflict(compiled: CompiledSignature, refs: readonly string[], seqMap: ReadonlyMap<string, LedgerLine>): string | null {
  if (compiled.target !== "command") return null;
  let failures: ToolFailLine[] | null = null;
  for (const ref of refs) {
    const line = seqMap.get(ref);
    if (line === undefined || line.kind !== "tool_ok" || line.resolution_of === null) continue;
    const resolving = line.input_digest;
    if (resolving.length === 0 || !matchSignature(compiled, resolving, line.shell_dialect)) continue;
    if (failures === null) failures = [...seqMap.values()].filter((candidate): candidate is ToolFailLine => candidate.kind === "tool_fail");
    const failing = failures.find((candidate) => candidate.failure_sig === line.resolution_of);
    if (failing === undefined) continue;
    const failedProgram = primaryLiteralProgram(failing.input_digest, failing.shell_dialect);
    const fixedProgram = primaryLiteralProgram(resolving, line.shell_dialect);
    if (failedProgram === null || fixedProgram === null || failedProgram === fixedProgram) continue;
    return `the signature also matches the command that resolved the failure (${resolving}: ${fixedProgram} instead of ${failedProgram}); name the failing program literally ("${failedProgram} …", not "pm …") or drop the signature`;
  }
  return null;
}

export interface SignaturePrecisionOptions {
  /**
   * True for a correction_for episode (scope mode `union`): the correcting turn's own `tool_ok` calls are the fix the
   * user asked for, not the mistake, so the cited-non-resolving exemption of rule 1 does not apply to them.
   */
  union?: boolean;
  /**
   * Tool lines of the corrected (previous) turn, the prompt's non-citable context; rule 2 counts their distinct hits
   * (subagent lines excepted).
   */
  contextLines?: readonly LedgerLine[] | null;
}

/** A line a subagent produced — the same predicate `eventIdMap` (prompt.ts) drops such lines by. */
function fromSubagent(line: LedgerLine): boolean {
  return typeof line.agent_id === "string" && line.agent_id.length > 0;
}

/**
 * Does the signature fire on this line the way the hooks would? The signature's tool glob must cover the line's tool,
 * then the input digest or, when present, the first scope ref must match (the two checks of `classifyFiredOutcome`).
 */
function signatureHits(compiled: CompiledSignature, line: ToolOkLine): boolean {
  if (!toolGlobMatches(compiled.tool, line.tool)) return false;
  if (line.input_digest.length > 0 && matchSignature(compiled, line.input_digest, line.shell_dialect)) return true;
  const scopeRef = line.scope_refs[0];
  return scopeRef !== undefined && scopeRef.length > 0 && matchSignature(compiled, scopeRef, line.shell_dialect);
}

/**
 * Signature precision (design §2): is the compiled signature the mistaken token (`mistake_exact`) or the name of an
 * operation — a host, a table, a tool — that the episode also performed legitimately (`noun`)? Only `tool_ok` lines
 * are tested, wherever they come from: the mistaken call failing is what the signature exists for. Three rules:
 *
 *   1. The episode's own lines (`lines`: event id → ledger line, EVERY line of the episode including those the prompt
 *      dropped for the character cap, so a cached and a fresh run judge the same output alike). A hit on a line the
 *      fact does not cite, or on a cited line that resolved a failure (`resolution_of` set), → `noun`. A cited,
 *      non-resolving line is the mistake the fact describes and is exempt — except in a correction_for episode
 *      (`options.union`), where the correcting turn's own `tool_ok` calls are the fix the user asked for, not the
 *      mistake: there any hit → `noun`.
 *   2. The corrected turn (`options.contextLines`, the previous turn's tool lines, never citable). Hits on two or more
 *      DISTINCT calls — distinct input digests, or first scope refs for lines without a digest — → `noun`: an
 *      operation-level pattern (`git push`) covers the mistake and a sibling, while an exact token (`git push upstream`)
 *      matches only the mistaken call however often it was repeated. One hit or none leaves rule 1's verdict. Lines a
 *      subagent produced (`agent_id` set) are skipped: subagent calls are ignored on both sides, as the citable map
 *      (`eventIdMap`) ignores them — the same kind of line is never a sibling here while invisible to rule 1.
 *   3. Otherwise `mistake_exact` — including the vacuous case where no `tool_ok` line exists anywhere (a prompt-only
 *      correction without a corrected turn), the design's letter that the replay scenarios s01 / s11 rely on.
 *
 * V12 stays the separate, rejecting case (the signature matches the resolving command of a *different* program).
 */
export function signaturePrecision(
  compiled: CompiledSignature,
  evidenceRefs: readonly string[],
  lines: ReadonlyMap<string, LedgerLine>,
  options: SignaturePrecisionOptions = {}
): SignaturePrecision {
  const cited = new Set(evidenceRefs);
  const union = options.union === true;
  for (const [ref, line] of lines) {
    if (line.kind !== "tool_ok") continue;
    if (!union && cited.has(ref) && line.resolution_of === null) continue;
    if (signatureHits(compiled, line)) return "noun";
  }
  const context = options.contextLines ?? [];
  const distinctHits = new Set<string>();
  for (const line of context) {
    if (line.kind !== "tool_ok" || fromSubagent(line) || !signatureHits(compiled, line)) continue;
    distinctHits.add(line.input_digest.length > 0 ? line.input_digest : (line.scope_refs[0] ?? ""));
    if (distinctHits.size >= 2) return "noun";
  }
  return "mistake_exact";
}

/** A tool line as V13 sees it: the ledger's `ToolOkLine` / `ToolFailLine` are assignable; the signature audit rebuilds it from provenance excerpts. */
export interface EvidenceToolLine {
  kind: "tool_ok" | "tool_fail";
  tool: string;
  input_digest: string;
  scope_refs: readonly string[];
  shell_dialect: ShellDialect | null;
}

export interface SignatureEvidenceOptions extends SignaturePrecisionOptions {
  /** `descriptor.flags.correction === 1 || descriptor.flags.remember === 1`: the cited prompt text is evidence too (leg d). */
  promptFlagged?: boolean;
}

/** The fact's evidence set for V13 (design §1.2 (a)–(d)). */
export interface SignatureEvidence {
  /** (a) every tool_fail line the tool glob covers; (b) in union mode every tool line of the corrected turn (subagent lines excepted, as rule 2 skips them); (c) outside union mode every cited tool_ok that resolved nothing. */
  toolLines: EvidenceToolLine[];
  /** Text of the first cited prompt line, else null. */
  promptText: string | null;
  /** The episode carries the correction or the remember flag; only then does `promptText` count. */
  promptFlagged: boolean;
}

/**
 * V13 evidence (0.6.0-rc.4 §1.2). `lines` is every event id of the episode (dropped lines included, as for precision);
 * `options.union` / `options.contextLines` are the correction_for layout, `options.promptFlagged` the descriptor's flags.
 */
export function collectSignatureEvidence(
  compiled: CompiledSignature,
  evidenceRefs: readonly string[],
  lines: ReadonlyMap<string, LedgerLine>,
  options: SignatureEvidenceOptions = {}
): SignatureEvidence {
  const covers = (line: EvidenceToolLine): boolean => toolGlobMatches(compiled.tool, line.tool);
  const toolLines: EvidenceToolLine[] = [];
  for (const line of lines.values()) {
    if (line.kind === "tool_fail" && covers(line)) toolLines.push(line);
  }
  if (options.union === true) {
    for (const line of options.contextLines ?? []) {
      if ((line.kind === "tool_ok" || line.kind === "tool_fail") && !fromSubagent(line) && covers(line)) toolLines.push(line);
    }
  }
  let promptText: string | null = null;
  for (const ref of evidenceRefs) {
    const line = lines.get(ref);
    if (line === undefined) continue;
    if (line.kind === "prompt" && promptText === null) promptText = line.text;
    if (options.union !== true && line.kind === "tool_ok" && line.resolution_of === null && covers(line)) toolLines.push(line);
  }
  return { toolLines, promptText, promptFlagged: options.promptFlagged === true };
}

/**
 * Does the signature match an element of its evidence set the way the hooks would? Tool lines: `input_digest` for
 * command / any / url targets, each scope ref for path targets (`matchSignature`, the hook matcher). The prompt leg
 * (a flagged episode required) uses the V4 citation rule — `patternCited` for non-path targets, `extractScopeRefs` for paths.
 */
export function signatureSupported(compiled: CompiledSignature, evidence: SignatureEvidence): boolean {
  const hits = (line: EvidenceToolLine): boolean =>
    compiled.target === "path"
      ? line.scope_refs.some((ref) => ref.length > 0 && matchSignature(compiled, ref, line.shell_dialect))
      : line.input_digest.length > 0 && matchSignature(compiled, line.input_digest, line.shell_dialect);
  if (evidence.toolLines.some(hits)) return true;
  if (evidence.promptText === null || !evidence.promptFlagged) return false;
  if (compiled.target === "path") return extractScopeRefs(evidence.promptText).some((ref) => matchSignature(compiled, ref, null));
  return patternCited({ tool: compiled.tool, target: compiled.target, pattern_kind: compiled.pattern_kind, pattern: compiled.pattern }, evidence.promptText);
}

function validateFact(original: ExtractionFact, ordinal: number, ctx: FactContext): FactResult {
  const relabels: string[] = [];
  let fact: ExtractionFact = {
    ...original,
    relevant_tools: normalizeRelevantTools(original.relevant_tools),
    lifecycle_triggers: [...new Set(original.lifecycle_triggers)],
  };
  const reject = (rejection: RejectionCode, detail?: string): FactResult => ({
    ok: false,
    outcome: {
      ordinal,
      action: original.action,
      outcome: "rejected",
      rejection,
      ...(relabels.length > 0 ? { relabel: relabels.join(",") } : {}),
      ...(detail !== undefined ? { detail } : {}),
    },
  });

  if (fact.confidence < EXTRACTION_LIMITS.min_confidence) {
    return reject("low_confidence", `confidence ${fact.confidence} < ${EXTRACTION_LIMITS.min_confidence}`);
  }

  // V2 — every citation must resolve to a rendered line of this episode.
  const missingRefs = fact.evidence_refs.filter((ref) => !ctx.seqMap.has(ref));
  if (missingRefs.length > 0) return reject("evidence_ref", `unknown refs: ${missingRefs.join(", ")}`);

  // Import mode (§11): the extractor is restricted to `action = create`. A bullet states the file's own rule; it
  // never proposes against stored memories (a replacement row born active/human would bypass §5.7 step 7), and
  // the CLI's import upgrade path decides supersedes by lexical similarity.
  if (ctx.mode.kind === "import" && (fact.action === "propose_supersede" || fact.action === "propose_stale")) {
    fact = { ...fact, action: "create", target_memory_id: null };
    relabels.push("import_create_only");
  }

  // V7 — targets must exist: reinforce downgrades to create, propose_* is rejected.
  if (fact.action === "reinforce" || fact.action === "propose_supersede" || fact.action === "propose_stale") {
    const exists = fact.target_memory_id !== null && ctx.existingMemoryIds.has(fact.target_memory_id);
    if (!exists) {
      if (fact.action !== "reinforce") return reject("rejected_no_target", `target ${fact.target_memory_id ?? "null"} does not exist`);
      fact = { ...fact, action: "create", target_memory_id: null };
      relabels.push("no_target_create");
    }
  } else if (fact.target_memory_id !== null) {
    fact = { ...fact, target_memory_id: null };
  }

  // V6 — scanner and self-reference.
  if (!ctx.scanner(fact.summary, fact.details).safe) return reject("security");
  if (isSelfReference(`${fact.summary}\n${fact.details}\n${fact.aliases.join(" ")}`, ctx.existingMemoryIds)) return reject("self_reference");

  // V8 — not a restatement of the prompt.
  if (isRestatement(fact.summary, ctx.descriptor.prompt_text)) return reject("restatement");

  // V5 — compile the signature (V10 specificity is reported by the same call and applied below).
  let signature: TriggerSignature | null = fact.trigger_signature;
  let compiled: CompiledSignature | null = null;
  let unspecificDetail: string | null = null;
  if (signature !== null) {
    const result = compileSignature(signature);
    if (result.ok) {
      compiled = result.compiled;
      signature = { ...signature, tool: compiled.tool };
    } else if (result.code === "signature_unspecific") {
      unspecificDetail = result.detail;
    } else if (result.code === "regex_unsafe") {
      return reject("regex_unsafe", result.detail);
    } else {
      return reject("schema", result.detail);
    }
  }

  // V3 — scope (a signature makes any repository glob acceptable). A create that cites an explicit remember request
  // ("from now on …, remember this", "기억해") is the user's own rule: a repository-wide glob without a signature is
  // what they asked for, so it passes too (Phase F, direction A′); reconcile turns it into a human row.
  const rememberCreate = citesRememberPrompt(ctx.descriptor.flags, { action: fact.action, evidence_refs: fact.evidence_refs }, ctx.seqMap);
  let scope = checkScope(fact.scope_glob, fact.type, signature !== null || rememberCreate, ctx.mode);
  if (!scope.ok) return reject(scope.rejection, scope.detail);

  // V4 — signature tool must be in the (mode-dependent) tool set; import / tool-less need a citation.
  if (signature !== null) {
    const toolCheck = checkSignatureTool(signature, ctx);
    if (!toolCheck.ok) return reject("signature_tool", toolCheck.detail);
  }

  // V10 — unspecific signature: drop it and re-validate scope without it.
  if (unspecificDetail !== null) {
    relabels.push("signature_dropped");
    if (isBeforeToolOnly(fact.lifecycle_triggers)) return reject("trigger_unreachable", unspecificDetail);
    signature = null;
    compiled = null;
    scope = checkScope(fact.scope_glob, fact.type, rememberCreate, ctx.mode);
    if (!scope.ok) return reject(scope.rejection, scope.detail);
  }

  // V11 — before_tool must be reachable: hooked tool family, or a scope-only policy / pitfall.
  let triggers = applyReachability(fact, signature, relabels);

  // V12 — a signature must not fire on the command that resolved the cited failure: "X fails, use Y" written as a
  // pattern that also matches Y (`pm test` covers `pnpm test`) would block the fix the user asked for. The same literal
  // command succeeding later (an environment fix) is fine; reinforce never changes a stored signature.
  if (compiled !== null && (fact.action === "create" || fact.action === "propose_supersede")) {
    const conflict = resolutionConflict(compiled, fact.evidence_refs, ctx.seqMap);
    if (conflict !== null) return reject("signature_matches_resolution", conflict);
  }

  // V14 (0.6.0-rc.4 §4.1) — a transient retry teaches nothing: a create / propose_supersede of kind failure_resolution
  // (or type pitfall) whose cited failure evidence is non-empty and entirely transient is rejected. The episode reached
  // the extractor for its other signals; facts about those cite other lines. Runs after V12 and before V13 (§1.2).
  // A failure_resolution fact that cites no failure line (no tool_fail and no resolving tool_ok — an unrelated tool_ok
  // cannot make it about anything but the failures) can only be about the episode's failures, so when every failure
  // entry is transient it is the same non-lesson (final review BIRTH-2).
  if ((fact.action === "create" || fact.action === "propose_supersede") && (fact.knowledge_kind === "failure_resolution" || fact.type === "pitfall")) {
    const evidence = citedFailureEvidence(fact.evidence_refs, ctx.seqMap, ctx.descriptor.failure_signatures);
    if (evidence.cited.length > 0 && evidence.cited.length === evidence.transient.length) {
      return reject("transient_retry", `every cited failure line (${evidence.transient.join(", ")}) is a transient retry: the unchanged command succeeded with nothing between`);
    }
    const entries = ctx.descriptor.failure_signatures;
    if (fact.knowledge_kind === "failure_resolution" && evidence.cited.length === 0 && entries.length > 0 && entries.every((entry) => entry.transient === true)) {
      return reject("transient_retry", `a failure_resolution fact citing no tool line while every failure of the episode (${entries.map((entry) => entry.sig).join(", ")}) is a transient retry: the unchanged command succeeded with nothing between`);
    }
  }

  // V13 (0.6.0-rc.4 §1.2) — the signature must match an element of the fact's evidence set: (a) every tool_fail line of
  // the episode its tool glob covers (dropped lines included), (b) in union mode every tool line of the corrected turn
  // (subagent lines excepted, as precision rule 2 skips them), (c) outside union mode every cited tool_ok that resolved
  // nothing (the silent mistake), (d) under the correction or the remember flag the cited prompt text, judged by the V4
  // citation rule. A remember create is the user's own rule (the V3 precedent) and an import bullet already passed V4's
  // quotation check, so both are exempt. Failure follows V10: relabel; a fact the extractor meant for before_tool only
  // is rejected; otherwise the signature is dropped and V11 and the scope check run again for the signature-less fact.
  if (compiled !== null && (fact.action === "create" || fact.action === "propose_supersede") && !rememberCreate && ctx.mode.kind !== "import") {
    const evidence = collectSignatureEvidence(compiled, fact.evidence_refs, ctx.precisionLines, {
      union: ctx.mode.kind === "union",
      contextLines: ctx.contextLines,
      promptFlagged: ctx.descriptor.flags.correction === 1 || ctx.descriptor.flags.remember === 1,
    });
    if (!signatureSupported(compiled, evidence)) {
      const detail = `${compiled.pattern_kind} pattern ${compiled.pattern} matches none of the fact's mistaken lines`;
      relabels.push("signature_unsupported");
      if (isBeforeToolOnly(fact.lifecycle_triggers)) return reject("signature_unsupported", detail);
      signature = null;
      compiled = null;
      const hooked = relabels.indexOf("tool_not_hooked");
      if (hooked !== -1) relabels.splice(hooked, 1);
      triggers = applyReachability(fact, null, relabels);
      scope = checkScope(fact.scope_glob, fact.type, rememberCreate, ctx.mode);
      if (!scope.ok) return reject(scope.rejection, scope.detail);
    }
  }

  const normalizedScope = compiled !== null && !commandSignatureNamesPath(compiled) ? GLOBAL_SCOPE : scope.normalized;
  const key = semanticKey(fact.type, normalizedScope, compiled?.signature_key ?? "", fact.summary);

  // 0.6.0-rc.2 (design §2) — precision of the signature the fact ends with (null once V10 dropped it), and the
  // extractor's optional side_effect / horizon normalized to their defaults. The stored trigger_signature object is
  // left as it arrived (side_effect may stay on it); the reconciler writes the three into their own columns.
  // Precision is judged over every line of the episode (`precisionLines`, dropped lines included) plus, for a
  // correction_for episode, the corrected turn's tool lines — not over the citable `seqMap` the checks above use.
  const precision =
    compiled === null
      ? null
      : signaturePrecision(compiled, fact.evidence_refs, ctx.precisionLines, { union: ctx.mode.kind === "union", contextLines: ctx.contextLines });
  const sideEffect: SideEffect = signature?.side_effect ?? "read";
  const horizon: Horizon = fact.horizon ?? "durable";

  return {
    ok: true,
    fact: {
      ...fact,
      trigger_signature: signature,
      lifecycle_triggers: triggers,
      scope_glob: normalizedScope,
      ordinal,
      compiledSignature: compiled,
      semanticKey: key,
      normalizedScope,
      relabels,
      signature_precision: precision,
      side_effect: sideEffect,
      horizon,
    },
  };
}

function suspectResult(reason: SuspectReason, ordinals: readonly { ordinal: number; action: FactOutcome["action"] }[]): ValidationResult {
  return {
    accepted: [],
    outcomes: ordinals.map(({ ordinal, action }) => ({ ordinal, action, outcome: "skipped", detail: `suspect_run:${reason}` })),
    suspect: true,
    suspectReason: reason,
  };
}

/** Runs V2–V14 over parsed facts and applies the circuit breaker. V1 failures arrive via `schemaRejects`. */
export function validateExtraction(input: ValidateExtractionInput): ValidationResult {
  const facts = input.output.facts;
  const schemaRejects = input.schemaRejects ?? [];
  const ordinalOf = (index: number): number => input.factOrdinals?.[index] ?? index;
  const allOrdinals = [
    ...facts.map((fact, index) => ({ ordinal: ordinalOf(index), action: fact.action })),
    ...schemaRejects.map((reject) => ({ ordinal: reject.ordinal, action: "unknown" as const })),
  ].sort((a, b) => a.ordinal - b.ordinal);

  const rawFactCount = input.rawFactCount ?? facts.length + schemaRejects.length;
  if (rawFactCount > SUSPECT_THRESHOLDS.max_facts) return suspectResult("too_many_facts", allOrdinals);

  let totalRefs = 0;
  let unknownRefs = 0;
  for (const fact of facts) {
    for (const ref of fact.evidence_refs) {
      totalRefs += 1;
      if (!input.seqMap.has(ref)) unknownRefs += 1;
    }
  }
  if (totalRefs > 0 && unknownRefs / totalRefs > SUSPECT_THRESHOLDS.hallucinated_ref_ratio) {
    return suspectResult("hallucinated_refs", allOrdinals);
  }

  const ctx: FactContext = {
    descriptor: input.descriptor,
    seqMap: input.seqMap,
    precisionLines: input.precisionLines ?? input.seqMap,
    contextLines: input.contextLines ?? null,
    existingMemoryIds: input.existingMemoryIds,
    scanner: input.scanner ?? defaultScanner,
    mode: resolveMode(input.descriptor, input.correctionForEpisode),
  };

  const outcomes: FactOutcome[] = schemaRejects.map((reject) => ({
    ordinal: reject.ordinal,
    action: "unknown",
    outcome: "rejected",
    rejection: "schema",
    detail: reject.detail,
  }));
  const accepted: ValidatedFact[] = [];
  const seenKeys = new Map<string, number>();

  facts.forEach((fact, index) => {
    const ordinal = ordinalOf(index);
    const result = validateFact(fact, ordinal, ctx);
    if (!result.ok) {
      outcomes.push(result.outcome);
      return;
    }
    // V9 — fold duplicates within the batch by semantic key (first occurrence wins).
    const first = seenKeys.get(result.fact.semanticKey);
    if (first !== undefined) {
      outcomes.push({
        ordinal,
        action: fact.action,
        outcome: "rejected",
        rejection: "duplicate_in_batch",
        detail: `same semantic key as fact ${first}`,
      });
      return;
    }
    seenKeys.set(result.fact.semanticKey, ordinal);
    accepted.push(result.fact);
  });

  outcomes.sort((a, b) => a.ordinal - b.ordinal);
  return { accepted, outcomes, suspect: false };
}

export type ValidateRawExtractionInput = Omit<ValidateExtractionInput, "output" | "factOrdinals" | "schemaRejects" | "rawFactCount"> & {
  raw: string | unknown;
};

/** Parse (V1) + validate in one call; non-JSON or an invalid top-level shape is a suspect run with nothing applied. */
export function validateRawExtraction(input: ValidateRawExtractionInput): ValidationResult & { output: ExtractionOutput | null } {
  const parsed = parseExtractionOutput(input.raw);
  if (!parsed.ok) {
    return { ...suspectResult(parsed.code === "not_json" ? "not_json" : "schema", []), output: null };
  }
  const { raw: _raw, ...rest } = input;
  const result = validateExtraction({
    ...rest,
    output: parsed.output,
    factOrdinals: parsed.factOrdinals,
    schemaRejects: parsed.invalidFacts,
    rawFactCount: parsed.rawFactCount,
  });
  return { ...result, output: parsed.output };
}
