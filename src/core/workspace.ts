/**
 * Which store, which checkout (spec §1). A session started inside a linked git worktree uses its repository's
 * one store: the resolver reads git's own pointer files (`<worktree>/.git`, `<gitdir>/commondir`,
 * `<common dir>/config`) and never runs `git`. Hooks reach this file, so it imports only `node:` builtins and
 * `src/core`, and nothing in it throws: every file-system error counts as "absent".
 */

import { readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, type Stats } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { nearestStore, pathKey, realPath, worktreeCacheFile } from "./paths";

/**
 * How the store was found (§1.2): `direct` the nearest store above cwd (no linked worktree, or one without a
 * main checkout); `nested` a store inside the worktree below its root; `repository` the main checkout's store;
 * `fork` a store at the worktree root and none in the repository; `outside` a store above the worktree root
 * and none in the repository; `none` no store anywhere.
 */
export type StoreOrigin = "direct" | "nested" | "repository" | "fork" | "outside" | "none";

export interface Workspace {
  /** resolve(cwd): the directory this was resolved from. */
  cwd: string;
  origin: StoreOrigin;
  /** Store root (the directory that contains `.harness-memory`), or null. */
  store: string | null;
  /** Root of the linked worktree that contains cwd, or null. */
  worktree: string | null;
  /** Main checkout of that worktree; null when not linked or when the repository has none (bare, separate git dir). */
  main: string | null;
  /** The worktree's common git directory; set whenever `worktree` is. */
  commonDir: string | null;
}

export interface GitPointer {
  gitDir: string;
  commonDir: string | null;
}

/** Linked worktrees inside linked worktrees resolve at most this deep (a guard against pointer cycles). */
const MAX_DEPTH = 4;

function statOf(path: string): Stats | undefined {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

function isDirectory(path: string): boolean {
  return statOf(path)?.isDirectory() ?? false;
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** The existing directory a `<dir>/.git` pointer file names; null as in `readGitPointer`. Reads no `commondir`. */
function pointerGitDir(dir: string): string | null {
  const file = join(dir, ".git");
  if (!(statOf(file)?.isFile() ?? false)) return null;
  const content = readText(file);
  if (content === null) return null;
  const match = content.replace(/^\uFEFF/, "").match(/^gitdir:[ \t]*(.+?)[ \t\r]*$/m);
  if (match === null) return null;
  const gitDir = resolve(dir, match[1]!);
  return isDirectory(gitDir) ? gitDir : null;
}

/**
 * Parses `<dir>/.git` when it is a pointer file (`gitdir: <path>`, what git writes for a linked worktree, a
 * submodule or `--separate-git-dir`). Null when it is not a regular file, holds no `gitdir:` line, or names a
 * directory that does not exist. `commonDir` is the gitdir's `commondir` target when that file names an
 * existing directory (a linked worktree), else null. A BOM and CRLF line endings are accepted.
 */
export function readGitPointer(dir: string): GitPointer | null {
  const gitDir = pointerGitDir(dir);
  if (gitDir === null) return null;
  const common = readText(join(gitDir, "commondir"))?.trim() ?? "";
  if (common.length === 0) return { gitDir, commonDir: null };
  const commonDir = resolve(gitDir, common);
  return { gitDir, commonDir: isDirectory(commonDir) ? commonDir : null };
}

/**
 * The main checkout of the repository whose common git directory is `commonDir` (D2): its parent when the
 * directory is named `.git` and its `config` does not say `bare = true`; null otherwise (a bare repository, a
 * submodule's `modules/<name>`, a separate git dir).
 */
export function mainCheckoutOf(commonDir: string): string | null {
  if (basename(commonDir) !== ".git") return null;
  const config = readText(join(commonDir, "config"));
  if (config !== null && /^\s*bare\s*=\s*true\s*$/im.test(config)) return null;
  return dirname(commonDir);
}

/**
 * The nearest ancestor of `resolve(cwd)` (inclusive) whose `.git` is a linked-worktree pointer (a file with a
 * resolvable `commondir`). Every other `.git` (a directory, a submodule pointer, a broken pointer) is skipped
 * and the walk goes on to the file-system root.
 */
export function findLinkedWorktree(cwd: string): { root: string; commonDir: string } | null {
  let current = resolve(cwd);
  for (;;) {
    if (statOf(join(current, ".git"))?.isFile() ?? false) {
      const commonDir = readGitPointer(current)?.commonDir ?? null;
      if (commonDir !== null) return { root: current, commonDir };
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/** Which store and which checkout `cwd` belongs to (§1.2). Never throws; `cwd` need not exist. */
export function resolveWorkspace(cwd: string): Workspace {
  return resolveAt(cwd, 0);
}

function resolveAt(cwd: string, depth: number): Workspace {
  const start = resolve(cwd);
  const linked = depth < MAX_DEPTH ? findLinkedWorktree(start) : null;
  const nearest = nearestStore(start);
  if (linked === null) return { cwd: start, origin: "direct", store: nearest, worktree: null, main: null, commonDir: null };
  const root = linked.root;
  const main = mainCheckoutOf(linked.commonDir);
  const base = { cwd: start, worktree: root, main, commonDir: linked.commonDir };
  if (main === null) return { ...base, origin: "direct", store: nearest };
  // `nearest` and `root` are both ancestors of `start`, so they share its spelling.
  if (nearest !== null && nearest.length > root.length) return { ...base, origin: "nested", store: nearest };
  const repositoryStore = resolveAt(join(main, relative(root, start)), depth + 1).store;
  if (repositoryStore !== null) return { ...base, origin: "repository", store: repositoryStore };
  if (nearest === root) return { ...base, origin: "fork", store: nearest };
  if (nearest !== null) return { ...base, origin: "outside", store: nearest };
  return { ...base, origin: "none", store: null };
}

/**
 * The repository whose worktree list applies to this session (§2.1): the main checkout for a linked worktree
 * that uses the repository's store, or a main checkout itself (nearest ancestor whose `.git` is a directory);
 * null for fork, nested, outside, none and bare layouts.
 */
export function repositoryOf(workspace: Workspace): { main: string; commonDir: string } | null {
  if (workspace.origin === "repository") {
    if (workspace.main === null || workspace.commonDir === null) return null;
    return { main: workspace.main, commonDir: workspace.commonDir };
  }
  if (workspace.origin !== "direct" || workspace.worktree !== null) return null;
  let current = resolve(workspace.cwd);
  for (;;) {
    if (isDirectory(join(current, ".git"))) return { main: current, commonDir: join(current, ".git") };
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export const WORKSPACE_LABEL_MAX = 40;

/**
 * The short label a log or ledger line carries for the checkout it came from (§6, D4/D5): the worktree root's
 * base name with whitespace and `=` replaced by `_`, cut to 40 characters; `_` when nothing usable is left.
 * Null when the session is not inside a linked worktree.
 */
export function workspaceLabel(workspace: Workspace | null): string | null {
  if (workspace === null || workspace.worktree === null) return null;
  const label = Array.from(basename(workspace.worktree).replace(/[\s=]/gu, "_")).slice(0, WORKSPACE_LABEL_MAX).join("");
  return label === "" || label === "-" ? "_" : label;
}

/** A cached worktree list is served for at most this long (§2.2). */
export const WORKTREE_CACHE_MS = 10 * 60 * 1000;
/** At most this many `<common dir>/worktrees/*` entries are read. */
export const WORKTREE_LIST_LIMIT = 256;

/** A linked worktree's root as git lists it and as the file system resolves it; forward slashes, no trailing slash. */
export interface WorktreeRoot {
  root: string;
  real: string;
}

/** Forward slashes and no trailing slash (a file-system root keeps its own). */
function slash(path: string): string {
  let out = path.split("\\").join("/");
  while (out.length > 1 && out.endsWith("/") && !/^[A-Za-z]:\/$/.test(out)) out = out.slice(0, -1);
  return out;
}

/**
 * The linked worktrees of the repository whose common git directory is `commonDir` (§2.1), read from
 * `<commonDir>/worktrees/*\/gitdir`. An entry is kept only when its worktree still has a `.git` pointer back to
 * that very entry (a removed worktree, or a directory reused by a newer entry, is dropped). Never throws.
 */
export function listLinkedWorktrees(commonDir: string, limit: number = WORKTREE_LIST_LIMIT): WorktreeRoot[] {
  const listDir = join(commonDir, "worktrees");
  let names: string[];
  try {
    names = readdirSync(listDir).sort().slice(0, Math.max(0, limit));
  } catch {
    return [];
  }
  const result: WorktreeRoot[] = [];
  for (const name of names) {
    const entry = join(listDir, name);
    const text = readText(join(entry, "gitdir"))?.replace(/^\uFEFF/, "").trim() ?? "";
    if (text.length === 0) continue;
    const gitFile = resolve(entry, text);
    if (basename(gitFile) !== ".git") continue;
    const worktree = dirname(gitFile);
    const gitDir = pointerGitDir(worktree);
    if (gitDir === null || pathKey(gitDir) !== pathKey(entry)) continue;
    result.push({ root: slash(worktree), real: slash(realPath(worktree)) });
  }
  return result;
}

interface WorktreeCache {
  v: 1;
  common_dir: string;
  mtime_ms: number;
  built_at_ms: number;
  worktrees: WorktreeRoot[];
}

function isWorktreeRoot(value: unknown): value is WorktreeRoot {
  if (typeof value !== "object" || value === null) return false;
  const { root, real } = value as Record<string, unknown>;
  return typeof root === "string" && root.length > 0 && typeof real === "string" && real.length > 0;
}

/**
 * `commonKey` is `pathKey(commonDir)`. The cache names this common directory when `common_dir` is the same
 * string (the usual case: the writer spelled it the same way, no real-path lookup) or has the same path key.
 */
function readWorktreeCache(file: string, commonDir: string, commonKey: string, mtimeMs: number, nowMs: number): WorktreeRoot[] | null {
  const text = readText(file);
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const cache = parsed as Partial<Record<keyof WorktreeCache, unknown>>;
  if (cache.v !== 1 || typeof cache.common_dir !== "string") return null;
  if (cache.common_dir !== commonDir && pathKey(cache.common_dir) !== commonKey) return null;
  if (cache.mtime_ms !== mtimeMs || typeof cache.built_at_ms !== "number") return null;
  const age = nowMs - cache.built_at_ms;
  if (!(age >= 0 && age < WORKTREE_CACHE_MS)) return null;
  const list = cache.worktrees;
  if (!Array.isArray(list) || list.length > WORKTREE_LIST_LIMIT || !list.every(isWorktreeRoot)) return null;
  return list.map(({ root, real }) => ({ root, real }));
}

/** Best effort: `<file>.tmp-<pid>` then rename, so a reader never sees a partial file; any error is swallowed. */
function writeWorktreeCache(file: string, cache: WorktreeCache): void {
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(cache)}\n`);
    renameSync(tmp, file);
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // nothing more to do; `cleanOrphanTmp` sweeps `.tmp-<pid>` leftovers
    }
  }
}

/**
 * The worktree list through its cache `<stateDir>/worktrees-<hash>.json` (§2.2): served while it names this
 * common directory, the `worktrees` directory's mtime is unchanged and it is under 10 minutes old; otherwise
 * listed again and written back. No `worktrees` directory: `[]`, and no cache is read or written. Never throws.
 */
export function loadWorktrees(stateDir: string, commonDir: string, nowMs: number): WorktreeRoot[] {
  const stat = statOf(join(commonDir, "worktrees"));
  if (stat === undefined || !stat.isDirectory()) return [];
  // The common directory's real path is looked up once and serves both the cache file name and its check.
  const commonKey = pathKey(commonDir);
  const file = worktreeCacheFile(stateDir, commonDir, commonKey);
  const cached = readWorktreeCache(file, commonDir, commonKey, stat.mtimeMs, nowMs);
  if (cached !== null) return cached;
  const worktrees = listLinkedWorktrees(commonDir);
  writeWorktreeCache(file, { v: 1, common_dir: commonDir, mtime_ms: stat.mtimeMs, built_at_ms: nowMs, worktrees });
  return worktrees;
}

export interface PathRewrite {
  from: string;
  to: string;
}

/** `root` and every `from` / `to` use forward slashes without a trailing slash; `rewrites` is sorted longest `from` first. */
export interface PathContext {
  root: string;
  rewrites: readonly PathRewrite[];
}

/** Comparison key of a slashed path: case-insensitive only with a drive letter. */
function prefixKey(path: string): string {
  return /^[A-Za-z]:/.test(path) ? path.toLowerCase() : path;
}

/** True when `path` is `prefix` or below it. */
function isUnder(path: string, prefix: string): boolean {
  const p = prefixKey(path);
  const q = prefixKey(prefix);
  return p === q || p.startsWith(q.endsWith("/") ? q : `${q}/`);
}

/**
 * The prefix table that turns a path under any checkout of the store's repository into the main checkout's
 * path in the store root's spelling (§2.1, §2.2). Empty for a session without a repository worktree list
 * (fork, nested, outside, none, bare layouts, a directory outside any repository). A worktree root that is or
 * contains the store root is never rewritten. With `stateDir` the list comes through its cache. Never throws.
 */
export function buildPathContext(
  storeRoot: string,
  workspace: Workspace,
  options: { stateDir?: string | null; nowMs?: number } = {},
): PathContext {
  const S = slash(resolve(storeRoot));
  const repo = repositoryOf(workspace);
  if (repo === null) return { root: S, rewrites: [] };
  const stateDir = options.stateDir ?? null;
  const nowMs = options.nowMs ?? Date.now();

  const rS = slash(realPath(storeRoot));
  const M = slash(resolve(repo.main));
  const rM = slash(realPath(repo.main));
  const listed = stateDir === null ? listLinkedWorktrees(repo.commonDir) : loadWorktrees(stateDir, repo.commonDir, nowMs);
  const candidates = listed.flatMap((w) => [w.root, w.real]);
  if (workspace.worktree !== null) candidates.push(slash(resolve(workspace.worktree)), slash(realPath(workspace.worktree)));
  const roots = candidates.filter((r) => !isUnder(S, r) && !isUnder(rS, r));

  const mainTo = isUnder(rM, rS) ? S + rM.slice(rS.length) : rM;
  const suffix = prefixKey(rS) !== prefixKey(rM) && isUnder(rS, rM) ? rS.slice(rM.length) : null;

  const entries: PathRewrite[] = [];
  for (const r of [...roots, M, rM]) {
    if (suffix !== null) entries.push({ from: r + suffix, to: S });
    entries.push({ from: r, to: mainTo });
  }
  entries.push({ from: rS, to: S });

  const seen = new Set<string>();
  const rewrites = entries.filter((entry) => {
    const key = prefixKey(entry.from);
    if (key === prefixKey(entry.to) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  rewrites.sort((x, y) => y.from.length - x.from.length);
  return { root: S, rewrites };
}
