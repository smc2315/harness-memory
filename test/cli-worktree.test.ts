/**
 * `hm` run from a linked worktree (rc.5 §3): the repository's store, a one-line workspace notice on stderr, a
 * `workspace` object on JSON results, the status line's `| workspace <label>`, the not-installed hint naming the
 * main checkout, `hm import`'s default file and `hm memory:why --tool` without `--root`; `hm install` installs once per
 * repository from any checkout (a worktree-local store is reported, never touched) and `hm uninstall` there needs `--root`.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import type { DoctorReport } from "../src/cli/commands/doctor";
import type { ImportReport } from "../src/cli/commands/import";
import type { InstallReport } from "../src/cli/commands/install";
import type { StatusReport } from "../src/cli/commands/status";
import { createCliProject, runHm, runHmAt, type CliProject } from "./helpers/cli-run";
import { CLI_NOW, clockOptions, seedProject } from "./helpers/cli-seed";
import { buildRow, writeLinkedWorktree } from "./helpers/worktree-fixture";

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

  test("with --root, a command run from a linked worktree still notes the workspace and carries the field (D12: keyed off the cwd)", async () => {
    const result = await runHmAt(project, wt, ["status", "--json", "--root", project.root], clockOptions(CLI_NOW));
    expect(result.json<StatusReport>().root).toBe(project.root);
    expect(result.stderr).toContain(`workspace project-wt (worktree of ${project.root})`);
    expect(result.json()).toHaveProperty("workspace", { name: "project-wt", worktree: wt, main: project.root, origin: "repository" });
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

  test("hm memory:why --root <main> from outside the repository evaluates a worktree path as the hook would (m1)", async () => {
    const outside = join(dirname(project.root), "elsewhere");
    mkdirSync(outside, { recursive: true });
    const result = await runHmAt(project, outside, ["memory:why", "--root", project.root, "--tool", "Edit", "--target", join(wt, "src", "a.ts"), "--json"], clockOptions(CLI_NOW));
    expect(result.json<{ target: { target: string; scopeRefs: string[] } }>().target).toMatchObject({ target: "src/a.ts", scopeRefs: ["src/a.ts"] });
  });

  test("hm doctor from a worktree checks the repository's store and names the worktree as the checkout", async () => {
    const report = (await runHmAt(project, wt, ["doctor", "--json"], clockOptions(CLI_NOW))).json<DoctorReport>();
    expect(report.root).toBe(project.root);
    expect(report.checks.find((c) => c.id === "store.workspace")?.summary).toContain(wt);
  });

  test("a worktree of a bare repository says there is no main checkout", async () => {
    const f = buildRow(15); // <base>/bare.git and its linked worktree <base>/bw, which holds its own store
    try {
      const report = (await runHmAt(project, join(f.base, "bw"), ["doctor", "--json"], clockOptions(CLI_NOW))).json<DoctorReport>();
      expect(report.root).toBe(join(f.base, "bw"));
      expect(report.checks.find((c) => c.id === "store.workspace")?.summary).toContain("1 linked worktree; no main checkout");
    } finally {
      f.cleanup();
    }
  });
});

const INSTALL = ["install", "--host", "claude", "--skip-probe"];

/** An unseeded project (no store anywhere) and a linked worktree beside it. */
let fresh: CliProject;
let fwt: string;

function useFreshProject(): void {
  beforeEach(() => {
    fresh = createCliProject();
    fwt = writeLinkedWorktree(fresh.root, join(dirname(fresh.root), "project-wt"));
  });
  afterEach(() => {
    fresh.cleanup();
  });
}

describe("hm install from a linked worktree", () => {
  useFreshProject();

  test("no store anywhere: installs at the main checkout and names both directories", async () => {
    const result = await runHmAt(fresh, join(fwt), [...INSTALL, "--json"], clockOptions(CLI_NOW));
    const report = result.json<InstallReport>();
    expect(result.code).toBe(0);
    expect(report).toMatchObject({ root: fresh.root, worktree: fwt, fork: null, settings_file: join(fresh.root, ".claude", "settings.local.json") });
    expect(existsSync(fresh.paths.db)).toBe(true);
    expect(existsSync(join(fwt, ".harness-memory"))).toBe(false);
    expect(existsSync(join(fwt, ".claude"))).toBe(false);
    expect(JSON.parse(readFileSync(fresh.paths.manifest, "utf8"))).toMatchObject({ root: fresh.root });
    const text = await runHmAt(fresh, fwt, INSTALL, clockOptions(CLI_NOW));
    expect(text.stdout).toContain(fresh.root);
    expect(text.stdout).toMatch(new RegExp(`worktree\\s+.*project-wt`));
  });

  test("a fork at the worktree root is reported with the commands that reach it, and never touched", async () => {
    mkdirSync(join(fwt, ".harness-memory"), { recursive: true });
    writeFileSync(join(fwt, ".harness-memory", "memory.sqlite"), "fork-bytes");
    const result = await runHmAt(fresh, fwt, [...INSTALL, "--json"], clockOptions(CLI_NOW));
    expect(result.json<InstallReport>()).toMatchObject({
      root: fresh.root,
      fork: { path: join(fwt, ".harness-memory"), commands: [`hm memory:export --root ${fwt}`, `hm uninstall --purge --root ${fwt}`] },
    });
    expect(readFileSync(join(fwt, ".harness-memory", "memory.sqlite"), "utf8")).toBe("fork-bytes");
    expect(readdirSync(join(fwt, ".harness-memory"))).toEqual(["memory.sqlite"]);
  });

  test("the repository already has a store: the install acts on it", async () => {
    await runHm(fresh, INSTALL, clockOptions(CLI_NOW));
    const again = await runHmAt(fresh, join(fwt, "."), [...INSTALL, "--json"], clockOptions(CLI_NOW));
    expect(again.json<InstallReport>()).toMatchObject({ root: fresh.root, worktree: fwt });
    expect(existsSync(join(fwt, ".harness-memory"))).toBe(false);
  });

  test.each([
    ["--root <worktree>", (w: string) => ["--root", w]],
    ["--root <worktree>/sub", (w: string) => ["--root", join(w, "sub")]],
    ["--db <worktree>/.harness-memory/memory.sqlite", (w: string) => ["--db", join(w, ".harness-memory", "memory.sqlite")]],
  ])("%s is refused and names the main checkout", async (_name, flags) => {
    const result = await runHmAt(fresh, fresh.root, [...INSTALL, ...flags(fwt)], clockOptions(CLI_NOW));
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(fresh.root);
    expect(existsSync(join(fwt, ".harness-memory"))).toBe(false);
    expect(existsSync(fresh.paths.dir)).toBe(false);
  });

  test("refused when the hook script lives inside the worktree; --hook-script overrides", async () => {
    const local = join(fwt, "node_modules", "harness-memory");
    cpSync(fresh.packageDir, local, { recursive: true });
    const script = join(local, "dist", "hook.js");
    const refused = await runHmAt(fresh, fwt, INSTALL, clockOptions(CLI_NOW, { seams: { hookScript: script } }));
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("--hook-script");
    expect(existsSync(fresh.paths.dir)).toBe(false);
    const forced = await runHmAt(fresh, fwt, [...INSTALL, "--hook-script", script, "--json"], clockOptions(CLI_NOW));
    expect(forced.code).toBe(0);
    expect(forced.json<InstallReport>().hook_script).toBe(script);
  });
});

describe("hm uninstall from a linked worktree", () => {
  useFreshProject();

  test("without --root it is refused and prints the two explicit commands", async () => {
    await runHm(fresh, INSTALL, clockOptions(CLI_NOW));
    const result = await runHmAt(fresh, fwt, ["uninstall"], clockOptions(CLI_NOW));
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`hm uninstall --root ${fresh.root}`);
    expect(result.stderr).toContain(`hm uninstall --root ${fwt}`);
    expect(existsSync(fresh.paths.manifest)).toBe(true);
  });

  test("--purge --root <worktree> removes only the worktree's directory", async () => {
    await runHm(fresh, INSTALL, clockOptions(CLI_NOW));
    mkdirSync(join(fwt, ".harness-memory"), { recursive: true });
    writeFileSync(join(fwt, ".harness-memory", "memory.sqlite"), "fork-bytes");
    const result = await runHmAt(fresh, fwt, ["uninstall", "--purge", "--root", fwt], clockOptions(CLI_NOW));
    expect(result.code).toBe(0);
    expect(existsSync(join(fwt, ".harness-memory", "memory.sqlite"))).toBe(false);
    expect(existsSync(fresh.paths.db)).toBe(true);
    expect(existsSync(fresh.paths.manifest)).toBe(true);
  });

  test("--root <main> uninstalls the repository's install", async () => {
    await runHm(fresh, INSTALL, clockOptions(CLI_NOW));
    expect((await runHmAt(fresh, fwt, ["uninstall", "--root", fresh.root], clockOptions(CLI_NOW))).code).toBe(0);
    expect(existsSync(fresh.paths.manifest)).toBe(false);
  });
});
