/**
 * `src/cli/lib/version.ts`: the prerelease-aware comparison `hm doctor` / `hm status` use for the installed-vs-running
 * version check (design §6.1) and `hm install` uses for the rc.1 → rc.2 autonomy flip. Semver §11 ordering, build
 * metadata ignored, `unknown` and garbage unparsable (Review Focus 3).
 */

import { describe, expect, test } from "vitest";

import { compareSemver, parseSemver, versionDrift } from "../src/cli/lib/version";

describe("parseSemver", () => {
  test("splits core and prerelease, drops build metadata, trims", () => {
    expect(parseSemver("0.6.0-rc.4")).toEqual({ core: [0, 6, 0], prerelease: ["rc", "4"] });
    expect(parseSemver("1.2.3")).toEqual({ core: [1, 2, 3], prerelease: [] });
    expect(parseSemver("0.6.0-rc.1+build.7")).toEqual({ core: [0, 6, 0], prerelease: ["rc", "1"] });
    expect(parseSemver("1.0.0-alpha.beta")).toEqual({ core: [1, 0, 0], prerelease: ["alpha", "beta"] });
    expect(parseSemver(" 0.6.0-rc.1\n")).toEqual({ core: [0, 6, 0], prerelease: ["rc", "1"] });
  });

  test("RF3: version strings the install never wrote are null — unknown, empty, a leading v, two and four parts, garbage", () => {
    for (const version of ["unknown", "", "v0.6.0", "v0.6.0-rc.4", "0.6", "0.6.0.1", "0.6.0-", "0.6.0-rc..1", "rc.1", "garbage"]) {
      expect(parseSemver(version), JSON.stringify(version)).toBeNull();
    }
  });
});

describe("compareSemver", () => {
  function expectChain(chain: readonly string[]): void {
    for (let index = 0; index < chain.length - 1; index += 1) {
      expect(compareSemver(chain[index]!, chain[index + 1]!), `${chain[index]!} < ${chain[index + 1]!}`).toBe(-1);
      expect(compareSemver(chain[index + 1]!, chain[index]!), `${chain[index + 1]!} > ${chain[index]!}`).toBe(1);
    }
    for (const version of chain) expect(compareSemver(version, version)).toBe(0);
  }

  test("orders the release-candidate chain: 0.6.0-rc.1 < 0.6.0-rc.2 < 0.6.0-rc.10 < 0.6.0", () => {
    expectChain(["0.6.0-rc.1", "0.6.0-rc.2", "0.6.0-rc.10", "0.6.0"]);
  });

  test("semver §11 example: 1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0", () => {
    expectChain(["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"]);
  });

  test("the numeric core decides before any prerelease", () => {
    expectChain(["0.5.9", "0.6.0-rc.1", "0.6.0", "0.6.1-rc.1", "0.6.1", "0.7.0", "1.0.0-alpha"]);
  });

  test("build metadata is ignored", () => {
    expect(compareSemver("0.6.0-rc.2+sha.abc", "0.6.0-rc.2")).toBe(0);
    expect(compareSemver("1.0.0+1", "1.0.0+2")).toBe(0);
    expect(compareSemver("0.6.0-rc.1+build.7", "0.6.0-rc.2")).toBe(-1);
  });

  test("an unparsable side sorts lowest; two unparsable sides are equal", () => {
    expect(compareSemver("unknown", "0.0.1")).toBe(-1);
    expect(compareSemver("0.0.1", "unknown")).toBe(1);
    expect(compareSemver("unknown", "garbage")).toBe(0);
  });
});

describe("versionDrift", () => {
  test("older / newer / equal, null when a side is missing or unparsable", () => {
    expect(versionDrift("0.6.0-rc.1", "0.6.0-rc.4")).toBe("older");
    expect(versionDrift("0.6.0-rc.5", "0.6.0-rc.4")).toBe("newer");
    expect(versionDrift("0.6.0-rc.4", "0.6.0-rc.4")).toBe("equal");
    expect(versionDrift("0.6.0-rc.4+sha.abc", "0.6.0-rc.4")).toBe("equal");
    expect(versionDrift(null, "0.6.0-rc.4")).toBeNull();
    expect(versionDrift("0.6.0-rc.1", "unknown")).toBeNull();
    expect(versionDrift("garbage", "0.6.0-rc.4")).toBeNull();
    expect(versionDrift("0.6.0.1", "0.6.0-rc.4")).toBeNull();
  });
});
