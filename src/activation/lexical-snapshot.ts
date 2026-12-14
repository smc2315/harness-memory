/**
 * MiniSearch options shared by the snapshot builder (`src/db/snapshot.ts`, worker) and the hooks
 * that load `snapshot/lexical.v1.json` (`prompt`, `session-start`). The two sides MUST use the same
 * tokenizer and field list: MiniSearch serializes the posting lists, not the options.
 * Query-side hygiene (stop words, prefix floors) lives in `searchOptions` so posting lists and the stamp are unchanged.
 *
 * No runtime import of `minisearch` here (hooks load it lazily); only its types are referenced.
 */

import type { Options } from "minisearch";

import type { SnapshotMemory } from "../core/snapshot-types";

export const LEXICAL_SNAPSHOT_FIELDS = ["summary", "details", "aliases"] as const;

/** Stamp written into `lexical.v1.json#tokenizer` by builders that index with `lexicalSnapshotOptions()`. */
export const LEXICAL_TOKENIZER_ID = "code-aware-hangul.v1";

export interface LexicalSnapshotDocument {
  id: string;
  summary: string;
  details: string;
  /** Extractor-provided aliases joined by a single space. */
  aliases: string;
}

/**
 * Splits text on whitespace/punctuation, then further splits camelCase, snake_case and kebab-case
 * tokens into individual lower-cased words (`getUserName` → `get user name`).
 */
export function codeAwareTokenize(text: string): string[] {
  return text
    .split(/[\s\p{P}]+/u)
    .flatMap((word) => {
      const expanded = word
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");

      return expanded.split(/[_\-\s]+/);
    })
    .filter((token) => token.length > 0)
    .map((token) => token.toLowerCase());
}

const HANGUL_TOKEN = /^[ㄱ-ㆎ가-힣]+$/;
/** Longest particles first so `에서` wins over `에`. */
const HANGUL_PARTICLES = [
  "입니다",
  "합니다",
  "에서는",
  "으로는",
  "에서",
  "으로",
  "에게",
  "부터",
  "까지",
  "처럼",
  "보다",
  "하고",
  "해서",
  "하면",
  "이다",
  "은",
  "는",
  "이",
  "가",
  "을",
  "를",
  "의",
  "에",
  "로",
  "와",
  "과",
  "도",
  "만",
];
const HANGUL_MIN_STEM = 2;
const HANGUL_MAX_STRIPS = 2;

/** Strips up to two trailing Korean particles while the stem keeps at least two syllables (`테스트를` → `테스트`). */
export function stripHangulParticles(token: string): string {
  if (!HANGUL_TOKEN.test(token)) return token;
  let stem = token;
  for (let round = 0; round < HANGUL_MAX_STRIPS; round += 1) {
    const particle = HANGUL_PARTICLES.find(
      (candidate) => stem.length - candidate.length >= HANGUL_MIN_STEM && stem.endsWith(candidate)
    );
    if (particle === undefined) break;
    stem = stem.slice(0, stem.length - particle.length);
  }
  return stem;
}

/**
 * Snapshot tokenizer: code-aware splitting plus Korean particle stripping. Hangul tokens emit the
 * stem and (when different) the original form so `어린이` and `어린이를` land on the same terms.
 */
export function snapshotTokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const token of codeAwareTokenize(text)) {
    const stem = stripHangulParticles(token);
    tokens.push(stem);
    if (stem !== token) tokens.push(token);
  }
  return tokens;
}

/**
 * Query-side stop words shared by the memory index and the recall index (rc.4 §3.1): English function words and
 * Korean function words / request fillers. Applied through `searchOptions.processTerm` only — posting lists and the
 * tokenizer stamp are untouched, so existing `lexical.v1.json` files stay valid. `하지` is the stem the particle
 * stripper leaves of `하지만`; the set is checked against stems and original forms alike.
 */
export const LEXICAL_STOP_WORDS: ReadonlySet<string> = new Set([
  "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "at", "for", "with", "from", "by", "as", "into", "about", "over",
  "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did", "done", "have", "has", "had", "can", "could",
  "should", "would", "will", "shall", "may", "might", "must", "not", "no", "yes", "if", "then", "than", "so", "too", "very",
  "it", "its", "this", "that", "these", "those", "there", "here", "we", "us", "our", "i", "me", "my", "you", "your", "he", "she",
  "they", "them", "their", "what", "which", "who", "whom", "how", "why", "when", "where", "again", "last", "time", "please",
  "let", "lets", "just", "also", "still", "now", "up", "out", "all", "any", "some", "more",
  // Korean function words and request fillers (design §3.1) + the stem of 하지만
  "그", "이", "저", "것", "수", "등", "및", "또는", "그리고", "하지만", "하지", "좀", "다시", "지금", "뭐", "어떻게", "왜", "언제", "어디",
  "해줘", "해주세요", "주세요", "있다", "없다", "하다", "되다",
  // The common inflected forms of the one-syllable function words (§3.1 amended, final review HOOK-5): the particle
  // stripper never reduces them (the stem would be one syllable), so they are listed as they occur. `수도` is left out:
  // it is the content noun (capital city, water supply) at least as often as `수 + 도` (final fix-up RR-4).
  "것을", "것이", "것은", "것도", "것과", "것에", "것만", "수가", "수는", "수를", "등을", "등의", "등은", "등이", "등과", "등에",
  "저는", "저도", "저의", "저를", "저희", "제가", "제", "이는", "이가", "이를", "이도", "그는", "그가", "그를", "그도", "그의",
]);
/** Prefix expansion only for Latin terms this long (`do → docs`, `pub → publish` must not count as hits). */
export const LEXICAL_PREFIX_MIN_CHARS = 4;
/** Prefix expansion only for Hangul terms this long in syllables (`어린 → 어린왕자`, `고양 → 고양시` must not). */
export const LEXICAL_PREFIX_MIN_HANGUL = 3;

/**
 * Query-side `processTerm`: lower-cases (as MiniSearch's default does), drops stop words and Latin terms under 2 chars;
 * Hangul of any length stays. The stop set is tested against the term and its particle-stripped stem alike (§3.1): the
 * tokenizer emits stem + original for an inflected Hangul word, so `지금은` must go with `지금` or the original form would
 * survive as a live query term while `lexicalQueryTerms` drops it (final review HOOK-1). A content word loses nothing —
 * its stem is emitted as its own term.
 */
export function lexicalProcessQueryTerm(term: string): string | null {
  const lowered = term.toLowerCase();
  if (LEXICAL_STOP_WORDS.has(lowered) || LEXICAL_STOP_WORDS.has(stripHangulParticles(lowered))) return null;
  if (!HANGUL_TOKEN.test(lowered) && lowered.length < 2) return null;
  return lowered;
}

/** Query-side `prefix` predicate: Hangul ≥ 3 syllables, otherwise ≥ 4 chars. Exact matches are unaffected. */
export function lexicalPrefix(term: string): boolean {
  return HANGUL_TOKEN.test(term) ? term.length >= LEXICAL_PREFIX_MIN_HANGUL : term.length >= LEXICAL_PREFIX_MIN_CHARS;
}

/**
 * Distinct content stems of a prompt, in first-seen order: every token folds onto its particle-stripped stem (one pass,
 * exactly the first term `snapshotTokenize` emits per token, i.e. what the searcher queries), then `lexicalProcessQueryTerm`.
 */
export function lexicalQueryTerms(prompt: string): string[] {
  const stems = new Set<string>();
  for (const token of codeAwareTokenize(prompt)) {
    const stem = lexicalProcessQueryTerm(stripHangulParticles(token));
    if (stem !== null) stems.add(stem);
  }
  return [...stems];
}

/** MiniSearch constructor options for `lexical.v1.json` (builder and reader use exactly these). */
export function lexicalSnapshotOptions(): Options<LexicalSnapshotDocument> {
  return {
    fields: [...LEXICAL_SNAPSHOT_FIELDS],
    storeFields: [],
    idField: "id",
    tokenize: snapshotTokenize,
    searchOptions: {
      tokenize: snapshotTokenize,
      boost: { summary: 2.5, aliases: 2, details: 1 },
      processTerm: lexicalProcessQueryTerm,
      prefix: lexicalPrefix,
      fuzzy: false,
      combineWith: "OR",
    },
  };
}

/**
 * Options for an index built with MiniSearch's default tokenizer (no `tokenizer` stamp in the file):
 * the query side must tokenize the same way or identifiers / Korean particles stop matching.
 */
export function lexicalDefaultOptions(): Options<LexicalSnapshotDocument> {
  return {
    fields: [...LEXICAL_SNAPSHOT_FIELDS],
    storeFields: [],
    idField: "id",
    searchOptions: {
      boost: { summary: 2.5, aliases: 2, details: 1 },
      processTerm: lexicalProcessQueryTerm,
      prefix: lexicalPrefix,
      fuzzy: false,
      combineWith: "OR",
    },
  };
}

/** Picks the reader options matching the builder's stamp. */
export function lexicalOptionsFor(tokenizer: string | undefined): Options<LexicalSnapshotDocument> {
  return tokenizer === LEXICAL_TOKENIZER_ID ? lexicalSnapshotOptions() : lexicalDefaultOptions();
}

export function toLexicalDocument(memory: Pick<SnapshotMemory, "id" | "summary" | "details" | "aliases">): LexicalSnapshotDocument {
  return {
    id: memory.id,
    summary: memory.summary,
    details: memory.details,
    aliases: memory.aliases.join(" "),
  };
}

/** Raw BM25 → (0, 1): `s / (s + 1)`; `before_model.min_score` is compared against this value. */
export function normalizeLexicalScore(raw: number): number {
  return raw <= 0 ? 0 : raw / (raw + 1);
}
