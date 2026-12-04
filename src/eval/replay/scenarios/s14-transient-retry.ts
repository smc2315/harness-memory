/**
 * s14 — (0.6.0-rc.4 §4.1) a transient retry: a loop fails with exit 127 (`curl` not on PATH in that shell) and the
 * identical loop succeeds eleven seconds later in the same turn. The stop hook marks the pair transient, the episode
 * weighs 0 and is never sent to the extractor (`no_signal`); nothing is created.
 */

import { EpisodeRepository } from "../../../db/repositories/episodes";
import { defineScenario } from "../scenario";

export const s14 = defineScenario({
  id: "s14",
  title: "transient retry: the unchanged command succeeding right after its failure weighs 0 and is never extracted",
  asserts: ["4.1:transient-retry", "5.3:no_signal"],
  async run(run) {
    const turn = await run.turn("A", "s14-transient-retry.jsonl");
    run.checkTurn(turn);
    run.equal(
      "(4.1) the post-tool hook paired the retry with the failure and the stop hook marked it transient",
      turn.descriptor?.failure_signatures.map((entry) => [entry.sig, entry.resolved_seq !== null, entry.transient === true]),
      [["bash|exit_127|for", true, true]]
    );
    run.equal("(4.1) flags carry transient_retry next to failure / resolution", turn.descriptor?.flags, { failure: 1, resolution: 1, transient_retry: 1 });
    run.equal("(4.1) a transient pair weighs 0", turn.descriptor?.evidence_weight, 0);
    const stop = turn.calls.find((call) => call.event === "stop");
    run.equal("(4.1) the stop hook judged the episode ineligible", stop?.result?.detail.eligible, false);
    run.equal("(4.1) no extract worker was spawned", stop?.spawned, []);

    const result = await run.extract();
    run.checkWorker(result, "extract", { processed: 0 });
    run.equal("(5.3) the worker skipped the episode as no_signal", result.skipped, turn.episodeId === null ? [] : [turn.episodeId]);
    await run.read((db) => {
      const episode = turn.episodeId === null ? null : new EpisodeRepository(db).getById(turn.episodeId);
      run.equal("(5.3) episode status skipped / no_signal", [episode?.status, episode?.skipReason], ["skipped", "no_signal"]);
    });
    run.equal("(4.1) nothing was created", (await run.memories({ status: ["candidate", "active"] })).length, 0);
  },
});
