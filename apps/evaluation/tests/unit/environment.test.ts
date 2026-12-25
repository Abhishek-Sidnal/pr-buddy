import { describe, expect, it } from "vitest";
import { readProviderEnvironment } from "../../src/environment.js";

const VALID = { AI_PROVIDER: "anthropic", AI_MODEL: "model-1", AI_API_KEY: "KEY-CANARY" };

describe("readProviderEnvironment", () => {
  it("reads the provider, and takes an empty variable for one that is not set", () => {
    expect(readProviderEnvironment({ ...VALID, AI_BASE_URL: "", CI: "" })).toMatchObject({
      ok: true,
      settings: { provider: "anthropic", model: "model-1", apiKey: "KEY-CANARY" },
    });
  });

  it("refuses to run in CI, whatever else is set", () => {
    const result = readProviderEnvironment({ ...VALID, CI: "true" });

    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.problem).toContain("does not run in CI");
  });

  it("asks for a provider", () => {
    const result = readProviderEnvironment({});

    expect(!result.ok && result.problem).toContain("Set AI_PROVIDER");
  });

  it("names the variables that are wrong and never a value", () => {
    const result = readProviderEnvironment({
      ...VALID,
      AI_PROVIDER: "PROVIDER-CANARY",
      AI_BASE_URL: "http://URL-CANARY.example.com",
    });

    const problem = result.ok ? "" : result.problem;
    expect(problem).toContain("AI_PROVIDER: ");
    expect(problem).toContain("AI_BASE_URL: ");
    expect(problem).not.toContain("CANARY");
  });
});
