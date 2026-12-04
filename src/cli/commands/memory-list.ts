/**
 * `hm memory:list [--status <s>] [--type <t>] [--authority <a>] [--source <k>] [--scope <glob>] [--unconfirmed] [--contested] [--never-fired] [--signature-unsupported] [--limit <n>]`
 * (spec §11). Live rows (candidate/active/stale) by default; `--status all` shows every status. Text mode is a
 * table, `--json` the records without embeddings. 0.6.0-rc.4 §6.2 / §6.3: `--never-fired` is a SQL filter
 * (`ListMemoriesInput.neverFired`); `--signature-unsupported` asks V13's predicate of each row over its provenance
 * excerpts (`src/cli/lib/signature-audit.ts`) — CLI-side, report-only, `--limit` bounds the rows listed, rows
 * without an evidence excerpt skipped and counted.
 */

import { EXIT_CODES } from "../../core/errors";
import {
  AUTHORITIES,
  LIVE_STATUSES,
  MEMORY_STATUSES,
  MEMORY_TYPES,
  SOURCE_KINDS,
  type Authority,
  type MemoryStatus,
  type MemoryType,
  type SourceKind,
} from "../../core/vocabulary";
import { ProvenanceRepository } from "../../db/repositories/provenance";
import { MemoryRepository, type ListMemoriesInput, type MemoryRecord } from "../../memory/repository";
import type { CommandContext } from "../context";
import { flagBoolean, flagNumber, flagString, type OptionSpecs } from "../lib/args";
import { guard, usageError } from "../lib/cli-error";
import { readDb } from "../lib/db-access";
import { memoryToJson, renderMemoryTable, type MemoryJson } from "../lib/memory-render";
import { parseEnumList, splitList } from "../lib/options";
import { pluralize } from "../lib/output";
import { auditSignature, citedExcerpts } from "../lib/signature-audit";

export const memoryListOptions: OptionSpecs = {
  status: { type: "string", description: "Comma list of statuses (default: candidate,active,stale; `all` for every status)", placeholder: "<s>" },
  type: { type: "string", description: "Comma list of memory types", placeholder: "<t>" },
  authority: { type: "string", description: "human | auto", placeholder: "<a>" },
  source: { type: "string", description: "Comma list of source kinds (manual, import, extraction, legacy)", placeholder: "<k>" },
  scope: { type: "string", description: "Exact scope_glob match", placeholder: "<glob>" },
  unconfirmed: { type: "boolean", description: "Only unconfirmed imports (import_unconfirmed = 1)" },
  contested: { type: "boolean", description: "Only rows with an open contradicting proposal" },
  "never-fired": { type: "boolean", description: "Only rows with a before_tool trigger that never fired (fire_count = 0)" },
  "signature-unsupported": { type: "boolean", description: "Only rows whose stored signature matches none of their own cited lines (provenance excerpts); report-only" },
  limit: { type: "number", description: "Maximum rows (default 200)", placeholder: "<n>" },
};

export const MEMORY_LIST_DEFAULT_LIMIT = 200;

export interface MemoryListReport {
  filter: ListMemoriesInput;
  total: number;
  signature_unsupported: boolean;
  /** Rows with a judgeable signature but no evidence excerpt (manual rows); 0 unless --signature-unsupported. */
  skipped_without_evidence: number;
  memories: MemoryJson[];
}

export function parseMemoryListFilter(ctx: CommandContext): ListMemoriesInput {
  const statusRaw = flagString(ctx.args, "status");
  let status: MemoryStatus[] | undefined;
  if (statusRaw === null) status = [...LIVE_STATUSES];
  else if (splitList(statusRaw).some((part) => part === "all")) status = undefined;
  else status = parseEnumList<MemoryStatus>(statusRaw, MEMORY_STATUSES, "--status");

  const limit = flagNumber(ctx.args, "limit");
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) throw usageError("--limit must be a positive integer");

  const filter: ListMemoriesInput = {
    ...(status === undefined ? {} : { status }),
    limit: limit ?? MEMORY_LIST_DEFAULT_LIMIT,
  };
  const types = parseEnumList<MemoryType>(flagString(ctx.args, "type"), MEMORY_TYPES, "--type");
  if (types.length > 0) filter.type = types;
  const authorities = parseEnumList<Authority>(flagString(ctx.args, "authority"), AUTHORITIES, "--authority");
  if (authorities.length > 0) filter.authority = authorities;
  const sources = parseEnumList<SourceKind>(flagString(ctx.args, "source"), SOURCE_KINDS, "--source");
  if (sources.length > 0) filter.sourceKind = sources;
  const scope = flagString(ctx.args, "scope");
  if (scope !== null) filter.scopeGlob = scope;
  if (flagBoolean(ctx.args, "unconfirmed")) filter.importUnconfirmed = 1;
  if (flagBoolean(ctx.args, "contested")) filter.contested = 1;
  if (flagBoolean(ctx.args, "never-fired")) filter.neverFired = true;
  return filter;
}

export async function runMemoryList(ctx: CommandContext): Promise<number> {
  return guard(ctx, async () => {
    const filter = parseMemoryListFilter(ctx);
    const signatureUnsupported = flagBoolean(ctx.args, "signature-unsupported");
    let skippedWithoutEvidence = 0;
    const memories = await readDb(ctx, (db) => {
      const repository = new MemoryRepository(db);
      if (!signatureUnsupported) return repository.list(filter);
      const provenance = new ProvenanceRepository(db);
      const { limit, ...unbounded } = filter;
      const listed: MemoryRecord[] = [];
      for (const memory of repository.list(unbounded)) {
        const verdict = auditSignature(memory.triggerSignature, citedExcerpts(provenance.listForMemory(memory.id)));
        if (verdict === "unsupported") listed.push(memory);
        else if (verdict === "no_evidence") skippedWithoutEvidence += 1;
      }
      return listed.slice(0, limit ?? MEMORY_LIST_DEFAULT_LIMIT);
    });
    const report: MemoryListReport = { filter, total: memories.length, signature_unsupported: signatureUnsupported, skipped_without_evidence: skippedWithoutEvidence, memories: memories.map(memoryToJson) };
    ctx.out.result(report, () => {
      const lines = renderMemoryTable(memories);
      if (memories.length >= (filter.limit ?? MEMORY_LIST_DEFAULT_LIMIT)) lines.push(`(showing the first ${String(memories.length)}; raise --limit for more)`);
      if (signatureUnsupported) lines.push(`skipped ${pluralize(skippedWithoutEvidence, "row")} without an evidence excerpt`);
      return lines;
    });
    return EXIT_CODES.ok;
  });
}
