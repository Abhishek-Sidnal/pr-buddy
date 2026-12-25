import { describe, expect, it } from "vitest";
import { createReviewEngine } from "../../../src/index.js";
import {
  MAX_SECRET_FINDINGS_PER_FILE,
  MAX_SECRET_SCAN_LINE_LENGTH,
  MAX_SECRET_VALUE_LENGTH,
} from "../../../src/limits.js";
import { hardcodedSecretsRule } from "../../../src/rules/hardcoded-secrets.rule.js";
import { buildContext, buildFile, runRuleWith, type FileInput } from "../../helpers/builders.js";

/*
 * No complete token-shaped string may appear in this file: GitHub refuses a push that holds one.
 * Tokens are put together at run time from a prefix and an invented body.
 */

/** An invented body of the given length, without runs or sequences that look like a placeholder. */
function body(length: number, alphabet = "q7Rk2Zp9Lw4Xn8Vb3Tc6Hs5Gd1Jf0M"): string {
  return alphabet.repeat(Math.ceil(length / alphabet.length)).slice(0, length);
}
const token = (prefix: string, length: number): string => [prefix, body(length)].join("");
const awsKeyId = (prefix = "AKIA"): string => [prefix, body(16, "Q7RK2ZP9LW4XN8VB")].join("");
const keyHeader = (label: string): string => ["-----BEGIN", `${label}-----`].join(" ");
const GITHUB_TOKEN = token("ghp_", 36);
/** Long enough that work growing with the square of the length would take minutes. */
const HOSTILE_PATCH_LENGTH = 300_000;

function sourceFile(path: string, ...lines: string[]): FileInput {
  return buildFile({
    path,
    status: "added",
    additions: lines.length,
    deletions: 0,
    patch: [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`)].join("\n"),
  });
}

const run = (files: FileInput[], options?: unknown): ReturnType<typeof runRuleWith> =>
  runRuleWith(hardcodedSecretsRule, buildContext({ files }), options);

/** The kinds found on one line of a file. */
async function kindsIn(line: string, path = "src/a.ts", options?: unknown): Promise<string[]> {
  const findings = await run([sourceFile(path, line)], options);
  return findings.map((finding) => finding.evidence[0]?.value ?? "");
}

const ASSIGNMENT = "credential assignment";

describe("hardcoded-secrets: known formats", () => {
  it("points at the line and names the kind", async () => {
    const file = sourceFile("src/a.ts", "const a = 1;", `const t = "${GITHUB_TOKEN}";`);

    await expect(run([file])).resolves.toEqual([
      {
        confidence: 0.9,
        message: "This line looks like it contains a credential: GitHub token.",
        evidence: [{ label: "Looks like", value: "GitHub token" }],
        filePath: "src/a.ts",
        line: 2,
        suggestion: expect.stringContaining("stays in the branch's history") as string,
      },
    ]);
  });

  it.each([
    ["AWS access key ID", awsKeyId()],
    ["AWS access key ID", awsKeyId("ASIA")],
    ...["ghp_", "gho_", "ghu_", "ghr_", "ghs_"].map((prefix) => [
      "GitHub token",
      token(prefix, 36),
    ]),
    ["GitHub token", token("ghs_12345_", 60)],
    ["GitHub token", [token("github_pat_", 22), body(59)].join("_")],
    ...["glpat-", "gldt-", "glptt-", "glrt-"].map((prefix) => ["GitLab token", token(prefix, 20)]),
    ...["xoxb-", "xoxp-", "xapp-", "xwfp-", "xoxe-", "xoxe.xoxb-"].map((prefix) => [
      "Slack token",
      token(prefix, 40),
    ]),
    ...["sk_live_", "rk_live_", "sk_org_live_"].map((prefix) => [
      "Stripe live key",
      token(prefix, 24),
    ]),
    ["npm access token", token("npm_", 36)],
    ["Anthropic API key", token("sk-ant-api03-", 90)],
    ...["sk-proj-", "sk-svcacct-", "sk-admin-"].map((prefix) => [
      "OpenAI API key",
      token(prefix, 120),
    ]),
    ["OpenAI API key", ["sk-", body(20), "T3Blbk", "FJ", body(20)].join("")],
    ["Google API key", token("AIza", 35)],
  ])("reports a %s (case %#)", async (kind, value) => {
    await expect(kindsIn(`send("${value}")`)).resolves.toEqual([kind]);
  });

  it.each([
    "PRIVATE KEY",
    "RSA PRIVATE KEY",
    "EC PRIVATE KEY",
    "DSA PRIVATE KEY",
    "OPENSSH PRIVATE KEY",
    "ENCRYPTED PRIVATE KEY",
    "PGP PRIVATE KEY BLOCK",
  ])("reports the header of a %s", async (label) => {
    await expect(kindsIn(keyHeader(label), "deploy/key.txt")).resolves.toEqual(["private key"]);
  });

  it("reports a private key written on one line with escaped line breaks", async () => {
    const line = `{"key": "${keyHeader("PRIVATE KEY")}\\n${body(40)}\\n"}`;

    await expect(kindsIn(line, "service.json")).resolves.toEqual(["private key"]);
  });

  it.each([
    ["a comparison with a key header", `if (text.includes("${keyHeader("PRIVATE KEY")}")) {`],
    ["an elided private key", `KEY="${keyHeader("PRIVATE KEY")}\\n...\\n"`],
    ["a public key", keyHeader("PUBLIC KEY")],
    ["a prefix alone", 'if (value.startsWith("ghp_")) {'],
    ["a body that is too short", token("ghp_", 20)],
    ["an AWS ID that is too long", `${awsKeyId()}Q7`],
    ["a prefix inside a longer word", `x${GITHUB_TOKEN}`],
    ["a Stripe test key", token("sk_test_", 24)],
    ["a Stripe publishable key", token("pk_live_", 24)],
    ["the word example in a key ID", ["AKIAQ7RK2ZP9L", "EXAMPLE"].join("")],
    ["a run of x", `ghp_${"x".repeat(36)}`],
    ["one repeated character", `ghp_${"0".repeat(36)}`],
    ["a counting sequence", ["npm_", "123456789", body(27)].join("")],
    ["words", ["xoxb-", "this-is-where-the-token-goes"].join("")],
    ["a variable name", ["github_pat_", "for_the_nightly_release_of_all_packages"].join("")],
  ])("does not report %s", async (_name, line) => {
    await expect(kindsIn(line)).resolves.toEqual([]);
  });

  it("finds a token after a placeholder and after an escaped line break", async () => {
    const placeholder = `ghp_${"x".repeat(36)}`;

    await expect(kindsIn(`"${placeholder}", "${GITHUB_TOKEN}"`)).resolves.toHaveLength(1);
    await expect(kindsIn(`"line\\n${GITHUB_TOKEN}"`)).resolves.toHaveLength(1);
  });

  it("reports two kinds on one line, and one kind once", async () => {
    await expect(kindsIn(`${GITHUB_TOKEN} ${awsKeyId()} ${GITHUB_TOKEN}`)).resolves.toEqual([
      "AWS access key ID",
      "GitHub token",
    ]);
  });

  it("checks tests and documentation too", async () => {
    await expect(kindsIn(GITHUB_TOKEN, "tests/a.test.ts")).resolves.toHaveLength(1);
    await expect(kindsIn(GITHUB_TOKEN, "docs/setup.md")).resolves.toHaveLength(1);
  });

  it("is less certain about a Google key, which can be public", async () => {
    const [finding] = await run([sourceFile("src/a.ts", token("AIza", 35))]);

    expect(finding?.confidence).toBe(0.7);
  });
});

describe("hardcoded-secrets: assignments", () => {
  it("reports a lower confidence and severity than a known format", async () => {
    const [finding] = await run([sourceFile("src/a.ts", 'const dbPassword = "tr0ub4dor";')]);

    expect(finding).toMatchObject({ confidence: 0.5, severity: "medium", line: 1 });
    expect(finding?.message).toContain("looks like");
  });

  it.each([
    ["a constant", 'const password = "tr0ub4dor";'],
    ["a typed constant", 'const password: string = "tr0ub4dor";'],
    ["a property", "  clientSecret: 'tr0ub4dor',"],
    ["a quoted JSON name", '"db_password" : "tr0ub4dor"'],
    ["an index", 'config["password"] = "tr0ub4dor"'],
    ["a hash rocket", "'password' => 'tr0ub4dor'"],
    ["a short declaration", 'password := "tr0ub4dor"'],
    ["a commented-out line", '// password = "tr0ub4dor"'],
    ["a later assignment", 'login({ user: "ann", password: "tr0ub4dor" })'],
    ["a long token", `const API_KEY = "${body(32)}";`],
  ])("reports %s", async (_name, line) => {
    await expect(kindsIn(line)).resolves.toEqual([ASSIGNMENT]);
  });

  it.each([
    ["an unrelated name", 'const title = "tr0ub4dor";'],
    ["an environment reference", "const password = process.env.PASSWORD1;"],
    ["a call", "const password = createPassword1();"],
    ["an interpolation", "const password = `${prefix}tr0ub4dor`;"],
    ["a template slot", 'password = "<your-passw0rd>"'],
    ["a shell variable", 'password="$DB_PASS_1"'],
    ["a comparison", 'if (password === "tr0ub4dor") {'],
    ["a negative comparison", 'if (password != "tr0ub4dor") {'],
    ["changeme", 'password = "changeme123"'],
    ["an example", 'secret = "example-value-1"'],
    ["a label", 'password: "Password must have 8 characters"'],
    ["a translation key", 'password: "form.password.min8"'],
    ["a value without a digit", 'password = "correct-horse"'],
    ["a value without a letter", 'password = "8675309921"'],
    ["a short password", 'password = "abc12"'],
    ["a short token", 'pageToken = "page-token-2"'],
    ["an address", 'token = "https://auth.internal/v1/token"'],
    ["a resource name", 'secret = "arn:aws:ssm:us-east-1:1:x"'],
    ["a value that never ends", 'password = "tr0ub4dor'],
    ["an overlong value", `password = "${body(MAX_SECRET_VALUE_LENGTH + 1)}"`],
    ["an unquoted value in code", "password = tr0ub4dor"],
    ["an operator with no name", '= "tr0ub4dor"'],
  ])("does not report %s", async (_name, line) => {
    await expect(kindsIn(line)).resolves.toEqual([]);
  });

  it.each([
    [".env.production", "DB_PASSWORD=tr0ub4dor"],
    ["deploy/values.yaml", "  password: tr0ub4dor # rotate"],
    ["app.properties", "db.password = tr0ub4dor"],
  ])("reads an unquoted value in %s", async (path, line) => {
    await expect(kindsIn(line, path)).resolves.toEqual([ASSIGNMENT]);
  });

  it.each([
    ["a workflow expression", "password: ${{ secrets.DB_PASS1 }}"],
    ["prose", "password: tr0ub4dor is what we used"],
    ["nothing", "password:"],
    ["a value after a second name", "note: password: tr0ub4dor"],
    ["an overlong value", `password: ${body(MAX_SECRET_VALUE_LENGTH + 50)}`],
  ])("does not report %s in YAML", async (_name, line) => {
    await expect(kindsIn(line, "ci.yml")).resolves.toEqual([]);
  });

  it.each(["src/a.test.ts", "tests/a.py", "pkg/a_test.go", "README.md", ".env.example"])(
    "leaves out %s by default",
    async (path) => {
      await expect(kindsIn('password = "tr0ub4dor"', path)).resolves.toEqual([]);
    },
  );

  it("does not report a known format a second time", async () => {
    await expect(kindsIn(`const token = "${GITHUB_TOKEN}";`)).resolves.toEqual(["GitHub token"]);
  });
});

describe("hardcoded-secrets: what is reported", () => {
  it("never repeats any part of a value, or the name it was assigned to", async () => {
    const canary = "Canary7Wq9";
    const files = [
      sourceFile("src/a.ts", `const canaryNamePassword = "${canary}";`),
      sourceFile("src/b.ts", [GITHUB_TOKEN, canary].join("")),
      sourceFile("src/c.ts", awsKeyId()),
    ];
    const engine = createReviewEngine();

    const result = await engine.review(buildContext({ files }));

    const own = result.findings.filter((finding) => finding.ruleId === "hardcoded-secrets");
    expect(own).toHaveLength(3);
    const output = JSON.stringify(result);
    expect(output).not.toContain("canaryName");
    for (const value of [canary, GITHUB_TOKEN, awsKeyId()]) {
      for (let at = 0; at + 6 <= value.length; at += 1) {
        expect(output).not.toContain(value.slice(at, at + 6));
      }
    }
  });

  it("only looks at added lines", async () => {
    const patch = `@@ -1,2 +1,2 @@\n ${GITHUB_TOKEN}\n-${awsKeyId()}\n+const x = 1;`;
    const files = [
      buildFile({ path: "src/a.ts", additions: 1, deletions: 1, patch }),
      buildFile({ path: "src/no-patch.ts", status: "added", additions: 5, deletions: 0 }),
    ];

    await expect(run(files)).resolves.toEqual([]);
  });

  it("limits what one file can take, and lists the most certain first", async () => {
    const guesses = Array.from({ length: 8 }, () => 'password = "tr0ub4dor"');
    const files = [
      sourceFile("src/a.ts", ...guesses, awsKeyId()),
      sourceFile("src/b.ts", GITHUB_TOKEN),
    ];

    const findings = await run(files);

    expect(findings).toHaveLength(MAX_SECRET_FINDINGS_PER_FILE + 2);
    expect(findings.slice(0, 2).map((finding) => [finding.filePath, finding.line])).toEqual([
      ["src/a.ts", 9],
      ["src/b.ts", 1],
    ]);
    expect(findings.at(-1)).toEqual({
      confidence: 0.5,
      message: "4 more possible credentials were added and are not listed one by one.",
      evidence: [
        { label: "Listed individually", value: "6" },
        { label: "Not listed", value: "4" },
      ],
    });
  });

  it("honours maxFindings and uses the singular for one unlisted finding", async () => {
    const findings = await run([sourceFile("src/a.ts", GITHUB_TOKEN, GITHUB_TOKEN)], {
      maxFindings: 1,
    });

    expect(findings[1]?.message).toBe(
      "1 more possible credential was added and is not listed one by one.",
    );
  });
});

describe("hardcoded-secrets: options", () => {
  it("does not check excluded files at all", async () => {
    await expect(
      kindsIn(GITHUB_TOKEN, "public/firebase.ts", { exclude: ["public/**"] }),
    ).resolves.toEqual([]);
  });

  it("can switch the assignment check off without losing known formats", async () => {
    const options = { checkAssignments: false };

    await expect(kindsIn('password = "tr0ub4dor"', "src/a.ts", options)).resolves.toEqual([]);
    await expect(kindsIn(GITHUB_TOKEN, "src/a.ts", options)).resolves.toHaveLength(1);
  });

  it("replaces the files left out of the assignment check", async () => {
    const options = { assignmentExclude: ["src/**"] };

    await expect(kindsIn('password = "tr0ub4dor"', "src/a.ts", options)).resolves.toEqual([]);
    await expect(kindsIn('password = "tr0ub4dor"', "README.md", options)).resolves.toHaveLength(1);
  });

  it.each([
    { exclude: "src/**" },
    { exclude: ["{a"] },
    { assignmentExclude: [5] },
    { checkAssignments: "no" },
    { maxFindings: 0 },
    { maxFindings: 51 },
    { patterns: ["AKIA.*"] },
  ])("rejects the options %j", (options) => {
    expect(hardcodedSecretsRule.optionsSchema.safeParse(options).success).toBe(false);
  });
});

describe("hardcoded-secrets: hostile input", () => {
  it("reads the start of a very long line and no further", async () => {
    const padding = " ".repeat(MAX_SECRET_SCAN_LINE_LENGTH);

    await expect(kindsIn(`${GITHUB_TOKEN}${padding}`)).resolves.toHaveLength(1);
    await expect(kindsIn(`${padding}${GITHUB_TOKEN}`)).resolves.toEqual([]);
  });

  it.each([
    ["repeated prefixes", "ghp_"],
    ["prefixes with nearly a body", `ghp_${"a".repeat(35)} `],
    ["repeated key headers", keyHeader("PRIVATE KEY")],
    ["repeated names", "password:"],
    ["repeated names and quotes", 'password="'],
    ["short names", "pwd="],
    ["typed names", "pwd:a="],
    ["typed names and quotes", "pwd:a='"],
    ["empty values", "pwd=''"],
    ["operators", ":="],
    ["blanks", " "],
    ["one letter", "a"],
  ])("handles %s quickly, in one line and in many", async (_name, unit) => {
    const length = HOSTILE_PATCH_LENGTH;
    const oneLine = unit.repeat(Math.floor(length / unit.length));
    const line = unit.repeat(Math.floor(MAX_SECRET_SCAN_LINE_LENGTH / unit.length));
    const manyLines = Array.from({ length: Math.floor(length / (line.length + 2)) }, () => line);
    const files = [sourceFile("a.yaml", oneLine), sourceFile("b.yaml", ...manyLines)];
    const startedAt = performance.now();

    await run(files);

    expect(performance.now() - startedAt).toBeLessThan(2_000);
  });
});
