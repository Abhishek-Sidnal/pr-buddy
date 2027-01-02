# Changelog

Notable changes to PR Buddy. The format follows [Keep a Changelog](https://keepachangelog.com/),
and versions follow [Semantic Versioning](https://semver.org/). Before 1.0.0, a minor version may
change behaviour or configuration; such changes are listed under "Upgrade notes".

## [Unreleased]

### Added

- **A service can accept the reviews of runs in runner mode.** Off by default. With
  `RUNNER_REPORTS=on` and the dashboard configured, `POST /runner/reports` takes a run's report,
  proved by the identity token GitHub signs for the job, and stores it as a review marked as a
  runner's. An installation's owner must allow it first, in the dashboard's settings. A report
  holds the rules' findings, counts, timings and token counts, never the text of AI suggestions, files
  or diffs. No token issued by GitHub has been tried (D-157 to D-162).
- **Dashboard: a page "Usage".** Requests and tokens of AI reviews in the last 30 days, in total, by
  day, by repository and by model, with the service's own reviews and runners' apart. It shows no cost:
  PR Buddy knows no prices. Reviews made before this version have no recorded number of requests, and
  the page says so (D-164, D-165).
- Dashboard: an owner can accept or refuse runner reports for an installation in the settings, when
  the service accepts them at all.
- Dashboard: a review that a runner reported is marked as such in every list and on its own page. The
  read API's reviews carry `source`: `hosted` or `runner`.
- The privacy page says that usage is added up, and that a record of who changed a key or a setting is
  kept.
- **Runner mode: a run can report its review to a PR Buddy service.** Optional, with the Action's new
  input `report-url` and the permission `id-token: write`. The report holds the rules' findings, counts
  and the AI review's figures, never file contents, the title or a suggestion's text. It is sent once,
  after the comments, and cannot fail a run; the job summary says what came of it. It needs a service
  that accepts reports. Not yet tried with GitHub's real token or a real service.

### Changed

- Pull requests to PR Buddy's own repository are reviewed by its released Action, in runner mode.
  A contributor sees one summary comment; a pull request from a fork is reviewed by the rules
  alone.
- The evaluation set has been run with two real models, Claude and `gpt-5` on Azure. Every
  review completed in the later runs; the figures and their limits are in `docs/EVALUATION.md`.

### Fixed

- **Runner mode: an AI review no longer fails when a model answers with nothing.** Seen with
  Claude: after several steps with tools, a reply came back empty and the whole review ended as
  `invalid-response`. PR Buddy now sends Claude's reasoning back with the conversation, as
  Anthropic's API asks, and asks once more after an empty reply. A review that still gets no
  answer fails as before; it is never shown as a review without suggestions (D-156).

### Security

- `minimatch`, a development dependency, is updated within its declared range for a published
  advisory. It is used to build and check the code, not when PR Buddy runs.

## [0.5.0] — 2027-01-02

In runner mode PR Buddy can ask an AI model that reads the repository, follows its suggestions from
push to push and can put them on their lines. There are two new rules, for credentials and for
risky workflow lines, and the dashboard has a new design.

### Added

- **Runner mode, phase 2: an AI review that can read the repository.** Tried on real pull requests
  with one model (2027-01-02). With `ai.enabled` in the repository's configuration, a provider and a key
  in the Action's inputs, and a checkout of the head commit, a model reviews the pull request
  and may read more through three read-only tools: `read_file`, `search` (an exact text) and
  `list_files`. It never sees credential files, lockfiles or `.git`, never follows a symbolic
  link, and a suggestion is published only if it points at a line the model was given. Each
  review is bounded in requests, tokens, text read and time. See `docs/RUNNER.md`, section 9.
- The Action's inputs `ai-provider`, `ai-model`, `ai-api-key`, `ai-base-url` and `aws-*`.
- **What an AI review used.** The summary comment, in both modes, and the job summary say how many
  requests were made to the model and how many input and output tokens the provider reported, or
  that it reported none. A failed or shortened review reports what it used too.
- The Action's optional inputs `ai-input-price` and `ai-output-price`, per million tokens. With both,
  the estimated cost is shown. PR Buddy has no prices of its own.
- **Rule `hardcoded-secrets`**, on by default: reports text on added lines that looks like a
  credential. It knows the formats of AWS, GitHub, GitLab, Slack, Stripe, npm, Anthropic, OpenAI
  and Google keys and of private keys, and makes a less certain check of values assigned to names
  such as password or token. The finding names the kind and the line, never the value. Options:
  `exclude`, `checkAssignments`, `assignmentExclude`, `maxFindings`. It does not replace a
  dedicated secret scanner. See `docs/RULES.md`.
- **Rule `workflow-risks`.** It points at lines that add something risky to a GitHub Actions
  workflow or action: the `pull_request_target` and `workflow_run` triggers, write permissions,
  actions without a full commit SHA, untrusted event text in a script, `secrets: inherit`, and a
  checkout of the pull request's head that keeps credentials. It is on by default; single checks
  can be switched off. See `docs/RULES.md`.
- **An evaluation set and scorer** for contributors, in `apps/evaluation`: 35 synthetic pull requests
  with labels, and the share of their problems that PR Buddy reports. The rules-only score is part
  of the test run and compared with a recorded baseline: today the rules find 3 of 27 problems. A
  second command scores the AI reviewer and counts its tokens; it has **not been run against a real
  model**. See `docs/EVALUATION.md`.
- **Runner mode, phase 3a: specialists and a lead for larger changes.** Tried once with a real
  model (2027-01-02). A change with 200 or more changed lines of code, or 10 or more files with code, is
  reviewed by one AI specialist for defects and one for security. A lead then reads the line each
  suggestion names and tries to prove it wrong; only what it kept, and was really given, is
  published. The comment says how many suggestions were rejected or not checked, and the job summary
  what each part used. Smaller changes keep the single reviewer. Such a review has one budget of 40
  requests, 800,000 tokens and 6 minutes, about twice that of the single reviewer. See
  `docs/RUNNER.md`, section 9.
- **Runner mode, phase 3b: re-reviews.** Tried on one real pull request with a real model
  (2027-01-02). AI suggestions of an earlier review are kept after a push, small ones included, and shown
  once as still open, no longer reported or withdrawn. When a model is asked about a push anyway, it
  first looks again at suggestions in the files that changed, within the same limits. They are
  remembered in a hidden line of PR Buddy's own comment, for at most 10 pushes without such a look.
  See `docs/RUNNER.md`, section 9.
- **Runner mode, phase 5: AI suggestions as line comments.** Tried on one real pull request
  (2027-01-02). Off by default; `"ai": { "enabled": true, "lineComments": true }` in `.github/pr-buddy.json`
  turns it on. New verified suggestions on a line of the diff also get a comment there, at most 10 for
  each run and 3 on a file. None is posted twice; one whose suggestion is closed is deleted, or marked
  as closed if someone replied. The hosted service accepts the setting and ignores it. Upgrade the
  Action, and any hosted service, before adding the setting: older versions call the file invalid. See
  `docs/RUNNER.md`, section 9.
- **Runner mode: "not a problem" for AI suggestions.** Tried once on a real pull request (2027-01-02).
  Where AI line comments are on, an owner, member or collaborator can reply to one with exactly
  `pr-buddy: not a problem`. From the next reviewed push the suggestion is no longer listed as open, no
  model is asked about it again and it is not reported again in that pull request; the summary says how
  many were marked. Deleting the reply undoes it. The author of a pull request from a fork cannot do it.
  Rule findings, advisories and alerts are not affected. See `docs/RUNNER.md`, section 9.

- **Advisories about dependencies, in runner mode.** The summary comment and the job summary list
  dependency versions a pull request adds or changes to for which GitHub has a published security
  advisory. Only GitHub is asked, and no new permission is needed. On by default;
  `"dependencies": { "enabled": false }` in `.github/pr-buddy.json` switches it off. No real advisory
  has been seen yet: the one repository it ran on is private, and GitHub refused. See
  `docs/RUNNER.md`, section 10.

- **Code scanning alerts, in runner mode.** For repositories whose scanners upload to GitHub code
  scanning, the summary comment and the job summary can list the open alerts on the lines of a pull
  request's diff, and say which commit was analysed. Off by default: it needs
  `"codeScanning": { "enabled": true }` in `.github/pr-buddy.json` and `security-events: read` in the
  workflow. Alerts anywhere else in the repository are not mentioned, not even as a number. PR Buddy
  does not wait for a scanner. It has not yet been tried with a real alert. See
  `docs/RUNNER.md`, section 11.

- **A command palette in the dashboard.** Ctrl+K or Cmd+K, or the "Commands" button, opens a list of
  the pages, the themes and "Sign out". It does not search reviews.

### Changed

- The API image and the development image are built on Node.js 26 (was 24 and 25). CI now runs
  the checks on Node.js 22, 24 and 26.
- **The dashboard and the front page have a new design, Console:** dark first with a light theme, a
  sidebar with the account in it, and new fonts (Geist, bundled). Findings open in place, with the
  facts about the review beside them. Lists, figures and findings stand on panels, and the scrollbar is drawn in the dashboard's own colours. Tables become
  compact labelled blocks where there is no room for columns; the review table's pull request
  column is headed "PR", which leaves more room for the other columns. It respects reduced
  motion, reduced transparency and increased contrast. What is stored, and what the pages say about
  it, did not change. Nothing has to be configured.
- The example workflow has a checkout step, at the head commit and without stored credentials.
  The rules still need no checkout.
- The job summary says whether a model was asked, why not if not, and what a review used.
- Input tokens include those a provider read from or wrote to its cache, which Anthropic and Bedrock
  report separately. They count towards the limit on tokens.

### Fixed

- **AI review with a reasoning model on OpenAI or Azure** (`gpt-5`, for one). The model's thinking
  counted against the limit of 2,000 output tokens, so its answer arrived cut and the review said
  the AI review could not be completed. These two providers are now given 6,000 more tokens for
  thinking. The most output one review can be charged for on them rises from 2,000 to 8,000
  tokens; other providers are unchanged.
- A reply from an AI provider is no longer lost when only its token counts are malformed.
- Runner mode: after a rebase, the size of a push was measured against the wrong commit and could be
  taken for small. It now counts as unknown, and is reviewed in full.
- A dashboard test seeded reviews on a fixed date, and the overview counts the last 30 days, so
  the test suite began to fail a month after that date. The seed is now relative to the day the
  tests run.

### Security

- Dependencies with published advisories are updated within their declared ranges: `zod`,
  `react-router`, `body-parser`, `qs` and `ip-address`. `npm audit` reports nothing for
  production or development dependencies.

### Upgrade notes

- **More findings without any change to a repository:** `hardcoded-secrets` and `workflow-risks`
  are on by default, in the hosted service and in the Action.
- Before adding `ai.lineComments`, or a `dependencies` or `codeScanning` section, upgrade everything
  that reads the file: an older Action or hosted service treats the whole file as invalid.
- A private repository without GitHub Code Security or Advanced Security gets a note in its
  comments that dependencies could not be checked, until the check is switched off.
- With the `openai` or `azure` provider, one hosted review can be charged for up to 8,000 output
  tokens instead of 2,000.
- The API image runs on Node.js 26. Nothing has to be configured, and the database is unchanged:
  this release has no migration.
- The Action is still used by a full commit SHA; the commit of this release is on its page.

### Verified, and not

Verified on 2027-01-02, on a private test repository with files whose defects were planted, and
with models deployed on one Azure AI Foundry resource:

- **The hosted AI review** on a developer's machine, through a webhook tunnel: `gpt-5` with the
  `azure` provider, and `claude-sonnet-5-5` and `claude-opus-5-5` with the `anthropic` provider
  and the resource's address. Each named the five planted defects.
- **The Action's AI review** with `claude-sonnet-5-5`, pinned to a commit: one reviewer on a small
  change; specialists and a lead on 241 lines; nine line comments, three on a file; a
  "not a problem" reply; a small push, for which no model was asked; and a larger push, after
  which earlier suggestions were looked at again, the comments of closed ones deleted and none
  posted twice. The figures are in `docs/TRACKER.md`, "Live runs with a real model".
- **The dashboard's new design** in one browser, in both themes, from 375 to 1920 pixels wide.
- **The checks on Node.js 22, 24 and 26**, and the clean-checkout check of `docs/RELEASING.md` on
  the released commit.

Not verified:

- **This version on a server.** The public deployment is stopped, so the published image of this
  version has not been run anywhere but a developer's machine.
- OpenAI itself, Bedrock and a compatible server, in either mode; any provider but Anthropic's API
  in runner mode.
- In runner mode: a pull request from a fork, a force-push or rebase, a closed suggestion whose
  comment has a reply, the limit of ten pushes, a real advisory, a code scanning alert, and hostile
  text in a pull request. Covered by tests only. The job summaries were not read.
- How good the suggestions are on real code. The test changes were small and their defects
  planted. The evaluation's AI mode has not been run against a real model.
- The dashboard in Firefox or Safari, on a real phone and with a screen reader; its loading, error
  and empty states in a browser; the operator's page in the new design.

Known limits: the Action runs on Linux runners only and its image is built at the start of every
run; an AI review by specialists and a lead costs several times a single reviewer's, and no
setting chooses between them.

## [0.4.0] — 2026-10-11

PR Buddy can run as a GitHub Action in a repository's own CI, the people who run a
deployment get a page about it, and an owner of an organisation is recognised as one.

### Added

- **Runner mode, phase 1: PR Buddy as a GitHub Action.** A repository can run PR Buddy's rules
  in its own CI, with no PR Buddy service: `uses: Abhishek-Sidnal/pr-buddy@<commit>`. It posts
  one summary comment with the workflow's token, writes a job summary, needs no checkout and
  runs nothing from the pull request. It asks no AI model yet. See `docs/RUNNER.md`.
- `review.mode` in `.github/pr-buddy.json`: `hosted` (the default) or `runner`. A repository is
  reviewed by the service or by the Action, never both. The service records a skipped review,
  reason `runner`, for a repository that selects runner mode.
- A **Service** page for the people who run a deployment, at `/operator`: installations and
  repositories reviewed, reviews and AI reviews by outcome over 24 hours, 7 days and 30 days,
  what is running and waiting, stored AI keys by provider, and one row per installation with
  its account, activity, failures and AI provider. Set `OPERATOR_GITHUB_USER_IDS` to the GitHub
  user IDs that may see it. It shows no repository name, pull request, finding or login, and
  everyone else finds nothing at its address.
- `register-app`, a command that registers a GitHub App from a manifest and writes its
  credentials to an environment file: one click on GitHub in place of a dozen fields and five
  secrets. Meant first for a private app of your own for development. See `docs/GITHUB_APP.md`,
  section 2.
- `GET /api/me` says whether the signed-in person is an operator.

### Fixed

- An owner of an organisation was never recognised as one, so no organisation could store its
  own AI key. GitHub refuses the question PR Buddy asks unless the app has the organisation
  permission **Members: read**. The registration command now requests it, the guide lists it,
  and a failed owner check is logged with its reason.
- `register-app` checks that it can write the environment file before it asks GitHub for
  anything, and says why when a registration fails. Before, a file it could not read was
  noticed only after GitHub had created the app.

### Upgrade notes

- **Upgrade the service before any repository selects runner mode.** An older service does not
  know `review.mode`: it calls the file invalid, falls back to its defaults and reviews the
  repository as well, which is the double review the setting exists to prevent.
- The operator's page does not exist until `OPERATOR_GITHUB_USER_IDS` is set.
- **Add the organisation permission "Members: Read-only" to your GitHub App** (its settings,
  Permissions and events). Each organisation that installed the app must then approve it;
  until it does, nobody there is treated as an owner. Personal accounts are not affected.

### Verified, and not

Verified on real repositories and the public deployment:

- **The Action, phase 1,** on a private test repository, pinned to a commit: a pull request with
  a finding, a clean one, a draft, a closed one, the same commit run twice, a re-push that fixed
  the finding, and a base branch in hosted mode. Each run took 34 to 39 seconds.
- **One reviewer per repository:** the service, running this version, skipped a runner-mode
  repository on a development machine and on the public deployment after its upgrade.
- **The owner check for an organisation:** failed at first with `403`, then passed once the app
  had the Members permission and the organisation approved it.
- **Suspending the app** ended the sessions that could see it and touched nothing else.
- **`register-app`** registered a private app at the third attempt; a review then ran through
  that app on a developer's machine.
- **Alerts** reached a person by email, and a scheduled backup ran overnight.

Reported by the maintainer and not observed: the Service page, opened as the listed operator.

Not verified:

- A pull request from a fork in runner mode. Covered by tests only.
- The job summary as GitHub renders it. Its text is tested; the page was not looked at.
- Uninstalling the app when there is something to delete. The event was handled, but that
  installation had no review, key or session left.
- A review for a second installation on the public deployment.
- Azure against a real resource.

Known limits: the Action asks no AI model, runs on Linux runners only, and posts no line
comments; its image is built at the start of every run; a service older than this version
reviews a runner-mode repository as well.

## [0.3.0] — 2026-10-10

A hosted PR Buddy that a stranger can start with and an operator can keep running: a first
page with an Install button, a public privacy page, a queue shared fairly between
installations, nightly backups and alerts.

### Added

- The dashboard's first page now explains PR Buddy to someone who is new: what it does, how to
  start, what it stores, and what GitHub shares at sign-in. With `GITHUB_APP_SLUG` set it offers
  an **Install on GitHub** button.
- Until a first review exists, the overview shows a "Getting started" list. Each step's state
  comes from what the service knows: whether the app is installed, whether a review exists, and
  whether an installation has an AI key.
- `GET /auth/service` tells a visitor's browser what the operator configured for the public: the
  app's name, who runs the service, and how long reviews are kept. It needs no session.
- A public page at `/privacy` states what the software stores, sends and deletes, and shows who
  runs the deployment when the operator has set `OPERATOR_NAME` and `OPERATOR_CONTACT`. It can
  link to the operator's own policy and terms (`OPERATOR_PRIVACY_URL`, `OPERATOR_TERMS_URL`).
- The review queue is shared fairly between installations: a free slot goes to the installation
  with the least running work, then the one served longest ago. One installation may have at
  most `REVIEW_QUEUE_LIMIT_PER_INSTALLATION` reviews waiting (default 20); beyond that its
  webhook is answered `503`, as for a full queue.
- `deploy/backup.sh` backs the database up every night: it checks the dump, copies it to an S3
  bucket with a credential that can only write, and alerts when it fails.
- `deploy/watch.sh` checks reachability, containers, the certificate, disk space, backups and
  failed reviews every five minutes, and alerts by AWS SNS or a webhook when the set of problems
  changes, including when it clears.

### Changed

- The sign-in page is replaced by that first page. Sign-in works as before.
- The service warns at start-up when the dashboard is on and `GITHUB_APP_SLUG` is not set.

### Upgrade notes

- To send people to the dashboard after they install the app, set the app's **Setup URL** on
  GitHub to `<PUBLIC_URL>/auth/login`. See `docs/GITHUB_APP.md`, section 7.
- Set `OPERATOR_NAME` and `OPERATOR_CONTACT`, or the public privacy page says that the operator
  has not published who they are.
- An installation with more than 20 reviews waiting now has further webhooks refused until some
  have run. Raise `REVIEW_QUEUE_LIMIT_PER_INSTALLATION` if that is too low for you.
- Copy the new files in `deploy/` to the server to use the backup and watch scripts, and keep a
  copy of `deploy/.env` somewhere else: it is deliberately not part of a backup.

### Verified, and not

Verified on the public deployment: a second GitHub account signing in after the app was made
public; a nightly-style backup copied to a bucket, with the server's credential refused for
reading, listing and deleting; a restore from the bucket into a scratch database on another
machine with matching row counts; a rehearsed alert (one message on failure, none while nothing
changed, one on recovery); the watcher running from cron.

Verified in the built image on a development machine: the first page with a working Install
link, the getting-started list for an installation without reviews, and the privacy page.

Reported by the maintainer and not observed by the tests or on the server: a second account
installing the app from the first page and arriving on the dashboard signed in.

Not verified:

- An alert reaching a person. The rehearsal published to the topic; nobody was subscribed.
- An alarm outside the server, for the case where the server itself is down.
- A scheduled backup observed over a night.
- A review for a second installation on the public deployment, and queue fairness under real
  load from two installations. Fairness is covered by tests.
- Azure against a real resource, the owner check for an organisation, and uninstalling or
  suspending the app on the public deployment, as in 0.2.0.

Known limits: one server; the watcher runs on the server it watches; a restore is a manual
procedure; the privacy page is in English and is a description of the software, not a legal
policy.

## [0.2.0] — 2026-10-10

PR Buddy can now be run for other people: each installation brings its own AI provider, and
the stack runs on a small server from an image that CI publishes.

### Added

- An installation can store its own AI provider and key, so that its reviews go to a provider it
  chose and pays for. Owners of the account manage it on the settings page; the key is checked
  with the provider, stored encrypted, never shown again, and deleted on uninstall. Customers
  choose Anthropic, OpenAI, AWS Bedrock, or Azure AI Foundry and Azure OpenAI. For Azure they
  enter the name of their resource, never an address. Needs `SECRETS_ENCRYPTION_KEY`; without
  it the feature does not exist. See `docs/DESIGN-AI-KEYS.md`.
- An owner can test the stored key from the settings page at any time. The page says whether
  the provider accepts it, or the status the provider answered with.
- The API image is published to GitHub's container registry: the version and `latest` for a
  release, `edge` for `main`. With `deploy/compose.image.yaml` the example stack pulls an image
  named in `PR_BUDDY_IMAGE` and does not build, which lets it run on a machine with 1 GB of
  memory. Building on the machine still works and is unchanged.
- Sign-in now records which installations a person owns: their own account, or an organisation
  where GitHub reports their role as `admin`.

### Upgrade notes

- People signed in before this version must sign in again before they are recognised as owners.
- Keep `SECRETS_ENCRYPTION_KEY` safe once keys are stored: without it they cannot be decrypted
  and must be entered again. To change it, set the old value as
  `SECRETS_ENCRYPTION_KEY_PREVIOUS`.

### Changed

- Dependabot no longer proposes a new major version of PostgreSQL for the Compose files: such an
  upgrade needs a dump and a restore. Upgrade guidance belongs in the deployment guide when the
  project moves to a new major.

### Verified, and not

Verified on a public deployment (one 1 GB server, the example stack, a published image pulled
by digest): a certificate from Let's Encrypt and the security headers; sign-in over HTTPS; a
review started by a webhook delivered straight from GitHub; an installation's Bedrock key saved
on the dashboard, tested, and used by that review while the server had no provider of its own;
a backup restored into a scratch database with matching row counts; an upgrade from one
published image to the next, healthy again in 12 seconds with its data intact.

Verified against a real provider with a made-up key: saving refuses it and stores nothing, and
"Test key" reports the provider's `401`.

Not verified:

- Azure against a real Azure resource. The address and the `api-key` header follow Microsoft's
  documentation and nothing has confirmed them live.
- The owner check for an organisation. Every installation so far is on a personal account. If
  GitHub refuses the membership lookup, nobody is treated as an owner there: the safe failure,
  but the feature would be unusable for that organisation.
- Anthropic and OpenAI keys that work, as an installation's key. Only Bedrock has been used.
- Uninstalling or suspending the app on the public deployment.
- More than one installation on one deployment at the same time.

Known limits: the published image is for x86-64, is not signed and has no provenance
attestation; `edge` is published before its commit's checks finish; backups are a command, not
a schedule.

## [0.1.0] — 2026-10-10

The first release. PR Buddy is a GitHub App that reviews pull requests with deterministic rules,
keeps one summary comment on each pull request up to date, and never merges or changes code.

### Added

**Review engine** (`@pr-buddy/review-engine`)

- A pure engine that takes a pull request's metadata and diff and returns findings. Each rule
  runs isolated with a time limit; every finding is validated and its file and line are checked
  against the diff.
- Seven rules: `pr-description`, `max-changed-files`, `max-changed-lines`,
  `missing-test-changes`, `debug-statements`, `credential-files`, `sensitive-file-changes`.
- Per-rule settings, and reporting thresholds for minimum severity and confidence.
- An own glob matcher with bounded cost on hostile patterns.

**GitHub App** (`@pr-buddy/github-client`, `@pr-buddy/api`)

- A webhook endpoint that verifies signatures, ignores repeated deliveries and treats the payload
  only as a trigger: what is reviewed is fetched from the API.
- One summary comment per pull request, created or updated, and comments on the lines that
  findings point at, reconciled so that a new review does not repeat them.
- Repository configuration in `.github/pr-buddy.json`, read from the base branch.
- A queue that runs one review per pull request at a time and merges bursts of pushes.

**Storage**

- Optional PostgreSQL storage for review history and webhook deliveries, with migrations applied
  at start-up. No pull request titles, descriptions, diffs or source code are stored.
- Requested reviews are remembered until they finish and are run again after a restart.
- Reviews are deleted after 365 days by default (`REVIEW_RETENTION_DAYS`).
- Uninstalling the app deletes that installation's history and sessions.

**AI review** (`@pr-buddy/ai-reviewer`), optional and off by default

- Providers: AWS Bedrock, Anthropic, OpenAI, Azure AI Foundry and any OpenAI-compatible service,
  each a small adapter with no vendor SDK.
- Needs a provider from the operator and `"ai": { "enabled": true }` from the repository.
- Suggestions are checked against the diff, shown apart from rule findings, labelled as
  unverified, and their text is not stored.

**Dashboard** (`@pr-buddy/web`), optional

- Sign-in with GitHub. A person sees the repositories of the installations GitHub lists for them.
- Overview, repositories, review history with an outcome filter, review detail and settings, in
  a dark and a light theme. Read-only.

**Operations**

- A production image that runs unprivileged on a read-only file system.
- An example deployment behind HTTPS (`deploy/`) and a deployment guide.
- Start-up validation of every setting, with warnings for risky combinations.
- GitHub Actions and container images pinned to commits and digests, enforced in CI.

### Verified, and not

Verified against real services: the GitHub App on a private test repository (comments, line
comments, configuration, storage, recovery after a kill); sign-in on `http://localhost`; AI
review through AWS Bedrock with a Bedrock API key.

Not verified against real services, and covered by automated tests only:

- A deployment on a public domain: a publicly trusted certificate, sign-in through an HTTPS
  callback, a webhook delivered by GitHub to the deployed stack, and an upgrade between releases.
  The example stack was run on `https://localhost` with a local certificate.
- The Anthropic, OpenAI, Azure and OpenAI-compatible providers, and Bedrock with a signed access
  key.
- Uninstalling or suspending the app, and removing a repository from an installation.
- Deleting reviews by age on a database that holds old reviews.
- How well the AI instructions resist a pull request that tries to instruct the model.
- Keyboard and screen-reader use of the dashboard beyond what the component tests assert.

### Known limits

- One instance. Requested reviews survive a restart, but two instances do not share work.
- No check run: PR Buddy comments but sets no pass or fail status.
- The dashboard shows what is stored: no pull request titles, authors or diffs, and no way to
  re-run a review or edit rules from it.
- Dashboard access is read at sign-in. Leaving an organisation takes effect when the session
  ends, at most eight hours later.
- `debug-statements` covers JavaScript and TypeScript only. `credential-files` checks file
  names; it is not a secret scanner.
- AWS credentials for Bedrock come from the environment only.

### Upgrade notes

None: this is the first release. From this version on, reviews older than
`REVIEW_RETENTION_DAYS` (365 unless set) are deleted at start-up and daily.

[0.5.0]: https://github.com/Abhishek-Sidnal/pr-buddy/releases/tag/v0.5.0
[0.4.0]: https://github.com/Abhishek-Sidnal/pr-buddy/releases/tag/v0.4.0
[0.3.0]: https://github.com/Abhishek-Sidnal/pr-buddy/releases/tag/v0.3.0
[0.2.0]: https://github.com/Abhishek-Sidnal/pr-buddy/releases/tag/v0.2.0
[0.1.0]: https://github.com/Abhishek-Sidnal/pr-buddy/releases/tag/v0.1.0
