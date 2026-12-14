/**
 * s17 — (0.6.0-rc.5 §1, §2, §6) two checkouts of one repository: session A in the main checkout, session B in a
 * sibling worktree (`<root>-feat x`) and session C in a nested one (`<root>/.claude/worktrees/n`). Every session
 * writes into the repository's one store, a path under any checkout becomes the same repository-relative ref, the
 * rule seeded once blocks the edit in every checkout (once per turn), and the hooks say where a line came from:
 * `ws=<label>` in hooks.log and `ws` on a worktree's prompt line. One worktree list cache serves all of them.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { defineScenario } from "../scenario";
import { autoRow, pathSignature } from "./seeds";
import { suppressionKindOf } from "./util";

const RULE = "mem-store";
const EDIT = { tool: "Edit", path: "src/db/store.ts" } as const;

export const s17 = defineScenario({
  id: "s17",
  title: "two sessions in two checkouts of one repository share one store, the same refs and the same rule",
  asserts: ["rc.5:§1", "rc.5:§2", "rc.5:§6"],
  async run(run) {
    const turn = await run.turn("A", "s17-two-checkouts.jsonl");
    run.checkTurn(turn);

    const sibling = run.addWorktree("feat x", "sibling");
    const nested = run.addWorktree("n", "nested");
    run.useCheckout("B", sibling);
    run.useCheckout("C", nested);
    await run.seed([autoRow({ id: RULE, summary: "Changes to src/db need the migration checklist first.", signature: pathSignature("edit", "src/db/**") })]);

    for (const [session, promptId] of [
      ["B", "b1"],
      ["C", "c1"],
    ] as const) {
      await run.sessionStart(session);
      await run.prompt(session, "tighten the store's write path", { promptId });
      const first = await run.preTool(session, EDIT);
      const retry = await run.preTool(session, EDIT);
      await run.postTool(session, EDIT);
      await run.stop(session, "Tightened the write path in src/db/store.ts.");
      run.equal(`(§2) ${session}: the edit under its checkout is denied by ${RULE}`, [first.result?.decision, first.result?.activated], ["deny", [RULE]]);
      run.equal(`(§2) ${session}: the retry in the same turn passes (already_fired)`, [retry.result?.decision, suppressionKindOf(retry, RULE)], ["none", "already_fired"]);
    }
    await run.prompt("A", "and the read path too", { promptId: "a2" });
    const back = await run.preTool("A", EDIT);
    run.equal(`(§2) A's second turn in the main checkout is denied by ${RULE}`, [back.result?.decision, back.result?.activated], ["deny", [RULE]]);

    const toolOk = (session: string): unknown[] => {
      const line = run.ledgerLines(session).find((entry) => entry.kind === "tool_ok");
      return line?.kind === "tool_ok" ? [line.input_digest, line.scope_refs] : [];
    };
    run.equal("(§2) A's tool_ok carries the repository-relative ref", toolOk("A"), ["src/db/store.ts", ["src/db/store.ts"]]);
    run.equal("(§2) B's tool_ok (sibling worktree) carries the same input_digest and scope_refs as A's", toolOk("B"), toolOk("A"));
    run.equal("(§2) C's tool_ok (nested worktree) carries the same input_digest and scope_refs as A's", toolOk("C"), toolOk("A"));
    const fired = run.ledgerLines("B").find((entry) => entry.kind === "fired");
    run.equal("(§2) B's fired line has the repository-relative target_digest", fired?.kind === "fired" ? fired.target_digest : null, "src/db/store.ts");

    const ledgers = readdirSync(run.paths.ledgerDir);
    run.check(
      "(§1) the three sessions' ledgers are in the repository's one store",
      ["A", "B", "C"].every((session) => ledgers.includes(basename(run.ledgerPath(session)))),
      ledgers.join(", ")
    );
    run.check("(§1) neither worktree has a .harness-memory directory", !existsSync(join(sibling, ".harness-memory")) && !existsSync(join(nested, ".harness-memory")));

    // Presence is tested, not the value: an explicit `ws: null` is not "no ws".
    const promptWs = (session: string): unknown[] => run.ledgerLines(session).flatMap((entry) => (entry.kind === "prompt" ? ["ws" in entry ? entry.ws : "(absent)"] : []));
    run.equal("(§6) A's prompt lines (main checkout) carry no ws", promptWs("A"), ["(absent)", "(absent)"]);
    const siblingLabel = `${basename(run.root)}-feat_x`;
    run.equal("(§6) B's prompt line carries the sibling worktree's label", promptWs("B"), [siblingLabel]);
    run.equal("(§6) C's prompt line carries the nested worktree's label", promptWs("C"), ["n"]);

    const logLines = readFileSync(run.paths.hooksLog, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "");
    const labels = new Set(logLines.flatMap((line) => /(?:^| )ws=(\S+) \S+$/.exec(line)?.slice(1) ?? []));
    run.check("(§6) hooks.log has lines with ws=-, ws=n and the sibling's label", ["-", "n", siblingLabel].every((label) => labels.has(label)), [...labels].join(", "));
    const malformed = logLines.filter((line) => !/ ws=\S+ \S+$/.test(line));
    run.check("(§6) every hooks.log line ends `ws=<label> <status>`", logLines.length > 0 && malformed.length === 0, malformed.slice(0, 3).join(" | "));

    const caches = readdirSync(run.paths.stateDir).filter((name) => /^worktrees-.*\.json$/.test(name));
    run.equal("(§2) exactly one worktree list cache file in the state directory", caches.length, 1);
  },
});
