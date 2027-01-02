import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunnerReportSetting } from "../src/api/schemas.js";
import {
  buildDetails,
  buildSummary,
  fakeApi,
  FIRST_PAGE,
  ME,
  OVERVIEW,
  renderApp,
  REVIEW_ID,
  type Answer,
} from "./helpers.js";

const SWITCH_PATH = "/api/installations/1001/runner-reports";
const SETTING: RunnerReportSetting = {
  installationId: 1001,
  account: "acme",
  enabled: false,
  canChange: true,
};

interface Sent {
  readonly method: string | undefined;
  readonly header: string | null;
  readonly contentType: string | null;
  readonly body: unknown;
}

/** The settings page with one installation, recording what is sent to its switch. */
function open(
  settings: Partial<RunnerReportSetting> | number = {},
  answer?: () => Response,
): { sent: Sent[]; api: ReturnType<typeof fakeApi> } {
  const sent: Sent[] = [];
  const write: Answer = (_url, init) => {
    const headers = new Headers(init?.headers);
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    sent.push({
      method: init?.method,
      header: headers.get("X-PR-Buddy-Request"),
      contentType: headers.get("Content-Type"),
      body,
    });
    return answer?.() ?? Response.json({ ...SETTING, ...(body as object) });
  };
  const api = fakeApi({
    "/api/me": ME,
    "/api/runner-reports":
      typeof settings === "number" ? settings : { installations: [{ ...SETTING, ...settings }] },
    [SWITCH_PATH]: write,
  });
  renderApp("/settings");
  return { sent, api };
}

const block = (name = "acme"): Promise<HTMLElement> =>
  screen.findByRole("article", { name: `Runner reports of ${name}` });
const press = (container: HTMLElement, name: string): void => {
  fireEvent.click(within(container).getByRole("button", { name }));
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the switch for runner reports", () => {
  it("is absent when the service does not accept reports", async () => {
    const { api } = open(404);

    expect(await screen.findByRole("heading", { name: "Settings" })).toBeDefined();
    await waitFor(() => {
      expect(api.requests).toContain("GET /api/runner-reports");
      expect(screen.queryByRole("region", { name: "Runner reports" })).toBeNull();
    });
  });

  it("says what turning it on means", async () => {
    open();
    await block();

    const text = screen.getByRole("region", { name: "Runner reports" }).textContent;
    expect(text).toContain("may send their reviews to this service");
    expect(text).toContain("A report holds the fixed rules' findings with file paths");
    expect(text).toContain("It never holds the text of AI suggestions, files or diffs.");
    expect(text).toContain("An owner can turn this off at any time.");
    expect(text).toContain("retention period ends, or until the app is uninstalled");
  });

  it("lets an owner turn it on and off again", async () => {
    const { sent } = open();
    const article = await block();
    expect(article.textContent).toContain("Off: reports from runs");

    press(article, "Accept reports");

    expect((await within(article).findByRole("status")).textContent).toBe(
      "Reports are now accepted.",
    );
    expect(article.textContent).toContain("On: reports from runs");

    press(article, "Stop accepting reports");

    expect(await within(article).findByText("Reports are no longer accepted.")).toBeDefined();
    expect(article.textContent).toContain("Off: reports from runs");
    const common = { method: "PUT", header: "1", contentType: "application/json" };
    expect(sent).toEqual([
      { ...common, body: { enabled: true } },
      { ...common, body: { enabled: false } },
    ]);
  });

  it("shows someone who is not an owner the state and who can change it", async () => {
    open({ canChange: false, enabled: true });

    const article = await block();
    expect(article.textContent).toContain("On: reports from runs");
    expect(article.textContent).toContain("Only an owner of this account can change this.");
    expect(within(article).queryByRole("button")).toBeNull();
  });

  it.each<[string, () => Response, string]>([
    ["refused", () => new Response(null, { status: 403 }), "You are no longer an owner"],
    ["gone", () => new Response(null, { status: 404 }), "You are no longer an owner"],
    ["signed out", () => new Response(null, { status: 401 }), "Your session has ended."],
    ["broken", () => new Response(null, { status: 500 }), "could not be saved"],
    ["of another shape", () => Response.json({ ok: true }), "could not be saved"],
    ["not JSON", () => new Response("<html>"), "could not be saved"],
    [
      "never there",
      () => {
        throw new TypeError("network");
      },
      "could not be saved",
    ],
  ])("says so when the change failed: %s", async (_name, answer, text) => {
    open({}, answer);
    const article = await block();

    press(article, "Accept reports");

    const alert = await within(article).findByRole("alert");
    expect(alert.textContent).toContain("The setting was not changed");
    expect(alert.textContent).toContain(text);
    expect(article.textContent).toContain("Off: reports from runs");
    expect(within(alert).queryByRole("link", { name: "Sign in again" }) !== null).toBe(
      text === "Your session has ended.",
    );
  });

  it("names an installation whose account is unknown by its number", async () => {
    open({ account: "" });

    expect(await block("Installation 1001")).toBeDefined();
  });

  it("says when there is no installation, and offers a retry when loading fails", async () => {
    const { api } = open(500);
    const region = await screen.findByRole("region", { name: "Runner reports" });
    const retry = await within(region).findByRole("button", { name: "Try again" });

    api.set("/api/runner-reports", { installations: [] });
    fireEvent.click(retry);

    expect(
      await within(region).findByText("GitHub lists no installation of PR Buddy for you."),
    ).toBeDefined();
  });
});

describe("a review that a runner reported", () => {
  const AI_REVIEW = {
    provider: "example",
    model: "model-1",
    status: "completed",
    failureReason: null,
    findingCount: 2,
    suppressedFindingCount: 0,
    rejectedFindingCount: 1,
    sentFileCount: 4,
    omittedFileCount: 1,
    inputTokens: 1_200,
    outputTokens: 80,
    durationMs: 2_400,
  };
  const REVIEWS = [buildSummary({ id: "a", source: "runner" }), buildSummary({ id: "b" })];

  it.each([
    ["/", "the overview"],
    ["/history", "the history"],
    ["/repositories/2002", "the repository's page"],
  ])("is marked on %s, and the service's own is not", async (path) => {
    fakeApi({
      "/api/me": ME,
      "/api/overview": { ...OVERVIEW, recentReviews: REVIEWS },
      "/api/reviews": { reviews: REVIEWS, nextCursor: null },
      "/api/repositories/2002/reviews": { ...FIRST_PAGE, reviews: REVIEWS },
    });

    renderApp(path);

    const [reported, own] = within(await screen.findByRole("table"))
      .getAllByRole("row")
      .slice(1);
    expect(reported?.textContent).toContain("Reported by a runner");
    expect(own?.textContent).not.toContain("runner");
  });

  it("says on its page who made it, and that no suggestion can be listed", async () => {
    fakeApi({
      "/api/me": ME,
      [`/api/reviews/${REVIEW_ID}`]: buildDetails({ source: "runner", aiReview: AI_REVIEW }),
    });

    renderApp(`/reviews/${REVIEW_ID}`);

    const title = await screen.findByText("Reported by a runner");
    const notice = title.parentElement?.textContent;
    expect(notice).toContain("This service did not make it and has not checked it");
    expect(notice).toContain("are as the run reported them");
    expect(notice).toContain("AI suggestions are counted and never stored");
    const section = screen.getByRole("region", { name: /AI suggestions/ });
    expect(section.textContent).toContain("The run reported 2 suggestions from a language model.");
    expect(section.textContent).not.toContain("were published");
    expect(section.textContent).toContain("1 (dropped by the run's own checks)");
  });

  it("leaves the page of the service's own review as it was", async () => {
    fakeApi({
      "/api/me": ME,
      [`/api/reviews/${REVIEW_ID}`]: buildDetails({ aiReview: AI_REVIEW }),
    });

    renderApp(`/reviews/${REVIEW_ID}`);

    const section = await screen.findByRole("region", { name: /AI suggestions/ });
    expect(section.textContent).toContain("1 (malformed, or pointing outside the diff)");
    expect(screen.queryByText("Reported by a runner")).toBeNull();
  });
});
