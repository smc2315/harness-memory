/**
 * One writer of fake linked-worktree trees, shared by the replay scenarios and the tests. A linked worktree
 * is three small files (what `git worktree add` writes), so nothing here runs `git`:
 *
 *   <main>/.git/worktrees/<name>/commondir   "../..\n"
 *   <main>/.git/worktrees/<name>/gitdir      "<worktree>/.git\n"
 *   <worktree>/.git                          "gitdir: <main>/.git/worktrees/<name>\n"
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

/**
 * Writes the three pointer files above (creating directories, including <main>/.git) and returns `worktree`.
 * The paths go into the pointer files exactly as given (no normalisation), so a test controls the spelling.
 */
export function writeLinkedWorktree(main: string, worktree: string, name: string = basename(worktree)): string {
  const entry = join(main, ".git", "worktrees", name);
  mkdirSync(entry, { recursive: true });
  mkdirSync(worktree, { recursive: true });
  writeFileSync(join(entry, "commondir"), "../..\n");
  writeFileSync(join(entry, "gitdir"), `${worktree}/.git\n`);
  writeFileSync(join(worktree, ".git"), `gitdir: ${main}/.git/worktrees/${name}\n`);
  return worktree;
}
