import { describe, expect, it } from "vitest";
import type { PassTools } from "../../src/check-pass.js";
import {
  LEAD_SYSTEM_PROMPT,
  RECHECK_SYSTEM_PROMPT,
  type LocatedFinding,
} from "../../src/prompt/build-lead-prompt.js";
import { recheckFindings, type RecheckOptions } from "../../src/recheck.js";
import { ReviewBudget } from "../../src/review-budget.js";
import { createScriptedToolProvider, type ScriptedTurn } from "../../src/scripted-provider.js";
import { TOOL_LOOP_LIMITS } from "../../src/tool-loop.js";
import { contextWith } from "../helpers/context.js";

const claim = (line: number, message = "It fails."): LocatedFinding => ({
  ruleId: "ai-review",
  severity: "medium",
  confidence: 0.5,
  message,
  evidence: [{ label: "Basis", value: "V" }],
  filePath: "src/loader.ts",
  line,
});

/** Tools with a record that already holds lines 1 and 2, as if they had been read. */
function toolsWithRecord(): PassTools {
  return {
    tools: [],
    evidence: {
      addLine: () => undefined,
      hasLine: (path, line) => path === "src/loader.ts" && line <= 2,
      hasFile: () => true,
    },
  };
}

async function run(turns: readonly ScriptedTurn[], overrides: Partial<RecheckOptions> = {}) {
  const provider = createScriptedToolProvider(turns);
  const result = await recheckFindings({
    provider,
    context: contextWith(),
    findings: [claim(1), claim(2), claim(3), claim(1, "Undecided.")],
    tools: toolsWithRecord(),
    limits: TOOL_LOOP_LIMITS,
    ...overrides,
  });
  return { ...result, provider };
}

const decides = (...decisions: unknown[]): string => JSON.stringify({ decisions });

describe("looking again at earlier findings", () => {
  it("counts a decision only for a line that was read", async () => {
    const { report, verdicts, provider } = await run([
      decides(
        { id: "e1", decision: "keep" },
        { id: "e2", decision: "drop" },
        { id: "e3", decision: "drop" },
        { id: "e9", decision: "drop" },
      ),
    ]);

    expect(verdicts).toEqual(["kept", "rejected", "unchecked", "unchecked"]);
    expect(report).toMatchObject({ pass: "recheck", status: "completed", stop: "answered" });
    expect(provider.turnRequests[0]?.system).toBe(RECHECK_SYSTEM_PROMPT);
    expect(RECHECK_SYSTEM_PROMPT).not.toBe(LEAD_SYSTEM_PROMPT);
  });

  it("sends the claims as data and none of the code", async () => {
    const { provider } = await run([decides()]);
    const first = provider.turnRequests[0];
    const text = first?.messages[0]?.role === "user" ? first.messages[0].text : "";

    expect(JSON.parse(text)).toMatchObject({
      candidates: [{ id: "e1", claim: "It fails." }, {}, {}, {}],
    });
    expect(text).not.toContain("return read()");
    expect(first?.system).not.toContain("It fails.");
  });

  it.each<[string, ScriptedTurn, string]>([
    ["fails", () => Promise.reject(new Error("CANARY")), "provider-error"],
    ["answers something else", "CANARY", "invalid-response"],
  ])("decides nothing when the model %s", async (_what, turn, failureReason) => {
    const { report, verdicts } = await run([turn]);

    expect(report).toMatchObject({ status: "failed", failureReason });
    expect(new Set(verdicts)).toEqual(new Set(["unchecked"]));
    expect(JSON.stringify(report)).not.toContain("CANARY");
  });

  it("asks nothing when there is nothing to check, no file to send or no budget", async () => {
    for (const [overrides, status] of [
      [{ findings: [] }, "not-needed"],
      [{ context: contextWith({ files: [] }) }, "not-needed"],
      [{ limits: undefined }, "no-budget"],
    ] as const) {
      const { report, verdicts, provider } = await run([], overrides);
      expect(report.status).toBe(status);
      expect(verdicts.every((verdict) => verdict === "unchecked")).toBe(true);
      expect(provider.turnRequests).toHaveLength(0);
    }
  });
});

describe("the budget of a review", () => {
  it("shares what is left, and never goes below nothing", () => {
    let time = 0;
    const budget = new ReviewBudget(
      { maxRequests: 21, maxTokens: 1_000, maxStepOutputTokens: 10, timeoutMs: 1_000 },
      () => time,
    );

    expect(budget.shareOf(2)).toEqual({
      maxSteps: 9,
      maxTokens: 500,
      maxStepOutputTokens: 10,
      timeoutMs: 500,
    });
    budget.add({
      requests: 3,
      unreportedRequests: 0,
      tokens: { inputTokens: 1_100, outputTokens: 10 },
    });
    time = 400;
    expect(budget.remaining()).toMatchObject({ maxRequests: 18, maxTokens: 0, timeoutMs: 600 });
    time = 5_000;
    expect(budget.remaining().timeoutMs).toBe(0);
    expect(budget.shareOf(1)).toBeUndefined();
  });
});
