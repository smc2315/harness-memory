/**
 * `hm memory:*` (spec §4.7, §7.1, §11): add (human candidate, --active, signature, duplicates), list filters,
 * show by prefix, promote / demote / reject / restore / enforce through transitionMemory with actor human,
 * edit (0.6.0-rc.4: signature narrowing, active rows only, row becomes human, twin collision), list --never-fired /
 * --signature-unsupported, history + trace (transitions, provenance, episodes), stats, export (deterministic SQL)
 * and export-skill.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import type { MemoryAddReport } from "../src/cli/commands/memory-add";
import type { MemoryEditReport } from "../src/cli/commands/memory-edit";
import type { MemoryExportReport, MemoryExportSkillReport } from "../src/cli/commands/memory-export";
import type { MemoryHistoryReport, MemoryTraceReport } from "../src/cli/commands/memory-history";
import type { MemoryListReport } from "../src/cli/commands/memory-list";
import type { MemoryShowReport } from "../src/cli/commands/memory-show";
import type { MemoryStatsReport } from "../src/cli/commands/memory-stats";
import type { MemoryTransitionReport } from "../src/cli/commands/memory-transitions";
import type { MemoryWhyReport } from "../src/cli/commands/memory-why";
import { auditSignature, citedExcerpts, excerptEvidence, excerptMatchText } from "../src/cli/lib/signature-audit";
import { TARGET_USER_VERSION } from "../src/core/paths";
import { hasWriteOp } from "../src/db/meta";
import { ProvenanceRepository } from "../src/db/repositories/provenance";
import { ProposalRepository } from "../src/db/repositories/proposals";
import { TransitionRepository } from "../src/db/repositories/transitions";
import { MemoryRepository } from "../src/memory/repository";
import { rememberTransitionReason } from "../src/promotion/remember";
import { adoptActiveMemory } from "../src/promotion/transitions";
import { createCliProject, runHm, type CliProject } from "./helpers/cli-run";
import { CLI_NOW, clockOptions, readProject, seedProject } from "./helpers/cli-seed";
import { autoMemory, humanMemory, insertEpisode } from "./helpers/memory-fixtures";

let project: CliProject;

beforeEach(() => {
  project = createCliProject();
});

afterEach(() => {
  project.cleanup();
});

async function memoryById(id: string) {
  return readProject(project, (db) => new MemoryRepository(db).getById(id));
}

describe("hm memory:add", () => {
  // Mutations never conjure a database (only install does); every test starts from an empty v22 store.
  beforeEach(async () => {
    await seedProject(project, () => {});
  });

  test("creates a human manual candidate with a compiled signature; --active promotes it through transitionMemory", async () => {
    const added = await runHm(project, ["memory:add", "--type", "pitfall", "--summary", "Run pnpm test instead of npm test in this repository", "--signature", "bash:command:cmd:npm test", "--json"], clockOptions());
    expect(added.code).toBe(0);
    const report = added.json<MemoryAddReport>();
    expect(report.memory).toMatchObject({ status: "candidate", authority: "human", sourceKind: "manual", knowledgeKind: "manual", enforcement: "advise", activationClass: "event", lifecycleTriggers: ["before_tool"] });
    expect(report.memory.triggerSignature).toEqual({ tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" });
    expect(report.signature_key.startsWith("bash|command|cmd|")).toBe(true);
    expect(report.memory.relevantTools).toEqual(["bash"]);
    expect(report.promoted).toBe(false);

    const active = await runHm(project, ["memory:add", "--type", "decision", "--summary", "We use vitest for every test in this repository", "--active", "--json"], clockOptions());
    expect(active.code).toBe(0);
    const promoted = active.json<MemoryAddReport>();
    expect(promoted.memory).toMatchObject({ status: "active", authority: "human", activationClass: "baseline", lifecycleTriggers: ["session_start", "before_model"] });
    const transitions = await readProject(project, (db) => new TransitionRepository(db).listForMemory(promoted.memory.id));
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({ fromStatus: "candidate", toStatus: "active", actor: "human" });

    // The snapshot the hooks read is rebuilt by the write.
    expect(existsSync(project.paths.snapshotActive)).toBe(true);
    const snapshot = JSON.parse(readFileSync(project.paths.snapshotActive, "utf8")) as { memories: Array<{ id: string }> };
    expect(snapshot.memories.map((memory) => memory.id)).toEqual([promoted.memory.id]);
  });

  test("rejects usage errors (missing type, unspecific signature) and duplicates", async () => {
    expect((await runHm(project, ["memory:add", "--summary", "A summary long enough to pass"])).code).toBe(2);
    expect((await runHm(project, ["memory:add", "--type", "pitfall", "--summary", "short"])).code).toBe(2);
    const unspecific = await runHm(project, ["memory:add", "--type", "pitfall", "--summary", "Single token signatures are rejected by V10", "--signature", "bash:command:cmd:npm"]);
    expect(unspecific.code).toBe(2);
    expect(unspecific.stderr).toContain("signature rejected");
    const bogus = await runHm(project, ["memory:add", "--type", "nope", "--summary", "A summary long enough to pass"]);
    expect(bogus.code).toBe(2);
    expect(bogus.stderr).toContain("allowed: policy");
    // a tool glob that resolves to no canonical family (V11's resolver) is refused like memory:edit refuses it (deferred T13 F1)
    const noTool = await runHm(project, ["memory:add", "--type", "pitfall", "--summary", "A summary long enough to pass", "--signature", "foo:command:cmd:npm test"]);
    expect(noTool.code).toBe(2);
    expect(noTool.stderr).toContain("matches no canonical tool");

    const first = await runHm(project, ["memory:add", "--type", "workflow", "--summary", "Commit messages are written in English here", "--json"]);
    expect(first.code).toBe(0);
    const second = await runHm(project, ["memory:add", "--type", "workflow", "--summary", "Commit messages are written in English here"]);
    expect(second.code).toBe(1);
    expect(second.stderr).toContain("already");
  });

  test("re-adding a rejected fact revives it instead of failing", async () => {
    const first = (await runHm(project, ["memory:add", "--type", "workflow", "--summary", "Rebase onto main before opening a pull request", "--json"])).json<MemoryAddReport>();
    expect((await runHm(project, ["memory:reject", first.memory.id])).code).toBe(0);
    const again = await runHm(project, ["memory:add", "--type", "workflow", "--summary", "Rebase onto main before opening a pull request", "--json"]);
    expect(again.code).toBe(0);
    const revived = again.json<MemoryAddReport>();
    expect(revived.memory.id).not.toBe(first.memory.id);
    expect(revived.memory.status).toBe("candidate");
  });
});

describe("hm memory:list / memory:show", () => {
  test("lists live rows by default, filters by status/type/authority, shows a row by id prefix", async () => {
    let activeId = "";
    let candidateId = "";
    let rejectedId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      activeId = memories.create(humanMemory({ summary: "Keep the public API backwards compatible", type: "policy" })).id;
      candidateId = memories.create(autoMemory({ summary: "Prefer pnpm over npm for installs", type: "pitfall" })).id;
      rejectedId = memories.create(humanMemory({ summary: "A rejected row of the past", status: "rejected", type: "workflow" })).id;
    });

    const live = (await runHm(project, ["memory:list", "--json"])).json<MemoryListReport>();
    expect(live.total).toBe(2);
    expect(live.memories.map((memory) => memory.id).sort()).toEqual([activeId, candidateId].sort());
    expect(live.memories.every((memory) => !("embedding" in memory) || memory.embedding === null)).toBe(true);

    const all = (await runHm(project, ["memory:list", "--status", "all", "--json"])).json<MemoryListReport>();
    expect(all.total).toBe(3);
    const rejected = (await runHm(project, ["memory:list", "--status", "rejected", "--json"])).json<MemoryListReport>();
    expect(rejected.memories.map((memory) => memory.id)).toEqual([rejectedId]);
    const policies = (await runHm(project, ["memory:list", "--type", "policy", "--authority", "human", "--json"])).json<MemoryListReport>();
    expect(policies.memories.map((memory) => memory.id)).toEqual([activeId]);

    const text = await runHm(project, ["memory:list"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("ID");
    expect(text.stdout).toContain("Keep the public API");

    expect((await runHm(project, ["memory:list", "--status", "weird"])).code).toBe(2);

    const shown = await runHm(project, ["memory:show", activeId.slice(0, 8), "--json"]);
    expect(shown.code).toBe(0);
    expect(shown.json<MemoryShowReport>().memory.id).toBe(activeId);
    const shownText = await runHm(project, ["memory:show", activeId]);
    expect(shownText.stdout).toContain(`memory ${activeId}`);
    expect(shownText.stdout).toContain("Keep the public API");

    const missing = await runHm(project, ["memory:show", "ffffffff"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("no memory with id");
    expect((await runHm(project, ["memory:show"])).code).toBe(2);
  });
});

describe("signature audit helpers (memory:list --signature-unsupported)", () => {
  const FAIL_EXCERPT = "e2 [tool_fail] bash(bash) class=exit_code sig=bash:exit_code:curl input: curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge error: 405 Method Not Allowed";
  const PROMPT_EXCERPT = "e1 [prompt] correction=1 remember=0 merge the request with PUT on the merge endpoint";
  const FIRED_EXCERPT = "e3 [fired] tool=bash decision=none enforcement=advise memories=mem-a target=curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge";
  const EDIT_EXCERPT = "e4 [tool_ok] edit: src/config/.env.local → ok";
  const PUT_REGEX = { tool: "bash", target: "command", pattern_kind: "regex", pattern: "-X PUT .*merge_requests/[0-9]+/merge" } as const;
  const SCENARIOS = { tool: "bash", target: "command", pattern_kind: "substring", pattern: "scenarios" } as const;
  const NPM_TEST = { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" } as const;
  const ENV_GLOB = { tool: "edit|write", target: "path", pattern_kind: "glob", pattern: "**/.env*" } as const;
  const noFlags = { correction: false, remember: false };

  test("excerptMatchText: tool excerpts yield the command, tool and dialect; a prompt excerpt its flags and text; fired / marker / assistant excerpts are not evidence", () => {
    expect(excerptMatchText("e5 [tool_ok] bash(bash): curl https://gitlab.example/api/v4/projects/12/merge_requests → ok")).toEqual({ kind: "tool_ok", text: "curl https://gitlab.example/api/v4/projects/12/merge_requests", tool: "bash", dialect: "bash", ...noFlags });
    expect(excerptMatchText("e5 [tool_ok] bash(bash): curl https://gitlab.example/health → proxy-web-server up")).toEqual({ kind: "tool_ok", text: "curl https://gitlab.example/health", tool: "bash", dialect: "bash", ...noFlags });
    expect(excerptMatchText("e7 [tool_fail] bash(powershell) class=exit_code sig=bash:exit_code:curl input: curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge error: 405 Method Not Allowed")).toEqual({ kind: "tool_fail", text: "curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge", tool: "bash", dialect: "powershell", ...noFlags });
    expect(excerptMatchText("e8 [tool_ok] bash(bash) resolves=bash:exit_code:npm input: pnpm test output_head: 12 passed")).toEqual({ kind: "tool_ok", text: "pnpm test", tool: "bash", dialect: "bash", ...noFlags });
    expect(excerptMatchText(EDIT_EXCERPT)).toEqual({ kind: "tool_ok", text: "src/config/.env.local", tool: "edit", dialect: null, ...noFlags });
    expect(excerptMatchText("e9 [tool_ok] mcp:gitlab/merge: {\"id\":12} → ok")).toEqual({ kind: "tool_ok", text: '{"id":12}', tool: "mcp:gitlab/merge", dialect: null, ...noFlags });
    expect(excerptMatchText(PROMPT_EXCERPT)).toEqual({ kind: "prompt", text: "merge the request with PUT on the merge endpoint", tool: null, dialect: null, correction: true, remember: false });
    expect(excerptMatchText("e1 [prompt] correction=0 remember=1 always run pnpm test here")).toEqual({ kind: "prompt", text: "always run pnpm test here", tool: null, dialect: null, correction: false, remember: true });
    // an empty input_digest (a tool whose digest the ledger could not render) flattens to a bare output / error tail: no command
    expect(excerptMatchText("e5 [tool_ok] bash(bash): → ok")).toEqual({ kind: "tool_ok", text: "", tool: "bash", dialect: "bash", ...noFlags });
    expect(excerptMatchText("e7 [tool_fail] mcp:x/y class=exit_code sig=mcp:x/y:exit_code input: error: merge_requests/34/merge not found")).toEqual({ kind: "tool_fail", text: "", tool: "mcp:x/y", dialect: null, ...noFlags });
    expect(excerptMatchText("e8 [tool_ok] bash(bash) resolves=bash:exit_code:npm input: output_head: 12 passed")).toEqual({ kind: "tool_ok", text: "", tool: "bash", dialect: "bash", ...noFlags });
    expect(excerptMatchText(FIRED_EXCERPT)).toBeNull();
    expect(excerptMatchText("e6 [assistant] run pnpm test instead of npm test")).toBeNull();
    expect(excerptMatchText("e0 [marker] session_start")).toBeNull();
    expect(excerptMatchText("")).toBeNull();
  });

  test("a path tool's stored digest is audited as one ref, the way the hook builds it", () => {
    expect(excerptEvidence(["e4 [tool_ok] edit: src/my file.ts → ok"]).toolLines[0]?.scope_refs).toEqual(["src/my file.ts"]);
    expect(excerptEvidence(["e4 [tool_ok] edit: C:/elsewhere/x.ts → ok"]).toolLines[0]?.scope_refs).toEqual([]);
    // a real file whose name starts with a brace keeps its ref, as in the hook
    expect(excerptEvidence(["e4 [tool_ok] edit: src/{x}.ts → ok", "e5 [tool_ok] edit: {x}.ts → ok"]).toolLines.map((line) => line.scope_refs)).toEqual([["src/{x}.ts"], ["{x}.ts"]]);
  });

  test("a Grep or Glob line without a path stored its JSON input as the digest and no ref: the audit derives none either (m4)", () => {
    expect(excerptEvidence(['e4 [tool_ok] grep: {"pattern":"TODO","glob":"src/a.ts"} → ok']).toolLines[0]?.scope_refs).toEqual([]);
    expect(excerptEvidence(['e5 [tool_fail] glob class=other sig=x input: {"pattern":"src/**/x.ts"} error: none']).toolLines[0]?.scope_refs).toEqual([]);
  });

  test("excerptEvidence rebuilds V13's evidence: every tool excerpt a tool line, the first prompt excerpt the prompt leg with its flags", () => {
    const evidence = excerptEvidence([PROMPT_EXCERPT, FAIL_EXCERPT, EDIT_EXCERPT, FIRED_EXCERPT, "e1 [prompt] correction=0 remember=0 a later prompt"]);
    expect(evidence.toolLines).toHaveLength(2);
    expect(evidence.toolLines[0]).toMatchObject({ kind: "tool_fail", tool: "bash", input_digest: "curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge", shell_dialect: "bash" });
    expect(evidence.toolLines[1]).toEqual({ kind: "tool_ok", tool: "edit", input_digest: "src/config/.env.local", scope_refs: ["src/config/.env.local"], shell_dialect: null });
    expect(evidence.promptText).toBe("merge the request with PUT on the merge endpoint");
    expect(evidence.promptFlagged).toBe(true);
    expect(excerptEvidence(["e1 [prompt] correction=0 remember=0 just a prompt"])).toEqual({ toolLines: [], promptText: "just a prompt", promptFlagged: false });
    expect(excerptEvidence([FIRED_EXCERPT, "", "   "])).toEqual({ toolLines: [], promptText: null, promptFlagged: false });
    // tool excerpts without a command are dropped, not turned into a tool line of their output / error tail
    expect(excerptEvidence(["e5 [tool_ok] bash(bash): → ok", "e7 [tool_fail] bash(bash) class=exit_code sig=bash:exit_code:curl input: error: 405"])).toEqual({ toolLines: [], promptText: null, promptFlagged: false });
  });

  test("auditSignature: unsupported when the pattern is in none of the cited lines; supported by the failing command, a path token or a flagged prompt quoting a cmd pattern; skipped rows told apart", () => {
    expect(auditSignature(SCENARIOS, [FAIL_EXCERPT, PROMPT_EXCERPT])).toBe("unsupported");
    expect(auditSignature(PUT_REGEX, [FAIL_EXCERPT, PROMPT_EXCERPT])).toBe("supported");
    // the prompt leg uses the text-citation rule: a regex is never quoted
    expect(auditSignature(PUT_REGEX, [PROMPT_EXCERPT])).toBe("unsupported");
    // tool output is not a cited command
    expect(auditSignature({ tool: "bash", target: "command", pattern_kind: "substring", pattern: "proxy-web-server" }, ["e5 [tool_ok] bash(bash): curl https://gitlab.example/health → proxy-web-server up"])).toBe("unsupported");
    expect(auditSignature({ tool: "bash", target: "command", pattern_kind: "substring", pattern: "proxy-web-server" }, ["e5 [tool_ok] bash(bash): curl https://proxy-web-server.internal/health → ok"])).toBe("supported");
    // path targets are matched over the excerpt's path tokens
    expect(auditSignature(ENV_GLOB, [EDIT_EXCERPT])).toBe("supported");
    expect(auditSignature(ENV_GLOB, ["e4 [tool_ok] edit: src/config/settings.ts → ok"])).toBe("unsupported");
    // the prompt leg counts under the correction or the remember flag, never unflagged
    expect(auditSignature(NPM_TEST, ["e1 [prompt] correction=0 remember=1 never run npm test here, use pnpm test"])).toBe("supported");
    expect(auditSignature(NPM_TEST, ["e1 [prompt] correction=1 remember=0 never run npm test here, use pnpm test"])).toBe("supported");
    expect(auditSignature(NPM_TEST, ["e1 [prompt] correction=0 remember=0 never run npm test here, use pnpm test"])).toBe("unsupported");
    // a line of a tool the glob does not cover supports nothing (the hook's first check) but is still evidence; a fired line is not
    expect(auditSignature(SCENARIOS, ["e4 [tool_ok] edit: test/scenarios/foo.ts → ok"])).toBe("unsupported");
    expect(auditSignature(PUT_REGEX, [PROMPT_EXCERPT, FIRED_EXCERPT])).toBe("unsupported");
    // never judged: no signature, uncompilable (V10 unspecific), negated; nothing to judge
    expect(auditSignature(null, [FAIL_EXCERPT])).toBe("no_signature");
    expect(auditSignature({ tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm" }, [PROMPT_EXCERPT])).toBe("no_signature");
    expect(auditSignature({ ...PUT_REGEX, negate: true }, [PROMPT_EXCERPT])).toBe("no_signature");
    expect(auditSignature(PUT_REGEX, [])).toBe("no_evidence");
    expect(auditSignature(PUT_REGEX, [FIRED_EXCERPT, "", "   "])).toBe("no_evidence");
    // an error body that echoes the path is not a cited command: a row whose only tool excerpt has no command is skipped, not supported
    expect(auditSignature(PUT_REGEX, ["e7 [tool_fail] bash(bash) class=exit_code sig=bash:exit_code:curl input: error: -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge rejected"])).toBe("no_evidence");
    // the listing predicate is exactly the `unsupported` verdict (memory-list.ts); supported and no_evidence rows are never listed
    expect(auditSignature(SCENARIOS, [FAIL_EXCERPT])).toBe("unsupported");
    expect(auditSignature(PUT_REGEX, [FAIL_EXCERPT])).toBe("supported");
    expect(auditSignature(PUT_REGEX, [])).toBe("no_evidence");
  });

  test("citedExcerpts keeps origin / reinforce rows only", () => {
    expect(
      citedExcerpts([
        { relation: "origin", excerpt: "a" },
        { relation: "contradict", excerpt: "b" },
        { relation: "reinforce", excerpt: "c" },
        { relation: "import", excerpt: "d" },
      ])
    ).toEqual(["a", "c"]);
  });
});

describe("hm memory:list --never-fired / --signature-unsupported", () => {
  test("--never-fired lists before_tool rows with fire_count 0 and excludes before_model-only and fired rows", async () => {
    let unfiredId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      unfiredId = memories.create(autoMemory({ summary: "A before_tool pitfall that never fired", status: "active" })).id;
      memories.create(humanMemory({ summary: "A before_model-only policy" }));
      const fired = memories.create(autoMemory({ summary: "A before_tool pitfall that fired once", status: "active" })).id;
      memories.recordFire(fired, { at: CLI_NOW });
    });

    const listed = (await runHm(project, ["memory:list", "--never-fired", "--json"])).json<MemoryListReport>();
    expect(listed.filter.neverFired).toBe(true);
    expect(listed).toMatchObject({ signature_unsupported: false, skipped_without_evidence: 0 });
    expect(listed.memories.map((memory) => memory.id)).toEqual([unfiredId]);
    expect((await runHm(project, ["memory:list", "--json"])).json<MemoryListReport>().total).toBe(3);
    const text = await runHm(project, ["memory:list", "--never-fired"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("never fired");
    expect(text.stdout).not.toContain("fired once");
    expect(text.stdout).not.toContain("skipped");
  });

  test("--signature-unsupported lists the rows whose pattern is in none of their cited excerpts, not one supported by its tool_fail excerpt, counts rows without an evidence excerpt, and --limit cuts the listing, not the audit", async () => {
    const FAIL_EXCERPT = "e2 [tool_fail] bash(bash) class=exit_code sig=bash:exit_code:curl input: curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge error: 405 Method Not Allowed";
    const PROMPT_EXCERPT = "e1 [prompt] correction=1 remember=0 merge the request with PUT on the merge endpoint";
    let unsupportedId = "";
    let runnerId = "";
    let supportedId = "";
    let manualId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      const provenance = new ProvenanceRepository(db);
      const episode = insertEpisode(db, {}, CLI_NOW);
      unsupportedId = memories.create(autoMemory({ summary: "Run the scenarios through the replay runner, not directly", status: "active", triggerSignature: { tool: "bash", target: "command", pattern_kind: "substring", pattern: "scenarios" } })).id;
      runnerId = memories.create(autoMemory({ summary: "Run the replay runner before merging", status: "active", triggerSignature: { tool: "bash", target: "command", pattern_kind: "substring", pattern: "replay-runner" } })).id;
      supportedId = memories.create(autoMemory({ summary: "Merge requests are merged with PUT on the merge endpoint", status: "active", triggerSignature: { tool: "bash", target: "command", pattern_kind: "regex", pattern: "-X PUT .*merge_requests/[0-9]+/merge" } })).id;
      for (const [memoryId, seq, excerpt] of [
        [unsupportedId, 1, PROMPT_EXCERPT],
        [unsupportedId, 2, FAIL_EXCERPT],
        [runnerId, 1, PROMPT_EXCERPT],
        [runnerId, 2, FAIL_EXCERPT],
        [supportedId, 1, PROMPT_EXCERPT],
        [supportedId, 2, FAIL_EXCERPT],
      ] as const) {
        provenance.insert({ memoryId, episodeId: episode.id, eventSeq: seq, relation: seq === 1 ? "origin" : "reinforce", confidence: 0.8, excerpt, extractionRunId: null, createdAt: CLI_NOW });
      }
      // a manual row: signature, no provenance → nothing to judge
      manualId = memories.create(humanMemory({ summary: "A manual rule with a signature and no cited lines", type: "pitfall", lifecycleTriggers: ["before_tool"], scopeGlob: "**/*", triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" } })).id;
    });

    const listed = (await runHm(project, ["memory:list", "--signature-unsupported", "--json"])).json<MemoryListReport>();
    expect(listed).toMatchObject({ signature_unsupported: true, total: 2, skipped_without_evidence: 1 });
    expect(listed.memories.map((memory) => memory.id).sort()).toEqual([unsupportedId, runnerId].sort());
    expect(listed.memories.map((memory) => memory.id)).not.toContain(supportedId);
    expect(listed.memories.map((memory) => memory.id)).not.toContain(manualId);

    const text = await runHm(project, ["memory:list", "--signature-unsupported"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("Run the scenarios");
    expect(text.stdout).toContain("Run the replay runner");
    expect(text.stdout).not.toContain("Merge requests");
    // the footer is pluralized (final review CLI-3 / INV-2): one skipped row reads `1 row`
    expect(text.stdout.trimEnd().endsWith("skipped 1 row without an evidence excerpt")).toBe(true);

    // --limit cuts the listing after the audit ran over every live row: a regression passing `limit` into repository.list would examine one row only
    const limited = (await runHm(project, ["memory:list", "--signature-unsupported", "--limit", "1", "--json"])).json<MemoryListReport>();
    expect(limited).toMatchObject({ total: 1, skipped_without_evidence: 1 });
    expect(limited.memories).toHaveLength(1);
    const limitedText = await runHm(project, ["memory:list", "--signature-unsupported", "--limit", "1"]);
    expect(limitedText.code).toBe(0);
    const showing = limitedText.stdout.indexOf("(showing the first 1; raise --limit for more)");
    const skipped = limitedText.stdout.indexOf("skipped 1 row without an evidence excerpt");
    expect(showing).toBeGreaterThan(-1);
    expect(skipped).toBeGreaterThan(showing);

    const none = (await runHm(project, ["memory:list", "--signature-unsupported", "--status", "candidate", "--json"])).json<MemoryListReport>();
    expect(none).toMatchObject({ total: 0, skipped_without_evidence: 0, memories: [] });
  });
});

describe("hm memory:promote|demote|reject|restore|enforce", () => {
  test("walks the §4.7 human edges and refuses the edges that do not exist", async () => {
    let candidateId = "";
    let autoActiveId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      candidateId = memories.create(humanMemory({ summary: "Document every public function", status: "candidate" })).id;
      autoActiveId = memories.create(autoMemory({ summary: "Do not run npm test here", status: "active", ttlExpiresAt: "2026-12-01T00:00:00.000Z" })).id;
    });

    const promoted = await runHm(project, ["memory:promote", candidateId.slice(0, 8), "--json"], clockOptions());
    expect(promoted.code).toBe(0);
    expect(promoted.json<MemoryTransitionReport>().after).toMatchObject({ status: "active", authority: "human" });

    const demoted = await runHm(project, ["memory:demote", candidateId, "--json"], clockOptions());
    expect(demoted.code).toBe(0);
    expect(demoted.json<MemoryTransitionReport>().after).toMatchObject({ status: "stale", statusReason: "human" });

    const restored = await runHm(project, ["memory:restore", candidateId, "--json"], clockOptions());
    expect(restored.code).toBe(0);
    expect(restored.json<MemoryTransitionReport>().after.status).toBe("active");

    const rejectActive = await runHm(project, ["memory:reject", candidateId]);
    expect(rejectActive.code).toBe(1);
    expect(rejectActive.stderr).toContain("memory:demote");

    const demoteStale = await runHm(project, ["memory:demote", candidateId]);
    expect(demoteStale.code).toBe(0);
    expect((await runHm(project, ["memory:demote", candidateId])).code).toBe(1);

    const enforced = await runHm(project, ["memory:enforce", autoActiveId, "deny", "--json"], clockOptions());
    expect(enforced.code).toBe(0);
    const enforcedRow = enforced.json<MemoryTransitionReport>().after;
    expect(enforcedRow).toMatchObject({ enforcement: "deny", authority: "human", ttlExpiresAt: null });
    expect((await runHm(project, ["memory:enforce", autoActiveId, "loud"])).code).toBe(2);
    expect((await runHm(project, ["memory:enforce", autoActiveId])).code).toBe(2);

    // Same fixed clock on every command → equal created_at; compare as a multiset.
    const transitions = await readProject(project, (db) => new TransitionRepository(db).listForMemory(candidateId));
    expect(transitions.map((transition) => `${transition.fromStatus}>${transition.toStatus}`).sort()).toEqual(["active>stale", "active>stale", "candidate>active", "stale>active"]);
    expect(transitions.every((transition) => transition.actor === "human")).toBe(true);
  });

  test("reject keeps the note as manual evidence; restore refuses rejected rows", async () => {
    let candidateId = "";
    await seedProject(project, (db) => {
      candidateId = new MemoryRepository(db, { clock: () => CLI_NOW }).create(humanMemory({ summary: "A candidate nobody wants", status: "candidate" })).id;
    });
    const rejected = await runHm(project, ["memory:reject", candidateId, "--note", "duplicate of the README", "--json"], clockOptions());
    expect(rejected.code).toBe(0);
    expect(rejected.json<MemoryTransitionReport>().after.status).toBe("rejected");
    const history = (await runHm(project, ["memory:history", candidateId, "--json"])).json<MemoryHistoryReport>();
    expect(history.evidence).toHaveLength(1);
    expect(history.evidence[0]).toMatchObject({ sourceKind: "manual_note", excerpt: "duplicate of the README" });
    const restore = await runHm(project, ["memory:restore", candidateId]);
    expect(restore.code).toBe(1);
    expect(restore.stderr).toContain("memory:add");
  });

  test("mutations refuse to run without a database and record a write_ops row when they do", async () => {
    const missing = await runHm(project, ["memory:promote", "abcdef12"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("no database");

    let id = "";
    await seedProject(project, (db) => {
      id = new MemoryRepository(db, { clock: () => CLI_NOW }).create(humanMemory({ status: "candidate" })).id;
    });
    expect((await runHm(project, ["memory:promote", id], clockOptions())).code).toBe(0);
    const recorded = await readProject(project, (db) => {
      const rows = db.exec("SELECT id FROM write_ops WHERE kind = 'memory:promote'");
      return rows.length === 0 ? [] : rows[0]!.values.map((row) => String(row[0]));
    });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.startsWith(`memory:promote:${id}:${CLI_NOW}:`)).toBe(true);
    expect(await readProject(project, (db) => hasWriteOp(db, recorded[0]!))).toBe(true);
  });
});

describe("hm memory:edit", () => {
  const NPM_TEST = { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "npm test" } as const;
  const NPM_TEST_KEY = "bash|command|cmd|npm test";
  const NARROW_SPEC = "bash:command:regex:-X PUT .*merge_requests/[0-9]+/merge";
  const NARROW_KEY = "bash|command|regex|-X PUT .*merge_requests/[0-9]+/merge";

  /** One seeded row (the fixture defaults of autoMemory / humanMemory apply to every field not named). */
  async function seedRow(input: Parameters<MemoryRepository["create"]>[0]): Promise<string> {
    let id = "";
    await seedProject(project, (db) => {
      id = new MemoryRepository(db, { clock: () => CLI_NOW }).create(input).id;
    });
    return id;
  }

  test("narrows the signature in one write: the row becomes human, TTL / precision / side effect / needs_scope are cleared, relevant_tools that already cover the tool are kept and the hooks see the new pattern", async () => {
    const id = await seedRow(
      autoMemory({
        summary: "Merge requests are merged with PUT on the merge endpoint, never PATCH",
        status: "active",
        triggerSignature: { tool: "bash", target: "command", pattern_kind: "substring", pattern: "proxy-web-server" },
        signatureKey: "bash|command|substring|proxy-web-server",
        relevantTools: ["bash", "edit"],
        signaturePrecision: "noun",
        sideEffect: "write",
        needsScope: 1,
        ttlExpiresAt: "2026-12-08T12:00:00.000Z",
      })
    );

    const edited = await runHm(project, ["memory:edit", id.slice(0, 8), "--signature", NARROW_SPEC], clockOptions());
    expect(edited.code).toBe(0);
    expect(edited.stdout).toContain(`edit: ${id.slice(0, 8)} signature bash:command:substring:proxy-web-server → ${NARROW_SPEC}`);
    expect(edited.stdout).toContain("authority auto → human (ttl cleared)");
    expect(edited.stdout).toContain("hm memory:why --tool bash");

    const shown = (await runHm(project, ["memory:show", id, "--json"])).json<MemoryShowReport>();
    expect(shown.memory).toMatchObject({
      authority: "human",
      status: "active",
      ttlExpiresAt: null,
      revalidateAfter: null,
      signaturePrecision: null,
      sideEffect: null,
      needsScope: 0,
      activationClass: "event",
      scopeGlob: "**/*",
      lifecycleTriggers: ["before_tool"],
      relevantTools: ["bash", "edit"],
      signatureKey: NARROW_KEY,
    });
    expect(shown.memory.triggerSignature).toEqual({ tool: "bash", target: "command", pattern_kind: "regex", pattern: "-X PUT .*merge_requests/[0-9]+/merge" });

    const hit = (await runHm(project, ["memory:why", "--tool", "Bash", "--target", "curl -X PUT https://gitlab.example/api/v4/projects/12/merge_requests/34/merge", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(hit.snapshot.source).toBe("file");
    expect(hit.decision.activated.map((item) => item.id)).toEqual([id]);
    const miss = (await runHm(project, ["memory:why", "--tool", "Bash", "--target", "curl https://gitlab.example/api/v4/projects/12/merge_requests", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(miss.decision.activated).toEqual([]);
    expect(miss.decision.suppressed.find((entry) => entry.id === id)?.kind).toBe("signature_mismatch");

    const recorded = await readProject(project, (db) => {
      const rows = db.exec("SELECT id FROM write_ops WHERE kind = 'memory:edit'");
      return rows.length === 0 ? [] : rows[0]!.values.map((row) => String(row[0]));
    });
    expect(recorded).toHaveLength(1);
  });

  test("--scope and --triggers are applied with the signature; relevant_tools that excluded the new tool are replaced by its families; --json reports before / after and the key", async () => {
    const id = await seedRow(
      autoMemory({ summary: "Never force-push to shared branches", status: "active", triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "git push" }, signatureKey: "bash|command|cmd|git push", relevantTools: ["edit"] })
    );
    const edited = await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:git push --force", "--scope", "./src/**", "--triggers", "before_tool,before_model", "--json"], clockOptions());
    expect(edited.code).toBe(0);
    const report = edited.json<MemoryEditReport>();
    expect(report.signature_key).toBe("bash|command|cmd|git push --force");
    expect(report.before).toMatchObject({ authority: "auto", status: "active", signatureKey: "bash|command|cmd|git push", relevantTools: ["edit"] });
    expect(report.after).toMatchObject({ authority: "human", status: "active", scopeGlob: "src/**", lifecycleTriggers: ["before_model", "before_tool"], activationClass: "event", signatureKey: "bash|command|cmd|git push --force", relevantTools: ["bash"] });
  });

  test("refuses a missing --signature (2), an unknown id (1), a V10-broad or V5-unsafe pattern (2), a bad kind (2) and a bad trigger (2), leaving the row untouched", async () => {
    const id = await seedRow(autoMemory({ summary: "Run pnpm test instead of npm test here", status: "active", triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY }));

    const noSignature = await runHm(project, ["memory:edit", id], clockOptions());
    expect(noSignature.code).toBe(2);
    expect(noSignature.stderr).toContain("--signature is required");

    const unknown = await runHm(project, ["memory:edit", "ffffffff", "--signature", "bash:command:cmd:npm test"], clockOptions());
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain("no memory with id ffffffff");

    const broad = await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:npm"], clockOptions());
    expect(broad.code).toBe(2);
    expect(broad.stderr).toContain("--signature rejected (signature_unspecific)");

    const unsafe = await runHm(project, ["memory:edit", id, "--signature", "bash:command:regex:(a+)+$"], clockOptions());
    expect(unsafe.code).toBe(2);
    expect(unsafe.stderr).toContain("--signature rejected (regex_unsafe)");

    const badKind = await runHm(project, ["memory:edit", id, "--signature", "bash:command:fuzzy:abcdefgh"], clockOptions());
    expect(badKind.code).toBe(2);
    expect(badKind.stderr).toContain("allowed: cmd, glob, regex, substring");

    // a tool glob that resolves to no canonical family (toolGlobFamilies, V11's resolver) is refused: `foo`, and a wildcard such as `*gitlab*` that reaches MCP tools only by glob
    const noTool = await runHm(project, ["memory:edit", id, "--signature", "foo:command:cmd:npm test"], clockOptions());
    expect(noTool.code).toBe(2);
    expect(noTool.stderr).toContain("--signature tool 'foo' matches no canonical tool");
    expect(noTool.stderr).toContain("mcp:<server>/<tool>");
    expect((await runHm(project, ["memory:edit", id, "--signature", "*gitlab*:any:substring:merge_requests"], clockOptions())).code).toBe(2);

    const badTrigger = await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:npm test", "--triggers", "sometimes"], clockOptions());
    expect(badTrigger.code).toBe(2);
    expect(badTrigger.stderr).toContain("--triggers");
    const missingId = await runHm(project, ["memory:edit"], clockOptions());
    expect(missingId.code).toBe(2);
    expect(missingId.stderr).toContain("missing <id>");

    expect(await memoryById(id)).toMatchObject({ authority: "auto", signatureKey: NPM_TEST_KEY });
  });

  test("a row whose effective triggers lack before_tool is refused (exit 2, the --triggers to pass named) and left untouched; with --triggers before_tool,… the same edit goes through (final review CLI-2)", async () => {
    const id = await seedRow(humanMemory({ type: "workflow", summary: "Free sql.js statements in finally blocks", lifecycleTriggers: ["before_model"], scopeGlob: "src/db/**" }));
    const refused = await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:npm test"], clockOptions());
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("the row has no before_tool trigger; pass --triggers before_tool,before_model");
    expect(await memoryById(id)).toMatchObject({ lifecycleTriggers: ["before_model"], signatureKey: "", triggerSignature: null });
    const editOps = await readProject(project, (db) => Number(db.exec("SELECT COUNT(*) FROM write_ops WHERE kind = 'memory:edit'")[0]!.values[0]![0]));
    expect(editOps).toBe(0);

    const edited = await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:npm test", "--triggers", "before_tool,before_model", "--json"], clockOptions());
    expect(edited.code).toBe(0);
    // relevant_tools null means every tool: it already covers bash, so it is kept
    expect(edited.json<MemoryEditReport>().after).toMatchObject({ lifecycleTriggers: ["before_model", "before_tool"], signatureKey: NPM_TEST_KEY, relevantTools: null, authority: "human" });
  });

  test("relevant_tools that excluded the new tool are replaced by its families (an `mcp:<server>/*` list gives way to `mcp`); a row without a TTL prints no `(ttl cleared)`; the check hint names a tool memory:why resolves", async () => {
    // (i) widening: the family glob `mcp` (the only spelling the colon-separated spec can carry) does not match `mcp:gitlab/*`, so the list is replaced.
    const mcpId = await seedRow(autoMemory({ summary: "Merge requests go through the merge train API", status: "active", triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY, relevantTools: ["mcp:gitlab/*"] }));
    const widened = await runHm(project, ["memory:edit", mcpId, "--signature", "mcp:any:substring:merge_requests", "--json"], clockOptions());
    expect(widened.code).toBe(0);
    expect(widened.json<MemoryEditReport>().after.relevantTools).toEqual(["mcp"]);
    // the hint for an mcp signature prints the stored tool glob (memory:why --tool accepts the canonical `mcp:…` spelling), not `other`
    const mcpText = await runHm(project, ["memory:show", mcpId]);
    expect(mcpText.code).toBe(0);

    // (ii) no TTL to clear: the authority line has no suffix.
    const noTtlId = await seedRow(autoMemory({ summary: "Run pnpm test instead of npm test here", status: "active", triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY, ttlExpiresAt: null }));
    const noTtl = await runHm(project, ["memory:edit", noTtlId, "--signature", "bash:command:cmd:npm test --coverage"], clockOptions());
    expect(noTtl.code).toBe(0);
    expect(noTtl.stdout).toContain("authority auto → human");
    expect(noTtl.stdout).not.toContain("(ttl cleared)");

    // (iii) final review CLI-1: a fetch:url signature's hint names `fetch`, which memory:why --tool resolves to the fetch family (not `other`), so the hinted command activates the row.
    const fetchId = await seedRow(autoMemory({ summary: "The internal status API needs the service token", status: "active", triggerSignature: { tool: "fetch", target: "url", pattern_kind: "substring", pattern: "status.internal.example.com" }, signatureKey: "fetch|url|substring|status.internal.example.com", relevantTools: ["fetch"] }));
    const fetchEdit = await runHm(project, ["memory:edit", fetchId, "--signature", "fetch:url:regex:status\\.internal\\.example\\.com/api/v1/incidents"], clockOptions());
    expect(fetchEdit.code).toBe(0);
    expect(fetchEdit.stdout).toContain("check: hm memory:why --tool fetch --target");
    const hinted = (await runHm(project, ["memory:why", "--tool", "fetch", "--target", "https://status.internal.example.com/api/v1/incidents?page=2", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(hinted.tool).toEqual({ host_name: "fetch", canonical: "fetch", dialect: null });
    expect(hinted.decision.activated.map((item) => item.id)).toEqual([fetchId]);
    const mcpEdit = await runHm(project, ["memory:edit", mcpId, "--signature", "mcp:any:substring:merge_requests/34"], clockOptions());
    expect(mcpEdit.code).toBe(0);
    // final fix-up CLI-1 (mcp leg): the colon signature spec carries only the bare `mcp` family, which memory:why --tool cannot
    // resolve (`isCanonicalTool('mcp')` is false → `other`), so the hint spells the hook-side name with placeholders and says why.
    expect(mcpEdit.stdout).toContain('check: hm memory:why --tool mcp__<server>__<tool> --target "<the command, path or url the hook would see>"');
    expect(mcpEdit.stdout).toContain("note: MCP signatures cannot yet be passed to memory:why by family — substitute the server and tool the hook sees");
    expect(mcpEdit.stdout).not.toContain("--tool mcp --target");
    // the placeholder spelling, filled in, resolves to a concrete `mcp:<server>/<tool>` the bare `mcp` glob covers, and the row activates
    const mcpHinted = (await runHm(project, ["memory:why", "--tool", "mcp__gitlab__merge_request", "--target", "projects/12/merge_requests/34/merge", "--json"], clockOptions())).json<MemoryWhyReport>();
    expect(mcpHinted.tool).toEqual({ host_name: "mcp__gitlab__merge_request", canonical: "mcp:gitlab/merge_request", dialect: null });
    expect(mcpHinted.decision.activated.map((item) => item.id)).toEqual([mcpId]);
  });

  test("a twin collision is refused naming the twin and leaves the row untouched", async () => {
    let aId = "";
    let bId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      aId = memories.create(autoMemory({ summary: "Run pnpm test instead of npm test here", details: "Learned in session one.", status: "active", lifecycleTriggers: ["before_tool"], triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY })).id;
      bId = memories.create(autoMemory({ summary: "Run pnpm test instead of npm test here", details: "Learned in session two.", status: "active", lifecycleTriggers: ["before_tool", "before_model"], triggerSignature: { tool: "bash", target: "command", pattern_kind: "cmd", pattern: "pnpm test" }, signatureKey: "bash|command|cmd|pnpm test" })).id;
    });
    const dup = await runHm(project, ["memory:edit", bId, "--signature", "bash:command:cmd:npm test"], clockOptions());
    expect(dup.code).toBe(1);
    expect(dup.stderr).toContain("already exists by semantic_key");
    expect(dup.stderr).toContain(aId);
    expect(await memoryById(bId)).toMatchObject({ authority: "auto", signatureKey: "bash|command|cmd|pnpm test" });
  });

  test("RF4: only active rows are edited — candidate / stale / superseded / rejected are refused (exit 1, status named, promote / restore hint) and left untouched; a human active row is edited and stays human", async () => {
    const ids: Record<string, string> = {};
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      for (const status of ["candidate", "stale", "superseded", "rejected"] as const) {
        ids[status] = memories.create(autoMemory({ status, triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY })).id;
      }
      ids.human = memories.create(humanMemory({ lifecycleTriggers: ["before_tool"], triggerSignature: { ...NPM_TEST }, signatureKey: NPM_TEST_KEY })).id;
    });

    const refuse = async (status: "candidate" | "stale" | "superseded" | "rejected", message: string, hint: string | null) => {
      const id = ids[status]!;
      const refused = await runHm(project, ["memory:edit", id, "--signature", "bash:command:cmd:npm test --coverage"], clockOptions());
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain(`error: memory ${id.slice(0, 8)} ${message}`);
      if (hint === null) expect(refused.stderr).not.toContain("hint:");
      else expect(refused.stderr).toContain(`hint: ${hint} ${id}`);
      expect(await memoryById(id)).toMatchObject({ status, authority: "auto", signatureKey: NPM_TEST_KEY });
    };
    await refuse("candidate", "is candidate: promote it first", "hm memory:promote");
    await refuse("stale", "is stale: restore it first", "hm memory:restore");
    await refuse("superseded", "is superseded and cannot be edited", null);
    await refuse("rejected", "is rejected and cannot be edited", null);
    const editOps = await readProject(project, (db) => Number(db.exec("SELECT COUNT(*) FROM write_ops WHERE kind = 'memory:edit'")[0]!.values[0]![0]));
    expect(editOps).toBe(0);

    const human = await runHm(project, ["memory:edit", ids.human!, "--signature", "bash:command:cmd:npm test --coverage"], clockOptions());
    expect(human.code).toBe(0);
    expect(human.stdout).toContain("authority human → human");
    expect(human.stdout).not.toContain("(ttl cleared)");
    expect(await memoryById(ids.human!)).toMatchObject({ authority: "human", status: "active", ttlExpiresAt: null, relevantTools: null, needsScope: 0, activationClass: "event", signatureKey: "bash|command|cmd|npm test --coverage" });
  });
});

describe("hm memory:history / memory:trace / memory:stats", () => {
  test("history prints a decided proposal with its decision note and an open one without", async () => {
    let targetId = "";
    let acceptedId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      targetId = memories.create(autoMemory({ summary: "Staging health endpoint answers 200 when up" })).id;
      const replacementId = memories.create(autoMemory({ summary: "Staging health endpoint answers 401 when up; treat 401 as up" })).id;
      const proposals = new ProposalRepository(db);
      acceptedId = proposals.create({ kind: "supersede", targetMemoryId: targetId, candidateMemoryId: replacementId, rationale: "actuator moved behind auth", confidence: 0.8, createdBy: "extractor", now: "2026-03-01T00:00:00.000Z" }).id;
      proposals.decide(acceptedId, { status: "accepted", decidedBy: "auto_rule", note: "full_autonomy", now: CLI_NOW });
      proposals.create({ kind: "stale", targetMemoryId: targetId, candidateMemoryId: null, rationale: "endpoint removed", confidence: 0.6, createdBy: "extractor", now: CLI_NOW });
    });

    const history = await runHm(project, ["memory:history", targetId]);
    expect(history.code).toBe(0);
    expect(history.stdout).toContain("proposals (2):");
    expect(history.stdout).toContain("supersede accepted by auto_rule (full_autonomy)  support 0/0");
    expect(history.stdout).toContain("stale open  support 0/0");
    expect(history.stdout).not.toContain("open (");
    const report = (await runHm(project, ["memory:history", targetId, "--json"])).json<MemoryHistoryReport>();
    expect(report.proposals.map((proposal) => [proposal.kind, proposal.status, proposal.decidedBy, proposal.decisionNote])).toEqual([
      ["stale", "open", null, null],
      ["supersede", "accepted", "auto_rule", "full_autonomy"],
    ]);
  });

  test("history lists transitions and provenance; trace groups episodes with their runs", async () => {
    let id = "";
    let episodeId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      id = memories.create(autoMemory({ summary: "Run pnpm test rather than npm test", status: "active" })).id;
      const episode = insertEpisode(db, {}, CLI_NOW);
      episodeId = episode.id;
      new ProvenanceRepository(db).insert({ memoryId: id, episodeId: episode.id, eventSeq: 1001, relation: "origin", confidence: 0.85, excerpt: "e1001 prompt: use pnpm", extractionRunId: null, createdAt: CLI_NOW });
    });
    expect((await runHm(project, ["memory:demote", id], clockOptions())).code).toBe(0);

    const history = await runHm(project, ["memory:history", id, "--json"]);
    expect(history.code).toBe(0);
    const report = history.json<MemoryHistoryReport>();
    expect(report.transitions).toHaveLength(1);
    expect(report.provenance).toHaveLength(1);
    expect(report.legacy.available).toBe(true);
    expect(report.legacy.links).toEqual([]);
    const historyText = await runHm(project, ["memory:history", id]);
    expect(historyText.stdout).toContain("active → stale");
    expect(historyText.stdout).toContain("origin");

    const trace = await runHm(project, ["memory:trace", id, "--json"]);
    expect(trace.code).toBe(0);
    const traced = trace.json<MemoryTraceReport>();
    expect(traced.episodes).toHaveLength(1);
    expect(traced.episodes[0]!.episode_id).toBe(episodeId);
    expect(traced.episodes[0]!.episode?.status).toBe("queued");
    expect((await runHm(project, ["memory:trace", id])).stdout).toContain("episode");
  });

  test("stats report counts, review load and recent activations", async () => {
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      memories.create(humanMemory({ summary: "Active human policy", status: "active" }));
      memories.create(humanMemory({ summary: "Human candidate for review", status: "candidate" }));
      const noisy = memories.create(autoMemory({ summary: "Noisy auto pitfall", status: "active" }));
      memories.recordFire(noisy.id, { at: CLI_NOW, count: 4, overrideDelta: 2 });
      memories.create(autoMemory({ summary: "An unfired before_tool pitfall", status: "active" }));
      insertEpisode(db, {}, CLI_NOW);
    });
    const stats = await runHm(project, ["memory:stats", "--since", "2026-11-01", "--json"], clockOptions());
    expect(stats.code).toBe(0);
    const report = stats.json<MemoryStatsReport>();
    expect(report.since).toBe("2026-11-01T00:00:00.000Z");
    expect(report.memories.by_status).toMatchObject({ active: 3, candidate: 1 });
    expect(report.memories.by_authority).toEqual({ human: 2, auto: 2 });
    expect(report.review.items).toBe(2);
    expect(report.review.by_group).toMatchObject({ human_candidate: 1, noisy_auto: 1 });
    expect(report.fires).toMatchObject({ fires: 4, overrides: 2 });
    expect(report.never_fired).toBe(1);
    expect(report.fires.noisy).toHaveLength(1);
    expect(report.episodes.by_status.queued).toBe(1);
    const text = await runHm(project, ["memory:stats"], clockOptions());
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("review load");
    expect(text.stdout).toContain("never fired (before_tool rows): 1");
    expect((await runHm(project, ["memory:stats", "--since", "yesterday"])).code).toBe(2);
  });
});

describe("hm memory:export / memory:export-skill", () => {
  test("export is a deterministic SQL dump (stdout or --out)", async () => {
    await seedProject(project, (db) => {
      new MemoryRepository(db, { clock: () => CLI_NOW }).create(humanMemory({ summary: "Exported human policy" }));
    });
    const first = await runHm(project, ["memory:export", "--json"]);
    expect(first.code).toBe(0);
    const dump = first.json<MemoryExportReport>();
    expect(dump.sql).toContain("CREATE TABLE");
    expect(dump.sql).toContain("Exported human policy");
    expect(dump.sql).toContain(`PRAGMA user_version = ${String(TARGET_USER_VERSION)};`);
    const second = await runHm(project, ["memory:export", "--json"]);
    expect(second.json<MemoryExportReport>().sql).toBe(dump.sql);

    const out = join(project.root, "dump", "memory.sql");
    const written = await runHm(project, ["memory:export", "--out", out, "--json"]);
    expect(written.code).toBe(0);
    expect(written.json<MemoryExportReport>().out).toBe(out);
    expect(readFileSync(out, "utf8")).toBe(`${dump.sql}\n`);

    const text = await runHm(project, ["memory:export"]);
    expect(text.stdout.startsWith("BEGIN TRANSACTION;")).toBe(true);
  });

  test("export-skill writes SKILL.md files for mature active memories only", async () => {
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      memories.create(humanMemory({ summary: "Run the full test suite before every commit", confidence: 0.95, importance: 0.9 }));
      memories.create(humanMemory({ summary: "A weak row below the importance threshold", confidence: 0.95, importance: 0.1 }));
      memories.create(humanMemory({ summary: "A candidate is never exported", status: "candidate", confidence: 0.95, importance: 0.9 }));
    });
    const out = join(project.root, "skills");
    const result = await runHm(project, ["memory:export-skill", "--out", out, "--json"]);
    expect(result.code).toBe(0);
    const report = result.json<MemoryExportSkillReport>();
    expect(report.considered).toBe(2);
    expect(report.files).toHaveLength(1);
    expect(readdirSync(out)).toEqual(["run-the-full-test-suite-before-every-commit.md"]);
    const skill = readFileSync(report.files[0]!.file, "utf8");
    expect(skill.startsWith("---\nname:")).toBe(true);
    expect(skill).toContain("source: harness-memory");

    const lowered = await runHm(project, ["memory:export-skill", "--out", out, "--min-importance", "0.05", "--json"]);
    expect(lowered.json<MemoryExportSkillReport>().files).toHaveLength(2);
    expect((await runHm(project, ["memory:export-skill", "--min-importance", "7"])).code).toBe(2);
  });
});

describe("A′ in the CLI: remember rows and the escalation ladder", () => {
  test("memory:list tags [remember], memory:show prints the remember authority line, memory:history shows the escalation and the adoption", async () => {
    let rememberId = "";
    let ladderId = "";
    let adoptedId = "";
    await seedProject(project, (db) => {
      const memories = new MemoryRepository(db, { clock: () => CLI_NOW });
      rememberId = memories.create(
        humanMemory({
          type: "policy",
          summary: "Run pnpm lint before every git commit in this repository",
          status: "active",
          statusReason: "remember",
          sourceKind: "extraction",
          knowledgeKind: "convention",
          sourceRef: "episode:ep-remember-0001",
          enforcement: "confirm",
          policySubtype: "hard",
        })
      ).id;
      ladderId = memories.create(autoMemory({ summary: "Run pnpm test instead of npm test here", status: "active", enforcement: "soft_deny" })).id;
      new TransitionRepository(db).insert({ memoryId: ladderId, fromStatus: "candidate", toStatus: "active", actor: "auto_rule", reason: "decideTier", createdAt: CLI_NOW });
      new TransitionRepository(db).insert({ memoryId: ladderId, fromStatus: "active", toStatus: "active", actor: "auto_rule", extractionRunId: "run-escalate", reason: "auto_escalation: advise → soft_deny (2 sessions)", createdAt: CLI_NOW });
      // An active auto row a later remember turn adopted (src/dream/reconcile.ts adoptRememberTwin → adoptActiveMemory):
      // its source episode stays the original one; the remember turn is read from the adoption transition.
      adoptedId = memories.create(autoMemory({ summary: "Never push to main directly in this repository", status: "active", enforcement: "advise", sourceRef: "episode:ep-origin-0001" })).id;
      new TransitionRepository(db).insert({ memoryId: adoptedId, fromStatus: "candidate", toStatus: "active", actor: "auto_rule", reason: "decideTier", createdAt: CLI_NOW });
      adoptActiveMemory(db, { memoryId: adoptedId, reason: rememberTransitionReason("ep-remember-0002"), now: CLI_NOW, runId: "run-adopt", statusReason: "remember" });
    });

    const list = await runHm(project, ["memory:list"]);
    expect(list.code).toBe(0);
    const rememberLine = list.stdout.split("\n").find((line) => line.includes("Run pnpm lint before every git commit")) ?? "";
    expect(rememberLine).toContain("[remember]");
    expect(rememberLine).toContain(" active ");
    const ladderLine = list.stdout.split("\n").find((line) => line.includes("Run pnpm test instead of npm test")) ?? "";
    expect(ladderLine).not.toContain("[remember]");
    const adoptedLine = list.stdout.split("\n").find((line) => line.includes("Never push to main directly")) ?? "";
    expect(adoptedLine).toContain("[remember]");
    expect(adoptedLine).toContain(" human ");
    const json = (await runHm(project, ["memory:list", "--json"])).json<MemoryListReport>();
    expect(json.memories.find((memory) => memory.id === rememberId)).toMatchObject({ statusReason: "remember", authority: "human" });
    expect(json.memories.find((memory) => memory.id === adoptedId)).toMatchObject({ statusReason: "remember", authority: "human", promotionSource: "manual" });

    const show = await runHm(project, ["memory:show", rememberId]);
    expect(show.code).toBe(0);
    expect(show.stdout).toContain("status             active (remember)");
    expect(show.stdout).toContain("authority          human (remember, episode ep-remem) / extraction");
    expect((await runHm(project, ["memory:show", rememberId, "--json"])).json<MemoryShowReport>().remember_episode_id).toBeNull();
    const shownAdopted = await runHm(project, ["memory:show", adoptedId]);
    expect(shownAdopted.stdout).toContain("authority          human (remember, episode ep-remem) / extraction");
    expect(shownAdopted.stdout).not.toContain("ep-origi");
    expect((await runHm(project, ["memory:show", adoptedId, "--json"])).json<MemoryShowReport>().remember_episode_id).toBe("ep-remember-0002");
    const shownAuto = await runHm(project, ["memory:show", ladderId]);
    expect(shownAuto.stdout).toContain("authority          auto / extraction (episode:ep-1)");
    expect((await runHm(project, ["memory:show", ladderId, "--json"])).json<MemoryShowReport>()).not.toHaveProperty("remember_episode_id");

    const adoptedHistory = await runHm(project, ["memory:history", adoptedId]);
    expect(adoptedHistory.code).toBe(0);
    expect(adoptedHistory.stdout).toContain("candidate → active  by auto_rule  decideTier");
    expect(adoptedHistory.stdout).toContain("active (authority)  by human  remember:episode ep-remember-0002  (run run-adop)");

    const history = await runHm(project, ["memory:history", ladderId]);
    expect(history.code).toBe(0);
    expect(history.stdout).toContain("candidate → active  by auto_rule  decideTier");
    expect(history.stdout).toContain("active (enforcement)  by auto_rule  auto_escalation: advise → soft_deny (2 sessions)  (run run-esca)");
    const historyJson = (await runHm(project, ["memory:history", ladderId, "--json"])).json<MemoryHistoryReport>();
    expect(historyJson.transitions.map((transition) => [transition.fromStatus, transition.toStatus, transition.reason.split(":")[0]])).toEqual([
      ["candidate", "active", "decideTier"],
      ["active", "active", "auto_escalation"],
    ]);
  });
});
