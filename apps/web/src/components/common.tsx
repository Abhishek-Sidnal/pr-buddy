import type { ReactNode } from "react";
import { Link } from "react-router";
import { SIGN_IN_PATH, type ApiError } from "../api/client.js";
import type { ReviewStatus } from "../api/schemas.js";
import { formatDateTime } from "../format.js";
import type { Resource } from "../use-resource.js";
import { Button, ButtonLink } from "./button.js";
import { Icon } from "./icon.js";

/** The way back up from a page that has a parent. */
export function Breadcrumb(props: {
  readonly items: readonly { readonly to: string; readonly label: string }[];
}): ReactNode {
  return (
    <nav aria-label="Breadcrumb" className="breadcrumb">
      <ol>
        {props.items.map((item) => (
          <li key={item.to}>
            <Link to={item.to}>{item.label}</Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The title of a page, one sentence about it, and at most one primary action. */
export function PageHeader(props: {
  readonly title: string;
  /** The title is a name from GitHub, such as a repository's, and not a word of ours. */
  readonly isIdentifier?: boolean;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
}): ReactNode {
  return (
    <header className="page-header">
      <div className="page-heading">
        <h1 className={props.isIdentifier === true ? "mono" : undefined}>{props.title}</h1>
        {props.description === undefined ? null : (
          <p className="page-description">{props.description}</p>
        )}
      </div>
      {props.action === undefined ? null : <div className="page-action">{props.action}</div>}
    </header>
  );
}

/** A section whose title stands beside its content where there is room, and above it otherwise. */
export function SplitSection(props: {
  readonly id: string;
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section aria-labelledby={props.id} className="split-section">
      <h2 id={props.id}>{props.title}</h2>
      <div className="split-content">{props.children}</div>
    </section>
  );
}

/**
 * A link that leaves the dashboard. Without a URL it renders its text alone: a value that failed
 * its check is still shown, just not as something to click.
 */
export function ExternalLink(props: {
  readonly href: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  if (props.href === undefined) {
    return <span>{props.children}</span>;
  }
  return (
    <a href={props.href} target="_blank" rel="noopener noreferrer">
      {props.children}
    </a>
  );
}

export function Timestamp(props: { readonly iso: string }): ReactNode {
  return <time dateTime={props.iso}>{formatDateTime(props.iso)}</time>;
}

/** Figures in one strip, separated by hairlines. */
export function Figures(props: {
  /** For figures with many digits: each is as wide as its value needs, and a line ends earlier. */
  readonly hasLongValues?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <dl className={props.hasLongValues === true ? "metrics metrics-long" : "metrics"}>
      {props.children}
    </dl>
  );
}

export function Figure(props: {
  readonly label: string;
  /** A number, or words where there is no number to show. */
  readonly value: number | string;
  /** The list that holds what was counted. */
  readonly to?: string;
}): ReactNode {
  return (
    <div className="metric">
      <dt>{props.label}</dt>
      <dd>{props.to === undefined ? props.value : <Link to={props.to}>{props.value}</Link>}</dd>
    </div>
  );
}

const STATUS_LABELS: Readonly<Record<ReviewStatus, string>> = {
  completed: "Completed",
  skipped: "Skipped",
  failed: "Failed",
};

/** A dot in a colour and always a word: the colour alone never says anything. */
function Pill(props: { readonly tone: string; readonly children: ReactNode }): ReactNode {
  return (
    <span className={`pill ${props.tone}`}>
      <span className="pill-dot" aria-hidden="true" />
      {props.children}
    </span>
  );
}

/** A review's outcome. */
export function StatusBadge(props: { readonly status: ReviewStatus }): ReactNode {
  return <Pill tone={`status-${props.status}`}>{STATUS_LABELS[props.status]}</Pill>;
}

export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type KnownSeverity = (typeof SEVERITIES)[number];

export function isKnownSeverity(severity: string): severity is KnownSeverity {
  return SEVERITIES.some((known) => known === severity);
}

const SEVERITY_LABELS: Readonly<Record<KnownSeverity, string>> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

/** A severity as stored. An unknown one is shown as written, with no colour of its own. */
export function SeverityBadge(props: { readonly severity: string }): ReactNode {
  const { severity } = props;
  return isKnownSeverity(severity) ? (
    <Pill tone={`severity-${severity}`}>{SEVERITY_LABELS[severity]}</Pill>
  ) : (
    <Pill tone="severity-unknown">{severity}</Pill>
  );
}

/** Says where a finding came from. A model's output is never presented as verified. */
export function SourceLabel(props: { readonly source: "rule" | "ai" }): ReactNode {
  return (
    <span className="source-label">
      {props.source === "rule" ? "Deterministic rule" : "AI suggestion, not verified"}
    </span>
  );
}

/** Marks a review that this service did not make. One it made itself carries no mark. */
export function RunnerLabel(): ReactNode {
  return <span className="source-label">Reported by a runner</span>;
}

/** A banner for something the reader should know before reading on. */
export function Notice(props: {
  readonly tone: "info" | "success" | "warning" | "danger";
  readonly title: string;
  /** `alert` interrupts a screen reader and `status` waits for it. Otherwise it is only read. */
  readonly announce?: "alert" | "status";
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <div className={`notice notice-${props.tone}`} role={props.announce ?? "note"}>
      <p className="notice-title">{props.title}</p>
      {props.children === undefined ? null : <div className="notice-body">{props.children}</div>}
    </div>
  );
}

/** Says what is missing and what to do next. */
export function EmptyState(props: {
  readonly title: string;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <div className="empty">
      <p className="empty-title">{props.title}</p>
      {props.children === undefined ? null : <div className="empty-body">{props.children}</div>}
    </div>
  );
}

/** Detail most readers do not need, behind its title. */
export function Disclosure(props: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <details className="disclosure">
      <summary>
        <Icon name="chevron" />
        {props.title}
      </summary>
      <div className="disclosure-body">{props.children}</div>
    </details>
  );
}

const ERROR_TITLES: Readonly<Record<ApiError["kind"], string>> = {
  unauthenticated: "Your session has ended.",
  "not-found": "This page does not exist, or you do not have access to it.",
  failed: "The data could not be loaded.",
};

export function ErrorState(props: {
  readonly error: ApiError;
  /** Present when asking again could help. */
  readonly onRetry?: () => void;
}): ReactNode {
  const { kind } = props.error;
  return (
    <Notice
      tone={kind === "not-found" ? "info" : "danger"}
      title={ERROR_TITLES[kind]}
      announce="alert"
    >
      {kind === "unauthenticated" ? (
        <ButtonLink variant="secondary" href={SIGN_IN_PATH}>
          Sign in again
        </ButtonLink>
      ) : null}
      {kind === "failed" ? (
        <>
          <p>The service may be busy or briefly unreachable. Nothing was lost.</p>
          {props.onRetry === undefined ? null : (
            <Button variant="secondary" onClick={props.onRetry}>
              Try again
            </Button>
          )}
        </>
      ) : null}
      {kind === "not-found" ? <p>Check the address, or pick a repository from the list.</p> : null}
    </Notice>
  );
}

/** What is on its way. Each shape is made of blocks as tall as what will replace them. */
const SKELETONS = {
  table: ["row", "row", "row", "row", "row", "row"],
  figures: ["heading", "figures", "heading", "row", "row", "row", "row"],
  review: ["title", "facts", "row", "row", "row"],
  text: ["line", "line", "line"],
} as const;

export type SkeletonShape = keyof typeof SKELETONS;

/** Holds the place of content that is on its way, and says what is loading. */
export function LoadingState(props: {
  readonly label: string;
  readonly shape: SkeletonShape;
}): ReactNode {
  return (
    <div className="loading" role="status">
      <span className="visually-hidden">{props.label}</span>
      <div className="skeleton" aria-hidden="true">
        {SKELETONS[props.shape].map((block, index) => (
          <span key={index} className={`skeleton-block skeleton-${block}`} />
        ))}
      </div>
    </div>
  );
}

/** Shows a resource once it has loaded, and its loading or error state until then. */
export function Loaded<Data>(props: {
  readonly resource: Resource<Data>;
  readonly loadingLabel: string;
  readonly shape: SkeletonShape;
  readonly onRetry?: () => void;
  readonly children: (data: Data) => ReactNode;
}): ReactNode {
  const { resource } = props;
  if (resource.status === "loading") {
    return <LoadingState label={props.loadingLabel} shape={props.shape} />;
  }
  if (resource.status === "error") {
    return (
      <ErrorState
        error={resource.error}
        {...(props.onRetry === undefined ? {} : { onRetry: props.onRetry })}
      />
    );
  }
  return props.children(resource.data);
}
