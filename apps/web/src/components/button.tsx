import type { ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "quiet";

const className = (variant: ButtonVariant): string => `button button-${variant}`;

/**
 * Does something on this page. With a `busyLabel` it says so while it works and cannot be
 * pressed again; both labels hold their place, so nothing around the button moves.
 */
export function Button(props: {
  readonly variant: ButtonVariant;
  readonly type?: "button" | "submit";
  readonly isDisabled?: boolean;
  readonly isBusy?: boolean;
  readonly busyLabel?: string;
  readonly onClick?: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const { busyLabel, isBusy = false } = props;
  return (
    <button
      type={props.type ?? "button"}
      className={className(props.variant)}
      disabled={isBusy || props.isDisabled === true}
      aria-busy={isBusy ? true : undefined}
      onClick={props.onClick}
    >
      {busyLabel === undefined ? (
        props.children
      ) : (
        <span className="button-labels">
          <span aria-hidden={isBusy}>{props.children}</span>
          <span aria-hidden={!isBusy}>{busyLabel}</span>
        </span>
      )}
    </button>
  );
}

/** Looks like a button and goes somewhere. Only for addresses this code made or checked. */
export function ButtonLink(props: {
  readonly variant: ButtonVariant;
  readonly href: string;
  /** Opens in a new tab, as every link from the dashboard to GitHub does. */
  readonly isExternal?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <a
      className={className(props.variant)}
      href={props.href}
      {...(props.isExternal === true ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {props.children}
    </a>
  );
}
