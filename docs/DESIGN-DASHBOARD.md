# Design: the dashboard

How a person signs in and reads the review history PR Buddy has stored. Decisions are recorded in
[BRAIN.md](BRAIN.md) (D-049 to D-056); threats and controls are in [SECURITY.md](SECURITY.md).

## 1. What this part delivers

- Sign-in with GitHub.
- A read-only HTTP API over the stored history, limited to what the signed-in person may see.
- A React application, `apps/web`, served by the API from the same origin.

The dashboard reads history and its API changes two things, both for an installation's owner only:
that installation's own AI key ([DESIGN-AI-KEYS.md](DESIGN-AI-KEYS.md)), and whether runs in runner
mode may report their reviews for it ([DESIGN-RUNNER.md](DESIGN-RUNNER.md), section 16.5; D-160).
Both are on the settings page. A repository is still configured through
`.github/pr-buddy.json`.

## 2. The dashboard is optional

It is on only when all of these are set (D-053): `DATABASE_URL`, `GITHUB_CLIENT_ID`,
`GITHUB_CLIENT_SECRET` and `PUBLIC_URL`. Otherwise its routes do not exist and the service works
exactly as before. Setting some but not all of the three dashboard variables stops start-up with
a message that names what is missing.

`PUBLIC_URL` is the address people type to reach the service. It must be `https://`, except for
`http://localhost` and `http://127.0.0.1` during development.

## 3. Sign-in

PR Buddy is a GitHub App, and a GitHub App can ask a person to identify themselves. That is the
only sign-in; there are no passwords and no user table (D-049).

```
Browser                         PR Buddy                              GitHub
  │  GET /auth/login               │                                     │
  │ ─────────────────────────────► │ state = 32 random bytes             │
  │  302 + state cookie            │                                     │
  │ ◄───────────────────────────── │                                     │
  │  authorize?client_id&state&redirect_uri                              │
  │ ───────────────────────────────────────────────────────────────────► │
  │  302 /auth/callback?code&state                                       │
  │ ◄─────────────────────────────────────────────────────────────────── │
  │  GET /auth/callback            │                                     │
  │ ─────────────────────────────► │ state matches the cookie?           │
  │                                │ exchange code for a user token ───► │
  │                                │ who is this? which installations? ► │
  │                                │ forget the token; create a session  │
  │  302 / + session cookie        │                                     │
  │ ◄───────────────────────────── │                                     │
```

- **State.** A random value is put in a short-lived cookie and in the request to GitHub. The
  callback continues only if both come back equal, compared in constant time. This stops someone
  from signing a victim's browser in to the attacker's account.
- **The user token is used once.** It reads the person's ID and login and the list of
  installations of this app that they can access, and is then dropped. It is never stored, logged
  or sent to the browser (D-049).
- **What a person may see** is exactly that list of installations, as GitHub reported it at
  sign-in (D-050). GitHub includes an installation when the person can access at least one of its
  repositories.

## 4. Sessions

| Property | Value                                                                                 |
| -------- | ------------------------------------------------------------------------------------- |
| Token    | 32 random bytes, sent only in a cookie                                                |
| Stored   | The SHA-256 of the token, the person's GitHub ID and login, installation IDs, expiry  |
| Lifetime | 8 hours, fixed. No renewal: signing in again refreshes the installation list          |
| Cookie   | `HttpOnly`, `SameSite=Lax`, `Path=/`; `Secure` and the `__Host-` prefix on `https://` |
| Sign-out | `POST /auth/logout` deletes the row and clears the cookie                             |
| Cleanup  | Expired rows are deleted from time to time when a session is created                  |

Sessions live in PostgreSQL (D-051), so they survive a restart and work across instances. A
stolen copy of the table holds only hashes, which cannot be turned back into cookies.

Access is a snapshot (D-050). If a person loses access to an installation, they keep seeing its
history until their session ends, at most 8 hours later.

## 5. Read API

Every route needs a session and answers `401 {"error":"unauthenticated"}` without one. Every
query is limited to the session's installation IDs **in SQL**, so a row outside them cannot be
selected, whatever ID is asked for. Something that exists but is not visible answers `404`, the
same as something that does not exist.

| Route                                                                      | Returns                                                                  |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `GET /api/me`                                                              | The signed-in person's login and how many installations                  |
| `GET /api/overview`                                                        | Totals for the last 30 days and the most recent reviews                  |
| `GET /api/usage`                                                           | Requests and tokens of AI reviews in the last 30 days; see below         |
| `GET /api/repositories`                                                    | Visible repositories with their latest review                            |
| `GET /api/repositories/:id/reviews`                                        | Reviews of one repository, newest first, 25 per page                     |
| `GET /api/reviews`                                                         | Reviews of every visible repository; `?status=` filters by outcome       |
| `GET /api/reviews/:id`                                                     | One review: findings, rule executions and the AI review record           |
| `GET /api/installations`; `PUT`, `DELETE` and `POST …/test` on an `ai-key` | An installation's own AI key; see [DESIGN-AI-KEYS.md](DESIGN-AI-KEYS.md) |
| `GET /api/runner-reports`                                                  | Each installation of the session: whether its runs may report            |
| `PUT /api/installations/:id/runner-reports`                                | Turns that on or off: `{ "enabled": true }`. Owners only                 |

The last two exist only with `RUNNER_REPORTS=on`. The `PUT` has the same locks as a write of an AI
key: the dashboard's `Origin`, the `X-PR-Buddy-Request` header, a body of at most 16 KB, `403` for
someone who is not an owner and `404` for an installation the session does not hold. Each change is
written to the audit table.

`POST /runner/reports` is not part of this API: it takes no session, and is described in
[DESIGN-RUNNER.md](DESIGN-RUNNER.md), section 16.

Paging uses a cursor made of the last row's time and ID, so a page never shifts when new reviews
arrive. IDs in paths and cursors are validated before they reach a query.

The API returns what the database holds and nothing more: no titles, descriptions, patches or AI
suggestion text exist there to return (D-031, D-046). Findings include file paths.

Every review carries `source`: `hosted`, or `runner` for one that a repository's own CI reported. Every
list marks a runner's review "Reported by a runner". Its own page says that the service did not make
or check it, that its figures are as the run reported them, and that AI suggestions are counted and
never stored. A hosted review carries no mark.

`GET /api/usage` answers requests and tokens, never an amount of money (D-164):

| Field          | Content                                                                                |
| -------------- | -------------------------------------------------------------------------------------- |
| `days`         | The period, 30 (`USAGE_DAYS`)                                                          |
| `maxRows`      | The most rows in each of the last two lists, 50 (`MAX_USAGE_ROWS`)                     |
| `totals`       | One row for each source that has an AI review in the period                            |
| `byDay`        | One row for each UTC day and source, newest first                                      |
| `byRepository` | One row for each repository and source, with its ID, owner and name; most tokens first |
| `byModel`      | One row for each provider, model and source; most tokens first                         |

Every row has `source`, `aiReviewCount`, `unrecordedReviewCount` (reviews without a recorded number of
requests), `requestCount`, `unreportedRequestCount` (requests without a token count), `inputTokens` and
`outputTokens`. The last four are `null` when no review in the row recorded them: that is not zero.
Only reviews in which a model was asked are counted (D-165).

A review carries `newerReviewId` when a later completed review of the same pull request exists at
another commit. The dashboard uses it to mark the review as out of date (D-059).

Apart from the writes named above, `POST /auth/logout` is the only request that changes anything.
The session cookie is
`SameSite=Lax`, so another site cannot make a browser send it with a `POST`, and the route also
rejects a request whose `Origin` header is not the dashboard's own.

## 6. The web application

`apps/web` is a React application built with Vite. The API serves its built files, so the
dashboard and its API share one origin: no CORS, and the cookie never crosses sites (D-052).

| Page         | Path                 | Shows                                                                                                       |
| ------------ | -------------------- | ----------------------------------------------------------------------------------------------------------- |
| Sign-in      | any, when signed out | What PR Buddy does, how to start, what it stores, what GitHub will share                                    |
| Overview     | `/`                  | Reviews, findings and failures in 30 days; recent reviews                                                   |
| Repositories | `/repositories`      | Each visible repository and its latest review                                                               |
| Repository   | `/repositories/:id`  | That repository's reviews, with paging                                                                      |
| Review       | `/reviews/:id`       | Outcome, counts by severity, findings list and detail, AI record                                            |
| History      | `/history`           | Every visible review, filtered by outcome through the address                                               |
| Usage        | `/usage`             | Requests and tokens of AI reviews in 30 days: totals, by day, repository and model; hosted and runner apart |
| Settings     | `/settings`          | Theme, the session, an installation's AI key and runner reports, where configuration lives, what is stored  |
| Privacy      | `/privacy`           | What the software does with data, and who runs this deployment. Open to everyone                            |
| Service      | `/operator`          | Use and failures across every installation, for listed operators only (DESIGN-OPERATIONS.md, section 5)     |

- The usage page says that tokens are what providers reported, that PR Buddy knows no prices, and that
  a runner's figures were not checked. "Not recorded" and "Not reported" stand where a number is
  missing. Without an AI review in the period it says so and shows no figures.
- The settings page shows, for each installation of the session, whether runner reports are accepted,
  and what accepting them means. An owner has a button that turns it on or off; anyone else reads who
  can. When `GET /api/runner-reports` answers `404` the section is not there (D-058).
- No secrets reach the browser. The application knows only what the read API returns.
- Everything from the API is rendered as text by React. Nothing is inserted as HTML.
- Links to GitHub are built from the owner, name, number and commit ID after each is checked
  against a strict pattern; a value that does not match gets no link.
- Responses carry a Content-Security-Policy that allows scripts, styles and requests from the
  dashboard's own origin only, forbids framing, and has no inline-script allowance.
- No component library and no analytics. Runtime dependencies: React, React Router, Zod and the
  bundled Geist fonts (D-055, D-150). Every API answer is parsed with a Zod schema before it is shown.
- Its look, components and states follow [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md): Console (D-148),
  dark and light themes, a sidebar that becomes a compact bar and a row of links on small screens.
- Ctrl+K or Cmd+K opens a command palette with the pages, the themes and "Sign out" (D-149). It uses
  no route of its own and does not search.
- On the review page `?finding=<number>` names the finding that is open, and `?finding=none` says that
  none is.
- The theme choice is kept in the browser's local storage. Nothing else is stored in the browser.

## 7. Configuration

| Variable               | Purpose                                                         |
| ---------------------- | --------------------------------------------------------------- |
| `GITHUB_CLIENT_ID`     | The GitHub App's client ID                                      |
| `GITHUB_CLIENT_SECRET` | A client secret generated on the app's settings page            |
| `PUBLIC_URL`           | Where the service is reached; the callback URL is built from it |
| `GITHUB_APP_SLUG`      | Optional. The app's name in `github.com/apps/<slug>`; section 8 |
| `RUNNER_REPORTS`       | Optional. `on` accepts reports of runs; `off` by default        |

`RUNNER_REPORTS=on` without the dashboard stops start-up.

The app's settings on GitHub must list `<PUBLIC_URL>/auth/callback` as a callback URL. Setup
steps are in [GITHUB_APP.md](GITHUB_APP.md).

## 8. Onboarding

How someone who has never used PR Buddy gets from the address of a hosted service to a first
review, without reading a guide. Decisions D-083 to D-085.

A new user never registers anything on GitHub. Registering the app is the operator's job, done
once ([GITHUB_APP.md](GITHUB_APP.md)). A user installs the operator's app.

### The path

```
prbuddy.example.com ──► "Install on GitHub" ──► GitHub: choose repositories, confirm
                                                        │
        dashboard, signed in  ◄── /auth/login ◄─────────┘  (the app's "Setup URL")
                │
                ▼
        "Getting started": installed ✓ → open a pull request → (optional) AI review
```

### The page a signed-out visitor sees

It replaces the bare sign-in page, at every address, and says, in this order:

1. What PR Buddy does, in sentences that are true of every deployment: it reviews pull
   requests with fixed rules, keeps one comment up to date, and never merges or changes code.
2. Two actions: **Install on GitHub** and **Sign in with GitHub**. Install is the main action
   when the service knows its app; otherwise it is absent and sign-in is the main action.
3. The steps: install, open a pull request, sign in to see history, optionally turn on AI.
4. What is stored and what is never stored: the same list as on the settings page, from one
   shared component, so the two cannot drift apart.
5. What GitHub shares at sign-in, as before.

It names no permission list of its own: GitHub shows the exact permissions before a person
confirms, and the operator may have registered the app differently from the guide.

### Where the Install link comes from (D-083)

The operator sets `GITHUB_APP_SLUG`, the app's name as it appears in `github.com/apps/<slug>`.
A route that needs no session, `GET /auth/service`, answers `{ "appSlug": "<slug>" }`, or
`null` when it is not set. The browser builds
`https://github.com/apps/<slug>/installations/new` through `github-links.ts`, which checks the
slug against a strict pattern first. Without the setting there is no Install button anywhere:
no button that leads nowhere (D-058). The service warns at start-up when the dashboard is on
and the slug is missing.

The slug is not a secret: it is in the address of the app's public page.

The same route also carries who runs the deployment and for how many days reviews are kept,
for the public page at `/privacy` ([DESIGN-OPERATIONS.md](DESIGN-OPERATIONS.md), section 4).

### Coming back from GitHub (D-084)

The operator sets the app's **Setup URL** to `<PUBLIC_URL>/auth/login`. After installing,
GitHub sends the person there, the normal sign-in runs, and they arrive on the dashboard with
the new installation already in their session. Nothing GitHub adds to that address is read:
which installations a person has is always asked of GitHub at sign-in (D-050). No new route.

### Getting started (D-085)

The overview shows a short list of steps until the first review exists. Each step's state
comes from what the service already knows, never from a flag the person ticks:

| Step                   | Done when                                                        |
| ---------------------- | ---------------------------------------------------------------- |
| Install the app        | The session has at least one installation                        |
| Get a first review     | A review exists for a visible repository                         |
| AI review, if you want | An installation of the session has its own key. Marked optional. |

The AI step appears only when the service offers installation keys, and says that a repository
must also opt in. The first step that is not done carries the action: the Install button, or
what to do in the repository. When the first review exists, the list is gone for good.

The notice shown to someone with no installation gains the Install button when the service
knows its app.

### Limits

- No terms of service or privacy policy: those are the operator's texts, and the service has
  nowhere to take them from yet. The page states what the software stores and sends.
- A person who installs the app while already signed in sees the new installation only after
  signing in again; the Setup URL does exactly that.
- The steps are per person, not per installation: someone with two installations sees the list
  only until any of their repositories has a review.

## 9. Testing

- Sign-in: the whole flow against a fake GitHub, including a wrong or missing state, a refused
  authorisation, a failed exchange, and canaries showing the user token is never logged or stored.
- Sessions: real PostgreSQL; expiry, sign-out, hashing, cleanup.
- Read API: two tenants in one database; every route is tried with the other tenant's IDs.
- Usage: real PostgreSQL; sums by day, repository, model and source, two tenants, the period, numbers
  that were not recorded, the row limits.
- Web: components and pages against a mocked API, including hostile text and unsafe link values.
