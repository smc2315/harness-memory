/**
 * Which store, which checkout (spec §1). A session started inside a linked git worktree uses its repository's
 * one store: the resolver reads git's own pointer files (`<worktree>/.git`, `<gitdir>/commondir`,
 * `<common dir>/config`) and never runs `git`. Hooks reach this file, so it imports only `node:` builtins and
 * `src/core`, and nothing in it throws: every file-system error counts as "absent".
 */

import { readFileSync, statSync, type Stats } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { nearestStore } from "./paths";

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

/**
 * Parses `<dir>/.git` when it is a pointer file (`gitdir: <path>`, what git writes for a linked worktree, a
 * submodule or `--separate-git-dir`). Null when it is not a regular file, holds no `gitdir:` line, or names a
 * directory that does not exist. `commonDir` is the gitdir's `commondir` target when that file names an
 * existing directory (a linked worktree), else null. A BOM and CRLF line endings are accepted.
 */
export function readGitPointer(dir: string): GitPointer | null {
  const file = join(dir, ".git");
  if (!(statOf(file)?.isFile() ?? false)) return null;
  const content = readText(file);
  if (content === null) return null;
  const match = content.replace(/^\uFEFF/, "").match(/^gitdir:[ \t]*(.+?)[ \t\r]*$/m);
  if (match === null) return null;
  const gitDir = resolve(dir, match[1]!);
  if (!isDirectory(gitDir)) return null;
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
