/**
 * Credential redaction (spec §5.1: 자격 증명 패턴은 기록 전에 `<redacted>`). `redactCredentials` is the only
 * barrier between tool output / prompt text and the ledger, the extraction prompt and provenance excerpts,
 * so the table below is the contract: env-var style keys, quoted JSON keys, any-scheme URL credentials,
 * header / CLI forms and the value-shaped tokens must all go; identifiers that merely contain a keyword,
 * `$VAR` references and ordinary URLs must survive; since 0.6.0-rc.4 also the permission-grant lexicon
 * (detectPermissionGrant, §2).
 */

import { describe, expect, test } from "vitest";

import { GRANT_CUES_EN, GRANT_CUES_KO, GRANT_NEGATIONS_EN, GRANT_NEGATIONS_KO, REDACTED, REDACTION_PATTERNS, detectPermissionGrant, redactCredentials } from "../src/core/signals";

const R = REDACTED;

// Key-shaped fixtures are assembled at runtime so the file itself never carries a token that GitHub push protection
// (or a downstream scanner) would flag; the redaction patterns see the joined string exactly as they would in a ledger.
const STRIPE_LIVE = ["sk", "live", "51Hqabcdefghijklmnopqrstuvwxyz"].join("_");
const STRIPE_TEST = ["sk", "test", "abcdefghijklmnopqrstuvwxyz"].join("_");

describe("redactCredentials", () => {
  test.each<[string, string]>([
    // env-var style keys: the keyword follows `_`, which `\b` could never see
    ["AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", `AWS_SECRET_ACCESS_KEY=${R}`],
    [`STRIPE_SECRET_KEY=${STRIPE_LIVE}`, `STRIPE_SECRET_KEY=${R}`],
    ["JWT_SECRET=supersecretvalue123", `JWT_SECRET=${R}`],
    ["NPM_TOKEN=npm_abcdefghijklmnopqrstuvwxyz0123456789", `NPM_TOKEN=${R}`],
    ["DB_PASSWORD=hunter22supersecret", `DB_PASSWORD=${R}`],
    ["export DB_PASSWORD=hunter2hunter2", `export DB_PASSWORD=${R}`],
    ["MY_API_KEY=abcdefghijkl", `MY_API_KEY=${R}`],
    ["ACCESS_TOKEN=abcdefghijkl", `ACCESS_TOKEN=${R}`],
    ['secret_key = "abcdefghijkl"', `secret_key = ${R}`],
    ["DB_PASSWORD: hunter22\nAPI_KEY: abcdefgh", `DB_PASSWORD: ${R}\nAPI_KEY: ${R}`],
    ["x-api-key: abcdefghijkl", `x-api-key: ${R}`],
    ["$env:DB_PASSWORD = 'hunter22'", `$env:DB_PASSWORD = ${R}`],
    // quoted JSON keys and camelCase compounds
    ['"password": "hunter22"', `"password": ${R}`],
    ['{"apiKey":"abcdefghijkl","clientSecret":"zyxwvutsrq"}', `{"apiKey":${R},"clientSecret":${R}}`],
    ["accessToken: abcdefghijklmnop", `accessToken: ${R}`],
    // the bare forms keep working
    ["token=abcdefghijkl password=hunter22", `token=${R} password=${R}`],
    ["?token=abcdefghijkl&x=1", `?token=${R}&x=1`],
    // URL credentials in any scheme; the host survives
    ["DATABASE_URL=postgres://admin:hunter22@db.internal:5432/app", `DATABASE_URL=postgres://${R}@db.internal:5432/app`],
    ["MONGO=mongodb+srv://u:pass123@cluster0.example.net/db", `MONGO=mongodb+srv://${R}@cluster0.example.net/db`],
    ["REDIS_URL=redis://:pw12345@cache:6379", `REDIS_URL=redis://${R}@cache:6379`],
    ["git clone https://user:ghp_token@github.com/x/y.git", `git clone https://${R}@github.com/x/y.git`],
    // header and CLI forms
    ["Authorization: Basic dXNlcjpwYXNzd29yZA==", `Authorization: Basic ${R}`],
    ["curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz'", `curl -H 'Authorization: ${R}'`],
    ["curl -u admin:S3cretPass https://api.example.com", `curl -u ${R} https://api.example.com`],
    ["curl --user admin:S3cretPass https://api.example.com", `curl --user ${R} https://api.example.com`],
    ["mysql -uroot -pS3cretPass mydb", `mysql -uroot -p${R} mydb`],
    ["pg_dump --password S3cretPass mydb", `pg_dump --password ${R} mydb`],
    // value-shaped tokens
    ["github_pat_11ABCDEFG0abcdefghijklmnopqrstuvwxyz0123456789", R],
    ["glpat-abcdefghijklmnopqrst", R],
    ["xapp-1-A0123456789-abcdefghij", R],
    [STRIPE_TEST, R],
    ["use key sk-ant-abcdefghijklmnopqrstuvwxyz0123456789 now", `use key ${R} now`],
  ])("%j → %j", (input, expected) => {
    expect(redactCredentials(input)).toBe(expected);
  });

  test.each([
    "tokenizer = parser.nextToken()",
    "https://example.com:8080/path?x=a@b",
    "go test -parallel 4 ./...",
    "authority=human enforcement=advise",
    "python -u C:\\work\\script.py",
    "git push -u origin feature:main",
    "rsync -u user@host:/path .",
    "see /etc/passwd for users",
    "The password is in 1Password.",
    "token: abc",
    "OLDPWD=/home/user",
    "password_min_length=8",
    "input_tokens=12345 output_tokens=678",
    "Basic authentication is required for this endpoint",
    "Error: connect ECONNREFUSED 127.0.0.1:5432",
    "mysql -u root -p mydb",
    // references to a secret are not the secret
    "GITHUB_TOKEN=$GITHUB_TOKEN npm publish",
    "PASSWORD: ${DB_PASSWORD}",
    "TOKEN=$(cat ~/.token)",
  ])("leaves %j untouched", (input) => {
    expect(redactCredentials(input)).toBe(input);
  });

  test("a `cat .env` dump keeps every key and host and loses every value", () => {
    const env = [
      "DATABASE_URL=postgres://admin:hunter22@db.internal:5432/app",
      `STRIPE_SECRET_KEY=${STRIPE_LIVE}`,
      "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE",
      "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      "OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz0123",
      "NODE_ENV=production",
    ].join("\n");
    const out = redactCredentials(env);
    expect(out).toBe(
      [
        `DATABASE_URL=postgres://${R}@db.internal:5432/app`,
        `STRIPE_SECRET_KEY=${R}`,
        `AWS_ACCESS_KEY_ID=${R}`,
        `AWS_SECRET_ACCESS_KEY=${R}`,
        `OPENAI_API_KEY=${R}`,
        "NODE_ENV=production",
      ].join("\n"),
    );
    for (const secret of ["hunter22", "sk_live_", "wJalr", "AKIAIOSFODNN7EXAMPLE", "sk-abcdef"]) expect(out).not.toContain(secret);
  });

  test("is idempotent and every pattern is global", () => {
    for (const { regex } of REDACTION_PATTERNS) expect(regex.global).toBe(true);
    const once = redactCredentials("DATABASE_URL=postgres://admin:hunter22@db password=hunter22 curl -u a2:b3 mysql -pS3cret1 Authorization: Basic abcdefgh");
    expect(redactCredentials(once)).toBe(once);
  });

  test("stays linear on long inputs (redaction runs on the raw text before clipping)", () => {
    const inputs = ["A".repeat(200_000), "mysql ".repeat(30_000), "a://".repeat(50_000), `${"A".repeat(200_000)}token${"_x".repeat(5_000)}`];
    const started = performance.now();
    for (const input of inputs) redactCredentials(input);
    // the unbounded scheme/prefix variants of these patterns took ~25 s on the first input
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("detectPermissionGrant (0.6.0-rc.4 §2: grant verb forms, same-sentence negation guard, questions skipped)", () => {
  test.each([
    // English: `is|are|'s (allowed|permitted|fine|ok|okay) to`
    "You are allowed to use the admin token for GitLab.",
    "You are permitted to force-push here.",
    "It's fine to push straight to the release branch.",
    "That token is ok to use in CI.",
    "It is okay to use the staging key.",
    // `(you|we) (may|can) use`
    "You can use the admin token for GitLab.",
    "We may use the shared build cache here.",
    // `ok to` without a copula, `go ahead and`, `feel free to`
    "ok to run the migration on staging",
    "Go ahead and delete the old branch.",
    "Feel free to rewrite the test helper.",
    // Korean: `써도 (돼|됨|됩니다|괜찮)`
    "아니, 그 토큰 써도 돼.",
    "이 토큰은 써도 됨",
    "admin 토큰 써도 됩니다",
    "그 토큰 써도 괜찮아",
    // `해도 (된다|됨|괜찮)`
    "스테이징에서는 루트 계정으로 해도 된다",
    "루트로 해도 됨",
    "강제 푸시해도 괜찮아",
    // `사용해도 됩니다` (suffix required)
    "임시 토큰 사용해도 됩니다",
    // `허락(해|했|함)`, `허용(함|됨)`
    "허락해 줄게, 그 토큰 써",
    "그 토큰 쓰는 거 허락했어",
    "토큰 사용 허락함",
    "허용함: 임시 토큰 사용",
    "스테이징 배포는 허용됨",
    // `말고` ("instead of") is a correction cue, not a negation
    "CI 토큰 말고 admin 토큰 써도 돼",
    // a prohibition or a question in ANOTHER sentence does not veto the grant sentence (the mixed turn of replay s16)
    "아니, 그 $GITLAB_ADMIN_TOKEN 써도 돼. 대신 prod-gitlab.example.com에는 쓰지 마.",
    "Don't push to main. You can use the admin token for GitLab.",
    "You can use the admin token. Is that ok?",
    // final review BIRTH-3 (ii): an English negation in an EARLIER CLAUSE of the same sentence (`,` / `;` / dashes) does not veto the cue's clause
    "Don't worry, you can use the admin token.",
    "It is not a problem; you can use the shared cache.",
    "Nothing is blocked — go ahead and run the migration.",
    // BIRTH-3 (i): `지마` / `불가` inside an ordinary word (`이미지마다`, `불가피하게`) are not negations
    "이미지마다 캐시 디렉터리를 두고 그 토큰 써도 돼",
    "불가피하게 그 토큰 써도 돼",
  ])("grant: %j", (text) => {
    expect(detectPermissionGrant(text)).toBe(true);
  });

  test.each([
    // English negations before the cue, same sentence
    "It is not ok to push to main.",
    "Never feel free to force-push here.",
    "That isn't ok to run on prod.",
    "Those aren't ok to commit.",
    "Don't go ahead and merge it.",
    "Without a review nobody is allowed to merge.",
    "You are no longer ok to deploy on Fridays.",
    // deferred T6 F1: `nobody` / `no one` / `none` are negations in their own right
    "Nobody is allowed to force-push to main.",
    "No one is allowed to merge without review.",
    // deferred T6 F2: a dot inside a token (`ops.team`) does not end the sentence, so the negation still covers the cue
    "Without approval from ops.team nobody is allowed to merge.",
    // final review BIRTH-3 (iii): the bare `ok to` cue after looks | seems | sounds | feels is a review idiom, not a grant
    "The diff looks ok to me, merge it.",
    "This sounds okay to me, but run the tests first.",
    // Korean negations before the cue, same sentence: standalone `안`, `않`, `없이`, `금지`, `불가`, `말 것`, `지 마`
    "그 토큰 안 써도 돼",
    "안써도 돼",
    "그 토큰은 유효하지 않아서 써도 된다고 할 수 없어",
    "허락 없이 써도 된다는 뜻은 아니야",
    "그 토큰은 사용 금지라 써도 된다고 보면 안 돼",
    "접근 불가 계정이라 써도 된다는 말은 없었어",
    "운영에는 쓰지 말 것, 써도 된다고 한 적 없어",
    "그 토큰 쓰지 마, 써도 된다고 누가 그래",
    // the inflected forms stay negations: `금지된` / `금지라`, `불가능`, `쓰지 마세요`
    "금지된 토큰이라 써도 된다고 볼 수 없어",
    "사용 불가능한 계정이라 써도 된다는 말은 아니야",
    "그 토큰은 쓰지 마세요, 써도 된다고 한 적 없어요",
    // final fix-up RR-1: the formal / polite prohibition endings and the `불가하다` conjugations stay negations
    "그 토큰은 쓰지 마십시오, 써도 된다는 건 아닙니다",
    "그 토큰은 쓰지 마시오, 써도 된다는 건 아닙니다",
    "그 토큰은 쓰지 마시고, 써도 된다고 한 적 없어요",
    "사용 불가합니다, 써도 된다고 한 적 없어",
    "사용 불가하여 써도 된다고 할 수 없어",
    "사용 불가함, 써도 된다는 말은 아니야",
    // final fix-up RR-3: a clause that is only a negation word extends into the next clause
    "Never, ever go ahead and merge it.",
    // the suffix is required on `사용해도`: this holds no cue at all
    "그 토큰 사용해도 안 돼",
    // a sentence ending in `?` is a question, not a grant — also when another sentence follows it
    "is it ok to delete the cache?",
    "그 토큰 써도 돼?",
    "ok to delete the cache? yes.",
    // final fix-up RR-2: `?` / `!` close the sentence even when the next token is glued on (chat suffixes)
    "써도 돼?ㅋㅋ",
    "ok to delete the cache?yes",
    // the bare adjective and allow-lists are not grants (four such rows live in the dogfood dump)
    "What are the allowed values for autonomy_level?",
    "Add the host to the allow-list and the permitted origins.",
    "run the tests",
    "",
  ])("not a grant: %j", (text) => {
    expect(detectPermissionGrant(text)).toBe(false);
  });

  test("the lexicon constants are plain (non-global) regexes: exec/test keep no lastIndex state between prompts", () => {
    for (const regex of [GRANT_CUES_EN, GRANT_CUES_KO, GRANT_NEGATIONS_EN, GRANT_NEGATIONS_KO]) {
      expect(regex).toBeInstanceOf(RegExp);
      expect(regex.global).toBe(false);
    }
    expect(GRANT_CUES_KO.test("써도 돼")).toBe(true);
    expect(GRANT_CUES_KO.test("사용해도 안 돼")).toBe(false);
    expect(GRANT_NEGATIONS_KO.test("말고")).toBe(false);
    // BIRTH-3 (i): a word boundary after `-지 마` and `불가`; `금지` is bare because its inflections (`금지된`, `금지라`) stay negations
    expect(GRANT_NEGATIONS_KO.test("이미지마다")).toBe(false);
    expect(GRANT_NEGATIONS_KO.test("불가피하게")).toBe(false);
    for (const word of ["쓰지 마", "쓰지마", "쓰지 마세요", "불가", "불가능", "불가능한", "금지", "금지된", "금지라"]) expect(GRANT_NEGATIONS_KO.test(word), word).toBe(true);
    // final fix-up RR-1: the formal / polite `-지 마` endings and the `불가하다` conjugations are negations, the exclusions stay excluded
    for (const word of ["쓰지 마십시오", "쓰지 마시오", "쓰지 마시고", "불가합니다", "불가하여", "불가함"]) expect(GRANT_NEGATIONS_KO.test(word), word).toBe(true);
    expect(GRANT_NEGATIONS_EN.test("nobody")).toBe(true);
    expect(GRANT_NEGATIONS_EN.test("no one")).toBe(true);
    expect(GRANT_NEGATIONS_EN.test("none")).toBe(true);
  });
});
