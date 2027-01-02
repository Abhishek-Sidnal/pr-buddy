import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router";
import type { Me, ServiceInfo } from "./api/schemas.js";
import { Button, ButtonLink } from "./components/button.js";
import {
  CommandPalette,
  paletteShortcut,
  usePaletteShortcut,
  type Command,
} from "./components/command-palette.js";
import { EmptyState, Notice, PageHeader } from "./components/common.js";
import { Icon } from "./components/icon.js";
import { Brand, CONTENT_ID, SkipLink } from "./components/page-frame.js";
import { plural } from "./format.js";
import {
  destinationsFor,
  OPERATOR_PATH,
  PRIVACY_PATH,
  PRIVACY_TITLE,
  type Destination,
} from "./navigation.js";
import { HistoryPage } from "./pages/history.js";
import { OperatorPage } from "./pages/operator.js";
import { OverviewPage } from "./pages/overview.js";
import { PrivacyContent } from "./pages/privacy.js";
import { RepositoriesPage } from "./pages/repositories.js";
import { RepositoryPage } from "./pages/repository.js";
import { ReviewPage } from "./pages/review.js";
import { SettingsPage } from "./pages/settings.js";
import { UsagePage } from "./pages/usage.js";
import {
  saveThemePreference,
  THEME_PREFERENCES,
  useThemePreference,
  type ThemePreference,
} from "./theme.js";
import type { Resource } from "./use-resource.js";

function NotFoundPage(): ReactNode {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState title="There is nothing at this address">
        <p>
          <Link to="/">Go to the overview</Link>
        </p>
      </EmptyState>
    </>
  );
}

const THEME_COMMANDS: Readonly<Record<ThemePreference, string>> = {
  system: "Follow the system's theme",
  light: "Use the light theme",
  dark: "Use the dark theme",
};

/**
 * What the command palette offers: every destination of the sidebar, the themes that are not
 * already in use, and signing out. Nothing is listed that would do nothing.
 */
function useCommands(
  destinations: readonly Destination[],
  onSignOut: () => void,
): readonly Command[] {
  const navigate = useNavigate();
  const theme = useThemePreference();
  return [
    ...destinations.map(({ to, label, icon }): Command => ({
      id: icon,
      group: "Go to",
      label,
      icon,
      run: () => void navigate(to),
      focusAfter: CONTENT_ID,
    })),
    ...THEME_PREFERENCES.filter((preference) => preference !== theme).map(
      (preference): Command => ({
        id: `theme-${preference}`,
        group: "Theme",
        label: THEME_COMMANDS[preference],
        icon: "theme",
        run: () => {
          saveThemePreference(preference);
        },
      }),
    ),
    { id: "sign-out", group: "Session", label: "Sign out", icon: "sign-out", run: onSignOut },
  ];
}

/** The button that opens the palette, and the palette itself. */
function Commands(props: {
  readonly destinations: readonly Destination[];
  readonly onSignOut: () => void;
}): ReactNode {
  const [isOpen, setIsOpen] = useState(false);
  const commands = useCommands(props.destinations, props.onSignOut);
  const toggle = useCallback(() => {
    setIsOpen((current) => !current);
  }, []);
  const close = useCallback(() => {
    setIsOpen(false);
  }, []);
  usePaletteShortcut(toggle);
  return (
    <>
      <button
        type="button"
        className="palette-button"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        onClick={toggle}
      >
        <Icon name="search" />
        <span className="palette-button-label">Commands</span>
        <kbd aria-hidden="true">{paletteShortcut()}</kbd>
      </button>
      <CommandPalette isOpen={isOpen} commands={commands} onClose={close} />
    </>
  );
}

/**
 * On a small screen the destinations are one row that scrolls sideways. Moves that row, and
 * nothing else, until the current destination is inside it.
 */
export function revealCurrentDestination(row: HTMLElement): void {
  const current = row.querySelector('[aria-current="page"]');
  if (current === null) {
    return;
  }
  const frame = row.getBoundingClientRect();
  const item = current.getBoundingClientRect();
  if (item.left < frame.left) {
    row.scrollLeft -= frame.left - item.left;
  } else if (item.right > frame.right) {
    row.scrollLeft += item.right - frame.right;
  }
}

function Sidebar(props: { readonly me: Me; readonly onSignOut: () => void }): ReactNode {
  const { me } = props;
  const destinations = destinationsFor(me);
  const row = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    if (row.current !== null) {
      revealCurrentDestination(row.current);
    }
  }, [pathname]);
  return (
    <header className="sidebar">
      <Brand />
      <Commands destinations={destinations} onSignOut={props.onSignOut} />
      <nav ref={row} aria-label="Main" className="main-nav">
        <ul>
          {destinations.map(({ to, label, icon }) => (
            <li key={to}>
              <NavLink to={to} end={to === "/"}>
                <Icon name={icon} />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="account">
        <p className="account-login">{me.login}</p>
        <p className="account-access">
          GitHub: {plural(me.installationCount, "installation")} visible
        </p>
        <Button variant="quiet" onClick={props.onSignOut}>
          <Icon name="sign-out" />
          Sign out
        </Button>
      </div>
    </header>
  );
}

/** The dashboard for someone who is signed in: the navigation, and the page at this address. */
export function Shell(props: {
  readonly me: Me;
  readonly installUrl: string | undefined;
  readonly service: Resource<ServiceInfo>;
  readonly onSignOut: () => void;
}): ReactNode {
  const { me } = props;
  return (
    <div className="app">
      <SkipLink />
      <Sidebar me={me} onSignOut={props.onSignOut} />
      <main id={CONTENT_ID} className="page content" tabIndex={-1}>
        {me.installationCount === 0 ? (
          <Notice tone="warning" title="GitHub lists no installation of PR Buddy for you">
            <p>
              Install the app on a repository, or ask an owner for access to one where it is
              installed. Then sign out and in again: access is read at sign-in.
            </p>
            {props.installUrl === undefined ? null : (
              <ButtonLink variant="secondary" href={props.installUrl}>
                Install on GitHub
              </ButtonLink>
            )}
          </Notice>
        ) : null}
        <Routes>
          <Route
            path="/"
            element={
              <OverviewPage
                installationCount={me.installationCount}
                installUrl={props.installUrl}
              />
            }
          />
          <Route path="/repositories" element={<RepositoriesPage />} />
          <Route path="/repositories/:repositoryId" element={<RepositoryPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/reviews/:reviewId" element={<ReviewPage />} />
          <Route path="/usage" element={<UsagePage />} />
          <Route path="/settings" element={<SettingsPage me={me} onSignOut={props.onSignOut} />} />
          {me.isOperator ? <Route path={OPERATOR_PATH} element={<OperatorPage />} /> : null}
          <Route
            path={PRIVACY_PATH}
            element={
              <>
                <PageHeader title={PRIVACY_TITLE} />
                <PrivacyContent service={props.service} />
              </>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
    </div>
  );
}
