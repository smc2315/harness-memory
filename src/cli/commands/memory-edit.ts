/**
 * `hm memory:edit <id> --signature <spec> [--scope <glob>] [--triggers <a,b>]` (0.6.0-rc.4 §1.3): narrows a stored
 * trigger signature of an ACTIVE row in one lock session — `<spec>` is the `[!]tool:target:kind:pattern` form of
 * `memory:add` with the same V5 / V10 checks — and makes the row human (§7.1 "any human edit"): TTL, needs_scope and the
 * old signature's precision / side-effect verdicts are cleared, relevant_tools is replaced by the new tool's families when
 * it excluded the new tool (kept otherwise). A candidate is promoted first, a stale row restored first; superseded /
 * rejected rows are not edited; a row whose effective triggers lack before_tool is refused (exit 2) with the `--triggers`
 * to pass.
 */

import { toolGlobFamilies } from "../../activation/tool-vocabulary";
import { EXIT_CODES } from "../../core/errors";
import { normalizeScopeGlob } from "../../core/ids";
import { LIFECYCLE_TRIGGERS, type LifecycleTrigger } from "../../core/vocabulary";
import type { MemoryRecord } from "../../memory/repository";
import type { CommandContext } from "../context";
import { flagString, type OptionSpecs } from "../lib/args";
import { guard, usageError } from "../lib/cli-error";
import { writeDb } from "../lib/db-access";
import { resolveMemory, shortId } from "../lib/lookup";
import { compileSignatureSpec, editMemorySignature } from "../lib/memory-actions";
import { formatSignature, memoryLine, memoryToJson, type MemoryJson } from "../lib/memory-render";
import { parseEnumList, requirePositional } from "../lib/options";

export const memoryEditOptions: OptionSpecs = {
  signature: { type: "string", description: "New trigger signature `[!]tool:target:kind:pattern` (same form and checks as memory:add)", placeholder: "<spec>" },
  scope: { type: "string", description: "New scope glob (default: unchanged)", placeholder: "<glob>" },
  triggers: { type: "string", description: `Comma list of lifecycle triggers (${LIFECYCLE_TRIGGERS.join(", ")}); default: unchanged`, placeholder: "<a,b>" },
};

export interface MemoryEditReport {
  before: MemoryJson;
  after: MemoryJson;
  signature_key: string;
}

/**
 * Four lines: signature before → after, authority before → after (TTL note), the row, and the `memory:why` check to run
 * next. The hinted `--tool` is the first canonical family of the signature's tool glob, which `memory:why` resolves on the
 * claude-code host (`canonicalizeHostTool` passes canonical names through). An `mcp` signature can only carry the bare
 * family (the colon spec has no room for `mcp:<server>/<tool>`), and `memory:why --tool mcp` resolves to `other`
 * (`isCanonicalTool('mcp')` is false), so its hint spells the hook-side name with placeholders — `mcp__<server>__<tool>`,
 * which canonicalizes to a concrete `mcp:<server>/<tool>` the family glob covers — and a fifth line says why (final review
 * CLI-1; passing an MCP signature to `memory:why` by family is carried to the rc.5 notes).
 */
export function renderEditReport(before: MemoryRecord, after: MemoryRecord): string[] {
  const tool = after.triggerSignature === null ? "*" : after.triggerSignature.tool;
  const families = toolGlobFamilies(tool);
  const mcpOnly = families.length === 1 && families[0] === "mcp";
  const family = mcpOnly ? "mcp__<server>__<tool>" : (families[0] ?? tool);
  const ttlCleared = before.ttlExpiresAt !== null && after.ttlExpiresAt === null;
  const lines = [
    `edit: ${shortId(after.id)} signature ${formatSignature(before.triggerSignature)} → ${formatSignature(after.triggerSignature)}`,
    `  authority ${before.authority} → ${after.authority}${ttlCleared ? " (ttl cleared)" : ""}`,
    `  ${memoryLine(after)}`,
    `  check: hm memory:why --tool ${family} --target "<the command, path or url the hook would see>"`,
  ];
  if (mcpOnly) lines.push("  note: MCP signatures cannot yet be passed to memory:why by family — substitute the server and tool the hook sees");
  return lines;
}

export async function runMemoryEdit(ctx: CommandContext): Promise<number> {
  return guard(ctx, async () => {
    const ref = requirePositional(ctx, 0, "id");
    const spec = flagString(ctx.args, "signature");
    if (spec === null) throw usageError("--signature is required", 'example: hm memory:edit <id> --signature "bash:command:regex:-X PUT .*merge_requests/[0-9]+/merge"');
    const { signature, compiled } = compileSignatureSpec(spec);
    const scopeRaw = flagString(ctx.args, "scope");
    const scopeGlob = scopeRaw === null ? undefined : normalizeScopeGlob(scopeRaw);
    const triggersRaw = flagString(ctx.args, "triggers");
    const lifecycleTriggers = triggersRaw === null ? undefined : parseEnumList<LifecycleTrigger>(triggersRaw, LIFECYCLE_TRIGGERS, "--triggers");
    if (lifecycleTriggers !== undefined && lifecycleTriggers.length === 0) throw usageError("--triggers must name at least one trigger");

    const { value } = await writeDb(ctx, { purpose: "memory:edit", kind: "memory:edit", subject: ref }, (db, write) => {
      const before = resolveMemory(db, ref);
      const after = editMemorySignature(db, before, { signature, compiled, scopeGlob, lifecycleTriggers }, write.now);
      return { before, after };
    });
    const report: MemoryEditReport = { before: memoryToJson(value.before), after: memoryToJson(value.after), signature_key: compiled.signature_key };
    ctx.out.result(report, () => renderEditReport(value.before, value.after));
    return EXIT_CODES.ok;
  });
}
