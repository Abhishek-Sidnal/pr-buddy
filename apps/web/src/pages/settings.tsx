import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Me } from "../api/schemas.js";
import { Button } from "../components/button.js";
import { PageHeader, SplitSection, Timestamp } from "../components/common.js";
import { DataHandling } from "../components/data-handling.js";
import { AiKeySettings } from "./ai-keys.js";
import { RunnerReportSettings } from "./runner-reports.js";
import { plural } from "../format.js";
import {
  saveThemePreference,
  THEME_PREFERENCES,
  useThemePreference,
  type ThemePreference,
} from "../theme.js";

const THEME_LABELS: Readonly<Record<ThemePreference, string>> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

function ThemeSetting(): ReactNode {
  const preference = useThemePreference();
  return (
    <fieldset className="choice">
      <legend>Theme</legend>
      <p className="hint">Applies at once and is remembered in this browser only.</p>
      <div className="choice-options">
        {THEME_PREFERENCES.map((option) => (
          <label key={option}>
            <input
              type="radio"
              name="theme"
              value={option}
              checked={preference === option}
              onChange={() => {
                saveThemePreference(option);
              }}
            />
            {THEME_LABELS[option]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Settings that exist: the theme and the session. How a repository is reviewed is not set here;
 * it lives in the repository itself.
 */
export function SettingsPage(props: {
  readonly me: Me;
  readonly onSignOut: () => void;
}): ReactNode {
  const { me } = props;
  return (
    <>
      <PageHeader title="Settings" description="Your appearance preference and your session." />

      <SplitSection id="appearance-heading" title="Appearance">
        <ThemeSetting />
      </SplitSection>

      <SplitSection id="account-heading" title="GitHub account">
        <dl className="facts">
          <div>
            <dt>Signed in as</dt>
            <dd className="mono">{me.login}</dd>
          </div>
          <div>
            <dt>Access</dt>
            <dd>
              {plural(me.installationCount, "installation")} of the app, as GitHub listed them when
              you signed in
            </dd>
          </div>
          <div>
            <dt>Session ends</dt>
            <dd>
              <Timestamp iso={me.expiresAt} />
            </dd>
          </div>
        </dl>
        <p className="hint">
          Access is read from GitHub at sign-in. If your access changed, sign out and in again.
        </p>
        <Button variant="secondary" onClick={props.onSignOut}>
          Sign out
        </Button>
      </SplitSection>

      <AiKeySettings />

      <RunnerReportSettings />

      <SplitSection id="configuration-heading" title="Review configuration">
        <p>
          Rules, thresholds and whether a repository uses AI review are configured per repository in{" "}
          <code>.github/pr-buddy.json</code>, read from the pull request&apos;s base branch. This
          dashboard cannot change them.
        </p>
      </SplitSection>

      <SplitSection id="data-heading" title="Data handling">
        <DataHandling />
        <p>
          <Link to="/privacy">Privacy and data: the full account, and who runs this service</Link>
        </p>
      </SplitSection>
    </>
  );
}
