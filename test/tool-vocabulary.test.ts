import { describe, expect, test } from "vitest";

import {
  canonicalizeHostTool,
  canonicalizePath,
  extractScopeRefs,
  pathTargetRef,
  pickTarget,
  relativizeToRoot,
  toolGlobFamilies,
  toolGlobMatches,
} from "../src/activation/tool-vocabulary";
import { CANONICAL_TOOL_FAMILIES } from "../src/core/vocabulary";

describe("canonicalizeHostTool (§8.5)", () => {
  test.each([
    ["Bash", "bash", "bash"],
    ["PowerShell", "bash", "powershell"],
    ["Edit", "edit", null],
    ["MultiEdit", "edit", null],
    ["NotebookEdit", "edit", null],
    ["Write", "write", null],
    ["Read", "read", null],
    ["Grep", "grep", null],
    ["Glob", "glob", null],
    ["WebFetch", "fetch", null],
    ["WebSearch", "other", null],
    ["Task", "task", null],
    ["Agent", "task", null],
    ["TodoWrite", "other", null],
    ["SomethingNew", "other", null],
  ])("claude-code %s → %s / %s", (hostTool, canonical, dialect) => {
    expect(canonicalizeHostTool("claude-code", hostTool)).toEqual({ canonical, shellDialect: dialect });
  });

  test("mcp__server__tool → mcp:server/tool (lower-cased, underscores kept)", () => {
    expect(canonicalizeHostTool("claude-code", "mcp__github__create_issue")).toEqual({ canonical: "mcp:github/create_issue", shellDialect: null });
    expect(canonicalizeHostTool("claude-code", "mcp__My_Server__Do__Thing")).toEqual({ canonical: "mcp:my_server/do__thing", shellDialect: null });
    expect(canonicalizeHostTool("codex", "mcp__fs__read")).toEqual({ canonical: "mcp:fs/read", shellDialect: null });
  });

  test("codex, opencode and import hosts", () => {
    expect(canonicalizeHostTool("codex", "apply_patch")).toEqual({ canonical: "edit", shellDialect: null });
    expect(canonicalizeHostTool("codex", "Bash")).toEqual({ canonical: "bash", shellDialect: "bash" });
    expect(canonicalizeHostTool("opencode", "webfetch")).toEqual({ canonical: "fetch", shellDialect: null });
    expect(canonicalizeHostTool("opencode", "bash")).toEqual({ canonical: "bash", shellDialect: "bash" });
    expect(canonicalizeHostTool("opencode", "mystery")).toEqual({ canonical: "other", shellDialect: null });
    expect(canonicalizeHostTool("import", "bash")).toEqual({ canonical: "bash", shellDialect: null });
    expect(canonicalizeHostTool("import", "mcp:github/x")).toEqual({ canonical: "mcp:github/x", shellDialect: null });
    expect(canonicalizeHostTool("import", "mcp")).toEqual({ canonical: "other", shellDialect: null });
  });
});

describe("extractScopeRefs", () => {
  test("bare executable tokens are not scope refs (PowerShell `& npm.cmd run build`)", () => {
    expect(extractScopeRefs("& npm.cmd run build")).toEqual([]);
    expect(extractScopeRefs("node.exe scripts/build.mjs")).toEqual(["scripts/build.mjs"]);
    expect(extractScopeRefs("./tools/run.cmd src/a.ts build.bat")).toEqual(["tools/run.cmd", "src/a.ts"]);
  });

  test("strips quotes, ./ and flags; drops URLs and absolute paths outside the repo", () => {
    expect(
      extractScopeRefs(`cat "./src/a.ts" --file=src/b.ts -v https://example.com/x.ts /etc/passwd 'docs/x y.md' src/c.ts.`, "/repo")
    ).toEqual(["src/a.ts", "src/b.ts", "docs/x y.md", "src/c.ts"]);
  });

  test("relativizes absolute paths under the root (POSIX, Windows, Git Bash)", () => {
    expect(extractScopeRefs("/repo/src/a.ts /other/b.ts", "/repo")).toEqual(["src/a.ts"]);
    expect(extractScopeRefs("C:\\Repo\\src\\b.ts c:/repo/src/d.ts", "C:/repo")).toEqual(["src/b.ts", "src/d.ts"]);
    expect(extractScopeRefs("/c/repo/src/a.ts", "C:/repo")).toEqual(["src/a.ts"]);
    expect(extractScopeRefs("/repo/src/a.ts")).toEqual([]);
    expect(relativizeToRoot("C:/repo", "C:/repo")).toBeNull();
    expect(relativizeToRoot("C:/repo/src/x.ts", "C:\\repo\\")).toBe("src/x.ts");
  });

  test("strips :line:col and #L suffixes and trailing punctuation", () => {
    expect(extractScopeRefs("see src/a.ts:12:3, src/b.ts#L4-L9 and (src/c.ts).")).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
  });

  test("cuts glob tails, drops .. segments, variables and e.g.", () => {
    expect(extractScopeRefs("ls src/**/*.ts ../x.ts e.g. package.json .env $HOME/x.ts *.md dist/")).toEqual(["src", "package.json", ".env", "dist"]);
  });

  test("works on JSON tool input", () => {
    expect(extractScopeRefs(JSON.stringify({ path: "src/db/store.ts", pattern: "foo", limit: 10 }))).toEqual(["src/db/store.ts"]);
  });

  test("dedupes in first-appearance order and caps at 50", () => {
    expect(extractScopeRefs("src/a.ts src/b.ts src/a.ts")).toEqual(["src/a.ts", "src/b.ts"]);
    const many = Array.from({ length: 80 }, (_, i) => `src/f${i}.ts`).join(" ");
    expect(extractScopeRefs(many)).toHaveLength(50);
  });

  test("plain words and numbers are not paths", () => {
    expect(extractScopeRefs("run the tests 3.14 v1.2 again")).toEqual([]);
  });

  test("credential-shaped tokens never become scope refs (redacted like a ledger line, plus `NAME=value` secrets)", () => {
    expect(extractScopeRefs("export AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY && aws s3 ls")).toEqual([]);
    expect(extractScopeRefs("GH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123 npm run release -- dist/index.js")).toEqual(["dist/index.js"]);
    expect(extractScopeRefs("curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789/ABCDEF' https://api.example.com/v1 -o out/result.json")).toEqual(["out/result.json"]);
    expect(extractScopeRefs("curl -H Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789/ABCDEF -o out/result.json")).toEqual(["out/result.json"]);
    expect(extractScopeRefs("echo secret=abc/def/ghi123 > src/a.txt")).toEqual(["src/a.txt"]);
    expect(extractScopeRefs("git clone https://user:pa55word@example.com/org/repo.git vendor/repo")).toEqual(["vendor/repo"]);
  });

  test("`host:path`, `image:tag` and header-like tokens are not repository paths; drive prefixes still are", () => {
    expect(extractScopeRefs("docker run repo/image:tag scp user@host:dir/file.txt .")).toEqual([]);
    expect(extractScopeRefs("git clone git@github.com:org/repo.git src/vendor")).toEqual(["src/vendor"]);
    expect(extractScopeRefs("C:/repo/src/a.ts", "C:/repo")).toEqual(["src/a.ts"]);
  });

  test("blob-like tokens and oversized ref lists are capped so a ledger line stays far below 32 KB", () => {
    const blob = `${"A".repeat(20_000)}/${"B".repeat(20_000)}`;
    expect(extractScopeRefs(`echo ${blob} | base64 -d > out/blob.bin`)).toEqual(["out/blob.bin"]);
    const longest = `src/${"x".repeat(252)}`; // exactly 256 chars is kept, 257 is dropped
    expect(extractScopeRefs(`cat ${longest} ${longest}y`)).toEqual([longest]);
    const many = Array.from({ length: 60 }, (_, index) => `src/${"d".repeat(90)}/f${String(index).padStart(2, "0")}.ts`).join(" ");
    const refs = extractScopeRefs(many);
    expect(refs.length).toBeLessThan(50);
    expect(refs.join("").length).toBeLessThanOrEqual(4000);
    expect(refs[0]).toContain("f00.ts");
  });
});

describe("pickTarget (§6.2 step 2)", () => {
  test("bash: command text, scope refs and canonical program token", () => {
    const picked = pickTarget("bash", { command: "cd src && npm test -- src/a.test.ts" }, { dialect: "bash", root: "C:/repo" });
    expect(picked.kind).toBe("command");
    expect(picked.target).toBe("cd src && npm test -- src/a.test.ts");
    expect(picked.scopeRefs).toEqual(["src/a.test.ts"]); // a bare `src` word is not path-like
    expect(picked.programToken).toBe("pm test");
  });

  test("bash without a command string", () => {
    expect(pickTarget("bash", {})).toEqual({ kind: "command", target: null, scopeRefs: [], programToken: null });
    expect(pickTarget("bash", null)).toEqual({ kind: "command", target: null, scopeRefs: [], programToken: null });
  });

  test("bash targets are capped at 4,000 chars", () => {
    const picked = pickTarget("bash", { command: `echo ${"x".repeat(6000)}` });
    expect(picked.target?.length).toBe(4000);
  });

  test("bash: program tokens share the 256-char scope-ref cap and scope refs are redacted", () => {
    const picked = pickTarget("bash", { command: `${"Z".repeat(600)} --flag src/a.ts` }, { dialect: "bash" });
    expect(picked.programToken).toHaveLength(256);
    expect(picked.scopeRefs).toEqual(["src/a.ts"]);
    const secret = pickTarget("bash", { command: "export AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY && aws s3 cp data/x.csv s3://b/" }, { dialect: "bash" });
    expect(secret.scopeRefs).toEqual(["data/x.csv"]);
    expect(secret.target).toContain("wJalrXUtnFEMI"); // the target itself is redacted by the ledger writer, not here
  });

  test("edit/write/read: repository-relative path", () => {
    const inside = pickTarget("edit", { file_path: "C:\\repo\\src\\index.ts" }, { root: "C:/repo" });
    expect(inside).toEqual({ kind: "path", target: "src/index.ts", scopeRefs: ["src/index.ts"], programToken: null });
    const outside = pickTarget("write", { file_path: "C:\\other\\x.ts" }, { root: "C:/repo" });
    expect(outside.target).toBe("C:/other/x.ts");
    expect(outside.scopeRefs).toEqual([]);
    expect(pickTarget("read", { path: "./docs/readme.md" })).toEqual({ kind: "path", target: "docs/readme.md", scopeRefs: ["docs/readme.md"], programToken: null });
    expect(pickTarget("edit", { notebook_path: "nb/a.ipynb" }).target).toBe("nb/a.ipynb");
    expect(pickTarget("grep", { pattern: "x" })).toEqual({ kind: "path", target: null, scopeRefs: [], programToken: null });
  });

  test("fetch: url", () => {
    expect(pickTarget("fetch", { url: "https://example.com/a" })).toEqual({ kind: "url", target: "https://example.com/a", scopeRefs: [], programToken: null });
  });

  test("mcp/task/other: JSON digest ≤ 2,000 chars with path tokens as scope refs", () => {
    const picked = pickTarget("mcp:fs/read", { path: "src/db/store.ts", mode: "text" });
    expect(picked.kind).toBe("any");
    expect(picked.target).toBe(JSON.stringify({ path: "src/db/store.ts", mode: "text" }));
    expect(picked.scopeRefs).toEqual(["src/db/store.ts"]);
    expect(pickTarget("task", { prompt: "x".repeat(5000) }).target?.length).toBe(2000);
    expect(pickTarget("other", { query: "weather" }).kind).toBe("any");
  });
});

describe("toolGlobMatches", () => {
  test.each([
    ["*", "bash", true],
    ["*", "mcp:github/x", true],
    ["bash", "bash", true],
    ["Bash", "bash", true],
    ["bash", "edit", false],
    ["edit|write", "edit", true],
    ["edit|write", "write", true],
    ["edit|write", "read", false],
    ["mcp:github/*", "mcp:github/create_issue", true],
    ["mcp:github/*", "mcp:other/x", false],
    ["mcp", "mcp:other/x", true],
    ["mcp", "bash", false],
    ["ba*", "bash", true],
  ])("%s vs %s → %s", (pattern, canonical, expected) => {
    expect(toolGlobMatches(pattern, canonical)).toBe(expected);
  });

  test("toolGlobFamilies resolves a glob to canonical families", () => {
    expect(toolGlobFamilies("edit|read")).toEqual(["edit", "read"]);
    expect(toolGlobFamilies("mcp:github/*")).toEqual(["mcp"]);
    expect(toolGlobFamilies("*")).toEqual([...CANONICAL_TOOL_FAMILIES]);
    expect(toolGlobFamilies("nothing")).toEqual([]);
  });
});

// Fixture roots are longer than one letter on purpose: GIT_BASH_DRIVE (`/^\/([A-Za-z])\/(.*)$/`) reads "/r/src" as drive R:.
const CTX = { root: "/repo", rewrites: [{ from: "/repo/.claude/worktrees/n", to: "/repo" }, { from: "/repo-x", to: "/repo" }] };
const WIN = { root: "C:/repo", rewrites: [{ from: "c:/repo-x", to: "C:/repo" }] };

describe("canonical paths (PathContext)", () => {
  test("a path under a worktree root becomes the main checkout's path; the longest root wins", () => {
    expect(canonicalizePath("/repo-x/src/a.ts", CTX)).toBe("/repo/src/a.ts");
    expect(canonicalizePath("/repo/.claude/worktrees/n/src/a.ts", CTX)).toBe("/repo/src/a.ts");
    expect(relativizeToRoot("/repo-x/src/a.ts", CTX)).toBe("src/a.ts");
    expect(relativizeToRoot("/repo/src/a.ts", CTX)).toBe("src/a.ts");
    expect(extractScopeRefs("cat /repo-x/src/a.ts && ls /repo/.claude/worktrees/n/lib", CTX)).toEqual(["src/a.ts", "lib"]);
  });
  // Review Focus 5
  test("only real descendants are rewritten", () => {
    expect(canonicalizePath("/repo-x2/src/a.ts", CTX)).toBe("/repo-x2/src/a.ts");
    expect(relativizeToRoot("/repo-x2/src/a.ts", CTX)).toBeNull();
    expect(canonicalizePath("/repo-x", CTX)).toBe("/repo");
    expect(relativizeToRoot("/repo-x", CTX)).toBeNull(); // a checkout root itself is not a ref
    expect(canonicalizePath("/repo-x/", CTX)).toBe("/repo/");
    expect(canonicalizePath("/REPO-X/src/a.ts", CTX)).toBe("/REPO-X/src/a.ts"); // no drive letter: case-sensitive
  });
  test("Windows spellings: case, backslashes and the Git Bash form all match", () => {
    expect(relativizeToRoot("C:\\REPO-X\\src\\a.ts", WIN)).toBe("src/a.ts");
    expect(relativizeToRoot("/c/repo-x/src/a.ts", WIN)).toBe("src/a.ts");
    expect(canonicalizePath("C:/repo-x2/a.ts", WIN)).toBe("C:/repo-x2/a.ts");
  });
  test("a string root behaves exactly as before", () => {
    expect(canonicalizePath("C:\\repo\\src\\x.ts", "C:/repo")).toBe("C:/repo/src/x.ts");
    expect(relativizeToRoot("/repo-x/src/a.ts", "/repo")).toBeNull();
  });
});

describe("pathTargetRef (§2.4)", () => {
  test.each([
    ["src/a.ts", "src/a.ts"],
    ["src/my file.ts", "src/my file.ts"],
    ["app/(auth)/[id]/page.tsx", "app/(auth)/[id]/page.tsx"],
    ["app/routes/$id.tsx", "app/routes/$id.tsx"],
    ["Makefile", "Makefile"],
    ["src/**/x.ts", "src"],
    ["src/", "src"],
  ])("%s → %s", (target, ref) => expect(pathTargetRef(target)).toBe(ref));
  test.each(["C:/other/x.ts", "/abs/x.ts", "~/x.ts", "../x.ts", "a/../b.ts", "**/*.ts", "", ".", "///", `src/${"a".repeat(300)}.ts`])("%s has no ref", (target) =>
    expect(pathTargetRef(target)).toBeNull()
  );
  // A colon other than a drive letter's (a URL, `host:path`) marks a target that is not a repository path, as in rc.4 (m5).
  test.each(["https://example.com/x/y.ts", "host:path", "server:src/a.ts", "src/a.ts:12"])("%s (a foreign colon) has no ref", (target) => expect(pathTargetRef(target)).toBeNull());
  test("a URL in file_path is kept as the target but gives no ref (m5)", () => {
    expect(pickTarget("edit", { file_path: "https://example.com/x/y.ts" })).toMatchObject({ target: "https:/example.com/x/y.ts", scopeRefs: [] });
  });
  test("a target the credential redaction would change has no ref", () => {
    // assembled at runtime (GitHub push protection), like the fixtures in test/core-signals.test.ts
    const secret = ["sk", "live", "51Hqabcdefghijklmnopqrstuvwxyz"].join("_");
    expect(pathTargetRef(`cfg/${secret}`)).toBeNull();
  });
});

describe("pickTarget: path tools take their ref from the target", () => {
  test("a space, parentheses and brackets no longer split the ref", () => {
    expect(pickTarget("edit", { file_path: "C:/Users/John Doe/repo/src/a.ts" }, { root: "C:/Users/John Doe/repo" })).toMatchObject({ target: "src/a.ts", scopeRefs: ["src/a.ts"] });
    expect(pickTarget("write", { file_path: "app/(auth)/[id]/page.tsx" })).toMatchObject({ target: "app/(auth)/[id]/page.tsx", scopeRefs: ["app/(auth)/[id]/page.tsx"] });
  });
  test("a worktree path gives the main checkout's target and ref", () => {
    expect(pickTarget("edit", { file_path: "/repo-x/src/a.ts" }, { root: CTX })).toMatchObject({ target: "src/a.ts", scopeRefs: ["src/a.ts"] });
    expect(pickTarget("read", { file_path: "/repo/.claude/worktrees/n/docs/x.md" }, { root: CTX })).toMatchObject({ target: "docs/x.md", scopeRefs: ["docs/x.md"] });
  });
  test("a checkout root stays absolute, in the rewritten spelling, with no ref (D6)", () => {
    expect(pickTarget("grep", { pattern: "x", path: "/repo-x" }, { root: CTX })).toMatchObject({ target: "/repo", scopeRefs: [] });
    expect(pickTarget("grep", { pattern: "x", path: "/c/repo-x" }, { root: WIN })).toMatchObject({ target: "C:/repo", scopeRefs: [] });
  });
  test("a target no rewrite matched keeps today's spelling: its input_digest does not change", () => {
    expect(pickTarget("read", { file_path: "/elsewhere/x.ts" }, { root: CTX })).toMatchObject({ target: "/elsewhere/x.ts", scopeRefs: [] });
    expect(pickTarget("read", { file_path: "/c/other/x.ts" }, { root: WIN })).toMatchObject({ target: "/c/other/x.ts", scopeRefs: [] }); // no Git Bash conversion
    expect(pickTarget("read", { file_path: "/c/other/x.ts" }, { root: "C:/repo" })).toMatchObject({ target: "/c/other/x.ts", scopeRefs: [] });
    expect(pickTarget("read", { file_path: "C:\\other\\x.ts" }, { root: "C:/repo" })).toMatchObject({ target: "C:/other/x.ts", scopeRefs: [] });
  });
});
