/**
 * Deterministic identifiers and normalization shared by writers and tests (spec §3.4, §4.1, §5.7).
 */

import { createHash } from "node:crypto";

import { EXTRACTOR_VERSION } from "./extraction-types";
import { GLOBAL_SCOPE, isGlobalScope } from "./vocabulary";

function formatUuidFromBytes(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

/**
 * sha256(seed) folded into a version-5-shaped UUID. Defined here (not in src/memory/utils.ts, which re-exports it)
 * since 0.6.0-rc.4 so the hook bundle's episode ids reach no src/memory module.
 */
export function createDeterministicId(seed: string): string {
  const digest = createHash("sha256").update(seed, "utf8").digest();
  const bytes = Uint8Array.from(digest.subarray(0, 16));

  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  return formatUuidFromBytes(bytes);
}

/** Same segment re-closed → same id; a later segment of the same turn → a different episode. */
export function episodeId(host: string, sessionId: string, turnKey: string, segment: number): string {
  return createDeterministicId(`episode:${host}:${sessionId}:${turnKey}:${segment}`);
}

/** Excludes the prompt hash on purpose: the prompt embeds existing memories that change between retries. */
export function extractionRunId(episode: string, extractorVersion: string = EXTRACTOR_VERSION): string {
  return createDeterministicId(`run:${episode}:${extractorVersion}`);
}

/** NFKC, lower-case, whitespace-collapsed, trailing punctuation removed. */
export function normalizeSummary(summary: string): string {
  return summary
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[\s.。!?…,;:]+$/g, "")
    .trim();
}

/** Forward slashes, no leading dot-slash, no trailing slash; every global spelling becomes GLOBAL_SCOPE. */
export function normalizeScopeGlob(scopeGlob: string): string {
  let value = scopeGlob.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (value === "" || isGlobalScope(value)) value = GLOBAL_SCOPE;
  return value;
}

/** sha256(type|scope_glob|signature_key|normalize(summary)) — the live-uniqueness key of a fact. */
export function semanticKey(type: string, scopeGlob: string, signatureKey: string, summary: string): string {
  return createHash("sha256")
    .update(`${type}|${normalizeScopeGlob(scopeGlob)}|${signatureKey}|${normalizeSummary(summary)}`, "utf8")
    .digest("hex");
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Short digest for ledger lines (command / path / url), capped in characters, never the full input. */
export function digestText(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= maxChars ? flat : `${flat.slice(0, maxChars - 1)}…`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
