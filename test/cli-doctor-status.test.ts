/**
 * `hm doctor` on a healthy and a broken install (missing node path, stale lock, pending migration,
 * --fix, --host-debug) and `hm status` output shape against a seeded database, synthetic hooks.log and
 * worker.log lines.
 */

import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import type { DoctorReport } from "../src/cli/commands/doctor";
import type { StatusReport } from "../src/cli/commands/status";
import { projectSlug } from "../src/cli/lib/auto-memory";
import { readGitTrackedFiles } from "../src/cli/lib/diagnostics";
import { writeManifest, type InstallManifest } from "../src/cli/lib/manifest";
import { STATE_GITIGNORE_CONTENT, stableExecPath } from "../src/cli/lib/paths";
import { listHarnessHooks } from "../src/cli/lib/settings";
import { createCliStore } from "../src/cli/lib/store";
import { loadConfig } from "../src/core/config";
import { LOCK_OWNER_FILE } from "../src/db/locks";
import { ExtractionRunRepository } from "../src/db/repositories/runs";
import { MemoryRepository } from "../src/memory/repository";
import { createCliProject, runHm, runHmAt, type CliProject, type RunHmOptions } from "./helpers/cli-run";
import { LEGACY_FIXTURES } from "./helpers/create-test-db";
import { humanMemory, insertEpisode } from "./helpers/memory-fixtures";
import { writeLinkedWorktree } from "./helpers/worktree-fixture";

const NOW = "2026-11-08T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);

let project: CliProject;

beforeEach(() => {
  project = createCliProject();
});

afterEach(() => {
  project.cleanup();
});

async function install(): Promise<void> {
  const result = await runHm(project, ["install", "--host", "claude", "--skip-probe", "--skip-self-test"]);
  expect(result.code).toBe(0);
}

function checkOf(report: DoctorReport, id: string) {
  const check = report.checks.find((entry) => entry.id === id);
  if (check === undefined) throw new Error(`no check ${id} in ${report.checks.map((entry) => entry.id).join(", ")}`);
  return check;
}

async function seedDatabase(): Promise<void> {
  const store = createCliStore({ paths: project.paths, config: loadConfig(project.paths.config), clock: () => NOW });
  await store.withWriteLock("seed", 5_000, (db) => {
    const memories = new MemoryRepository(db, { clock: () => NOW });
    memories.create(humanMemory({ summary: "Run the seed before tests", status: "active", lifecycleTriggers: ["before_tool"], type: "pitfall", scopeGlob: "**/*" }));
    memories.create(humanMemory({ summary: "Prefer vitest", status: "active", lifecycleTriggers: ["session_start"], type: "decision" }));
    memories.create(humanMemory({ summary: "A candidate", status: "candidate", lifecycleTriggers: ["before_model"] }));
    const episode = insertEpisode(db, {}, NOW);
    const runs = new ExtractionRunRepository(db);
    runs.start({ id: "run-1", episodeId: episode.id, provider: "claude", extractorVersion: "v1", promptSha256: "a".repeat(64), inputChars: 100, startedAt: "2026-11-08T10:00:00.000Z" });
    runs.finish("run-1", { status: "ok", finishedAt: "2026-11-08T10:00:05.000Z", factsTotal: 1, factsAccepted: 1 });
    return { id: "seed:1", kind: "seed", noop: false, wrote: true };
  });
}

function writeHookLog(durations: readonly number[]): void {
  mkdirSync(project.paths.logsDir, { recursive: true });
  const lines = durations.map((dur, index) => `2026-11-08T11:00:${String(index).padStart(2, "0")}.000Z pre-tool tool=bash gen=1 activated=0 suppressed=0 decision=none delivery=none enforcement=- dur=${dur}ms ok`);
  lines.push("2026-11-08T11:30:00.000Z session-start tool=- gen=1 activated=0 suppressed=0 decision=none delivery=none enforcement=- dur=12ms ok");
  appendFileSync(project.paths.hooksLog, `${lines.join("\n")}\n`);
}

const INSTALL_ARGS = ["install", "--host", "claude", "--skip-probe", "--skip-self-test"] as const;
/** The build under test for the version checks: pinned, so the assertions do not move with package.json. */
const RUNNING = "0.6.0-rc.4";
const AT_NOW: RunHmOptions = { clock: () => NOW, seams: { nowMs: () => NOW_MS } };

/** A package directory whose package.json carries `version`; passed as `packageRoot`, it is what `hm` reports as the running version. */
function packageRootAt(version: string): string {
  const dir = join(project.root, "..", `pkg-${version}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "harness-memory", version }), "utf8");
  return dir;
}

/** `hm install` as build `version`: the manifest and `meta.installed_version` record it. */
async function installAs(version: string): Promise<void> {
  const result = await runHm(project, [...INSTALL_ARGS], { packageRoot: packageRootAt(version) });
  expect(result.code).toBe(0);
}

/**
 * What a 0.6.0-rc.1 install left behind: `autonomy_level: standard`, no `extraction.auto_activate_types`, a manifest stamped
 * `version`. `node` and `hook_script` must exist (`install.node` / `install.hook_script` would otherwise FAIL and doctor exit 1).
 */
function seedPreviousInstall(version: string, events: string[] = []): void {
  mkdirSync(project.paths.dir, { recursive: true });
  writeFileSync(project.paths.config, `${JSON.stringify({ schema: "config.v1", autonomy_level: "standard", extraction: { provider: "auto" } }, null, 2)}\n`, "utf8");
  writeManifest(project.paths.manifest, {
    schema: "install-manifest.v1",
    version,
    installed_at: "2026-11-01T00:00:00.000Z",
    host: "claude",
    scope: "project",
    root: project.root,
    node: stableExecPath(),
    hook_script: project.hookScript,
    hook_form: "exec",
    shell: null,
    settings_file: join(project.root, ".claude", "settings.local.json"),
    events,
    claude_version: null,
    git_exclude: null,
    files: [],
  });
}

/** Claude Code's auto-memory directory of this project (index only), which `detectAutoMemory` finds under CLAUDE_CONFIG_DIR. */
function seedAutoMemory(): void {
  const dir = join(project.configDir, "projects", projectSlug(project.root), "memory");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "MEMORY.md"), "# Memory index\n", "utf8");
}

describe("hm status", () => {
  test("prints the one-line summary from the database, the hooks log and the worker log", async () => {
    await install();
    await seedDatabase();
    writeHookLog([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    mkdirSync(project.paths.logsDir, { recursive: true });
    appendFileSync(project.paths.workerLog, "2026-11-08T11:40:00.000Z extract lease loop=0 queued=1 inserted=1 fires=0 leased=0 skipped=0 waiting=not_logged_in\n");
    writeFileSync(join(project.paths.queueDir, "ep-x.json"), "{}");

    const text = await runHm(project, ["status"], { clock: () => NOW, seams: { nowMs: () => NOW_MS } });
    expect(text.code).toBe(0);
    expect(text.stdout.split("\n")[0]).toBe("active 2 (auto 0) | candidates 1 | proposals 0 | queue 1 (waiting: not_logged_in) | last extraction 1h ago ok | probe none | snapshot fresh | p95 100ms");

    const json = await runHm(project, ["status", "--json"], { clock: () => NOW, seams: { nowMs: () => NOW_MS } });
    expect(json.code).toBe(0);
    const report = json.json<StatusReport>();
    expect(report.counts).toEqual({ active: 2, auto_active: 0, candidates: 1, open_proposals: 0, expiring_7d: 0, queue: 1, unreachable: 0 });
    expect(report.last_extraction).toMatchObject({ run_id: "run-1", status: "ok", provider: "claude", ago: "1h ago" });
    expect(report.snapshot.state).toBe("fresh");
    expect(report.hooks).toEqual({ calls: 11, p95_ms: 100, p95_all_ms: 100 });
    expect(report.waiting).toBe("not_logged_in");
    expect(report.user_version).toBe(24);
    expect(report.problem).toBeNull();
  });

  test("reports a stale snapshot after the database file changed behind it", async () => {
    await install();
    appendFileSync(project.paths.db, Buffer.alloc(4096));
    const result = await runHm(project, ["status", "--json"]);
    expect(result.json<StatusReport>().snapshot.state).toBe("stale");
    expect(result.stdout).toContain('"line": "active 0 (auto 0) | candidates 0 | proposals 0 | queue 0 | last extraction never | probe none | snapshot stale | p95 -"');
  });

  test("explains a missing install and a pending migration", async () => {
    const missing = await runHm(project, ["status"]);
    expect(missing.code).toBe(1);
    expect(missing.stdout).toContain("not installed");

    mkdirSync(project.paths.dir, { recursive: true });
    copyFileSync(LEGACY_FIXTURES.v9, project.paths.db);
    const legacy = await runHm(project, ["status", "--json"]);
    expect(legacy.code).toBe(0);
    const report = legacy.json<StatusReport>();
    expect(report.migration_needed).toBe(true);
    expect(report.user_version).toBe(9);
    expect(report.counts).toBeNull();
    expect(report.line).toContain("migration pending");
  });

  test("exposes the versions in --json and appends `upgrade: run hm install` when the recorded install is older than this build", async () => {
    seedPreviousInstall("0.6.0-rc.1");
    await seedDatabase();
    const json = await runHm(project, ["status", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(json.code).toBe(0);
    expect(json.json<StatusReport>().version).toEqual({ running: RUNNING, manifest: "0.6.0-rc.1", installed: null });
    const text = await runHm(project, ["status"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(text.code).toBe(0);
    expect(text.stdout.split("\n")[0]).toBe("active 2 (auto 0) | candidates 1 | proposals 0 | queue 0 | last extraction 1h ago ok | probe none | snapshot fresh | p95 - | upgrade: run hm install");

    // RF3: an unparsable manifest version (meta.installed_version still null) shows in the json but is never a reason for the suffix.
    seedPreviousInstall("0.6.0.1");
    const garbage = await runHm(project, ["status", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(garbage.code).toBe(0);
    expect(garbage.json<StatusReport>().version.manifest).toBe("0.6.0.1");
    expect(garbage.json<StatusReport>().line).not.toContain("upgrade");

    // Same build: no suffix. A newer recorded install: no suffix either (doctor carries that warning), the versions still show.
    await installAs(RUNNING);
    const equal = await runHm(project, ["status", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(equal.json<StatusReport>().version).toEqual({ running: RUNNING, manifest: RUNNING, installed: RUNNING });
    expect(equal.json<StatusReport>().line).not.toContain("upgrade");
    await installAs("0.6.0-rc.5");
    const newer = await runHm(project, ["status", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(newer.json<StatusReport>().version).toEqual({ running: RUNNING, manifest: "0.6.0-rc.5", installed: "0.6.0-rc.5" });
    expect(newer.json<StatusReport>().line).not.toContain("upgrade");
  });
});

describe("hm doctor", () => {
  test("a fresh install has no failures and reports the install facts", async () => {
    await install();
    const result = await runHm(project, ["doctor", "--json"], { clock: () => NOW, seams: { nowMs: () => NOW_MS } });
    expect(result.code).toBe(0);
    const report = result.json<DoctorReport>();
    expect(report.ok).toBe(true);
    expect(report.summary.fail).toBe(0);
    expect(checkOf(report, "install.manifest").status).toBe("ok");
    expect(checkOf(report, "install.settings").status).toBe("ok");
    expect(checkOf(report, "install.node").status).toBe("ok");
    expect(checkOf(report, "install.hook_script").status).toBe("ok");
    expect(checkOf(report, "db.file").status).toBe("ok");
    expect(checkOf(report, "db.file").summary).toContain("v24");
    expect(checkOf(report, "snapshot.active").status).toBe("ok");
    expect(checkOf(report, "locks.db").status).toBe("ok");
    expect(checkOf(report, "locks.worker").status).toBe("ok");
    expect(checkOf(report, "hooks.calls").status).toBe("warn");
    expect(checkOf(report, "extraction.probe").status).toBe("info");
    expect(checkOf(report, "env.node").status).toBe("ok");

    const text = await runHm(project, ["doctor"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("OK    install.manifest");
    expect(text.stdout).toMatch(/\d+ ok, \d+ warnings, 0 failures/);
  });

  test("with embeddings enabled the embeddings check names the helper rendezvous point", async () => {
    await install();
    const config = JSON.parse(readFileSync(project.paths.config, "utf8")) as Record<string, unknown>;
    const embeddings = (config.embeddings ?? {}) as Record<string, unknown>;
    writeFileSync(project.paths.config, `${JSON.stringify({ ...config, embeddings: { ...embeddings, enabled: true } }, null, 2)}\n`);
    const result = await runHm(project, ["doctor", "--json"], { clock: () => NOW, seams: { nowMs: () => NOW_MS } });
    expect(result.code).toBe(0);
    const check = checkOf(result.json<DoctorReport>(), "embeddings");
    expect(check.status).toBe("info");
    expect(check.summary).toContain(`rendezvous ${project.paths.embedHelperSocket}`);
    expect(check.summary).toContain("helper not running");
  });

  test("flags a vanished node binary and a stale lock; --fix rewrites the hooks and rebuilds the snapshot", async () => {
    await install();
    const manifest = JSON.parse(readFileSync(project.paths.manifest, "utf8")) as InstallManifest;
    const goneNode = join(project.root, "gone", "node.exe");
    writeFileSync(project.paths.manifest, JSON.stringify({ ...manifest, node: goneNode }));
    const settingsFile = manifest.settings_file;
    const settings = JSON.parse(readFileSync(settingsFile, "utf8")) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> };
    for (const groups of Object.values(settings.hooks)) for (const group of groups) for (const hook of group.hooks) hook.command = goneNode;
    writeFileSync(settingsFile, JSON.stringify(settings));
    mkdirSync(project.paths.dbLock, { recursive: true });
    writeFileSync(join(project.paths.dbLock, LOCK_OWNER_FILE), JSON.stringify({ pid: 999_999, hostname: "elsewhere", purpose: "extract", started_at: "2026-11-08T00:00:00.000Z", heartbeat_at: "2026-11-08T00:00:00.000Z" }));
    writeHookLog([150, 160]);

    const broken = await runHm(project, ["doctor", "--json"], { clock: () => NOW, seams: { nowMs: () => NOW_MS } });
    expect(broken.code).toBe(1);
    const report = broken.json<DoctorReport>();
    expect(report.ok).toBe(false);
    expect(checkOf(report, "install.node").status).toBe("fail");
    expect(checkOf(report, "install.node").summary).toContain("--fix");
    expect(checkOf(report, "install.settings").status).toBe("ok");
    expect(checkOf(report, "locks.db").status).toBe("warn");
    expect(checkOf(report, "locks.db").summary).toContain("999999");
    expect(checkOf(report, "hooks.p95").status).toBe("warn");
    expect(checkOf(report, "hooks.calls").detail?.some((line) => line.startsWith("pre-tool"))).toBe(true);

    const fixed = await runHm(project, ["doctor", "--fix", "--json"], { clock: () => NOW, seams: { nowMs: () => NOW_MS } });
    expect(fixed.code).toBe(0);
    const fixedReport = fixed.json<DoctorReport>();
    expect(fixedReport.fixes.some((fix) => fix.startsWith("rewrote 9 hook entries"))).toBe(true);
    expect(fixedReport.fixes.some((fix) => fix.startsWith("rebuilt the snapshot"))).toBe(true);
    expect(checkOf(fixedReport, "install.node").status).toBe("ok");
    expect(checkOf(fixedReport, "locks.db").status).toBe("ok");
    const entries = listHarnessHooks(JSON.parse(readFileSync(settingsFile, "utf8")) as Record<string, unknown>);
    expect(entries.every((entry) => entry.node === stableExecPath())).toBe(true);
    expect((JSON.parse(readFileSync(project.paths.manifest, "utf8")) as InstallManifest).node).toBe(stableExecPath());
  });

  test("--fix does not re-point the hooks to a default script inside a linked worktree; --hook-script does (m3, D17)", async () => {
    await install();
    const wt = writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
    const inside = join(wt, "node_modules", "harness-memory", "dist", "hook.js");
    mkdirSync(dirname(inside), { recursive: true });
    for (const name of ["hook.js", "hook-bundle.js", "worker.js"]) copyFileSync(join(dirname(project.hookScript), name), join(dirname(inside), name));
    rmSync(project.hookScript); // the manifest's script is gone: --fix wants to re-point
    const settingsBefore = readFileSync(join(project.root, ".claude", "settings.local.json"), "utf8");

    const refused = (await runHmAt(project, wt, ["doctor", "--fix", "--json"], { seams: { hookScript: inside } })).json<DoctorReport>();
    const fix = refused.fixes.find((entry) => entry.startsWith("not re-pointing the hooks"));
    expect(fix).toContain(`the hook script ${inside} is inside the worktree ${wt}`);
    expect(fix).toContain("--hook-script <path>");
    expect(refused.fixes.some((entry) => entry.startsWith("rewrote"))).toBe(false);
    expect(readFileSync(join(project.root, ".claude", "settings.local.json"), "utf8")).toBe(settingsBefore);
    expect((JSON.parse(readFileSync(project.paths.manifest, "utf8")) as InstallManifest).hook_script).toBe(project.hookScript);

    const flagged = (await runHmAt(project, wt, ["doctor", "--fix", "--json", "--hook-script", inside], { seams: { hookScript: inside } })).json<DoctorReport>();
    expect(flagged.fixes.some((entry) => entry.startsWith("rewrote"))).toBe(true);
    expect((JSON.parse(readFileSync(project.paths.manifest, "utf8")) as InstallManifest).hook_script).toBe(inside);
  });

  test("reports a pending migration, unreachable memories after a rebuild, and scans a host debug log", async () => {
    await install();
    copyFileSync(LEGACY_FIXTURES.v9, project.paths.db);
    const pending = await runHm(project, ["doctor", "--json"]);
    const pendingReport = pending.json<DoctorReport>();
    expect(checkOf(pendingReport, "db.file").status).toBe("warn");
    expect(checkOf(pendingReport, "db.file").summary).toContain("v9");
    expect(checkOf(pendingReport, "snapshot.active").status).toBe("warn");

    const debugLog = join(project.root, "claude-debug.log");
    writeFileSync(debugLog, ["hook PreToolUse finished with status 0", "hook Stop finished with status 0", "hook PreToolUse finished with status 1", "unrelated"].join("\n"));
    const fixed = await runHm(project, ["doctor", "--fix", "--host-debug", debugLog, "--json"]);
    const fixedReport = fixed.json<DoctorReport>();
    expect(fixedReport.fixes.some((fix) => fix.includes("migrated v9 → v24"))).toBe(true);
    expect(checkOf(fixedReport, "db.file").status).toBe("ok");
    expect(checkOf(fixedReport, "host.debug").status).toBe("warn");
    expect(checkOf(fixedReport, "host.debug").summary).toContain("status 0 ×2");
    expect(checkOf(fixedReport, "host.debug").summary).toContain("status 1 ×1");
    expect(existsSync(project.paths.dbBackup(9))).toBe(true);
  });

  test("checks the git footprint: .harness-memory/.gitignore, files git tracks there, the exclude line; --fix rewrites a missing .gitignore", async () => {
    await install();
    const healthy = (await runHm(project, ["doctor", "--json"], { seams: { gitTrackedFiles: () => [] } })).json<DoctorReport>();
    expect(checkOf(healthy, "install.state_ignore").status).toBe("ok");
    expect(checkOf(healthy, "install.state_ignore").summary).toContain("nothing tracked");
    expect(checkOf(healthy, "install.git_exclude").status).toBe("ok");
    expect(checkOf(healthy, "install.git_exclude").summary).toContain(join(project.root, ".git", "info", "exclude"));

    // Committed before the ignore file existed (a v0.5 install, say): the ignore file does not untrack them, so say so.
    const trackedFiles = [".harness-memory/memory.sqlite", ".harness-memory/ledger/claude-code-0123456789abcdef.jsonl"];
    const tracked = (await runHm(project, ["doctor", "--json"], { seams: { gitTrackedFiles: () => trackedFiles } })).json<DoctorReport>();
    expect(checkOf(tracked, "install.state_ignore").status).toBe("warn");
    expect(checkOf(tracked, "install.state_ignore").summary).toContain("2 files are tracked by git under .harness-memory/");
    expect(checkOf(tracked, "install.state_ignore").summary).toContain("git rm -r --cached .harness-memory");
    expect(checkOf(tracked, "install.state_ignore").detail).toEqual(trackedFiles);

    const gitignore = join(project.paths.dir, ".gitignore");
    rmSync(gitignore);
    writeFileSync(join(project.root, ".git", "info", "exclude"), "node_modules\n");
    const missing = (await runHm(project, ["doctor", "--json"], { seams: { gitTrackedFiles: () => null } })).json<DoctorReport>();
    expect(checkOf(missing, "install.state_ignore").status).toBe("warn");
    expect(checkOf(missing, "install.state_ignore").summary).toContain("--fix");
    expect(checkOf(missing, "install.git_exclude").status).toBe("warn");
    expect(checkOf(missing, "install.git_exclude").summary).toContain("re-run");

    const fixed = (await runHm(project, ["doctor", "--fix", "--json"], { seams: { gitTrackedFiles: () => null } })).json<DoctorReport>();
    expect(fixed.fixes.some((fix) => fix.startsWith(`wrote ${gitignore}`))).toBe(true);
    expect(readFileSync(gitignore, "utf8")).toBe(STATE_GITIGNORE_CONTENT);
    expect(checkOf(fixed, "install.state_ignore").status).toBe("ok");
    expect(checkOf(fixed, "install.state_ignore").summary).not.toContain("nothing tracked");
  });

  test("readGitTrackedFiles answers null outside a repository and lists tracked paths inside one", () => {
    // The temp project carries a bare `.git/info/` directory, which git does not accept as a repository.
    expect(readGitTrackedFiles(project.root, ".harness-memory")).toBeNull();
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const tracked = readGitTrackedFiles(repoRoot, "src/cli/lib");
    if (tracked !== null) expect(tracked).toContain("src/cli/lib/paths.ts");
  });

  test("without an install everything downstream fails clearly and --self-test uses the seam", async () => {
    const result = await runHm(project, ["doctor", "--self-test", "--json"], {
      seams: { selfTest: () => ({ ok: true, event: "session-start", exitCode: 0, signal: null, logEntry: null, stdout: "{}", stderr: "", error: null, durationMs: 7 }) },
    });
    expect(result.code).toBe(1);
    const report = result.json<DoctorReport>();
    expect(checkOf(report, "install.manifest").status).toBe("fail");
    expect(checkOf(report, "db.file").status).toBe("fail");
    expect(report.self_test?.ok).toBe(true);
  });

  test("install.version warns when the recorded install is older than this build and lists what `hm install` would change", async () => {
    seedPreviousInstall("0.6.0-rc.1");
    await seedDatabase();
    seedAutoMemory();
    const result = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(result.code).toBe(0);
    const check = checkOf(result.json<DoctorReport>(), "install.version");
    expect(check.status).toBe("warn");
    expect(check.summary).toBe("installed 0.6.0-rc.1, running 0.6.0-rc.4: run `hm install --host claude`");
    expect(check.detail).toEqual(["autonomy_level standard → full", 'extraction.auto_activate_types → ["pitfall","policy","workflow"] (auto-memory detected)']);
    const text = await runHm(project, ["doctor"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("WARN  install.version");
    expect(text.stdout).toContain("autonomy_level standard → full");

    // A database behind the schema adds the migration line; a manifest event missing from the settings file adds the hook line.
    copyFileSync(LEGACY_FIXTURES.v9, project.paths.db);
    seedPreviousInstall("0.6.0-rc.1", ["PreToolUse"]);
    const pending = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(checkOf(pending.json<DoctorReport>(), "install.version").detail).toEqual([
      "autonomy_level standard → full",
      'extraction.auto_activate_types → ["pitfall","policy","workflow"] (auto-memory detected)',
      "schema v9 → v24",
      "hook registration differs (1 event)",
    ]);
  });

  test("install.version: the rc.3 → rc.4 upgrade with a complete config, no auto-memory and a current schema warns with an empty detail — no blank detail line, the next line is install.settings (final review CLI-6)", async () => {
    seedPreviousInstall("0.6.0-rc.3");
    writeFileSync(project.paths.config, `${JSON.stringify({ schema: "config.v1", autonomy_level: "full", extraction: { provider: "auto", auto_activate_types: ["pitfall", "policy", "workflow"] } }, null, 2)}\n`, "utf8");
    await seedDatabase();
    const result = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(result.code).toBe(0);
    const check = checkOf(result.json<DoctorReport>(), "install.version");
    expect(check).toMatchObject({ status: "warn", summary: "installed 0.6.0-rc.3, running 0.6.0-rc.4: run `hm install --host claude`" });
    expect(check.detail).toEqual([]);
    const text = await runHm(project, ["doctor"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(text.code).toBe(0);
    const lines = text.stdout.split("\n");
    const at = lines.findIndex((line) => line.includes("WARN  install.version"));
    expect(at).toBeGreaterThan(-1);
    expect(lines[at]).toContain("run `hm install --host claude`");
    expect(lines[at + 1]).toContain("install.settings");
  });

  test("install.version: meta.installed_version beats the manifest; a newer recorded install warns with its own text; equal is ok", async () => {
    await installAs("0.6.0-rc.5");
    const newer = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(newer.code).toBe(0);
    expect(checkOf(newer.json<DoctorReport>(), "install.version")).toEqual({ id: "install.version", status: "warn", summary: "installed 0.6.0-rc.5, running 0.6.0-rc.4: the recorded hooks and schema are ahead of this build" });
    // The manifest now claims this build while meta still says rc.5: meta wins.
    const manifest = JSON.parse(readFileSync(project.paths.manifest, "utf8")) as InstallManifest;
    writeManifest(project.paths.manifest, { ...manifest, version: RUNNING });
    const metaWins = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(checkOf(metaWins.json<DoctorReport>(), "install.version").summary).toBe("installed 0.6.0-rc.5, running 0.6.0-rc.4: the recorded hooks and schema are ahead of this build");

    await installAs(RUNNING);
    const equal = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(checkOf(equal.json<DoctorReport>(), "install.version")).toEqual({ id: "install.version", status: "ok", summary: "installed 0.6.0-rc.4 matches the running package" });
  });

  test("install.version is absent when the installed version is unknown (no manifest, no installed_version) or unparsable (RF3), or the running version is unknown", async () => {
    await seedDatabase();
    const noManifest = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(noManifest.json<DoctorReport>().checks.some((check) => check.id === "install.version")).toBe(false);
    // A four-part version the install never wrote: no check, no exception, exit 0.
    seedPreviousInstall("0.6.0.1");
    const fourPart = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: packageRootAt(RUNNING) });
    expect(fourPart.code).toBe(0);
    expect(fourPart.json<DoctorReport>().checks.some((check) => check.id === "install.version")).toBe(false);
    seedPreviousInstall("0.6.0-rc.1");
    const unknownRunning = await runHm(project, ["doctor", "--json"], { ...AT_NOW, packageRoot: null });
    expect(unknownRunning.json<DoctorReport>().checks.some((check) => check.id === "install.version")).toBe(false);
  });

  test("config.auto_activate_types warns when the effective allow-list is empty and when the file names unknown types (a dropped name, or only unknown names with the default in effect)", async () => {
    await install();
    const fresh = await runHm(project, ["doctor", "--json"], AT_NOW);
    expect(fresh.json<DoctorReport>().checks.some((check) => check.id === "config.auto_activate_types")).toBe(false);
    const config = JSON.parse(readFileSync(project.paths.config, "utf8")) as Record<string, unknown>;
    const extraction = (config.extraction ?? {}) as Record<string, unknown>;
    const withList = (list: unknown) => writeFileSync(project.paths.config, `${JSON.stringify({ ...config, extraction: { ...extraction, auto_activate_types: list } }, null, 2)}\n`);
    withList([]);
    const empty = await runHm(project, ["doctor", "--json"], AT_NOW);
    expect(empty.code).toBe(0);
    expect(checkOf(empty.json<DoctorReport>(), "config.auto_activate_types")).toEqual({ id: "config.auto_activate_types", status: "warn", summary: "extraction.auto_activate_types is empty — nothing auto-activates" });
    // Only unknown names fall back to the default list (pickEnumList): the file says one thing, every type auto-activates — say so (final review LIFE-1 / CLI-4).
    withList(["bogus"]);
    const typo = await runHm(project, ["doctor", "--json"], AT_NOW);
    expect(typo.code).toBe(0);
    expect(checkOf(typo.json<DoctorReport>(), "config.auto_activate_types")).toEqual({
      id: "config.auto_activate_types",
      status: "warn",
      summary: "extraction.auto_activate_types: only unknown names (bogus): the default (all five) is in effect",
    });
    // A partial typo silently loses one type: the dropped names and the list in effect are named.
    withList(["pitfall", "policy", "workflw"]);
    const partial = await runHm(project, ["doctor", "--json"], AT_NOW);
    expect(checkOf(partial.json<DoctorReport>(), "config.auto_activate_types")).toEqual({
      id: "config.auto_activate_types",
      status: "warn",
      summary: "extraction.auto_activate_types: unknown names dropped (workflw); effective list pitfall, policy",
    });
    const text = await runHm(project, ["doctor"], AT_NOW);
    expect(text.stdout).toContain("WARN  config.auto_activate_types");
    expect(text.stdout).toContain("unknown names dropped (workflw); effective list pitfall, policy");
    // A correct explicit list, and a non-array value (the loader's default applies, nothing was dropped): no check.
    withList(["pitfall", "policy"]);
    expect((await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>().checks.some((check) => check.id === "config.auto_activate_types")).toBe(false);
  });

  test("store.workspace reports the store, the checkout and the linked worktrees", async () => {
    await install();
    writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
    writeLinkedWorktree(project.root, join(project.root, ".claude", "worktrees", "wt-b"));
    const report = (await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>();
    const check = checkOf(report, "store.workspace");
    expect(check.status).toBe("info");
    expect(check.summary).toContain(project.root);
    expect(check.summary).toContain("2 linked worktrees");
    expect(report.checks.some((c) => c.id === "store.worktree_local")).toBe(false);
  });

  test("store.worktree_local lists worktrees that hold their own store, never the store root (in any spelling)", async () => {
    await install();
    // wt-a is listed by git through a directory link, so the list spells it differently from --root.
    const link = join(dirname(project.root), "link");
    symlinkSync(dirname(project.root), link, process.platform === "win32" ? "junction" : "dir");
    writeLinkedWorktree(project.root, join(link, "wt-a"));
    const wtA = join(dirname(project.root), "wt-a");
    const wtB = writeLinkedWorktree(project.root, join(dirname(project.root), "wt-b"));
    mkdirSync(join(wtA, ".harness-memory"));
    mkdirSync(join(wtB, ".harness-memory"));
    const report = (await runHmAt(project, project.root, ["doctor", "--json", "--root", wtA], AT_NOW)).json<DoctorReport>();
    const check = checkOf(report, "store.worktree_local");
    expect(check.status).toBe("warn");
    expect(check.summary).toBe("1 linked worktree holds its own .harness-memory/: ignored while the repository has a store, deleted with the worktree");
    // Native separators, like every other path doctor prints.
    expect(check.detail).toEqual([wtB]);
  });

  test("store.workspace warns when sessions in the --root worktree use the repository's store (m2)", async () => {
    await install();
    const wt = writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
    mkdirSync(join(wt, ".harness-memory"));
    const check = checkOf((await runHmAt(project, project.root, ["doctor", "--json", "--root", wt], AT_NOW)).json<DoctorReport>(), "store.workspace");
    expect(check.status).toBe("warn");
    expect(check.summary).toContain(`store ${wt}`);
    expect(check.summary).toContain(`sessions in ${wt} use the store ${project.root}`);
    // The repository's own store: no warning.
    expect(checkOf((await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>(), "store.workspace").status).toBe("info");
  });

  test("store.worktree_local, repository without a store: the worktree's store is its sessions' own", async () => {
    const wt = writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
    mkdirSync(join(wt, ".harness-memory"));
    const check = checkOf((await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>(), "store.worktree_local");
    expect(check.summary).toBe("1 linked worktree holds its own .harness-memory/: used only by sessions in that worktree, deleted with the worktree");
    expect(check.detail).toEqual([wt]);
  });

  test("hooks.worktree_reach: Windows and project scope only; a warning once the repository has a worktree", async () => {
    await install();
    const run = async (platform: NodeJS.Platform) => (await runHm(project, ["doctor", "--json"], { ...AT_NOW, platform })).json<DoctorReport>();
    expect((await run("linux")).checks.some((c) => c.id === "hooks.worktree_reach")).toBe(false);
    expect(checkOf(await run("win32"), "hooks.worktree_reach").status).toBe("info");
    writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
    const check = checkOf(await run("win32"), "hooks.worktree_reach");
    expect(check.status).toBe("warn");
    expect(check.summary).toContain("hm install --host claude --user");
  });

  test("hooks.worktree_reach is absent for a --user install", async () => {
    expect((await runHm(project, [...INSTALL_ARGS, "--user"])).code).toBe(0); // writes under project.configDir (CLAUDE_CONFIG_DIR), never the real ~/.claude
    writeLinkedWorktree(project.root, join(dirname(project.root), "wt-a"));
    const report = (await runHm(project, ["doctor", "--json"], { ...AT_NOW, platform: "win32" })).json<DoctorReport>();
    expect(report.checks.some((c) => c.id === "hooks.worktree_reach")).toBe(false);
  });

  test("scope.worktree_prefixed lists rows learned in a nested worktree before rc.5", async () => {
    await install();
    let activeId = "";
    let candidateId = "";
    const store = createCliStore({ paths: project.paths, config: loadConfig(project.paths.config), clock: () => NOW });
    await store.withWriteLock("seed", 5_000, (db) => {
      const memories = new MemoryRepository(db, { clock: () => NOW });
      activeId = memories.create(humanMemory({ status: "active", scopeGlob: ".claude/worktrees/x/src/**" })).id;
      candidateId = memories.create(
        humanMemory({
          status: "candidate",
          scopeGlob: "**/*",
          lifecycleTriggers: ["before_tool"],
          triggerSignature: { tool: "edit", target: "path", pattern_kind: "glob", pattern: ".claude/worktrees/x/lib/a.ts" },
        }),
      ).id;
      memories.create(humanMemory({ status: "active", scopeGlob: "src/**" }));
      return { id: "seed:prefixed", kind: "seed", noop: false, wrote: true };
    });
    const check = checkOf((await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>(), "scope.worktree_prefixed");
    expect(check.status).toBe("warn");
    expect(check.summary).toBe("2 memory rows carry a .claude/worktrees/<name>/ prefix from before 0.6.0-rc.5");
    expect(check.detail).toEqual([`hm memory:demote ${activeId}`, `hm memory:reject ${candidateId}`].sort());
  });

  test("no prefixed rows: the check is not emitted; the order around install.version is unchanged", async () => {
    await install();
    const ids = (await runHm(project, ["doctor", "--json"], AT_NOW)).json<DoctorReport>().checks.map((c) => c.id);
    expect(ids).not.toContain("scope.worktree_prefixed");
    expect(ids[ids.indexOf("install.version") + 1]).toBe("install.settings");
    expect(ids.indexOf("store.workspace")).toBe(ids.indexOf("install.state_ignore") + 1);
  });
});
