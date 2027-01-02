import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Usage, UsageFigures } from "../src/api/schemas.js";
import { fakeApi, ME, renderApp, type Answer } from "./helpers.js";

const HOSTED: UsageFigures = {
  source: "hosted",
  aiReviewCount: 14,
  unrecordedReviewCount: 0,
  requestCount: 14,
  unreportedRequestCount: 1,
  inputTokens: 182_340,
  outputTokens: 9_120,
};
const RUNNER: UsageFigures = {
  source: "runner",
  aiReviewCount: 6,
  unrecordedReviewCount: 0,
  requestCount: 1_071,
  unreportedRequestCount: 0,
  inputTokens: 12_482_340,
  outputTokens: 199_120,
};
const UNRECORDED: UsageFigures = {
  source: "hosted",
  aiReviewCount: 2,
  unrecordedReviewCount: 2,
  requestCount: null,
  unreportedRequestCount: null,
  inputTokens: null,
  outputTokens: null,
};
const REPOSITORY = { id: 2002, owner: "acme", name: "widgets" };

const USAGE: Usage = {
  days: 30,
  maxRows: 50,
  totals: [HOSTED, RUNNER],
  byDay: [
    { day: "2027-01-02", ...HOSTED },
    { day: "2027-01-02", ...RUNNER },
    { day: "2026-12-20", ...UNRECORDED },
  ],
  byRepository: [
    { repository: REPOSITORY, ...RUNNER },
    { repository: REPOSITORY, ...HOSTED },
  ],
  byModel: [
    { provider: "anthropic", model: "claude-test-1", ...RUNNER },
    { provider: "bedrock", model: "<b>model</b>", ...HOSTED },
  ],
};
const EMPTY: Usage = { ...USAGE, totals: [], byDay: [], byRepository: [], byModel: [] };

function open(usage: Answer = USAGE): ReturnType<typeof fakeApi> {
  const api = fakeApi({ "/api/me": ME, "/api/usage": usage });
  renderApp("/usage");
  return api;
}

const region = (name: string): Promise<HTMLElement> => screen.findByRole("region", { name });

const figuresOf = (container: HTMLElement): string[] =>
  [...container.querySelectorAll(".metric")].map(
    (metric) =>
      `${metric.querySelector("dt")?.textContent ?? ""}: ${metric.querySelector("dd")?.textContent ?? ""}`,
  );

const rowsOf = (container: HTMLElement): string[][] =>
  within(container)
    .getAllByRole("row")
    .slice(1)
    .map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.textContent));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the usage page", () => {
  it("is in the navigation and says what is loading", async () => {
    fakeApi({ "/api/me": ME, "/api/usage": USAGE });
    const answered = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      input === "/api/usage" ? new Promise<Response>(() => undefined) : answered(input, init),
    );

    renderApp("/usage");

    const navigation = await screen.findByRole("navigation", { name: "Main" });
    expect(within(navigation).getByRole("link", { current: "page" }).textContent).toBe("Usage");
    expect(screen.getByRole("status").textContent).toBe("Loading the usage…");
  });

  it("offers to try again when the figures cannot be loaded", async () => {
    const api = open(500);
    const retry = await screen.findByRole("button", { name: "Try again" });

    api.set("/api/usage", USAGE);
    fireEvent.click(retry);

    expect(await region("Reviews made by this service")).toBeDefined();
  });

  it("says when no model was asked in the period, and what it would take", async () => {
    open(EMPTY);

    expect(await screen.findByText("No AI reviews in the last 30 days")).toBeDefined();
    expect(screen.getByText(/A review counts here when an AI model was asked/)).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
    expect(document.querySelector(".metric")).toBeNull();
  });

  it("totals the service's own reviews and the runners' apart, with digits grouped", async () => {
    open();

    expect(figuresOf(await region("Reviews made by this service"))).toEqual([
      "AI reviews: 14",
      "Requests: 14",
      "No token count: 1",
      "Input tokens: 182,340",
      "Output tokens: 9,120",
    ]);
    expect(figuresOf(await region("Reviews reported by runners"))).toEqual([
      "AI reviews: 6",
      "Requests: 1,071",
      "No token count: 0",
      "Input tokens: 12,482,340",
      "Output tokens: 199,120",
    ]);
  });

  it("says where the figures come from, and that it knows no prices", async () => {
    open();

    const note = await screen.findByText(/These figures cover the last 30 days/);
    expect(note.textContent).toContain("Tokens are what the AI providers reported");
    expect(note.textContent).toContain("PR Buddy knows no prices, so it shows no cost");
    expect(note.textContent).toContain(
      "A runner's figures are what its run reported: this service has not checked them.",
    );
  });

  it("lists days, repositories and models, each split by who made the review", async () => {
    open();

    const hosted = ["This service", "14", "14", "1", "182,340", "9,120"];
    const runner = ["Runner", "6", "1,071", "0", "12,482,340", "199,120"];
    expect(rowsOf(await region("By day")).slice(0, 2)).toEqual([
      ["Jan 2, 2027", ...hosted],
      ["Jan 2, 2027", ...runner],
    ]);
    const repositories = await region("By repository");
    expect(rowsOf(repositories)).toEqual([
      ["acme/widgets", ...runner],
      ["acme/widgets", ...hosted],
    ]);
    expect(
      within(repositories).getAllByRole("link", { name: "acme/widgets" })[0]?.getAttribute("href"),
    ).toBe("/repositories/2002");
    // A model's name is text, whatever it contains.
    expect(rowsOf(await region("By model"))).toEqual([
      ["anthropic/claude-test-1", ...runner],
      ["bedrock/<b>model</b>", ...hosted],
    ]);
  });

  it("says in words what was not recorded, and never shows it as zero", async () => {
    open({ ...USAGE, totals: [UNRECORDED] });

    const totals = await region("Reviews made by this service");
    expect(figuresOf(totals)).toEqual([
      "AI reviews: 2",
      "Requests: Not recorded",
      "No token count: Not recorded",
      "Input tokens: Not reported",
      "Output tokens: Not reported",
    ]);
    expect(totals.textContent).toContain("was not recorded for 2 reviews");
    expect(rowsOf(await region("By day"))[2]).toEqual([
      "Dec 20, 2026",
      "This service",
      "2",
      "Not recorded",
      "Not recorded",
      "Not reported",
      "Not reported",
    ]);
  });

  it("says when only some of the requests were recorded", async () => {
    const partly = { ...HOSTED, unrecordedReviewCount: 1 };
    open({ ...USAGE, totals: [partly], byDay: [{ day: "2027-01-02", ...partly }] });

    const totals = await region("Reviews made by this service");
    expect(totals.textContent).toContain("for 1 review, so the requests shown do not cover it.");
    expect(rowsOf(await region("By day"))[0]?.[3]).toBe("14, not recorded for 1 review");
  });

  it("says that a list is limited only when it is full", async () => {
    open({ ...USAGE, maxRows: 2, byModel: USAGE.byModel.slice(0, 1) });

    expect((await region("By repository")).textContent).toContain(
      "At most 2 rows are shown, those with the most tokens.",
    );
    expect((await region("By model")).textContent).not.toContain("At most");
  });
});
