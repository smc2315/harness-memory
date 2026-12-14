/**
 * `hm memory:list --signature-unsupported` (0.6.0-rc.4 §6.2) asks of a stored row what V13 asks of a fresh fact —
 * does its signature match one of its own cited lines? The lines survive as `memory_provenance.excerpt`
 * (`reconcile.ts:676-680`); the evidence is rebuilt from them and judged by V13's own `signatureSupported`.
 * Report-only and lossy by construction: 240 characters of a summarized `tool_ok` command, 500 of a failure /
 * resolving line (`SUMMARY_LINE_CHARS`, `prompt.ts:48,154`; `PROVENANCE_EXCERPT_MAX_CHARS`).
 */

import { compileSignature } from "../../activation/signature";
import { extractScopeRefs, isPathToolFamily, pathTargetRef, toolGlobMatches } from "../../activation/tool-vocabulary";
import { SHELL_DIALECTS, toolFamily, type ProvenanceRelation, type ShellDialect, type TriggerSignature } from "../../core/vocabulary";
import type { ProvenanceRecord } from "../../db/repositories/provenance";
import { signatureSupported, type EvidenceToolLine, type SignatureEvidence } from "../../dream/extract/validate";

/** Relations whose excerpts are the row's own cited lines (`contradict` and `import` are not). */
export const AUDIT_RELATIONS: readonly ProvenanceRelation[] = ["origin", "reinforce"];

/** `e5 [tool_ok] bash(bash): <input_digest> → <output>` — the summarized tool_ok shape (prompt.ts:154, command clipped at 240). */
const SUMMARIZED_TOOL_LINE = /^e\d+ \[tool_ok\] (\S+?)(?:\(([a-z]+)\))?: (.*)$/;
/** `e7 [tool_fail] bash(bash) class=… sig=… input: <input_digest> error: …` and `e8 [tool_ok] bash(bash) resolves=… input: <input_digest> output_head: …` (prompt.ts:133-151, flattened by oneLine). */
const INPUT_TOOL_LINE = /^e\d+ \[(tool_fail|tool_ok)\] (\S+?)(?:\(([a-z]+)\))? .*? input: (.*)$/;
/** `e1 [prompt] correction=1 remember=0 <text>` (prompt.ts:130; `remember=` optional for excerpts written before the flag existed). */
const PROMPT_LINE = /^e\d+ \[prompt\] correction=([01])(?: remember=([01]))?(?: (.*))?$/;
/**
 * The first output field after the input; `(?: |$)` because an empty `error:` block flattens to a bare ` error:` at the end
 * of the line, `(?:^| )` because an empty input_digest flattens to `input: error: …` — a tail with no command before it.
 */
const OUTPUT_FIELD = /(?:^| )(?:error|output_head|output_tail):(?: |$)/;
/** The ` → <output>` tail of a summarized tool_ok; `(?:^| )` because an empty input_digest flattens to a bare `: → ok`. */
const OUTPUT_ARROW = /(?:^| )→ /;

export interface ExcerptMatchText {
  kind: "tool_ok" | "tool_fail" | "prompt";
  /** What the hook would have matched: the command / path / digest of a tool line, the text of a prompt line. */
  text: string;
  /** The ledger's canonical tool (`bash`, `edit`, `mcp:gitlab/merge`); null for a prompt line. */
  tool: string | null;
  dialect: ShellDialect | null;
  /** The prompt line's recorded flags; false on tool lines. */
  correction: boolean;
  remember: boolean;
}

function dialectOf(value: string | undefined): ShellDialect | null {
  return value !== undefined && (SHELL_DIALECTS as readonly string[]).includes(value) ? (value as ShellDialect) : null;
}

/** null for `fired` / `marker` / `assistant` excerpts and for any shape the renderer never wrote — not evidence. */
export function excerptMatchText(excerpt: string): ExcerptMatchText | null {
  const summarized = SUMMARIZED_TOOL_LINE.exec(excerpt);
  if (summarized !== null) {
    const rest = summarized[3]!;
    const arrow = rest.search(OUTPUT_ARROW);
    return { kind: "tool_ok", text: arrow === -1 ? rest : rest.slice(0, arrow), tool: summarized[1]!, dialect: dialectOf(summarized[2]), correction: false, remember: false };
  }
  const input = INPUT_TOOL_LINE.exec(excerpt);
  if (input !== null) {
    const rest = input[4]!;
    const cut = rest.search(OUTPUT_FIELD);
    return { kind: input[1] === "tool_fail" ? "tool_fail" : "tool_ok", text: cut === -1 ? rest : rest.slice(0, cut), tool: input[2]!, dialect: dialectOf(input[3]), correction: false, remember: false };
  }
  const prompt = PROMPT_LINE.exec(excerpt);
  if (prompt !== null) return { kind: "prompt", text: prompt[3] ?? "", tool: null, dialect: null, correction: prompt[1] === "1", remember: prompt[2] === "1" };
  return null;
}

export function citedExcerpts(rows: readonly Pick<ProvenanceRecord, "relation" | "excerpt">[]): string[] {
  return rows.filter((row) => AUDIT_RELATIONS.includes(row.relation)).map((row) => row.excerpt);
}

/** V13's evidence set rebuilt from the cited lines: every tool excerpt (empty commands dropped), the first prompt excerpt with its flags. */
export function excerptEvidence(excerpts: readonly string[]): SignatureEvidence {
  const toolLines: EvidenceToolLine[] = [];
  let promptText: string | null = null;
  let promptFlagged = false;
  for (const excerpt of excerpts) {
    const item = excerptMatchText(excerpt);
    if (item === null || item.text.trim().length === 0) continue;
    if (item.kind === "prompt") {
      if (promptText === null) {
        promptText = item.text;
        promptFlagged = item.correction || item.remember;
      }
      continue;
    }
    toolLines.push({ kind: item.kind, tool: item.tool ?? "", input_digest: item.text, scope_refs: excerptScopeRefs(item.tool ?? "", item.text), shell_dialect: item.dialect });
  }
  return { toolLines, promptText, promptFlagged };
}

/**
 * The refs the hook stored for the line: a path tool's digest is its one ref (§2.4), any other tool's are extracted.
 * A path tool called without a path (Grep, Glob) stored its JSON input as the digest and no ref: a JSON digest always
 * carries a colon, which `pathTargetRef` refuses, so the audit derives none either.
 */
function excerptScopeRefs(tool: string, text: string): string[] {
  if (!isPathToolFamily(toolFamily(tool))) return extractScopeRefs(text);
  const ref = pathTargetRef(text);
  return ref === null ? [] : [ref];
}

export type SignatureAudit = "unsupported" | "supported" | "no_signature" | "no_evidence";

/**
 * `no_signature`: null, negated (it fires on absence) or no longer compiling (fix_signature territory). `no_evidence`: no tool
 * line and no prompt among the excerpts (manual rows; rows cited only by fired / marker / assistant lines). Otherwise V13's
 * predicate over the rebuilt evidence; tool lines of a tool the signature's glob does not cover are withheld from it, as the
 * hook withholds the signature from such calls (before-tool.ts:137) — they still count as evidence.
 */
export function auditSignature(signature: TriggerSignature | null, excerpts: readonly string[]): SignatureAudit {
  if (signature === null) return "no_signature";
  const compiled = compileSignature(signature);
  if (!compiled.ok || compiled.compiled.negate) return "no_signature";
  const evidence = excerptEvidence(excerpts);
  if (evidence.toolLines.length === 0 && evidence.promptText === null) return "no_evidence";
  const covered = { ...evidence, toolLines: evidence.toolLines.filter((line) => toolGlobMatches(compiled.compiled.tool, line.tool)) };
  return signatureSupported(compiled.compiled, covered) ? "supported" : "unsupported";
}
