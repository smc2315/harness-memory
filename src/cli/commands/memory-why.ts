/**
 * `hm memory:why --tool <name> --target <text> [--input <json>] [--session <key>] [--permission-mode <m>]`
 * (spec §11): runs the hooks' own before_tool decision (`decideBeforeTool`, §6.2 steps 5–9) over the snapshot
 * the hooks read and prints what would fire, what was suppressed and why (signature_mismatch, already_fired, recently_fired,
 * signature_required, scope_mismatch, type_balance_limit, budget_limit …), the policy rules and the host decision.
 * Without a snapshot file the same data is built from the database (read-only) and marked as such.
 * `hm memory:why --prompt <text> [--session <key>]` (no `--target` / `--input` / `--permission-mode`: those describe a
 * tool call and are a usage error here) runs the hooks' own before_model activation (`activateBeforeModel`)
 * over active.v1.json / lexical.v1.json / recall.v1.json with the dense leg off and prints the injected items with their
 * matched query terms, the near misses, every suppression by kind, the prompt's path tokens and content stems, and a note
 * when the snapshot predates the database; a missing or unreadable lexical.v1.json is built from the database like
 * active.v1.json above and reported as `lexical from database`.
 */

import { existsSync } from "node:fs";

import { activateBeforeModel, type BeforeModelDiagnostics, type BeforeModelDiagnosticSource, type BeforeModelSuppression, type BeforeModelSuppressionKind } from "../../activation/before-model";
import { decideBeforeTool, type BeforeToolDecision } from "../../activation/before-tool";
import { LEXICAL_TOKENIZER_ID, lexicalQueryTerms } from "../../activation/lexical-snapshot";
import { readRecallSnapshot } from "../../activation/recall";
import { compileSnapshotRegexes, isSnapshotStale, lexicalSearcherFromIndex, readActiveSnapshot, readLexicalSnapshot, type LexicalSearcher, type LoadedSnapshot } from "../../activation/snapshot-reader";
import { canonicalizeHostTool, extractScopeRefs, pickTarget, type PickedTarget } from "../../activation/tool-vocabulary";
import { EXIT_CODES } from "../../core/errors";
import { pathKey } from "../../core/paths";
import { buildPathContext, resolveWorkspace } from "../../core/workspace";
import { LEDGER_LIMITS } from "../../core/ledger-types";
import { toolFamily, type Authority, type CanonicalTool, type MemoryType, type ShellDialect } from "../../core/vocabulary";
import { readSessionState } from "../../adapters/session-state";
import { buildSnapshotData, createLexicalIndex } from "../../db/snapshot";
import { deriveTailState, readLedgerTailLines, type TailState } from "../../dream/ledger";
import type { CommandContext } from "../context";
import { flagString, type OptionSpecs } from "../lib/args";
import { guard, usageError } from "../lib/cli-error";
import { readDb } from "../lib/db-access";
import { shortId } from "../lib/lookup";
import { clip } from "../lib/memory-render";
import { resolveSessionRef } from "../lib/session-ref";

export const memoryWhyOptions: OptionSpecs = {
  tool: { type: "string", description: "Host tool name (Bash, Edit, Write, WebFetch, mcp__server__tool …) or canonical (bash, edit, …)", placeholder: "<name>" },
  prompt: { type: "string", description: "Prompt text: explain the before_model (UserPromptSubmit) injection instead of a tool call", placeholder: "<text>" },
  target: { type: "string", description: "Command text, file path or URL the tool would receive", placeholder: "<text>" },
  input: { type: "string", description: "Raw tool_input JSON instead of --target", placeholder: "<json>" },
  session: { type: "string", description: "Session key: derive fired keys / last scope ref from its ledger tail", placeholder: "<key>" },
  "permission-mode": { type: "string", description: "Claude Code permission_mode (default | bypassPermissions | dontAsk …)", placeholder: "<m>" },
};

export interface MemoryWhyReport {
  tool: { host_name: string; canonical: CanonicalTool; dialect: ShellDialect | null };
  target: PickedTarget;
  tail: { session: string | null; fired_keys: string[]; last_scope_ref: string | null };
  snapshot: { source: "file" | "database"; built_at: string; db_generation: number; memories: number; rules: number };
  decision: BeforeToolDecision;
}

export interface MemoryWhyPromptReport {
  prompt: string;
  path_tokens: string[];
  content_stems: string[];
  gates: { min_score: number; min_term_matches: number };
  tail: { session: string | null; last_scope_ref: string | null };
  snapshot: { source: "file" | "database"; built_at: string; db_generation: number; memories: number; stale: boolean };
  lexical: { source: "file" | "database"; documents: number };
  activated: Array<{ id: string; type: MemoryType; authority: Authority; summary: string; source: BeforeModelDiagnosticSource; score: number; lexical_raw: number | null; lexical_norm: number | null; query_terms: string[] }>;
  near_misses: BeforeModelDiagnostics["near_misses"];
  suppressed: BeforeModelSuppression[];
  suppressed_by_kind: Array<{ kind: BeforeModelSuppressionKind; count: number; ids: string[] }>;
  recall: string[];
  text: string | null;
}

const KIND_ORDER: readonly BeforeModelSuppressionKind[] = ["status_inactive", "ttl_expired", "trigger_mismatch", "host_loaded", "scope_mismatch", "retrieval_miss", "low_coverage", "budget_limit"];
/** Kinds whose rows are worth naming one by one; the rest are counts (trigger_mismatch would list every before_tool-only row). */
const ID_LISTED_KINDS: ReadonlySet<BeforeModelSuppressionKind> = new Set(["retrieval_miss", "low_coverage", "scope_mismatch"]);

export function synthesizeToolInput(canonical: CanonicalTool, target: string | null): Record<string, unknown> {
  if (target === null) return {};
  switch (toolFamily(canonical)) {
    case "bash":
      return { command: target };
    case "edit":
    case "write":
    case "read":
    case "grep":
    case "glob":
      return { file_path: target };
    case "fetch":
      return { url: target };
    default: {
      try {
        const parsed: unknown = JSON.parse(target);
        if (typeof parsed === "object" && parsed !== null) return parsed as Record<string, unknown>;
      } catch {
        // plain text below
      }
      return { input: target };
    }
  }
}

async function loadSnapshotForWhy(ctx: CommandContext, now: string): Promise<{ loaded: LoadedSnapshot; source: "file" | "database" }> {
  const fromFile = existsSync(ctx.paths.snapshotActive) ? readActiveSnapshot(ctx.paths, { checkStale: false, spawnWorker: null }) : null;
  if (fromFile !== null) return { loaded: fromFile, source: "file" };
  const data = await readDb(ctx, (db) => buildSnapshotData(db, ctx.paths, { now, config: ctx.config }));
  const loaded: LoadedSnapshot = {
    snapshot: data.active,
    compiled: compileSnapshotRegexes(data.active.memories),
    stale: false,
    byId: new Map(data.active.memories.map((memory) => [memory.id, memory])),
  };
  return { loaded, source: "database" };
}

/** `lexical.v1.json`, or the same index built in memory from the database when the file is missing or unreadable (readLexicalSnapshot returns null for both). */
async function loadLexicalForWhy(ctx: CommandContext, now: string): Promise<{ lexical: LexicalSearcher; source: "file" | "database" }> {
  const fromFile = await readLexicalSnapshot(ctx.paths);
  if (fromFile !== null) return { lexical: fromFile, source: "file" };
  const data = await readDb(ctx, (db) => buildSnapshotData(db, ctx.paths, { now, config: ctx.config }));
  const index = createLexicalIndex();
  index.addAll(data.lexicalDocuments);
  return { lexical: lexicalSearcherFromIndex(index, { dbGeneration: data.active.db_generation, recentSummaries: data.recentSummaries, tokenizer: LEXICAL_TOKENIZER_ID }), source: "database" };
}

function tailStateFor(ctx: CommandContext, sessionRef: string | null): { tail: Pick<TailState, "firedKeys" | "lastScopeRef" | "recentFires">; session: string | null } {
  if (sessionRef === null) return { tail: { firedKeys: new Set<string>(), lastScopeRef: null, recentFires: new Map<string, string>() }, session: null };
  const session = resolveSessionRef(ctx.paths, sessionRef, { cwd: ctx.cwd });
  const state = readSessionState(session.statePath);
  const parsed = readLedgerTailLines(session.ledgerPath, LEDGER_LIMITS.tail_read_bytes);
  const tail = deriveTailState(parsed.lines, { turnStartOffset: state?.turn_start_offset ?? 0, agentId: null });
  return { tail, session: `${session.host}-${session.key}` };
}

export function renderWhyReport(report: MemoryWhyReport): string[] {
  const d = report.decision;
  const lines = [
    `tool ${report.tool.canonical}${report.tool.dialect === null ? "" : ` (${report.tool.dialect})`} ← ${report.tool.host_name}; target kind ${report.target.kind}: ${report.target.target === null ? "(none)" : clip(report.target.target, 100)}`,
    `scope refs [${report.target.scopeRefs.join(", ")}]${report.target.programToken === null ? "" : `; program ${report.target.programToken}`}${report.tail.session === null ? "" : `; session ${report.tail.session} fired ${String(report.tail.fired_keys.length)} key(s), last scope ref ${report.tail.last_scope_ref ?? "-"}`}`,
    `snapshot from ${report.snapshot.source} (gen ${String(report.snapshot.db_generation)}, ${String(report.snapshot.memories)} active rows, ${String(report.snapshot.rules)} rules)`,
    `decision: ${d.decision}${d.enforcement === null ? "" : ` (${d.enforcement}${d.downgraded ? ", downgraded from confirm" : ""})`} delivery ${d.delivery}`,
  ];
  if (d.reason !== null) lines.push(`  reason: ${clip(d.reason, 300)}`);
  lines.push(`activated (${String(d.activated.length)}):`);
  for (const item of d.activated) {
    lines.push(`  ${shortId(item.id)} ${item.type} ${item.enforcement} ${item.authority}${item.signatureMatched ? " signature" : ` ${item.source}`} score ${item.score.toFixed(2)}  ${clip(item.summary, 90)}`);
  }
  if (d.activated.length === 0) lines.push("  none");
  if (d.rules.length > 0) {
    lines.push(`rules (${String(d.rules.length)}):`);
    for (const rule of d.rules) lines.push(`  ${rule.ruleCode} ${rule.enforcement} ${clip(rule.message, 90)}`);
  }
  lines.push(`suppressed (${String(d.suppressed.length)}):`);
  for (const entry of d.suppressed) lines.push(`  ${shortId(entry.id)} ${entry.kind}: ${clip(entry.reason, 110)}`);
  if (d.suppressed.length === 0) lines.push("  none");
  if (d.additionalContext !== null) {
    lines.push("additionalContext:");
    for (const line of d.additionalContext.split("\n")) lines.push(`  ${line}`);
  }
  if (d.systemMessage !== null) lines.push(`systemMessage: ${d.systemMessage}`);
  return lines;
}

export function renderWhyPromptReport(report: MemoryWhyPromptReport): string[] {
  const lines = [
    `prompt: ${clip(report.prompt, 120)}`,
    `path tokens [${report.path_tokens.join(", ")}]; content stems [${report.content_stems.join(", ")}]${report.tail.session === null ? "" : `; session ${report.tail.session}, last scope ref ${report.tail.last_scope_ref ?? "-"}`}`,
    `snapshot from ${report.snapshot.source} (gen ${String(report.snapshot.db_generation)}, ${String(report.snapshot.memories)} active rows); lexical from ${report.lexical.source} (${String(report.lexical.documents)} documents); gates min_score ${String(report.gates.min_score)}, min_term_matches ${String(report.gates.min_term_matches)}`,
  ];
  if (report.snapshot.stale) lines.push("snapshot predates the database (the hooks request a reindex on their next run; hm snapshot:rebuild refreshes it now)");
  lines.push(`activated (${String(report.activated.length)}):`);
  for (const item of report.activated) {
    lines.push(`  ${shortId(item.id)} ${item.type} ${item.authority} ${item.source} score ${item.score.toFixed(2)}${item.lexical_norm === null ? "" : ` lexical ${item.lexical_norm.toFixed(2)}`} terms [${item.query_terms.join(", ")}]  ${clip(item.summary, 80)}`);
  }
  if (report.activated.length === 0) lines.push("  none");
  lines.push(`near misses (${String(report.near_misses.length)}):`);
  for (const miss of report.near_misses) lines.push(`  ${shortId(miss.id)} ${miss.kind} lexical ${miss.lexical_norm === null ? "-" : miss.lexical_norm.toFixed(2)} terms [${miss.query_terms.join(", ")}]`);
  if (report.near_misses.length === 0) lines.push("  none");
  lines.push(`suppressed (${String(report.suppressed.length)}):`);
  for (const group of report.suppressed_by_kind) lines.push(`  ${group.kind} (${String(group.count)})${group.ids.length === 0 ? "" : `: ${group.ids.map(shortId).join(", ")}`}`);
  if (report.suppressed.length === 0) lines.push("  none");
  if (report.recall.length > 0) lines.push(`recall: ${report.recall.join(", ")}`);
  if (report.text !== null) {
    lines.push("additionalContext:");
    for (const line of report.text.split("\n")) lines.push(`  ${line}`);
  }
  return lines;
}

/** `--prompt`: the hook's own `activateBeforeModel` over the snapshot files (dense null, no reindex request), explained. */
async function runPromptWhy(ctx: CommandContext, promptText: string): Promise<number> {
  const now = ctx.clock();
  const { loaded, source } = await loadSnapshotForWhy(ctx, now);
  const stale = source === "file" && isSnapshotStale(loaded.snapshot, ctx.paths);
  const lexical = await loadLexicalForWhy(ctx, now);
  const recall = ctx.config.recall.enabled ? await readRecallSnapshot(ctx.paths) : null;
  const { tail, session } = tailStateFor(ctx, flagString(ctx.args, "session"));
  const result = await activateBeforeModel({ loaded, lexical: lexical.lexical, dense: null, prompt: promptText, lastScopeRef: tail.lastScopeRef, host: "claude-code", config: ctx.config, now, recall, sessionKey: null });
  const diagnosticById = new Map(result.diagnostics.activated.map((entry) => [entry.id, entry]));
  const report: MemoryWhyPromptReport = {
    prompt: promptText,
    path_tokens: extractScopeRefs(promptText),
    content_stems: lexicalQueryTerms(promptText),
    gates: { min_score: ctx.config.before_model.min_score, min_term_matches: ctx.config.before_model.min_term_matches },
    tail: { session, last_scope_ref: tail.lastScopeRef },
    snapshot: { source, built_at: loaded.snapshot.built_at, db_generation: loaded.snapshot.db_generation, memories: loaded.snapshot.memories.length, stale },
    lexical: { source: lexical.source, documents: lexical.lexical.documentCount },
    activated: result.items.map((item) => {
      // activateBeforeModel builds diagnostics.activated from the same budget.included it returns as items, so a missing
      // entry is an invariant breach: surfaced (guard → internal error) rather than labelled `lexical`.
      const diagnostic = diagnosticById.get(item.id);
      if (diagnostic === undefined) throw new Error(`before_model diagnostics carry no entry for activated item ${item.id}`);
      return { id: item.id, type: item.type, authority: item.authority, summary: item.summary, source: diagnostic.source, score: item.score, lexical_raw: diagnostic.lexical_raw, lexical_norm: diagnostic.lexical_norm, query_terms: diagnostic.query_terms };
    }),
    near_misses: result.diagnostics.near_misses,
    suppressed: result.suppressed,
    suppressed_by_kind: KIND_ORDER.map((kind) => {
      const rows = result.suppressed.filter((entry) => entry.kind === kind);
      return { kind, count: rows.length, ids: ID_LISTED_KINDS.has(kind) ? rows.map((entry) => entry.id) : [] };
    }).filter((group) => group.count > 0),
    recall: result.recall.map((item) => item.id),
    text: result.text,
  };
  ctx.out.result(report, renderWhyPromptReport);
  return EXIT_CODES.ok;
}

export async function runMemoryWhy(ctx: CommandContext): Promise<number> {
  return guard(ctx, async () => {
    const toolName = flagString(ctx.args, "tool");
    const promptText = flagString(ctx.args, "prompt");
    if (toolName !== null && promptText !== null) throw usageError("--tool and --prompt are mutually exclusive", "explain a tool call with --tool/--target, or a prompt with --prompt");
    if (promptText !== null) {
      const toolOnly = ["target", "input", "permission-mode"].filter((flag) => flagString(ctx.args, flag) !== null);
      if (toolOnly.length > 0) throw usageError(`--prompt takes no ${toolOnly.map((flag) => `--${flag}`).join(", ")}`, "those flags describe a tool call: use them with --tool");
      if (promptText.trim().length === 0) throw usageError("--prompt needs text");
      return runPromptWhy(ctx, promptText);
    }
    if (toolName === null) throw usageError("--tool or --prompt is required", "examples: hm memory:why --tool Bash --target \"npm test\"; hm memory:why --prompt \"do we need a readme?\"");
    const target = flagString(ctx.args, "target");
    const inputRaw = flagString(ctx.args, "input");
    if (target === null && inputRaw === null) throw usageError("--target or --input is required");

    const { canonical, shellDialect } = canonicalizeHostTool("claude-code", toolName);
    let toolInput: Record<string, unknown>;
    if (inputRaw !== null) {
      try {
        const parsed: unknown = JSON.parse(inputRaw);
        if (typeof parsed !== "object" || parsed === null) throw new Error("not an object");
        toolInput = parsed as Record<string, unknown>;
      } catch (error) {
        throw usageError(`--input is not a JSON object: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else {
      toolInput = synthesizeToolInput(canonical, target);
    }
    // A path in any checkout of the store's repository is evaluated as the main checkout's (§2.3); no worktree cache (D8).
    // A literal --root / --db names the store: its own workspace gives the checkouts, as in `hm doctor` (the cwd may be anywhere).
    const ws = ctx.literalRoot ? resolveWorkspace(ctx.paths.root) : resolveWorkspace(ctx.cwd);
    const root = ws.store !== null && pathKey(ws.store) === pathKey(ctx.paths.root) ? buildPathContext(ctx.paths.root, ws) : ctx.paths.root;
    const picked = pickTarget(canonical, toolInput, { dialect: shellDialect, root });
    const now = ctx.clock();
    const { loaded, source } = await loadSnapshotForWhy(ctx, now);
    const { tail, session } = tailStateFor(ctx, flagString(ctx.args, "session"));
    const decision = decideBeforeTool({
      loaded,
      tailState: tail,
      input: { canonical, dialect: shellDialect, targetKind: picked.kind, target: picked.target, scopeRefs: picked.scopeRefs, permissionMode: flagString(ctx.args, "permission-mode") },
      config: ctx.config,
      now,
    });
    const report: MemoryWhyReport = {
      tool: { host_name: toolName, canonical, dialect: shellDialect },
      target: picked,
      tail: { session, fired_keys: [...tail.firedKeys], last_scope_ref: tail.lastScopeRef },
      snapshot: { source, built_at: loaded.snapshot.built_at, db_generation: loaded.snapshot.db_generation, memories: loaded.snapshot.memories.length, rules: loaded.snapshot.rules.length },
      decision,
    };
    ctx.out.result(report, renderWhyReport);
    return EXIT_CODES.ok;
  });
}
