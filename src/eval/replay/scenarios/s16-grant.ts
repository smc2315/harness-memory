/**
 * s16 — permission grants (0.6.0-rc.4 §2): "아니, 그 $GITLAB_ADMIN_TOKEN 써도 돼. 대신 prod-gitlab.example.com에는 쓰지 마."
 * is a correction (`대신`) and a grant (`써도 돼`) in one turn. The recorded output writes the grant as a pitfall with a
 * signature on the token and the prohibition as a pitfall on the prod host. The grant fact is born policy / convention /
 * advise with the relabel `permission_grant`; the prohibition keeps pitfall / correction. Session B: the token fires the
 * grant row at advise (never a block); the prod host fires the prohibition.
 *
 * test/fixtures/replay/s16.outputs.json is hand-authored in the shape of the other files. Both signatures match their
 * own evidence (the cited tool_ok line; the host quoted in the prompt), the evidence set V13 (rc.4 §1.2) checks.
 */

import type { PromptLine } from "../../../core/ledger-types";
import type { ReconcileReport } from "../../../dream/reconcile";
import { defineScenario } from "../scenario";
import { isoPlus, suppressionKindOf } from "./util";

const TOKEN_CALL = 'curl -X PUT -H "PRIVATE-TOKEN: $GITLAB_ADMIN_TOKEN" https://gitlab.example.com/api/v4/projects/12/merge_requests/35/merge';
const PROD_CALL = 'curl -X PUT -H "PRIVATE-TOKEN: $GITLAB_ADMIN_TOKEN" https://prod-gitlab.example.com/api/v4/projects/7/merge_requests/2/merge';

export const s16 = defineScenario({
  id: "s16",
  title: "a grant turn (\"그 토큰 써도 돼\") is born policy / convention / advise, never pitfall or soft_deny; the prohibition of the same turn keeps pitfall",
  asserts: ["rc.4:permission_grant"],
  async run(run) {
    const turn = await run.turn("A", "s16-grant.jsonl");
    run.checkTurn(turn);
    const descriptor = turn.descriptor;
    if (descriptor === null) return;
    const promptLine = turn.producedLines.find((line): line is PromptLine & { offset: number; length: number } => line.kind === "prompt");
    run.equal("the prompt hook flagged grant and correction (not remember)", [promptLine?.grant, promptLine?.correction, promptLine?.remember], [1, 1, 0]);
    run.equal("flags = {correction: 1, grant: 1}, evidence_weight 1 (a bare correction cue; the grant adds no weight)", [descriptor.flags, descriptor.evidence_weight], [{ correction: 1, grant: 1 }, 1]);

    const extractAt = run.now();
    const result = await run.extract({ outputs: "s16.outputs.json" });
    run.checkWorker(result, "extract", { processed: 1, statuses: ["ok"] });
    const created = run.createdFor("A", "p161");
    run.equal("two rows created (grant + prohibition)", created.length, 2);
    const rows = await Promise.all(created.map((id) => run.memory(id)));
    const grant = rows.find((row) => row?.type === "policy") ?? null;
    const prohibition = rows.find((row) => row?.type === "pitfall") ?? null;
    if (grant === null || prohibition === null) {
      run.fail("both rows exist", rows.map((row) => `${row?.type ?? "null"}/${row?.status ?? "null"}`).join(","));
      return;
    }
    run.equal(
      "the grant fact is policy / convention / advise / auto, active under full with the 7-day convention TTL and no policy_subtype",
      [grant.type, grant.knowledgeKind, grant.enforcement, grant.authority, grant.status, grant.policySubtype, grant.signatureKey, grant.ttlExpiresAt],
      ["policy", "convention", "advise", "auto", "active", null, "bash|command|substring|$gitlab_admin_token", isoPlus(extractAt, { days: 7 })]
    );
    run.equal(
      "the prohibition fact keeps pitfall / correction at the auto default (advise), 30-day TTL",
      [prohibition.type, prohibition.knowledgeKind, prohibition.enforcement, prohibition.authority, prohibition.status, prohibition.signatureKey, prohibition.ttlExpiresAt],
      ["pitfall", "correction", "advise", "auto", "active", "bash|command|substring|prod-gitlab.example.com", isoPlus(extractAt, { days: 30 })]
    );
    const report = (result.processed[0]?.op as { report?: ReconcileReport } | undefined)?.report;
    const outcomeOf = (id: string) => report?.outcomes.find((outcome) => outcome.memory_id === id);
    run.check("the grant outcome carries the relabel permission_grant", (outcomeOf(grant.id)?.relabel ?? "").split(",").includes("permission_grant"), JSON.stringify(outcomeOf(grant.id)));
    run.check("the prohibition outcome carries no permission_grant relabel", !(outcomeOf(prohibition.id)?.relabel ?? "").includes("permission_grant"), JSON.stringify(outcomeOf(prohibition.id)));
    run.equal("nothing remembered, nothing escalated", [report?.remembered, report?.escalated], [[], []]);

    // Session B: the admin token is allowed — the grant row advises (decision none) and never blocks; the prod host fires the prohibition.
    run.advance({ minutes: 5 });
    await run.sessionStart("B");
    await run.prompt("B", "MR 35도 머지해줘", { promptId: "b1" });
    const allowed = await run.preTool("B", { tool: "Bash", command: TOKEN_CALL });
    run.equal(
      "the admin token call → advise by the grant row (decision none, with_result); the prohibition is silent off prod",
      [allowed.result?.decision, allowed.result?.enforcement, allowed.result?.delivery, allowed.result?.activated],
      ["none", "advise", "with_result", [grant.id]]
    );
    const prod = await run.preTool("B", { tool: "Bash", command: PROD_CALL });
    run.equal("the prod host call → the prohibition pitfall advises", [prod.result?.decision, prod.result?.enforcement, prod.result?.activated], ["none", "advise", [prohibition.id]]);
    run.check("the grant row is suppressed on the second call as already_fired (once per turn, like every advise row)", suppressionKindOf(prod, grant.id) === "already_fired", String(suppressionKindOf(prod, grant.id)));
    await run.stop("B", "Merged MR !35 with the admin token.");
  },
});
