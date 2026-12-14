/**
 * Cost model of the worktree list (rc.5 §2.2), counted instead of timed: `node:fs` is wrapped so every call
 * the list and its cache make is recorded with its path. A fresh cache costs a fixed handful of calls and
 * touches no worktree; a stale one costs a pinned number of calls per worktree and never reads `commondir`
 * (096f9d6). A hook call from inside a linked worktree (`resolveWorkspace`, then `buildPathContext`) costs a
 * pinned number of calls that does not grow with the number of worktrees. The wall-clock medians are
 * `test/worktree-latency.test.ts`, run alone (the stale rebuild in process, and the spawned hook in a main
 * checkout against a linked worktree); the hard gate stays `hm eval:latency`. The mock is file-wide, hence its
 * own file (as `recall-hot-path.test.ts`).
 */

import { afterEach, describe, expect, test, vi } from "vitest";

const recorded = vi.hoisted(() => ({ calls: [] as Array<{ fn: string; path: string }> }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const record = (fn: string, file: unknown): void => {
    if (typeof file === "string") recorded.calls.push({ fn, path: file });
    else if (file instanceof URL) recorded.calls.push({ fn, path: file.pathname });
    else recorded.calls.push({ fn, path: String(file) });
  };
  const wrap =
    <A extends unknown[], R>(fn: string, original: (...args: A) => R) =>
    (...args: A): R => {
      record(fn, args[0]);
      return original(...args);
    };
  // `realPath` calls `realpathSync.native`; the wrapper keeps that property (wrapped too).
  const realpathSync = Object.assign(wrap("realpathSync", actual.realpathSync), { native: wrap("realpathSync.native", actual.realpathSync.native) });
  const mocked = {
    ...actual,
    readFileSync: wrap("readFileSync", actual.readFileSync),
    statSync: wrap("statSync", actual.statSync),
    lstatSync: wrap("lstatSync", actual.lstatSync),
    existsSync: wrap("existsSync", actual.existsSync),
    readdirSync: wrap("readdirSync", actual.readdirSync),
    realpathSync,
    writeFileSync: wrap("writeFileSync", actual.writeFileSync),
    renameSync: wrap("renameSync", actual.renameSync),
  };
  return { ...mocked, default: mocked };
});

import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { resolvePaths, worktreeCacheFile } from "../src/core/paths";
import { buildPathContext, loadWorktrees, resolveWorkspace } from "../src/core/workspace";
import { addStore, createRepoFixture, writeLinkedWorktree, type RepoFixture } from "./helpers/worktree-fixture";

const NOW_MS = Date.parse("2026-11-08T12:00:00.000Z");
/**
 * Calls per worktree in a stale rebuild (`listLinkedWorktrees`), counted from the code and the recording:
 *   readFileSync         <commonDir>/worktrees/<name>/gitdir
 *   statSync             <worktree>/.git                (is it a file)
 *   readFileSync         <worktree>/.git                (the `gitdir:` pointer)
 *   statSync             <commonDir>/worktrees/<name>   (the pointer names a directory)
 *   realpathSync.native  <commonDir>/worktrees/<name>   (pathKey of the pointer's gitdir)
 *   realpathSync.native  <commonDir>/worktrees/<name>   (pathKey of the entry)
 *   realpathSync.native  <worktree>                     (the entry's `real` spelling)
 * Every path exists, so `realPath` never falls back to `realpathSync`: the count is the same on every platform.
 */
const K = 7;

interface Tree {
  fixture: RepoFixture;
  commonDir: string;
  stateDir: string;
  worktrees: string[];
}

const trees: Tree[] = [];

function slash(path: string): string {
  return path.replace(/\\/g, "/");
}

function buildTree(count: number): Tree {
  const fixture = createRepoFixture();
  const stateDir = join(fixture.base, "state");
  mkdirSync(stateDir, { recursive: true });
  const worktrees = Array.from({ length: count }, (_unused, index) => writeLinkedWorktree(fixture.main, join(fixture.main, ".claude", "worktrees", `w${String(index)}`)));
  const tree = { fixture, commonDir: join(fixture.main, ".git"), stateDir, worktrees };
  trees.push(tree);
  return tree;
}

/** The calls `fn` makes, with the recording cleared first. */
function record<T>(fn: () => T): { result: T; calls: Array<{ fn: string; path: string }> } {
  recorded.calls.length = 0;
  const result = fn();
  return { result, calls: recorded.calls.splice(0) };
}

function staleLoad(tree: Tree) {
  rmSync(worktreeCacheFile(tree.stateDir, tree.commonDir), { force: true });
  return record(() => loadWorktrees(tree.stateDir, tree.commonDir, NOW_MS));
}

afterEach(() => {
  for (const tree of trees.splice(0)) tree.fixture.cleanup();
});

describe("worktree list cost (rc.5 §2.2)", () => {
  test("a fresh cache is O(1): a fixed number of calls, none under a worktree entry or a worktree root", () => {
    const tree = buildTree(25);
    const first = staleLoad(tree);
    expect(first.result).toHaveLength(25);
    const second = record(() => loadWorktrees(tree.stateDir, tree.commonDir, NOW_MS));
    expect(second.result).toEqual(first.result);
    const touched = second.calls.filter(({ path }) => {
      const p = slash(path).toLowerCase();
      return p.startsWith(`${slash(join(tree.commonDir, "worktrees")).toLowerCase()}/`) || tree.worktrees.some((wt) => p === slash(wt).toLowerCase() || p.startsWith(`${slash(wt).toLowerCase()}/`));
    });
    expect(touched).toEqual([]);
    // statSync <commonDir>/worktrees (mtime); realpathSync.native <commonDir> (once: the cache file name and
    // the cache's common_dir check, which matches as the same string); readFileSync <cache file>.
    expect(second.calls.map(({ fn }) => fn)).toEqual(["statSync", "realpathSync.native", "readFileSync"]);
    expect(second.calls.length).toBeLessThanOrEqual(3);
  });

  test("a stale cache is linear: K calls per worktree over a fixed base", () => {
    const small = staleLoad(buildTree(25));
    const large = staleLoad(buildTree(50));
    expect(small.result).toHaveLength(25);
    expect(large.result).toHaveLength(50);
    const k = (large.calls.length - small.calls.length) / 25;
    expect(k).toBeLessThanOrEqual(K);
    expect(large.calls.length - small.calls.length).toBe(25 * K);
    // Fixed base: statSync <commonDir>/worktrees; realpathSync.native <commonDir>; readFileSync <cache file>
    // (absent); readdirSync <commonDir>/worktrees; writeFileSync <cache>.tmp-<pid>; renameSync to <cache file>.
    expect(small.calls.length).toBe(6 + 25 * K);
  });

  test("a stale rebuild never reads commondir; the recording sees every gitdir read (positive control)", () => {
    const tree = buildTree(25);
    const { calls } = staleLoad(tree);
    expect(calls.filter(({ path }) => slash(path).endsWith("/commondir"))).toEqual([]);
    const gitdirReads = calls.filter(({ fn, path }) => fn === "readFileSync" && slash(path).endsWith("/gitdir"));
    expect(gitdirReads).toHaveLength(25);
  });

  describe("a hook call from inside a linked worktree (resolveWorkspace, then buildPathContext)", () => {
    /** The number of ancestors of `path` (its parent, its parent's parent, ... up to the file-system root). */
    function ancestorCount(path: string): number {
      let count = 0;
      for (let current = path; dirname(current) !== current; current = dirname(current)) count += 1;
      return count;
    }

    /** One hook call's resolution, with the cache made fresh by a first call; HARNESS_MEMORY_HOME is a real directory below the store. */
    function hookCall(count: number) {
      const tree = buildTree(count);
      addStore(tree.fixture.main);
      const home = join(tree.fixture.main, "fake-home", ".harness-memory");
      mkdirSync(home, { recursive: true });
      const cwd = join(tree.worktrees[3]!, "src");
      mkdirSync(cwd, { recursive: true });
      const stateDir = resolvePaths(tree.fixture.main).stateDir;
      mkdirSync(stateDir, { recursive: true });
      const saved = process.env.HARNESS_MEMORY_HOME;
      process.env.HARNESS_MEMORY_HOME = home;
      try {
        const call = () => {
          const ws = resolveWorkspace(cwd);
          return { ws, context: buildPathContext(ws.store!, ws, { stateDir, nowMs: NOW_MS }) };
        };
        const warm = call();
        expect(warm.ws.origin).toBe("repository");
        return { tree, cwd, ...record(call) };
      } finally {
        if (saved === undefined) delete process.env.HARNESS_MEMORY_HOME;
        else process.env.HARNESS_MEMORY_HOME = saved;
      }
    }

    test("a fixed number of calls, the same for 25 and 50 worktrees, none under another worktree's entry", () => {
      const small = hookCall(25);
      const large = hookCall(50);
      expect(small.result.ws.store).toBe(small.tree.fixture.main);
      expect(small.result.context.rewrites.length).toBeGreaterThan(0);
      for (const { tree, calls } of [small, large]) {
        const base = slash(tree.fixture.base).toLowerCase();
        const inside = calls.filter(({ path }) => slash(path).toLowerCase().startsWith(`${base}/`));
        const outside = calls.filter(({ path }) => !slash(path).toLowerCase().startsWith(`${base}/`));
        // Above the fixture only one walk reaches: `findLinkedWorktree` from the main checkout (looking up the
        // repository's store), one `statSync <ancestor>/.git` per ancestor of the fixture base.
        expect(outside.every(({ fn, path }) => fn === "statSync" && slash(path).endsWith("/.git"))).toBe(true);
        expect(outside).toHaveLength(ancestorCount(tree.fixture.base));
        // Inside the fixture (cwd = <w3>/src, store at <main>), counted from the code and the recording:
        //   resolveWorkspace(<w3>/src)                                                                     15
        //     findLinkedWorktree: statSync <w3>/src/.git, <w3>/.git; readGitPointer(<w3>): statSync +
        //       readFileSync <w3>/.git, statSync <entry w3>, readFileSync <entry w3>/commondir, statSync <main>/.git
        //     nearestStore: statSync .harness-memory at <w3>/src, <w3>, worktrees, .claude, <main>; isUserLevelDir:
        //       realpathSync.native <main>/.harness-memory and the fake home
        //     mainCheckoutOf: readFileSync <main>/.git/config
        //   resolveAt(<main>/src): statSync .git at <main>/src, <main>, <base> (then the ancestors above);
        //     nearestStore: statSync .harness-memory at <main>/src, <main>; realpathSync.native ×2 as above   7
        //   buildPathContext: realpathSync.native <main> (store), <main> (main checkout); loadWorktrees:
        //     statSync <main>/.git/worktrees, realpathSync.native <main>/.git (once: cache file name and the
        //     cache's common_dir check), readFileSync <cache file>; realpathSync.native <w3> (its real spelling)  6
        expect(inside).toHaveLength(28);
        const entries = slash(join(tree.commonDir, "worktrees")).toLowerCase();
        const own = `${entries}/w3`;
        const others = inside.filter(({ path }) => {
          const p = slash(path).toLowerCase();
          return p.startsWith(`${entries}/`) && p !== own && !p.startsWith(`${own}/`);
        });
        expect(others).toEqual([]);
      }
      expect(large.calls.length).toBe(small.calls.length);
    });
  });
});
