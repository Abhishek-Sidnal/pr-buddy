import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";
import { SIGN_IN_PATH } from "../api/client.js";
import { PRIVACY_PATH, PRIVACY_TITLE } from "../navigation.js";
import { ButtonLink } from "./button.js";
import { Icon } from "./icon.js";

/** The element that holds a page's content, for the skip link and for moving the focus. */
export const CONTENT_ID = "content";

export function Brand(): ReactNode {
  return (
    <span className="brand">
      <Icon name="brand" />
      PR Buddy
    </span>
  );
}

export function SkipLink(): ReactNode {
  return (
    <a className="skip-link" href={`#${CONTENT_ID}`}>
      Skip to content
    </a>
  );
}

/** The frame of the pages a visitor can read without signing in. */
export function PublicPage(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div className="public">
      <SkipLink />
      <header className="public-header">
        <Brand />
        <div className="public-links">
          <NavLink to={PRIVACY_PATH}>{PRIVACY_TITLE}</NavLink>
          <ButtonLink variant="secondary" href={SIGN_IN_PATH}>
            Sign in with GitHub
          </ButtonLink>
        </div>
      </header>
      <main id={CONTENT_ID} className="page public-main" tabIndex={-1}>
        {props.children}
      </main>
      <footer className="public-footer">
        <Brand />
        <Link to={PRIVACY_PATH}>{PRIVACY_TITLE}</Link>
      </footer>
    </div>
  );
}

/** Before it is known who is there: only the brand and what is being waited for. */
export function GatePage(props: { readonly children: ReactNode }): ReactNode {
  return (
    <main className="gate">
      <Brand />
      {props.children}
    </main>
  );
}
