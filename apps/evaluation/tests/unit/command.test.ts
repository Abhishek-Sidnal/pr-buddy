import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createScriptedToolProvider,
  type ScriptedToolProvider,
  type ScriptedTurn,
} from "@pr-buddy/ai-reviewer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCommand, USAGE } from "../../src/command.js";
import { scorecardSchema, type Scorecard } from "../../src/scorecard.schema.js";
import { caseFiles, createTempFolder, removeTempFolders } from "../helpers/temp-folder.js";

const VARIABLES = { AI_PROVIDER: "anthropic", AI_MODEL: "model-1", AI_API_KEY: "KEY-CANARY" };

/** A clean change to a document, about which today's rules have nothing to say. */
const CLEAN = {
  "case.json": JSON.stringify({
    category: "clean",
    title: "Explain the setup",
    description: "New colleagues kept asking how to start it.",
    labels: [],
  }),
  "change.diff":
    "diff --git b/docs/a.md b/docs/a.md\n--- /dev/null\n+++ b/docs/a.md\n@@ -0,0 +1 @@\n+Start it.\n",
  "files/docs/a.md": "Start it.\n",
  "files/src/helper.ts": "HELPER-FILE-CANARY\n",
};

let root: string;
let output: string;
let errors: string;
let providers: ScriptedToolProvider[];

beforeEach(async () => {
  root = await createTempFolder(
    Object.fromEntries(
      Object.entries({ ...caseFiles("a-key"), ...caseFiles("b-clean", CLEAN) }).map(
        ([path, text]) => [`cases/${path}`, text],
      ),
    ),
  );
  output = "";
  errors = "";
  providers = [];
});

afterEach(removeTempFolders);

/** Runs the command. `scripts` holds the model's turns for each case, in order. */
async function run(
  args: readonly string[],
  scripts: readonly (readonly ScriptedTurn[])[] = [],
  variables: Readonly<Record<string, string>> = VARIABLES,
): Promise<number> {
  return runCommand(args, {
    variables,
    root,
    writeOutput: (text) => {
      output += text;
    },
    writeError: (text) => {
      errors += text;
    },
    createProvider: () => {
      const provider = createScriptedToolProvider(scripts[providers.length] ?? [], {
        name: "anthropic",
        model: "model-1",
      });
      providers.push(provider);
      return provider;
    },
  });
}

async function readScorecard(path: string): Promise<Scorecard> {
  return scorecardSchema.parse(JSON.parse(await readFile(join(root, path), "utf8")));
}

const answer = (filePath: string, line: number): ScriptedTurn => ({
  text: JSON.stringify({
    findings: [{ message: "REPLY-CANARY is wrong.", severity: "high", filePath, line }],
  }),
  toolCalls: [],
  usage: { inputTokens: 1_000, outputTokens: 50 },
});

describe("the rules-only command", () => {
  it("prints the table and writes the JSON document", async () => {
    expect(await run(["rules", "--json", "results/today.json"])).toBe(0);

    expect(output).toContain("# Evaluation: rules only");
    expect(output).toContain("| hardcoded-credential | 1 | 1 | 0 | 1 |");
    expect(output).not.toContain("AI reviews");
    expect(await readScorecard("results/today.json")).toMatchObject({
      mode: "rules",
      total: { cases: 2, problems: 1 },
    });
    expect(providers).toHaveLength(0);
  });

  it("records the baseline only when told to", async () => {
    await run(["rules"]);
    await expect(readScorecard("baseline/rules.json")).rejects.toThrow();

    await run(["rules", "--update-baseline"]);
    expect((await readScorecard("baseline/rules.json")).mode).toBe("rules");
    expect(await readFile(join(root, "baseline/rules.md"), "utf8")).toContain("# Evaluation");
  });

  it.each([
    [[]],
    [["other"]],
    [["rules", "--unknown"]],
    [["rules", "--case", "a-key"]],
    [["ai", "--update-baseline"]],
  ])("explains itself when called with %j", async (args) => {
    expect(await run(args)).toBe(2);
    expect(errors).toBe(USAGE);
    expect(output).toBe("");
  });
});

describe("the command with an AI reviewer", () => {
  it("scores what a model reports after reading the case's files, with its tokens", async () => {
    const code = await run(
      ["ai", "--json", "ai.json"],
      [
        [answer("src/client.ts", 1)],
        [
          {
            text: "",
            toolCalls: [{ id: "1", name: "read_file", input: { path: "src/helper.ts" } }],
            usage: { inputTokens: 500, outputTokens: 10 },
          },
          answer("src/helper.ts", 1),
        ],
      ],
    );

    expect(code).toBe(0);
    const scorecard = await readScorecard("ai.json");
    expect(scorecard).toMatchObject({
      mode: "ai",
      model: "anthropic/model-1",
      total: { problems: 1, found: 1, missed: 0, cleanCases: 1, cleanCasesReported: 1 },
    });
    expect(scorecard.cases[0]?.matched).toEqual([
      { ruleId: "ai-review", path: "src/client.ts", line: 1 },
    ]);
    expect(scorecard.cases[1]).toMatchObject({
      unmatched: [{ ruleId: "ai-review", path: "src/helper.ts", line: 1 }],
      ai: {
        status: "completed",
        ending: "answered",
        requestCount: 2,
        toolCallCount: 1,
        inputTokens: 1_500,
        outputTokens: 60,
      },
    });
    expect(output).toContain("| **Total** | 2 of 2 completed | 3 | 1 | 2500 | 110 | 0 |");
    expect(errors).toBe("a-key: completed, 1050 tokens\nb-clean: completed, 1560 tokens\n");
    // The model really read the file through the runner's tool.
    expect(JSON.stringify(providers[1]?.turnRequests)).toContain("HELPER-FILE-CANARY");
  });

  it("never prints or stores a prompt, a reply, a finding's text, a key or an error message", async () => {
    await run(
      ["ai", "--json", "ai.json"],
      [[answer("src/client.ts", 1)], [() => Promise.reject(new Error("PROVIDER-CANARY"))]],
    );

    const written = output + errors + (await readFile(join(root, "ai.json"), "utf8"));
    expect(written).not.toContain("CANARY");
    expect(written).not.toContain("The key is in the source");
    expect(written).not.toContain("Explain the setup");
  });

  it("says that a run is incomplete and fails when a review did not complete", async () => {
    const code = await run(
      ["ai", "--json", "ai.json"],
      [["not JSON"], [() => Promise.reject(new TypeError("no"))]],
    );

    expect(code).toBe(1);
    expect(output).toContain("**Incomplete run:** 2 of 2 AI reviews did not complete");
    expect(output).toContain("The provider reported no tokens for 2 case(s)");
    expect(output).toContain("failed, provider-error, TypeError");
    expect((await readScorecard("ai.json")).cases[0]?.ai).toMatchObject({
      status: "failed",
      ending: "invalid-response",
    });
  });

  it("can be limited to one case", async () => {
    expect(await run(["ai", "--case", "b-clean"], [['{"findings": []}']])).toBe(0);

    expect(providers).toHaveLength(1);
    expect(output).toContain("b-clean");
    expect(output).not.toContain("a-key");
  });

  it("asks no model for an unknown case, without a provider, or in CI", async () => {
    expect(await run(["ai", "--case", "nothing"])).toBe(2);
    expect(errors).toContain("No such case: nothing");
    expect(await run(["ai"], [], {})).toBe(2);
    expect(await run(["ai"], [], { ...VARIABLES, CI: "true" })).toBe(2);

    expect(providers).toHaveLength(0);
    expect(output).toBe("");
  });
});
