/**
 * `mergeConfig` for the 0.6.0-rc.4 keys (design §1.4, §3.3, §4.2, §5.2): defaults, the tolerant list parser behind
 * `extraction.auto_activate_types`, the `ttl` block and its `max_days` clamp, and the two zero-disables knobs. Pure:
 * no database, no file system (the parser test in test/promotion-escalation.test.ts:129 is the model).
 */

import { describe, expect, test } from "vitest";

import { DEFAULT_CONFIG, DEFAULT_TTL, mergeConfig, type TtlConfig } from "../src/core/config";
import { MEMORY_TYPES } from "../src/core/vocabulary";

const ALL_TYPES = ["policy", "workflow", "pitfall", "architecture_constraint", "decision"];

describe("config: 0.6.0-rc.4 keys", () => {
  test("defaults: advise_repeat_hours 4, min_term_matches 2, auto_activate_types = all five in vocabulary order, ttl = DEFAULT_TTL", () => {
    expect(DEFAULT_CONFIG.before_tool.advise_repeat_hours).toBe(4);
    expect(DEFAULT_CONFIG.before_model.min_term_matches).toBe(2);
    expect(DEFAULT_CONFIG.extraction.auto_activate_types).toEqual(ALL_TYPES);
    expect(DEFAULT_CONFIG.extraction.auto_activate_types).toEqual([...MEMORY_TYPES]);
    expect(DEFAULT_TTL).toEqual({ knowledge_days: 30, correction_days: 30, convention_days: 7, task_days: 7, fire_extension_days: 14, max_days: 90 });
    expect(DEFAULT_CONFIG.ttl).toEqual(DEFAULT_TTL);
    // An rc.3 config file (none of the new keys) loads to exactly the defaults.
    const merged = mergeConfig(DEFAULT_CONFIG, { autonomy_level: "full", retention: { candidate_days: 60 } });
    expect(merged.before_tool.advise_repeat_hours).toBe(4);
    expect(merged.before_model.min_term_matches).toBe(2);
    expect(merged.extraction.auto_activate_types).toEqual(ALL_TYPES);
    expect(merged.ttl).toEqual(DEFAULT_TTL);
    // Every key has a pick line: an empty override reproduces the defaults key for key.
    expect(mergeConfig(DEFAULT_CONFIG, {})).toEqual(DEFAULT_CONFIG);
    // mergeTtl returns a fresh object: a caller mutating config.ttl cannot reach the process-wide defaults the promotion layer reads (DEFAULT_TTL.*)
    expect(mergeConfig(DEFAULT_CONFIG, {}).ttl).not.toBe(DEFAULT_TTL);
    expect(mergeConfig(DEFAULT_CONFIG, {}).ttl).not.toBe(DEFAULT_CONFIG.ttl);
  });

  test("pickEnumList via extraction.auto_activate_types: unknown names dropped, de-duplicated in the given order, all-unknown → default, empty → empty, non-array → default", () => {
    const pick = (value: unknown) => mergeConfig(DEFAULT_CONFIG, { extraction: { auto_activate_types: value } }).extraction.auto_activate_types;
    expect(pick(["pitfall", "policy", "workflow"])).toEqual(["pitfall", "policy", "workflow"]);
    expect(pick(["pitfall", "bogus", "policy", 7, null])).toEqual(["pitfall", "policy"]);
    expect(pick(["policy", "pitfall", "policy", "pitfall"])).toEqual(["policy", "pitfall"]);
    expect(pick(["bogus", "nope"])).toEqual(ALL_TYPES);
    expect(pick([])).toEqual([]);
    expect(pick("pitfall")).toEqual(ALL_TYPES);
    expect(pick({ pitfall: true })).toEqual(ALL_TYPES);
    expect(pick(undefined)).toEqual(ALL_TYPES);
    // the merged list is a fresh array, never the default's own reference
    expect(pick(undefined)).not.toBe(DEFAULT_CONFIG.extraction.auto_activate_types);
  });

  test("ttl.*: pickNumber with minimum 1 per key, then max_days is raised to the largest base", () => {
    const ttl = (value: unknown): TtlConfig => mergeConfig(DEFAULT_CONFIG, { ttl: value }).ttl;
    expect(ttl({ correction_days: 3, convention_days: 2 })).toEqual({ ...DEFAULT_TTL, correction_days: 3, convention_days: 2 });
    expect(ttl({ knowledge_days: 0, task_days: -1, fire_extension_days: "two", max_days: Number.NaN })).toEqual(DEFAULT_TTL);
    expect(ttl(5)).toEqual(DEFAULT_TTL);
    // clamp: max_days = max(max_days, knowledge_days, correction_days, convention_days, task_days)
    expect(ttl({ max_days: 10 })).toEqual({ ...DEFAULT_TTL, max_days: 30 });
    expect(ttl({ max_days: 10, knowledge_days: 120 })).toEqual({ ...DEFAULT_TTL, knowledge_days: 120, max_days: 120 });
    expect(ttl({ max_days: 10, convention_days: 45 })).toEqual({ ...DEFAULT_TTL, convention_days: 45, max_days: 45 });
    expect(ttl({ max_days: 10, task_days: 50 })).toEqual({ ...DEFAULT_TTL, task_days: 50, max_days: 50 });
    // fire_extension_days is not a base: it never raises max_days
    expect(ttl({ max_days: 30, fire_extension_days: 60 })).toEqual({ ...DEFAULT_TTL, fire_extension_days: 60, max_days: 30 });
    expect(ttl({ max_days: 120 })).toEqual({ ...DEFAULT_TTL, max_days: 120 });
  });

  test("advise_repeat_hours and min_term_matches: 0 is a valid value (disables), negatives and junk fall back", () => {
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: 0 } }).before_tool.advise_repeat_hours).toBe(0);
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: 12 } }).before_tool.advise_repeat_hours).toBe(12);
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: -1 } }).before_tool.advise_repeat_hours).toBe(4);
    // a numeric string is junk, not 12: pickNumber accepts numbers only
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: "12" } }).before_tool.advise_repeat_hours).toBe(4);
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: 0 } }).before_model.min_term_matches).toBe(0);
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: 3 } }).before_model.min_term_matches).toBe(3);
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: -2 } }).before_model.min_term_matches).toBe(2);
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: null } }).before_model.min_term_matches).toBe(2);
    // The rest of each block survives a partial override.
    expect(mergeConfig(DEFAULT_CONFIG, { before_tool: { advise_repeat_hours: 0 } }).before_tool).toEqual({ ...DEFAULT_CONFIG.before_tool, advise_repeat_hours: 0 });
    expect(mergeConfig(DEFAULT_CONFIG, { before_model: { min_term_matches: 0 } }).before_model).toEqual({ ...DEFAULT_CONFIG.before_model, min_term_matches: 0 });
  });
});
