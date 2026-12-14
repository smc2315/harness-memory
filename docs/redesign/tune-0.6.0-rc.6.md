# 0.6.0-rc.6 — tune v0: rules that turn out wrong step back by themselves

Status: design for 0.6.0-rc.6, written 2026-12-14. It answers the author's draft issue "Feature: periodic tune pass"
(detect noisy / contradictory / drifted memories and suggest fixes) after a review of that draft against the code. It
follows [rc.4](precision-0.6.0-rc.4.md) and [rc.5](worktree-0.6.0-rc.5.md). It is planned against the tree after
rc.5 is merged: both releases change the turn state, the ledger and the install, status, doctor and import commands.

Sources, as marked: **code** = the repository at 34b8a67; **draft** = the numbers in the author's issue draft (one
Java / Spring repository, about five weeks, 0.6.0-rc.2); **dump** = the 2026-11-27 dogfood export, counts only.
The dump contains **no override, no heed and no imported row** (184 fired entries, all `advise`; one automatic
`soft_deny` row), so no threshold below could be tuned on data. They are first values, each a config key. Plan:
`docs/redesign/tune-0.6.0-rc.6-plan.md` (after approval).

## Why

The draft lists seven things a human had to find by hand. The review confirmed the gaps behind five of them in the
code, and found that the proposed shape (detectors, a weekly digest, `hm tune --apply`) puts a person back into the
loop that `full` autonomy removed. The author's own rule for this product is that a queue nobody opens is a leak,
and that they would not use a tool that needs them to step in. So tune v0 has no queue, no digest and no command:
what can be decided safely is decided where the data already is, on automatic rows only, and `hm status` says what
was done.

| # | Draft item | What the code does today | In tune v0 |
|---|---|---|---|
| 1 | A `soft_deny` rule fired 47 times, was overridden 28 times and was never demoted | Demotion needs `override_count >= 3` **and** `evidence_score < 3` (this row had 5). Outcomes are credited per ledger line, not per rule, and a retry counts as an override even when the command was corrected. A demoted rule is re-escalated by the next reinforcing session | §1, §2 |
| 2 | An automatic row and a later, explicit human note said the opposite; both stayed live | A fact that replaces an existing row is never treated as the user's explicit request, even on a "remember" turn: it is born an automatic candidate and waits for a second session. A "remember" fact that resembles an existing row adopts that row's old wording | §5 (the explicit-request case); the rest deferred |
| 3 | An imported note kept an outdated bullet | `--sync` stales rows whose bullet text is gone (bullets are keyed by hash, so an edited bullet counts as gone), but only when someone runs it. A bullet that is still in the file and contradicted further down cannot be found without reading the text | §8 (report); the rest deferred |
| 4 | `autonomy_level: standard` left over from rc.1; 570 candidates and 211 proposals, none decided | `hm install` flips the old default only when the previous install manifest names a pre-rc.2 version | §6 (partly) |
| 5 | No path from a long-lived pitfall to a test or a review rule | `hm memory:export-skill` exists; nothing lists candidates | §8 (report) |
| 6 | Unrelated decision rows injected into prompts | rc.4 §3 tightened lexical matching. Nothing records which rows were injected into a prompt, so "injected often, never useful" cannot be measured | deferred (§9) |
| 7 | A policy imported with scope `**/*` and no signature fires on every Bash and MCP call | Unconfirmed imports are human rows: the advise cooldown skips them, and nothing narrows them | §4 |

## 0. What rc.6 changes

1. **Outcomes per rule** (§1): an override is the blocked call run again unchanged, credited to the rule that blocked.
2. **Override demotion that works and holds** (§2): a blocking automatic rule that is overridden at least as often
   as it is heeded returns to `advise`, regardless of its evidence score, and the ladder does not push it back up.
3. **Independent evidence** (§3): enforcement is escalated only on evidence at least 4 hours apart.
4. **Imports stop firing everywhere** (§4): cooldown for unconfirmed imports, no tool trigger for unscoped ones.
5. **An explicit request beats an automatic row** (§5).
6. **The old default is flipped in one more case, and reported in the rest** (§6).
7. **`hm status` shows what the automatic path did** (§7), and two read-only reports (§8).

No schema migration and no new command. Every rule acts on automatic rows, or changes delivery only.

## 1. Outcomes per rule

Today one `fired` ledger line is written per pre-tool call. It carries the ids of all rules that fired, one
`enforcement` (the level of the top item, which alone decides the block) and one unaligned list of signature keys.
At episode close the outcome is computed once per line and copied to every id on it (`src/dream/episode.ts`), so an
advisory rule that fired next to a blocking rule is recorded as `soft_deny` and collects that rule's overrides. The
outcome is decided by the next tool line only: a `Read` between the block and the retry turns an override into a
heed. And "override" means that the next call of the same tool matches the rule's signature key; keys are folded
(`npm test` and `pnpm test` share a key), so the *corrected* command counts as an override too. Lines written by
subagents are dropped before any of this, so their blocks are counted nowhere. Only `override_count` is rolled up;
heeds stay in `episodes.fired_json`.

Changes:

- The `fired` line gains `items: [{ id, enforcement, blocked }]`, one entry per fired memory with its own effective
  level. `blocked` marks the one item whose level decided the block (the top item, when the decision was a
  `soft_deny` block). The existing fields stay for older readers.
- The `fired` line and every tool line gain `call`: a short hash of the tool name and the whole call input (keys
  sorted, credentials redacted before hashing). The digests the ledger has today cannot say whether two calls are
  the same: for Edit, Write and Read the digest is only the file path, and for commands and JSON inputs it is cut
  at 120 characters on one side and 500 on the other.
- An outcome is computed only for the item with `blocked`, from the later lines of the same agent in the same
  episode:
  - **override**: the same call (equal `call`) is made again and succeeds;
  - **none**: the same call is made again and fails (the warning was right), or no tool call follows;
  - **heed**: other tool calls follow and the blocked call is not repeated. A different edit of the same file, or
    the corrected command, is a heed.
- Fired entries are built from all lines of the episode, subagent lines included, each judged against its own
  agent's lines. Everything else about an episode keeps excluding subagent lines. `fire_count` therefore starts to
  include fires inside subagents.
- New entries in `episodes.fired_json` carry a marker (`v: 2`). §2 counts only those: outcomes stored before the
  upgrade are per-line copies and cannot be reclassified.
- Lines without `items` or `call` (a ledger written before the upgrade and closed after it) are classified as
  today and get no marker.
- No `heed_count` column: `episodes.fired_json` is never deleted.

The stricter definition is deliberate. A changed command after a block is the rule working. With the evidence gate
gone (§2), counting it as an override would demote exactly the rules that work.

## 2. Override demotion v2

A `soft_deny` rule blocks a call once per turn; the retry passes. A block that is retried unchanged most of the
time changes nothing except the extra round trip, so it should be advice.

Rule, evaluated in dream's `fire` step for each automatic row whose enforcement is `soft_deny`, over the row's
`v: 2` fired entries from episodes closed in the last `window_days` (30):

- `overrides >= min_overrides` (3);
- the first and the last of those overrides are at least `min_span_hours` (4) apart, so one bad afternoon cannot
  demote a rule;
- `overrides >= heeds` (`overrides / (overrides + heeds) >= min_ratio`, 0.5).

The evidence gate is removed: well-evidenced means the mistake was real when it was learned; a rule that is
overridden now is too broad or out of date, however often it was taught.

Effect: enforcement becomes `advise` (the row stays active and keeps advising). Written in one savepoint:

- the existing `enforcement_downgrade` audit row (now with the window counts);
- a `memory_transitions` row with `from_status = to_status = 'active'`, actor `auto_rule`, reason
  `override_demotion: <n> overrides / <m> heeds in <d> d`. Escalation already writes such rows
  (`auto_escalation: …`, inserted through the transition repository, because `transitionMemory` refuses an
  unchanged status) and every reader that counts activations filters them out, so this needs no migration; it makes
  the demotion permanent history (audit rows are collected after 30 days) and shows it in `hm memory:history`.

In the `fire` step the demotion is decided before the TTL extension, so a row demoted in a run is not renewed by
the same run.

Rows demoted before the upgrade have only the audit row. The first rc.6 dream writes an `override_demotion`
transition for each such row whose audit row still exists (once; the id is derived from the audit row). A demotion
older than 30 days at upgrade time is already forgotten today and stays so.

Holding:

- The ladder (`decideEscalation`) reads the latest `override_demotion` transition. For `hold_days` (30) after it
  the row is not escalated at all. After that, escalation needs a reinforcing session that began after the
  demotion, as today.
- A row with two `override_demotion` transitions is never escalated again by the ladder.
- While a row sits at `advise` because of an override demotion (enforcement is `advise` and its latest
  `override_demotion` transition is newer than its latest `auto_escalation`), a fire no longer extends its TTL. A
  reinforcement (the mistake taught again) still renews it. Otherwise the row follows the normal path at its TTL: a
  `revalidate` proposal, and `stale` when that expires about 30 days later.

Config (all optional, defaults above): `before_tool.override_demotion: { window_days, min_overrides,
min_span_hours, min_ratio, hold_days }`. `min_overrides: 0` turns the rule off.

Human rows are not touched. `deny` and `confirm` are human-only and are never the subject of this rule.

## 3. Independent evidence for escalation

A "session" for the two-session rules is the pair (session id, 4-hour cell of the episode's start on a fixed UTC
grid). Two sessions running side by side therefore count as two, and with worktrees that is the normal case: the
dump has 69 overlapping session pairs, up to 8 at once. A single session that crosses a grid line also counts as
two. Eight agents making the same mistake in the same hour is one piece of evidence.

Change, for the ladder's escalation (`advise` to `soft_deny`) only: besides the existing session count, the first
and the last supporting episode must be at least 4 hours apart. The span is computed from provenance when the
ladder runs; nothing is stored.

On the dump this changes nothing: the one escalated row rests on episodes 113 hours apart, and of the 8 rows with
two or more counted sessions, one (a candidate) spans less than 4 hours. The rule is a guard for what rc.5 turns on:
sessions in sibling worktrees were not captured until now.

Activation (candidate to active) and the `soft_deny` a silent-write correction can be born with keep today's
counting in this release (§9).

## 4. Imports

Rows imported with `--yes` are human-authority, `advise`, `import_unconfirmed = 1`. They are exempt from the advise
cooldown, and a typed import may have any scope without a signature. The dump has no imported row, so the effect
cannot be measured on it.

- **Cooldown**: the advise cooldown (`before_tool.advise_repeat_hours`, 4 h, per agent after rc.5) also applies to
  rows with `import_unconfirmed = 1`. It is a delivery rule in the hook, and the snapshot already carries the flag:
  no row is changed. Rows a person confirmed or wrote are still delivered every time.
- **Birth rule**: a typed import of type `policy` or `pitfall` with a global scope, no signature and no tool list is
  stored with the trigger `before_model` only. That is what a verbatim import and `hm memory:add` already do. It
  holds for every typed import, confirmed on the terminal or not, because rows are born before the confirmation
  table and confirming does not change triggers.
- **Existing rows** are not rewritten (they are human rows). `hm doctor` lists them (`import.unscoped`).

## 5. An explicit request beats an automatic row

The draft's second item is a later, explicit statement by the user that contradicts an automatic row. Two paths
handle such a statement today, and both lose it:

- The extractor marks the fact as replacing the old row (`propose_supersede`). A replacement row is never treated
  as a "remember" row, so it is born an automatic candidate with a contest against the old row, and under `full`
  that contest waits for a second session (and never resolves against a policy). The user said it once, explicitly,
  and the old rule keeps firing.
- The extractor marks it as a new fact and it resembles the old row (60 % shared words). The old row is then
  adopted as the user's: it becomes a human row and keeps its old wording.

Two changes, both on "remember" turns only:

1. **The extractor sees the rows the request is about.** Today it is shown up to 40 live rows chosen by the
   episode's scope refs and tools. A remember turn is usually a prompt with no tool call, so only global rows are
   shown and a path-scoped or signature-bound rule cannot be named. On a remember turn the list also includes the
   live rows that a lexical probe of the prompt text finds (at most 10, inside the same limit). The model that
   already reads the turn then judges whether the request replaces one of them; no extra model call is made.
2. **A replacement the user asked for takes effect.** A fact that cites the remember prompt and replaces an
   **automatic** live row is created as the user's row (human, active, as any remember row) and the automatic row
   is retired at once, through the code that resolves a `supersede` contest today (it closes the row's other open
   proposals and refreshes the flags), with actor `human` and the remember reason. Conditions, all required:
   - the target was shown to the extractor in this run or fired in this episode;
   - it shares scope or wording with the new fact (the existing neighbour corroboration rule), so a wrong id cannot
     retire an unrelated row;
   - the per-episode remember limit is not exceeded.
   If any fails, the fact takes today's path (a contest). A human target is never retired this way.

The SessionStart remember notice names the replaced row and the command that restores it (`hm memory:restore`),
next to the existing undo for the new row.

The second path is left as it is. Telling "the same rule in other words" from "the opposite rule in the same
words" needs the meaning of the text. A lexical polarity check was designed and dropped in review: the prohibition
lexicon does not see "A, not B" against "B, not A", and it would split paraphrases ("use pnpm, not npm" against
"never use npm") into contests that weaken a correct row.

## 6. The old default

`hm install` rewrites rc.1's `"autonomy_level": "standard"` to `full` only when the previous install manifest names
a pre-rc.2 version. Since the manifest and `meta.installed_version` are written by the same run, the only case the
database can add is a missing or unreadable manifest (for example after `hm uninstall` without `--purge`).

- `hm install` takes the previous version from the manifest, else from `meta.installed_version`, read before the
  config is decided.
- A store that an rc.2 or later install already touched and left at `standard` cannot be told from a deliberate
  choice. `hm doctor` and `hm status` warn when `standard` is set, more than 50 proposals are open and none was
  decided in 14 days, and name the line to change. This is the one place tune v0 asks for a person.

## 7. `hm status` shows what the automatic path did

Every automatic change already leaves a permanent `memory_transitions` row. `hm status` gains one part built from
them: the time of the last dream (`meta.last_dream_at`) and, for the last 7 days, how many rows were activated,
escalated, demoted (override), superseded and staled. Rows are grouped by the reason the worker wrote, not by actor
alone: what the worker does on a remember request is written with actor `human`, so those are counted on a line of
their own ("at your request": adopted, replaced). Nothing new is stored, and the view does not shrink to "nothing
changed" six hours after a demotion.

- `worker.log`'s dream line gains the demotion count it omits today.
- `hm memory:list --demoted` lists rows with an `override_demotion` transition.

## 8. Reports (read-only)

- `hm doctor` check `import.drift`: per imported source, how many active rows have lost their bullet (a source file
  that is gone counts all its rows) and how many bullets are new, with the `hm import --sync` command. For an
  auto-memory directory only `feedback` notes are counted unless project rows were imported from it. Nothing is
  changed.
- `hm memory:list --graduation`: active automatic `pitfall` rows older than 30 days with a path scope and at least
  10 fires: candidates for a test or a review rule. (`architecture_constraint` rows never fire: they have no tool
  trigger.)

## 9. Not in v0, with reasons

- **Noise detection for prompt injection** (draft item 6): needs a record of what was injected, and "not acted on"
  is not observable for a decision or a convention.
- **Contradiction by meaning**, and **stale bullets that are still in the source**: both need a model call on
  candidate pairs. `full` has a daily extraction budget; a judge belongs in a later release.
- **Imports that contradict an automatic row**: import facts cannot name a row to replace.
- **`hm tune`, a weekly digest**: they would be a queue.
- **Automatic scope narrowing**: changing a scope changes identity keys, and the evidence for a narrower scope is thin.
- **Demotion proposals for human rows**: proposals are not read under `full`.
- **Independent evidence for activation and for rows born at `soft_deny`** (§3): changes how fast everything is
  learned; needs numbers first. A new row for the same mistake can therefore still be born blocking.
- **Unscoped rows from "remember" and from tool-less corrections**: the user asked for them in so many words.
- **Automatic re-sync of unconfirmed imports**: it would let the automatic path stale human rows.

## 10. Approaches considered

- **A. Rules where the data already is, visible in `hm status` (chosen).** No person in the loop, no new surface,
  each rule is a small change to a step that already exists.
- **B. The draft: detectors, weekly top-5 digest, `hm tune --apply`.** The detectors are sound; the delivery is a
  review queue under a different name.
- **C. An external script over `hm ... --json`.** Needs provenance and fired outcomes that the CLI does not export,
  and every user would rebuild it.
- **D. A model-based judge for contradiction and drift.** The only way to catch the hard cases of items 2 and 3;
  costs tokens per pair and needs its own precision work.

## 11. Files and ownership

| Area | Files |
|---|---|
| Fired items, call hash and outcomes | `src/core/ledger-types.ts`, `src/dream/ledger.ts` (line serializer), `src/activation/before-tool.ts`, `src/adapters/hook-core.ts`, `src/dream/episode.ts`, `src/core/episode-types.ts` |
| Demotion and hold | `src/dream/consolidate.ts`, `src/promotion/escalation.ts`, `src/promotion/revalidate.ts`, `src/core/config.ts` |
| Evidence span | `src/db/repositories/provenance.ts`, `src/promotion/escalation.ts` |
| Imports | `src/activation/before-tool.ts`, `src/dream/reconcile.ts` (triggers at birth) |
| Explicit request | `src/dream/worker.ts` (rows shown to the extractor), `src/dream/reconcile.ts`, `src/core/remember.ts`, `src/promotion/replacement.ts` |
| Install | `src/cli/commands/install.ts`, `src/cli/commands/doctor.ts` |
| Status and lists | `src/dream/worker.ts`, `src/cli/commands/status.ts`, `src/cli/commands/memory-list.ts`, `src/memory/repository.ts` |
| Tests | unit per rule; replay scenarios for §1, §2 and §5; replay scenario s04 changes (its "Edit, then the same push again" case becomes an override) |

## 12. Invariants kept

- The automatic path changes automatic rows only. For imports it changes delivery and birth, never a stored row.
  §5 supersedes an automatic row on the user's explicit request.
- `deny` and `confirm` stay human-only. Nothing in tune raises enforcement.
- Hooks never open SQLite and spend no model tokens; the hook-side changes are two more fields on ledger lines (one
  of them a hash) and one more condition in the cooldown.
- No schema migration; older ledger lines, older episodes and older snapshots keep working.

## 13. Verification

- Unit tests per rule, with the draft's case as a fixture built at test time (47 fires, 28 overrides, evidence 5):
  demoted, held, and not re-escalated by a new session inside the hold; a second demotion ends escalation.
- Outcomes: a corrected command after a block is a heed; a different edit of the same file is a heed; the unchanged
  call is an override, also with another tool call in between and also when the command is longer than 120
  characters; a `confirm` rule on top of a `soft_deny` rule credits nothing to the latter; a subagent's block is
  counted against that subagent's lines.
- Replay scenarios: per-item attribution with two rules on one line; a remember turn with no tool call that
  replaces a path-scoped automatic rule; a remember turn whose fact names an unrelated row, which stays live.
- Existing gates: replay (with s04 updated), latency, `package:verify`.
- Not verifiable on the dump: every threshold in §2 and the effect of §4. The first real numbers come from
  `hm status` on the work machine after the upgrade.

## 14. Review calls

A fresh builder read and two code checks reviewed the first draft, and one more code check reviewed the rewritten
§1, §2, §5 and §7 (2026-12-14). What changed, and the calls made without asking:

- **"Override" was redefined** as the unchanged call run again, compared by a hash of the whole call. The draft
  matched signature keys over the whole turn; keys are folded, so a corrected command would have counted as an
  override and demoted working rules. Comparing the existing digests instead had the same flaw for file edits (the
  digest is only the path) and for long commands (cut at 120 characters).
- **Only the rule that blocked is credited**, and subagent blocks are counted. The draft credited every `soft_deny`
  item on a line, including one below a human `confirm` rule that had blocked nothing.
- **Old outcomes are not counted.** The 30-day window starts from the upgrade.
- **The polarity check was replaced** by the explicit-request rule in §5. The lexical check missed its own example
  and would have turned paraphrases into contests. The second check then added the conditions in §5 (the target was
  shown or fired, is related to the new fact, the remember limit) and the probe that shows the extractor the rows a
  request is about; without the probe the rule could not name a path-scoped rule on a prompt-only turn. §5 is the
  least certain part of this design and can be cut from rc.6 without touching the rest.
- **"4-hour blocks" became a 4-hour span** in §2 and §3: the blocks are grid cells, and two sessions two minutes
  apart can sit in different cells.
- **Fire-based TTL extension stops for a demoted row.** The draft said such a row "runs out at its normal TTL"; in
  the code it would have been renewed by every fire once the hold ended. This lets a rule that is only ever
  overridden disappear, about 30 days after its TTL.
- **§6 was narrowed** to what the database can actually add, and the leftover-default case became a warning.
- **`hm status` reads transitions** instead of a stored dream report, which would have been overwritten every 6 hours.
- **`--graduation` lists pitfalls only**, and `import.drift` counts what `--sync` would change.
- **The birth rule covers every typed import**, confirmed or not.
- **Demotions made before the upgrade are carried over** by a one-off transition, so the hold and the TTL rule
  apply to them too.
- Unverified: the conditions and the probe added to §5 after the second check have been read against the code by
  their author only. No threshold in §2 has been tried on data.
