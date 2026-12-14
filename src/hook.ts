/**
 * Hook bundle entry (`dist/hook-bundle.js`, loaded by the `dist/hook.js` launcher): `main(argv, io)`
 * reads Claude Code's stdin, normalizes it, runs the host-neutral hook core and prints exactly one
 * JSON object (nothing for the silent events). It never throws, never exits non-zero and never opens
 * SQLite (spec §6.2 steps 0–1, §8.6, §9.4 F4/F5).
 */

import type { DenseClient } from "./activation/before-model";
import type { SpawnWorkerFn } from "./activation/snapshot-reader";
import { createRuntime, runHook, summarizeHookResult, type HookResult } from "./adapters/hook-core";
import { appendHookLog, describeError, readStdin, writeStdout } from "./adapters/hook-io";
import { isHookEvent, normalizeClaudeCode, parseClaudeCodeStdin, renderClaudeCode, SILENT_EVENTS } from "./adapters/hosts/claude-code";
import { loadConfig } from "./core/config";
import type { HookRunSummary, HookStdout } from "./core/hook-types";
import { isUserLevelDir, resolvePaths, type HarnessPaths } from "./core/paths";
import { resolveWorkspace, workspaceLabel, type Workspace } from "./core/workspace";
import type { HookEvent } from "./core/vocabulary";

export interface HookMainIo {
  readStdin(): Promise<string>;
  writeStdout(output: HookStdout | null): void;
  env: NodeJS.ProcessEnv;
  cwd(): string;
  clock(): string;
  /** Injected for tests; `undefined` uses the detached worker, `null` disables spawning. */
  spawnWorker?: SpawnWorkerFn | null;
  dense?: DenseClient | null;
  appendLog(paths: HarnessPaths, summary: HookRunSummary, detail: unknown, options: { debug: boolean; max_bytes: number; rotations: number; now: string }): void;
}

export interface HookMainOutcome {
  /** What was printed (null = nothing printed). */
  stdout: HookStdout | null;
  result: HookResult | null;
}

const defaultIo: HookMainIo = {
  readStdin: () => readStdin(),
  writeStdout: (output) => writeStdout(output),
  env: process.env,
  cwd: () => process.cwd(),
  clock: () => new Date().toISOString(),
  appendLog: (paths, summary, detail, options) =>
    appendHookLog(paths, summary, { debug: options.debug, detail, maxBytes: options.max_bytes, rotations: options.rotations, now: options.now }),
};

/** Runs one hook invocation end to end. Resolves (never rejects) with what was printed. */
export async function main(argv: readonly string[], overrides: Partial<HookMainIo> = {}): Promise<HookMainOutcome> {
  const io: HookMainIo = { ...defaultIo, ...overrides };
  const started = Date.now();
  const argvEvent: HookEvent | null = isHookEvent(argv[0]) ? argv[0] : null;
  const silent = argvEvent !== null && SILENT_EVENTS.has(argvEvent);
  const emit = (output: HookStdout | null): HookStdout | null => {
    const printed = silent ? null : (output ?? {});
    io.writeStdout(printed);
    return printed;
  };

  // Recursion guard 1: hooks fired inside a nested `claude -p` exit before reading anything.
  if (io.env.HARNESS_MEMORY_DISABLE === "1") return { stdout: null, result: null };

  let paths: HarnessPaths | null = null;
  let ws: string | null = null;
  let logConfig = { debug: io.env.HARNESS_MEMORY_DEBUG === "1", max_bytes: 5 * 1024 * 1024, rotations: 3 };
  /** The workspace whose store serves `cwd`; the user-level directory is never a project store (spec §3.2). */
  const locate = (cwd: string): Workspace | null => {
    const resolved = resolveWorkspace(cwd);
    return resolved.store === null || isUserLevelDir(resolvePaths(resolved.store).dir) ? null : resolved;
  };
  const logFailure = (event: HookEvent, status: HookRunSummary["status"], detail: unknown): void => {
    if (paths === null) return;
    try {
      io.appendLog(
        paths,
        { event, status, duration_ms: Date.now() - started, gen: null, activated: 0, suppressed: 0, decision: "none", delivery: "none", ws },
        detail,
        { ...logConfig, now: io.clock() }
      );
    } catch {
      // never let logging fail the hook
    }
  };

  try {
    const raw = await io.readStdin();
    const stdin = parseClaudeCodeStdin(raw);
    if (stdin === null) {
      const located = locate(io.cwd());
      if (located !== null) {
        paths = resolvePaths(located.store!);
        ws = workspaceLabel(located);
      }
      logFailure(argvEvent ?? "pre-tool", "bad_stdin", { bytes: raw.length });
      return { stdout: emit({}), result: null };
    }

    const input = normalizeClaudeCode(stdin, argvEvent);
    if (input === null) return { stdout: emit({}), result: null };

    const located = locate(input.cwd) ?? locate(io.cwd());
    if (located === null) return { stdout: emit({}), result: null };
    paths = resolvePaths(located.store!);
    ws = workspaceLabel(located);
    const config = loadConfig(paths.config);
    logConfig = { debug: logConfig.debug || config.log.debug, max_bytes: config.log.max_bytes, rotations: config.log.rotations };

    const runtime = createRuntime(paths, config, { clock: io.clock, spawnWorker: io.spawnWorker, dense: io.dense, workspace: located });
    const result = await runHook(input.event, input, runtime);
    const output = renderClaudeCode(result);
    const printed = SILENT_EVENTS.has(input.event) ? null : (output ?? {});
    io.writeStdout(printed);
    try {
      io.appendLog(paths, { ...summarizeHookResult(result, Date.now() - started), ws }, result.detail, { ...logConfig, now: io.clock() });
    } catch {
      // never let logging fail the hook
    }
    return { stdout: printed, result };
  } catch (error) {
    logFailure(argvEvent ?? "pre-tool", `error:${describeError(error).slice(0, 40).replace(/[^A-Za-z0-9_]/g, "_")}`, { error: describeError(error) });
    return { stdout: emit({}), result: null };
  }
}
