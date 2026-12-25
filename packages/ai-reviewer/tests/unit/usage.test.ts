import { describe, expect, it } from "vitest";
import {
  addUsage,
  aiPricesSchema,
  aiReviewUsageSchema,
  describeUsage,
  estimateCost,
  NO_USAGE,
  usageOfRequest,
  type AiReviewUsage,
} from "../../src/usage.js";

const counted = (inputTokens: number, outputTokens: number): AiReviewUsage =>
  usageOfRequest({ usage: { inputTokens, outputTokens } });

describe("counting usage", () => {
  it.each([
    ["no reply", undefined],
    ["a reply that says nothing", { text: "x" }],
    ["one number of the two", { usage: { inputTokens: 5 } }],
    ["a negative number", { usage: { inputTokens: -5, outputTokens: 1 } }],
    ["text", { usage: "many" }],
  ])("is unreported, and not zero, for %s", (_name, reply) => {
    const usage = usageOfRequest(reply);

    expect(usage).toEqual({ requests: 1, unreportedRequests: 1 });
    expect(usage).not.toHaveProperty("tokens");
  });

  it("keeps a zero that the provider did report", () => {
    expect(counted(0, 0).tokens).toEqual({ inputTokens: 0, outputTokens: 0 });
  });

  it("adds requests, and whole passes, in any order", () => {
    const first = addUsage(counted(100, 10), usageOfRequest(undefined));
    const second = addUsage(usageOfRequest(undefined), counted(50, 5));
    const total = addUsage(first, second);

    expect(first).toEqual({
      requests: 2,
      unreportedRequests: 1,
      tokens: { inputTokens: 100, outputTokens: 10 },
    });
    expect(total).toEqual({
      requests: 4,
      unreportedRequests: 2,
      tokens: { inputTokens: 150, outputTokens: 15 },
    });
    expect(addUsage(NO_USAGE, total)).toEqual(total);
    expect(addUsage(NO_USAGE, NO_USAGE)).toEqual(NO_USAGE);
    expect(aiReviewUsageSchema.parse(total)).toEqual(total);
  });
});

describe("prices", () => {
  it("reads plain decimal numbers", () => {
    expect(aiPricesSchema.parse({ inputPerMillion: "2.50", outputPerMillion: "15" })).toEqual({
      inputPerMillion: 2.5,
      outputPerMillion: 15,
    });
  });

  it.each(["", "-1", "1e3", "0x10", "$3", "3,50", ".5", "5.", " 3", "NaN", "Infinity", "100001"])(
    "refuses %j",
    (price) => {
      expect(
        aiPricesSchema.safeParse({ inputPerMillion: price, outputPerMillion: "1" }).success,
      ).toBe(false);
    },
  );

  it("applies each price to a million of its own tokens", () => {
    expect(
      estimateCost(
        { inputTokens: 2_000_000, outputTokens: 500_000 },
        { inputPerMillion: 3, outputPerMillion: 10 },
      ),
    ).toBe(11);
  });
});

describe("describing usage", () => {
  const prices = { inputPerMillion: 3, outputPerMillion: 15 };

  it("says nothing when no request was made", () => {
    expect(describeUsage(NO_USAGE, prices)).toBeUndefined();
  });

  it("gives requests and tokens, and no cost without prices", () => {
    expect(describeUsage(counted(12_345, 678))).toBe(
      "1 request to the AI model: 12,345 input and 678 output tokens.",
    );
  });

  it("says that nothing was reported, with or without prices", () => {
    const text = "1 request to the AI model; the provider reported no token counts.";

    expect(describeUsage(usageOfRequest(undefined))).toBe(text);
    expect(describeUsage(usageOfRequest(undefined), prices)).toBe(text);
  });

  it("adds an estimate at the prices given", () => {
    expect(describeUsage(counted(12_345, 678), prices)).toBe(
      "1 request to the AI model: 12,345 input and 678 output tokens. Estimated cost: 0.0472, at the prices given in the workflow.",
    );
  });

  it("says what a partial total leaves out", () => {
    const usage = addUsage(addUsage(counted(1_000_000, 0), counted(0, 0)), usageOfRequest(null));

    expect(describeUsage(usage, prices)).toBe(
      "3 requests to the AI model: 1,000,000 input and 0 output tokens, not counting 1 request without a reported count. Estimated cost of the counted tokens: 3.00, at the prices given in the workflow.",
    );
  });

  it("does not round a small cost to nothing, and shows a price of zero as zero", () => {
    expect(describeUsage(counted(1, 0), prices)).toContain("Estimated cost: less than 0.0001,");
    expect(describeUsage(counted(9, 9), { inputPerMillion: 0, outputPerMillion: 0 })).toContain(
      "Estimated cost: 0.00,",
    );
  });
});
