import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeApi, findSignIn, HISTORY, ME, OVERVIEW, renderApp, REPOSITORIES } from "./helpers.js";

let api: ReturnType<typeof fakeApi>;

/** The signed-in application, once its first page has loaded. */
async function start(isOperator = false, path = "/"): Promise<void> {
  api = fakeApi({
    "/api/me": { ...ME, isOperator },
    "/api/overview": OVERVIEW,
    "/api/repositories": REPOSITORIES,
    "/api/reviews": HISTORY,
    "/api/installations": 404,
    "/api/operator/overview": 500,
    "/auth/logout": () => new Response(null, { status: 204 }),
  });
  renderApp(path);
  await screen.findByRole("navigation", { name: "Main" });
}

const openByButton = (): void => {
  fireEvent.click(screen.getByRole("button", { name: "Commands" }));
};
const palette = (): HTMLElement => screen.getByRole("dialog", { name: "Commands" });
const input = (): HTMLInputElement =>
  within(palette()).getByRole<HTMLInputElement>("combobox", { name: "Search commands" });
const options = (): string[] =>
  within(palette())
    .queryAllByRole("option")
    .map((option) => option.textContent);
const type = (value: string): void => {
  fireEvent.change(input(), { target: { value } });
};
const press = (key: string): void => {
  fireEvent.keyDown(input(), { key });
};
/** The command Enter would run, as a screen reader is told. */
const active = (): string | null | undefined => {
  const id = input().getAttribute("aria-activedescendant");
  const option = id === null ? null : document.getElementById(id);
  expect(option?.getAttribute("aria-selected") ?? "true").toBe("true");
  return option?.textContent;
};
const isOpen = (): boolean => screen.queryByRole("dialog") !== null;

const DESTINATIONS = [
  "Overview",
  "Repositories",
  "Review history",
  "Usage",
  "Settings",
  "Privacy and data",
];

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("opening the command palette", () => {
  it("is offered by a button that names the shortcut", async () => {
    await start();
    const button = screen.getByRole("button", { name: "Commands" });
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Control+K Meta+K");
    expect(button.querySelector("kbd")?.textContent).toBe("Ctrl K");
    expect(isOpen()).toBe(false);

    openByButton();

    expect(document.activeElement).toBe(input());
  });

  it("writes the shortcut as a Mac does, on a Mac", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" });

    await start();

    expect(screen.getByRole("button", { name: "Commands" }).querySelector("kbd")?.textContent).toBe(
      "⌘K",
    );
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "opens and closes with the shortcut %j",
    async (modifier) => {
      await start();

      const wasLeftToTheBrowser = fireEvent.keyDown(window, { key: "k", ...modifier });
      expect(wasLeftToTheBrowser).toBe(false);
      expect(isOpen()).toBe(true);

      fireEvent.keyDown(window, { key: "K", ...modifier });
      expect(isOpen()).toBe(false);
    },
  );

  it.each([
    { key: "k" },
    { key: "j", ctrlKey: true },
    { key: "k", ctrlKey: true, shiftKey: true },
    { key: "k", ctrlKey: true, altKey: true },
  ])("leaves %j to the browser", async (event) => {
    await start();

    expect(fireEvent.keyDown(window, event)).toBe(true);
    expect(isOpen()).toBe(false);
  });

  it("is not there for a visitor who is not signed in", async () => {
    fakeApi({ "/api/me": 401 });
    renderApp();
    await findSignIn();

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });

    expect(isOpen()).toBe(false);
    expect(screen.queryByRole("button", { name: "Commands" })).toBeNull();
  });
});

describe("what the command palette lists", () => {
  it("has every destination, the themes not in use and signing out", async () => {
    await start();
    openByButton();

    expect(options()).toEqual([
      ...DESTINATIONS,
      "Use the light theme",
      "Use the dark theme",
      "Sign out",
    ]);
    expect(
      within(palette())
        .getAllByRole("group")
        .map((group) => document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.id),
    ).toHaveLength(3);
    expect(within(palette()).getByRole("group", { name: "Theme" })).toBeDefined();
  });

  it("has the operator's page for an operator only", async () => {
    await start(true);
    openByButton();
    expect(options()).toContain("Service");
    cleanup();

    await start(false);
    openByButton();
    expect(options()).not.toContain("Service");
    type("service");
    expect(options()).toEqual([]);
  });

  it("has the same destinations as the navigation", async () => {
    await start(true);
    const links = within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link");
    openByButton();

    expect(options().slice(0, links.length)).toEqual(links.map((link) => link.textContent));
  });

  it("filters by every word typed, in names and groups, and says how many are left", async () => {
    await start();
    openByButton();
    expect(within(palette()).getByRole("status").textContent).toBe("9 commands");

    type("RE");
    expect(options()).toEqual(["Repositories", "Review history"]);

    type("theme dark");
    expect(options()).toEqual(["Use the dark theme"]);
    expect(within(palette()).getByRole("status").textContent).toBe("1 command");
    expect(active()).toBe("Use the dark theme");
  });

  it("says so when nothing matches, and Enter then does nothing", async () => {
    await start();
    openByButton();

    type("merge");

    expect(options()).toEqual([]);
    expect(within(palette()).getByRole("status").textContent).toContain("No command matches.");
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(active()).toBeUndefined();
    press("ArrowDown");
    press("Enter");
    expect(isOpen()).toBe(true);
  });

  it("starts afresh each time it is opened", async () => {
    await start();
    openByButton();
    type("dark");
    press("Escape");

    openByButton();

    expect(input().value).toBe("");
    expect(active()).toBe("Overview");
  });
});

describe("using the command palette", () => {
  it("moves with the arrow keys, around both ends", async () => {
    await start();
    openByButton();
    expect(active()).toBe("Overview");

    press("ArrowDown");
    expect(active()).toBe("Repositories");
    press("ArrowUp");
    press("ArrowUp");
    expect(active()).toBe("Sign out");
    press("ArrowDown");
    expect(active()).toBe("Overview");
    expect(document.activeElement).toBe(input());
  });

  it("goes to a page with Enter, and moves the focus to its content", async () => {
    await start();
    openByButton();

    type("repos");
    press("Enter");

    expect(await screen.findByRole("heading", { name: "Repositories" })).toBeDefined();
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("runs the command that is clicked, which the pointer highlights first", async () => {
    await start(true);
    openByButton();
    const option = within(palette()).getByRole("option", { name: "Service" });

    fireEvent.mouseMove(option);
    expect(active()).toBe("Service");
    // Pressing the button must not take the focus from the input.
    expect(fireEvent.mouseDown(option)).toBe(false);
    fireEvent.click(option);

    expect(await screen.findByRole("heading", { name: "Service" })).toBeDefined();
    expect(api.requests).toContain("GET /api/operator/overview");
  });

  it("switches the theme, and the settings page shows it", async () => {
    await start(false, "/settings");
    const chosen = (): string | undefined =>
      within(screen.getByRole("group", { name: "Theme" }))
        .getAllByRole<HTMLInputElement>("radio")
        .find((radio) => radio.checked)?.value;
    expect(chosen()).toBe("system");
    openByButton();

    type("dark");
    press("Enter");

    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem("prbuddy.theme")).toBe("dark");
    expect(chosen()).toBe("dark");

    openByButton();
    expect(options()).not.toContain("Use the dark theme");
    type("system");
    press("Enter");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(chosen()).toBe("system");
  });

  it("signs out", async () => {
    await start();
    openByButton();

    type("sign out");
    api.set("/api/me", 401);
    press("Enter");

    expect(await findSignIn()).toBeDefined();
    expect(api.requests).toContain("POST /auth/logout");
  });

  it("closes with Escape and gives the focus back", async () => {
    await start();
    const link = screen.getByRole("link", { name: "Settings" });
    link.focus();
    fireEvent.keyDown(link, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(input());

    press("Escape");

    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(link);
    // What is still fading out cannot be reached, and then it is gone.
    expect(document.querySelector("dialog")?.hasAttribute("inert")).toBe(true);
    await waitFor(() => {
      expect(document.querySelector("dialog")).toBeNull();
    });
  });

  it("closes when the browser dismisses it, and on a press outside it", async () => {
    await start();
    openByButton();
    fireEvent(palette(), new Event("cancel", { cancelable: true }));
    expect(isOpen()).toBe(false);

    openByButton();
    fireEvent.click(input());
    expect(isOpen()).toBe(true);
    fireEvent.click(palette());
    expect(isOpen()).toBe(false);
  });

  it("leaves the keys to the input method while text is composed", async () => {
    await start();
    openByButton();

    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });

    expect(isOpen()).toBe(true);
  });
});
