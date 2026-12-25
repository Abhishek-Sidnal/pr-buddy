import { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";
import {
  listCodeScanningAlerts,
  MAX_ALERT_PAGES,
  MAX_ANALYSED_COMMITS,
  MAX_CODE_SCANNING_RESPONSE_BYTES,
} from "../../src/api/code-scanning.js";
import { createWorkflowRepositoryClient } from "../../src/api/octokit-client.js";

const HEAD = "b".repeat(40);
const BASE = "a".repeat(40);
const MERGE = "c".repeat(40);
const OLD_MERGE = "d".repeat(40);
const MERGE_REF = "refs/pull/7/merge";
const HEAD_REF = "refs/pull/7/head";
const NEXT = { link: '<https://evil.example/steal?page=2>; rel="next"' };

const ignore = (): void => undefined;
const silent = { debug: ignore, info: ignore, warn: ignore, error: ignore };

const analysis = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  ref: MERGE_REF,
  commit_sha: MERGE,
  analysis_key: ".github/workflows/codeql.yml:analyze",
  category: "/language:javascript",
  environment: "{}",
  error: "",
  warning: "",
  tool: { name: "CodeQL", version: "2.0.0", guid: null },
  ...overrides,
});

const alert = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  number: 5,
  state: "open",
  html_url: "https://evil.example/URL-CANARY",
  rule: {
    id: "js/sql-injection",
    severity: "error",
    security_severity_level: "high",
    description: "DESCRIPTION-CANARY",
    help: "HELP-CANARY",
  },
  tool: { name: "CodeQL" },
  most_recent_instance: {
    ref: MERGE_REF,
    state: "open",
    message: { text: "MESSAGE-CANARY" },
    location: { path: "src/db.ts", start_line: 12, end_line: 12 },
  },
  ...overrides,
});

const ALERT = {
  number: 5,
  url: "https://github.com/acme/widgets/security/code-scanning/5",
  toolName: "CodeQL",
  ruleId: "js/sql-injection",
  severity: "high",
  path: "src/db.ts",
  line: 12,
};
const CURRENT = [{ name: "CodeQL", analysed: "reviewed-commit" }];

interface Scenario {
  analyses?: unknown;
  /** Pages of alerts in order; the last is repeated. */
  alerts?: (() => Response)[];
  /** The parents of each commit that can be looked up. */
  parents?: Record<string, string[]>;
}

const json = (body: unknown, init?: ResponseInit) => (): Response => Response.json(body, init);

/** GitHub with the given data, recording every address asked for. */
function github(scenario: Scenario): { urls: URL[]; fetch: typeof fetch } {
  const urls: URL[] = [];
  const parents = scenario.parents ?? { [MERGE]: [BASE, HEAD], [OLD_MERGE]: [BASE, BASE] };
  const pages = scenario.alerts ?? [json([alert()])];
  let alertRequests = 0;
  return {
    urls,
    fetch: (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      urls.push(url);
      if (url.pathname.endsWith("/code-scanning/analyses")) {
        return Promise.resolve(Response.json(scenario.analyses ?? [analysis()]));
      }
      if (url.pathname.endsWith("/code-scanning/alerts")) {
        alertRequests += 1;
        const page = pages[Math.min(alertRequests, pages.length) - 1];
        return page === undefined
          ? Promise.reject(new Error("No page was prepared."))
          : Promise.resolve(page());
      }
      const found = parents[url.pathname.split("/").at(-1) ?? ""];
      return Promise.resolve(
        found === undefined
          ? Response.json({ message: "BODY-CANARY" }, { status: 404 })
          : Response.json({ parents: found.map((sha) => ({ sha })) }),
      );
    },
  };
}

const ask = (
  fetchFake: typeof fetch,
  timeoutMs?: number,
): ReturnType<typeof listCodeScanningAlerts> =>
  listCodeScanningAlerts(new Octokit({ request: { fetch: fetchFake }, log: silent }), {
    owner: "acme",
    repo: "widgets",
    pullRequestNumber: 7,
    headSha: HEAD,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });

const alertUrls = (urls: readonly URL[]): URL[] =>
  urls.filter((url) => url.pathname.endsWith("/alerts"));

describe("asking for code scanning alerts", () => {
  it("asks GitHub alone, about this pull request, and keeps only what may be published", async () => {
    const { urls, fetch } = github({});

    const report = await ask(fetch);

    expect(report).toEqual({ tools: CURRENT, alerts: [ALERT], isIncomplete: false });
    expect(JSON.stringify(report)).not.toContain("CANARY");
    expect(new Set(urls.map((url) => url.origin))).toEqual(new Set(["https://api.github.com"]));
    expect(urls[0]?.searchParams.get("pr")).toBe("7");
    const [first] = alertUrls(urls);
    expect(first?.searchParams.get("ref")).toBe(MERGE_REF);
    expect(first?.searchParams.get("state")).toBe("open");
  });

  it("prints nothing and does not retry, whether GitHub answers or refuses", async () => {
    const spies = (["debug", "info", "log", "warn", "error"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(ignore),
    );
    const { urls, fetch } = github({ alerts: [json({ message: "BODY-CANARY" }, { status: 503 })] });
    const client = createWorkflowRepositoryClient({
      token: "TOKEN-CANARY",
      owner: "acme",
      repo: "widgets",
      fetch,
    });

    await expect(client.listCodeScanningAlerts(7, HEAD)).rejects.toMatchObject({ status: 503 });

    expect(urls).toHaveLength(2);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it("leaves out alerts that are not open, here or on the pull request", async () => {
    const instance = { state: "fixed", location: { path: "src/db.ts" } };
    const { fetch } = github({
      alerts: [json([alert({ state: "dismissed" }), alert({ most_recent_instance: instance })])],
    });

    await expect(ask(fetch)).resolves.toEqual({ tools: CURRENT, alerts: [], isIncomplete: false });
  });

  it("lists the most severe first, by security level or else by the rule's severity", async () => {
    const rules = [
      { severity: "note" },
      { severity: "SEVERITY-CANARY", security_severity_level: null },
      { severity: "warning", security_severity_level: "critical" },
      { severity: "error" },
    ];
    const { fetch } = github({
      alerts: [json(rules.map((rule, index) => alert({ number: index + 1, rule })))],
    });

    const { alerts } = await ask(fetch);

    expect(alerts.map(({ severity }) => severity)).toEqual([
      "critical",
      "error",
      "note",
      "unknown",
    ]);
    expect(alerts[0]?.ruleId).toBe("");
  });

  it("accepts an alert without a place", async () => {
    const { fetch } = github({ alerts: [json([alert({ most_recent_instance: {} })])] });

    const { alerts } = await ask(fetch);

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).not.toHaveProperty("path");
    expect(alerts[0]).not.toHaveProperty("line");
  });

  it.each<[string, unknown]>([
    ["a number that is not one", alert({ number: "5/../x" })],
    ["a rule of absurd length", alert({ rule: { id: "x".repeat(5_000) } })],
    ["a state it does not know", alert({ state: "new" })],
    ["an alert that is not an object", 7],
  ])("drops %s, keeps the rest and says it is incomplete", async (_name, broken) => {
    const { fetch } = github({ alerts: [json([broken, alert()])] });

    await expect(ask(fetch)).resolves.toMatchObject({ alerts: [ALERT], isIncomplete: true });
  });
});

describe("whether there is an analysis, and of which commit", () => {
  it("reports no tools when there is none, and asks for no alerts", async () => {
    const { urls, fetch } = github({ analyses: [] });
    const notFound = json({ message: "no analysis found" }, { status: 404 });

    const nothing = { tools: [], alerts: [], isIncomplete: false };
    await expect(ask(fetch)).resolves.toEqual(nothing);
    await expect(ask(() => Promise.resolve(notFound()))).resolves.toEqual(nothing);
    expect(urls).toHaveLength(1);
  });

  it.each<[string, string, string[] | undefined, string]>([
    ["the head itself", HEAD, undefined, "reviewed-commit"],
    ["GitHub's merge of the head", MERGE, [BASE, HEAD], "reviewed-commit"],
    ["the merge of an older head", MERGE, [BASE, OLD_MERGE], "other-commit"],
    ["a later commit on the branch", MERGE, [HEAD], "other-commit"],
    ["a later merge into the branch", MERGE, [HEAD, BASE], "other-commit"],
    ["a commit GitHub does not know", MERGE, undefined, "unknown"],
  ])("recognises %s", async (_name, sha, parents, analysed) => {
    const { fetch } = github({
      analyses: [analysis({ commit_sha: sha })],
      parents: parents === undefined ? {} : { [sha]: parents },
    });

    await expect(ask(fetch)).resolves.toMatchObject({ tools: [{ name: "CodeQL", analysed }] });
  });

  it("does not trust a commit it cannot read", async () => {
    const { fetch } = github({});
    const broken: typeof fetch = (input, init) =>
      (input instanceof Request ? input.url : new URL(input).href).includes("/git/commits/")
        ? Promise.resolve(Response.json({ parents: "x" }))
        : fetch(input, init);

    await expect(ask(broken)).resolves.toMatchObject({ tools: [{ analysed: "unknown" }] });
  });

  it("uses the newest analysis of each configuration", async () => {
    const { fetch } = github({ analyses: [analysis(), analysis({ commit_sha: OLD_MERGE })] });

    await expect(ask(fetch)).resolves.toMatchObject({ tools: CURRENT });
  });

  it("says another commit when that is true of any configuration of a tool", async () => {
    const { fetch } = github({
      analyses: [
        analysis(),
        analysis({ category: "/language:go", commit_sha: "e".repeat(40) }),
        analysis({ category: "/language:python", commit_sha: OLD_MERGE }),
        analysis({ tool: { name: "Semgrep" }, commit_sha: HEAD }),
      ],
    });

    const { tools } = await ask(fetch);

    expect(tools).toEqual([
      { name: "CodeQL", analysed: "other-commit" },
      { name: "Semgrep", analysed: "reviewed-commit" },
    ]);
  });

  it("looks up a limited number of commits", async () => {
    const shas = Array.from({ length: MAX_ANALYSED_COMMITS + 1 }, (_, index) =>
      String(index).repeat(40),
    );
    const { urls, fetch } = github({
      analyses: shas.map((sha) => analysis({ commit_sha: sha, tool: { name: `tool-${sha[0]}` } })),
      parents: Object.fromEntries(shas.map((sha) => [sha, [BASE, HEAD]])),
    });

    const { tools } = await ask(fetch);

    expect(tools.at(-1)?.analysed).toBe("unknown");
    expect(urls.filter((url) => url.pathname.includes("/git/commits/"))).toHaveLength(
      MAX_ANALYSED_COMMITS,
    );
  });

  it("asks for the alerts of both references a pull request can have, each alert once", async () => {
    const { urls, fetch } = github({ analyses: [analysis(), analysis({ ref: HEAD_REF })] });

    await expect(ask(fetch)).resolves.toMatchObject({ alerts: [ALERT] });
    expect(alertUrls(urls).map((url) => url.searchParams.get("ref"))).toEqual([
      MERGE_REF,
      HEAD_REF,
    ]);
  });

  it.each<[string, unknown]>([
    ["one it cannot read", { ref: MERGE_REF }],
    ["one of another reference", analysis({ ref: "refs/heads/main", tool: { name: "Other" } })],
    ["one GitHub reports a problem with", analysis({ category: "x", error: "ERROR-CANARY" })],
  ])("says it is incomplete when there is %s beside a good one", async (_name, other) => {
    const { fetch } = github({ analyses: [other, analysis()] });

    const report = await ask(fetch);

    expect(report).toMatchObject({ tools: CURRENT, isIncomplete: true });
    expect(JSON.stringify(report)).not.toContain("CANARY");
  });

  it("never takes unreadable analyses for none", async () => {
    const { fetch } = github({ analyses: [{ BODY: "CANARY" }] });

    await expect(ask(fetch)).rejects.toMatchObject({ name: "CodeScanningUnreadable" });
  });
});

describe("limits on reading alerts", () => {
  it("asks for the next page by number and never follows the address in the reply", async () => {
    const { urls, fetch } = github({
      alerts: [json([alert()], { headers: NEXT }), json([alert({ number: 6 })])],
    });

    const { alerts, isIncomplete } = await ask(fetch);

    expect(alerts.map(({ number }) => number)).toEqual([5, 6]);
    expect(isIncomplete).toBe(false);
    expect(alertUrls(urls).map((url) => url.searchParams.get("page"))).toEqual(["1", "2"]);
    expect(urls.every((url) => url.origin === "https://api.github.com")).toBe(true);
  });

  it("keeps what it has when a later page fails", async () => {
    const { fetch } = github({
      alerts: [json([alert()], { headers: NEXT }), json({ message: "no" }, { status: 500 })],
    });

    await expect(ask(fetch)).resolves.toMatchObject({ alerts: [ALERT], isIncomplete: true });
  });

  it("stops at the limit on pages, over all references", async () => {
    const { urls, fetch } = github({
      analyses: [analysis(), analysis({ ref: HEAD_REF })],
      alerts: [json([alert()], { headers: NEXT })],
    });

    await expect(ask(fetch)).resolves.toMatchObject({ isIncomplete: true });
    expect(alertUrls(urls)).toHaveLength(MAX_ALERT_PAGES);
  });
});

describe("an answer that cannot be used", () => {
  it.each([401, 403, 500, 503])("rejects on %d", async (status) => {
    await expect(
      ask(() => Promise.resolve(Response.json({ message: "no" }, { status }))),
    ).rejects.toMatchObject({ status });
  });

  it.each<[string, string, () => Response]>([
    ["is not a list", "CodeScanningUnreadable", json({ BODY: "CANARY" })],
    ["is not JSON", "CodeScanningUnreadable", () => new Response("BODY-CANARY {")],
    [
      "is too large",
      "CodeScanningTooLarge",
      () => new Response(" ".repeat(MAX_CODE_SCANNING_RESPONSE_BYTES + 1)),
    ],
  ])("rejects, quoting nothing, when it %s", async (_name, errorName, reply) => {
    const error: unknown = await ask(() => Promise.resolve(reply())).catch(
      (reason: unknown) => reason,
    );

    expect(error).toMatchObject({ name: errorName });
    expect(String(error)).not.toContain("CANARY");
  });

  it("gives up when GitHub is slow", async () => {
    const neverAnswers: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });

    await expect(ask(neverAnswers, 20)).rejects.toMatchObject({ name: "CodeScanningTimeout" });
  });
});
