/**
 * Wall-clock median of a pre-tool call through `main()` from a linked worktree that has to rebuild the
 * worktree list (25 worktrees, 300 memories, the cache removed before every call). A session pays this at most
 * once per 10 minutes, or when a worktree is added or removed; every other call is served from the cache.
 * Measured alone (`npm run test:latency`, excluded from `npm test`): the path is a handful of small file reads
 * per worktree, so under the parallel suite it would report disk load, not the hook. Budget
 * `HM_WORKTREE_LATENCY_BUDGET_MS` (default 45 ms; CI sets its own). The blocking guard for the cost model is
 * `test/worktree-cost.test.ts` (exact call counts); the hard gate stays `hm eval:latency`.
 *
 * The second suite is the per-call cost of a worktree session as Claude Code pays it: the built
 * `dist/hook.js pre-tool` spawned the way `hm eval:latency` spawns it, against one repository with 25 linked
 * worktrees and a fresh cache, a session in the main checkout interleaved with one in a linked worktree.
 * Budget for the difference of the medians: `HM_WORKTREE_SPAWN_DELTA_BUDGET_MS` (default 15 ms; CI sets its
 * own). Skipped until `npm run build` has produced dist/.
 */

import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { worktreeCacheFile } from "../src/core/paths";
import { buildLatencyFixture, hookEnv, spawnHookProcess, type LatencyFixture } from "../src/eval/latency";
import { main } from "../src/hook";
import { claudeStdin, createHarnessFixture, FIXTURE_NOW, generateMemories, type HarnessFixture } from "./helpers/snapshot-fixture";
import { writeLinkedWorktree } from "./helpers/worktree-fixture";

const WORKTREE_BUDGET_MS = Number.parseFloat(process.env.HM_WORKTREE_LATENCY_BUDGET_MS ?? "45");
const SPAWN_DELTA_BUDGET_MS = Number.parseFloat(process.env.HM_WORKTREE_SPAWN_DELTA_BUDGET_MS ?? "15");
const DIST_HOOK = resolve(__dirname, "..", "dist", "hook.js");
const built = existsSync(DIST_HOOK) && existsSync(resolve(__dirname, "..", "dist", "hook-bundle.js"));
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

describe.skipIf(!built)(`spawned dist/hook.js pre-tool: main checkout against a linked worktree (${String(WORKTREES)} worktrees, fresh cache, 300 memories)`, () => {
  let fixture: LatencyFixture;
  let worktree: string;
  let cacheFile: string;

  beforeAll(async () => {
    fixture = await buildLatencyFixture();
    mkdirSync(join(fixture.root, ".git"), { recursive: true });
    const worktrees = Array.from({ length: WORKTREES }, (_unused, index) => writeLinkedWorktree(fixture.root, join(fixture.root, ".claude", "worktrees", `w${String(index)}`)));
    worktree = worktrees[12]!;
    cacheFile = worktreeCacheFile(fixture.paths.stateDir, join(fixture.root, ".git"));
  }, 60_000);

  afterAll(() => {
    fixture.cleanup();
  });

  test(`median(worktree) - median(main) ≤ ${String(SPAWN_DELTA_BUDGET_MS)} ms`, () => {
    const env = hookEnv();
    let counter = 0;
    const run = (cwd: string, session: string): number => {
      counter += 1;
      const stdin = JSON.stringify({
        session_id: session,
        cwd,
        hook_event_name: "PreToolUse",
        permission_mode: "default",
        tool_name: "Edit",
        tool_input: { file_path: join(cwd, "src", "db", "store.ts"), old_string: "a", new_string: "b" },
        tool_use_id: `wt-spawn-${String(counter)}`,
      });
      const result = spawnHookProcess({ execPath: process.execPath, hookScript: DIST_HOOK, event: "pre-tool", cwd, stdin, env, timeoutMs: 30_000 });
      expect(result.error).toBeNull();
      expect(result.status).toBe(0);
      return result.durationMs;
    };
    // Warm-up: the compile cache, the worktree cache (built by the first worktree call, fresh afterwards).
    for (let index = 0; index < 3; index += 1) {
      run(fixture.root, "wt-spawn-main");
      run(worktree, "wt-spawn-worktree");
    }
    const mainSamples: number[] = [];
    const worktreeSamples: number[] = [];
    for (let index = 0; index < RUNS; index += 1) {
      // Interleaved, alternating which goes first, so drift in machine load falls on both alike.
      if (index % 2 === 0) {
        mainSamples.push(run(fixture.root, "wt-spawn-main"));
        worktreeSamples.push(run(worktree, "wt-spawn-worktree"));
      } else {
        worktreeSamples.push(run(worktree, "wt-spawn-worktree"));
        mainSamples.push(run(fixture.root, "wt-spawn-main"));
      }
    }
    const mainMedian = median(mainSamples);
    const worktreeMedian = median(worktreeSamples);
    // eslint-disable-next-line no-console
    console.info(
      `spawned pre-tool, ${String(RUNS)} runs each / ${String(WORKTREES)} worktrees / fresh cache: main checkout p50 ${mainMedian.toFixed(2)} ms, linked worktree p50 ${worktreeMedian.toFixed(2)} ms, delta ${(worktreeMedian - mainMedian).toFixed(2)} ms`,
    );
    expect((JSON.parse(readFileSync(cacheFile, "utf8")) as { worktrees: unknown[] }).worktrees).toHaveLength(WORKTREES);
    // Both sessions wrote to the one store: the worktree's lines carry its label, the main checkout's `ws=-`.
    const log = readFileSync(fixture.paths.hooksLog, "utf8").split("\n").filter((line) => line.includes(" pre-tool "));
    expect(log.filter((line) => line.includes(" ws=w12 "))).toHaveLength(RUNS + 3);
    expect(log.filter((line) => line.includes(" ws=- "))).toHaveLength(RUNS + 3);
    expect(worktreeMedian - mainMedian).toBeLessThanOrEqual(SPAWN_DELTA_BUDGET_MS);
  }, 120_000);
});
