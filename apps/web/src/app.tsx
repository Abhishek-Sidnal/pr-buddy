import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { api } from "./api/client.js";
import { ErrorState, LoadingState, PageHeader } from "./components/common.js";
import { GatePage, PublicPage } from "./components/page-frame.js";
import { appInstallUrl } from "./github-links.js";
import { PRIVACY_PATH, PRIVACY_TITLE } from "./navigation.js";
import { LandingPage } from "./pages/landing.js";
import { PrivacyContent } from "./pages/privacy.js";
import { Shell } from "./shell.js";
import { useResource } from "./use-resource.js";

/** Decides between the sign-in page and the dashboard by asking the API who is signed in. */
export function App(): ReactNode {
  const { resource, reload } = useResource((signal) => api.me(signal), "me");
  // Asked once, without a session. If the answer is missing or unusable there is simply no
  // Install button: nothing else waits for it.
  const service = useResource((signal) => api.service(signal), "service").resource;
  const { pathname } = useLocation();
  const installUrl = service.status === "ready" ? appInstallUrl(service.data.appSlug) : undefined;

  if (resource.status === "loading") {
    return (
      <GatePage>
        <LoadingState label="Checking your session…" shape="text" />
      </GatePage>
    );
  }
  if (resource.status === "error" && resource.error.kind === "unauthenticated") {
    // The one page besides the first that a visitor may read without signing in.
    return (
      <PublicPage>
        {pathname === PRIVACY_PATH ? (
          <>
            <PageHeader title={PRIVACY_TITLE} />
            <PrivacyContent service={service} />
            <p>
              <Link to="/">Back to the first page</Link>
            </p>
          </>
        ) : (
          <LandingPage installUrl={installUrl} />
        )}
      </PublicPage>
    );
  }
  if (resource.status === "error") {
    return (
      <GatePage>
        <ErrorState error={resource.error} onRetry={reload} />
      </GatePage>
    );
  }

  const signOut = (): void => {
    // Whatever the answer, ask again who is signed in: that decides what is shown next.
    void api.signOut().then(reload, reload);
  };
  return <Shell me={resource.data} installUrl={installUrl} service={service} onSignOut={signOut} />;
}
