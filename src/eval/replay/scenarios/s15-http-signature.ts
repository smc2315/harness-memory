/**
 * s15 — (0.6.0-rc.4 §1.1 / §1.2) an HTTP mistake learned with a method + path regex. Session A: `curl -X PUT …/merge_requests/12/merge`
 * fails (405) and a POST to the merge-train endpoint fixes it; the recorded output carries the regex
 * `-X PUT .*merge_requests/[0-9]+/merge` (V13 finds it on the failing line → created, mistake_exact, silent-write soft_deny)
 * and a second fact whose substring `proxy-web-server` comes from the lesson text only (V13 rejects it: signature_unsupported).
 * Session B: the regex fires on the same call shape with another iid and not on a GET of the merge request.
 */

import { ExtractionRunRepository } from "../../../db/repositories/runs";
import { defineScenario } from "../scenario";
import { signatureKeyOf } from "./seeds";
import { suppressionKindOf } from "./util";

const REGEX = "-X PUT .*merge_requests/[0-9]+/merge";

export const s15 = defineScenario({
  id: "s15",
  title: "an HTTP method + path regex passes V13 and fires on the same call shape; a lesson-text substring is rejected",
  asserts: ["rc.4:1.1", "rc.4:1.2"],
  async run(run) {
    const learn = await run.turn("A", "s15-http-signature.jsonl", { turnKey: "p1" });
    run.checkTurn(learn);
    run.equal("A/p1: the failing PUT is resolved by the merge-train POST", learn.descriptor?.flags, { failure: 1, resolution: 1 });
    run.equal("A/p1: evidence_weight 2", learn.descriptor?.evidence_weight, 2);

    const result = await run.extract({ outputs: "s15.outputs.json" });
    run.checkWorker(result, "extract", { processed: 1, statuses: ["ok"] });
    const created = run.createdFor("A", "p1");
    run.equal("(§1.2) exactly one row created: the regex fact", created.length, 1);
    const id = created[0];
    const descriptor = learn.descriptor;
    if (id === undefined || descriptor === null) return;
    await run.read((db) => {
      const runs = new ExtractionRunRepository(db).listForEpisode(descriptor.id);
      run.equal("(§1.2) one ok run: 2 facts, 1 accepted", runs.map((row) => [row.status, row.factsTotal, row.factsAccepted]), [["ok", 2, 1]]);
      const rejected = runs[0]?.outcomes.find((outcome) => outcome.ordinal === 1);
      run.equal("(§1.2) the lesson-text substring is rejected as signature_unsupported", [rejected?.outcome, rejected?.rejection, rejected?.relabel], ["rejected", "signature_unsupported", "signature_unsupported"]);
    });
    const memory = await run.memory(id);
    const key = signatureKeyOf({ tool: "bash", target: "command", pattern_kind: "regex", pattern: REGEX });
    run.equal("(§1.1) the row carries the method + path regex", memory?.signatureKey, key);
    run.equal(
      "(§1.1) the regex hits the failing line only: mistake_exact + write → silent-write birth at soft_deny, active under full",
      [memory?.status, memory?.authority, memory?.enforcement, memory?.signaturePrecision, memory?.sideEffect],
      ["active", "auto", "soft_deny", "mistake_exact", "write"]
    );

    run.advance({ minutes: 5 });
    const put = await run.turn("B", "s15-http-signature.jsonl", { turnKey: "p2" });
    run.checkTurn(put);
    const putPre = put.calls.find((call) => call.event === "pre-tool");
    run.equal("B/p2: a PUT to another merge request's /merge is denied by the learned row (soft_deny)", [putPre?.result?.decision, putPre?.result?.enforcement, putPre?.result?.activated], ["deny", "soft_deny", [id]]);
    run.equal(
      "B/p2: one fired line carrying the regex key",
      put.producedLines.filter((line) => line.kind === "fired").map((line) => (line.kind === "fired" ? line.signature_keys : null)),
      [[key]]
    );

    const get = await run.turn("B", "s15-http-signature.jsonl", { turnKey: "p3" });
    run.checkTurn(get);
    const getPre = get.calls.find((call) => call.event === "pre-tool");
    run.equal("B/p3: a GET of the merge request fires nothing", [getPre?.result?.decision, getPre?.result?.activated], ["none", []]);
    run.equal("B/p3: the learned row is a signature_mismatch on the GET", getPre === undefined ? null : suppressionKindOf(getPre, id), "signature_mismatch");
    run.equal("B/p3: no fired line was written", get.producedLines.filter((line) => line.kind === "fired").length, 0);
  },
});
