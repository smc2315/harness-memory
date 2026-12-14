/**
 * Fake git trees for the workspace resolver: a temp base with an empty main checkout, project stores, and
 * the rows of the Task 1 resolver matrix (`buildRow`). Every test builds exactly one row in its own fixture:
 * rows contradict each other (row 4 has a repository store, row 12 must not).
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeLinkedWorktree } from "../../src/eval/replay/worktree-fixture";

export { writeLinkedWorktree } from "../../src/eval/replay/worktree-fixture";

export interface RepoFixture {
  base: string;
  main: string;
  cleanup(): void;
}

/**
 * base = realpathSync.native(mkdtempSync(join(tmpdir(), "hm-wt-"))); main = <base>/repo with an empty .git/ directory.
 * The native call expands 8.3 short names on Windows runners, so the fixture's spelling equals `realPath` (D3).
 */
export function createRepoFixture(): RepoFixture {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "hm-wt-")));
  const main = join(base, "repo");
  mkdirSync(join(main, ".git"), { recursive: true });
  return { base, main, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

/** mkdir -p <root>/.harness-memory; returns root. */
export function addStore(root: string): string {
  mkdirSync(join(root, ".harness-memory"), { recursive: true });
  return root;
}

function writeFile(path: string, content: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

/** Pointer files of a linked worktree whose common directory `commonDir` is not `<main>/.git` (bare, submodule). */
function writeWorktreeEntry(commonDir: string, name: string, worktree: string): void {
  const entry = join(commonDir, "worktrees", name);
  mkdirSync(entry, { recursive: true });
  mkdirSync(worktree, { recursive: true });
  writeFileSync(join(entry, "commondir"), "../..\n");
  writeFileSync(join(entry, "gitdir"), `${worktree}/.git\n`);
  writeFileSync(join(worktree, ".git"), `gitdir: ${entry}\n`);
}

/** Builds one row of the Task 1 resolver matrix in a fresh createRepoFixture() and returns it (Tasks 1 and 4). */
export function buildRow(row: number): RepoFixture {
  const fixture = createRepoFixture();
  const b = fixture.base;
  const m = fixture.main;
  const wt = (path: string): string => writeLinkedWorktree(m, path);
  switch (row) {
    case 1:
      addStore(m);
      break;
    case 2:
      break;
    case 3:
      addStore(m);
      wt(join(m, ".claude", "worktrees", "n"));
      break;
    case 4:
      addStore(m);
      wt(join(b, "repo-n"));
      break;
    case 5:
      mkdirSync(join(b, "p", "repo", ".git"), { recursive: true });
      addStore(join(b, "p"));
      writeLinkedWorktree(join(b, "p", "repo"), join(b, "elsewhere", "wt"));
      break;
    case 6:
    case 7:
      addStore(join(m, "pkg"));
      wt(join(b, "repo-n"));
      break;
    case 8: {
      addStore(m);
      wt(join(b, "repo-n"));
      const moduleDir = join(m, ".git", "modules", "sub");
      mkdirSync(moduleDir, { recursive: true });
      writeFile(join(b, "repo-n", "sub", ".git"), `gitdir: ${moduleDir}\n`);
      break;
    }
    case 9:
      addStore(m);
      wt(join(b, "repo-n"));
      mkdirSync(join(b, "repo-n", "vendor", "c", ".git"), { recursive: true });
      break;
    case 10:
      addStore(m);
      wt(join(b, "repo-n"));
      addStore(join(b, "repo-n", "tools", "x"));
      break;
    case 11:
      addStore(m);
      wt(join(b, "repo-n"));
      addStore(join(b, "repo-n"));
      break;
    case 12:
      wt(join(b, "repo-n"));
      addStore(join(b, "repo-n"));
      break;
    case 13:
      wt(join(b, "q", "wt"));
      addStore(join(b, "q"));
      break;
    case 14:
      wt(join(b, "repo-n"));
      break;
    case 15:
      writeWorktreeEntry(join(b, "bare.git"), "bw", join(b, "bw"));
      addStore(join(b, "bw"));
      break;
    case 16:
      writeFile(join(b, "c", ".git", "config"), "[core]\n\tbare = true\n");
      writeLinkedWorktree(join(b, "c"), join(b, "c", "main"));
      addStore(join(b, "c", "main"));
      break;
    case 17:
      mkdirSync(join(b, "outer", ".git"), { recursive: true });
      addStore(join(b, "outer"));
      writeLinkedWorktree(join(b, "outer"), join(b, "outer-wt"));
      mkdirSync(join(b, "outer-wt", "inner", ".git"), { recursive: true });
      writeLinkedWorktree(join(b, "outer-wt", "inner"), join(b, "inner-wt"));
      break;
    case 18:
      mkdirSync(join(b, "p", "repo", ".git"), { recursive: true });
      addStore(join(b, "p"));
      writeLinkedWorktree(join(b, "p", "repo"), join(b, "p", "wt"));
      break;
    case 19:
      writeFile(join(b, "sep", ".git"), `gitdir: ${b}/sep.git\n`);
      mkdirSync(join(b, "sep.git"), { recursive: true });
      addStore(join(b, "sep"));
      break;
    case 20:
      writeWorktreeEntry(join(b, "super", ".git", "modules", "sub"), "sw", join(b, "sub-wt"));
      addStore(join(b, "super"));
      break;
    default:
      fixture.cleanup();
      throw new Error(`buildRow: no row ${row}`);
  }
  return fixture;
}
