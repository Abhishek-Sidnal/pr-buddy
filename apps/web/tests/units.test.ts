import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../src/api/client.js";
import {
  formatCount,
  formatDateTime,
  formatDay,
  formatDuration,
  formatPercent,
  plural,
  shortCommit,
} from "../src/format.js";
import { commitUrl, pullRequestUrl, repositoryUrl } from "../src/github-links.js";
import { revealCurrentDestination } from "../src/shell.js";
import { applyTheme, readThemePreference, saveThemePreference } from "../src/theme.js";
import { fakeApi, HEAD_SHA, ME, OVERVIEW } from "./helpers.js";

const REPOSITORY = { id: 1, owner: "acme", name: "widgets" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("links to GitHub", () => {
  it("are built from the owner, name, number and commit", () => {
    expect(repositoryUrl(REPOSITORY)).toBe("https://github.com/acme/widgets");
    expect(pullRequestUrl(REPOSITORY, 7)).toBe("https://github.com/acme/widgets/pull/7");
    expect(commitUrl(REPOSITORY, HEAD_SHA)).toBe(
      `https://github.com/acme/widgets/commit/${HEAD_SHA}`,
    );
  });

  it("accept the names GitHub allows", () => {
    expect(repositoryUrl({ id: 1, owner: "a-b-1", name: "my.repo_name-2" })).toBe(
      "https://github.com/a-b-1/my.repo_name-2",
    );
  });

  it.each([
    ["an owner that is a URL", { owner: "javascript:alert(1)//", name: "x" }],
    ["an owner with a slash", { owner: "evil.example/acme", name: "x" }],
    ["an owner with a dot", { owner: "evil.example", name: "x" }],
    ["an owner that starts with a hyphen", { owner: "-acme", name: "x" }],
    ["an empty owner", { owner: "", name: "x" }],
    ["a name with a slash", { owner: "acme", name: "x/../../settings" }],
    ["a name that is two dots", { owner: "acme", name: ".." }],
    ["a name that is one dot", { owner: "acme", name: "." }],
    ["a name with a query", { owner: "acme", name: "x?tab=security" }],
    ["a name with a fragment", { owner: "acme", name: "x#y" }],
    ["a name with a space", { owner: "acme", name: "x y" }],
    ["a name with a line break", { owner: "acme", name: "x\nname" }],
    ["an empty name", { owner: "acme", name: "" }],
  ])("are not built for %s", (_name, parts) => {
    const repository = { id: 1, ...parts };

    expect(repositoryUrl(repository)).toBeUndefined();
    expect(pullRequestUrl(repository, 7)).toBeUndefined();
    expect(commitUrl(repository, HEAD_SHA)).toBeUndefined();
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "are not built for pull request number %s",
    (number) => {
      expect(pullRequestUrl(REPOSITORY, number)).toBeUndefined();
    },
  );

  it.each([null, "", "abc", `${HEAD_SHA}/../..`, HEAD_SHA.toUpperCase(), `${HEAD_SHA}0`])(
    "are not built for commit %s",
    (commitId) => {
      expect(commitUrl(REPOSITORY, commitId)).toBeUndefined();
    },
  );
});

describe("formatting", () => {
  it("shows short durations in milliseconds and long ones in seconds", () => {
    expect(formatDuration(3.4)).toBe("3 ms");
    expect(formatDuration(999)).toBe("999 ms");
    expect(formatDuration(1_500)).toBe("1.5 s");
  });

  it("shortens a commit ID, rounds a percentage and counts", () => {
    expect(shortCommit(HEAD_SHA)).toBe("9b8c7d6");
    expect(formatPercent(0.6)).toBe("60%");
    expect(plural(1, "finding")).toBe("1 finding");
    expect(plural(0, "finding")).toBe("0 findings");
    expect(plural(2, "entry", "entries")).toBe("2 entries");
  });

  it("groups the digits of a count, and keeps a day the same in every time zone", () => {
    expect(formatCount(12_482_340)).toBe("12,482,340");
    expect(formatDay("2027-01-02")).toBe("Jan 2, 2027");
    expect(formatDay("not a day")).toBe("not a day");
  });

  it("formats a time, and returns text that is not a time unchanged", () => {
    expect(formatDateTime("2026-10-10T10:00:00.000Z")).toContain("2026");
    expect(formatDateTime("not a time")).toBe("not a time");
  });
});

describe("the API client", () => {
  async function kindOf(promise: Promise<unknown>): Promise<string> {
    const error: unknown = await promise.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    return error instanceof ApiError ? error.kind : "no ApiError";
  }

  it("returns a checked answer", async () => {
    fakeApi({ "/api/me": ME });

    expect(await api.me()).toEqual(ME);
  });

  it("asks its own origin, with the cookie and for JSON", async () => {
    const seen: RequestInit[] = [];
    fakeApi({
      "/api/overview": (_url, init) => {
        seen.push(init ?? {});
        return Response.json(OVERVIEW);
      },
    });

    await api.overview();

    expect(seen[0]).toMatchObject({
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
  });

  it("encodes IDs and cursors into the path", async () => {
    const { requests } = fakeApi();

    await kindOf(api.reviews("2002/../../x", "2026-10-10T10:00:00.000Z~a&b"));
    await kindOf(api.review("../me"));

    expect(requests).toEqual([
      "GET /api/repositories/2002%2F..%2F..%2Fx/reviews?cursor=2026-10-10T10%3A00%3A00.000Z~a%26b",
      "GET /api/reviews/..%2Fme",
    ]);
  });

  it.each([
    [401, "unauthenticated"],
    [404, "not-found"],
    [500, "failed"],
    [429, "failed"],
  ])("maps status %s to %s", async (status, kind) => {
    fakeApi({ "/api/me": status });

    expect(await kindOf(api.me())).toBe(kind);
  });

  it("fails on an answer of the wrong shape", async () => {
    fakeApi({ "/api/me": { login: 42 } });

    expect(await kindOf(api.me())).toBe("failed");
  });

  it("fails on an answer that is not JSON", async () => {
    fakeApi({ "/api/me": () => new Response("<html>") });

    expect(await kindOf(api.me())).toBe("failed");
  });

  it("fails when the network does", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));

    expect(await kindOf(api.me())).toBe("failed");
  });

  it("passes a cancellation on instead of reporting a failure", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new DOMException("stop", "AbortError")));

    expect(await kindOf(api.me(new AbortController().signal))).toBe("no ApiError");
  });

  it("signs out with a POST", async () => {
    const { requests } = fakeApi({ "/auth/logout": () => new Response(null, { status: 204 }) });

    await api.signOut();

    expect(requests).toEqual(["POST /auth/logout"]);
  });
});

describe("the history listing", () => {
  it("asks for all reviews, or for one outcome and one page", async () => {
    const { requests } = fakeApi({ "/api/reviews": { reviews: [], nextCursor: null } });

    await api.allReviews({});
    await api.allReviews({ status: "failed" });
    await api.allReviews({ status: "skipped", cursor: "2026-10-10T10:00:00.000Z~a&b" });

    expect(requests).toEqual([
      "GET /api/reviews",
      "GET /api/reviews?status=failed",
      "GET /api/reviews?status=skipped&cursor=2026-10-10T10%3A00%3A00.000Z%7Ea%26b",
    ]);
  });
});

describe("the theme preference", () => {
  afterEach(() => {
    // First, so that the real storage is back before it is cleared.
    vi.unstubAllGlobals();
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("is system until one is chosen", () => {
    expect(readThemePreference()).toBe("system");
  });

  it("is remembered and applied to the page", () => {
    saveThemePreference("dark");

    expect(readThemePreference()).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  it("removes the attribute for system, so the style sheet follows the device", () => {
    applyTheme("light");
    applyTheme("system");

    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("lets the old colours fade into the new ones where the browser can", () => {
    const fades: string[] = [];
    vi.stubGlobal(
      "document",
      Object.assign(document, {
        startViewTransition: (change: () => void) => {
          fades.push("fade");
          change();
          return { ready: Promise.reject(new Error("skipped")) };
        },
      }),
    );

    saveThemePreference("dark");

    expect(fades).toEqual(["fade"]);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    Reflect.deleteProperty(document, "startViewTransition");
  });

  it("ignores a stored value that is not a theme", () => {
    window.localStorage.setItem("prbuddy.theme", "<script>");

    expect(readThemePreference()).toBe("system");
  });

  it("still applies a theme when the browser refuses storage", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });

    saveThemePreference("light");

    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(readThemePreference()).toBe("system");
  });
});

describe("the row of destinations on a small screen", () => {
  const box = (left: number, right: number): DOMRect =>
    ({ left, right, top: 0, bottom: 0, width: right - left, height: 0, x: left, y: 0 }) as DOMRect;

  function row(current: DOMRect | undefined): HTMLElement {
    const nav = document.createElement("nav");
    nav.getBoundingClientRect = () => box(0, 300);
    nav.scrollLeft = 100;
    if (current !== undefined) {
      const link = document.createElement("a");
      link.setAttribute("aria-current", "page");
      link.getBoundingClientRect = () => current;
      nav.append(link);
    }
    return nav;
  }

  it.each([
    ["past its end", box(280, 400), 200],
    ["before its start", box(-60, 40), 40],
    ["already inside it", box(20, 120), 100],
  ])("moves only as far as needed for a current destination %s", (_case, current, expected) => {
    const nav = row(current);
    revealCurrentDestination(nav);
    expect(nav.scrollLeft).toBe(expected);
  });

  it("stays where it is on a page that is not a destination", () => {
    const nav = row(undefined);
    revealCurrentDestination(nav);
    expect(nav.scrollLeft).toBe(100);
  });
});
