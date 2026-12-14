/**
 * Canonical tool vocabulary (spec §8.5) and target selection for the before_tool hook (§6.2 step 2).
 *
 * Pure module: no database, no I/O. Host adapters call `canonicalizeHostTool` on every tool event;
 * the pre-tool hook calls `pickTarget` to obtain the string a signature is matched against and the
 * path-like tokens used for scope intersection. A `PathContext` (0.6.0-rc.5 §2.1) makes a path under any checkout of
 * the repository the main checkout's path before targets and refs are derived; it is built by the caller.
 */

import { HOOK_IO_LIMITS } from "../core/hook-types";
import { REDACTED, redactCredentials } from "../core/signals";
import {
  CANONICAL_TOOL_FAMILIES,
  isCanonicalTool,
  toolFamily,
  type CanonicalTool,
  type CanonicalToolFamily,
  type Host,
  type ShellDialect,
  type SignatureTarget,
} from "../core/vocabulary";
import type { PathContext } from "../core/workspace";
import { primaryProgramToken } from "./signature";

export interface HostToolCanonicalization {
  canonical: CanonicalTool;
  shellDialect: ShellDialect | null;
}

const CLAUDE_CODE_TOOLS: Readonly<Record<string, CanonicalTool>> = {
  bash: "bash",
  powershell: "bash",
  edit: "edit",
  multiedit: "edit",
  notebookedit: "edit",
  write: "write",
  read: "read",
  notebookread: "read",
  grep: "grep",
  glob: "glob",
  webfetch: "fetch",
  websearch: "other",
  task: "task",
  agent: "task",
};

const CODEX_TOOLS: Readonly<Record<string, CanonicalTool>> = {
  bash: "bash",
  shell: "bash",
  shell_command: "bash",
  exec_command: "bash",
  local_shell: "bash",
  apply_patch: "edit",
  edit: "edit",
  write: "write",
  read: "read",
  read_file: "read",
  grep: "grep",
  glob: "glob",
  web_search: "other",
  websearch: "other",
  web_fetch: "fetch",
  fetch: "fetch",
  task: "task",
  spawn_agent: "task",
};

const OPENCODE_TOOLS: Readonly<Record<string, CanonicalTool>> = {
  bash: "bash",
  edit: "edit",
  multiedit: "edit",
  patch: "edit",
  write: "write",
  read: "read",
  grep: "grep",
  glob: "glob",
  list: "other",
  webfetch: "fetch",
  websearch: "other",
  task: "task",
  todowrite: "other",
  todoread: "other",
  question: "other",
  skill: "other",
};

const MCP_HOST_NAME = /^mcp__(.+?)__(.+)$/;

/**
 * §8.5: Claude Code `Bash|PowerShell → bash` (dialect recorded separately so one stored `bash`
 * memory fires on both), `Edit|MultiEdit|NotebookEdit → edit`, `WebFetch → fetch`, `WebSearch → other`,
 * `Task|Agent → task`, `mcp__server__tool → mcp:server/tool`, anything unknown → `other`.
 */
export function canonicalizeHostTool(host: Host, hostToolName: string): HostToolCanonicalization {
  const name = hostToolName.trim();
  const lower = name.toLowerCase();

  const mcp = MCP_HOST_NAME.exec(name);
  if (mcp !== null) {
    return { canonical: `mcp:${mcp[1]!.toLowerCase()}/${mcp[2]!.toLowerCase()}`, shellDialect: null };
  }

  if (host === "claude-code") {
    const canonical = CLAUDE_CODE_TOOLS[lower];
    if (canonical !== undefined) {
      const shellDialect: ShellDialect | null = lower === "bash" ? "bash" : lower === "powershell" ? "powershell" : null;
      return { canonical, shellDialect };
    }
    // A canonical name is accepted too (`hm memory:why --tool fetch`, `--tool mcp:server/tool`), as the README promises;
    // Claude Code's own tools are PascalCase, so no host tool collides with these spellings.
    if (isCanonicalTool(lower)) return { canonical: lower, shellDialect: null };
    return { canonical: "other", shellDialect: null };
  }

  if (host === "codex") {
    const canonical = CODEX_TOOLS[lower];
    if (canonical !== undefined) {
      return { canonical, shellDialect: canonical === "bash" ? "bash" : null };
    }
    return { canonical: "other", shellDialect: null };
  }

  if (host === "opencode") {
    const canonical = OPENCODE_TOOLS[lower];
    if (canonical !== undefined) {
      return { canonical, shellDialect: canonical === "bash" ? "bash" : null };
    }
    return { canonical: "other", shellDialect: null };
  }

  // import / unknown hosts: canonical names pass through unchanged.
  if (isCanonicalTool(lower)) {
    return { canonical: lower, shellDialect: null };
  }
  return { canonical: "other", shellDialect: null };
}

// ---------------------------------------------------------------------------------------------
// Scope refs
// ---------------------------------------------------------------------------------------------

const MAX_SCOPE_REFS = 50;
/** Per-token cap (also applied to program tokens): a longer slash-containing token is a blob (base64, JWT, minified code), not a path. */
const MAX_SCOPE_REF_CHARS = 256;
/** Total characters across one call's refs, so a ledger line (`scope_refs`, `failure_sig`) stays far below its 32 KB cap (§5.1). */
const MAX_SCOPE_REFS_CHARS = 4_000;
/**
 * `NAME=value` where NAME smells like a credential (`AWS_SECRET_ACCESS_KEY=…`, `GH_TOKEN=…`): the value is never a
 * repository path. The shared ledger redaction only catches bare `secret=` / `token=` style names.
 */
const SECRET_ASSIGNMENT = /\b([A-Za-z_][A-Za-z0-9_]*(?:secret|token|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth)[A-Za-z0-9_]*)(\s*=\s*)(["']?)[^\s"'&;,|]+\3/gi;
/** Delimiter-free stand-in for `<redacted>` (`<` / `>` split tokens); the `$` keeps whatever it is glued to out of the refs. */
const REDACTED_TOKEN = "$redacted$";
const URL_TOKEN = /^[a-z][a-z0-9+.-]*:\/\//i;
const DRIVE_PATH = /^[A-Za-z]:\//;
const GIT_BASH_DRIVE = /^\/([A-Za-z])\/(.*)$/;
const FILE_LIKE = /^[\w@.-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/;
const DOTFILE_LIKE = /^\.[A-Za-z][\w.-]*$/;
/** `npm.cmd`, `node.exe`, `build.bat` without a directory part are the program being run, not a file of the repo. */
const EXECUTABLE_TOKEN = /\.(?:exe|cmd|bat|com)$/i;
const TOKEN_DELIMITERS = new Set([" ", "\t", "\n", "\r", ",", ";", "=", "(", ")", "{", "}", "[", "]", "<", ">", "|", "&"]);

function splitTokens(text: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: string | null = null;
  const push = (): void => {
    if (current.length > 0) tokens.push(current);
    current = "";
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
        push();
        continue;
      }
      if (ch === "\\" && quote === '"' && text[i + 1] === '"') {
        current += '"';
        i += 1;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      push();
      quote = ch;
      continue;
    }
    if (TOKEN_DELIMITERS.has(ch)) {
      push();
      continue;
    }
    current += ch;
  }
  push();
  return tokens;
}

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
}

function normalizeRoot(root: string): string {
  let normalized = normalizeSlashes(root.trim()).replace(/\/+$/, "");
  const gitBash = GIT_BASH_DRIVE.exec(normalized);
  if (gitBash !== null) normalized = `${gitBash[1]!.toUpperCase()}:/${gitBash[2]!}`;
  return normalized;
}

function isAbsoluteLike(value: string): boolean {
  return value.startsWith("/") || value.startsWith("~") || DRIVE_PATH.test(value);
}

/** The project root as a plain string (today's behaviour) or a `PathContext` whose rewrites map checkouts onto it. */
export type RootSpec = string | PathContext;

/** Forward slashes, single separators, the Git Bash drive form `/c/x` as `C:/x`. */
function normalizeCandidate(absolute: string): string {
  const candidate = normalizeSlashes(absolute);
  const gitBash = GIT_BASH_DRIVE.exec(candidate);
  return gitBash === null ? candidate : `${gitBash[1]!.toUpperCase()}:/${gitBash[2]!}`;
}

/**
 * The first rewrite whose `from` is the candidate or one of its ancestors (at a `/` boundary) applied once, or null
 * when none matched. Case-insensitive only when either side has a drive letter.
 */
function matchRewrite(candidate: string, context: PathContext): string | null {
  for (const rewrite of context.rewrites) {
    const from = normalizeRoot(rewrite.from);
    if (from.length === 0) continue;
    const caseInsensitive = DRIVE_PATH.test(from) || DRIVE_PATH.test(candidate);
    const left = caseInsensitive ? candidate.toLowerCase() : candidate;
    const right = caseInsensitive ? from.toLowerCase() : from;
    if (left === right || left.startsWith(`${right}/`)) return normalizeRoot(rewrite.to) + candidate.slice(from.length);
  }
  return null;
}

/**
 * Normalised absolute path (slashes, Git Bash drive form); with a PathContext the first matching rewrite is applied, once.
 * This is the spelling paths are compared in. `pickTarget` uses it for a target only when a rewrite matched; a target
 * no rewrite matched keeps today's spelling.
 */
export function canonicalizePath(absolute: string, root: RootSpec | undefined): string {
  const candidate = normalizeCandidate(absolute);
  if (root === undefined || typeof root === "string") return candidate;
  return matchRewrite(candidate, root) ?? candidate;
}

/** Makes an absolute path repository-relative when it lies under `root` (after the rewrites of a PathContext); null when it is outside. */
export function relativizeToRoot(absolute: string, root: RootSpec | undefined): string | null {
  if (root === undefined) return null;
  const candidate = canonicalizePath(absolute, root);
  const normalizedRoot = normalizeRoot(typeof root === "string" ? root : root.root);
  const caseInsensitive = DRIVE_PATH.test(normalizedRoot) || DRIVE_PATH.test(candidate);
  const left = caseInsensitive ? candidate.toLowerCase() : candidate;
  const right = caseInsensitive ? normalizedRoot.toLowerCase() : normalizedRoot;
  if (left === right) return null;
  if (!left.startsWith(`${right}/`)) return null;
  return candidate.slice(normalizedRoot.length + 1);
}

function cleanToken(raw: string): string {
  let token = raw.trim();
  token = token.replace(/^[(\[{<"'`]+/, "").replace(/[)\]}>"'`.,;:!?]+$/, "");
  token = token.replace(/#L?\d+(?:-L?\d+)?$/, "");
  token = token.replace(/:\d+(?::\d+)?$/, "");
  return token;
}

function stripGlobTail(value: string): string {
  const segments = value.split("/");
  const firstMagic = segments.findIndex((segment) => /[*?]/.test(segment));
  if (firstMagic === -1) return value;
  return segments.slice(0, firstMagic).join("/");
}

/** `host:path`, `image:tag`, `Header: value` tokens are not repository paths; only a Windows drive prefix may carry `:`. */
function hasForeignColon(value: string): boolean {
  const colon = value.indexOf(":");
  if (colon === -1) return false;
  return !(DRIVE_PATH.test(value) && value.indexOf(":", 2) === -1);
}

/** The ledger redaction plus `NAME=value` secrets, with `<redacted>` spelled as one delimiter-free token. */
function scrubCredentials(text: string): string {
  return redactCredentials(text)
    .replaceAll(REDACTED, REDACTED_TOKEN)
    .replace(SECRET_ASSIGNMENT, (_match, name: string, assign: string) => `${name}${assign}${REDACTED_TOKEN}`);
}

/**
 * Repository-relative, forward-slash, path-like tokens in free text (commands, JSON tool input).
 * Quotes, `./`, flags, trailing punctuation and `:line:col` suffixes are stripped; URLs, variables,
 * `..` segments and absolute paths outside `root` are dropped; glob tails are cut (`src/**` → `src`).
 * The text is redacted first exactly like a ledger line (plus `NAME=value` secrets), so a credential can
 * never surface as a ref; tokens over 256 chars, `host:path`-style tokens and refs past a 4,000-char
 * total are dropped so the refs stay bounded (§5.1 line cap).
 */
export function extractScopeRefs(text: string, root?: RootSpec): string[] {
  const refs: string[] = [];
  const seen = new Set<string>();
  let totalChars = 0;
  for (const raw of splitTokens(scrubCredentials(text))) {
    const token = cleanToken(raw);
    if (token.length === 0 || token.length > MAX_SCOPE_REF_CHARS) continue;
    if (token.startsWith("-") || token.includes("$") || URL_TOKEN.test(token)) continue;
    const hadSlash = /[\\/]/.test(token);
    let value = normalizeSlashes(token);
    if (hasForeignColon(value)) continue;
    if (isAbsoluteLike(value)) {
      if (value.startsWith("~")) continue;
      const relative = relativizeToRoot(value, root);
      if (relative === null) continue;
      value = relative;
    }
    value = value.replace(/^(\.\/)+/, "");
    value = stripGlobTail(value);
    value = value.replace(/\/+$/, "");
    if (value.length === 0 || value === "." || value === "..") continue;
    if (value.split("/").includes("..")) continue;
    if (!/[A-Za-z0-9]/.test(value)) continue;
    const pathLike = hadSlash || FILE_LIKE.test(value) || DOTFILE_LIKE.test(value);
    if (!pathLike) continue;
    if (!hadSlash && EXECUTABLE_TOKEN.test(value)) continue;
    if (!hadSlash && !value.startsWith(".")) {
      const dot = value.lastIndexOf(".");
      const base = value.slice(0, dot);
      const ext = value.slice(dot + 1);
      if (base.length <= 1 && ext.length <= 1) continue; // `e.g`, `i.e`
    }
    if (seen.has(value)) continue;
    if (totalChars + value.length > MAX_SCOPE_REFS_CHARS) continue;
    seen.add(value);
    refs.push(value);
    totalChars += value.length;
    if (refs.length >= MAX_SCOPE_REFS) break;
  }
  return refs;
}

/**
 * §2.4: the ref of a path tool is its (canonical) target, or null (D7). Only the filters that keep a ref bounded and safe
 * apply: absolute targets, targets with a colon other than a drive letter's (a URL, `host:path`, as in rc.4),
 * credential-shaped targets, `..` segments, refs without a letter or digit and refs over 256 characters have none; a
 * glob tail is cut. Spaces, brackets and `$` are part of a real file name, not delimiters.
 */
export function pathTargetRef(target: string): string | null {
  if (isAbsoluteLike(target)) return null;
  if (hasForeignColon(target)) return null;
  if (scrubCredentials(target) !== target) return null;
  const value = stripGlobTail(target).replace(/\/+$/, "");
  if (value.length === 0 || value === "." || value === "..") return null;
  if (value.split("/").includes("..")) return null;
  if (!/[A-Za-z0-9]/.test(value)) return null;
  if (value.length > MAX_SCOPE_REF_CHARS) return null;
  return value;
}

/** Program tokens share the scope-ref cap: a longer first token is a pasted blob, not a program. */
function clipProgramToken(token: string | null): string | null {
  return token !== null && token.length > MAX_SCOPE_REF_CHARS ? token.slice(0, MAX_SCOPE_REF_CHARS) : token;
}

// ---------------------------------------------------------------------------------------------
// Target selection (§6.2 step 2)
// ---------------------------------------------------------------------------------------------

export interface PickedTarget {
  kind: SignatureTarget;
  /** Command text (≤ 4,000 chars), repository-relative path, URL or JSON digest (≤ 2,000 chars). */
  target: string | null;
  /** Redacted, ≤ 50 refs of ≤ 256 chars each (see `extractScopeRefs`). */
  scopeRefs: string[];
  /** Canonical program token for commands (`pm test`, `git`, ≤ 256 chars), null for other tools. */
  programToken: string | null;
}

export interface PickTargetOptions {
  dialect?: ShellDialect | null;
  /** Project root (or a PathContext over it) used to make absolute paths repository-relative. */
  root?: RootSpec;
}

function readString(input: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function digestJson(value: unknown): string | null {
  try {
    const json = JSON.stringify(value);
    if (json === undefined) return null;
    return json.length > HOOK_IO_LIMITS.mcp_input_chars ? json.slice(0, HOOK_IO_LIMITS.mcp_input_chars) : json;
  } catch {
    return null;
  }
}

/** The tool families whose target is a path (§2.4): one ref, the target itself (`pathTargetRef`). */
export const PATH_TOOL_FAMILIES = ["edit", "write", "read", "glob", "grep"] as const satisfies readonly CanonicalToolFamily[];
export type PathToolFamily = (typeof PATH_TOOL_FAMILIES)[number];

export function isPathToolFamily(family: string): family is PathToolFamily {
  return (PATH_TOOL_FAMILIES as readonly string[]).includes(family);
}

/**
 * bash → `command`; edit/write/read/glob/grep → `file_path` | `path` | `notebook_path`; fetch → `url`;
 * mcp/task/other → `JSON.stringify(input).slice(0, 2000)` as `any`.
 */
export function pickTarget(canonical: CanonicalTool, toolInput: unknown, options: PickTargetOptions = {}): PickedTarget {
  const input = asRecord(toolInput);
  const family = toolFamily(canonical);

  if (isPathToolFamily(family)) {
    const path = readString(input, ["file_path", "path", "notebook_path", "filePath", "file"]);
    if (path === null) return { kind: "path", target: null, scopeRefs: [], programToken: null };
    let target = normalizeSlashes(path.trim());
    if (isAbsoluteLike(target)) {
      const relative = relativizeToRoot(target, options.root);
      if (relative !== null) {
        target = relative;
      } else if (options.root !== undefined && typeof options.root !== "string") {
        // a checkout root itself, or a path outside the store, under a worktree: the main checkout's spelling (D6).
        // A target no rewrite matched keeps today's spelling (no Git Bash conversion), so its input_digest is rc.4's.
        target = matchRewrite(normalizeCandidate(target), options.root) ?? target;
      }
    } else {
      target = target.replace(/^(\.\/)+/, "");
    }
    const ref = pathTargetRef(target);
    return { kind: "path", target, scopeRefs: ref === null ? [] : [ref], programToken: null };
  }

  switch (family) {
    case "bash": {
      const command = readString(input, ["command", "cmd", "script"]);
      if (command === null) return { kind: "command", target: null, scopeRefs: [], programToken: null };
      const target = command.length > HOOK_IO_LIMITS.target_chars ? command.slice(0, HOOK_IO_LIMITS.target_chars) : command;
      return {
        kind: "command",
        target,
        scopeRefs: extractScopeRefs(command, options.root),
        programToken: clipProgramToken(primaryProgramToken(command, options.dialect ?? null)),
      };
    }
    case "fetch": {
      const url = readString(input, ["url", "uri"]);
      return { kind: "url", target: url, scopeRefs: [], programToken: null };
    }
    case "mcp":
    case "task":
    case "other": {
      const digest = digestJson(toolInput);
      return { kind: "any", target: digest, scopeRefs: digest === null ? [] : extractScopeRefs(digest, options.root), programToken: null };
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Tool globs
// ---------------------------------------------------------------------------------------------

function escapeRegex(value: string): string {
  return value.replace(/[.+?^${}()|[\]\\/]/g, "\\$&");
}

/**
 * Tool glob over canonical names: `*`, alternatives `a|b`, prefix globs like `mcp:server/*`, exact
 * names; the bare family `mcp` matches every `mcp:<server>/<tool>`.
 */
export function toolGlobMatches(pattern: string, canonical: string): boolean {
  const tool = canonical.trim().toLowerCase();
  for (const rawAlternative of pattern.split("|")) {
    const alternative = rawAlternative.trim().toLowerCase();
    if (alternative.length === 0) continue;
    if (alternative === "*" || alternative === tool) return true;
    if (alternative === "mcp" && tool.startsWith("mcp:")) return true;
    if (alternative.includes("*")) {
      const source = `^${alternative.split("*").map(escapeRegex).join(".*")}$`;
      if (new RegExp(source).test(tool)) return true;
    }
  }
  return false;
}

/** Canonical families a tool glob can resolve to (used by V11 reachability). */
export function toolGlobFamilies(pattern: string): string[] {
  const families = new Set<string>();
  for (const rawAlternative of pattern.split("|")) {
    const alternative = rawAlternative.trim().toLowerCase();
    if (alternative.length === 0) continue;
    if (alternative === "mcp" || alternative.startsWith("mcp:")) {
      families.add("mcp");
      continue;
    }
    for (const family of CANONICAL_TOOL_FAMILIES) {
      const probe = family === "mcp" ? "mcp:server/tool" : family;
      if (toolGlobMatches(alternative, probe)) families.add(family);
    }
  }
  return CANONICAL_TOOL_FAMILIES.filter((family) => families.has(family));
}
