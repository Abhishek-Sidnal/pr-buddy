import { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";
import {
  compareDependencies,
  MAX_DEPENDENCY_CHANGES,
  MAX_DEPENDENCY_PAGES,
  MAX_DEPENDENCY_RESPONSE_BYTES,
} from "../../src/api/dependency-review.js";
import { createWorkflowRepositoryClient } from "../../src/api/octokit-client.js";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const PATH = `/repos/acme/widgets/dependency-graph/compare/${BASE}...${HEAD}`;
const NEXT = { link: '<https://evil.example/steal?page=2>; rel="next"' };
const FIRST_ID = "GHSA-35jh-r3h4-6jhm";
const SECOND_ID = "GHSA-29mw-wpgm-hmr9";

const vulnerability = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  severity: "high",
  advisory_ghsa_id: FIRST_ID,
  advisory_summary: "SUMMARY-CANARY",
  advisory_url: "https://evil.example/URL-CANARY",
  ...overrides,
});

const change = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  change_type: "added",
  manifest: "package-lock.json",
  ecosystem: "npm",
  name: "lodash",
  version: "4.17.20",
  package_url: "pkg:npm/lodash@4.17.20",
  license: null,
  source_repository_url: null,
  scope: "runtime",
  vulnerabilities: [vulnerability()],
  ...overrides,
});

const LODASH = {
  ecosystem: "npm",
  name: "lodash",
  version: "4.17.20",
  manifest: "package-lock.json",
  ghsaId: FIRST_ID,
  severity: "high",
};

/** Answers with each reply in turn, repeating the last, and records the addresses asked for. */
function answering(...replies: (() => Response)[]): { urls: URL[]; fetch: typeof fetch } {
  const urls: URL[] = [];
  return {
    urls,
    fetch: (input) => {
      urls.push(new URL(input instanceof Request ? input.url : input));
      const reply = replies[Math.min(urls.length, replies.length) - 1];
      return reply === undefined
        ? Promise.reject(new Error("No reply was prepared."))
        : Promise.resolve(reply());
    },
  };
}

const ignore = (): void => undefined;
const silent = { debug: ignore, info: ignore, warn: ignore, error: ignore };

const json = (body: unknown, init?: ResponseInit) => (): Response => Response.json(body, init);

const ask = (fetchFake: typeof fetch, timeoutMs?: number): ReturnType<typeof compareDependencies> =>
  compareDependencies(new Octokit({ request: { fetch: fetchFake }, log: silent }), {
    owner: "acme",
    repo: "widgets",
    baseSha: BASE,
    headSha: HEAD,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });

describe("comparing dependencies", () => {
  it("asks GitHub alone, for the two commits, and keeps only what may be published", async () => {
    const { urls, fetch } = answering(json([change()]));

    await expect(ask(fetch)).resolves.toEqual({ advisories: [LODASH], isIncomplete: false });
    expect(urls.map((url) => [url.origin, decodeURIComponent(url.pathname)])).toEqual([
      ["https://api.github.com", PATH],
    ]);
  });

  it("is what the workflow's client does, without a retry", async () => {
    const { urls, fetch } = answering(json({ message: "BODY-CANARY" }, { status: 503 }));
    const client = createWorkflowRepositoryClient({
      token: "t",
      owner: "acme",
      repo: "widgets",
      fetch,
    });

    await expect(client.compareDependencies(BASE, HEAD)).rejects.toMatchObject({ status: 503 });
    expect(urls).toHaveLength(1);
  });

  it("prints nothing, whether GitHub answers or refuses", async () => {
    const spies = (["debug", "info", "log", "warn", "error"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(ignore),
    );
    const { fetch } = answering(
      json([change({ name: "NAME-CANARY" })]),
      json({ message: "BODY-CANARY" }, { status: 403 }),
    );
    const client = createWorkflowRepositoryClient({
      token: "TOKEN-CANARY",
      owner: "acme",
      repo: "widgets",
      fetch,
    });

    await client.compareDependencies(BASE, HEAD);
    await expect(client.compareDependencies(BASE, HEAD)).rejects.toMatchObject({ status: 403 });

    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it("says nothing about removed versions or versions without an advisory", async () => {
    const { fetch } = answering(
      json([change({ change_type: "removed" }), change({ vulnerabilities: [] })]),
    );

    await expect(ask(fetch)).resolves.toEqual({ advisories: [], isIncomplete: false });
  });

  it("lists each advisory once, most severe first", async () => {
    const { fetch } = answering(
      json([
        change({
          vulnerabilities: [
            vulnerability({ severity: "low" }),
            vulnerability({ severity: "critical", advisory_ghsa_id: SECOND_ID }),
          ],
        }),
        change({ vulnerabilities: [vulnerability({ severity: "low" })] }),
      ]),
    );

    const { advisories } = await ask(fetch);

    expect(advisories.map(({ severity, ghsaId }) => [severity, ghsaId])).toEqual([
      ["critical", SECOND_ID],
      ["low", FIRST_ID],
    ]);
  });

  it("does not repeat a severity it does not know", async () => {
    const { fetch } = answering(
      json([change({ vulnerabilities: [vulnerability({ severity: "SEVERITY-CANARY" })] })]),
    );

    await expect(ask(fetch)).resolves.toMatchObject({ advisories: [{ severity: "unknown" }] });
  });

  it.each<[string, unknown]>([
    [
      "an identifier that is not one",
      change({ vulnerabilities: [vulnerability({ advisory_ghsa_id: `${FIRST_ID}/../x` })] }),
    ],
    ["an advisory that is not an object", change({ vulnerabilities: ["x"] })],
    ["a kind of change it does not know", change({ change_type: "moved" })],
    ["a change that is not an object", 7],
    ["a name of absurd length", change({ name: "x".repeat(5_000) })],
    ["a manifest that is missing", change({ manifest: undefined })],
  ])("drops %s, keeps the rest and says it is incomplete", async (_name, broken) => {
    const { fetch } = answering(json([broken, change()]));

    await expect(ask(fetch)).resolves.toEqual({ advisories: [LODASH], isIncomplete: true });
  });

  it("bounds the advisories read for one version", async () => {
    const { fetch } = answering(
      json([change({ vulnerabilities: Array.from({ length: 101 }, () => vulnerability()) })]),
    );

    await expect(ask(fetch)).resolves.toMatchObject({ isIncomplete: true });
  });
});

describe("pages of a comparison", () => {
  it("asks for the next page by number and never follows the address in the reply", async () => {
    const { urls, fetch } = answering(
      json([change()], { headers: NEXT }),
      json([change({ name: "minimist" })]),
    );

    const { advisories, isIncomplete } = await ask(fetch);

    expect(advisories.map((advisory) => advisory.name)).toEqual(["lodash", "minimist"]);
    expect(isIncomplete).toBe(false);
    expect(urls.map((url) => url.origin)).toEqual(Array(2).fill("https://api.github.com"));
    expect(urls.map((url) => url.searchParams.get("page"))).toEqual(["1", "2"]);
  });

  it("keeps what it has when a later page fails", async () => {
    const { fetch } = answering(
      json([change()], { headers: NEXT }),
      json({ message: "no" }, { status: 500 }),
    );

    await expect(ask(fetch)).resolves.toEqual({ advisories: [LODASH], isIncomplete: true });
  });

  it("stops at the limit on pages", async () => {
    const { urls, fetch } = answering(json([change()], { headers: NEXT }));

    await expect(ask(fetch)).resolves.toMatchObject({ isIncomplete: true });
    expect(urls).toHaveLength(MAX_DEPENDENCY_PAGES);
  });

  it("stops at the limit on changes, within a page and between pages", async () => {
    const harmless = change({ vulnerabilities: [] });
    const full = Array.from({ length: MAX_DEPENDENCY_CHANGES }, () => harmless);
    const within = answering(json([...full, change()]));
    const between = answering(json(full, { headers: NEXT }));

    await expect(ask(within.fetch)).resolves.toEqual({ advisories: [], isIncomplete: true });
    await expect(ask(between.fetch)).resolves.toEqual({ advisories: [], isIncomplete: true });
    expect(between.urls).toHaveLength(1);
  });
});

describe("an answer that cannot be used", () => {
  it.each([400, 403, 404, 500])("rejects on %d", async (status) => {
    const { fetch } = answering(json({ message: "no" }, { status }));

    await expect(ask(fetch)).rejects.toMatchObject({ status });
  });

  it.each<[string, string, () => Response]>([
    ["is not a list", "DependencyReviewUnreadable", json({ BODY: "CANARY" })],
    ["is not JSON", "DependencyReviewUnreadable", () => new Response("BODY-CANARY {")],
    ["has no body", "DependencyReviewUnreadable", () => new Response(null, { status: 204 })],
    [
      "is too large",
      "DependencyReviewTooLarge",
      () => new Response(" ".repeat(MAX_DEPENDENCY_RESPONSE_BYTES + 1)),
    ],
  ])("rejects, quoting nothing, when it %s", async (_name, errorName, reply) => {
    const error: unknown = await ask(answering(reply).fetch).catch((reason: unknown) => reason);

    expect(error).toMatchObject({ name: errorName });
    expect(String(error)).not.toContain("CANARY");
  });

  it("gives up when GitHub is slow, also in the middle of a body", async () => {
    const neverAnswers: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const stallsInBody: typeof fetch = (_input, init) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener("abort", () => {
                controller.error(new Error("aborted"));
              });
            },
          }),
        ),
      );

    await expect(ask(neverAnswers, 20)).rejects.toMatchObject({ name: "DependencyReviewTimeout" });
    await expect(ask(stallsInBody, 20)).rejects.toMatchObject({ name: "DependencyReviewTimeout" });
  });
});
