/**
 * `hm install --host claude [--user] [--with-embeddings]` (spec §8.7, §11; m0-facts #1, #3, #10, #15–#17).
 *
 *  1 `.harness-memory/` directories, its `.gitignore` (`*`: ledgers and the database are never committed)
 *    + `config.json` defaults (`--with-embeddings` → npm install in the package root + enabled; a 0.6.0-rc.1
 *    install's `"autonomy_level": "standard"` becomes `"full"`, see `autonomyLevelMigration`)
 *  2 migrate (backup first) + `meta.installed_version` + snapshot build, under the store's lock
 *  3 hooks into `.claude/settings.local.json` (`--user`: `~/.claude/settings.json`), exec form
 *    `{command: <node>, args: [<dist/hook.js>, <event>], timeout}` per §8.2, idempotent merge
 *  4 `.claude/settings.local.json` in `.git/info/exclude` (a worktree's / submodule's pointer is followed)
 *  5 `install-manifest.json` (files touched + sha256, node path, version)
 *  6 provider probe (cached in meta) → `not_logged_in` guidance when needed
 *  7 self-test: `node dist/hook.js session-start` with synthetic stdin → one hooks.log line
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { DEFAULT_CONFIG, loadConfig, mergeConfig, type HarnessConfig } from "../../core/config";
import { EXIT_CODES } from "../../core/errors";
import { HARNESS_DIR_NAME, pathKey, resolvePaths, stateDirectories, TARGET_USER_VERSION, type HarnessPaths } from "../../core/paths";
import type { AutonomyLevel, MemoryType, ProbeResult } from "../../core/vocabulary";
import { resolveWorkspace, type Workspace } from "../../core/workspace";
import { META_KEYS, MetaRepository } from "../../db/repositories/meta";
import type { Store } from "../../db/store";
import { normalizeProbe, selectProvider, writeProbeCache, type ExtractionProvider } from "../../dream/extract/providers";
import type { CommandContext, NpmRunResult } from "../context";
import { flagBoolean, flagString, type OptionSpecs } from "../lib/args";
import { AUTO_MEMORY_ACTIVATE_TYPES, AUTO_MEMORY_DEFAULT_TYPES, AUTO_MEMORY_INDEX_FILE, listAutoMemoryNotes, locateAutoMemory, selectAutoMemoryNotes } from "../lib/auto-memory";
import { CliInputError, guard, usageError } from "../lib/cli-error";
import { probeGuidance, readSnapshotFacts } from "../lib/diagnostics";
import { readManifest, sha256File, writeManifest, type InstallManifest, type ManifestFile } from "../lib/manifest";
import { formatMs, pluralize } from "../lib/output";
import {
  ensureStateGitignore,
  findExecutable,
  GIT_EXCLUDE_LINE,
  gitDirectory,
  gitExcludeFile,
  hasGitExcludeLine,
  projectSettingsFile,
  resolveHookScript,
  siblingScripts,
  userSettingsFile,
} from "../lib/paths";
import { runHookSelfTest, type SelfTestResult } from "../lib/selftest";
import {
  chooseHookForm,
  detectClaudeVersion,
  findGitBash,
  HOOK_REGISTRATIONS,
  listHarnessHooks,
  mergeHarnessHooks,
  readSettingsFile,
  writeSettingsFile,
  type HarnessHookEntry,
  type HookCommandSpec,
  type HookForm,
  type HookShell,
  type SettingsFile,
} from "../lib/settings";
import { CLI_LOCK_WAIT_MS, createCliStore, EXIT_USAGE } from "../lib/store";
import { compareSemver, parseSemver } from "../lib/version";

export const installOptions: OptionSpecs = {
  host: { type: "string", description: "Host to install for (this build: claude)", placeholder: "claude" },
  user: { type: "boolean", description: "Register the hooks in ~/.claude/settings.json instead of the project's .claude/settings.local.json" },
  "with-embeddings": { type: "boolean", description: "npm install @xenova/transformers and enable dense retrieval" },
  "hook-form": { type: "string", description: "exec (default when claude ≥ 2.1.139 or unknown) | shell | auto", placeholder: "auto" },
  "hook-script": { type: "string", description: "Absolute dist/hook.js to register (default: this package's)", placeholder: "<path>" },
  "skip-probe": { type: "boolean", description: "Do not probe the extraction provider" },
  "skip-self-test": { type: "boolean", description: "Do not run the hook once after registering it" },
};

export interface InstallReport {
  ok: boolean;
  version: string;
  root: string;
  scope: "project" | "user";
  settings_file: string;
  hook_script: string;
  hook_form: HookForm;
  shell: HookShell | null;
  node: string;
  claude_version: string | null;
  events: string[];
  replaced_entries: number;
  /**
   * `autonomy_level` is the effective level after this run; `autonomy_level_migrated_from` names the value a pre-rc.2
   * install's default (0.6.0-rc.1's) left in the file when this run replaced it with `full` (`autonomyLevelMigration`),
   * null otherwise.
   */
  config: { path: string; created: boolean; embeddings_enabled: boolean; autonomy_level: AutonomyLevel; autonomy_level_migrated_from: "standard" | null };
  /** The `extraction.auto_activate_types` this run wrote because the project's auto-memory index exists and the key was absent (`autoActivateTypesMigration`); null when nothing was written. */
  auto_activate_types_defaulted: MemoryType[] | null;
  embeddings: { requested: boolean; installed: boolean; output: string | null };
  database: { path: string; user_version: number; migrated_from: number | null; backup: string | null; snapshot_built: boolean };
  snapshot_counts: { active: number; candidates: number; unreachable: number } | null;
  git_exclude: { path: string; added: boolean; already: boolean } | null;
  /** `.harness-memory/.gitignore` (`*`), written for every scope and checkout layout; `created` is false when a file was already there. */
  git_ignore: { path: string; created: boolean };
  /** Claude Code's auto memory directory of this project and its feedback-note count (`hm import --from auto-memory`); null when absent. */
  auto_memory: { dir: string; notes: number } | null;
  manifest: string;
  probe: { provider: string | null; result: ProbeResult | null; skipped: boolean; guidance: string | null; detail?: string | null };
  self_test: SelfTestResult | { skipped: true; reason: string };
  warnings: string[];
  /** The linked worktree the command was run from when it installed for the repository (rc.5 §3), else null. */
  worktree: string | null;
  /** A worktree-local `.harness-memory` the repository's store makes unused, with the commands that reach it; never read or written. */
  fork: { path: string; commands: string[] } | null;
}

export interface InstallTarget {
  paths: HarnessPaths;
  /** The linked worktree the command was run from when it installs for the repository, else null. */
  worktree: string | null;
  /** `<worktree>/.harness-memory` when it exists and is not the target store, else null. */
  fork: string | null;
}

/** True when `path` is `dir` itself or lies below it (real-path identity, at a `/` boundary). */
function isWithin(path: string, dir: string): boolean {
  const key = pathKey(path);
  const base = pathKey(dir);
  return key === base || key.startsWith(base.endsWith("/") ? base : `${base}/`);
}

/**
 * D17: the registered hook script serves every checkout, so a default script (not the `--hook-script` flag; the test
 * seam counts as the default) inside a linked worktree that has a main checkout would die with that worktree. Returns
 * the reason when that holds for `workspace` (the cwd's), else null. `hm install` refuses; `hm doctor --fix` does not re-point.
 */
export function hookScriptInWorktree(workspace: Workspace, hookScript: string): { message: string; hint: string } | null {
  if (
    workspace.worktree === null ||
    workspace.main === null ||
    !(workspace.origin === "repository" || workspace.origin === "fork" || workspace.origin === "none") ||
    !isWithin(hookScript, workspace.worktree)
  ) {
    return null;
  }
  return {
    message: `the hook script ${hookScript} is inside the worktree ${workspace.worktree}; it would be registered for every checkout and is deleted with the worktree`,
    hint: "install harness-memory outside the worktree, or pass --hook-script <path>",
  };
}

/**
 * Where `hm install` installs (rc.5 §3, D12): once per repository. A literal root (`--root`, a store-dir `--db`) inside a
 * linked worktree that has a main checkout is refused (usageError, exit 2). Otherwise a worktree-local store at the
 * worktree root (origin `fork`) gives way to the main checkout; every other origin keeps `ctx.paths` (for `none` the CLI
 * already resolved the main checkout). A `<worktree>/.harness-memory` that is not the target is reported, never touched.
 */
export function resolveInstallTarget(ctx: CommandContext): InstallTarget {
  if (ctx.literalRoot) {
    const at = resolveWorkspace(ctx.paths.root);
    if (at.worktree !== null && at.main !== null) {
      throw usageError(
        `${ctx.paths.root} is in a linked worktree of ${at.main}; harness-memory is installed once per repository`,
        `run \`hm install --host claude\` from the worktree, or pass --root ${at.main}`
      );
    }
  }
  const workspace = ctx.workspace;
  const forRepository =
    workspace.worktree !== null &&
    workspace.main !== null &&
    (ctx.literalRoot ? pathKey(ctx.paths.root) === pathKey(workspace.main) : workspace.origin === "repository" || workspace.origin === "fork" || workspace.origin === "none");
  const paths = !ctx.literalRoot && workspace.origin === "fork" && workspace.main !== null ? resolvePaths(workspace.main) : ctx.paths;
  if (!forRepository || workspace.worktree === null) return { paths, worktree: null, fork: null };
  const local = join(workspace.worktree, HARNESS_DIR_NAME);
  const fork = existsSync(local) && pathKey(local) !== pathKey(paths.dir) ? local : null;
  return { paths, worktree: workspace.worktree, fork };
}

export interface NpmSpawnPlan {
  file: string;
  args: string[];
  shell: boolean;
}

/** The `npm-cli.js` bundled with the node binary at `execPath` (`<dir>/node_modules/npm/…` on Windows, `<dir>/../lib/node_modules/npm/…` elsewhere), or null. */
export function bundledNpmCli(execPath: string = process.execPath): string | null {
  const dir = dirname(execPath);
  for (const candidate of [join(dir, "node_modules", "npm", "bin", "npm-cli.js"), resolve(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * How `npm <args>` is spawned: the npm bundled with the running node, through node itself (absolute paths,
 * no shell); otherwise PATH's `npm`. On Windows that is the `npm.cmd` shim, which needs cmd.exe and gets its
 * absolute path as one quoted command string: a bare `npm.cmd` would be looked up in the cwd before PATH, and
 * an args array next to `shell: true` is deprecated (DEP0190). Null when no npm can be found.
 */
export function planNpmSpawn(args: readonly string[], options: { execPath?: string; platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv } = {}): NpmSpawnPlan | null {
  const execPath = options.execPath ?? process.execPath;
  const bundled = bundledNpmCli(execPath);
  if (bundled !== null) return { file: execPath, args: [bundled, ...args], shell: false };
  if ((options.platform ?? process.platform) !== "win32") return { file: "npm", args: [...args], shell: false };
  const shim = findExecutable(["npm.cmd"], options.env ?? process.env);
  if (shim === null) return null;
  return { file: `"${shim}" ${args.join(" ")}`, args: [], shell: true };
}

function defaultRunNpm(args: readonly string[], cwd: string): NpmRunResult {
  const plan = planNpmSpawn(args);
  if (plan === null) return { ok: false, output: "npm not found: no npm-cli.js next to the running node and no npm.cmd on PATH" };
  try {
    const run = spawnSync(plan.file, plan.args, { cwd, encoding: "utf8", shell: plan.shell, windowsHide: true, timeout: 10 * 60_000 });
    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`.trim();
    return { ok: run.status === 0, output: run.error === undefined ? output : `${run.error.message}\n${output}`.trim() };
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The parsed `config.json` when it holds a JSON object; null when the file is missing, malformed or not an object. */
export function readConfigRecord(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Writes defaults when missing; merges `patch` into the existing file otherwise (unknown keys are kept). A patch spreads
 * one level into a plain object only: an `extraction` that is an array or a string is replaced, never spread into
 * (`["x"]` used to come back as `{"0":"x", …}`).
 */
export function ensureConfigFile(paths: HarnessPaths, patch: Record<string, unknown> | null): { created: boolean; config: HarnessConfig } {
  const existing = readConfigRecord(paths.config);
  const created = existing === null;
  const next: Record<string, unknown> = existing ?? structuredClone(DEFAULT_CONFIG as unknown as Record<string, unknown>);
  if (patch !== null) {
    for (const [key, value] of Object.entries(patch)) {
      const current = next[key];
      next[key] = isPlainObject(current) && isPlainObject(value) ? { ...current, ...value } : value;
    }
  }
  if (created || patch !== null) {
    mkdirSync(dirname(paths.config), { recursive: true });
    writeFileSync(paths.config, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  }
  return { created, config: mergeConfig(DEFAULT_CONFIG, next) };
}

/** The pre-release that made `full` the default: every 0.6.0 pre-release sorting before it wrote `standard` instead. */
const FULL_AUTONOMY_VERSION = "0.6.0-rc.2";

/**
 * True for the builds whose `hm install` wrote `"autonomy_level": "standard"` into a fresh config.json as the default:
 * every 0.6.0 pre-release before rc.2 (`0.6.0-rc.1`, the one that shipped; also `0.6.0-rc.0`, `0.6.0-dev.3`, `0.6.0-alpha`).
 * False for the release (`0.6.0`), rc.2 and later pre-releases (`0.6.0-rc.10`), every other core (`0.5.1`, `0.6.1`, `1.0.0`)
 * and anything that is not a version — the safe side, since a false negative only leaves a file alone.
 */
export function isPreFullAutonomyVersion(version: string): boolean {
  const parsed = parseSemver(version);
  if (parsed === null || parsed.prerelease.length === 0) return false;
  const [major, minor, patch] = parsed.core;
  if (major !== 0 || minor !== 6 || patch !== 0) return false;
  return compareSemver(version, FULL_AUTONOMY_VERSION) < 0;
}

/**
 * INV-1: 0.6.0-rc.1's install wrote the whole DEFAULT_CONFIG of its day — `"autonomy_level": "standard"` included — into
 * a fresh config.json, and an explicit value beats rc.2's new default `full` (`mergeConfig` → `pickEnum`), so no project
 * installed by rc.1 would ever see the headline change. The previous install manifest's `version` is the discriminator:
 * a `standard` in a project installed by a pre-rc.2 build is that default and becomes `full`; a project without a manifest
 * (never installed by rc.1) or installed by rc.2 or later chose `standard` deliberately and keeps it, as does every other
 * value. Returns the level being replaced, or null when the file is to stay as it is.
 */
export function autonomyLevelMigration(configFile: string, previous: InstallManifest | null): "standard" | null {
  if (previous === null || !isPreFullAutonomyVersion(previous.version)) return null;
  return readConfigRecord(configFile)?.autonomy_level === "standard" ? "standard" : null;
}

/**
 * Design §4.2: where Claude Code's auto-memory is on, the recommended allow-list is AUTO_MEMORY_ACTIVATE_TYPES. Written only
 * when the project's auto-memory INDEX exists (`memory/MEMORY.md` itself — `detectAutoMemory` needs only the directory) and
 * the pre-existing config file (if any) has no `extraction.auto_activate_types` key, so an explicit value (hand-written, or
 * the whole DEFAULT_CONFIG an earlier install wrote) is never overridden. Runs before `ensureConfigFile` writes. Returns the
 * list to write, or null for "leave the file".
 */
export function autoActivateTypesMigration(configFile: string, autoMemory: InstallReport["auto_memory"]): MemoryType[] | null {
  if (autoMemory === null || !existsSync(join(autoMemory.dir, AUTO_MEMORY_INDEX_FILE))) return null;
  const extraction = readConfigRecord(configFile)?.extraction;
  if (typeof extraction === "object" && extraction !== null && !Array.isArray(extraction) && "auto_activate_types" in extraction) return null;
  return [...AUTO_MEMORY_ACTIVATE_TYPES];
}

/** `settings` entries that match the manifest exactly (same node and hook script) per registered event. */
export function compareRegistration(manifest: InstallManifest, entries: readonly HarnessHookEntry[]): { missing: string[]; mismatched: string[]; duplicates: string[] } {
  const missing: string[] = [];
  const mismatched: string[] = [];
  const duplicates: string[] = [];
  for (const event of manifest.events) {
    const matches = entries.filter((entry) => entry.claudeEvent === event);
    if (matches.length === 0) {
      missing.push(event);
      continue;
    }
    if (matches.length > 1) duplicates.push(event);
    const exact = matches.some((entry) => entry.script === manifest.hook_script && entry.node === manifest.node);
    if (!exact) mismatched.push(event);
  }
  return { missing, mismatched, duplicates };
}

/**
 * What a re-run of `hm install` would change in this project, one line each — the detail of `hm doctor`'s `install.version`
 * warning (design §6.1): the rc.1 → rc.2 `autonomy_level` flip, the §4.2 allow-list default, a pending schema migration,
 * hook registrations that differ from the manifest. Computed from the same functions install uses; read-only.
 */
export function pendingInstallChanges(
  ctx: Pick<CommandContext, "paths" | "env" | "platform">,
  manifest: InstallManifest | null,
  db: { migrationNeeded: boolean; userVersion: number | null }
): string[] {
  const lines: string[] = [];
  if (autonomyLevelMigration(ctx.paths.config, manifest) === "standard") lines.push("autonomy_level standard → full");
  const allowList = autoActivateTypesMigration(ctx.paths.config, detectAutoMemory(ctx));
  if (allowList !== null) lines.push(`extraction.auto_activate_types → ${JSON.stringify(allowList)} (auto-memory detected)`);
  if (db.migrationNeeded) lines.push(`schema v${String(db.userVersion ?? "?")} → v${String(TARGET_USER_VERSION)}`);
  if (manifest !== null) {
    let settings: SettingsFile["settings"] | null = null;
    try {
      settings = readSettingsFile(manifest.settings_file).settings;
    } catch {
      // a settings file that cannot be read or parsed is install.settings's finding (readSettingsFacts reports it FAIL in the same doctor run), not this list's
    }
    if (settings !== null) {
      const diff = compareRegistration(manifest, listHarnessHooks(settings));
      const differing = new Set([...diff.missing, ...diff.mismatched, ...diff.duplicates]).size;
      if (differing > 0) lines.push(`hook registration differs (${pluralize(differing, "event")})`);
    }
  }
  return lines;
}

/**
 * Adds `.claude/settings.local.json` to git's exclude file (m0-facts #17): `.git/info/exclude`, or the
 * repository's for a worktree / submodule checkout. Null when the project has no `.git`, or its pointer
 * file cannot be resolved (the caller warns).
 */
export function ensureGitExclude(root: string): { path: string; added: boolean; already: boolean } | null {
  const file = gitExcludeFile(root);
  if (file === null) return null;
  let content = "";
  try {
    content = readFileSync(file, "utf8");
  } catch {
    content = "";
  }
  if (hasGitExcludeLine(content)) return { path: file, added: false, already: true };
  mkdirSync(dirname(file), { recursive: true });
  const prefix = content.length === 0 || content.endsWith("\n") ? "" : "\n";
  appendFileSync(file, `${prefix}${GIT_EXCLUDE_LINE}\n`, "utf8");
  return { path: file, added: true, already: false };
}

export interface MigrateForInstallResult {
  userVersion: number;
  migratedFrom: number | null;
  backup: string | null;
  snapshotBuilt: boolean;
}

/** One lock session: migrate when needed, stamp `installed_version`, always build the snapshot. */
export async function migrateForInstall(store: Store, version: string): Promise<MigrateForInstallResult> {
  const result = await store.withWriteLock(
    "install",
    CLI_LOCK_WAIT_MS,
    (db) => {
      new MetaRepository(db).set(META_KEYS.installedVersion, version);
      return { id: null, kind: "install", noop: true, wrote: true };
    },
    { alwaysSnapshot: true }
  );
  return {
    userVersion: result.userVersion,
    migratedFrom: result.migrated === null || result.migrated.applied.length === 0 ? null : result.migrated.from,
    backup: result.backupPath,
    snapshotBuilt: result.snapshotBuilt,
  };
}

export async function probeForInstall(
  store: Store,
  paths: HarnessPaths,
  config: HarnessConfig,
  now: string,
  provider: ExtractionProvider | null
): Promise<{ provider: string | null; result: ProbeResult | null; detail: string | null; guidance: string | null }> {
  if (provider === null) return { provider: null, result: null, detail: null, guidance: probeGuidance("missing") };
  if (provider.name === "replay") return { provider: provider.name, result: "ok", detail: null, guidance: null };
  const outcome = normalizeProbe(await provider.probe({ config, paths, now }));
  await store.withWriteLock("install:probe", CLI_LOCK_WAIT_MS, (db) => {
    writeProbeCache(db, { at: now, result: outcome.result, detail: outcome.detail });
    return { id: null, kind: "probe", noop: true, wrote: true };
  });
  return { provider: provider.name, result: outcome.result, detail: outcome.detail, guidance: probeGuidance(outcome.result) };
}

/**
 * The project's Claude Code auto memory directory and how many of its notes are `feedback` (what `hm import --from
 * auto-memory` would take), for the install hint. Read-only; null when the directory is absent or unreadable.
 */
export function detectAutoMemory(ctx: Pick<CommandContext, "paths" | "env" | "platform">): InstallReport["auto_memory"] {
  try {
    const lookup = locateAutoMemory(ctx.paths.root, { env: ctx.env, platform: ctx.platform });
    if (lookup.location === null) return null;
    const notes = selectAutoMemoryNotes(listAutoMemoryNotes(lookup.location.dir).notes, AUTO_MEMORY_DEFAULT_TYPES).selected.length;
    return { dir: lookup.location.dir, notes };
  } catch {
    return null;
  }
}

/** Package layouts that keep one directory per version: the registered hook path dies with the next upgrade. */
const PER_VERSION_PATH = /[\\/](?:\.pnpm|_npx|\.yarn)[\\/]/;

/**
 * A re-run rewrites the manifest from the current state, where the settings file now exists and the exclude line
 * is already present; the first run's record of having created them is what lets `uninstall` remove them again.
 */
function previousSettingsCreated(previous: InstallManifest | null, settingsFile: string): boolean {
  return previous !== null && previous.settings_file === settingsFile && previous.files.some((file) => file.role === "settings" && file.created);
}

function previousExcludeAdded(previous: InstallManifest | null, path: string): boolean {
  return previous !== null && previous.git_exclude !== null && previous.git_exclude.path === path && previous.git_exclude.added;
}

export function renderInstallReport(report: InstallReport): string[] {
  const lines: string[] = [];
  lines.push(`harness-memory ${report.version} ${report.ok ? "installed" : "installed with problems"} for Claude Code`);
  lines.push(`  project     ${report.root}`);
  if (report.worktree !== null) lines.push(`  worktree    ${report.worktree} (installed for the repository)`);
  if (report.fork !== null) {
    lines.push(`  fork        ${report.fork.path} is not used while the repository has a store`);
    for (const command of report.fork.commands) lines.push(`              ${command}`);
  }
  lines.push(`  hooks       ${report.events.length} events → ${report.settings_file} (${report.hook_form} form${report.shell === null ? "" : `, shell ${report.shell}`}${report.replaced_entries > 0 ? `, replaced ${report.replaced_entries} earlier entries` : ""})`);
  lines.push(`  node        ${report.node}${report.claude_version === null ? "" : `  (claude ${report.claude_version})`}`);
  lines.push(`  hook script ${report.hook_script}`);
  const db = report.database;
  const migrated =
    db.migrated_from === null ? "" : db.migrated_from === 0 && db.backup === null ? " (created)" : ` (migrated from v${String(db.migrated_from)}${db.backup === null ? "" : `, backup ${db.backup}`})`;
  lines.push(`  database    ${db.path} v${String(db.user_version)}${migrated}`);
  const counts = report.snapshot_counts;
  lines.push(`  snapshot    ${db.snapshot_built ? "built" : "not rebuilt"}${counts === null ? "" : ` (active ${String(counts.active)}, candidates ${String(counts.candidates)}${counts.unreachable > 0 ? `, unreachable ${String(counts.unreachable)}` : ""})`}`);
  const migratedLevel = report.config.autonomy_level_migrated_from;
  lines.push(
    `  config      ${report.config.path}${report.config.created ? " (created)" : ""}; embeddings ${report.config.embeddings_enabled ? "enabled" : "off"}; autonomy_level ${report.config.autonomy_level}${
      migratedLevel === null ? "" : ` (a pre-rc.2 install (0.6.0-rc.1) wrote "${migratedLevel}" — set "autonomy_level": "${migratedLevel}" in config.json to keep the review gate)`
    }${report.auto_activate_types_defaulted === null ? "" : `; extraction.auto_activate_types defaulted to ${report.auto_activate_types_defaulted.join(", ")} (auto-memory detected)`}`
  );
  if (report.git_exclude !== null) {
    lines.push(`  git         ${GIT_EXCLUDE_LINE} ${report.git_exclude.added ? "added to" : "already in"} ${report.git_exclude.path}`);
  }
  lines.push(`  git         ${report.git_ignore.path} ${report.git_ignore.created ? "written" : "kept"} (nothing under .harness-memory/ is ever committed)`);
  if (report.probe.skipped) lines.push("  provider    probe skipped");
  else if (report.probe.provider === null) lines.push(`  provider    none found — ${report.probe.guidance ?? ""}`.trimEnd());
  else lines.push(`  provider    ${report.probe.provider} — probe ${report.probe.result ?? "?"}${report.probe.detail ? ` (${report.probe.detail})` : ""}${report.probe.guidance === null ? "" : `; ${report.probe.guidance}`}`);
  if ("skipped" in report.self_test) lines.push(`  self-test   skipped (${report.self_test.reason})`);
  else if (report.self_test.ok) lines.push(`  self-test   ${report.self_test.event} ok (${formatMs(report.self_test.durationMs)}, hook status ${report.self_test.logEntry?.status ?? "?"})`);
  else lines.push(`  self-test   FAILED: ${report.self_test.error ?? "unknown error"}`);
  lines.push(`  manifest    ${report.manifest}`);
  for (const warning of report.warnings) lines.push(`  warning     ${warning}`);
  const importable = report.ok ? ["CLAUDE.md", "AGENTS.md"].find((name) => existsSync(join(report.root, name))) : undefined;
  if (importable !== undefined) {
    lines.push(`  import      \`hm import --from ${importable}\` turns its bullets into human memories (a confirmation table lets you pick)`);
  }
  if (report.ok && report.auto_memory !== null && report.auto_memory.notes > 0) {
    lines.push(`  import      \`hm import --from auto-memory\` turns Claude Code's ${pluralize(report.auto_memory.notes, "auto-memory feedback note")} into human memories (${report.auto_memory.dir})`);
  }
  lines.push(report.ok ? "Open Claude Code in this project; `hm status` shows what the hooks learn." : "Run `hm doctor` for details.");
  return lines;
}

export async function runInstall(ctx: CommandContext): Promise<number> {
  return guard(ctx, () => install(ctx));
}

async function install(ctx: CommandContext): Promise<number> {
  const host = flagString(ctx.args, "host") ?? "claude";
  if (host !== "claude") {
    ctx.out.error(`install --host ${host}: not in this build (v1 ships the Claude Code host; codex/opencode/all arrive later)`);
    return EXIT_USAGE;
  }
  const formFlag = flagString(ctx.args, "hook-form") ?? "auto";
  if (formFlag !== "auto" && formFlag !== "exec" && formFlag !== "shell") {
    ctx.out.error(`--hook-form must be auto, exec or shell (got ${formFlag})`);
    return EXIT_USAGE;
  }
  const userScope = flagBoolean(ctx.args, "user");
  const withEmbeddings = flagBoolean(ctx.args, "with-embeddings");
  const warnings: string[] = [];

  // rc.5 §3: one install per repository, from any checkout. Every step below works on the target, never on a fork.
  const target = resolveInstallTarget(ctx);
  // Only `run.paths` is read below; the config is loaded from `run.paths.config` once its file has been ensured.
  const run: CommandContext = target.paths === ctx.paths ? ctx : { ...ctx, paths: target.paths };

  const hookScriptFlag = flagString(ctx.args, "hook-script");
  const hookScript = hookScriptFlag ?? ctx.seams.hookScript ?? resolveHookScript();
  if (!existsSync(hookScript)) {
    ctx.out.error(`hook script not found: ${hookScript}`);
    ctx.out.note("hint: run `npm run build` in the harness-memory package (dist/hook.js is the registered launcher), or pass --hook-script <path>");
    return EXIT_CODES.error;
  }
  const siblings = siblingScripts(hookScript);
  for (const [name, file] of Object.entries(siblings)) {
    if (!existsSync(file)) warnings.push(`${name} bundle missing next to the hook script: ${file}`);
  }
  // D17: the registered script serves every checkout; one inside a worktree dies with it. Only --hook-script overrides.
  const inWorktree = hookScriptFlag === null ? hookScriptInWorktree(ctx.workspace, hookScript) : null;
  if (inWorktree !== null) throw new CliInputError(inWorktree.message, { exitCode: EXIT_CODES.error, hint: inWorktree.hint });
  if (PER_VERSION_PATH.test(hookScript)) {
    warnings.push(
      `hook script path changes when the package is upgraded (pnpm, npx and yarn's .yarn/ layout keep one directory per version): run \`hm install --host claude\` again after upgrading harness-memory, or \`hm doctor --fix\` once the hooks report a missing script`
    );
  }

  // What the last install left behind (null on a first install): the version that wrote config.json's defaults, and
  // what that run created, so a re-run's manifest keeps the record uninstall needs. Read before anything is rewritten.
  const previous = readManifest(run.paths.manifest);
  // Read-only look under the host's config directory: drives the §4.2 allow-list default below and the import hint in the report.
  const autoMemory = detectAutoMemory(run);

  // 1 directories (+ .gitignore) + config
  for (const dir of stateDirectories(run.paths)) mkdirSync(dir, { recursive: true });
  const gitIgnore = ensureStateGitignore(run.paths);
  const embeddings = { requested: withEmbeddings, installed: false, output: null as string | null };
  let configPatch: Record<string, unknown> | null = null;
  if (withEmbeddings) {
    if (ctx.packageRoot === null) {
      // Never npm-install in the project directory: that runs the project's lifecycle scripts and .npmrc,
      // and the package that must receive the dependency is unknown anyway (plan §4 B3: the package root).
      warnings.push("npm install @xenova/transformers skipped: the harness-memory package directory was not found (run it inside the package yourself); embeddings stay disabled");
    } else {
      const runNpm = ctx.seams.runNpm ?? defaultRunNpm;
      const cwd = ctx.packageRoot;
      ctx.out.line(`installing @xenova/transformers in ${cwd} …`);
      const npm = runNpm(["install", "@xenova/transformers"], cwd);
      embeddings.installed = npm.ok;
      embeddings.output = npm.output.length === 0 ? null : npm.output.slice(-2000);
      if (npm.ok) configPatch = { embeddings: { enabled: true } };
      else warnings.push(`npm install @xenova/transformers failed; embeddings stay disabled (${npm.output.split("\n").slice(-1)[0] ?? "no output"})`);
    }
  }
  const autonomyMigratedFrom = autonomyLevelMigration(run.paths.config, previous);
  if (autonomyMigratedFrom !== null) configPatch = { ...(configPatch ?? {}), autonomy_level: "full" satisfies AutonomyLevel };
  const autoActivateDefault = autoActivateTypesMigration(run.paths.config, autoMemory);
  if (autoActivateDefault !== null) configPatch = { ...(configPatch ?? {}), extraction: { auto_activate_types: autoActivateDefault } };
  const configFile = ensureConfigFile(run.paths, configPatch);
  const config = loadConfig(run.paths.config);

  // 2 database + snapshot
  const store = createCliStore({ paths: run.paths, config, clock: ctx.clock, stderr: ctx.stderr });
  const database = await migrateForInstall(store, ctx.version);
  const snapshotFacts = readSnapshotFacts(run.paths, ctx.nowMs());

  // 3 hooks
  const claudeVersion = (ctx.seams.detectClaudeVersion ?? detectClaudeVersion)();
  const form = chooseHookForm(claudeVersion, formFlag);
  const gitBash = (ctx.seams.findGitBash ?? (() => findGitBash(ctx.env, ctx.platform)))();
  const shell: HookShell | null = form === "shell" && ctx.platform === "win32" ? (gitBash === null ? "powershell" : "bash") : null;
  const spec: HookCommandSpec = { execPath: ctx.execPath, hookScript, form, shell };
  if (ctx.execPath.includes("/Cellar/")) {
    warnings.push(`Homebrew node: \`brew upgrade node\` removes ${ctx.execPath}, which the hooks pin; afterwards run \`hm doctor --fix\` (or \`hm install --host claude\`) in each project`);
  }
  const settingsFile = userScope ? userSettingsFile(ctx.env) : projectSettingsFile(run.paths.root);
  const current = readSettingsFile(settingsFile);
  const merged = mergeHarnessHooks(current.settings, spec);
  writeSettingsFile(settingsFile, merged.settings);
  if (ctx.platform === "win32" && gitBash === null) warnings.push("Git Bash not found: Claude Code will use its PowerShell tool; pitfalls learned under bash still fire (canonical tool `bash`)");

  // 4 git exclude (project scope; a worktree's / submodule's .git pointer is followed to the repository's info/exclude)
  const gitExclude = userScope ? null : ensureGitExclude(run.paths.root);
  if (!userScope && gitExclude === null && gitDirectory(run.paths.root) !== null) {
    warnings.push(`${GIT_EXCLUDE_LINE} was not added to git's exclude file (.git is a pointer whose gitdir could not be resolved); add the line to .gitignore so the hooks' local paths are never committed`);
  }

  // 5 manifest
  const files: ManifestFile[] = [
    { path: settingsFile, role: "settings", sha256: sha256File(settingsFile), created: !current.existed || previousSettingsCreated(previous, settingsFile) },
    { path: run.paths.config, role: "config", sha256: sha256File(run.paths.config), created: configFile.created },
    { path: gitIgnore.path, role: "git_ignore", sha256: sha256File(gitIgnore.path), created: gitIgnore.created },
    { path: hookScript, role: "hook_script", sha256: sha256File(hookScript), created: false },
    { path: siblings.worker, role: "worker_script", sha256: sha256File(siblings.worker), created: false },
  ];
  if (gitExclude !== null) files.push({ path: gitExclude.path, role: "git_exclude", sha256: sha256File(gitExclude.path), created: false });
  const manifest: InstallManifest = {
    schema: "install-manifest.v1",
    version: ctx.version,
    installed_at: ctx.clock(),
    host: "claude",
    scope: userScope ? "user" : "project",
    root: run.paths.root,
    node: ctx.execPath,
    hook_script: hookScript,
    hook_form: form,
    shell,
    settings_file: settingsFile,
    events: HOOK_REGISTRATIONS.map((registration) => registration.claudeEvent),
    claude_version: claudeVersion,
    git_exclude: gitExclude === null ? null : { path: gitExclude.path, line: GIT_EXCLUDE_LINE, added: gitExclude.added || previousExcludeAdded(previous, gitExclude.path) },
    files,
  };
  writeManifest(run.paths.manifest, manifest);

  // 6 probe
  let probe: InstallReport["probe"] = { provider: null, result: null, skipped: true, guidance: null };
  if (!flagBoolean(ctx.args, "skip-probe")) {
    const provider = ctx.seams.provider !== undefined ? ctx.seams.provider : selectProvider(config, { paths: run.paths });
    try {
      probe = { ...(await probeForInstall(store, run.paths, config, ctx.clock(), provider)), skipped: false };
    } catch (error) {
      probe = { provider: provider?.name ?? null, result: null, skipped: false, guidance: null };
      warnings.push(`provider probe failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 7 self-test
  let selfTest: InstallReport["self_test"];
  if (flagBoolean(ctx.args, "skip-self-test")) {
    selfTest = { skipped: true, reason: "--skip-self-test" };
  } else {
    const runner = ctx.seams.selfTest ?? runHookSelfTest;
    const outcome = runner({ paths: run.paths, hookScript, execPath: ctx.execPath, event: "session-start", env: ctx.env });
    selfTest = outcome ?? { skipped: true, reason: "no self-test runner" };
  }

  const report: InstallReport = {
    ok: warnings.every((warning) => !warning.startsWith("npm install")) && ("skipped" in selfTest || selfTest.ok),
    version: ctx.version,
    root: run.paths.root,
    scope: userScope ? "user" : "project",
    settings_file: settingsFile,
    hook_script: hookScript,
    hook_form: form,
    shell,
    node: ctx.execPath,
    claude_version: claudeVersion,
    events: manifest.events,
    replaced_entries: merged.replaced,
    config: {
      path: run.paths.config,
      created: configFile.created,
      embeddings_enabled: config.embeddings.enabled,
      autonomy_level: config.autonomy_level,
      autonomy_level_migrated_from: autonomyMigratedFrom,
    },
    auto_activate_types_defaulted: autoActivateDefault,
    embeddings,
    database: { path: run.paths.db, user_version: database.userVersion, migrated_from: database.migratedFrom, backup: database.backup, snapshot_built: database.snapshotBuilt },
    snapshot_counts:
      snapshotFacts.counts === null ? null : { active: snapshotFacts.counts.active, candidates: snapshotFacts.counts.candidates, unreachable: snapshotFacts.counts.unreachable },
    git_exclude: gitExclude,
    git_ignore: gitIgnore,
    auto_memory: autoMemory,
    manifest: run.paths.manifest,
    probe,
    self_test: selfTest,
    warnings,
    worktree: target.worktree,
    fork: target.fork === null || target.worktree === null ? null : { path: target.fork, commands: [`hm memory:export --root ${target.worktree}`, `hm uninstall --purge --root ${target.worktree}`] },
  };
  ctx.out.result(report, renderInstallReport);
  return report.ok ? EXIT_CODES.ok : EXIT_CODES.error;
}
