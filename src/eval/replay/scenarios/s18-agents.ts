/**
 * s18 — (0.6.0-rc.5 §4.3) two subagents and the main thread in one turn against a blocking rule: turn state is per
 * agent, so each agent is denied once (its own retry is already_fired) and the main thread is denied too. A
 * subagent's failure stays that agent's: the next user prompt is not read as a correction of the main thread.
 */

import { defineScenario } from "../scenario";
import { autoRow, cmdSignature } from "./seeds";
import { suppressionKindOf } from "./util";

const RULE = "mem-tests";

export const s18 = defineScenario({
  id: "s18",
  title: "two agents and a blocking rule: each agent is blocked once per turn, and an agent's failure is not the user's correction",
  asserts: ["rc.5:§4.3"],
  async run(run) {
    await run.seed([autoRow({ id: RULE, summary: "Run the suite with pnpm test; npm test has no script here.", signature: cmdSignature("npm test") })]);
    const turn = await run.turn("A", "s18-agents.jsonl");
    run.checkTurn(turn);

    await run.prompt("A", "run the suite in two agents", { promptId: "p182" });
    const call = { tool: "Bash", command: "npm test" } as const;
    const ag1 = await run.preTool("A", { ...call, agentId: "ag1" });
    run.equal(`(§4.3) agent ag1: npm test is denied by ${RULE}`, [ag1.result?.decision, ag1.result?.activated], ["deny", [RULE]]);
    const ag1Retry = await run.preTool("A", { ...call, agentId: "ag1" });
    run.equal("(§4.3) agent ag1: its retry in the same turn passes (already_fired)", [ag1Retry.result?.decision, suppressionKindOf(ag1Retry, RULE)], ["none", "already_fired"]);
    const ag2 = await run.preTool("A", { ...call, agentId: "ag2" });
    run.equal(`(§4.3) agent ag2 is denied by ${RULE} too (ag1's fire is not its own)`, [ag2.result?.decision, ag2.result?.activated], ["deny", [RULE]]);
    const mainThread = await run.preTool("A", call);
    run.equal(`(§4.3) the main thread is denied by ${RULE} too`, [mainThread.result?.decision, mainThread.result?.activated], ["deny", [RULE]]);
    const fired = run.ledgerLines("A").flatMap((line) => (line.kind === "fired" ? [line.agent_id ?? null] : []));
    run.equal("(§4.3) the session's fired lines carry agent_id ag1, ag2 and none (main thread)", fired, ["ag1", "ag2", null]);

    await run.postTool("A", { tool: "Bash", command: "pnpm lint", response: "ok" });
    await run.postTool("A", { ...call, agentId: "ag2", error: "Exit code 1\nMissing script: test" });
    await run.stop("A", "Both agents reported back.");

    const next = await run.prompt("A", "now update the changelog", { promptId: "p183" });
    run.equal("(§4.3) ag2's failure does not make the next prompt a correction", next.result?.detail.correction, 0);
    const line = run.ledgerLines("A").find((entry) => entry.kind === "prompt" && entry.prompt_id === "p183");
    run.equal("(§4.3) the p183 prompt line has correction 0", line?.kind === "prompt" ? line.correction : null, 0);
  },
});
