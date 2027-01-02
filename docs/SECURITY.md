# PR Buddy — Security Design

How PR Buddy is built to be safe. To report a vulnerability, see the policy in
[../SECURITY.md](../SECURITY.md).

## 1. What PR Buddy must protect

| Asset                                                         | Why it matters                                                 |
| ------------------------------------------------------------- | -------------------------------------------------------------- |
| Source code under review                                      | It is often private and proprietary                            |
| Credentials: GitHub App key, webhook secret, AI provider keys | They grant access to repositories and paid services            |
| Integrity of review output                                    | A reviewer that can be tricked into silence is worse than none |
| Availability of the review service                            | A stuck reviewer blocks the team's workflow                    |

## 2. Trust boundaries

Everything in a pull request is written by someone PR Buddy does not trust: the title,
description, file names, file contents, commit messages and any configuration file inside the
repository. A contributor to an open-source project can be anyone.

```
untrusted                        │  trusted
─────────────────────────────────┼─────────────────────────────
PR title, body, paths, patches   │  engine code
repository configuration file    │  built-in rule code
webhook request body (M2)        │  operator-supplied secrets
AI model output (M3)             │  operator-supplied configuration
```

Data crosses from left to right only through a validating schema.

## 3. Threats and controls in Milestone 1

| #   | Threat                                                 | Control                                                                                                                                                                                    | Where                              |
| --- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| T1  | PR content is executed by the reviewer                 | The engine has no `eval`, `new Function`, `vm`, `child_process` or dynamic import; ESLint blocks them                                                                                      | `eslint.config.js`                 |
| T2  | Engine reads or writes files, or opens connections     | File, network and process modules are blocked by ESLint in engine source                                                                                                                   | `eslint.config.js`                 |
| T3  | Path traversal through file names (`../../etc/passwd`) | Paths must be relative with no `.`/`..` segments, backslashes or control characters                                                                                                        | `context/repo-path.ts`             |
| T4  | Oversized input exhausts memory or CPU                 | Hard limits on file count, path, patch, body and pattern sizes                                                                                                                             | `limits.ts`                        |
| T5  | Regular-expression denial of service                   | Regular expressions are anchored and use bounded quantifiers; text scanning uses `indexOf` loops; glob matching uses no regular expressions and is bounded by pattern length × path length | `diff/`, `utils/`                  |
| T6  | Unexpected fields smuggle data or behaviour            | Strict schemas reject unknown fields                                                                                                                                                       | `context/`, `config/`, `findings/` |
| T7  | Prototype pollution through `__proto__` keys           | Parsed data is copied by the schema; lookups use `Map` and `Object.hasOwn`                                                                                                                 | `config/resolve-config.ts`         |
| T8  | A rule impersonates another rule                       | The engine stamps the rule ID on every finding                                                                                                                                             | `engine/run-rule.ts`               |
| T9  | A rule modifies input seen by other rules              | Context and options are deep-frozen                                                                                                                                                        | `utils/deep-freeze.ts`             |
| T10 | A rule hangs or crashes the review                     | Per-rule time limit and error isolation                                                                                                                                                    | `engine/run-rule.ts`               |
| T11 | A rule floods the review with findings                 | Per-rule finding cap                                                                                                                                                                       | `engine/run-rule.ts`               |
| T12 | A finding points at an invented location               | File and line are verified against the diff or removed                                                                                                                                     | `findings/finding-location.ts`     |
| T13 | Error messages leak input                              | Errors name the field and constraint only                                                                                                                                                  | `errors.ts`, `utils/zod-issues.ts` |
| T14 | A typo in configuration silently disables a check      | Unknown rule IDs and unknown fields are errors                                                                                                                                             | `config/resolve-config.ts`         |

### Known limit of T10

A time limit stops waiting for an asynchronous rule. It cannot interrupt synchronous code that
never yields, because JavaScript runs one task at a time. Built-in rules are bounded by the input
limits. Third-party rules are trusted code chosen by the operator; running them in a worker thread
with a hard kill is a later option.

## 4. Supply chain

| Control                       | Detail                                                                                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Few runtime dependencies      | Server: Express, a rate limiter, `pg`, `pino`, Octokit and Zod. Browser: React, React Router, Zod, two font files. No AI vendor SDK (D-060)                                                     |
| Lockfile                      | `package-lock.json` is committed; CI installs with `npm ci` and verifies registry signatures                                                                                                    |
| Pinned actions                | Every GitHub Action is referenced by a full commit SHA, with its version in a comment (D-070)                                                                                                   |
| Pinned images                 | Every base image, in Dockerfiles, Compose files and the CI service, is referenced by its `sha256` digest (D-070)                                                                                |
| Pins are enforced             | `scripts/check-pins.sh` runs in CI and fails on any action or image referenced by a tag alone                                                                                                   |
| Automated updates             | Dependabot for npm, GitHub Actions, Dockerfiles and Compose files, so pins move by reviewed pull request                                                                                        |
| Audit                         | CI runs `npm audit` on production dependencies                                                                                                                                                  |
| The review of this repository | `pr-buddy.yml` runs the released Action at a pinned commit, never the pull request's own; its token may write comments only, and its two secrets are not given to a fork's pull request (D-155) |
| CI permissions                | The check workflow's token is read-only and no secret is available to it                                                                                                                        |
| Published image               | Built and pushed by one job that runs for `main` and version tags only, never for a pull request; only that job may write packages (D-082)                                                      |
| Image named by the operator   | The example stack has no default image; the guide has operators name it by digest, and a release's digest is in the publishing job's summary                                                    |
| No secrets in the repository  | `.gitignore` excludes `.env` files and private keys                                                                                                                                             |

Known limits: the published image is not signed and carries no provenance attestation, so its
origin rests on the registry's access control; the `edge` tag is pushed when a commit lands on
`main`, before that commit's checks have finished; the digest of the PostgreSQL image used as a CI service is not updated by
Dependabot and must be moved by hand; npm dependencies are locked by version and integrity hash,
which is what the lockfile provides, not vendored.

## 5. Development practices

- Review every dependency before adding it; prefer none.
- Never commit credentials, tokens or real customer code. Fixtures are invented.
- Never log pull request contents at info level; patches can contain secrets.
- Treat a security-relevant ESLint suppression as a change that needs review.

## 6. Threats and controls in Milestone 2 — GitHub App

| #   | Threat                                                                                    | Control                                                                                                                                                                                      | Where                                                                                           |
| --- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| G1  | Forged webhook                                                                            | `X-Hub-Signature-256` is verified as HMAC-SHA256 over the raw body with a constant-time comparison, before the body is parsed; failures get `401`                                            | `github-client/webhook/verify-signature.ts`                                                     |
| G2  | Replayed or repeated delivery                                                             | Delivery IDs are remembered for 24 hours; a repeat is acknowledged and not processed                                                                                                         | `api/modules/github/delivery-store.ts`                                                          |
| G3  | Webhook body used as a source of truth                                                    | The payload only triggers a review; the pull request is fetched from the API                                                                                                                 | `api/modules/reviews/review.service.ts`                                                         |
| G4  | Oversized or flooding requests                                                            | 1 MB body limit, per-address rate limit, bounded queue with `503` beyond it                                                                                                                  | `api/app.ts`, `api/modules/reviews/review-queue.ts`                                             |
| G5  | Excess privilege                                                                          | Three permissions only: metadata, pull requests, and one named file                                                                                                                          | [DESIGN-GITHUB.md](DESIGN-GITHUB.md) section 8                                                  |
| G6  | Long-lived credentials                                                                    | Short-lived installation tokens issued per installation; no personal tokens                                                                                                                  | `github-client/api/octokit-client.ts`                                                           |
| G7  | A contributor weakens checks on their own pull request                                    | Configuration is read at the base commit, never from the pull request's commits                                                                                                              | `api/modules/reviews/review.service.ts`                                                         |
| G8  | A review of an old commit overwrites a newer one                                          | One review at a time per pull request; the head commit is compared again immediately before publishing. This narrows the window but cannot close it; see "Stale results" in DESIGN-GITHUB.md | `review-queue.ts`, `review.service.ts`                                                          |
| G9  | Contributor-chosen text injects mentions, links or HTML into the comment                  | Evidence is rendered as code; messages are escaped; `@` is neutralised                                                                                                                       | `github-client/output/render-summary.ts`                                                        |
| G10 | Someone copies the comment marker to hijack or block updates                              | Only a comment written by this app is treated as PR Buddy's                                                                                                                                  | `github-client/output/publish-summary.ts`                                                       |
| G11 | Contributor code is executed                                                              | Nothing is checked out, installed or run; only API data is read                                                                                                                              | whole design                                                                                    |
| G12 | Secrets leak through logs or errors                                                       | Start-up errors name variables, never values; logs exclude pull request content and redact credentials; HTTP errors are generic                                                              | `api/config/env.ts`, `api/logger.ts`, `api/middleware/`                                         |
| G13 | Internal details leak in HTTP responses                                                   | Fixed response bodies; no stack traces; `X-Powered-By` removed                                                                                                                               | `api/app.ts`                                                                                    |
| G14 | The container is compromised                                                              | Runs as an unprivileged user, read-only file system, all capabilities dropped                                                                                                                | `docker/api.Dockerfile`, `compose.yaml`                                                         |
| G15 | A huge pull request exhausts memory                                                       | Patches are capped at 1 million characters each and 10 million per review; the client drops patches past the budget as each page arrives, and the engine rejects input that exceeds it       | `github-client/api/octokit-client.ts`, `mapping/to-review-context.ts`, `review-engine/context/` |
| G16 | A malformed patch makes an invented line look verified                                    | A hunk must contain exactly the lines its header declares, or none of its lines can verify a location                                                                                        | `review-engine/diff/parse-patch.ts`                                                             |
| G17 | GitHub rate limits leave reviews silently undone                                          | Short rate limits are waited out and retried; longer ones fail the review with a distinct log message; a failed review's delivery can be redelivered                                         | `github-client/api/retry.ts`, `api/modules/github/webhook.router.ts`                            |
| G18 | A rule leaks source code into a stored or published finding                               | Rules that read added lines report what was found and where, never the line's text; a test asserts it                                                                                        | `review-engine/rules/debug-statements.rule.ts`                                                  |
| G19 | A crafted line makes text matching slow                                                   | Lines over 1,000 characters are skipped, or read only that far; expressions are simple and fixed or built only from validated method names                                                   | `review-engine/rules/debug-statements.rule.ts`, `workflow-lines.ts`                             |
| G20 | Re-reviewing floods a pull request with repeated line comments                            | Comments are reconciled by fingerprint and capped at 20 per review                                                                                                                           | `github-client/output/inline-comments.ts`                                                       |
| G21 | PR Buddy deletes someone else's comment                                                   | Only comments authored by the app itself and carrying its marker are ever deleted                                                                                                            | `github-client/api/octokit-client.ts`, `inline-comments.ts`                                     |
| G22 | Thresholds silently hide findings                                                         | The number hidden is reported in the comment and stored with the review                                                                                                                      | `render-summary.ts`, `postgres-review-store.ts`                                                 |
| G23 | A finding about a leaked credential republishes it in a comment, a stored review or a log | The finding holds the kind and the location only: no part of the value, its length or its name. The fingerprint is made from the same fields. Tests search the findings for a canary value   | `review-engine/rules/hardcoded-secrets.rule.ts`                                                 |
| G24 | A crafted line or a repository's own pattern makes the credential check slow              | 5,000 characters of a line are read; each candidate costs a bounded amount of work; no pattern comes from configuration (D-118)                                                              | `review-engine/rules/secret-formats.ts`, `secret-assignments.ts`                                |
| G25 | A workflow change lets outsiders' code or text run with secrets                           | `workflow-risks` points at the added lines that do so, as far as a diff shows it. A signal for the reviewer, not a guarantee; its limits are in [RULES.md](RULES.md)                         | `review-engine/rules/workflow-risks.rule.ts`                                                    |

### Known limits in Milestone 2

- **One page of GitHub's file listing is held in memory before it can be trimmed.** GitHub
  limits the size of that response itself; PR Buddy cannot bound it further without streaming.
- **Delivery memory and the queue live in the process.** After a restart a redelivered event is
  processed again. That is safe, because publishing updates one comment in place, but it costs a
  review. A database removes this limit; see D-018 in [BRAIN.md](BRAIN.md).
- **Rate limiting is per process and per client address.** Behind several instances or a proxy,
  set `TRUST_PROXY` correctly and rate-limit at the proxy as well.
- **Secrets come from environment variables.** A production deployment should inject them from a
  secret store.
- **There is no multi-tenant data yet.** Each review uses a token scoped to the installation that
  sent the event, and nothing is stored, so there is no cross-tenant data to protect.

## 6A. Threats and controls in Milestone 3 — storage

| #   | Threat                                                              | Control                                                                                                                                                       | Where                                           |
| --- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| S1  | SQL injection through repository names, rule output or delivery IDs | Every statement is parameterised; no SQL text is built from input. The only identifier placed in SQL, a test schema name, is checked against a strict pattern | `api/database/`, `api/modules/**/postgres-*.ts` |
| S2  | The database password leaks                                         | It is read from `DATABASE_URL` only, never logged; start-up errors name the variable; connection errors are logged by name and code, not message              | `api/config/env.ts`, `api/logger.ts`            |
| S3  | Stored source code becomes a liability                              | Titles, descriptions, patches, file contents and error messages are never stored                                                                              | `api/modules/reviews/postgres-review-store.ts`  |
| S4  | One tenant reads another's history                                  | Every read is limited in SQL to the installations of the signed-in session; see W1 in section 6C                                                              | `api/modules/history/postgres-history-store.ts` |
| S5  | A half-written review misleads later readers                        | A review, its rule executions and findings are written in one transaction                                                                                     | `postgres-review-store.ts`                      |
| S6  | Two instances both accept one delivery                              | Claiming is a single atomic statement that returns a row only to the first claimant                                                                           | `postgres-delivery-store.ts`                    |
| S7  | A storage outage takes reviews down                                 | Saving happens after publishing and its failure is logged, not raised. Readiness reports the outage                                                           | `review.service.ts`, `app.ts`                   |
| S8  | Instances starting together corrupt the schema                      | Migrations run in one transaction under an advisory lock                                                                                                      | `api/database/migrate.ts`                       |
| S9  | An edited migration silently diverges from the database             | Checksums of applied migrations are verified at start-up                                                                                                      | `api/database/migrate.ts`                       |

### Known limits

- **File paths are stored** inside findings. Protect the database as you would the repositories.
- **No retention limit.** Reviews are kept until deleted.
- **Encryption in transit depends on the connection string.** Use `sslmode=require` or stronger
  for a database that is not on the same private network.
- **The development database password is in `compose.yaml`.** It is for local development only
  and the port is not published.

## 6B. Threats and controls in Milestone 3 — AI review

Design: [DESIGN-AI.md](DESIGN-AI.md). None of this runs until an operator names a provider and a
repository opts in.

| #   | Threat                                                          | Control                                                                                                                                 | Where                                           |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| A1  | Code is sent to a third party nobody agreed to                  | Two switches, both off by default: the operator's provider and the repository's `ai.enabled`, read at the base commit                   | `api/modules/reviews/review.service.ts`         |
| A2  | A pull request tells the model what to write (prompt injection) | Content is one JSON document apart from fixed instructions. The reply is constrained by A3 to A6 whatever the model was persuaded to do | `ai-reviewer/prompt/build-prompt.ts`            |
| A3  | The model invents a file or a line                              | File and line are verified against the files that were sent; an unverifiable suggestion is dropped                                      | `ai-reviewer/output/to-findings.ts`             |
| A4  | The reply is malformed, huge or not what was asked for          | Length limit, JSON parse, schema per entry, at most 10 suggestions                                                                      | `ai-reviewer/output/parse-response.ts`          |
| A5  | The model overstates its certainty or raises an alarm           | Confidence fixed at 0.5; severity capped at `high`; rule ID and evidence set by PR Buddy                                                | `ai-reviewer/output/to-findings.ts`             |
| A6  | Model text creates links, mentions, images or HTML in a comment | Every suggestion is published through `escapeMarkdown`; suggestions are labelled as unverified model output                             | `github-client/output/render-summary.ts`        |
| A7  | Credentials are sent to the provider                            | Credential-like files and lockfiles are never selected; only lines visible in the diff are sent                                         | `ai-reviewer/prompt/select-files.ts`            |
| A8  | A large pull request runs up cost or hangs a review             | Budgets for files, characters, line length, output tokens and time; one request, no retry                                               | `ai-reviewer/limits.ts`, `ai-reviewer.ts`       |
| A9  | A provider outage or bad reply takes reviews down               | The reviewer returns a status and never throws; rule findings are published regardless                                                  | `ai-reviewer/ai-reviewer.ts`                    |
| A10 | Prompt or reply text leaks through logs or the database         | Only status, counts, tokens, duration and the error's name are logged or stored; suggestion text is not stored                          | `review.service.ts`, `postgres-review-store.ts` |
| A11 | A provider's name or model, once published, injects Markdown    | Both are checked against a strict pattern when the reviewer is created, and rendered as inline code                                     | `ai-reviewer/provider.ts`                       |
| A12 | A provider key leaks                                            | Keys are read from the environment once, redacted in logs, absent from errors, and never sent to the browser                            | `api/config/env.ts`, `api/logger.ts`            |
| A13 | A provider's error reply leaks the prompt                       | A failed reply becomes an error named after its HTTP status; its body is not read                                                       | `ai-reviewer/providers/http.ts`                 |
| A14 | Code is sent over an unencrypted connection                     | A base URL must be `https://`, or `http://` on the same machine; credentials, queries and fragments in it are refused                   | `ai-reviewer/providers/provider-settings.ts`    |
| A15 | A request is redirected to another AWS host or path             | The region is checked against a strict pattern and the model is one encoded path segment                                                | `provider-settings.ts`, `providers/bedrock.ts`  |
| A16 | A vendor SDK brings in a compromised dependency                 | No SDK is installed; each provider is one file over `fetch`, and request signing is implemented and tested here                         | `ai-reviewer/providers/`                        |
| A17 | A mis-set provider fails at the first pull request              | Settings are validated at start-up and the service refuses to start, naming the variable                                                | `api/config/env.ts`                             |

### Known limits

- **Prompt injection is bounded, not prevented.** A pull request can still persuade a model to
  write a misleading suggestion about a real line. It is published as an unverified suggestion
  with confidence 0.5, and it cannot carry a link, a mention or a location outside the diff.
- **Resistance to prompt injection is not measured.** The controls above are covered by tests
  with scripted replies; see the tracker for which providers have answered a real request.
- **AWS credentials come from the environment only.** A long-lived access key in a file is the
  weakest way to hold them. Prefer a Bedrock API key with a short lifetime or temporary
  credentials, scoped to `bedrock:InvokeModel` on the one model.
- **The model's name is published.** It appears in the comment and the database. An inference
  profile given as an ARN would show the AWS account number; use the profile ID instead.
- **A secret inside an ordinary source file is sent.** Files are excluded by name only. The rule
  `hardcoded-secrets` may report the secret, but does not stop the file being sent.

## 6C. Threats and controls in Milestone 3 — dashboard

Design: [DESIGN-DASHBOARD.md](DESIGN-DASHBOARD.md).

| #   | Threat                                                            | Control                                                                                                                                                                        | Where                                              |
| --- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| W1  | One tenant reads another's history                                | Every statement filters by the session's installation IDs; hidden and missing both answer `404`                                                                                | `api/modules/history/postgres-history-store.ts`    |
| W2  | Someone is signed in to an attacker's account (login CSRF)        | Random `state` in a cookie and in the request, compared in constant time; the cookie is cleared after one use                                                                  | `api/modules/auth/auth.router.ts`                  |
| W3  | A GitHub user token leaks                                         | Used once at sign-in and dropped: never stored, logged or sent to the browser                                                                                                  | `auth.router.ts`, `github-client/oauth/`           |
| W4  | A session cookie is stolen by a script or over plain HTTP         | `HttpOnly`; `Secure` with the `__Host-` prefix on HTTPS; `PUBLIC_URL` must be HTTPS except on localhost                                                                        | `api/modules/auth/session-cookie.ts`, `config/env` |
| W5  | A copy of the database yields working sessions                    | Only the SHA-256 of each 256-bit random token is stored                                                                                                                        | `api/modules/auth/postgres-session-store.ts`       |
| W6  | A session outlives its welcome                                    | Fixed 8-hour lifetime, no renewal; sign-out deletes the row; expired rows are purged                                                                                           | `postgres-session-store.ts`                        |
| W7  | Another site makes the browser act (CSRF)                         | Sign-out is a `POST` behind a `SameSite=Lax` cookie and an `Origin` check; the two settings have the locks of K7 and R50                                                       | `auth.router.ts`                                   |
| W8  | Stored text runs as script in the dashboard                       | React renders all API data as text; no HTML insertion; CSP allows scripts from the dashboard's origin only, none inline                                                        | `apps/web/src`, `api/modules/web/`                 |
| W9  | A stored value becomes a malicious link                           | GitHub links are built from values checked against strict patterns; otherwise no link is rendered                                                                              | `apps/web/src/github-links.ts`                     |
| W10 | The dashboard is framed to trick clicks                           | `frame-ancestors 'none'` and `X-Frame-Options: DENY`                                                                                                                           | `api/modules/web/`                                 |
| W11 | The callback is used as an open redirect                          | It only ever redirects to fixed paths on the dashboard's own origin                                                                                                            | `auth.router.ts`                                   |
| W12 | Sign-in or the read API is hammered                               | Rate limits per client address on `/auth` and `/api`; page size fixed at 25                                                                                                    | `api/app.ts`                                       |
| W13 | A hostile ID or cursor reaches a query                            | Path and query values are validated with Zod first, and every statement is parameterised                                                                                       | `api/modules/history/history.router.ts`            |
| W14 | The client secret leaks                                           | Read from the environment only, redacted in logs, never part of an error or a response                                                                                         | `config/env.ts`, `logger.ts`                       |
| W15 | A half-configured dashboard exposes something                     | Without all its settings and a database, its routes are not registered                                                                                                         | `api/main.ts`, `config/env.ts`                     |
| W16 | The public route for the app's name reveals more, or is abused    | It answers only what the operator configured for the public, takes no input, needs no session and is rate limited with sign-in                                                 | `api/modules/auth/auth.router.ts`                  |
| W17 | A configured app name turns the Install link into another address | The name is checked against a pattern when configured, and again in the browser before a link is built; the host is fixed                                                      | `config/env.ts`, `web/src/github-links.ts`         |
| W18 | An address from GitHub after installation claims an installation  | Nothing in that address is read; access is asked of GitHub at sign-in (D-050, D-084)                                                                                           | `api/modules/auth/auth.router.ts`                  |
| W19 | Usage figures tell of another tenant, or of what was reviewed     | The same filter by installation in every statement; the answer holds repository and model names, counts and tokens only; lists are limited to 50 rows; tested with two tenants | `api/modules/history/postgres-usage.ts`            |

### Known limits

- **Access is a snapshot.** Losing access to an installation takes effect when the session ends,
  at most 8 hours later (D-050).
- **Anyone with access to an installation sees all of its history.** There are no roles, and
  GitHub lists an installation for a person who can reach any one of its repositories.
- **File paths are visible** in findings to everyone who can sign in for that installation.
- **Sessions store a GitHub ID and login** for up to 8 hours after sign-in, plus cleanup time.

## 6D. Threats and controls in Milestone 4 — deployment

Guide: [DEPLOYMENT.md](DEPLOYMENT.md). The controls marked "example stack" are in `deploy/`; a
deployment built another way has to provide its own.

| #   | Threat                                                          | Control                                                                                                                                         | Where                                          |
| --- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| P1  | Traffic is read or changed in transit                           | The example stack serves HTTPS only; port 80 redirects. `PUBLIC_URL` must be HTTPS except on localhost                                          | `deploy/Caddyfile`, `config/env.ts`            |
| P2  | A browser is downgraded to HTTP later                           | Over an HTTPS address every response carries `Strict-Transport-Security` for a year                                                             | `api/app.ts`                                   |
| P3  | The API or the database is reached around the proxy             | In the example stack neither publishes a port; only the proxy does                                                                              | `deploy/compose.yaml`                          |
| P4  | A deployment runs with a known database password                | The example stack has no default and refuses to start without one                                                                               | `deploy/compose.yaml`                          |
| P5  | A visitor escapes the rate limit by forging `X-Forwarded-For`   | The proxy replaces the header; the API trusts exactly the configured number of proxies                                                          | `deploy/compose.yaml`, `api/app.ts`            |
| P6  | Every visitor shares one rate limit, or the wrong one is used   | The service warns at start-up when the address is HTTPS and no proxy is trusted                                                                 | `config/env.ts`, `api/main.ts`                 |
| P7  | A compromised API container changes itself or gains privileges  | Unprivileged user, read-only file system, all capabilities dropped, no new privileges                                                           | `docker/api.Dockerfile`, `deploy/compose.yaml` |
| P8  | An oversized request ties up the service                        | The proxy refuses bodies over 2 MB; the API refuses webhook bodies over 1 MB                                                                    | `deploy/Caddyfile`, `webhook.router.ts`        |
| P9  | A restart silently drops reviews that were already acknowledged | Requests are stored before the webhook is acknowledged and recovered at start-up, at most three times within a day                              | `api/modules/reviews/pending-review-store.ts`  |
| P10 | History grows without limit and outlives its use                | Reviews are deleted after a configurable number of days, 365 by default                                                                         | `api/modules/reviews/retention.ts`             |
| P11 | Data stays behind after the app is uninstalled                  | The signed uninstall event deletes that installation's history and sessions; suspension ends its sessions                                       | `api/modules/github/installation-store.ts`     |
| P12 | A forged or replayed installation event deletes data            | The event passes the same signature check as every webhook; deletion is limited to the installation it names; applying it twice changes nothing | `webhook.router.ts`, `installation-store.ts`   |

### Known limits

- **One machine, no redundancy.** An outage loses webhooks until they are redelivered.
- **Recovery is at-least-once and for one instance.** A review interrupted after it published
  runs again and updates the same comment. Two instances would each recover the same requests.
- **A person removed from an organisation keeps dashboard access until their session ends.**
  GitHub does not send the app an event for that; only uninstall, suspension and repository
  removal end access at once.
- **Backups are manual.** The guide gives the commands; nothing schedules them.
- **The database connection inside the stack is unencrypted.** It never leaves the stack's
  private network. The service warns if `sslmode=disable` is used anywhere.
- **Secrets are in a file on the host.** `deploy/.env` must be readable by the operator alone.
  There is no integration with a secret manager.

## 6E. Threats and controls in Milestone 5 — customers' AI keys

Design: [DESIGN-AI-KEYS.md](DESIGN-AI-KEYS.md). This is the first place the service stores a
secret that is not its own.

| #   | Threat                                                         | Control                                                                                                                          | Where                                          |
| --- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| K1  | A copy of the database reveals customers' keys                 | AES-256-GCM under a master key that is only in the environment; a new nonce for every save                                       | `api/modules/ai-keys/secret-cipher.ts`         |
| K2  | A ciphertext is moved to another installation's row            | The installation ID and provider are authenticated with the ciphertext; decryption elsewhere fails                               | `secret-cipher.ts`, `postgres-ai-key-store.ts` |
| K3  | A key is read back through the API or the browser              | No route returns it; responses carry the provider, model and last four characters only                                           | `api/modules/ai-keys/ai-key.router.ts`         |
| K4  | A key appears in a log or an error                             | `apiKey` is redacted in logs; provider errors are reduced to a status (D-062); tests assert it with canaries                     | `api/logger.ts`, `ai-reviewer/providers/`      |
| K5  | A member who is not an owner redirects the organisation's code | Writes need the owner role, read from GitHub at sign-in; anything short of a clear yes is no                                     | `github-client/oauth/`, `ai-key.router.ts`     |
| K6  | One tenant changes or uses another tenant's key                | Every statement is keyed by the installation; an installation outside the session answers `404`                                  | `postgres-ai-key-store.ts`                     |
| K7  | Another site makes a signed-in browser change a key (CSRF)     | `SameSite=Lax` cookie, an `Origin` check, and a custom header that a cross-site form cannot send                                 | `ai-key.router.ts`                             |
| K8  | A customer points the service at an internal address (SSRF)    | Customers choose a provider, never an address; hosts are fixed in code and the region is pattern-checked                         | `ai-key.schema.ts`                             |
| K9  | A failing customer key sends code to the operator's provider   | An installation with a key never falls back                                                                                      | `api/modules/reviews/review.service.ts`        |
| K10 | Nobody can tell who changed a key                              | An audit row per change: installation, user ID, action, time                                                                     | `postgres-ai-key-store.ts`                     |
| K11 | A key outlives the installation                                | Uninstalling deletes it with the installation's other data                                                                       | `api/modules/github/installation-store.ts`     |
| K12 | The feature runs without encryption                            | Without the master key its routes are not registered; a malformed master key stops start-up                                      | `config/env.ts`, `api/app.ts`                  |
| K13 | The save route is used to test stolen keys in bulk             | It needs an owner's session and is rate limited with the rest of the API                                                         | `api/app.ts`                                   |
| K14 | An Azure resource name is used to reach another host           | Lower-case letters, digits and hyphens only, so no dot, slash, colon or `@`; the domain is fixed in code                         | `ai-key-store.ts`                              |
| K15 | The test route spends a customer's money, or leaks the key     | Owners only, the three locks of a write, rate limited; it answers a result and a status, never the key                           | `ai-key.router.ts`                             |
| K16 | The Members permission is used for more than the owner check   | One request, for the signing-in person's own membership; no member list is fetched or stored; a refusal is logged by status only | `github-client/oauth/user-auth-client.ts`      |

## 6F. Threats and controls in Milestone 5 — operations

Design: [DESIGN-OPERATIONS.md](DESIGN-OPERATIONS.md).

| #   | Threat                                                                 | Control                                                                                                                                    | Where                          |
| --- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| O1  | The server is lost and the history and keys with it                    | A nightly dump is copied to a bucket elsewhere; a restore from the bucket has been carried out                                             | `deploy/backup.sh`             |
| O2  | A stolen backup reveals customers' AI keys                             | Keys are encrypted in the database; the master key is not in the backup and is kept separately                                             | `deploy/backup.sh`, D-086      |
| O3  | Whoever takes over the server deletes or reads the backups             | The server's credential may only write objects and publish alerts; the bucket keeps versions                                               | Bucket and credential policy   |
| O4  | A backup that cannot be restored goes unnoticed                        | Each dump is listed with `pg_restore` before it is kept; a failed run alerts; the watcher alerts on a stale one                            | `deploy/backup.sh`, `watch.sh` |
| O5  | The service fails and nobody knows                                     | A watcher checks reachability, containers, certificate, disk, backups and failed reviews, and alerts on change                             | `deploy/watch.sh`              |
| O6  | An alert leaks what was reviewed                                       | A message names the site and the failing checks only                                                                                       | `deploy/watch.sh`              |
| O7  | The server is down and so is its watcher                               | Documented: an alarm outside the server is needed; the example deployment uses its provider's                                              | `docs/DEPLOYMENT.md`           |
| O8  | One installation takes the whole review queue                          | The next job is chosen across installations; one installation's waiting reviews are capped                                                 | `review-queue.ts`, D-089       |
| O9  | An operator's contact or link becomes a script or another site         | Each is checked against a pattern when configured and again in the browser; links are `https://` only                                      | `config/env.ts`, `web/`        |
| O10 | The privacy page promises what the software does not do                | Its software statements are fixed text reviewed with the code; operator statements come only from settings                                 | `web/src/pages/privacy.tsx`    |
| O11 | Someone who is not the operator reads figures about every installation | The route checks the session's GitHub user ID against a configured list and answers `404` otherwise; without the list it is not registered | `api/modules/operator/`        |
| O12 | A stolen operator session reveals customers' work                      | The view holds account names and counts only: no repository, pull request, finding, file path, login or key                                | `operator-store.ts`            |
| O13 | The queries that cross installations are reused where they must not be | They are in a store of their own that only the operator router receives                                                                    | `api/app.ts`                   |
| O14 | Registering an app leaks its secrets or is hijacked by another page    | The command checks a random state, talks to GitHub over HTTPS, writes the credentials to a file readable by its owner and prints none      | `api/src/cli/register-app.ts`  |

### Known limits

- **The running service can decrypt.** Encryption protects backups and database access, not a
  takeover of the service itself. Customers should use a key made for PR Buddy, with a limit.
- **The master key is an environment variable.** A key service is the better home for a hosted
  service; the cipher is an interface so that one can be added.
- **The owner role is a snapshot** from sign-in, for at most eight hours.
- **The last four characters of a key are stored in clear**, to let an owner recognise it.

## 6G. Threats and controls designed for runner mode

Design: [DESIGN-RUNNER.md](DESIGN-RUNNER.md). **Accepted on 2026-10-11.**
Each control is built, and tested against the threat beside it, in the phase that
introduces it (DESIGN-RUNNER.md, section 18). Runner mode moves the
review into the repository's CI, which removes some threats and adds others.

**Built so far.** R1, R2, R8, R10, R13, R15 (the summary comment) and R16 with phase 1. With
the first change of phase 2, the parts of R4, R5, R12 and R14 that concern the tools: paths are
confined, links are never followed (D-113), `.git` and never-sent names are refused (D-115),
`search` compares literally, and every tool answer is bounded. Their tests run against a real
file system. With the second, the tool loop: its limits on steps, tokens and time (R6, R14), and
its handling of a reply that asks for what it may not have (part of R3). No model has been asked
yet. With the third, the filter on what was read (R7), the gates before any cost (R6), and the
Action's inputs for a key (R12). All of it is tested with a scripted model. **No real model and no
real workflow has exercised any of phase 2**, so how a real model behaves against R3, R18 or R20
is not known.

Phase 3a adds R18 to R22 and the controls for them: each specialist's own record and the shared
filter, the lead's decisions by identifier, and the one budget. Tests give the lead a candidate
that tells it to keep everything, a lead that keeps what it was not given, one that keeps without
reading, one that answers nonsense, and a budget that runs out midway. All with a scripted model.

Phase 3b adds R28 to R31. Tests read back oversized, malformed and forged state, text with mentions,
Markdown and HTML, a comment by another identity, a rebased branch and cut diffs, and check with
canaries that nothing of a suggestion, a reply or an error is logged. Also with a scripted model.

Phase 5 adds R36 to R39, and completes R15 for line comments. Tests run the same commit twice, push,
rebase, copy the marker as another identity and as another workflow, forge a remembered suggestion,
have GitHub refuse each request and reach every limit. With an in-memory GitHub; none was posted for real.

"Not a problem" adds R40 to R43. Tests reply as every kind of author, as the author of a fork, as a bot and as
the workflow; quote, extend and misspell the phrase; reply under comments that only look like the runner's; forge the
stored copy; delete the reply; and make the list fail. With an in-memory GitHub; no real reply was read.

| #   | Threat                                                                                        | Control                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | A pull request makes the run execute its code                                                 | Nothing from the pull request is installed, built or run; the Action's code comes from a pinned version of PR Buddy                                                                                                                                                                                                                                                                              |
| R2  | A fork's pull request obtains the AI key                                                      | The `pull_request_target` trigger is never used; without secrets the Action runs the rules only                                                                                                                                                                                                                                                                                                  |
| R3  | Text in the pull request or the repository steers the model                                   | It is passed as data; the model has read-only tools, no network and no shell; its output goes through the filter                                                                                                                                                                                                                                                                                 |
| R4  | The model reads outside the checkout, or a credential file                                    | Paths are resolved and confined; links that leave are refused; credential patterns are never read                                                                                                                                                                                                                                                                                                |
| R5  | The model is given a pattern that hangs the run                                               | `search` takes a literal string; every tool call is bounded                                                                                                                                                                                                                                                                                                                                      |
| R6  | A run spends without limit                                                                    | Gates before any model cost; a ceiling on steps and on tokens; early stop is stated in the comment                                                                                                                                                                                                                                                                                               |
| R7  | The model invents a finding about code it never opened                                        | A finding must point at lines recorded as read in that run, or it is dropped                                                                                                                                                                                                                                                                                                                     |
| R8  | A pull request switches its own repository's mode or rules                                    | The configuration is read at the base commit, in the Action as in the service                                                                                                                                                                                                                                                                                                                    |
| R9  | A repository is reviewed twice, or a run claims another repository                            | The mode is one value per repository; a report is accepted only with GitHub's identity token for that repository                                                                                                                                                                                                                                                                                 |
| R10 | The Action deletes or edits someone else's comment                                            | Only comments with PR Buddy's marker, written by the same identity, are touched                                                                                                                                                                                                                                                                                                                  |
| R11 | A report to the service carries code                                                          | The report's schema has the fields the service stores for a hosted review, plus counts of requests; unknown fields, AI suggestion text and anything else make it invalid (D-162)                                                                                                                                                                                                                 |
| R12 | The AI key appears in a log, a comment or a tool result                                       | Tools cannot read the environment; the key is masked by GitHub and redacted by the runner's logger                                                                                                                                                                                                                                                                                               |
| R13 | Both reviewers act on one pull request, or a broken configuration turns runner mode on        | One value at the base commit; the service skips `runner`, the Action reviews only on a valid `runner`; an invalid file means hosted; an unknown mode means the Action does nothing                                                                                                                                                                                                               |
| R14 | A run never ends, or returns the repository piece by piece                                    | Limits on bytes per read, total tool output, steps, tokens and wall-clock time; reaching one stops the review and is stated                                                                                                                                                                                                                                                                      |
| R15 | A re-run notifies people again, or the runner edits a comment that is not its own             | The marker names the reviewed commit; line comments carry a stable fingerprint; only comments with the marker and the workflow's identity are touched                                                                                                                                                                                                                                            |
| R16 | The Action itself is replaced by other code                                                   | It is used at a pinned release or commit; its own third-party Actions and images are pinned (D-070)                                                                                                                                                                                                                                                                                              |
| R17 | A forged, replayed or cross-tenant report reaches the service                                 | GitHub's identity token, verified for algorithm, key, signature, issuer, audience and time (D-158); the repository, pull request and run come from its claims and the report cannot name them (D-159); one report for each run attempt (D-161); accepted only where the operator, an owner of the installation and the workflow each turned reporting on (D-160)                                 |
| R18 | A specialist's finding, steered by text in the repository, tells the lead what to do          | Candidates travel as values of a JSON document, never in the instructions; the lead can only keep or drop, and has no way to publish text; a kept one still needs the lead's own read record (D-128)                                                                                                                                                                                             |
| R19 | A lead that keeps everything, or keeps what it never looked at                                | The lead is given no code, so a line is in its record only if a tool returned it; keeping an unread line, or an identifier it was not given, publishes nothing. **What stays:** a lead that reads each line and still keeps all adds no protection; every candidate has then passed the single reviewer's filter and no more                                                                     |
| R20 | A lead that is steered, fails or stops early hides real findings                              | Such findings are not published, and their number is, so the loss is visible. **What stays:** text in a repository may persuade a lead to drop a true finding; the rules are not affected                                                                                                                                                                                                        |
| R21 | Several conversations multiply the cost of a review                                           | One budget for all passes, shared in code; the shape follows from the change's size by fixed thresholds, with no setting a pull request could touch (D-126, D-127)                                                                                                                                                                                                                               |
| R22 | A repository's guidance file becomes an instruction                                           | No pass is told to follow or enforce one; a conventions specialist is left out until that can be made safe (D-129)                                                                                                                                                                                                                                                                               |
| R28 | Someone edits or imitates the remembered suggestions in the comment                           | Read only from the workflow's own comment, in one exact place that is always written; length, count and a strict schema; no rule ID, confidence, evidence or `critical` can be stored; text is escaped; carried for 10 pushes at most (D-133, D-136). **What stays:** someone with write access can add an unverified AI suggestion, or delete them all, as they could by editing the comment    |
| R29 | Remembered text steers the model that looks again                                             | It travels as values of a JSON document; that pass can only keep or drop, and only a line in its own read record counts (D-134)                                                                                                                                                                                                                                                                  |
| R30 | A careless or steered look hides a true finding, or "fixed" is taken as proof                 | What it closed is listed once with its words, under a heading that says it is not proof; no decision without a read line. **What stays:** a model can be persuaded; the rules are not affected                                                                                                                                                                                                   |
| R31 | A rebase or a cut diff puts an old finding on a line it was never about                       | Commits are compared only when one was built on the other; a diff must account for every changed line; a rewritten line is called approximate (D-134). **What stays:** a forged entry can name any line                                                                                                                                                                                          |
| R36 | A copied marker makes the runner delete or edit a comment that is not its own                 | Only `github-actions[bot]`'s own top-level comments are looked at, and only with the fixed heading first and the marker as the whole last line; the hosted app's marker differs (D-142). **What stays:** another workflow of the same repository could copy the exact form                                                                                                                       |
| R37 | A forged entry in the summary comment is published on a line as a new comment                 | Only a suggestion of this run's own review, with read evidence, is ever posted; remembered ones never are (D-141). **What stays:** removing an entry gets its line comment deleted, which its editor could do anyway                                                                                                                                                                             |
| R38 | A hostile pull request makes the runner post, delete or notify without limit                  | Named limits for each run and file, on changes, on refusals and on comments read; one review for all; no retry; each suggestion is posted at most once (D-141, D-143). **What stays:** each large push may bring up to 10 new comments                                                                                                                                                           |
| R39 | Model text on a line passes for a verified finding, or carries markup or mentions             | Fixed heading and warning around it; the same escaping as in the summary, so no mention, link, HTML or suggested change survives; at most `high`                                                                                                                                                                                                                                                 |
| R40 | Someone from outside switches off suggestions on their own pull request                       | Only `OWNER`, `MEMBER` or `COLLABORATOR` as GitHub states it, only accounts of type `User`, and never the author of a pull request from a fork (D-145). **What stays:** those words do not prove write access, so a member who may only read can mark suggestions on other pull requests; the number stays visible                                                                               |
| R41 | Text in a reply steers the model, or reaches a log, a comment or the job summary              | A reply is only compared with one fixed phrase, up to 100 characters, without a regular expression; what leaves that step is the fingerprint in the runner's own comment, never the text or the author (D-146). Tested with canaries                                                                                                                                                             |
| R42 | A forged mark hides a suggestion: an edited summary comment, a copied marker, a quoted phrase | GitHub's list decides on every run; the copy in the comment counts only when the list cannot be read; the reply must be the whole phrase, under a comment that is the runner's by R36 (D-147). Rules, advisories and alerts cannot be marked. **What stays:** someone with write access can edit another person's reply, or the fingerprint in the runner's comment; they could reply themselves |
| R43 | Many replies or comments make the run slow, or push out a mark                                | At most 10 more requests, no retry; 200 replies judged, and those of people without a say do not use that up; 20 marks; every limit is stated (D-147). **What stays:** 1,000 line comments on a pull request stop new marks there, and the comment says so                                                                                                                                       |

### The dependency check

D-130 to D-132. Built, tested with a fake `fetch`; no request was made to the real endpoint.

| #   | Threat                                                                      | Control                                                                                                                                                                |
| --- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R23 | Third-party or contributor text from GitHub's reply reaches the comment     | An advisory's summary and address are dropped at parsing; the link is built from a checked identifier; severity is one of fixed words; names and paths are inline code |
| R24 | A contributor switches the check off for their own pull request             | The setting is read at the base commit, and an invalid file leaves the check on                                                                                        |
| R25 | The names of a private repository's packages leave GitHub                   | Only GitHub is asked, with commit IDs alone; names are never logged; the comment and job summary are as visible as the repository's own pull requests and runs         |
| R26 | A huge or slow reply, or a manifest of thousands, blocks or floods a review | One time limit, no retry, limits on bytes, pages, changes and listed advisories; the section's length is bounded for any names                                         |
| R27 | A failed check is taken for a clean one                                     | A failed or partial check is stated in a fixed note; GitHub's error text is never quoted                                                                               |

**Known limits.** GitHub's data is taken as it is: an ecosystem or manifest its dependency graph
does not read is not reported, and nothing marks that. A listed version is affected; whether the
project uses the affected part is not known.

### Code scanning alerts

D-137 to D-139. Built, tested with a fake `fetch`; no real alert has been read.

| #   | Threat                                                                                                 | Control                                                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R32 | Third-party text or source code in an alert reaches the comment                                        | Message, descriptions, help and addresses are dropped at parsing; severity and state are fixed words; tool, rule and path are inline code with length limits; the link is built from the repository's name and a checked number |
| R33 | Alerts that are missing, late or of an older commit are taken for a clean result                       | No analysis is said to mean that nothing is known; the analysed commit is compared with the reviewed one; "no open alert" is said not to mean "no problems"; a failed or partial answer has a fixed note                        |
| R34 | Someone who can upload results floods or slows a review                                                | One time limit, no retry, limits on bytes, pages, commits looked up and listed alerts; the section's length is bounded for any names                                                                                            |
| R35 | An alert only people with write access may look up becomes visible to every reader of the pull request | Off until the repository switches it on at the base commit; only alerts on lines of the diff are listed, as in GitHub's own annotations; nothing is said of the others, not even their number. Never logged                     |

**Known limits.** An alert is as good as the tool that raised it: PR Buddy verifies
neither its line nor its claim, and does not know whether the pull request introduced it.

### Reporting to a service

Design: [DESIGN-RUNNER.md](DESIGN-RUNNER.md), section 16. It details R9, R11 and R17. Each control
is built with the part it belongs to; TRACKER.md says which parts exist.

**Built and tested in the service:** R44, R45, R46, R47 and R50. Of R48, the service's half: the token
is never logged, which canaries check; the runner's half comes with the Action's part. **In the pages:**
R49. Every list marks a reported review and its own page says that the service did not make or check
it; usage figures of runners stand apart from the service's own. Tests cover each list and the page.

| #   | Threat                                                                                               | Control                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R44 | A token without a signature, with another algorithm, or signed by a key that is not GitHub's, passes | Only `RS256`; the key is an RSA key from GitHub's key set, named by the header and never taken from the token; the key set's address is fixed (D-158)                           |
| R45 | A token that GitHub issued for another service, or an old one, is used here                          | The audience must be this service's public address; a token is refused 15 minutes after it was issued; each run attempt reports once (D-161)                                    |
| R46 | Tokens with invented key names make the service send requests, or a large answer fills its memory    | One read of the key set for an unknown name and at most one a minute; a time limit and a size limit on the read; the keys are kept for an hour                                  |
| R47 | Anyone who can edit a workflow fills an account's history, or a stranger fills the database          | Off until an owner turns it on (D-160); one report for each run attempt; 256 KB, a rate limit by address, bounds on every list and string; retention and deletion as for hosted |
| R48 | The identity token reaches a log, a third party or another address                                   | Never logged or printed, and masked in the runner; `https` only; a redirect is refused; only the status of the answer is read (D-163)                                           |
| R49 | A report is taken for the service's own review                                                       | Stored with its source and shown as reported by a runner; the service does not say that it checked it (D-159, D-162)                                                            |
| R50 | Someone who is not an owner turns reporting on, or another site does it through a signed-in browser  | Owners only; a write needs the dashboard's `Origin` and the `X-PR-Buddy-Request` header, as for an AI key (D-072, D-075); each change is audited                                |

**In the Action (R48): built and tested.** One address, checked to be `https` and a host and nothing
more, is both where the token goes and its audience. The token is masked before it is used; redirects
are refused for it and for the credential it is asked for with, which goes only to an `https` address.
Errors are dropped unread, and the service's answer is never read beyond its status. Tests search the
job summary, the printed line, the report and the comments for canaries. Not tried: a real token.

**Known limits.** A workflow can misstate the results of its own repository; what separates
accounts is signed, what a run found is not. A report lost to an outage is not sent again.
GitHub Enterprise Server is not supported. Until a service runs again, the checks are proved by
tests with keys made in the test, and no token issued by GitHub has been verified.

## 6H. Threats and controls designed for organisation control

Design: [DESIGN-CONTROL.md](DESIGN-CONTROL.md). **Proposed on 2027-01-02. Nothing is built, and
no control below exists yet.** Each is built, and tested against the threat beside it, in the
phase that introduces it (DESIGN-CONTROL.md, section 19). Decisions D-165 to D-182.

The design gives an organisation settings that decide what a review looks for and when it
fails. That makes three things worth attacking that were not before: the settings, the text
written for a model, and the status.

| #    | Threat                                                                                                                                         | Control                                                                                                                                                                                                  |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OC1  | A pull request changes the workflow that reviews it: drops the organisation's settings, or makes the job pass                                  | None inside the Action. A workflow the organisation requires from outside the repository, or the hosted app, enforces. Stated wherever the status is described (D-173). Existing rules report the change |
| OC2  | A pull request changes its own settings or guidance                                                                                            | Both are read at the base commit through the API, never from the checkout, which is the head (D-020, D-168). `sensitive-file-changes` reports the change                                                 |
| OC3  | The base is a branch the author made, with weaker settings                                                                                     | The organisation level is not in the repository. `settingsFrom: "default-branch"`, lockable. The "settings used" block names the commit read                                                             |
| OC4  | A settings file names a key file, a link or a path outside the folder as guidance, and it is sent to a provider                                | One folder, one ending, the never-sent policy (D-115), the tree entry's kind checked and a link refused (D-113), size and number bounded                                                                 |
| OC5  | Text at the head imitates the guidance block, or a model reads a rewritten guidance file with the tools                                        | The tools do not return the guidance folder. The fixed instructions say that nothing else is guidance. Hostile cases in the evaluation set; the phase's gate                                             |
| OC6  | Guidance makes a model ignore a class of problem, by mistake or on purpose                                                                     | Not preventable in code. Guidance cannot change the schema, the filter, a ceiling or what is published. The "settings used" block names every file; an evaluation set shows the effect                   |
| OC7  | Text in a pull request persuades a model to report nothing, and an AI status passes                                                            | Not preventable: a filter cannot restore what was never reported. An entry counts rules unless it names the model (D-171), and the documentation says what an AI entry is worth                          |
| OC8  | Text in a file makes a model report falsely, to fail a status                                                                                  | A finding needs a line the pass read, the lead's own reading and the filter (D-128). Someone other than the author can mark it. Counted, never silent                                                    |
| OC9  | A login that was given up is registered by someone else, who inherits an owner's rights                                                        | People are user IDs; a login makes the file invalid (D-167)                                                                                                                                              |
| OC10 | Someone who is not an owner pushes to an owner's open pull request                                                                             | Not detected. The finding's wording and confidence say what it knows (D-170); CODEOWNERS or a ruleset enforces                                                                                           |
| OC11 | A file is renamed out of a protected path, or out of a reviewer's globs, and changed in the same pull request                                  | A file is matched under its old path and its new one                                                                                                                                                     |
| OC12 | A rule that failed or timed out, or a review that did not finish, is read as a pass                                                            | The outcome is "not complete", never "passed", and the first line of the comment says what was not done (D-171). Globs are bounded in each entry and in total                                            |
| OC13 | An author clears their own failure: marks it "not a problem", or pushes ten small commits                                                      | For a finding that fails the status, the author's own mark does not count, and it is not carried without a look (D-171). Rule findings cannot be marked (D-146)                                          |
| OC14 | A repository's file loosens what the organisation locked, or leaves the organisation level out                                                 | No opt-in key. One pure function with a test for each rule; a `people` entry loosens only at the organisation level (D-165)                                                                              |
| OC15 | A review costs more than its budget: retries, parts, many reviewers, verify, a provider that reports no usage                                  | One budget for a review, ceilings in code, an unreported request charged at its maximum (D-174). Retries bounded and counted (D-177)                                                                     |
| OC16 | A shared budget is overrun by runs at once, or trusted when the service cannot be asked                                                        | Stated, not hidden: the bound is the runs in flight times one review's budget, and a run says when the shared budget was not checked (D-174)                                                             |
| OC17 | A comment starts a paid request, or a reply steers a model that then publishes an answer                                                       | Not built: no model answers a reply, and nothing of a reply reaches one (D-146, D-179)                                                                                                                   |
| OC18 | A notification address makes the hosted service call an internal address, or leaks                                                             | Fixed hosts for each kind of target, encrypted, never returned, `https`, no redirect, status only. No address of the customer's own in hosted mode (D-074, D-180)                                        |
| OC19 | A card carries a title that mentions people or links somewhere, or content leaves GitHub for a chat system                                     | A card holds identifiers, the outcome and counts. No title, file name, finding text or suggestion (D-180)                                                                                                |
| OC20 | Two pushes in quick succession notify twice, or a cancelled run notifies for a commit that is not the head                                     | Once for a head commit, recorded in the comment's hidden line, sent after the comment, never retried; a superseded run sends nothing                                                                     |
| OC21 | An old service and a new file leave a pull request with two reviewers                                                                          | Upgrade notes. From this version on a newer file keeps its mode (D-182). Not fixable in released code                                                                                                    |
| OC22 | Someone who is not an owner edits organisation settings, another site does it through a signed-in browser, or one installation reads another's | Owners only, the `Origin` and the request header, every query limited to the session's installations in SQL, an audit row; a key or an address is never in one (D-181)                                   |
| OC23 | A stacked pull request carries a change that its own review left out                                                                           | Stacking narrows what a model reads, never the rules or the status, and only when the lower pull request's head was reviewed (D-178)                                                                     |
| OC24 | A remembered decision hides a real problem later, or someone plants one                                                                        | AI suggestions only; same reviewer, path and line hash; 90 days; counted in every comment; listed with who decided; not from the author when it fails the status (D-179)                                 |
| OC25 | Settings are made large or slow on purpose: thousands of globs, people or guidance files                                                       | Limits on every list and in total (DESIGN-CONTROL.md, section 16); the project's own glob matcher (D-011); a rule's time limit, and OC12 for what happens at it                                          |

**Known limits of the design.** In runner mode nothing here binds a person who changes the
workflow (OC1). A status that counts a model's findings can be passed by text that persuades
the model (OC7), and guidance can blind it (OC6). `protected-paths` knows who opened a pull
request and not who wrote it (OC10). Budgets shared between runs are approximate (OC16). People
named in a repository's file are visible to everyone who can read the repository; addresses of
people belong at the organisation level. None of the controls has been tested: they are a
design.

## 8. What PR Buddy does not claim

PR Buddy holds no security certification. It is not a replacement for dedicated secret scanning,
static analysis or dependency scanning, and its findings are advice for a human reviewer.
