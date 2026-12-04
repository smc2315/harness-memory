/**
 * Deterministic signal detection shared by the hooks (capture) and tests.
 *
 * These regexes only set FLAGS on ledger lines and episodes (correction, remember, decision marker)
 * and redact credentials before anything is written. They never create memory text (v0.5 R6).
 * Korean patterns avoid `\b`, which does not work for Hangul in JavaScript regexes.
 */

const CORRECTION_PATTERN =
  /(^|[^a-z])(don'?t|do not|never|instead|wrong|revert|undo that|not like that|stop (doing|using))([^a-z]|$)|아니(야|요|라|고|지|에요|예요)|하지 ?마|말고|대신|틀렸|되돌려|그게 아니|잘못/i;

const REMEMBER_ANYWHERE_PATTERN = /remember|from now on|going forward|기억|앞으로|절대/i;

/** `always` / `항상` count only at the start of a sentence or when paired with another cue. */
const ALWAYS_PATTERN = /(^|[.!?\n]\s*)(always|항상)([^a-z]|$)/i;
const ALWAYS_ANYWHERE_PATTERN = /always|항상/i;

const DECISION_MARKER_PATTERN =
  /(^|[^a-z])(decided|we'?ll use|we will use|switch(ed|ing)? to|going with|let'?s use|from now on)([^a-z]|$)|결정|이제부터|전환|하기로/i;

export function detectCorrection(text: string): boolean {
  return CORRECTION_PATTERN.test(text);
}

export function detectRemember(text: string): boolean {
  if (REMEMBER_ANYWHERE_PATTERN.test(text)) {
    return true;
  }
  if (ALWAYS_PATTERN.test(text)) {
    return true;
  }
  return ALWAYS_ANYWHERE_PATTERN.test(text) && detectCorrection(text);
}

export function detectDecisionMarker(text: string): boolean {
  return DECISION_MARKER_PATTERN.test(text);
}

/**
 * Permission grants (0.6.0-rc.4 §2): grant VERB FORMS with a same-sentence negation guard. The bare adjective
 * `allowed` ("the allowed values", allow-lists) is not a cue; the bare `ok to` after `looks | seems | sounds | feels`
 * is a review idiom ("looks ok to me"), not a cue; `말고` ("instead of") is a correction cue, not a negation; a
 * sentence that ends in `?` is a question. A negation blocks only the cue that follows it in the same sentence, so
 * "Don't push to main. You can use the admin token." is a grant — and an English negation only within the cue's own
 * clause (`,` / `;` / dashes), so "Don't worry, you can use the admin token." is one too, except that a clause made only
 * of negation words extends into the next one ("Never, ever go ahead and merge it." stays a prohibition). The Korean
 * negations keep the whole sentence prefix as their window: "쓰지 마, 써도 된다고 누가 그래" is a prohibition with a
 * rhetorical tail, not a grant.
 */
export const GRANT_CUES_EN =
  /\b(?:is|are|'s)\s+(?:allowed|permitted|fine|ok|okay)\s+to\b|\b(?:you|we)\s+(?:may|can)\s+use\b|(?<!\b(?:looks|seems|sounds|feels)\s+)\bok(?:ay)?\s+to\b|\bgo\s+ahead\s+and\b|\bfeel\s+free\s+to\b/i;
/** The suffix is required on every `-도` form: `사용해도 안 돼` is no cue. */
export const GRANT_CUES_KO =
  /써도\s?(?:돼|됨|된다|됩니다|괜찮)|해도\s?(?:돼|됨|된다|됩니다|괜찮)|사용해도\s?(?:돼|됨|된다|됩니다|괜찮)|허락(?:해|했|함|됨)|허용(?:해|했|함|됨)/;
export const GRANT_NEGATIONS_EN = /\b(?:not|never|isn'?t|aren'?t|don'?t|without|no longer|nobody|no one|none)\b/i;
/**
 * `안` counts only as a standalone word (`안 써도`, `안써도` at the start): `보안`, `안에` are not negations. `-지 마` (with
 * its `세요` / `라` / `요` / `십시오` / `시오` / `시고` endings) needs a word boundary after it (`이미지마다` is an ordinary word;
 * `쓰지 마십시오` is the formal prohibition); `불가` is a negation unless `피` follows (`불가피하게` is an ordinary word; `불가능`
 * and the `불가하다` conjugations `불가합니다` / `불가하여` / `불가함` stay negations); `금지` is bare because its inflections
 * (`금지된`, `금지라`) are still the prohibition.
 */
export const GRANT_NEGATIONS_KO = /않|(?:^|\s)안(?:\s|$)|없이|금지|불가(?!피)|말\s?것|지\s?마(?:세요|라|요|십시오|시오|시고)?(?![가-힣])/;
/**
 * Splits AFTER a `!` / `?`, after a `.` that ends a sentence (followed by whitespace or the end of the text) or after a
 * newline, so a sentence keeps its `?` for the question guard — also with a glued chat suffix (`써도 돼?ㅋㅋ`) — and a dot
 * inside `ops.team` / `v1.2` / `file.ts` does not start a new sentence (only the period occurs inside a token).
 */
const GRANT_SENTENCE_SPLIT = /(?<=\n)|(?<=[!?])|(?<=\.)(?=\s|$)/;
/** Clause separators of the English negation window: the text before the cue is judged from the last one on. */
const GRANT_CLAUSE_SPLIT = /[;,]|—|–/;
/** Global twin of GRANT_NEGATIONS_EN for `replace` (which resets `lastIndex`); the exported constant stays non-global. */
const GRANT_NEGATIONS_EN_ALL = new RegExp(GRANT_NEGATIONS_EN.source, "gi");

/** A clause holding no content word — only English negation words and punctuation, like "Never," in "Never, ever go ahead". */
function negationOnlyClause(clause: string): boolean {
  return !/[\p{L}\p{N}]/u.test(clause.replace(GRANT_NEGATIONS_EN_ALL, ""));
}

/**
 * The English negation window: the cue's own clause, extended backwards over the clauses that consist only of negation
 * words, so "Never, ever go ahead and merge it" is judged on "Never, ever" while "Don't worry, you can use" is judged on
 * the cue's clause alone.
 */
function englishNegationWindow(before: string): string {
  const clauses = before.split(GRANT_CLAUSE_SPLIT);
  let start = clauses.length - 1;
  while (start > 0 && negationOnlyClause(clauses[start - 1]!)) start -= 1;
  return clauses.slice(start).join(" ");
}

export function detectPermissionGrant(text: string): boolean {
  for (const sentence of text.split(GRANT_SENTENCE_SPLIT)) {
    if (sentence.trimEnd().endsWith("?")) continue;
    for (const cues of [GRANT_CUES_EN, GRANT_CUES_KO]) {
      const match = cues.exec(sentence);
      if (match === null) continue;
      const before = sentence.slice(0, match.index);
      if (!GRANT_NEGATIONS_EN.test(englishNegationWindow(before)) && !GRANT_NEGATIONS_KO.test(before)) return true;
    }
  }
  return false;
}

interface RedactionPattern {
  readonly name: string;
  readonly regex: RegExp;
  /** Replacement template; `$1` keeps the non-secret part (key, scheme, flag). Defaults to the bare marker. */
  readonly replacement?: string;
}

export const REDACTED = "<redacted>";

/**
 * Key boundary shared with the memory scanner (src/security/scanner.ts): a credential keyword may start
 * an identifier or follow `_`, `-`, a quote or whitespace (`DB_PASSWORD`, `"password"`, `x-api-key`),
 * never another letter or digit (`tokenizer`, `OLDPWD`). `\b` cannot express this because `_` is a word
 * character, which is why `AWS_SECRET_ACCESS_KEY=…` used to pass through unredacted.
 */
export const CREDENTIAL_KEY_BOUNDARY = "(?<![A-Za-z0-9])";

/** `_SEGMENT` suffixes (`SECRET_ACCESS_KEY`), an optional closing quote of a JSON/YAML key, then `=` or `:`. */
export const CREDENTIAL_KEY_TAIL = `(?:[_-][A-Za-z0-9]+)*["']?\\s*[=:]\\s*`;

/** `$VAR`, `${VAR}` and `$(cmd)` are references to a secret, not the secret itself. */
export const CREDENTIAL_VALUE_NOT_REFERENCE = String.raw`(?!\$[{(A-Za-z_])`;

/** Keywords of the ledger redactor. camelCase compounds (`accessToken`) have no `_` boundary, so they are spelled out. */
export const CREDENTIAL_KEYWORDS =
  "password|passwd|pwd|secret(?:[_-]?key)?|(?:access|refresh|auth|id|session|api|csrf|xsrf|bearer)?[_-]?token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|signing[_-]?key|encryption[_-]?key";

/** Regex source matching `<key><sep>` for a keyword alternation: `DB_PASSWORD=`, `"password": `, `x-api-key:`. */
export function credentialKeySource(keywords: string): string {
  return `${CREDENTIAL_KEY_BOUNDARY}(?:${keywords})${CREDENTIAL_KEY_TAIL}`;
}

/**
 * Credential shapes removed from ledger lines before they are written (§5.1). Value-shaped tokens first,
 * then URL / header / CLI forms, then the generic `<key> = <value>` assignment (last, so a redacted URL
 * keeps its host). Every pattern is linear in the input: redaction runs on the raw text before clipping.
 */
export const REDACTION_PATTERNS: readonly RedactionPattern[] = [
  { name: "private_key", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { name: "anthropic_key", regex: /sk-ant-[A-Za-z0-9_-]{16,}/g },
  { name: "openai_key", regex: /sk-[A-Za-z0-9_-]{20,}/g },
  { name: "stripe_key", regex: /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { name: "github_token", regex: /gh[pousr]_[A-Za-z0-9]{20,}/g },
  { name: "github_fine_grained_token", regex: /github_pat_[A-Za-z0-9_]{20,}/g },
  { name: "gitlab_token", regex: /glpat-[A-Za-z0-9_-]{20,}/g },
  { name: "npm_token", regex: /npm_[A-Za-z0-9]{36}/g },
  { name: "aws_access_key", regex: /AKIA[0-9A-Z]{16}/g },
  { name: "slack_token", regex: /xox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: "slack_app_token", regex: /xapp-[0-9]-[A-Za-z0-9-]{10,}/g },
  { name: "google_api_key", regex: /AIza[0-9A-Za-z_-]{35}/g },
  { name: "jwt", regex: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { name: "bearer", regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/gi },
  { name: "basic_auth_header", regex: /(authorization\s*[:=]\s*["']?basic\s+)[A-Za-z0-9+/=_-]{8,}/gi, replacement: `$1${REDACTED}` },
  // Any scheme (`postgres://`, `mongodb+srv://`, `redis://:pw@`), not only http(s). The scheme is anchored
  // and bounded so a long alphanumeric run cannot make the scan quadratic.
  {
    name: "url_credentials",
    regex: /((?<![A-Za-z0-9+.-])[a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/:@]*:[^\s/@]+@/gi,
    replacement: `$1${REDACTED}@`,
  },
  // `curl -u user:pass`, `--user user:pass`; a 2-char minimum user part leaves `-u C:\path` alone.
  { name: "cli_user_password", regex: /((?:^|\s)(?:-u|--user)(?:=|\s+))[^\s:@/\\]{2,}:[^\s@/\\][^\s@]*/g, replacement: `$1${REDACTED}` },
  { name: "cli_password_flag", regex: /(--password\s+)(["']?)(?!-)[^\s"']{6,}\2/g, replacement: `$1${REDACTED}` },
  { name: "mysql_password_flag", regex: /(\bmysql\w*\b[^\n\r]{0,200}?\s-p)[^\s-]\S{5,}/g, replacement: `$1${REDACTED}` },
  {
    name: "assignment",
    regex: new RegExp(`(${credentialKeySource(CREDENTIAL_KEYWORDS)})(["']?)${CREDENTIAL_VALUE_NOT_REFERENCE}[^\\s"'&;,]{6,}\\2`, "gi"),
    replacement: `$1${REDACTED}`,
  },
];

export function redactCredentials(text: string): string {
  let output = text;
  for (const { regex, replacement } of REDACTION_PATTERNS) {
    regex.lastIndex = 0;
    output = output.replace(regex, replacement ?? REDACTED);
  }
  return output;
}
