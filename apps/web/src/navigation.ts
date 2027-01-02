import type { Me } from "./api/schemas.js";
import type { IconName } from "./components/icon.js";

export const PRIVACY_PATH = "/privacy";
export const PRIVACY_TITLE = "Privacy and data";
export const OPERATOR_PATH = "/operator";

export interface Destination {
  readonly to: string;
  readonly label: string;
  readonly icon: IconName;
}

const PAGES: readonly Destination[] = [
  { to: "/", label: "Overview", icon: "overview" },
  { to: "/repositories", label: "Repositories", icon: "repository" },
  { to: "/history", label: "Review history", icon: "history" },
  { to: "/usage", label: "Usage", icon: "usage" },
  { to: "/settings", label: "Settings", icon: "settings" },
];

/**
 * Shown only to the people who run the deployment. Showing it grants nothing: the API decides
 * who may read what is behind it, and answers everyone else as for a page that does not exist.
 */
const OPERATOR_PAGE: Destination = { to: OPERATOR_PATH, label: "Service", icon: "service" };

const PRIVACY_PAGE: Destination = { to: PRIVACY_PATH, label: PRIVACY_TITLE, icon: "privacy" };

/**
 * Where this person can go, for the sidebar and the command palette alike. Only routes the
 * service can back are listed: there is no entry that leads nowhere.
 */
export function destinationsFor(me: Me): readonly Destination[] {
  return [...PAGES, ...(me.isOperator ? [OPERATOR_PAGE] : []), PRIVACY_PAGE];
}
