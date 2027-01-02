import { useState, type ReactNode } from "react";
import { runnerReports, SIGN_IN_PATH, type SaveRunnerReportsResult } from "../api/client.js";
import type { RunnerReportSetting } from "../api/schemas.js";
import { Button, ButtonLink } from "../components/button.js";
import { ErrorState, LoadingState, Notice, SplitSection } from "../components/common.js";
import { useResource } from "../use-resource.js";

type FailureReason = Extract<SaveRunnerReportsResult, { ok: false }>["reason"];

/** What to tell the person when the setting was not changed. Each says what to do next. */
const FAILURES: Readonly<Record<FailureReason, string>> = {
  forbidden:
    "You are no longer an owner of this installation. Sign out and in again to refresh your access.",
  unauthenticated: "Your session has ended.",
  failed: "The setting could not be saved. Try again in a moment.",
};

/** The control an owner uses to accept or refuse one installation's reports. */
function ReportSwitch(props: {
  readonly installationId: number;
  readonly isEnabled: boolean;
  readonly onChanged: (isEnabled: boolean) => void;
}): ReactNode {
  const { installationId, isEnabled } = props;
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<FailureReason>();
  const [message, setMessage] = useState<string>();

  async function change(): Promise<void> {
    setIsSaving(true);
    setFailure(undefined);
    setMessage(undefined);
    const result = await runnerReports.save(installationId, !isEnabled);
    setIsSaving(false);
    if (result.ok) {
      setMessage(result.enabled ? "Reports are now accepted." : "Reports are no longer accepted.");
      props.onChanged(result.enabled);
    } else {
      setFailure(result.reason);
    }
  }

  return (
    <>
      {failure === undefined ? null : (
        <Notice tone="danger" title="The setting was not changed" announce="alert">
          <p>{FAILURES[failure]}</p>
          {failure === "unauthenticated" ? (
            <ButtonLink variant="secondary" href={SIGN_IN_PATH}>
              Sign in again
            </ButtonLink>
          ) : null}
        </Notice>
      )}
      {message === undefined ? null : <Notice tone="success" title={message} announce="status" />}
      <div className="form-actions">
        <Button
          variant="secondary"
          isBusy={isSaving}
          busyLabel="Saving…"
          onClick={() => void change()}
        >
          {isEnabled ? "Stop accepting reports" : "Accept reports"}
        </Button>
      </div>
    </>
  );
}

function InstallationReports(props: { readonly setting: RunnerReportSetting }): ReactNode {
  const { setting } = props;
  // The server's answer after a change replaces what was loaded with the page.
  const [isEnabled, setIsEnabled] = useState(setting.enabled);
  const name = setting.account === "" ? `Installation ${setting.installationId}` : setting.account;
  return (
    <article className="installation" aria-label={`Runner reports of ${name}`}>
      <h3>{name}</h3>
      <p>
        {isEnabled
          ? "On: reports from runs in this account's repositories are accepted."
          : "Off: reports from runs in this account's repositories are refused."}
      </p>
      {setting.canChange ? (
        <ReportSwitch
          installationId={setting.installationId}
          isEnabled={isEnabled}
          onChanged={setIsEnabled}
        />
      ) : (
        <p className="hint">
          Only an owner of this account can change this. If you are one, sign out and in again: your
          role is read from GitHub when you sign in.
        </p>
      )}
    </article>
  );
}

/**
 * The settings section where an installation's owner allows runs in runner mode to report their
 * reviews (D-160). It renders nothing when the service does not accept reports at all.
 */
export function RunnerReportSettings(): ReactNode {
  const { resource, reload } = useResource((signal) => runnerReports.list(signal), "reports");

  if (resource.status === "error" && resource.error.kind === "not-found") {
    return null;
  }
  return (
    <SplitSection id="runner-reports-heading" title="Runner reports">
      <p>
        A repository can run PR Buddy in its own CI. When reports are on, runs of the account&apos;s
        repositories may send their reviews to this service, if their workflow gives its address.
        They then appear in the history, marked as reported by a runner.
      </p>
      <p>
        A report holds the fixed rules&apos; findings with file paths, commit IDs, counts, timings,
        and the AI model&apos;s name with its requests and tokens. It never holds the text of AI
        suggestions, files or diffs.
      </p>
      <p>
        An owner can turn this off at any time. Reports already stored stay until the service&apos;s
        retention period ends, or until the app is uninstalled.
      </p>
      {resource.status === "loading" ? (
        <LoadingState label="Loading the runner report settings…" shape="text" />
      ) : null}
      {resource.status === "error" ? <ErrorState error={resource.error} onRetry={reload} /> : null}
      {resource.status === "ready" ? (
        resource.data.installations.length === 0 ? (
          <p className="hint">GitHub lists no installation of PR Buddy for you.</p>
        ) : (
          resource.data.installations.map((setting) => (
            <InstallationReports key={setting.installationId} setting={setting} />
          ))
        )
      ) : null}
    </SplitSection>
  );
}
