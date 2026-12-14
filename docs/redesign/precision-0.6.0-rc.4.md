# 0.6.0-rc.4 — precision under full autonomy: fewer wrong fires, fewer wrong activations

Status: design for 0.6.0-rc.4, written 2026-12-02 after the author's 2026-12-01 review of harness-memory on the same
17-day, one-project dogfood run that motivated [rc.2](full-autonomy-0.6.0-rc.2.md) and [rc.3](full-autonomy-0.6.0-rc.3.md).
Those designs and their invariants stand. The author's decision after the review: keep `autonomy_level: full` (the
2026-11-26 "no human intervention" decision) and fix precision, instead of returning to `standard` with human
curation. This document is the precision work. It was reviewed from three sides (a builder planning from it, an
adversary checking every mechanism against the code, a dogfood-fit check against the dump) and revised; §13 lists the
calls made in that revision. Plan: `docs/redesign/precision-0.6.0-rc.4-plan.md` (written after this design is approved).

## Why

The review listed seven problems: (1) rules fire in the wrong places and too often (substring signatures such as
`proxy-web-server` and `merge_requests/`, a permission-like memory at `soft_deny`); (2) before_model picks memories
that do not match the question; (3) one piece of evidence activates a rule; (4) half of the active memories never
fired and code facts go stale; (5) the review queue only grows (445 candidates, 181 proposals); (6) overlap with
Claude Code's auto-memory (`MEMORY.md`); (7) the install manifest still says rc.1 while the package is rc.2.

The review's counts are live 2026-12-01 numbers. Every figure below comes from the author's 2026-11-27 dump (356 auto
candidates, 153 open proposals, schema v22, `installed_version` rc.1) or from the repository's own fixtures, as marked.

Two findings frame the design:

- **The machine still runs `standard`.** rc.1's `hm install` wrote `"autonomy_level": "standard"` into `config.json`
  and `hm install` was never re-run after the rc.2 upgrade; an explicit value beats rc.2's default `full`. The dump
  shows it: 126 open `activate_global` and 20 `activate_policy` proposals (never opened under `full`), zero human
  decisions, `installed_version` rc.1. Item 5 is `standard` behaviour that rc.2/rc.3 already replace: `full` opens no
  proposal, and the rc.3 sweep closes the open ones as expired. Item 3 is the `full` contract itself — a rule activates
  from one evidence episode by design (`FULL_ACTIVATION_MIN_EVIDENCE = 1`, rc.3 §1.1 counts a decision marker toward
  it) — and the author keeps that contract; rc.4 bounds it by evidence quality (§1.2, §4.1), by delivery (§1.4) and by
  the 30 / 7-day TTLs, not by a session count (§8 F). Item 7 is not minor: re-running `hm install` flips the level to
  `full`, after which the rc.3 sweep activates the candidates with `confidence ≥ 0.7` at 50 per `dream` run — 173 on
  this dump (83 architecture_constraint, 52 decision, 24 pitfall, 8 policy, 6 workflow), an upper bound since 15 of the
  38 rule candidates have no signature and need `relevant_tools`, 14 have `evidence_score 0` and need the rc.3 origin
  marker, and 6 sit in open `supersede` contests (rc.3's own figure for this dump was 154 + 17).
- **Items 1, 2 and 4 are level-independent precision gaps**, and they would be louder under `full`:
  - 184 before_tool fires over 137 episodes, all `advise`, zero overrides. The top row fired 27 times on the substring
    `proxy-web-server` (a service name; the lesson bundles an expired-token 401 and a wrong path), another 8 times on
    the substring `scenarios` (a common noun that occurs in none of the row's cited lines). The only `soft_deny` row is
    an auto pitfall the rc.1 ladder raised after two sessions (a correct "use https" lesson whose pattern is a full
    `http://host:port` URL).
  - before_model: MiniSearch runs with `prefix: true` on every term and no stop words. On the fixture corpus plus 300
    generated rows, the prompt "do we need a readme?" clears `min_score 0.35` on 123 of 308 rows (`do` → `docs`, `a`
    → `alias`/`and`/`about`), a bare "a" on 91, a 3-letter prefix on 37; Korean `어린이를 위한 메뉴 추가` hits a row about
    `어린왕자` at 0.916 (stem `어린` + prefix). On the dump's 52 active rows "do we need a readme?" clears the threshold
    on 51 and "a" on 51; 24 of the 52 carry a before_model trigger and 4 of those are repository-wide, so for a prompt
    without path tokens the budget today is filled from those 4 by function words. Raising `min_score` to 0.5 would not
    help: a single prefix hit on the summary field alone scores 0.498–0.93.
  - 48 active auto correction / failure_resolution rows (32 + 16); 21 never fired and rest on one episode. At their
    TTL each opens a 30-day `revalidate` proposal that nobody reads under `full`; the row stays `active` in every count
    until the proposal expires and stales it (hooks already suppress a TTL-expired row, so this is bookkeeping, not
    injection).
  - 39 failure → resolution episodes; 37 were resolved within 60 s of the failure. One shape is a pure retry: a loop
    fails with exit 127 (`python3`/`curl` not found in the shell), the identical loop succeeds 11 s later, and the
    extractor writes "the same loop worked on retry" as a `failure_resolution` pitfall (candidate at 0.6; at 0.7 it
    would be an active 30-day rule).

Four prescriptions of the review are not adopted, with reasons in §8: `min_score` 0.5 (no-op), embeddings as a noise
fix (the dense leg is unioned with the lexical leg and can only add hits), a two-session activation bar (no such knob;
it collides with the rc.2/rc.3 4-hour-block design and would re-park what rc.3 just freed), and bulk-rejecting the
`activate_global` backlog (a human rejection parks the target row for its remaining candidate life; the rc.3 sweep
already closes those proposals once the level is `full`).

## 0. What rc.4 changes

| § | Change | Review item | Level |
| --- | --- | --- | --- |
| 1.1 | Extractor prompt: signature token comes from the mistaken tool line or the user's correction; HTTP calls pin method + path; one lesson per fact | 1 | all |
| 1.2 | V13 `signature_evidence`: a signature that matches none of the fact's mistaken lines is dropped (deterministic) | 1 | all |
| 1.3 | `hm memory:edit <id> --signature … [--scope] [--triggers]` to narrow a stored signature | 1 | all |
| 1.4 | Advise cooldown: an auto `advise` row fires at most once per `before_tool.advise_repeat_hours` (4) per session | 1 | all |
| 2 | Permission grants are born policy / convention / advise, never pitfall or soft_deny (hook flag + relabel) | 1 | all |
| 3 | before_model lexical hygiene: stop words, prefix floors, coverage gate on query stems, per-hit debug detail, `hm memory:why --prompt` | 2 | all |
| 4.1 | Transient retry: the unchanged command succeeding right after its failure weighs 0 and is never a lesson | 3 | all |
| 4.2 | `extraction.auto_activate_types`: types the automatic path may activate (default all five; `hm install` defaults it when Claude Code auto-memory is detected) | 3, 4, 5, 6 | all (see §4.2) |
| 5.1 | Under `full`, a never-fired single-episode correction row goes stale at TTL instead of opening `revalidate` | 4 | full |
| 5.2 | `ttl.*` configuration (defaults = today's constants); reinforce uses the type-aware TTL | 4 | all |
| 6.1 | `hm doctor` / `hm status` warn when the installed version differs from the package and say what `hm install` would change | 7 | all |
| 6.2 | `hm memory:list --signature-unsupported`: stored signatures that match none of their own cited lines (report only) | 1 | all |
| 6.3 | `hm memory:list --never-fired`; stale "not yet in the tree" comments and README claims fixed | 4 | all |

Deferred, with reasons in §7: override-ratio demotion, an `injected` ledger line (`inject_count`), structured command
signatures, MEMORY.md-aware deduplication, cross-turn transient retries, `proposals:reject --kind --all`,
`proposals:expire`, `memory:list --noisy`.

## 1. Fewer wrong fires

### 1.1 Prompt rules (extractor)

`INSTRUCTIONS` in `src/dream/extract/prompt.ts` (boundary rules, today lines 203–206) gains three rules; `EXTRACTOR_VERSION`
(`src/core/extraction-types.ts`) is bumped, which invalidates the raw-output cache (`worker.ts:787`) — an accepted cost.

1. **The pattern is copied from the mistake.** "The trigger_signature pattern is a token of the tool call that was the
   mistake — the `tool_fail` line, the tool line of the turn the user corrected, or the command the user quotes in the
   correction — never a word from the summary, from the fix, or from a tool_ok line that merely mentions the thing. If
   no such token exists, omit the signature and use before_model." (Today the rule says "the token that was wrong"
   without saying where it must come from; `scenarios` was taken from the lesson text.)
2. **HTTP calls pin method and path.** "A call to an HTTP API (curl, wget, httpie, Invoke-WebRequest / Invoke-RestMethod,
   a Python or Node client run through bash) gets `pattern_kind: regex` over the command text that names the method
   and the path segment that was wrong, for example `-X PUT .*merge_requests/[0-9]+/merge` or `/issue/failure/`. The
   host, the port, the service name or a path prefix that correct calls also use is never the pattern; `substring` is
   wrong for an HTTP call unless the mistake is a literal token (a header name, a wrong query parameter)." Limits,
   stated: the regex kind matches case-sensitively on the raw command (`signature.ts:1176`), so `-X PUT` does not
   cover `-XPUT` or `--request put` — the rule asks for the form the mistaken line used; and most of the dogfood's
   GitLab traffic ran inside Python scripts and `for` loops, where the method is not on the command line at all
   (`followup-1.md`). The rule applies to inline clients; §1.2 catches the rest.
3. **One lesson per fact.** "A fact states one lesson. An expired token and a wrong path are two facts with two
   signatures, not one fact with the service name as its signature."

The rules are instructions to a model; §1.2 is the check that makes them hold.

### 1.2 V13 — signature evidence

`validateFact` (`src/dream/extract/validate.ts`) gains a step after V12 and V14 (§4.1) and before `normalizedScope` /
`semanticKey` are computed (today `validate.ts:509-510`). It applies to `create` and `propose_supersede` facts that end
with a compiled signature (V12's scope: `reinforce` and `propose_stale` never use the fact's signature), except facts
that cite an explicit remember request (`citesRememberPrompt` — the user's own rule, the V3 precedent at `validate.ts:468-473`;
replay s13 remembers `git commit` without the command appearing in any line) and facts of an import episode
(`mode.kind === "import"`: the imported bullet is the only evidence there and V4 already demands the pattern quoted in it,
`validate.ts:273`). V13 runs after V12 and after V14 (§4.1): a transient non-lesson is rejected before its signature is judged.

```
V13: the signature must match at least one element of the fact's evidence set:
  (a) every tool_fail line of the episode (precisionLines — dropped lines included) whose tool the signature's
      tool glob covers;
  (b) in union mode (a correction_for episode), every tool line of the corrected turn (contextLines);
  (c) outside union mode, every cited tool_ok line that resolved nothing (resolution_of null): the silent mistake
      the fact describes, exactly what signaturePrecision rule 1 already exempts (validate.ts:359);
  (d) when the episode carries flags.correction or flags.remember and the fact cites the prompt line: the prompt text, tested with the
      existing text-citation rule patternCited() / textCitesCommand() (validate.ts:240-266, the V4 rule for
      toolless episodes) for command targets, and with extractScopeRefs(prompt_text) for path targets.
  (a)–(c) are first filtered by the signature's tool glob (`toolGlobMatches`, in `collectSignatureEvidence` — the same check
  the hook makes before it calls the matcher, before-tool.ts:140), then matched with matchSignature() — the hook's own
  matcher — over input_digest for target command / any / url and over each scope_ref for target path (amended at
  implementation). Pass when any element matches.
```

When nothing matches, V13 follows V10's sequence: relabel `signature_unsupported`; a before_tool-only fact is rejected
with the new code `signature_unsupported` (`REJECTION_CODES`); otherwise the signature is dropped, V11 reachability is
re-evaluated for the signature-less fact and `checkScope` runs again without it (a repository-wide scope without a
signature is then rejected for pitfall / policy as today). The precision judgement runs on the signature the fact
ends with, unchanged.

Consequences, stated plainly: a signature can no longer be a word that appears only in the lesson text or only in the
fix. A pattern that matches the mistaken line but is broader than the mistake (`proxy-web-server` in a failing curl
line) still passes V13 — precision stays `noun` or `mistake_exact` as `signaturePrecision` judges it, and §1.4 limits
how often such a row speaks. A regex of §1.1 passes V13 only if it matches the actual failing command, so a
"generalised" id (`[0-9]+`) is accepted exactly when the real id was there. V12 is unchanged and still runs first. The
two halves of §1 agree: the prompt tells the extractor to omit the signature when no token exists (the fact then
arrives before_model-only and passes), and V13 rejects only a fact that claimed a signature its evidence does not
support.

The corrected turn's tool lines are rendered to the extractor by the stop hook at `CONTEXT_FIELD_CHARS = 200`
(`src/dream/episode.ts:23`, stored in `episodes.context_ref`); they move to the ledger's digest length (500) so the
model sees the text V13 checks. `tool_fail` and resolving `tool_ok` lines already render at 500. Queue files and
`context_ref` grow accordingly — accepted.

Existing rows are not re-validated by the worker; §6.2 lists them and §1.3 is the path for a stored signature.

Tests V13 must keep green (verified by the review as passing under this definition): replay s01, s03, s09, s10, s11,
s13; `test/reconcile-replay.test.ts` (a) and the ladder arc; `test/worker-precision.test.ts` V1 (a cited, non-resolving
`git push upstream main`); `test/reconcile-neighbour.test.ts:544`; the vacuous `mistake_exact` case of
`test/extract-validate.test.ts:479-488` (it cites the `npm test` failure — leg (a)). Its prompt-only sibling (`:713-715`) cannot
stay as it is: its prompt quotes nothing and no tool line exists, so the pin is rewritten with a prompt that quotes the command
(the subject — precision `mistake_exact` when nothing hits — is unchanged), and a handful of rc.2/rc.3 fixtures whose claims named
commands their episodes never ran get a failing line of their own command (the plan lists them). New pins: a lesson-text-only
pattern (`scenarios`) is dropped; an HTTP regex that
matches the failing curl line passes and one that does not is dropped; a V13 drop on a before_tool-only fact rejects
with `signature_unsupported`.

### 1.3 `hm memory:edit`

New command `hm memory:edit <id> --signature <spec> [--scope <glob>] [--triggers <a,b>]` (`src/cli/commands/memory-edit.ts`,
registered in `src/cli/registry.ts` under the memory group). `<spec>` is `hm memory:add`'s `[!]tool:target:kind:pattern`
form parsed by `parseSignatureSpec` and compiled by `compileSignature`; V10 specificity and V5 safety apply. The edit
runs in one `writeDb` session: `MemoryRepository.setScope` (signature, key, activation class), `needs_scope` cleared,
`signature_precision` and `side_effect` set to null (they described the old signature; `memory:show` must not print a
stale verdict), and — following §7.1 of the v0.6 spec and the `hm memory:enforce` precedent — `authority` set to `human`
(`setAuthority` clears the TTL). The row therefore leaves TTL expiry, the ladder, the override downgrade and §5.1: a
narrowed rule is the human's rule. The command prints the signature before and after, the authority change, and a
`hm memory:why --tool …` hint. A twin collision (`DuplicateMemoryContentError`) is a CLI error naming the twin.
Only an `active` row can be edited: a `candidate` is refused with the hint `hm memory:promote <id>`, a `stale` row with
`hm memory:restore <id>`, a `superseded` / `rejected` row is refused outright (exit 1, the status named) — the postcondition (a
human rule outside TTL expiry and §5.1) only makes sense for a live rule. `relevant_tools` is kept when it already covers the new
signature's tool and replaced by the tool's families otherwise, so the row is not suppressed `tool_mismatch` before the signature
is consulted. An unknown id is the shared `no memory with id <id>` error.

`spec-v0.6.md:525` ("memory:edit is deliberately absent") is revised: the automatic path still never edits text; a
human narrowing a trigger is the one edit the spec allows. `fix_signature` proposals stay as they are (prose, not
acceptable) — under `full` no proposal is read, and `memory:edit` is the direct path.

### 1.4 Advise cooldown

New key `before_tool.advise_repeat_hours` (default 4 — the length of a support-session block; 0 disables). In
`decideBeforeTool` (`src/activation/before-tool.ts`), an **auto** row at **`advise`** whose id appears on a `fired` line
of the session's ledger within the window is suppressed with the new kind `recently_fired` (detail: last fire time).
`deriveTailState` (`src/dream/ledger.ts`) gains `recentFires: Map<memoryId, lastTs>` holding every memory id of every
`fired` line in the tail with the line's `ts` (not only the open turn, and regardless of the line's `enforcement`,
which records the call's effective level, not the row's); the row's own `authority` and `enforcement` decide in
`decideBeforeTool`. The tail read stays `LEDGER_LIMITS.tail_read_bytes` (256 KiB), so in a busy session the window is
bounded by what the tail holds — the row fires again, never less than today's behaviour. Nothing is appended for a
suppressed repeat: `fire_count`, `last_fired_at` and the TTL extension come from the first fire in each window.
`TailState` consumers (`test/activation-hooks.test.ts`, `test/policy-engine-snapshot.test.ts`, `memory-why.ts`
`tailStateFor`) gain the field.

Not cooled: `soft_deny` / `confirm` / `deny` rows (they block), human rows (a human asked for them), manual policy rules
(no memory row behind them). A derived policy rule re-delivers its memory row through the rule path (`before-tool.ts` step 7,
`ruleItem`); when that row was cooled in the same call the rule is withheld with the same kind — otherwise the cooldown would be
a no-op for every auto `advise` policy with a signature. A `fired` `ts` that does not parse never cools. hooks.log counts the
suppression (`suppressed=`) and the debug detail names the kind.

Replay s06 (cross-session learning) fires the same two auto `advise` rows in five turns of one replay session; it pins
`before_tool.advise_repeat_hours: 0` in its scenario config (its subject is cross-session delivery, not repetition). A
new hook-core case pins `recently_fired`: no fired line, `fire_count` unchanged, the row delivered again once the window
has passed.

Measured on the dump (fires folded to episodes, sliding window, the one human row excluded as the rule excludes it):
184 fires → 113 with a 4-hour window (−39 %), 99 at 12 h, 93 at 24 h, 72 at 72 h; the 27-fire row drops to 15, the
19-fire scoped row to 6. The marginal gain beyond 4 h is small because the fires are spread over days, so the default
stays at the block length. These are upper bounds: the dogfood's 17-day resumed session holds 662 episodes and its
ledger is far beyond 256 KiB, so the live window there is what the tail holds; the live effect is read on the author's machine after the
install (§12 step 6) — the plan's dogfood step has only the dump.

## 2. Permission grants

A grant ("you can use the admin token for GitLab", "그 토큰 써도 돼") must never become a pitfall at `soft_deny`. Today
nothing in the types, cues or enforcement knows polarity; a grant stated as a correction ("아니, 써도 돼") carries the
correction flag, the extractor may write it as a pitfall with a signature and `knowledge_kind: correction`, which is
born `advise` and ladder-eligible — two sessions later it blocks the thing that was allowed.

Mechanism, all at birth:

- `detectPermissionGrant(text)` in `src/core/signals.ts` — a regex lexicon of grant *verb forms* with a same-sentence
  negation guard. English: `is|are|'s (allowed|permitted|fine|ok|okay) to`, `(you|we) (may|can) use`, `ok to`,
  `go ahead and`, `feel free to`; Korean: `써도 (돼|됨|된다|됩니다|괜찮)`, `해도 (돼|됨|된다|됩니다|괜찮)`,
  `사용해도 (돼|됨|된다|됩니다|괜찮)` (the suffix is required, so `사용해도 안 돼` is no cue), `허락(해|했|함|됨)`,
  `허용(해|했|함|됨)`. The bare adjective `allowed` does not count (the dump has four decision / architecture rows about
  "allowed values" and allow-lists; a prompt about them must not flag the turn). A sentence that also carries
  `not|never|isn't|aren't|don't|without|no longer` before the cue, or Korean `않`, a standalone `안`,
  `없이|금지|불가|말 것|지 마`, is not a grant; a sentence that ends with `?` is a question, not a grant; `말고` ("instead
  of") is a correction cue, not a negation, so "X 말고 Y 써도 돼" is a grant. The stop hook sets `flags.grant = 1` from the
  prompt text in `buildEpisodeDescriptor` (`src/dream/episode.ts`), like the other flags; `EpisodeFlags.grant?: 1` is
  optional so stored queue files stay valid. A turn whose only signal is the grant has no evidence weight (`no_signal`)
  and is never extracted — the flag matters only when the episode yields facts for other reasons. (Lexicon amended at
  implementation, final review: the English negations gain `nobody|no one|none`; a sentence ends at `!` / `?`, at a `.`
  followed by whitespace or the end of the text, or at a newline, so `ops.team` / `v1.2` do not split it while
  "써도 돼?ㅋㅋ" stays a question; an English negation vetoes only the cue's own clause — the text before the cue is judged
  from the last `,` / `;` / `—` / `–` on, so "Don't worry, you can use the admin token" is a grant, except that a clause
  made only of negation words extends into the next one, so "Never, ever go ahead and merge it" stays a prohibition —
  while the Korean negations keep the whole sentence prefix as their window ("쓰지 마, 써도 된다고 누가 그래" stays a
  prohibition); `-지 마` (with `세요` / `라` / `요` / `십시오` / `시오` / `시고`) needs a non-Hangul follower and `불가` is a
  negation unless `피` follows (`이미지마다`, `불가피하게` are ordinary words; `쓰지 마십시오`, `불가능` and the `불가하다`
  conjugations `불가합니다` / `불가하여` / `불가함` stay negations) and `금지` stays bare because
  `금지된` / `금지라` are still the prohibition; the bare `ok(ay) to` cue is skipped after `looks|seems|sounds|feels` ("looks
  ok to me" is a review idiom); and `normalizeFact`'s prohibition-cue list below gains
  `cannot|can't|should not|shouldn't|won't|nobody|no one|not (allowed|permitted|ok|okay|fine)` while `stop` counts only as
  the verb form `stop (using|running|calling|doing|pushing)`, so "the Stop hook" does not keep a grant fact a pitfall.)
- `normalizeFact` (`src/dream/reconcile.ts`), after `kind_without_signal` and before `policy_to_pitfall`: when the
  episode has `flags.grant`, every `pitfall` or `policy` fact whose own summary + details carry no prohibition cue
  (`never|do not|don't|must not|avoid|stop|하지 마|금지|말 것|않도록|안 된다`; amended at implementation: the Korean cue is
  the `-지 마` ending — a superset of `하지 마`, so `쓰지 마` counts, while `이미지마다` is excluded) is marked `grant`: a pitfall becomes
  `policy`, the kind becomes `convention`, the relabel `permission_grant` is recorded. A fact that states a prohibition
  in the same episode ("… 대신 prod에는 쓰지 마") keeps its type and kind.
- `enforcementDefault` (`src/promotion/authority.ts`) returns `advise` for a `grant` fact before rule 1 (the silent-write
  rule covers `policy`, so the type change alone is not enough). `rememberEnforcement` (`src/promotion/remember.ts`)
  returns `advise` for a `grant` fact as well — a remembered grant with a signature is a `policy` with signature, which
  today would be born `confirm` (`hard_policy`) with `policy_subtype: hard` (`reconcile.ts:877`); for a grant the
  subtype stays null (what extraction writes today) and `adoptRememberTwin` (`reconcile.ts:962`, the remember path
  for a claim that already exists) receives the same `grant` flag so a remembered grant never sets `confirm` /
  `soft_deny` on its twin. This narrows the rc.1 remember table for grants only, at birth only; no stored human row is
  touched (migration 024's precedent).
- The ladder cannot reach a grant row (it needs type pitfall and a correction kind); the silent-write rule cannot either
  (convention kind). No new column: the decision is made before the row exists and leaves its trace in the relabel.
- Prompt rule (§1.1 list): "A permission or allowance is a `policy` with `knowledge_kind: convention`, never a pitfall."

The dump holds no grant-shaped pitfall row (the review's example post-dates it); the behaviour is pinned by fixtures in
both languages, including the negated forms and a mixed grant + prohibition turn (replay s16).

## 3. Recall precision (before_model)

All changes are query-side options of the shared MiniSearch configuration (`lexicalSnapshotOptions().searchOptions`,
`src/activation/lexical-snapshot.ts`, and the same on `lexicalDefaultOptions()` for unstamped files): posting lists and
`lexical.v1.json` stay valid, no tokenizer stamp bump, no rebuild. The recall index (`src/activation/recall.ts`) already
has the first two and is the model.

1. **Stop words.** `processTerm` on the query drops Latin terms shorter than 2 characters (Hangul terms of any length
   stay: `앱`, `집` are content words) and members of a built-in set. `RECALL_STOP_WORDS` is split: its English function
   words move to `lexical-snapshot.ts` and are shared by both indexes; the recall renderer's vocabulary (`failed`,
   `tools`, `import`, …) stays recall-only, since "why did the import fail?" names content for the memory index. Korean
   function words and request fillers join the shared set (`그`, `이`, `저`, `것`, `수`, `등`, `및`, `또는`, `그리고`,
   `하지만`, `좀`, `다시`, `지금`, `뭐`, `어떻게`, `왜`, `언제`, `어디`, `해줘`, `해주세요`, `주세요`, `있다`, `없다`, `하다`,
   `되다`); the set is tested against stems and original forms alike (amended at implementation, final review: the
   query-side `processTerm` tests the set against the term's particle-stripped stem as well, so `지금은` / `다시는` / `지금도`
   go with `지금` / `다시` on both sides of the coverage gate; and the common inflected forms of the one-syllable function
   words, which the stripper never reduces, are listed as they occur — `것을 것이 것은 것도 것과 것에 것만`, `수가 수는
   수를` (not `수도`, which is the content noun — capital city, water supply — at least as often as `수 + 도`), `등을 등의
   등은 등이 등과 등에`, `저는 저도 저의 저를 저희 제가 제`, `이는 이가 이를 이도`, `그는 그가 그를 그도 그의`).
   Particle stripping is unchanged.
2. **Prefix floors.** `prefix` becomes a predicate: Latin terms expand only at ≥ 4 characters
   (`LEXICAL_PREFIX_MIN_CHARS`), Hangul terms only at ≥ 3 syllables (`LEXICAL_PREFIX_MIN_HANGUL`). Exact matches still
   count at any length, so `git`, `npm`, `env`, `메뉴`, `서버` keep matching; `do → docs`, `pub → publish`, `어린 →
   어린왕자`, `고양 → 고양시` stop.
3. **Coverage gate on query stems.** `LexicalHit` carries MiniSearch's `queryTerms` (the query terms that matched) and
   `match` (index term → fields); `terms` is not used — it lists the prefix-expanded index terms, so one query word
   would count as several. Content terms are the distinct stems of the prompt after step 1 (the tokenizer emits stem +
   original for inflected Korean words; both fold onto the stem). With `before_model.min_term_matches` (default 2; 0
   disables the gate):
   - a prompt of ≥ 3 content stems keeps a hit only if ≥ 2 distinct query stems matched or any matched term hit the
     `aliases` field (an alias is a deliberate recall hook; the Korean-alias fixture `test/hook-core.test.ts:573-588`
     depends on it); in the k ≥ 3 regime the gate requires min(`min_term_matches`, k) matched stems, so a raised
     setting means "at least N of the prompt's terms" and never more terms than the prompt has (amended at
     implementation);
   - a prompt of 1–2 content stems keeps a hit only if the single match is exact (the query term itself is an index
     term of the row, not a prefix expansion) or an alias hit; for k = 2 a row whose one term matches exactly and the
     other by prefix is kept (one exact match suffices; amended at implementation).
   New suppression kind `low_coverage`. `before_model.min_score` stays 0.35.
4. **Debug detail.** `result.detail` of the prompt hook (`src/adapters/hook-core.ts`) gains `activated: [{id, source,
   score, lexical_raw, lexical_norm, query_terms}]` and the top three `near_misses` below the gates; the summary line of
   hooks.log is unchanged (`parseHookLogLine` keeps working). README.md:450 is corrected (the debug line carries no
   ids today).
5. **`hm memory:why --prompt "<text>"`** (`src/cli/commands/memory-why.ts`): runs `activateBeforeModel` offline over the
   snapshot files (`readActiveSnapshot` with `checkStale: false`, `readLexicalSnapshot`, `readRecallSnapshot`, dense
   null; when `active.v1.json` or `lexical.v1.json` is missing or unreadable the same data is built from the database and
   the report says so, as `--tool` does today) and prints the injected items with source, score and matched query terms, every suppression by kind with ids
   for `retrieval_miss` / `low_coverage` / `scope_mismatch`, the path tokens extracted from the prompt, and a staleness
   note when the snapshot predates the database. `--tool` and `--prompt` are mutually exclusive; `--json` as today.

Measured on the dump's 52 active rows with these gates (`scratchpad/rc4/lexical-revised.mjs`; "today" = rows ≥ 0.35
as built, "after" = rows kept; in parentheses the subset carrying a before_model trigger): "do we need a readme?" 51 → 2
(24 → 1), "a" 51 → 0, "need to ship the package" 48 → 0 (`need` → `needs` was a lone prefix hit), "what is the best way
to do this in the repo" 52 → 3 (24 → 2), "why did the build fail yesterday" 44 → 7 (21 → 3), "write a unit test for the
patch service" 52 → 27 (24 → 17 — genuine multi-term hits in a project about patches), "pnpm test" 13 → 12 (exact `test`
hits). Korean prompts are unchanged (0 → 0: the summaries are English, so Korean recall is an alias problem, not a false
positive problem). On the fixture corpus the Korean false hits above disappear and the alias fixture still hits.

Tests: pins for the prompts above on the fixture corpus, the Korean cases, `lexicalDefaultOptions` parity, and a
prompt-path latency measurement in `test/hook-latency.test.ts` gated under its own budget
(`HM_PROMPT_LATENCY_BUDGET_MS`, default 40 ms locally; CI sets its own) — the prompt hook loads MiniSearch and the index
on every call and never shares the pre-tool budget.

## 4. Fewer wrong activations

### 4.1 Transient retries

In `buildEpisodeDescriptor` (`src/dream/episode.ts`), when a `tool_ok` line resolves a failure entry, the entry is marked
`transient: true` when both hold: the two lines' `input_digest` are identical after trimming and collapsing whitespace
(literal equality for every tool — `canonicalizeCommand` is not used, because it folds `npm test` and `pnpm test` to the
same `pm test` and would call a manager switch a retry; amended at implementation: literal digest equality for every tool
whose digest is the call — bash command, fetch url, mcp / task / other JSON input — while path-digest tools (edit, write,
read, glob, grep: the digest is the file, so a second Edit of the same file is a changed call by construction) are never
transient), neither digest is clipped at the ledger cap (500 chars: a
clipped command is never judged identical), and no `tool_ok` / `tool_fail` line lies between `failed_seq` and the
resolving line (amended at implementation: a sub-agent's tool line counts as lying between, although sub-agent lines are
not part of the main-agent descriptor). `prompt`, `assistant` and `fired` lines may lie between: "try again" is still a retry, and the PreToolUse
hook writes its `fired` line before the retried command runs, so a rule advising on the retry must not undo the rule.
`FailureSignatureEntry.transient?: true` and `EpisodeFlags.transient_retry?: 1` are optional (queue-file compatible).
`computeEvidenceWeight` credits a transient entry **0** (neither the 2 of a resolution nor the 1 of an open failure:
nothing was learned), so a turn whose only signal is a transient pair is `no_signal` and is never sent to the extractor.
The prompt renderer marks a transient resolving line `(transient retry: same command, nothing changed between)`. A new
validator rejection `transient_retry` drops a `create` / `propose_supersede` fact of kind `failure_resolution` (or type
`pitfall`) whose cited failure evidence — `tool_fail` lines, and `tool_ok` lines whose `resolution_of` names a transient
entry — is all transient, when the episode was extracted for other signals (amended at implementation: a
`failure_resolution` fact that cites no failure line — no `tool_fail` and no resolving `tool_ok`; an unrelated `tool_ok`
cannot make it about anything but the failures — is rejected the same way when every failure entry of the episode is
transient, since it can describe nothing else; the same fact as a `correction` is left alone).

Scope: pairs inside one segment. Cross-turn pairs (`pendingFailures` across turns) keep today's weight; they are rare and
the resolving turn usually holds other work. Replay s02 (`npm` → `pnpm`, an `ls` between) and s08 (six different
fail → fix commands) are unaffected; `test/episode.test.ts:178-190` (`npm test` fails, the identical `npm test` succeeds,
then fails again: weight 3 today) becomes 1 and is the pinned transient case; the `heavy` cap case (`npm` → `pnpm` pairs)
is unaffected because the managers differ.

### 4.2 Type allow-list

New key `extraction.auto_activate_types: MemoryType[]`, default all five (`pitfall`, `workflow`, `policy`,
`architecture_constraint`, `decision`); `mergeConfig` gains `pickEnumList`: unknown names are dropped, an empty list is
allowed and means nothing auto-activates, and an override that reduces to nothing but unknown names falls back to the
default (a typo must not switch rc.2's core promise off silently; `hm doctor` notes an effective empty list — and, amended at
implementation, warns when the file's list names unknown types: the dropped names and the effective list for a partial
typo, "the default (all five) is in effect" for a list of only unknown names, since both quiet failure modes are typos).
`DecideTierInput.allowedTypes` is optional (default all five, so existing tests build the input unchanged) and is checked
in `decideTier` right after the replacement check, under every level: a disabled type returns
`candidate(reason: "type_disabled")`, so under `standard` / `shadow` / `off` no `activate_policy` / `activate_global`
proposal is opened for it either and `shadow` writes no `auto_activation_shadow` audit row for it (a disabled type is
disabled, not parked for review). `tierInputFor` (`src/dream/reconcile.ts`) and `sweepTierInput`
(`src/dream/consolidate.ts`, which now receives the config) pass the list; the sweep follows through `passesTier`.
`decideProposal`'s `auto_rule` supersede branch (`src/promotion/proposals.ts:329-353`, the two-session rule that
bypasses `decideTier`) applies the same check with the `human_row` precedent: the target is superseded as before, a
replacement of a disabled type stays `candidate(type_disabled)` — for a disabled type an active row of that type is not
wanted, so the contradicted target leaving is the intended state. `AutoDemotionInput` and `ApplySupersedeInput` carry the
list the same way; the CLI accept paths (`hm proposals:accept`, `hm review`) decide as `human` and never reach the check, so
they pass none.

Extraction itself is unchanged: facts of a disabled type are still stored as candidates (visible in
`hm memory:list --status candidate`, promotable by `hm memory:promote`) and expire after `retention.candidate_days`;
a candidate rejected by that expiry counts as a recent reject for 30 days (`reconcile.ts:788-803`), which bounds how
often the same disabled-type claim is re-created. Decision-only episodes (`decision_only_per_day`) are still extracted
— rc.3 GAP A showed rule rows come out of them too — an accepted cost. Human rows are never affected. **The daily caps
keep the rc.2/rc.3 invariant: sweep activations consume neither cap** (`countAutoActivationsSince` excludes
`full_sweep`); the review asked for the sweep to honour `max_auto_knowledge_activations_per_day`, but a cap throttles
while the list decides, and reversing a documented invariant for a throttle is not worth it. rc.3 §3's "No new
configuration key" is a scope statement of rc.3 and is superseded here.

Recommended where Claude Code's auto-memory is on (the review's items 4 and 6): `["pitfall", "policy", "workflow"]` —
harness-memory keeps the enforcing and procedural rows, auto-memory keeps the decisions and architecture notes the user
already reads in `MEMORY.md`. `hm install --host claude` writes this list into `config.json` when no config file exists yet or the existing file lacks
the key, and the project's auto-memory index exists (`memory/MEMORY.md` itself, not merely the directory, under the host's
project directory, resolved the way `hm import --from auto-memory` resolves it — a read-only look under `~/.claude`), prints
it on the config line, and never overrides an explicit value; the default stays all five for everyone else (a fresh install
without auto-memory writes the full default like every other key — an explicit value from then on). Under the recommended list the four
contests rc.3 resolved on this dump (decision / architecture replacements) stay open and both rows expire — consistent
with the list's intent.

## 5. Lifecycle

### 5.1 Never-fired single-episode rows under `full`

`ttlExpiry` (`src/dream/consolidate.ts`) reads the level for the first time: under `full`, an auto `correction` /
`failure_resolution` row with `fire_count = 0` and `evidence_count ≤ 1` goes `stale` at TTL with actor `expiry`, reason
`ttl_expired (never fired, single episode)` and `status_reason: ttl_expired` — so a later reinforce can still revive it
(`transitions.ts:64`) — instead of opening a 30-day `revalidate` proposal. Every other row keeps the grace; `standard`,
`shadow` and `off` are unchanged (the proposal is review-visible there). `evidence_count` is the episode counter the TTL
ladder already keys on (`validation_count = evidence_count − 1`); `distinct_session_count` gates enforcement, not TTL.
For a row delivered by before_model / session_start only (no before_tool trigger) the `fire_count` half is always true,
so the gate reduces to "one episode" — intended: such a row has no second signal to wait for. This is bookkeeping, not
injection: every hook already suppresses a TTL-expired row, so the change is that `hm status` counts the row as stale
after 30 days instead of 60 and no unread proposal is opened. A `revalidate` proposal already open when the level flips
(rows whose TTL passed under `standard`) runs to its own expiry and stales the row then. `hm memory:list --never-fired`
(§6.3) deliberately shows a different set — rows with a before_tool trigger that never fired — and the README says so.
A `DreamReport` counter (`staledUnused`) is rendered by `hm dream`; the reason text is checked against
`memory-history.ts`'s label logic. On the dump: 21 of the 48 active correction / failure rows take this path at their
TTL (between 2026-12-10 and 2026-12-25). `test/consolidate.test.ts:71-99` (fire 0, evidence 0, default `full`) is split
into the revalidate case and the direct-stale case; replay s09 stays green because its row fired.

### 5.2 Configurable TTL

New top-level block `ttl: { knowledge_days: 30, correction_days: 30, convention_days: 7, task_days: 7,
fire_extension_days: 14, max_days: 90 }` (`pickNumber`, minimum 1; `max_days` clamped to ≥ every base).
`convention_days` is also the base of the reinforce doubling ladder (`min(max_days, convention_days · 2^v)`): today one
constant (`TTL_BASE_DAYS = 7`) serves both roles, so one key keeps it that way. The constants in
`src/promotion/authority.ts` (`KNOWLEDGE_TTL_DAYS`, `TASK_TTL_DAYS`, `baseTtlDays`) and `src/promotion/revalidate.ts`
(`TTL_BASE_DAYS`, `TTL_MAX_DAYS`, `CORRECTION_TTL_DAYS`, `FIRE_TTL_EXTENSION_DAYS`, `TASK_HORIZON_TTL_DAYS`) remain as the
defaults and are threaded as one `TtlConfig` through `DecideTierInput` (`tierInputFor`, `sweepTierInput`),
`DecideProposalInput`, `AutoDemotionInput`, `ApplySupersedeInput`, `RevalidateOptions` and `ExtendTtlOnFireOptions`; the
CLI accept paths (`src/cli/commands/proposals.ts:131,143`, `review.ts:91`) pass `ctx.config`. The parameter is required so
no caller silently falls back. One semantic change rides along: `computeRevalidation` uses the type-aware
`tierTtlDays(kind, horizon, type)` where it used `baseTtlDays(kind)` (its `Pick` gains `type`), so a reinforced decision /
architecture_constraint row is extended to at least `knowledge_days` from the reinforce (today a 30-day knowledge row
reinforced on day 10 gets `max(T+30, T+24)` — nothing — and stales on day 30; rc.3 already aligned the supersede path).
Replay s09 / s11 and `test/promotion-revalidate.test.ts` are unaffected by that change (verified). Human rows keep no TTL.
Existing rows keep their stored `ttl_expires_at`.

## 6. Operability

### 6.1 Version mismatch

A new `hm doctor` check `install.version` compares `manifest.version` and `meta.installed_version` with the running
package version using a new prerelease-aware `compareSemver` (`src/cli/lib/version.ts`, replacing the unexported helper
in `install.ts`; `compareVersions` in `settings.ts` is digit-only and sorts `0.6.0` before `0.6.0-rc.2`). When the
installed version is older: `warn` — "installed 0.6.0-rc.1, running 0.6.0-rc.4: run `hm install --host <host>`" —
followed by what the re-run would change, computed from the same functions install uses: `autonomy_level standard →
full` (via `autonomyLevelMigration` when the manifest is pre-rc.2 and the config says `standard`), the §4.2 default when
auto-memory is detected and the key is absent, pending schema migrations (`db.migrationNeeded`), hook registration
differences (`compareRegistration`). When the installed version is newer (a downgraded package): `warn` with distinct
text — "installed 0.6.0-rc.5, running 0.6.0-rc.4: the recorded hooks and schema are ahead of this build". No warning for
version `unknown` (no manifest, or a database created without `hm install`, which has no `installed_version`), or for
equal versions; amended at implementation: "unknown" means both the database `installed_version` and the manifest
version are absent — doctor and status compare `installedVersion ?? manifest.version`. `hm status` appends ` | upgrade: run hm install` to its line when the installed version is older and
exposes `version: {running, manifest, installed}` in `--json`; its exit code is unchanged.

### 6.2 Signature audit

`hm memory:list --signature-unsupported` lists live rows with a signature whose pattern matches none of the row's own
cited lines: `memory_provenance.excerpt` keeps `oneLine(renderEventLine(line), 500)` for every cited line
(`reconcile.ts:676-680`), so the V13 question can be asked of stored rows after the ledger is gone. The check runs
CLI-side with V13's own predicate (`signatureSupported`, §1.2) over evidence rebuilt from the row's `origin` / `reinforce`
excerpts: `tool_fail` / `tool_ok` excerpts become tool lines (the rendered prefix and the ` → output` tail stripped, the tool
and shell dialect taken from the header), a `[prompt]` excerpt is the prompt leg with its recorded `correction=` / `remember=`
flags; `[fired]`, `[marker]` and `[assistant]` excerpts are not evidence. Rows without a signature, or with a negated or no longer
compiling one, are outside the audit (nothing to judge: neither listed nor counted); rows with a judgeable signature but no
evidence excerpt (manual `memory:add` rows) are skipped and counted (`skipped N rows without an evidence excerpt`; JSON
`skipped_without_evidence`). It is report-only and lossy by construction — the 500-character clip hides the
tail of long commands (amended at implementation: a cited non-resolving `tool_ok` is stored as the renderer's summarized
line, so its command is judged at 240 characters — `SUMMARY_LINE_CHARS`, prompt.ts — inside the 500-character excerpt;
failure and resolving lines keep 500): on the dump 17 of 106 live signatures match none of their excerpts, `scenarios` among them, but
so do two never-touched active rows with 14 and 12 fires. The drop stays a human decision (`hm memory:edit` /
`hm memory:demote`); the listing makes it a two-minute review instead of guesswork.

### 6.3 Visibility and cleanup

- `hm memory:list --never-fired` (`fire_count = 0` and `before_tool` among the triggers); `hm memory:stats` prints the
  count. No ledger or schema change (§7 defers injection counting; `--noisy` is dropped, see §7).
- The "requested, not yet in the tree" comments about `MEMORY.md` recognition (`src/cli/lib/auto-memory.ts:36-39`,
  `src/cli/commands/import.ts:37-39`) and the `test.todo` at `test/cli-import-auto-memory.test.ts:298` are resolved —
  `isHostLoadedFile` has recognised `memory/MEMORY.md` since 0.6.0-rc.1 (CHANGELOG); the todo becomes a test
  (`importSourcePath` keeps absolute paths outside the repository, `import-file.ts:107-112`).
- Config surfaces: four new keys (`before_tool.advise_repeat_hours`, `before_model.min_term_matches`,
  `extraction.auto_activate_types`, `ttl.*`) each get a `pick*` line in `mergeConfig`; `hm install` writes the whole
  `DEFAULT_CONFIG` into a fresh `config.json`, so `test/cli-install.test.ts` (the written-config assertions around the `RC1_CONFIG` fixture; amended at
  implementation: `RC1_CONFIG` itself stays as rc.1 wrote it) and `test/cli-doctor-status.test.ts` change with them.
- README.md:450 (debug line contents), README autonomy section (level-dependent expiry of §5.1, the cooldown, the
  allow-list with its recommended value and install default, the `MEMORY.md` division of labour), configuration table
  (new keys), CLI table (`memory:edit`, `memory:why --prompt`, `memory:list` flags), troubleshooting (`install.version`);
  README.ko.md mirrors; CHANGELOG `## 0.6.0-rc.4 - unreleased`; `upgrade-from-0.5.md` gains "Upgrading from 0.6.0-rc.3 to
  0.6.0-rc.4" (run `hm install`; what it defaults; `hm memory:list --signature-unsupported` then `memory:edit` /
  `memory:demote` for stored signatures); `spec-v0.6.md` §5.1 (flags `grant`, `transient_retry`), §5.3 (weights), §5.6
  (V13, `transient_retry`), §5.8 (2) (level-dependent expiry), §6.1 (lexical gates), §6.2 (cooldown), §6.5 (`--noisy`
  dropped in favour of `--never-fired` / `--signature-unsupported`), §7.4 (allow-list), §7.1 (`memory:edit`).

## 7. What does not change, known limits, deferred

- **Override-ratio demotion (review item 1, "demote on override ratio")** is not built. Overrides exist only for
  `soft_deny` fires (`classifyFiredOutcome` returns `none` for an `advise` line); the dump has zero overrides and one
  `soft_deny` row. For `advise` rows no override signal exists, and fires measure exposure, not recurrence (rc.2 "Why"):
  a rule that fires 27 times without the failure recurring may be the rule working. rc.2's absolute rule
  (`override_count ≥ 3 ∧ evidence_score < 3 → advise`) stays as it is. §1.2–§1.4 attack the cause (broad patterns, no
  cooldown) instead of inferring from fires.
- **Injection counting (`inject_count`, `--never-injected`)** is deferred. It needs a new ledger line kind written by the
  prompt and session-start hooks, exclusions in `event_count`, `hasEpisodeContent`, the extraction renderer and
  `compareLedgerLines`, a migration (025) and a decision on session-start lines that fall between segments. The rows it
  would describe (decision / architecture_constraint) are governed by §4.2 and their 30-day TTL instead; an injection
  is not evidence of use any more than a fire is.
- **`hm proposals:reject --kind --all`** is not built: under `full` no proposal is read, and this document's own "Why"
  argues against bulk rejection (a human rejection parks the target row). **`proposals:expire`** likewise: the rc.3
  sweep closes `activate_*` proposals once the level is `full`, and every open proposal on the dump expires between
  2026-12-10 and 2026-12-25 on its own. **`memory:list --noisy`** (spec §6.5, `fire_count ≥ 20 ∧ evidence_score < 3`) is
  dropped from the spec: one row qualifies on the dump today and none would once §1.4 counts windows.
- **Structured command signatures** (parsing bash into program / subcommand / method / host / path and matching
  field-wise) are not built; §1.1–§1.2 keep the four pattern kinds. If V13 data shows HTTP regexes are still too
  broad, that is the next step.
- **Automatic retroactive signature cleanup** is not built. The excerpt check of §6.2 is possible but lossy (the clip),
  and an automatic drop would silence correct rules; the drop stays human. The cooldown relieves broad stored
  signatures in the meantime.
- **MEMORY.md-aware deduplication** of extracted rows is not built (lexical matching across Korean notes and English
  summaries is unreliable); §4.2's recommended list, its install default and the README split address the overlap.
- **Cross-turn transient retries** keep weight 2 (§4.1); **Korean error-text classes** are not added
  (`classifyFailure` is exit-code first; the dogfood failures all carried exit codes).
- A `supersede` cycle stays the rc.3 known limit; `stale` proposals against candidates have no automatic resolution.
- The cooldown's window is bounded by the 256 KiB tail read; `standard` keeps the `revalidate` grace for never-fired
  rows (§5.1 is `full`-only by design and the README says so).
- Under `full` nobody is told when §5.1 stales a row (the digest is suppressed); `hm dream` and `hm memory:history`
  show it.

## 8. Approaches considered

- **A — precision at birth, delivery cooldown, knobs (chosen).** Deterministic guards next to the extractor (V13,
  transient retry, grant relabel), prompt rules, query-side lexical gates, a type allow-list with an install default, TTL
  knobs, a cooldown, a doctor warning, a report-only signature audit. No new ledger kind, no schema migration, hooks keep
  their import set. Each piece is independently testable and each keeps the rc.2/rc.3 invariants.
- **B — structured command signatures.** A new pattern kind with field-wise matching for bash (method, host, path,
  program, subcommand), a migration for stored substring rows, matcher changes in the hook bundle. Most precise in the
  long run; largest change; the hook matcher and twin rules move; rejected for rc.4, kept as the follow-up if §1.2 is
  not enough.
- **C — learn from fires.** Override ratios, fires-without-reinforce demotion, automatic narrowing proposals. Rejected:
  no signal exists for `advise` rows, fires are exposure, and the consolidator has no source for a narrower pattern.
- **D — dense retrieval by default.** Rejected: the dense leg is unioned with the lexical leg by RRF and cannot remove a
  lexical false positive; it adds ~480 MB of dependencies and model for recall the lexical gates do not need.
- **E — `min_score` 0.35 → 0.5.** Rejected by measurement: 0.5 normalized is raw BM25 ≥ 1.0 and a single prefix hit on
  the summary field scores 0.498–0.93.
- **F — a two-session activation bar.** Rejected: the bar is a weight sum, not a session count; a session resumed for
  17 days never produces a second session (the reason rc.2/rc.3 introduced 4-hour blocks), and it would re-park the
  rows rc.3 §1 just freed. Single-episode activation is the `full` contract; rc.4 bounds its inputs instead.
- **G — return to `standard` with human curation.** The review's implicit prescription; rejected by the author's
  decision (zero human decisions in 17 days).
- **H — bulk-reject the backlog.** Rejected: parking semantics (see "Why"), and unnecessary under `full`.

## 9. Expected effect on the dogfood dump

Estimates from the 2026-11-27 dump unless marked; verified in the plan's dogfood step by re-running the sandbox with rc.4,
except the two live-ledger figures (the §1.4 window, the §4.1 identical-command share), which §12 step 6 reads after the install.

- §1.4: 184 → 113 fires (4 h sliding window, human row excluded; an upper bound, see §1.4); the 27-fire row → 15, the
  19-fire scoped row → 6.
- §1.2: birth-only; the 7 single-word substring signatures (4 active; three of them common words, four camelCase
  identifiers) are untouched until §6.2 / §1.3. On new episodes a pattern that is in none of the mistaken lines
  (`scenarios`) is dropped.
- §6.2: 17 of 106 live signatures match none of their own excerpts, `scenarios` among them — the list step 5 of §12
  works from.
- §4.1: the exit-127 retry row's episode weighs 0 and is never extracted (today: candidate at 0.6). 37 of 39 failure →
  resolution episodes were resolved within 60 s; the identical-command subset cannot be computed from the dump (no
  digests); §12 step 6 reads it from the live session ledgers after the install.
- §4.2 with the default list: identical to rc.3 (the sweep activates ≈ 167 of the 173 eligible candidates at 50 per run;
  6 are in open contests). With the recommended list, which `hm install` sets on this machine: 38 eligible (24 pitfall,
  8 policy, 6 workflow; 15 of them need `relevant_tools`, 14 need the rc.3 marker); 135 decision / architecture_constraint
  rows stay candidates and expire between 2026-12-24 and 2027-01-10. Both lists are re-measured by running `hm dream` on two
  copies of the dump (`autonomy_level: full`), one per list.
- §5.1: 21 of 48 active correction / failure rows go stale at their TTL (2026-12-10 … 12-25) instead of opening
  `revalidate`.
- §3: on the dump's active rows, "do we need a readme?" 51 → 2 rows above the gate (1 injectable), "a" 51 → 0, "need to
  ship the package" 48 → 0; multi-term prompts keep their genuine hits (details in §3). On the fixture corpus the Korean
  false hits disappear and the alias fixture still hits. On the author's machine `hm memory:why --prompt` shows the
  per-prompt result.
- §2: no grant-shaped pitfall row exists in the dump; fixtures pin the behaviour.
- §6.1: `hm doctor` on the machine warns `installed 0.6.0-rc.1, running 0.6.0-rc.4` and names the `standard → full`
  flip and the §4.2 default before they happen.

## 10. Files and ownership

- `src/dream/extract/prompt.ts` (rules), `src/dream/episode.ts` (`CONTEXT_FIELD_CHARS`, `grant`, `transient`),
  `src/core/extraction-types.ts` (`EXTRACTOR_VERSION`, `REJECTION_CODES` + `signature_unsupported`, `transient_retry`),
  `src/dream/extract/validate.ts` (V13, transient rejection). Tests: `extract-validate`, `extract-prompt`, `episode`,
  new fixtures `test/fixtures/extraction/*`; must stay green: replay s01 / s03 / s09 / s10 / s11 / s13,
  `reconcile-replay` (a) and the ladder arc, `worker-precision`, `reconcile-neighbour`.
- `src/cli/commands/memory-edit.ts` (new), `src/cli/registry.ts`, `src/cli/lib/memory-actions.ts`,
  `src/memory/repository.ts` (`setScope` nulling precision / side effect). Tests: `cli-memory`, `cli-registry`, `cli-db`
  (command count), `docs-cli-reference`.
- `src/dream/ledger.ts` (`recentFires`), `src/activation/before-tool.ts` (`recently_fired`), `src/core/config.ts`
  (`advise_repeat_hours`), `src/cli/commands/memory-why.ts` (`tailStateFor`), `src/eval/replay/scenarios/s06-cross-session.ts`
  (config pin). Tests: `ledger`, `activation-hooks`, `policy-engine-snapshot`, `hook-core`, `hook-latency`, `eval-replay`.
- `src/core/signals.ts` (`detectPermissionGrant`), `src/core/episode-types.ts` (flags, weights), `src/dream/reconcile.ts`
  (`permission_grant`, `adoptRememberTwin`), `src/promotion/authority.ts` (`enforcementDefault`, `allowedTypes`,
  `TtlConfig`), `src/promotion/remember.ts` (`rememberEnforcement`). Tests: `core-signals`, `reconcile-replay`,
  `authority`, `promotion-escalation`, new replay scenarios s14 (transient retry), s15 (HTTP signature through
  `replay-run`), s16 (grant and mixed grant + prohibition).
- `src/activation/lexical-snapshot.ts` (shared stop words, prefix floors, both option sets), `src/activation/recall.ts`
  (split constant), `src/activation/snapshot-reader.ts` (`LexicalHit.queryTerms` / `match`), `src/activation/before-model.ts`
  (`low_coverage`), `src/adapters/hook-core.ts` (detail), `src/cli/commands/memory-why.ts` (`--prompt`). Tests:
  `activation-hooks`, `recall-hot-path`, `snapshot-builder`, `cli-pipeline`, `hook-latency` (prompt path), `benchmark/*`.
- `src/dream/consolidate.ts` (`ttlExpiry` level gate, `sweepTierInput(config)`), `src/promotion/proposals.ts`
  (`decideProposal` type check, `AutoDemotionInput`), `src/promotion/revalidate.ts` (`TtlConfig`, `type` in the `Pick`),
  `src/promotion/replacement.ts` (`ApplySupersedeInput`). Tests: `consolidate`, `proposals`, `promotion-revalidate`,
  `promotion-replacement`, `reconcile-replay`.
- `src/cli/commands/doctor.ts`, `status.ts`, `src/cli/lib/version.ts` (new), `install.ts` (auto-memory default, export
  of the compare); `memory-list.ts`, `memory-stats.ts`, `src/memory/repository.ts` (`ListMemoriesInput`),
  `src/db/repositories/provenance.ts` (excerpts for §6.2). Tests: `cli-doctor-status`, `cli-install`, `cli-memory`.
- Docs: `README.md`, `README.ko.md`, `CHANGELOG.md`, `docs/redesign/spec-v0.6.md`, `docs/redesign/upgrade-from-0.5.md`,
  `package.json` (0.6.0-rc.4).

## 11. Invariants kept

Hooks never open SQLite and spend zero model tokens (the transient check and the grant flag are regex and token work in
the stop hook; the cooldown reads the ledger tail the pre-tool hook already reads); the automatic path never touches a
human row (the cooldown is delivery-only and applies to auto rows; grants are decided before the row exists; §5.1 and
§4.2 filter `authority = auto`); `deny` and `confirm` are human-only and every rc.4 rule lowers or withholds enforcement
— with one stated side effect: §1.1 / §1.2 raise the share of `mistake_exact` signatures, hence of silent-write
`soft_deny` births (`authority.ts:133-144`) and ladder-eligible rows, which is the rc.2 design working on better input;
`before_tool.auto_enforcement_silent_write: "advise"` remains the switch. `transitionMemory` is the only status writer; a
claim a human declined is never enacted by the automatic path; sweep activations consume neither daily cap; no account,
no telemetry. The hooks, the worker and the auto-memory import never write under `~/.claude` (the §4.2 install default
only reads there); `hm install --user` / `hm uninstall --user` remain the user's explicit, opt-in exception, as in 0.6.0.

## 12. Rollout on the dogfood machine

1. Merge PR #3 (rc.3) and the rc.4 pull request; publish `0.6.0-rc.4` the way rc.3 shipped (npm, or the GitHub
   pre-release tarball the README install line points at) and install it globally.
2. `hm doctor` — the new `install.version` warning names the pending `standard → full` flip and the §4.2 default.
3. Close Claude Code; `hm install --host claude`: flips to `full`, writes `extraction.auto_activate_types: ["pitfall",
   "policy", "workflow"]` (auto-memory is on for this project; set it by hand first if the detection does not apply),
   migrates to the current schema, prints the hint. Optionally shorten `ttl.convention_days` / `ttl.knowledge_days`.
4. `hm memory:list --signature-unsupported`, then `hm memory:edit` the rows worth keeping with a narrower pattern
   (`proxy-web-server` → the `/issue/failure/` path regex) and `hm memory:demote` the rest (`scenarios`);
   `hm memory:why --prompt "<a recent question>"` to see the recall gates at work.
5. Let `dream` run (every 6 h): the sweep drains the backlog at 50 rows per run within the allow-list; the 146 open
   `activate_*` proposals close as expired (all 153 open proposals expire between 2026-12-10 and 2026-12-25 anyway);
   never-fired single-episode rules stale at their TTL (2026-12-10 … 12-25); disabled-type candidates expire between
   2026-12-24 and 2027-01-10.
6. After a week: read what the dump could not give — the hooks.log `suppressed=` counts with `recently_fired` (§1.4's
   184 → 113 is an upper bound) and `hm memory:why --tool` on the hottest rows; the share of failure → resolution pairs that
   were identical-command retries (§4.1), from the `input_digest`s of the live session ledgers.

What stays human, under "no human intervention": the install itself (one command), the allow-list when the detection
does not apply (one line), and the one-time pass over stored broad signatures (step 4) — V13 prevents new ones, but a
stored broad `advise` row that keeps matching fires once per 4 hours per session and extends its TTL by 14 days each
time, so it never expires on its own.

## 13. Review calls

The three-lens review confirmed five blocking findings and one partial one; all are folded in above. Calls made in the
revision, for the reader to check:

- V13 (§1.2): scope `create` / `propose_supersede`; remember facts and import episodes exempt; the prompt leg counts under the
  correction or the remember flag; V13 runs after V14; cited non-resolving `tool_ok` lines count as
  the mistake outside union mode; the prompt leg uses the V4 text-citation rule, not the hook matcher; a before_tool-only
  fact whose signature fails is rejected (V10's precedent) rather than relabelled to before_model.
- Transient (§4.1): literal whitespace-normalized digest equality, never `canonicalizeCommand`; `fired` lines do not
  block; weight 0.
- Cooldown (§1.4): all fired ids recorded, the row's own enforcement decides; a derived rule of a cooled row is withheld too;
  replay s06 pins the cooldown off; numbers
  restated as sliding-window upper bounds with the human row excluded.
- Coverage gate (§3): `queryTerms` + `match`, distinct stems, a lone match must be exact or an alias; stop words split;
  dump measurements replace the synthetic "none".
- Grants (§2): pitfall and policy facts alike; subtype null; `adoptRememberTwin` covered; grant verb forms only (suffix
  required on `사용해도`); a sentence ending in `?` is not a grant; `말고` is not a negation; a grant-only turn is `no_signal`.
- `memory:edit` (§1.3): active rows only, `relevant_tools` kept when it covers the new tool. Audit (§6.2): V13's predicate
  reused over the excerpts; amended at implementation, a cited non-resolving `tool_ok` is judged at the summarized line's
  240-character command clip (`SUMMARY_LINE_CHARS`), failure / resolving lines at 500. Install default (§4.2): judged on
  the pre-existing file, requires `memory/MEMORY.md` itself.
- Allow-list (§4.2): optional input, default fallback for all-unknown overrides, `human_row` precedent in
  `decideProposal`, install default when auto-memory is detected.
- TTL (§5.2): `convention_days` is the ladder base. Expiry (§5.1): framed as bookkeeping; open proposals run out on their
  own. Version check (§6.1): both directions.
- Dropped as unnecessary under `full`: `proposals:reject --kind --all`, `memory:list --noisy`. Added instead: the
  report-only signature audit (§6.2), because the provenance excerpts make it possible after all.
- Plan verification, second round: the audit (§6.2) counts only judgeable-signature rows that lack an evidence excerpt; the
  live-ledger figures (§1.4 window, §4.1 identical-command share) are read after the install (§12 step 6), not in the plan's
  dogfood step; `need` stays a content word, so the zero-stem example is "do we have it".
