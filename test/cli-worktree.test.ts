/**
 * `hm` run from a linked worktree (rc.5 §3): the repository's store, a one-line workspace notice on stderr, a
 * `workspace` object on JSON results, the status line's `| workspace <label>`, the not-installed hint naming the
 * main checkout, `hm import`'s default file and `hm memory:why --tool` without `--root`.
 */

import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import type { ImportReport } from "../src/cli/commands/import";
import type { StatusReport } from "../src/cli/commands/status";
import { createCliProject, runHmAt, type CliProject } from "./helpers/cli-run";
import { CLI_NOW, clockOptions, seedProject } from "./helpers/cli-seed";
import { writeLinkedWorktree } from "./helpers/worktree-fixture";

let project: CliProject;
let wt: string;

beforeEach(async () => {
  project = createCliProject();
  await seedProject(project, () => undefined, CLI_NOW);
  wt = writeLinkedWorktree(project.root, join(dirname(project.root), "project-wt"));
});

afterEach(() => {
  project.cleanup();
});

describe("commands run from a linked worktree (rc.5 §3)", () => {
  test("use the repository's store, note the workspace on stderr and add it to JSON results", async () => {
    const result = await runHmAt(project, wt, ["status", "--json"], clockOptions(CLI_NOW));
    const report = result.json<StatusReport & { workspace?: unknown }>();
    expect(report.root).toBe(project.root);
    expect(report.installed).toBe(true);
    expect(report.workspace).toEqual({ name: "project-wt", worktree: wt, main: project.root, origin: "repository" });
    expect(result.stderr).toContain(`workspace project-wt (worktree of ${project.root})`);
  });

  test("hm status adds the workspace to its line", async () => {
    const result = await runHmAt(project, join(wt), ["status"], clockOptions(CLI_NOW));
    expect(result.stdout.trim()).toMatch(/ \| workspace project-wt$/);
  });

  test("the main checkout prints no notice and has no workspace field", async () => {
    const result = await runHmAt(project, project.root, ["status", "--json"], clockOptions(CLI_NOW));
    expect(result.stderr).toBe("");
    expect(result.json()).not.toHaveProperty("workspace");
  });

  test("--root reaches a worktree-local root literally", async () => {
    const result = await runHmAt(project, wt, ["status", "--json", "--root", wt], clockOptions(CLI_NOW));
    expect(result.code).toBe(1);
    expect(result.json<StatusReport>()).toMatchObject({ root: wt, installed: false });
  });

  test("not installed, in a worktree: the message names the main checkout and hm install", async () => {
    const bare = createCliProject();
    try {
      const wt2 = writeLinkedWorktree(bare.root, join(dirname(bare.root), "bare-wt"));
      const result = await runHmAt(bare, wt2, ["status"], clockOptions(CLI_NOW));
      expect(result.code).toBe(1);
      expect(result.stdout).toContain("not installed: no database at");
      expect(result.stdout).toContain(`the main checkout of this worktree is ${bare.root}`);
      expect(result.stdout).toContain("hm install --host claude");
      expect(existsSync(join(wt2, ".harness-memory"))).toBe(false);
      expect(existsSync(join(bare.root, ".harness-memory"))).toBe(false);
    } finally {
      bare.cleanup();
    }
  });

  test("hm import reads its default file from the repository and names it", async () => {
    writeFileSync(join(project.root, "CLAUDE.md"), "- Use pnpm, never npm, in this repository.\n");
    writeFileSync(join(wt, "CLAUDE.md"), "- A worktree-local draft that must not be read.\n");
    const report = (await runHmAt(project, wt, ["import", "--dry-run", "--json"], clockOptions(CLI_NOW))).json<ImportReport>();
    expect(report.file).toBe(join(project.root, "CLAUDE.md"));
  });

  test("hm memory:why --tool finds the store and the canonical target without --root (Task 5's call, minus --root)", async () => {
    const result = await runHmAt(project, wt, ["memory:why", "--tool", "Edit", "--target", join(wt, "pnpm-lock.yaml"), "--json"], clockOptions(CLI_NOW));
    expect(result.json<{ target: { target: string; scopeRefs: string[] } }>().target).toMatchObject({ target: "pnpm-lock.yaml", scopeRefs: ["pnpm-lock.yaml"] });
  });
});
