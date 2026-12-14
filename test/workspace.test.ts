/**
 * The workspace resolver (spec §1): which store and which checkout a cwd belongs to, read from git's own
 * pointer files. Each test builds exactly one tree in its own temp fixture (rows contradict each other).
 */

import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import { isUserLevelDir, nearestStore, repoHash } from "../src/core/paths";
import { readGitPointer, repositoryOf, resolveWorkspace, workspaceLabel, type StoreOrigin } from "../src/core/workspace";
import { addStore, buildRow, createRepoFixture, type RepoFixture } from "./helpers/worktree-fixture";

type Expected = { origin: StoreOrigin; store: string | null; worktree: string | null; main: string | null };
type Path = (b: string, m: string) => string | null;

const row = (origin: StoreOrigin, cwd: Path, store: Path, worktree: Path, main: Path) => ({ origin, cwd, store, worktree, main });
const none: Path = () => null;

const MATRIX: Record<number, ReturnType<typeof row>> = {
  1: row("direct", (_b, m) => join(m, "src"), (_b, m) => m, none, none),
  2: row("direct", (b) => join(b, "plain"), none, none, none),
  3: row("repository", (_b, m) => join(m, ".claude", "worktrees", "n", "src"), (_b, m) => m, (_b, m) => join(m, ".claude", "worktrees", "n"), (_b, m) => m),
  4: row("repository", (b) => join(b, "repo-n"), (_b, m) => m, (b) => join(b, "repo-n"), (_b, m) => m),
  5: row("repository", (b) => join(b, "elsewhere", "wt", "src"), (b) => join(b, "p"), (b) => join(b, "elsewhere", "wt"), (b) => join(b, "p", "repo")),
  6: row("repository", (b) => join(b, "repo-n", "pkg", "src"), (_b, m) => join(m, "pkg"), (b) => join(b, "repo-n"), (_b, m) => m),
  7: row("none", (b) => join(b, "repo-n"), none, (b) => join(b, "repo-n"), (_b, m) => m),
  8: row("repository", (b) => join(b, "repo-n", "sub"), (_b, m) => m, (b) => join(b, "repo-n"), (_b, m) => m),
  9: row("repository", (b) => join(b, "repo-n", "vendor", "c"), (_b, m) => m, (b) => join(b, "repo-n"), (_b, m) => m),
  10: row("nested", (b) => join(b, "repo-n", "tools", "x"), (b) => join(b, "repo-n", "tools", "x"), (b) => join(b, "repo-n"), (_b, m) => m),
  11: row("repository", (b) => join(b, "repo-n"), (_b, m) => m, (b) => join(b, "repo-n"), (_b, m) => m),
  12: row("fork", (b) => join(b, "repo-n", "src"), (b) => join(b, "repo-n"), (b) => join(b, "repo-n"), (_b, m) => m),
  13: row("outside", (b) => join(b, "q", "wt"), (b) => join(b, "q"), (b) => join(b, "q", "wt"), (_b, m) => m),
  14: row("none", (b) => join(b, "repo-n"), none, (b) => join(b, "repo-n"), (_b, m) => m),
  15: row("direct", (b) => join(b, "bw"), (b) => join(b, "bw"), (b) => join(b, "bw"), none),
  16: row("direct", (b) => join(b, "c", "main"), (b) => join(b, "c", "main"), (b) => join(b, "c", "main"), none),
  17: row("repository", (b) => join(b, "inner-wt"), (b) => join(b, "outer"), (b) => join(b, "inner-wt"), (b) => join(b, "outer-wt", "inner")),
  18: row("repository", (b) => join(b, "p", "wt", "src"), (b) => join(b, "p"), (b) => join(b, "p", "wt"), (b) => join(b, "p", "repo")),
  19: row("direct", (b) => join(b, "sep", "src"), (b) => join(b, "sep"), none, none),
  20: row("direct", (b) => join(b, "sub-wt"), none, (b) => join(b, "sub-wt"), none),
};

function withFixture<T>(build: () => RepoFixture, run: (f: RepoFixture) => T): T {
  const f = build();
  try {
    return run(f);
  } finally {
    f.cleanup();
  }
}

function withUserHome<T>(value: string, run: () => T): T {
  const saved = process.env.HARNESS_MEMORY_HOME;
  process.env.HARNESS_MEMORY_HOME = value;
  try {
    return run();
  } finally {
    if (saved === undefined) delete process.env.HARNESS_MEMORY_HOME;
    else process.env.HARNESS_MEMORY_HOME = saved;
  }
}

describe("resolveWorkspace: the resolver matrix", () => {
  test.each(Object.keys(MATRIX).map(Number))("row %i", (n) => {
    withFixture(
      () => buildRow(n),
      (f) => {
        const spec = MATRIX[n]!;
        const cwd = spec.cwd(f.base, f.main)!;
        mkdirSync(cwd, { recursive: true });
        const ws = resolveWorkspace(cwd);
        const expected: Expected = {
          origin: spec.origin,
          store: spec.store(f.base, f.main),
          worktree: spec.worktree(f.base, f.main),
          main: spec.main(f.base, f.main),
        };
        expect({ origin: ws.origin, store: ws.store, worktree: ws.worktree, main: ws.main }).toEqual(expected);
        // `commonDir` is set exactly when `worktree` is (M1.4).
        expect(ws.commonDir !== null).toBe(ws.worktree !== null);
      },
    );
  });
});

describe("resolveWorkspace", () => {
  test("commonDir is set whenever worktree is, and cwd is the resolved input", () => {
    withFixture(
      () => buildRow(4),
      (f) => {
        const sibling = join(f.base, "repo-n");
        const ws = resolveWorkspace(join(sibling, "."));
        expect(ws.commonDir).toBe(join(f.main, ".git"));
        expect(ws.cwd).toBe(sibling);
      },
    );
  });
});

describe("the user-level directory", () => {
  // The project store ABOVE the fake home keeps the walk inside the fixture (Global Constraints):
  // "skipped" is asserted as "the walk went on to `outer`", never as "nothing was found".
  function buildHomeTree(): RepoFixture & { outer: string; home: string } {
    const f = createRepoFixture();
    const outer = addStore(join(f.base, "outer"));
    const home = join(outer, "home");
    mkdirSync(join(home, ".harness-memory"), { recursive: true });
    mkdirSync(join(home, "proj"));
    return { ...f, outer, home };
  }

  test("the user-level directory is never a store, however it is spelled", () => {
    const t = buildHomeTree();
    try {
      withUserHome(join(t.home, ".harness-memory"), () => {
        expect(nearestStore(join(t.home, "proj"))).toBe(t.outer);
        expect(nearestStore(t.home)).toBe(t.outer);
        expect(resolveWorkspace(join(t.home, "proj"))).toMatchObject({ origin: "direct", store: t.outer, worktree: null });
        expect(isUserLevelDir(join(t.home, ".harness-memory"))).toBe(true);
        expect(isUserLevelDir(join(t.outer, ".harness-memory"))).toBe(false);
      });
    } finally {
      t.cleanup();
    }
  });

  test.runIf(process.platform === "win32")("the user-level directory is never a store, also in another case on Windows", () => {
    const t = buildHomeTree();
    try {
      withUserHome(join(t.home, ".harness-memory").toUpperCase(), () => {
        expect(nearestStore(join(t.home, "proj"))).toBe(t.outer);
      });
    } finally {
      t.cleanup();
    }
  });

  test.skipIf(process.platform === "win32")("the user-level directory is never a store, also through a symlink", () => {
    const t = buildHomeTree();
    try {
      symlinkSync(t.home, join(t.outer, "link"));
      withUserHome(join(t.home, ".harness-memory"), () => {
        expect(nearestStore(join(t.outer, "link", "proj"))).toBe(t.outer);
      });
    } finally {
      t.cleanup();
    }
  });
});

// Review Focus 1
describe("pointer files that cannot be trusted", () => {
  test.each([
    ["empty file", ""],
    ["binary", "\u0000\u0001\u0002gitdir"],
    ["gitdir to a missing directory", "gitdir: /definitely/not/here\n"],
  ])("a .git file that is not a pointer (%s) is not a linked worktree", (_name, content) => {
    withFixture(createRepoFixture, (f) => {
      const x = addStore(join(f.base, "x"));
      writeFileSync(join(x, ".git"), content);
      expect(readGitPointer(x)).toBeNull();
      expect(resolveWorkspace(x)).toMatchObject({ origin: "direct", store: x, worktree: null });
    });
  });

  test("a commondir whose target is gone is not a linked worktree", () => {
    withFixture(
      () => buildRow(4),
      (f) => {
        const sibling = join(f.base, "repo-n");
        writeFileSync(join(f.main, ".git", "worktrees", "repo-n", "commondir"), "../../gone\n");
        addStore(sibling);
        expect(readGitPointer(sibling)).toMatchObject({ commonDir: null });
        expect(resolveWorkspace(sibling)).toMatchObject({ origin: "direct", store: sibling, worktree: null });
      },
    );
  });

  test("CRLF line endings and a BOM in the pointer files still resolve", () => {
    withFixture(
      () => buildRow(4),
      (f) => {
        const sibling = join(f.base, "repo-n");
        const entry = join(f.main, ".git", "worktrees", "repo-n");
        writeFileSync(join(sibling, ".git"), `\uFEFFgitdir: ${entry}\r\n`);
        writeFileSync(join(entry, "commondir"), "../..\r\n");
        expect(resolveWorkspace(sibling)).toMatchObject({ origin: "repository", store: f.main });
      },
    );
  });

  test("a cwd that does not exist resolves through its existing ancestors and never throws", () => {
    withFixture(
      () => buildRow(4),
      (f) => {
        const sibling = join(f.base, "repo-n");
        expect(resolveWorkspace(join(sibling, "gone", "deeper"))).toMatchObject({ origin: "repository", store: f.main });
      },
    );
  });
});

type Repo = { main: string; commonDir: string } | null;
test.each<[string, number, (f: RepoFixture) => string, (f: RepoFixture) => Repo]>([
  ["a linked worktree belongs to its repository", 4, (f) => join(f.base, "repo-n"), (f) => ({ main: f.main, commonDir: join(f.main, ".git") })],
  ["a main checkout is its own repository", 1, (f) => join(f.main, "src"), (f) => ({ main: f.main, commonDir: join(f.main, ".git") })],
  ["a fork has none", 12, (f) => join(f.base, "repo-n", "src"), () => null],
  ["a nested store has none", 10, (f) => join(f.base, "repo-n", "tools", "x"), () => null],
  ["a store outside the repository has none", 13, (f) => join(f.base, "q", "wt"), () => null],
  ["a bare layout has none", 15, (f) => join(f.base, "bw"), () => null],
])("repositoryOf: %s (row %i)", (_name, rowNumber, cwd, expected) => {
  const f = buildRow(rowNumber);
  try {
    expect(repositoryOf(resolveWorkspace(cwd(f)))).toEqual(expected(f));
  } finally {
    f.cleanup();
  }
});
// A plain directory (row 2) is not asserted here: its answer depends on whether some ancestor of the temp directory
// happens to be a git checkout, which a test cannot control.

test.skipIf(process.platform === "win32")("repoHash is the same through a symlink", () => {
  withFixture(createRepoFixture, (f) => {
    symlinkSync(f.main, join(f.base, "alias"));
    expect(repoHash(join(f.base, "alias"))).toBe(repoHash(f.main));
  });
});

// Review Focus 3
test.each([
  ["/x/repo-feat a=b", "repo-feat_a_b"],
  ["/x/" + "a".repeat(60), "a".repeat(40)],
  ["/x/-", "_"],
  ["/x/작업 트리", "작업_트리"],
])("workspaceLabel(%s) is %s", (worktree, label) => {
  expect(workspaceLabel({ cwd: worktree, origin: "repository", store: "/x/repo", worktree, main: "/x/repo", commonDir: "/x/repo/.git" })).toBe(label);
});

test("workspaceLabel: a drive or file-system root gives _, no worktree gives null", () => {
  const root = process.platform === "win32" ? "C:\\" : "/";
  expect(workspaceLabel({ cwd: root, origin: "fork", store: root, worktree: root, main: "/m", commonDir: "/m/.git" })).toBe("_");
  expect(workspaceLabel({ cwd: "/x", origin: "direct", store: "/x", worktree: null, main: null, commonDir: null })).toBeNull();
  expect(workspaceLabel(null)).toBeNull();
});
