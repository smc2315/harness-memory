/**
 * The worktree list of a repository, its cache under the store's `state/` directory, and the path context that
 * maps a path under any checkout onto the main checkout (spec §2.1, §2.2). Each test builds its own temp tree.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { realPath, worktreeCacheFile } from "../src/core/paths";
import {
  WORKTREE_CACHE_MS,
  buildPathContext,
  listLinkedWorktrees,
  loadWorktrees,
  resolveWorkspace,
} from "../src/core/workspace";
import { addStore, buildRow, createRepoFixture, writeLinkedWorktree, type RepoFixture } from "./helpers/worktree-fixture";

const slash = (p: string): string => p.replace(/\\/g, "/");

let fixture: RepoFixture;
let b: string;
let m: string;
let C: string;
let stateDir: string;
const wt = (path: string, name?: string): string => writeLinkedWorktree(m, path, name);

beforeEach(() => {
  fixture = createRepoFixture();
  b = fixture.base;
  m = fixture.main;
  C = join(m, ".git");
  stateDir = join(b, "state");
  mkdirSync(stateDir, { recursive: true });
});

afterEach(() => {
  fixture.cleanup();
});

describe("listLinkedWorktrees", () => {
  test("lists nested and sibling worktrees in both spellings", () => {
    const nested = wt(join(m, ".claude", "worktrees", "n"));
    const sibling = wt(join(b, "repo-x"));
    expect(listLinkedWorktrees(join(m, ".git")).map((w) => w.root).sort()).toEqual([slash(nested), slash(sibling)].sort());
    expect(listLinkedWorktrees(join(m, ".git")).every((w) => w.real === slash(realPath(w.root)))).toBe(true);
  });

  test("an entry whose worktree is gone, or whose .git points at another entry, is dropped", () => {
    const gone = wt(join(b, "gone"));
    rmSync(gone, { recursive: true });
    const reused = wt(join(b, "reused"), "old");
    writeLinkedWorktree(m, reused, "new"); // .git now points at entry "new"
    expect(listLinkedWorktrees(join(m, ".git")).map((w) => w.root)).toEqual([slash(reused)]);
  });

  test("a gitdir written relative to its entry directory is accepted", () => {
    const sibling = wt(join(b, "repo-x"));
    writeFileSync(join(m, ".git", "worktrees", "repo-x", "gitdir"), `${relative(join(m, ".git", "worktrees", "repo-x"), join(sibling, ".git"))}\n`);
    expect(listLinkedWorktrees(join(m, ".git")).map((w) => w.root)).toEqual([slash(sibling)]);
  });

  test("no worktrees directory gives an empty list; the limit caps the entries read", () => {
    expect(listLinkedWorktrees(join(m, ".git"))).toEqual([]);
    wt(join(b, "a"));
    wt(join(b, "c"));
    wt(join(b, "d"));
    expect(listLinkedWorktrees(join(m, ".git"), 2)).toHaveLength(2);
  });
});

describe("loadWorktrees (cache)", () => {
  const T0 = Date.parse("2026-12-14T00:00:00.000Z");

  test("writes the cache, serves from it for 10 minutes, rebuilds after that or when the worktrees directory changes", () => {
    const a = wt(join(b, "a"));
    expect(loadWorktrees(stateDir, C, T0).map((w) => w.root)).toEqual([slash(a)]);
    expect(JSON.parse(readFileSync(worktreeCacheFile(stateDir, C), "utf8"))).toMatchObject({ v: 1, built_at_ms: T0 });
    rmSync(join(a, ".git")); // does not touch <C>/worktrees
    expect(loadWorktrees(stateDir, C, T0 + WORKTREE_CACHE_MS - 1)).toHaveLength(1); // served from the cache
    expect(loadWorktrees(stateDir, C, T0 + WORKTREE_CACHE_MS)).toEqual([]); // rebuilt
    const c = wt(join(b, "c")); // changes the mtime of <C>/worktrees
    utimesSync(join(C, "worktrees"), new Date(T0 + 5_000), new Date(T0 + 5_000));
    expect(loadWorktrees(stateDir, C, T0 + WORKTREE_CACHE_MS + 1).map((w) => w.root)).toEqual([slash(c)]);
  });

  test("a repository without worktrees reads and writes no cache", () => {
    expect(loadWorktrees(stateDir, C, T0)).toEqual([]);
    expect(existsSync(worktreeCacheFile(stateDir, C))).toBe(false);
  });

  // Review Focus 4. Each case starts from a valid cache file (written by loadWorktrees, its list replaced by a marker
  // so serving it is visible) and changes exactly one field, so each guard is proven on its own (M4.1).
  type Cache = Record<string, unknown>;
  const MARKER = [{ root: "/marker", real: "/marker" }];
  function validCache(): Cache {
    loadWorktrees(stateDir, C, T0);
    return { ...(JSON.parse(readFileSync(worktreeCacheFile(stateDir, C), "utf8")) as Cache), worktrees: MARKER };
  }

  test("the valid cache file the cases below start from is served as it is (positive control)", () => {
    wt(join(b, "a"));
    writeFileSync(worktreeCacheFile(stateDir, C), JSON.stringify(validCache()));
    expect(loadWorktrees(stateDir, C, T0 + 1)).toEqual(MARKER);
  });

  test.each<[string, (cache: Cache) => string]>([
    ["truncated JSON", (cache) => JSON.stringify(cache).slice(0, -2)],
    ["another `v`", (cache) => JSON.stringify({ ...cache, v: 2 })],
    ["another repository's common_dir", (cache) => JSON.stringify({ ...cache, common_dir: join(b, "other", ".git") })],
    ["wrong-shaped entries", (cache) => JSON.stringify({ ...cache, worktrees: [{ root: 7 }] })],
    ["a stale mtime", (cache) => JSON.stringify({ ...cache, mtime_ms: (cache.mtime_ms as number) - 1 })],
    ["too old", (cache) => JSON.stringify({ ...cache, built_at_ms: T0 - WORKTREE_CACHE_MS })],
  ])("a cache file that cannot be trusted (%s) is rebuilt", (_name, change) => {
    const a = wt(join(b, "a"));
    writeFileSync(worktreeCacheFile(stateDir, C), change(validCache()));
    expect(loadWorktrees(stateDir, C, T0 + 1).map((w) => w.root)).toEqual([slash(a)]);
  });

  test("a state directory that cannot be written still gives the list and never throws", () => {
    const a = wt(join(b, "a"));
    const notADir = join(b, "state-file");
    writeFileSync(notADir, "x");
    expect(loadWorktrees(notADir, C, T0).map((w) => w.root)).toEqual([slash(a)]);
    mkdirSync(worktreeCacheFile(stateDir, C), { recursive: true }); // the cache path is a directory: rename fails
    expect(loadWorktrees(stateDir, C, T0).map((w) => w.root)).toEqual([slash(a)]);
    expect(readdirSync(stateDir).filter((name) => name.includes(".tmp-"))).toEqual([]);
  });
});

describe("buildPathContext", () => {
  const ctx = (store: string, cwd: string) => buildPathContext(store, resolveWorkspace(cwd));

  test("sibling and nested worktrees map to the main checkout, longest prefix first", () => {
    addStore(m);
    const nested = wt(join(m, ".claude", "worktrees", "n"));
    const sibling = wt(join(b, "repo-x"));
    const context = ctx(m, sibling);
    expect(context.root).toBe(slash(m));
    expect(context.rewrites).toEqual(expect.arrayContaining([{ from: slash(nested), to: slash(m) }, { from: slash(sibling), to: slash(m) }]));
    expect(context.rewrites.map((r) => r.from.length)).toEqual([...context.rewrites.map((r) => r.from.length)].sort((x, y) => y - x));
    expect(ctx(m, join(m, "src")).rewrites).toEqual(context.rewrites); // the same table from the main checkout
  });

  test("a store in a parent folder: worktrees map to the main checkout inside it", () => {
    mkdirSync(join(b, "p", "repo", ".git"), { recursive: true });
    addStore(join(b, "p"));
    writeLinkedWorktree(join(b, "p", "repo"), join(b, "elsewhere", "wt"));
    expect(ctx(join(b, "p"), join(b, "elsewhere", "wt")).rewrites).toContainEqual({ from: slash(join(b, "elsewhere", "wt")), to: slash(join(b, "p", "repo")) });
  });

  test("a store in a subdirectory of the checkout: the subtree maps onto the store root first", () => {
    addStore(join(m, "pkg"));
    const sibling = wt(join(b, "repo-x"));
    const rewrites = ctx(join(m, "pkg"), join(sibling, "pkg")).rewrites;
    const subtree = rewrites.findIndex((r) => r.from === `${slash(sibling)}/pkg` && r.to === slash(join(m, "pkg")));
    const whole = rewrites.findIndex((r) => r.from === slash(sibling) && r.to === slash(m));
    expect(subtree).toBeGreaterThanOrEqual(0);
    expect(whole).toBeGreaterThan(subtree); // the longer prefix is tried first
  });

  // Each case in its own fixture: the matrix rows contradict each other.
  test.each<[string, number | null, (f: RepoFixture) => [store: string, cwd: string]]>([
    ["a fork", 12, (f) => [join(f.base, "repo-n"), join(f.base, "repo-n", "src")]],
    ["a nested project", 10, (f) => [join(f.base, "repo-n", "tools", "x"), join(f.base, "repo-n", "tools", "x")]],
    ["a store above the worktree", 13, (f) => [join(f.base, "q"), join(f.base, "q", "wt")]],
    ["a bare layout", 15, (f) => [join(f.base, "bw"), join(f.base, "bw")]],
    ["a directory outside the repository", null, (f) => [addStore(join(f.base, "plain")), join(f.base, "plain")]],
  ])("%s rewrites nothing", (_name, row, pick) => {
    const f = row === null ? createRepoFixture() : buildRow(row);
    try {
      const [store, cwd] = pick(f);
      expect(buildPathContext(store, resolveWorkspace(cwd))).toEqual({ root: slash(store), rewrites: [] });
    } finally {
      f.cleanup();
    }
  });

  test("a worktree root that is or contains the store root is never rewritten", () => {
    addStore(join(m, "sub"));
    wt(join(m, "sub")); // the worktree root IS the store root; the session is in the main checkout
    expect(ctx(join(m, "sub"), m).rewrites.some((r) => r.from === slash(join(m, "sub")))).toBe(false);
  });

  test.skipIf(process.platform === "win32")("a symlinked checkout: the real spelling maps onto the session's spelling", () => {
    addStore(m);
    symlinkSync(m, join(b, "alias"));
    wt(join(b, "repo-x"));
    const context = ctx(join(b, "alias"), join(b, "alias", "src"));
    expect(context.root).toBe(slash(join(b, "alias")));
    expect(context.rewrites).toContainEqual({ from: slash(m), to: slash(join(b, "alias")) });
    expect(context.rewrites).toContainEqual({ from: slash(join(b, "repo-x")), to: slash(join(b, "alias")) });
  });

  test("with a state directory the list comes through the cache", () => {
    addStore(m);
    wt(join(b, "repo-x"));
    buildPathContext(m, resolveWorkspace(m), { stateDir, nowMs: 0 });
    expect(existsSync(worktreeCacheFile(stateDir, join(m, ".git")))).toBe(true);
  });
});
