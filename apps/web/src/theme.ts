import { useSyncExternalStore } from "react";

export const THEME_PREFERENCES = ["system", "light", "dark"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

const STORAGE_KEY = "prbuddy.theme";
const THEME_ATTRIBUTE = "data-theme";

function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.some((preference) => preference === value);
}

/** The saved choice, or "system" when there is none or storage is unavailable. */
export function readThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isThemePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

/**
 * Applies a theme to the page. "system" removes the attribute, and the style sheet then follows
 * the operating system's setting.
 */
export function applyTheme(preference: ThemePreference): void {
  const root = document.documentElement;
  if (preference === "system") {
    root.removeAttribute(THEME_ATTRIBUTE);
  } else {
    root.setAttribute(THEME_ATTRIBUTE, preference);
  }
}

const listeners = new Set<() => void>();

/**
 * Applies a theme and remembers it in this browser. It is never sent to the server. Where the
 * browser can, the old colours fade into the new ones; app.css sets how long that takes.
 */
export function saveThemePreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Private browsing can refuse storage; the theme still applies for this visit.
  }
  const change = (): void => {
    applyTheme(preference);
    for (const listener of listeners) {
      listener();
    }
  };
  if ("startViewTransition" in document) {
    // The browser may skip the fade, for instance in a hidden tab. The change happens anyway.
    document.startViewTransition(change).ready.catch(() => undefined);
  } else {
    change();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What the page shows now. The attribute comes first: storage may have refused the choice. */
function currentThemePreference(): ThemePreference {
  const applied = document.documentElement.getAttribute(THEME_ATTRIBUTE);
  return isThemePreference(applied) ? applied : readThemePreference();
}

/** The theme in use. It can be changed in the settings and in the command palette. */
export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, currentThemePreference);
}
