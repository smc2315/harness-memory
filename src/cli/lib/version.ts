/**
 * Prerelease-aware version comparison for the CLI (design §6.1): `hm doctor` / `hm status` compare the recorded install
 * (`install-manifest.json`, `meta.installed_version`) with the running package, and `hm install` decides which 0.6.0
 * pre-release wrote `autonomy_level: standard`. `compareVersions` in ./settings.ts stays digit-only: it orders Claude Code's
 * own version string and would sort `0.6.0` before `0.6.0-rc.2`.
 */

export interface ParsedSemver {
  core: [number, number, number];
  prerelease: string[];
}

/** `major.minor.patch`, optional `-identifiers` (dot-separated, non-empty, `[0-9A-Za-z-]`), optional `+build` (dropped). */
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Null for anything that is not `major.minor.patch[-pre][+build]` after trimming: `unknown`, `""`, `v1.2.3`, `0.6`, `0.6.0.1`. */
export function parseSemver(version: string): ParsedSemver | null {
  const match = SEMVER.exec(version.trim());
  if (match === null) return null;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], prerelease: match[4] === undefined ? [] : match[4].split(".") };
}

/**
 * Semver §11.4 for pre-release identifier lists: numeric identifiers compare numerically and sort before alphanumeric
 * ones, alphanumeric ones compare in ASCII order, and when every shared identifier is equal the shorter list sorts first.
 */
function comparePrereleaseIdentifiers(left: readonly string[], right: readonly string[]): -1 | 0 | 1 {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined) return a === undefined ? -1 : 1;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    if (aNumeric) {
      const delta = Number(a) - Number(b);
      if (delta !== 0) return delta < 0 ? -1 : 1;
    } else if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Semver §11 precedence; build metadata ignored. An unparsable side sorts lowest and two unparsable sides are equal, so
 * a caller that must not warn on garbage checks `parseSemver` first (`versionDrift` does).
 */
export function compareSemver(left: string, right: string): -1 | 0 | 1 {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (a === null || b === null) return a === null && b === null ? 0 : a === null ? -1 : 1;
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index]! < b.core[index]! ? -1 : 1;
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length === 0 ? 1 : -1;
  }
  return comparePrereleaseIdentifiers(a.prerelease, b.prerelease);
}

/** How the recorded install relates to this build; null when `installed` is null or either side does not parse. */
export function versionDrift(installed: string | null, running: string): "older" | "newer" | "equal" | null {
  if (installed === null || parseSemver(installed) === null || parseSemver(running) === null) return null;
  const order = compareSemver(installed, running);
  return order < 0 ? "older" : order > 0 ? "newer" : "equal";
}
