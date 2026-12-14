/**
 * The resolver and the worktree list against real `git worktree` output (rc.5 §12). Tasks 1-5 test them on
 * hand-written pointer files; this suite lets git write them (nested under `.claude/worktrees/` and as a
 * sibling directory) and checks that every checkout uses the repository's one store, writes the same refs
 * and fires the same rules (D20: no extraction worker runs here; replay `s17` drives both directions).
 * Skipped when `git` is not on PATH. git never reads or writes the developer's configuration: system and
 * global config are switched off and identity comes from `-c` options.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { findExecutable } from "../src/cli/lib/paths";
import type { ClaudeCodeHookStdin } from "../src/core/hook-types";
import { pathKey } from "../src/core/paths";
import { listLinkedWorktrees, resolveWorkspace } from "../src/core/workspace";
import { main } from "../src/hook";
import { bashStdin, claudeStdin, createHarnessFixture, FIXTURE_NOW, fixtureMemory, writeStdin, type HarnessFixture } from "./helpers/snapshot-fixture";

const GIT = findExecutable(process.platform === "win32" ? ["git.exe"] : ["git"]);
const TIMEOUT = 30_000;

// The `seedPitfall` and `envPolicy` rows of test/hook-core.test.ts.
const softDenyNpmTest = fixtureMemory({
  id: "22222222-seed-pitfall",
  type: "pitfall",
  authority: "auto",
  enforcement: "soft_deny",
  knowledge_kind: "correction",
  summary: "Run scripts/seed.js before the test script",
  details: "The integration tests read seeded rows; without the seed step the suite fails with empty tables.",
  signature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pm test" },
  lifecycle_triggers: ["before_tool", "before_model"],
  aliases: ["시드 스크립트", "테스트 전 시드", "seed first"],
  importance: 0.7,
  confidence: 0.85,
});

const confirmEnvWrite = fixtureMemory({
  id: "11111111-env-policy",
  type: "policy",
  authority: "human",
  enforcement: "confirm",
  policy_subtype: "hard",
  knowledge_kind: "manual",
  summary: "Never write secrets into .env files from the agent",
  details: "Secrets go through the vault CLI; .env edits need a human.",
  signature: { tool: "write|edit", target: "path", pattern_kind: "glob", pattern: "**/.env*" },
  lifecycle_triggers: ["before_tool"],
  importance: 0.9,
  confidence: 0.95,
});

describe.skipIf(GIT === null)("real git worktrees (rc.5 §12)", () => {
  let fixture: HarnessFixture;
  let nested: string;
  let sibling: string;
  let gitEnv: NodeJS.ProcessEnv;

  function git(args: readonly string[], cwd: string): string {
    const run = spawnSync(
      GIT!,
      ["-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args],
      { cwd, encoding: "utf8", env: gitEnv, windowsHide: true }
    );
    if (run.status !== 0) throw new Error(`git ${args.join(" ")} exited ${String(run.status)}: ${run.stderr ?? ""}${run.error?.message ?? ""}`);
    return run.stdout;
  }

  function hook(event: string, cwd: string, stdin: ClaudeCodeHookStdin) {
    return main([event], {
      readStdin: async () => JSON.stringify(stdin),
      writeStdout: () => undefined,
      env: {},
      cwd: () => cwd,
      clock: () => FIXTURE_NOW,
      spawnWorker: null,
      dense: null,
    });
  }

  beforeAll(() => {
    fixture = createHarnessFixture({ memories: [softDenyNpmTest, confirmEnvWrite] });
    const emptyConfig = join(fixture.root, ".gitconfig-empty");
    writeFileSync(emptyConfig, "");
    gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: emptyConfig };
    // An outer git invocation (a hook, a rebase) would point every command here at its own repository.
    for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_CEILING_DIRECTORIES"]) delete gitEnv[name];
    git(["init", "-q"], fixture.root);
    writeFileSync(join(fixture.root, "README.md"), "fixture\n");
    git(["add", "README.md"], fixture.root);
    git(["commit", "-q", "-m", "init"], fixture.root);
    nested = join(fixture.root, ".claude", "worktrees", "n");
    sibling = `${fixture.root}-s`;
    git(["worktree", "add", "-q", nested, "-b", "wt-n"], fixture.root);
    git(["worktree", "add", "-q", sibling, "-b", "wt-s"], fixture.root);
  }, TIMEOUT);

  afterAll(() => {
    fixture?.cleanup();
    if (sibling !== undefined) rmSync(sibling, { recursive: true, force: true });
  });

  test("the resolver and the worktree list agree with git", () => {
    for (const wt of [nested, sibling]) {
      const ws = resolveWorkspace(join(wt, "src"));
      expect(ws.origin).toBe("repository");
      expect([pathKey(ws.store!), pathKey(ws.main!), pathKey(ws.worktree!)]).toEqual([pathKey(fixture.root), pathKey(fixture.root), pathKey(wt)]);
    }
    expect(
      listLinkedWorktrees(join(fixture.root, ".git"))
        .map((w) => pathKey(w.root))
        .sort()
    ).toEqual([pathKey(nested), pathKey(sibling)].sort());
  }, TIMEOUT);

  test("a rule of the repository fires in every checkout; ledgers land in the repository's store; refs are equal", async () => {
    for (const [session, dir] of [
      ["s-main", fixture.root],
      ["s-nested", nested],
      ["s-sibling", sibling],
    ] as const) {
      const at = { root: dir };
      await hook("prompt", dir, claudeStdin(at, "UserPromptSubmit", { session_id: session, cwd: dir, prompt: "run the tests", prompt_id: `p-${session}` }));
      const bash = await hook("pre-tool", dir, bashStdin(at, "npm test", { session_id: session, cwd: dir }));
      expect(bash.stdout?.hookSpecificOutput?.permissionDecision).toBe("deny");
      const env = await hook("pre-tool", dir, writeStdin(at, ".env", "SECRET=1", { session_id: session, cwd: dir }));
      expect(env.stdout?.hookSpecificOutput?.permissionDecision).toBe("ask");
      await hook(
        "post-tool",
        dir,
        claudeStdin(at, "PostToolUse", {
          session_id: session,
          cwd: dir,
          tool_name: "Edit",
          tool_input: { file_path: join(dir, "src", "db", "store.ts"), old_string: "a", new_string: "b" },
          tool_use_id: `toolu_edit_${session}`,
          tool_response: "ok",
        })
      );
      const lines = fixture.readLedger(session);
      expect(lines.find((line) => line.kind === "tool_ok")).toMatchObject({ input_digest: "src/db/store.ts", scope_refs: ["src/db/store.ts"] });
      expect(lines.filter((line) => line.kind === "fired").map((line) => line.target_digest)).toContain(".env");
    }
    expect(existsSync(join(nested, ".harness-memory"))).toBe(false);
    expect(existsSync(join(sibling, ".harness-memory"))).toBe(false);
    const log = readFileSync(fixture.paths.hooksLog, "utf8");
    expect(log).toContain(" ws=n ");
    // mkdtemp names hold only letters, digits and `-`, so the label is the base name unchanged (D5).
    expect(log).toContain(` ws=${basename(sibling)} `);
    expect(log).toContain(" ws=- ");
  }, TIMEOUT);

  test("a removed worktree leaves the list", () => {
    git(["worktree", "remove", "--force", sibling], fixture.root);
    expect(listLinkedWorktrees(join(fixture.root, ".git")).map((w) => pathKey(w.root))).toEqual([pathKey(nested)]);
  }, TIMEOUT);
});
