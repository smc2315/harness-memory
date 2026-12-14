/**
 * Wall-clock median of a pre-tool call through `main()` from a linked worktree that has to rebuild the
 * worktree list (25 worktrees, 300 memories, the cache removed before every call). A session pays this at most
 * once per 10 minutes, or when a worktree is added or removed; every other call is served from the cache.
 * Measured alone (`npm run test:latency`, excluded from `npm test`): the path is a handful of small file reads
 * per worktree, so under the parallel suite it would report disk load, not the hook. Budget
 * `HM_WORKTREE_LATENCY_BUDGET_MS` (default 45 ms; CI sets its own). The blocking guard for the cost model is
 * `test/worktree-cost.test.ts` (exact call counts); the hard gate stays `hm eval:latency`.
 */

import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { worktreeCacheFile } from "../src/core/paths";
import { main } from "../src/hook";
import { claudeStdin, createHarnessFixture, FIXTURE_NOW, generateMemories, type HarnessFixture } from "./helpers/snapshot-fixture";
import { writeLinkedWorktree } from "./helpers/worktree-fixture";

const WORKTREE_BUDGET_MS = Number.parseFloat(process.env.HM_WORKTREE_LATENCY_BUDGET_MS ?? "45");
const RUNS = 21;
const WORKTREES = 25;

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)]!;
}

describe(`pre-tool through main() from a worktree, cache rebuilt on every call (${String(WORKTREES)} worktrees, 300 memories)`, () => {
  let fixture: HarnessFixture;
  let cwd: string;
  let cacheFile: string;

  beforeAll(() => {
    fixture = createHarnessFixture({ memories: generateMemories(300) });
    mkdirSync(join(fixture.root, ".git"), { recursive: true });
    const worktrees = Array.from({ length: WORKTREES }, (_unused, index) => writeLinkedWorktree(fixture.root, join(fixture.root, ".claude", "worktrees", `w${String(index)}`)));
    cwd = worktrees[12]!;
    cacheFile = worktreeCacheFile(fixture.paths.stateDir, join(fixture.root, ".git"));
  });

  afterAll(() => {
    fixture.cleanup();
  });

  test(`median ≤ ${String(WORKTREE_BUDGET_MS)} ms`, async () => {
    let counter = 0;
    const run = async (): Promise<number> => {
      counter += 1;
      rmSync(cacheFile, { force: true });
      const stdin = JSON.stringify(
        claudeStdin({ root: cwd }, "PreToolUse", { cwd, tool_name: "Edit", tool_input: { file_path: join(cwd, "src", "db", "store.ts"), old_string: "a", new_string: "b" }, tool_use_id: `toolu_wt_${String(counter)}` })
      );
      const started = performance.now();
      const outcome = await main(["pre-tool"], { readStdin: async () => stdin, writeStdout: () => undefined, env: {}, cwd: () => cwd, clock: () => FIXTURE_NOW, spawnWorker: null, dense: null });
      const elapsed = performance.now() - started;
      expect(outcome.result).not.toBeNull();
      return elapsed;
    };
    // Warm-up: module caches, regex caches, JIT.
    for (let index = 0; index < 5; index += 1) await run();
    const samples: number[] = [];
    for (let index = 0; index < RUNS; index += 1) samples.push(await run());
    const p50 = median(samples);
    const max = Math.max(...samples);
    // eslint-disable-next-line no-console
    console.info(`pre-tool main() from a worktree: p50 ${p50.toFixed(2)} ms, max ${max.toFixed(2)} ms over ${String(RUNS)} runs / ${String(WORKTREES)} worktrees / 300 memories`);
    expect(p50).toBeLessThanOrEqual(WORKTREE_BUDGET_MS);
    expect((JSON.parse(readFileSync(cacheFile, "utf8")) as { worktrees: unknown[] }).worktrees).toHaveLength(WORKTREES);
  });
});
