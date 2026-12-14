/**
 * Process helpers shared by hooks (spawning the worker / embedding helper) and the worker
 * (spawning the headless extraction CLI). Spec §3.1, §5.4, §9.4 F5; facts in docs/redesign/m0-facts.md.
 */

import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * Exact variable names forwarded to child processes. Everything else — notably CLAUDECODE, CLAUDE_CODE_ENTRYPOINT /
 * CLAUDE_CODE_EXECPATH and the other host markers, CODEX* — is dropped. The exception is the extraction CLI's own
 * auth and routing (config dir, headless OAuth token, Bedrock / Vertex switches with their cloud credentials, corporate
 * CA bundles): a `claude` that works in the terminal must work for the worker, or the probe says `not_logged_in` to
 * someone who is logged in. The one host variable that does reach the detached worker is the session's own Claude binary
 * (CLAUDE_CODE_EXECPATH), and only under the product's name, HARNESS_MEMORY_CLAUDE_BIN: see `workerEnv`.
 */
const ENV_ALLOWLIST = new Set<string>([
  "PATH",
  "Path",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "TMPDIR",
  "SystemRoot",
  "SYSTEMROOT",
  "windir",
  "ComSpec",
  "PATHEXT",
  "HOMEDRIVE",
  "HOMEPATH",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramW6432",
  "CommonProgramFiles",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "OS",
  "USERNAME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TERM",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "CODEX_HOME",
  "HARNESS_MEMORY_HOME",
  "HARNESS_MEMORY_DEBUG",
  "HARNESS_MEMORY_CLAUDE_BIN",
  "HARNESS_MEMORY_CODEX_BIN",
  "HARNESS_MEMORY_PROVIDER",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_SKIP_BEDROCK_AUTH",
  "CLAUDE_CODE_SKIP_VERTEX_AUTH",
  "CLOUD_ML_REGION",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "REQUESTS_CA_BUNDLE",
]);

const ENV_PREFIX_ALLOWLIST = ["ANTHROPIC_", "OPENAI_", "XDG_", "AWS_", "GOOGLE_"];

/**
 * Allowlisted environment for every child we spawn. `HARNESS_MEMORY_DISABLE=1` is always set so
 * that hooks fired inside a nested `claude -p` exit before reading anything (recursion guard 1).
 */
export function providerEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (ENV_ALLOWLIST.has(key) || ENV_PREFIX_ALLOWLIST.some((prefix) => key.startsWith(prefix))) {
      env[key] = value;
    }
  }
  env.HARNESS_MEMORY_DISABLE = "1";
  return { ...env, ...extra };
}

/**
 * Env for the detached worker: providerEnv() plus HARNESS_MEMORY_CLAUDE_BIN taken from the session's
 * CLAUDE_CODE_EXECPATH when the former is unset or empty and the latter is not (no existence check:
 * resolveClaudeBinary ignores a path that does not exist).
 */
export function workerEnv(): Record<string, string> {
  const env = providerEnv();
  const own = process.env.HARNESS_MEMORY_CLAUDE_BIN;
  const session = process.env.CLAUDE_CODE_EXECPATH;
  if (own !== undefined && own !== "") env.HARNESS_MEMORY_CLAUDE_BIN = own;
  else if (session !== undefined && session !== "") env.HARNESS_MEMORY_CLAUDE_BIN = session;
  return env;
}

export interface SpawnDetachedOptions {
  cwd?: string;
  env?: Record<string, string>;
  /** Defaults to process.execPath (never a bare `node`, which may not be on PATH). */
  execPath?: string;
  /**
   * Called for a spawn failure that Node reports asynchronously (EAGAIN/EMFILE/ENFILE/ENOENT/EACCES arrive
   * as an `error` event after `spawn` has returned, so the try/catch below never sees them). Default: ignore.
   */
  onError?: (error: Error) => void;
}

/** Fire-and-forget child that survives this process (verified on Windows/Node, m0-facts #1). Returns the pid or null. */
export function spawnDetached(scriptPath: string, args: readonly string[], options: SpawnDetachedOptions = {}): number | null {
  try {
    const child = spawn(options.execPath ?? process.execPath, [scriptPath, ...args], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      cwd: options.cwd,
      env: options.env ?? providerEnv(),
    });
    // Without a listener a deferred spawn error is an uncaught exception that fires after the hook's own
    // try/catch has returned: Node exits 1 and the host shows a hook error (spec §8.6: exit is always 0).
    child.on("error", (error) => {
      try {
        options.onError?.(error);
      } catch {
        // the callback must not become the uncaught exception this listener exists to prevent
      }
    });
    child.unref();
    return child.pid ?? null;
  } catch {
    return null;
  }
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // EPERM means the process exists but belongs to someone else.
    return code === "EPERM";
  }
}

function searchPath(names: readonly string[]): string | null {
  const pathValue = process.env.PATH ?? process.env.Path ?? "";
  for (const dir of pathValue.split(delimiter)) {
    if (dir.length === 0) continue;
    for (const name of names) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function wingetClaude(): string | null {
  const local = process.env.LOCALAPPDATA;
  if (local === undefined) return null;
  const packages = join(local, "Microsoft", "WinGet", "Packages");
  if (!existsSync(packages)) return null;
  try {
    for (const entry of readdirSync(packages)) {
      if (!entry.startsWith("Anthropic.ClaudeCode_")) continue;
      const candidate = join(packages, entry, "claude.exe");
      if (existsSync(candidate)) return candidate;
    }
  } catch {
    // ignore unreadable package directories
  }
  return null;
}

/**
 * Resolution order (m0-facts #6): explicit override → the running Claude Code binary advertised to
 * hooks → PATH lookup → winget package directory. Returns null when nothing is found (`no_provider`).
 */
export function resolveClaudeBinary(): string | null {
  const override = process.env.HARNESS_MEMORY_CLAUDE_BIN;
  if (override !== undefined && override.length > 0 && existsSync(override)) return override;
  const advertised = process.env.CLAUDE_CODE_EXECPATH;
  if (advertised !== undefined && advertised.length > 0 && existsSync(advertised)) return advertised;
  const names = process.platform === "win32" ? ["claude.exe", "claude.cmd", "claude"] : ["claude"];
  return searchPath(names) ?? wingetClaude();
}

export function resolveCodexBinary(): string | null {
  const override = process.env.HARNESS_MEMORY_CODEX_BIN;
  if (override !== undefined && override.length > 0 && existsSync(override)) return override;
  const names = process.platform === "win32" ? ["codex.exe", "codex.cmd", "codex"] : ["codex"];
  return searchPath(names);
}
