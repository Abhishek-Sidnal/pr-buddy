# PR Buddy — Brain

The project's memory: why things are the way they are. Read this before changing a decision, and
add to it when you make one.

## 1. Principles

1. Reliable and explainable first; AI second; automation last.
2. A finding never claims more than its evidence supports.
3. Never invent a file or line. Verify it or drop it.
4. Never execute code from a reviewed repository.
5. Everything from outside is untrusted until a schema has parsed it.
6. Build what the current milestone needs. Record the rest here or in the tracker.

## 2. Decision log

Each entry: the decision, the reason, and what was rejected.

### D-001 — Build the review engine before anything else

**Decision.** Milestone 1 is the engine alone: no GitHub App, database, dashboard or AI.
**Why.** The engine is the product. It can be finished and tested with fixtures and no accounts.
**Rejected.** Starting with the dashboard or webhook plumbing.

### D-002 — Monorepo with npm workspaces

**Decision.** One repository; packages under `packages/`, applications under `apps/`.
**Why.** The API and dashboard will share the engine's types. npm workspaces need no extra tool.
**Rejected.** Turborepo, Nx and pnpm: useful later, unnecessary for one package.

### D-003 — Only create folders that have content

**Decision.** `apps/api`, `apps/web` and `packages/github-client` are not created yet.
**Why.** Empty scaffolding misleads readers about what exists.

### D-004 — Zod schemas are the source of truth for types

**Decision.** Data types are inferred with `z.infer`; they are not also written by hand.
**Why.** One definition cannot drift from itself, and the same schema validates at runtime.

### D-005 — Rules return drafts; the engine stamps identity and severity

**Decision.** A rule returns message, evidence and optional location. The engine adds `ruleId`
and resolves `severity`.
**Why.** Less repetition in rules, and a rule cannot report under another rule's ID.

### D-006 — The engine takes a configuration object, not a file

**Decision.** No YAML parsing and no file reading in the engine. The example is JSON.
**Why.** Keeps the engine free of I/O and of a YAML dependency. YAML parsing has a history of
unsafe defaults; it belongs in the integration (M2), behind this same schema.
**Rejected.** Loading `.prbuddy.yml` inside the engine.

### D-007 — Unknown rule IDs in configuration are errors

**Decision.** A setting for an unregistered rule fails engine creation.
**Why.** A typo such as `max-change-files` would otherwise leave a check silently unconfigured.

### D-008 — An unverifiable location is removed, not the finding

**Decision.** If a file or line cannot be verified against the diff, the engine removes the
location, keeps the finding and records a diagnostic.
**Why.** The finding may still be useful in a summary. A wrong inline comment is worse than none.

### D-009 — A failing rule does not fail the review

**Decision.** Rule errors and timeouts are recorded per rule; other rules still report.
**Why.** One faulty rule should not hide every other finding.

### D-010 — `missing-test-changes` reports a signal with confidence 0.6

**Decision.** The message says no test files changed and that existing tests may cover the change.
**Why.** A missing test-file change does not prove a missing test.

### D-011 — Own glob matcher instead of picomatch

**Decision.** `utils/glob.ts` implements a small glob dialect (`*`, `?`, `**`, `{a,b}`) with no
regular expressions and no recursion.
**Why.** The first implementation used `picomatch`, which compiles a glob to a backtracking
regular expression. Measured on 2026-10-10 in the development container: the pattern `*a*a*a*b`
against a file name of 800 letters "a" took 26 seconds, and `*a*a*a*a*b` against 200 letters took
31 seconds. Patterns come from configuration and paths come from pull requests, and both will be
attacker-controlled once repository configuration files are read, so one pattern and one file name
could hang the reviewer. The replacement makes at most pattern-length × path-length comparisons.
It also leaves `zod` as the only runtime dependency.
**Cost.** A smaller dialect: no character classes, negation, extglobs or escaping. `[`, `(` and
`!` are literal, which suits framework paths such as `app/(shop)/[id]/page.tsx`.
**Rejected.** Keeping picomatch and restricting which patterns are accepted: no restriction short
of the same small dialect gave a bound that could be stated with confidence.

### D-012 — Tests live in `tests/`, mirroring `src/`

**Decision.** `tests/unit/<module>/…` rather than test files next to source files.
**Why.** Tests share fixtures and builders, and the build excludes them with one line.

### D-013 — Node.js 22 or newer, ES modules only

**Decision.** `engines.node` is `>=22.12`. No CommonJS build.
**Why.** Node.js 20 reached end of life in April 2026. A single module format halves the build.

### D-014 — MIT license

**Decision.** MIT.
**Why.** Maximum adoption for a developer tool. Revisit before a hosted service launches if
protection against closed forks becomes important.

### D-015 — Develop inside Docker

**Decision.** `compose.yaml` provides a `dev` service; all npm commands run in it.
**Why.** No Node.js install on the host, the same version for everyone, and `node_modules` stays
in a Docker volume instead of the working folder.

### D-016 — File paths with backslashes or control characters are rejected

**Decision.** The context schema rejects such paths even though Git permits them.
**Why.** They are vanishingly rare in real repositories and common in attacks. The integration
decides whether to skip such a file or the whole review.

### D-017 — GitHub knowledge lives in one package, behind an interface

**Decision.** `@pr-buddy/github-client` owns signatures, event formats, API calls and Markdown.
The API depends on its `RepositoryClient` interface, never on Octokit.
**Why.** Every review flow can be tested with an in-memory fake, and a second platform later
means a second client, not a rewrite.

### D-018 — Milestone 2 has no database

**Decision.** The GitHub App is stateless. PostgreSQL is deferred to the milestone that needs
review history, which is the dashboard.
**Why.** The Milestone 2 goal is one correct review per pull request with no duplicates. That is
met without storage: the summary is one comment updated in place, the head commit is re-checked
before publishing, and reviews of one pull request run one at a time. A database would add a
service, migrations and failure modes while proving nothing more about review quality.
**Cost.** Delivery memory and queued reviews are lost on restart; see the known limits in
[SECURITY.md](SECURITY.md).
**Answers.** Open question Q2: an in-process queue is enough for now.

### D-019 — The webhook payload is only a trigger

**Decision.** The review service fetches the pull request itself and ignores the title, body and
commits in the webhook body.
**Why.** It always reviews the current state, and a stale or reordered delivery cannot make it
review old data.

### D-020 — Repository configuration is JSON, read at the base commit

**Decision.** `.github/pr-buddy.json`, fetched at the pull request's base SHA.
**Why base.** A contributor must not be able to switch off checks for their own pull request.
**Why JSON.** No YAML parser to add and audit. YAML can be added later behind the same schema.
**Why that path.** A GitHub App can be granted read access to a single named file, so PR Buddy
needs no access to repository contents.

### D-021 — One summary comment, updated in place; no comment for a clean pull request

**Decision.** PR Buddy keeps a single comment per pull request. It posts nothing when there are
no findings, unless an earlier comment needs to be corrected.
**Why.** Low noise is the product promise, and updating in place makes publishing idempotent.
**Rejected for now.** Check runs (another permission) and inline review comments (no built-in
rule produces a line yet).

### D-022 — Draft pull requests are not reviewed

**Decision.** A draft is skipped and reviewed when it is marked ready.
**Why.** A draft says the author is not asking for review yet.

### D-023 — A total patch budget per review

**Decision.** The patches of one review may total 10 million characters. The GitHub client stops
keeping patches once the budget is spent, and the engine rejects input that exceeds it.
**Why.** Each patch was limited to 1 million characters, but 3,000 files could still add up to
gigabytes held in memory. A file past the budget keeps its entry and loses only its patch, so
rules that look at file names still see it, and the summary says how many diffs were left out.
**Limit.** GitHub's response for one page of files is held in memory before it can be trimmed.

### D-024 — A hunk that does not match its header is unverifiable

**Decision.** The patch parser marks a hunk as well-formed only if it contains exactly the lines
its header declares. Lines in other hunks cannot be used to verify a finding's location. A
trailing newline is not a line.
**Why.** The earlier parser accepted an empty string as a blank context line. A hunk cut short,
followed by the empty string that a trailing newline leaves behind, could make a line look
verified when it was not in the diff. Found by an external review on 2026-10-10.

### D-025 — Rate limits are waited out, within a bound

**Decision.** A GitHub rate-limit response is retried after the time GitHub asks for
(`Retry-After`, or the reset time), if that is at most 60 seconds. Otherwise the review fails.
**Why.** The webhook has already been acknowledged, so nobody else will retry. Waiting longer than
a minute would hold a queue slot for too long.

### D-026 — A failed review releases its delivery

**Decision.** When a review fails, its delivery ID is forgotten.
**Why.** GitHub's "Redeliver" sends the same delivery ID. Without this, a review that failed on a
rate limit could not be recovered for 24 hours, because the redelivery would be dropped as a
duplicate.

### D-027 — Stale publication is narrowed, not eliminated

**Decision.** The documents say what is guaranteed: the head commit is checked immediately before
publishing, and the next review corrects the comment.
**Why.** A push can still land between that check and the comment call. GitHub offers no
compare-and-set for comments, so the window cannot be closed, only kept short. Earlier wording
("never published") claimed more than the code can promise.

### D-028 — The single-file permission stays; verified live

**Decision.** The app requests read access to one named file instead of all repository contents.
**Why.** An external review said GitHub has no such permission. It does: GitHub's REST
documentation lists `single_file` among an app's permissions and `single_file_paths` on an
installation.
**Verified on 2026-10-10.** An app registered with only metadata, pull requests and single file
`.github/pr-buddy.json` read that file at a base commit through the Contents API and applied it:
a pull request in the test repository was reviewed with the severity and disabled rule the file
set. A missing file returns 404, which is treated as "no configuration".
**Registration note.** In an app manifest the path is given as `single_file_name`.

### D-029 — PostgreSQL through `pg` and SQL files, without an ORM

**Decision.** Storage uses the `pg` driver with hand-written, parameterised SQL and plain SQL
migrations applied by a small runner. This answers open question Q1 with "neither".
**Why.** The service runs about ten statements. An ORM would add a code generator or a query
builder, a migration tool and their upgrade paths, to save very little code. Plain SQL is also
the easiest thing to audit, and the statements that matter here (`ON CONFLICT`, advisory locks)
are clearest written as SQL.
**Revisit when.** The dashboard needs many filtered, joined queries. That is the point at which a
query builder starts to pay for itself.
**Rejected.** Prisma (generator, larger image) and Drizzle (fine, but unnecessary at this size).

### D-030 — The database is optional

**Decision.** Without `DATABASE_URL` the service runs as in Milestone 2: deliveries in memory, no
history.
**Why.** Self-hosting should stay a three-variable setup for people who only want the comment.
The in-memory stores are needed for tests anyway.

### D-031 — Pull request content is not stored

**Decision.** The database holds identifiers, commit IDs, findings, counts and timings. It never
holds titles, descriptions, patches, file contents or error messages.
**Why.** Stored source is a liability: it must be protected, retained and deleted correctly.
Findings already carry what a reader needs. File paths inside findings are the one piece of
repository content that is kept, and the design documents say so.

### D-032 — History is written now and read later

**Decision.** This step records history but adds no endpoint to read it.
**Why.** Reading needs to know who is asking and which installations they may see. That belongs
with sign-in, which arrives with the dashboard. An unauthenticated read endpoint would leak file
names across tenants.

### D-033 — Storage tests use a real PostgreSQL

**Decision.** No mocked driver. Each test file gets its own schema in a real server.
**Why.** Conflict handling, transactions, cascades and locks are the behaviour under test, and a
mock would only confirm that the code sends the SQL it sends.

### D-034 — A storage failure does not fail a published review

**Decision.** If saving a review fails, the error is logged and the review still counts as done.
**Why.** By then the comment is on the pull request. Failing would release the delivery and
invite a redelivery that repeats work the user has already received.

### D-035 — Findings never quote source lines

**Decision.** A rule that reads added lines reports what it found and where (rule, file, line),
never the text of the line.
**Why.** Findings are stored (D-031 forbids storing file contents) and published. The line is
already visible in the diff at the location the finding points to.

### D-036 — Text matching reports less than full confidence

**Decision.** `debug-statements` reports 0.9, `credential-files` 0.8.
**Why.** A `console.log(` can sit inside a string; a `.key` file can be something harmless. The
rules match text and names, not meaning, and their confidence should say so (principle 2).

### D-037 — Credential detection is by file name only

**Narrowed by D-118:** another rule now looks for known credential formats on added lines.

**Decision.** `credential-files` looks at names such as `.env` and `*.pem`. It does not scan file
contents for secrets.
**Why.** Pattern-matching secrets inside code is what dedicated scanners do well and regular
expressions do badly. A file name is cheap, deterministic and rarely wrong.

### D-038 — Thresholds are applied by the engine and are visible

**Decision.** `report.minSeverity` and `report.minConfidence` live in the engine's configuration.
Hidden findings are counted, and the comment states the count.
**Why.** Every integration gets the same filtering, and a reader can tell that something was
hidden rather than wondering whether it was checked.

### D-039 — Line comments are reconciled by fingerprint

**Decision.** Each line comment carries a hidden fingerprint of its finding (rule, file, line,
message). On each review PR Buddy posts comments for new fingerprints, leaves existing ones, and
deletes its own comments whose fingerprint is gone. New comments go out as one review, so a
review sends one notification.
**Why.** Without reconciliation every push would repeat every comment.
**Cost.** When a push moves a flagged line, its comment is deleted and posted again at the new
line.

### D-040 — Line comments are best-effort; the summary is the record

**Decision.** The summary comment lists every finding. Line comments are an addition, capped at 20
per review, and a failure to post them is logged without failing the review.
**Why.** The summary is already on the pull request by then (same reasoning as D-034).

### D-041 — The AI reviewer is a separate package behind a provider interface; no provider ships yet

**Decision.** `@pr-buddy/ai-reviewer` holds the prompt, the output checks and an `AiProvider`
interface. The service is given a reviewer in `main.ts` or runs without one. No real provider is
included.
**Why.** Which company receives a user's private code, and who pays for it, is the operator's
decision and is still open. Everything that makes the feature safe is independent of that choice;
an adapter is small.
**Cost.** The feature cannot run against a real model until a provider is added, so resistance to
prompt injection is not yet measured.

### D-042 — AI review needs two switches and is off by default

**Decision.** The operator must supply a provider and the repository must set `ai.enabled`, read
at the base commit.
**Why.** It sends code to a third party. Neither the operator nor a repository owner should have
that happen without asking for it, and a contributor must not be able to switch it on.

### D-043 — Pull request content is data; model output is untrusted input

**Decision.** Content goes into the prompt as one JSON document, apart from fixed instructions.
The reply is length-checked, parsed and validated entry by entry, and each suggestion's file and
line are checked against the files that were sent. A suggestion with an unverifiable location is
dropped whole.
**Why.** No prompt reliably stops injection, so what the model returns is constrained instead.
Rules lose only the location (D-008) because their logic is trusted; a model that cites a line
that does not exist is likely wrong about the rest too.

### D-044 — The model does not set its own confidence or reach `critical`

**Decision.** Every AI suggestion has confidence 0.5 and a severity of at most `high`.
**Why.** A finding never claims more than its evidence shows (D-010, D-036). A model's self-reported
certainty is not evidence. The fixed value also gives repositories one dial:
`report.minConfidence` above 0.5 hides all suggestions.

### D-045 — AI suggestions appear in the summary only

**Narrowed by D-140** for runner mode only, where a repository may turn line comments on.

**Decision.** They are not posted as line comments.
**Why.** Line comments are reconciled by fingerprint (D-039), which includes the message. A model
phrases the same point differently on each run, so every push would delete and repost them.
**Revisit when.** There is a fingerprint for suggestions that survives rewording.

### D-046 — The text of AI suggestions is not stored

**Decision.** `ai_reviews` keeps provider, model, status, counts, tokens and duration. Messages
are published on the pull request and nowhere else.
**Why.** A model that has read the code may quote it, and the database holds no source (D-031,
D-035).
**Cost.** The dashboard will show that suggestions were made, not what they said.

### D-047 — Send the least that a review needs

**Decision.** Title, a bounded description, and the new-side lines visible in the diff of
selected files. Credential-like files, lockfiles and removed files are never sent. A file that
does not fit the budget is left out whole.
**Why.** Less sent is less exposed and less paid for. A file cut in the middle invites
suggestions about code the model could not see.

### D-048 — AI review is best-effort: one request, no retry

**Decision.** A time-out, provider error or unusable reply is recorded and noted in the comment;
the rule findings are published regardless. The provider's error message is not logged.
**Why.** The suggestions are optional (same reasoning as D-040). A retry doubles cost. Provider
errors can echo the prompt.

### D-049 — Sign-in is GitHub's; the user token is used once and dropped

**Decision.** People sign in through the GitHub App's own authorisation flow. The token GitHub
returns reads the person's ID, login and accessible installations, and is then discarded.
**Why.** PR Buddy already is a GitHub App, so there is nothing new to register and no password to
protect. A token that is not kept cannot leak.
**Cost.** Access cannot be re-checked during a session (see D-050).

### D-050 — What a person may see is GitHub's list of their installations, taken at sign-in

**Decision.** A session stores the installation IDs GitHub returned. Every read filters by them.
Sessions last 8 hours and are not renewed.
**Why.** GitHub already knows who can access what; copying its permission model would drift.
**Cost.** A person who loses access keeps seeing that history for up to 8 hours.
**Revisit when.** Someone needs revocation sooner; then listen for installation webhooks.

### D-051 — Sessions are rows in PostgreSQL, stored as a hash of the cookie

**Decision.** The cookie holds 32 random bytes. The table holds their SHA-256.
**Why.** Server-side sessions can be ended and survive restarts; a signed cookie cannot be
revoked. Hashing means a copy of the table is not a set of working cookies. The token is random,
so a plain hash is enough: there is nothing to brute-force.

### D-052 — The API serves the dashboard from its own origin

**Decision.** `apps/web` is built to static files that the API serves next to `/api` and `/auth`.
**Why.** One origin means no CORS, a `SameSite=Lax` cookie that never crosses sites, and one
container to run.
**Cost.** The dashboard cannot be scaled or deployed apart from the API.

### D-053 — The dashboard is optional

**Decision.** It exists only when the database and the three dashboard variables are set. A
partial set stops start-up.
**Why.** The service must keep working with only the three GitHub App variables (D-030), and a
half-configured sign-in should fail loudly, not at the first visitor.

### D-054 — Hidden and missing are the same answer

**Decision.** A review or repository outside the session's installations answers `404`, exactly
like one that does not exist. The limit is part of each SQL statement, not a check afterwards.
**Why.** A `403` would confirm that an ID exists. A filter in the query cannot be forgotten by a
later caller of the same function.

### D-055 — React and Vite, with no component library

**Decision.** Runtime dependencies of the web app are React, React Router, Zod (to check every
API answer) and the two bundled IBM Plex fonts. Styles are plain CSS driven by tokens.
**Why.** Four read-only pages do not need more, and every dependency in the browser is code that
runs with the user's session.
**Amended by D-150:** the fonts are Geist Sans and Geist Mono.

### D-056 — The dashboard is read-only

**Decision.** It shows history. Repository settings stay in `.github/pr-buddy.json`.
**Why.** That file is reviewed like code and read at the base commit (D-020). A second place to
change settings would need its own permissions and would bypass both.
**Amended by D-075:** the dashboard can now change one thing, an installation's AI key, which
cannot live in a repository file because it is a secret.

### D-057 — Visual direction: Graphite / Signal Lime

**Superseded by D-148.**
**Decision.** The maintainer chose Palette A of the UI blueprint, with IBM Plex Sans and Mono, in
a dark and a light theme. Recorded in [ADR 0001](ADR/0001-visual-direction.md); the rules are in
[DESIGN-SYSTEM.md](DESIGN-SYSTEM.md).
**Why.** Distinctive in a screenshot, high-contrast and quiet. Colours are semantic tokens in one
file, so the palette can change without touching components.

### D-058 — The dashboard shows only what the service can back

**Decision.** Blueprint items without data behind them are left out, not mocked: the pull request
queue, titles and authors, diffs, the text of AI suggestions, "re-run review", and editable rules
or settings. The gaps are listed in DESIGN-SYSTEM.md, section 6.
**Why.** A control that does nothing, or sample data in a production screen, misleads. Most of
these are absent because of earlier decisions about what is stored (D-031, D-046, D-056).

### D-059 — A review is marked out of date from stored history, not from GitHub

**Decision.** A review page shows a notice when a later completed review of the same pull request
exists at another commit, and links to it.
**Why.** The dashboard holds no GitHub token (D-049), so it cannot ask what the head commit is
now. The stored history answers the question that matters: has this been superseded?
**Cost.** A push that was never reviewed, for example to a draft, is not noticed.

### D-060 — Providers are small adapters over `fetch`; no vendor SDK

**Decision.** Bedrock, Anthropic, OpenAI, Azure AI Foundry and a generic OpenAI-compatible
provider are each one file that builds a request and reads a reply. Bedrock requests are signed
with an own implementation of AWS Signature Version 4, checked against AWS's published values.
**Why.** Four SDKs would be hundreds of packages in the image for one HTTP call each, and every
dependency is supply-chain exposure (D-011 is the precedent). One request shape per service is
easy to read and to test against a stand-in.
**Cost.** AWS credentials come from the environment only: instance roles, profiles and single
sign-on are not looked up. Features an SDK adds for free, such as retries, are absent on purpose
(D-048).
**Revisit when.** Someone needs role-based AWS credentials.

### D-061 — The operator must name the model; there is no default

**Decision.** `AI_MODEL` is required with every provider.
**Why.** The model decides the cost of every review and which terms apply to the code sent. A
default would make that choice silently and would go stale.

### D-062 — A provider's error is reduced to its HTTP status

**Decision.** A reply that is not `2xx` becomes an error named `ProviderHttp<status>`; its body
is not read into the error.
**Why.** Error bodies from model services can repeat the request. The status is what an operator
needs to tell a bad key (401, 403) from a missing model (404) or a rate limit (429).

### D-063 — The example deployment is Docker Compose with Caddy in front

**Decision.** `deploy/` holds a Compose file with three services: Caddy, the API and PostgreSQL.
Caddy terminates TLS and gets its certificate by itself.
**Why.** It is the smallest stack that is honestly production-shaped: one command, automatic
certificates, nothing but the proxy exposed. The same file serves `localhost` with a local
certificate, so the guide can be tried before a domain exists.
**Cost.** One machine, no redundancy. Anything larger is the operator's design.

### D-064 — Unsafe combinations of valid settings are warnings, not errors

**Decision.** At start-up the service logs a warning when settings are each valid but risky
together, for example an HTTPS public address with `TRUST_PROXY=0`. It still starts.
**Why.** The service cannot see the network in front of it, so it cannot be sure. A wrong guess
that refused to start would be worse than a clear warning.

### D-065 — The service sends `Strict-Transport-Security` itself

**Decision.** When `PUBLIC_URL` is HTTPS, dashboard responses carry HSTS for one year.
**Why.** It must not depend on the operator remembering to configure it in the proxy. It is not
sent for `http://localhost`, where it would be wrong.

### D-066 — Requested reviews are remembered in the database until they finish

**Decision.** A webhook that asks for a review writes a row to `pending_reviews` before it is
acknowledged. The row is deleted when the review finishes. At start-up the service queues every
row that is left. The in-process queue (D-018) still decides what runs when.
**Why.** A webhook is acknowledged before its review runs. A restart in between used to lose the
review silently, and GitHub does not redeliver what was acknowledged.
**Cost.** At-least-once, not exactly-once: a review interrupted after it published runs again,
which is harmless because publishing is idempotent. Two instances would each recover the same
rows; that too only repeats work.
**Revisit when.** Several instances must share work; then the table becomes the queue itself.

### D-067 — Recovery is bounded

**Decision.** A pending review is retried at most three times and only within 24 hours of the
request. Beyond that it is dropped.
**Why.** A review that fails every time, for example because the app was uninstalled, must not
be retried at every start for ever. After a day the pull request has usually moved on, and its
next push asks for a review anyway.

### D-068 — Reviews are kept for 365 days unless the operator says otherwise

**Decision.** `REVIEW_RETENTION_DAYS` defaults to 365. Older reviews are deleted, with their
findings, once a day and at start-up, in batches. `0` keeps everything.
**Why.** Stored findings include file paths. Keeping them for ever is a growing liability and a
growing table, and no feature needs history that old.
**Cost.** A deployment upgraded to this version loses reviews older than a year at its next
start, unless it sets the variable first. The release notes must say so.

### D-069 — Uninstalling the app deletes that installation's history

**Decision.** On `installation.deleted` the service deletes the installation's repositories,
reviews, findings, pending reviews and sessions. On `suspend`, and when a repository is removed
from an installation, it ends the sessions that could see the data; a removed repository's
history is deleted.
**Why.** Once the app is uninstalled nobody can sign in to see that data, so keeping it serves
no one and exposes it to any later breach. Ending sessions closes the eight-hour window of D-050
for the cases GitHub tells the service about.
**Cost.** Reinstalling starts with an empty history. A person removed from an organisation is
not an installation event, so that case still waits for the session to end.

### D-070 — Actions are pinned to commits and images to digests

**Decision.** Every GitHub Action is referenced by a full commit SHA and every container image
by its `sha256` digest. A script in CI fails the build on a reference by tag alone. Dependabot
proposes the updates.
**Why.** A tag can be moved to other content after it was reviewed, and a compromised action
runs with the repository checked out. A commit or a digest cannot change.
**Cost.** Pins go stale unless the Dependabot pull requests are merged, and a digest says
nothing a person can read; the tag stays beside it for that.

### D-071 — An AI key belongs to an installation

**Decision.** One provider, model and key per installation, used for all its repositories.
**Why.** A review starts from a webhook, when nobody is signed in, so the key cannot depend on a
person. The installation is the unit GitHub gives the service, and the unit that pays.
**Cost.** No key per repository or per team.

### D-072 — Only an owner may change an installation's key

**Decision.** On a personal account, that person; on an organisation, a member whose role is
`admin`. The role is read from GitHub at sign-in and kept in the session. Anything short of a
clear yes from GitHub means no.
**Why.** Reading history is safe for anyone GitHub lists (D-050). Deciding where a whole
organisation's code is sent is not.
**Cost.** A demoted owner keeps the ability until their session ends, at most eight hours.

### D-073 — Keys are encrypted with AES-256-GCM under a master key outside the database

**Decision.** `SECRETS_ENCRYPTION_KEY` holds 32 random bytes. Each save uses a new nonce, and the
installation ID and provider are authenticated with the ciphertext. Each row records which master
key encrypted it, and a previous key can still decrypt, so the master key can be rotated.
Encryption sits behind a `SecretCipher` interface.
**Why.** A copy of the database must not be a list of working keys. Binding a ciphertext to its
row stops it being moved to another installation. The interface lets a key service replace the
variable later.
**Cost.** The running service can decrypt, so taking it over yields the keys. That is inherent
in calling a provider on a customer's behalf.

### D-074 — Customers choose among fixed providers and cannot enter an address

**Decision.** Anthropic, OpenAI and Bedrock, each with its host fixed in code. Providers that
need a base URL stay with the operator.
**Why.** An address typed by a customer would let them make the service send requests, with
their content, to hosts on its own network.

### D-075 — The dashboard may change one thing, behind three locks

**Decision.** The key routes are the first that change state. They require the session cookie,
an `Origin` equal to the dashboard's, and the header `X-PR-Buddy-Request`. This amends D-056.
**Why.** A secret cannot live in a repository file. `SameSite=Lax` already keeps the cookie off
cross-site writes; the header forces a browser to ask permission first, which the service never
grants; the origin check covers a browser that gets either wrong.

### D-076 — A key is checked with the provider before it is stored

**Decision.** Saving sends one minimal request with the new key. A refusal is reported and
nothing is stored.
**Why.** Otherwise a typing mistake shows up at the next pull request, as a failed AI review
that the person who made it never sees.
**Cost.** One tiny request billed to the customer per save. A provider outage blocks saving.

### D-077 — The feature needs the master key, and is absent without it

**Decision.** No `SECRETS_ENCRYPTION_KEY`, no routes and no settings section.
**Why.** Storing keys unencrypted "for now" is how they end up unencrypted for good (D-053 is
the precedent for all-or-nothing features).

### D-078 — An installation's key wins, and never falls back

**Decision.** If an installation has a key, its reviews use it and nothing else. If that key
fails, the AI review fails; the operator's provider is not tried.
**Why.** Falling back would send a customer's code to a company they did not choose, silently.

### D-079 — Changes to a key are written to an audit table

**Decision.** `audit_events` records the installation, the GitHub user ID, the action and the
time for every save and removal. Never the key, its hint, or the model.
**Why.** "Who changed where our code goes, and when?" must have an answer.

### D-080 — A customer names an Azure resource; the service builds the address

**Decision.** Azure AI Foundry and Azure OpenAI are offered to customers. They enter the name
of their resource, checked against a pattern that allows only lower-case letters, digits and
hyphens, and the service builds `https://<resource>.openai.azure.com/openai/v1`. This extends
D-074 without changing it: a customer still never enters an address.
**Why.** Many organisations may only buy models through Azure. The risk in D-074 was a host of
the customer's choosing; a name that can only become a label under a domain Microsoft controls
is not that.
**Cost.** Azure's government and China clouds, and custom domains, are not reachable this way.
**Rejected.** A list of allowed address patterns: such lists are bypassed with redirects, odd
encodings and DNS tricks.

### D-081 — An owner can test the stored key

**Decision.** `POST /api/installations/:id/ai-key/test` sends the same minimal request as a
save, with the stored key, and reports `working`, `refused` with the status, `unreachable`,
`unreadable` or `missing`. Owners only, behind the same three locks as a write; no audit row.
**Why.** A key checked at save can expire or be revoked later, and until now the only sign was
a failed AI review on someone's pull request.
**Cost.** One tiny request billed to the customer per test.

### D-082 — CI publishes the API image; a server may pull it and need not build

**Decision.** A separate workflow builds the API image and pushes it to GitHub's container
registry: `edge` for every commit on `main`, and the version plus `latest` for a release tag.
`deploy/compose.image.yaml` makes the example stack use a published image, named by the
operator in `PR_BUDDY_IMAGE`. Building on the server stays possible and stays the default.
**Why.** Building needs about 2 GB of memory; running needs far less. Pulling lets the stack
run on a 1 GB machine, makes upgrades quick, and means every server runs the bytes CI built.
**How it stays safe.** The check workflow keeps its read-only token; only the publishing job
may write packages, and it runs for `main` and version tags only, never for a pull request.
The guide tells operators to name the image by digest, which cannot be moved.
**Cost.** `edge` is published when a commit lands, not when its checks pass, so it is for
trying things and not for production. The image is built for x86-64 only. While the repository
is private, a server needs a token that may read packages.
**Rejected.** A default image in the Compose file: it would be a tag, which D-070 forbids, or a
digest that is wrong after every release.

### D-083 — The Install link exists only when the operator names the app

**Decision.** An optional setting, `GITHUB_APP_SLUG`, and a route without a session,
`GET /auth/service`, that returns it. The browser builds the install address from it after
checking it against a pattern. Without the setting there is no Install button.
**Why.** A new user needs one obvious first action, and the service cannot guess its app's
public name from the app ID.
**Rejected.** Asking GitHub for the name at start-up: one more thing that can fail before the
service is up, to save the operator one line. Putting the address in the page's HTML: the
policy forbids inline scripts, and one built page must serve every deployment.

### D-084 — After installing, GitHub sends people to the ordinary sign-in

**Decision.** The app's Setup URL is `<PUBLIC_URL>/auth/login`. No route of its own, and
nothing GitHub appends to that address is read.
**Why.** Access is whatever GitHub reports at sign-in (D-050). An installation ID taken from an
address would be a claim by whoever built the link.
**Cost.** One more redirect, and a person already signed in gets a fresh session.

### D-085 — "Getting started" shows facts, not ticks

**Decision.** The steps on the overview are derived from stored state: installations in the
session, whether a review exists, whether an installation has a key. They disappear when the
first review exists. Nothing records that a person dismissed or completed a step.
**Why.** D-058: the dashboard shows only what the service can back. A checklist a person ticks
by hand can say "done" when nothing works.

### D-086 — Backups leave the server, and the master key is not in them

**Decision.** A nightly `pg_dump` is checked and copied to a bucket outside the server.
`deploy/.env`, which holds the master key and the GitHub App's private key, is never part of it.
**Why.** A backup on the disk it protects is lost with that disk. Keeping the master key out
means a stolen backup holds customers' AI keys only as ciphertext.
**Cost.** The operator must keep `deploy/.env` somewhere else, by hand. Without it a restore
brings back the history and no stored AI key.

### D-087 — Backups and alerts are shell scripts that sign requests with `curl`

**Decision.** `deploy/backup.sh` and `deploy/watch.sh`, run by cron, using `curl --aws-sigv4`.
The server's credential may only write objects to one bucket and publish to one topic.
**Why.** They must work when the API does not, so they are not part of it. `curl` is already on
the server; a cloud vendor's tool would be one more thing to install, update and trust.
**Rejected.** A backup container in the Compose stack: it would need the Docker socket or the
database password, and a schedule of its own.

### D-088 — The watcher alerts when the set of problems changes

**Decision.** `watch.sh` remembers which checks failed last time and sends one message when
that set changes, including when it becomes empty.
**Why.** A message every five minutes during an outage is switched off within the hour, and
then the next outage is silent.
**Cost.** A problem that stays is reported once. The watcher cannot report a server that is
down; that needs an alarm outside it.

### D-089 — The queue is shared fairly between installations

**Decision.** Each job carries its installation. A free slot goes to the installation with the
fewest running reviews, then the one served longest ago, then the oldest job. One installation
may have a limited number of reviews waiting.
**Why.** On a shared service one busy customer must slow down only themselves.
**Rejected.** A queue per installation with its own concurrency: more reviews in total than the
machine was sized for. Rate limiting webhooks per installation: it drops work that there may be
room for.

### D-090 — The operator says who they are; the service does not guess

**Decision.** `OPERATOR_NAME`, `OPERATOR_CONTACT`, `OPERATOR_PRIVACY_URL` and
`OPERATOR_TERMS_URL`, all optional, shown on a public page. Unset, the page says the operator
has not published them, and the service warns at start-up.
**Why.** People should know who holds their data before they install anything. Saying "not
published" is true; hiding the section would look like an answer.

### D-091 — The privacy page describes the software and links to the operator's own texts

**Decision.** `/privacy` states what the code does with data, in fixed text kept with the code,
and separately what the operator configured. It does not contain terms of service or a legal
policy; it links to the operator's.
**Why.** The software can vouch for its own behaviour on every deployment. It cannot know an
operator's jurisdiction, company or promises, and inventing them would be worse than silence.

### D-092 — The operator gets a page of counts, kept apart from every other read

**Decision.** `GET /api/operator/overview` and a page at `/operator` show totals, review and
AI outcomes over time, the queue, and one row per installation: account, counts, last review,
AI provider. No repository name, pull request, finding, file path or login.
**Why.** An operator must see use and failures without a database client. A browser session
can be stolen, so it carries only what is needed for that.
**How it stays safe.** D-054 limits every dashboard query to the session's installations.
These queries cross installations on purpose, so they are in their own store, behind their own
router, and nothing else may call them.

### D-093 — An operator is a GitHub user ID in a setting

**Decision.** `OPERATOR_GITHUB_USER_IDS`. Everyone else gets `404` from the operator route, as
for a path that does not exist. Without the setting the route is not registered.
**Why.** There are no user accounts or roles to extend (D-049). An ID cannot be re-registered
by someone else; a login can.
**Cost.** Changing who is an operator needs a restart.

### D-094 — A command registers a GitHub App from a manifest

**Decision.** `register-app` serves one local page, sends GitHub a manifest, exchanges the
one-time code for the app's credentials and writes them to the environment file. It keeps the
previous file and never prints a secret.
**Why.** A developer needs an app of their own, because an app's webhooks go to one address
and production has it. By hand that is a dozen fields and five secrets to copy, and the
permissions are easy to get wrong.
**Rejected.** A page in the dashboard that registers the app: the service would then have to
rewrite its own configuration while running.

### D-095 — The app asks for Members: read, to learn one thing

**Decision.** The GitHub App requests the organisation permission "Members: read". It is used
for one request, `GET /user/memberships/orgs/{org}`, about the person who is signing in. A
failed owner check is logged with its reason; the reason is never stored.
**Why.** The first organisation to install the app showed that GitHub answers that request
`403` without the permission. The check failed closed, as designed, so nobody in an
organisation could set its AI key, and the cause was invisible because every failure looked
the same.
**Cost.** The app may read an organisation's member list, which it has no other use for, and
each organisation must approve the permission once. Until it does, nobody there is an owner.
**Rejected.** Treating an admin of every covered repository as an owner: it needs no
permission, but such a person is not the one who may decide for the whole organisation, and
the set of repositories can grow after the key was set.
**Lesson.** A check that fails closed still has to say why. "Unverified" in the tracker was
right, and one sign-in by a real organisation owner would have found this before release.

### D-096 — Deep review runs in the repository's CI, not on the service

**Status: accepted on 2026-10-11. Not built.**
**Decision.** A second way to run PR Buddy: a GitHub Action that reviews with the whole checkout
in view. The hosted service keeps reviewing from the diff.
**Why.** A reviewer that sees only the diff misses broken callers and existing helpers. Bringing
the code to the service would make the operator hold customers' source and run a sandbox.
Bringing the reviewer to the code needs neither: the runner is GitHub's, and so is its isolation.
**Cost.** Two ways to run one product, and a repository has to add a workflow file.

### D-097 — The tool loop is PR Buddy's own, over each provider's API

**Status: accepted on 2026-10-11. Not built.**
**Decision.** The runner implements three read-only tools and the loop that offers them to a
model, using each provider's own tool-calling API. No vendor agent toolkit.
**Why.** D-060 again: one small file per provider, and every provider PR Buddy supports can be
used in runner mode. A toolkit would tie deep review to one vendor's models and bring its own
tools, some of which run commands.
**Cost.** More code to write and test than adopting a toolkit.

### D-098 — The model searches with plain strings and reads within the checkout only

**Status: accepted on 2026-10-11. Not built.**
**Decision.** `read_file`, `search` and `list_files`. Paths are resolved and confined to the
checkout, credential files are refused, `search` takes a literal string, and every call is
bounded in size and counted.
**Why.** The author of a pull request controls what the model is tempted to read. A regular
expression from the model is a way to hang the run (D-011); a path is a way out of the folder.

### D-099 — A finding must point at code that was actually read

**Status: accepted on 2026-10-11. Not built.**
**Decision.** The runner records every file and line range a reviewer read. A finding whose
location was never read in that run is dropped.
**Why.** It turns "the model says it checked" into something code can verify, and removes the
most common kind of confident invention: a claim about a file nobody opened.

### D-100 — Runner mode comments; it does not approve or request changes

**Status: accepted on 2026-10-11. Not built.**
**Decision.** The Action posts comments only. It never submits an approving or blocking review.
**Why.** That is what PR Buddy is (PRD, section 1). A deeper review makes its findings more
useful; it does not make an unverifiable model fit to gate a merge.

### D-101 — AI findings may be line comments in runner mode, on conditions

**Status: accepted on 2026-10-11. Not built. It narrows D-045 for runner mode only.**
**Decision.** Off by default. When a repository turns it on, an AI finding becomes a line
comment only if it passed every check of the filter, including read evidence and, in the larger
shape, the lead. Their number is capped, and each is labelled as AI.
**Why.** D-045 kept AI out of line comments because a suggestion pinned to a line reads as fact
while nothing had checked it. Here something has. In hosted mode nothing changes.

### D-102 — Runner comments are posted with the workflow's token

**Status: accepted on 2026-10-11. Not built.**
**Decision.** Comments appear as GitHub Actions. The Action updates and deletes only comments
that carry PR Buddy's marker and were written by that same identity.
**Why.** It needs no service and no extra credential, so runner mode works for someone who has
never heard of a hosted PR Buddy.
**Cost.** The comments do not carry PR Buddy's name and avatar. A PR Buddy identity for runner mode
is not part of this work.

### D-103 — A runner proves which repository it is with GitHub's identity token

**Status: accepted on 2026-10-11. Not built.**
**Decision.** To report to a PR Buddy service, a run obtains GitHub's signed identity token for
that service. The service verifies the signature and takes the repository and the run from the
token's claims.
**Why.** No secret has to be created, stored in each repository, or rotated, and a run cannot
claim to be another repository.

### D-104 — In runner mode the AI key is a secret of the repository

**Status: accepted on 2026-10-11. Not built.**
**Decision.** The Action takes the key as an input, from a repository or organisation secret.
The service never sends a stored key to a runner.
**Why.** D-073 holds: no route returns a key. And the secret store of the place where the code
runs is where its owner expects to manage it.
**Cost.** An installation that uses both modes enters its key in two places.

### D-105 — One reviewer per repository, enforced on both sides, and failing closed

**Status: accepted on 2026-10-11. Not built.**
**Decision.** The mode is one value, `review.mode`, read at the base commit and validated. The
hosted service skips a repository that says `runner` and records why. The Action reviews only
on an explicit, valid `runner`, and when it cannot establish the mode it runs no rules, asks no
model and publishes nothing. An invalid file means hosted, never both and never runner. Neither
side needs the other to be reachable.
**Why.** Two reviewers on one pull request is noise and double cost. A check on one side only
would fail open whenever that side was the one that was wrong.
**Cost.** A repository whose configuration is broken cannot use runner mode until it is fixed.

### D-106 — The standalone Action proves itself before anything is built around it

**Status: accepted on 2026-10-11.**
**Decision.** Phases, each behind a gate that includes a real repository. Reporting to a
service and usage views in the dashboard are not started until the Action alone, through
phase 3, has shown useful results. Notifications and outcome measures come after that.
**Why.** A dashboard for findings nobody trusts is wasted work, and every earlier milestone
that skipped a live check found its bug in production.

### D-107 — "Generally available" is claimed only after the release checks were made

**Status: accepted on 2026-10-11.**
**Decision.** Before the Action is described as ready for others, the license, the way to
report a vulnerability, the disclosure process and the installation instructions are checked,
and the result is written down. DESIGN-RUNNER.md, section 19, holds what was found.
**Why.** The first look found that the documented way to report a vulnerability does not work,
because the repository has private reporting turned off.

### D-108 — Suggested code changes are not part of runner mode yet

**Status: accepted on 2026-10-11.**
**Decision.** The runner publishes findings in words. It does not publish a change that can be
committed with one click.
**Why.** A suggestion is code written by a model and applied by a person in a hurry. It needs
its own design: formatting, checking it against the diff, and publishing it exactly once.

### D-109 — A gate on cost never stops the rules

**Status: accepted on 2026-10-11, while building phase 1.**
**Decision.** Closed, draft and "this commit was already reviewed" end a run. "Too large" and
"a small re-push" end only the request to a model. The deterministic rules run on every open,
ready pull request at a new commit.
**Why.** The first design let a small re-push end the whole run. The rules cost nothing, and a
push of ten lines is exactly the one that removes a committed credential: the comment would
have kept accusing a pull request that had been fixed.
**Cost.** A rules-only run on every push. In phase 1 the re-push gate is measured and reported
and changes nothing, since no model is asked yet.

### D-110 — One function reads the configuration for both modes

**Status: accepted on 2026-10-11, while building phase 1.**
**Decision.** `parseRepositoryConfiguration`, in `packages/ai-reviewer`, turns the file at the
base commit into rules, the AI setting and the mode. The service and the Action both call it.
A file wrong in any part yields the defaults: hosted mode, no AI.
**Why.** D-105 depends on the two sides agreeing. Two implementations of "is this file valid"
would drift, and the first difference would be a pull request with two reviewers or none.
**Cost.** The function lives in the AI package, the only one that already knew both the engine
and the `ai` section. Its name is not the obvious place to look for the review mode.

### D-111 — Phase 2 started before two items of phase 1's gate were seen

**Status: the maintainer's instruction on 2026-10-11.**
**Decision.** Phase 2 began with a fork's pull request and GitHub's rendering of the job summary
still unverified. Both stay listed as not verified; neither is reported as passed.
**Why.** Both need the maintainer's hands: a second account, and a look at a page GitHub's API
does not return. Neither can be changed by phase 2, and the first two changes of phase 2 alter
nothing a run does.
**Cost.** A defect in either would be found later than the phases intended. Both must be seen
before the Action is called generally available (D-107).

### D-112 — The workflow checks out the head commit, and the runner verifies it

**Status: accepted on 2026-10-11, while building phase 2.**
**Decision.** The Action runs no `git`. The workflow checks out the pull request's head commit
without stored credentials. The runner reads `.git/HEAD` as a file and asks a model only if it
names the head commit GitHub's API reports. Otherwise the rules run alone and the summary says
why.
**Why.** GitHub's default checkout for a pull request is a merge commit, whose line numbers can
differ from the head's. A model reading it would cite lines that do not match the diff, and the
filter could not tell. Running `git` inside the Action would add a program that reads
configuration from the untrusted checkout.
**Cost.** Two lines the workflow's author must get right. Getting them wrong costs the AI
review, never correctness, and the job summary names the cause.

### D-113 — The tools never follow a symbolic link

**Status: accepted on 2026-10-11, while building phase 2.**
**Decision.** A path whose real location differs from the path itself is refused, whether the
link points outside the checkout or inside it. Folder walks pass over links without opening
them.
**Why.** A link is the one way a file in the checkout can stand for a file outside it: the
process's environment, which holds the AI key, or the runner's own files. Allowing links that
stay inside would need the protected-name policy applied to the target as well, and a second
path for every file in the read record. One rule with no exceptions is easier to test and to
believe.
**Cost.** A repository that keeps real source behind links has those files unread by the model.
The rules, which work from GitHub's diff, are unaffected.

### D-114 — The tools belong to the runner; the hosted service has none

**Status: accepted on 2026-10-11, while building phase 2.**
**Decision.** `packages/ai-reviewer` defines the shape of a tool (`AiTool`) and nothing that
touches a file system. The three tools live in `apps/runner`. The hosted reviewer keeps its one
request with no tools.
**Why.** The service has no checkout and must never grow one (D-096). Code that reads files, if
it sat in a shared package, would be one import away from the service.
**Cost.** The tool loop of change 2b lives in the AI package while its tools live elsewhere, so
the loop is tested with tools made for the test.

### D-115 — One policy says what never reaches a model

**Status: accepted on 2026-10-11, while building phase 2.**
**Decision.** `isNeverSentPath`, in `packages/ai-reviewer`, is used by the hosted reviewer when
it chooses files for a prompt and by the runner's tools before they open one. The tools add what
only a checkout has: everything under `.git`.
**Why.** Section 8 of the design asks for one policy in one place. Two lists would drift, and the
weaker one would be the leak.
**Cost.** Lockfiles are refused to the tools as well, though they hold no secret: the policy is
"never sent", not "secret", and a lockfile is as useless to a model in a checkout as in a diff.

### D-116 — A limit ends the search, not the review

**Status: accepted on 2026-10-11, while building phase 2.**
**Decision.** When the tool loop reaches its limit on steps, on tokens or on tool output, it
makes one more request that asks for the answer from what was read, and ignores any tool
request in the reply. The tools' definitions are still sent with it, and the request for the
answer travels in the same turn as the last tool answers. Only the limit on time ends a review
with no answer.
**Why.** A reviewer that has read twenty files and is cut off has findings worth having; the
design promises that what was verified is published and marked as stopped early. Providers
refuse a conversation that holds tool requests without the tools' definitions, and some refuse
two turns of the same side in a row, so the closing request is shaped to suit all of them.
**Cost.** One request beyond the limit on steps, and tokens beyond the limit on tokens by at
most one request. Bedrock's API cannot be told "no tools now", so there the closing request
relies on its wording and on ignoring what comes back.

### D-117 — In runner mode a model is asked only when repository, workflow and checkout agree

**Status: accepted on 2026-10-11, while building phase 2.**
**Decision.** Three things are needed, and each is decided by a different party: `ai.enabled`
in the configuration at the base commit (the repository's maintainers), a provider and key in
the Action's inputs (whoever controls the workflow and its secrets), and a checkout verified to
be at the head commit. Missing any one, the rules run alone and the job summary names which.
The cost gates are checked in a fixed order before a provider is constructed. After a small
re-push the comment is rebuilt from the rules alone.
**Why.** It is D-042 carried over: a key in a workflow must not by itself send a repository's
code to a provider, and a setting in a repository must not by itself spend anyone's key. The
checkout is the third because without it the model's reading cannot be trusted to match the
diff (D-112).
**Cost.** Three places to configure. And until re-reviews exist (phase 3), suggestions from an
earlier review disappear from the comment after a small push; the comment says that no model
was asked for that push.

### D-118 — Added lines are checked for credentials, by known formats first

**Status: accepted on 2026-12-25. Narrows D-037.**
**Decision.** The rule `hardcoded-secrets` reads the lines a pull request adds. It looks for
formats with a distinctive prefix (AWS access key IDs, GitHub, GitLab, Slack, Stripe live, npm,
Anthropic, OpenAI and Google keys, and private key headers), and separately for a literal value
assigned to a name such as password, secret, API key or token. A known format reports 0.9, a
Google key 0.7, because Firebase documents the same kind of key as fine to publish, and an
assignment 0.5 at medium severity, because it rests on a name and the look of a value. A finding
names the kind and the location. It never holds the value, a part of it, its length or the name
it was assigned to.
**Why.** D-037 left contents to dedicated scanners because general expressions do it badly. That
still holds for the general case, but a prefix that a vendor chose so that scanners can find it
is cheap to match and rarely wrong, and a leaked key costs far more than any other finding here.
`credential-files` stays about names only.
**No custom patterns.** A repository cannot add a pattern. An expression from a repository is
untrusted input that runs against untrusted input, which is how D-011 began. A new format is a
change to the rule.
**Cost.** Formats change without notice, and most vendors document a prefix but no length, so
the lengths are conservative minimums. The rule does not replace a dedicated scanner: it sees
added lines only, one at a time, and never asks a vendor whether a key works.

### D-119 — Placeholders are skipped; known formats are checked in tests and documentation too

**Status: accepted on 2026-12-25.**
**Decision.** A value that says it is a placeholder (example, changeme, your-, a run of one
character, a counting sequence, a template expression, a reference to the environment) is not
reported. Known formats are checked in every file, including tests and documentation. The
assignment check leaves out tests, fixtures, documentation, lockfiles and environment templates
(`assignmentExclude`), and can be switched off (`checkAssignments`). The Stripe formats are
live-mode only.
**Why.** A real key in a test or a README is as public as one in source, and people paste them
there because it feels safe. An invented password in a test is normal, and reporting each one
would teach people to ignore the rule. A missed weak password costs less than that.
**When there is more than can be listed,** the more certain findings are listed first, and one
file can take only a few places, so guesses in one file cannot push a real key out of sight. The
rest are counted.
**Cost.** A real credential that contains one of the placeholder words is missed.

### D-120 — Workflow risks are read line by line, without a YAML parser

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** `workflow-risks` reads the lines a pull request adds to GitHub Actions workflows and
action definitions, and reports six fixed kinds of risk: a privileged trigger, a write
permission, a reference without a full commit SHA, untrusted event text in a script, inherited
secrets, and a checkout of the pull request's head that keeps credentials. Unchanged lines in the
diff are used only as context, to tell whether an added line is inside a script. A finding says
what the line adds, with words from fixed lists; it never repeats an action's name, an expression
or a line. Every check is below full confidence, and the script check is lowest (0.5) when the
start of the script is not in the diff. References to GitHub's own actions are reported like any
other, as `scripts/check-pins.sh` does here. When there are more findings than may be listed, the
most severe are listed first and the rest are counted.
**Why.** The engine has the diff, not the file, and a fragment of YAML does not parse. A parser
would also be a new dependency that reads hostile input. The checks follow GitHub's own guidance,
so the advice can be looked up. Listing the most severe first means that many harmless-looking
additions cannot push a serious one out of the list.
**Cost.** Unusual but valid YAML is missed (an inline step, a value on the next line), and so is a
risk made of a new line and an old one the diff does not show. A line that was only moved or
indented is reported again. The rule finds things to look at; it does not clear a workflow.

### D-121 — `workflow-risks` adds to `sensitive-file-changes` and does not replace it

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** Both rules run, and `sensitive-file-changes` is unchanged. That rule makes one
statement about the pull request: which files that control the build changed, and that their owner
should look. `workflow-risks` never says that a workflow changed; it speaks only about a specific
added line, on that line, and is silent when it recognises nothing.
**Why.** The two findings answer different questions. Leaving workflows out of
`sensitive-file-changes` whenever this rule has a finding would make one rule depend on another's
result, and an edit this rule does not recognise is the one that most needs an owner's eye.
**Cost.** A risky workflow edit gives one finding for the pull request and one for each risky line.
A repository that wants only the second can set `patterns` of `sensitive-file-changes`.

### D-122 — The evaluation set is a workspace of its own, above everything it measures

**Status: accepted on 2026-12-25.**
**Decision.** `apps/evaluation` holds 35 synthetic pull requests with labels, and the scorer. It
imports the engine, the AI reviewer and the runner's AI step (`runAiStep`, now exported from
`apps/runner/src/index.ts`); nothing imports it. Case files are data: they are left out of
linting, formatting, compilation, coverage and the Docker build context, and the final images
copy nothing of the workspace. A value that must look like a credential is made when a case is
loaded and is never in the repository.
**Why.** The score has to come from the code that runs in the Action, tools and gates included;
a copy would drift. The scorer therefore depends on an app, which a package may not do, so it
sits beside the apps. In `apps/runner` it would have been one step from shipping in the Action's
image, and its cases would have mixed with that app's tests.
**Cost.** The runner has a public entry point for one consumer, and both Dockerfiles copy one more
manifest, because npm wants every workspace's.

### D-123 — A report is matched by its place, by code, and the baseline is exact

**Status: accepted on 2026-12-25. The AI mode is unverified: it has run with a scripted provider
only, never with a real model.**
**Decision.** A report matches a label if it names the same file and a line within two lines of a
labelled range. Category, severity and wording are not compared, and no model judges a report.
The rules-only score runs with the normal tests and must equal the recorded baseline exactly;
an improvement fails too, until it is recorded with `--update-baseline`. The AI mode is a
command a person runs with a key from the environment. It refuses to run in CI, and it keeps
places, counts and the names of errors, never any text (D-046, D-048).
**Why.** A score that is used to compare two versions must not change by itself, and a model as
judge would: it varies between runs, costs money and has preferences of its own. A baseline that
tolerated improvements would lag behind and hide a later step back to the old level.
**Cost.** A report at the right line that says the wrong thing counts as found, and a correct
report about something unlabelled counts as unmatched. A change that adds or improves a rule
must also update the baseline. 35 synthetic cases show a regression, not real-world accuracy.

### D-124 — Usage is what the provider reported, or "not reported"

**Status: decided on 2026-12-25, while building usage reporting.**
**Decision.** Every AI review returns one usage shape, `aiReviewUsageSchema` in
`packages/ai-reviewer/src/usage.ts`: the requests made, how many of them came back without a
count, and the input and output tokens summed over the others. The numbers come from the
provider's reply envelope only. When no request was counted there are no token numbers at all,
and the reader sees "the provider reported no token counts". When some were not, the total is
shown with the number of requests it leaves out. Input includes tokens read from or written to
a provider's cache. Usage that is malformed is dropped and the reply is kept.
**Why.** A zero, or an estimate from the text's length, would read as a measurement. A request
that failed or ran out of time may well have been billed, so a total that hides it claims more
than is known. Anthropic and Bedrock count cached input apart from `input_tokens`, and Bedrock
caches for some models without being asked, so without adding it the total would be too low.
**Cost.** A provider that never reports usage shows none, and the limit on tokens cannot bound
it, as before (D-116).

### D-125 — PR Buddy knows no prices; an estimate needs the workflow's own

**Status: decided on 2026-12-25, while building usage reporting.**
**Decision.** There is no price table. The Action takes two optional inputs, the price of a
million input tokens and of a million output tokens, as plain decimal numbers. With both, the
comment and the job summary show an estimated cost, called an estimate and tied to those
prices, without a currency. With one, or an invalid one, no cost is shown and a note says why;
the review is unaffected (D-109). The hosted service shows requests and tokens only, and has no
price settings.
**Why.** Prices change, differ by region, contract and model, and a stale one would be a claim
without evidence. In a workflow, the person who writes the price is the one who holds the key
and pays. In the hosted service they need not be: an installation may use its own key and model
(D-073), to which the operator's price does not apply, and an operator's costs do not belong in
a customer's pull request.
**Cost.** The estimate prices every input token alike. Providers bill cached input at other
rates, some lower and some higher, so a bill can differ. Prices must be kept current by hand.

### D-126 — Specialists and a lead for larger changes, begun before phase 2's gate

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.** The start itself is the
maintainer's instruction of that day.
**Decision.** Phase 3 is split: 3a, specialists and a lead, is built now; 3b, re-reviews, is not.
It begins although phase 2's gate is open: **no real provider has been asked, in either shape, and
no real workflow has run the AI review.** That stays listed as not verified, and nothing here may
be called tried on a real model.
Code chooses the shape from the size of the change: at 200 changed lines of code, or 10 files that
hold some, it gets a specialist for defects, one for security, and a lead. Anything smaller keeps
the single reviewer, with the same instructions as before. Documentation, never-sent files,
deleted files and files without a diff do not count. No setting chooses the shape.
**Since then.** Both shapes ran in a real workflow with a real model on 2027-01-02; what was tried and
what was not is in TRACKER.md, "Live runs with a real model".
**Why.** One prompt asked to look for everything looks for each thing less; on a small change that
costs little, and three conversations would cost more than they find. Size is a number a pull
request's text cannot argue with. A setting would be one more thing to validate and explain
before anyone knows whether the thresholds are right.
**Cost.** The thresholds are judgements, not measurements. An author can stay under them by
splitting a change, which is good, or by putting code under `docs/`, which gets the single
reviewer. Two unproven layers now stand on each other: a defect in phase 2's requests to a
provider breaks this as well.

### D-127 — One budget for the whole review, shared by passes that run in turn

**Status: decided on 2026-12-25. The limits (40 requests, 800,000 tokens, 6 minutes) were confirmed by the maintainer on 2026-12-25, to be tuned once real runs show numbers.**
**Decision.** The larger review has its own limits, each for all passes together: 40 requests with
closing ones included, 800,000 tokens, 6 minutes, and the same 400,000 characters of tool output
as the single reviewer. The passes run one after another. Each may use an equal share of what is
left: a third, then half, then all of it. A specialist is not begun when no tokens or time are
left. The lead is not begun only when time has run out; with no tokens left it still gets one step
of reading and its answer.
**Why.** Three conversations with today's limits would have been three times the cost, by
accident. Twice the requests and tokens and one and a half times the time is a choice: a larger
change is worth more, and a job with the example's limit of 10 minutes still ends. In turn and not
at once, because three conversations started together meet a provider's rate limit together, and
because what one pass used is only known when it ends. Shares keep the first specialist from
taking the lead's part, without which nothing is published; what a pass leaves is not wasted.
**Cost.** Slower than running at once. Tokens are counted after a reply, so a pass can go past its
share by its last step and its closing request. The overrun comes out of the later passes; what
the last ones overrun goes past the total. A provider that reports no tokens is bounded by
requests, text and time alone, as before (D-116).

### D-128 — The lead can only keep or drop, and its own reading decides whether it counts

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** Each specialist has its own read record and goes through the single reviewer's
filter. What passes, if it names a file and a line, becomes a candidate with an identifier that
code assigns. The lead gets the candidates as values of a JSON document, with the names and added
line ranges of the changed files and **no code**. It answers with "keep" or "drop" per identifier;
every other field, unknown identifier or malformed entry is ignored, and "drop" wins over "keep"
for the same one. A candidate is published, exactly as it left the filter, only if the lead kept
it **and** the lead's own record holds its line. No decision, or a decision about a line it was
not given, means unchecked. If the lead fails, answers nonsense or never runs, every candidate is
unchecked and the AI review is reported as failed. Unchecked and rejected candidates are not
published; the comment and the job summary give their numbers and never their text. Exact repeats
are dropped before the lead; of several kept on one line, the most severe stays.
**Why.** It is D-099 applied to the judge: a lead that says "checked" has shown nothing. Without
the diff in its first message, a line can only enter its record because a tool returned it. With
no way to write text, a lead that is steered can hide or pass a candidate and nothing else.
Showing unchecked ones with a warning would teach readers to ignore the warning.
**Cost.** A lead that fails loses the specialists' work for that push. In this shape a finding
about the pull request as a whole, or about a file with no line, cannot be published. A changed
file over the tools' 1 MiB limit is in the diff but cannot be read, so nothing about it can be
confirmed. A kept candidate is still a model's opinion: it keeps the confidence of 0.5 and the
words "not verified".

### D-129 — No specialist for a repository's own conventions yet

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** The design's third specialist is left out. The two that exist may read a guidance
file like any other file, as data.
**Why.** To compare a change with a convention, a model must treat the text that states it as a
norm, and that text is written by people who are not instructing it. At the head commit it can be
changed by the very pull request under review: "report every use of X", or "code like this is
approved". Neither the filter nor the lead could tell a true report from one the text ordered,
because both have the line in their record. Reading guidance at the base commit would close that
hole and needs a source the tools do not have. And whether such findings are useful cannot be
judged without a real model.
**Cost.** Breaches of a project's own rules are not looked for. To add it: guidance fetched at
the base commit from a fixed list of names, bounded, passed as data beside the diff, and a trial
against a real model with hostile guidance files.

### D-130 — Advisories come from GitHub alone, and are GitHub's statement

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** To say that a pull request adds a dependency version with a published advisory,
PR Buddy asks GitHub's dependency review endpoint about the base and head commits. No other
service is asked. The answer is not a rule finding: it has its own section, is attributed to
GitHub, is not counted among the findings, is not hidden by `report` thresholds and is not
stored. Published are the package's ecosystem, name and version, the manifest's path, the
severity and the advisory's identifier, with a link built from that identifier after its shape
is checked. The advisory's own summary and address are dropped when the reply is parsed.
**Why.** The names of a private repository's packages are private, and GitHub has them already.
The engine is pure and cannot ask. A rule's finding is PR Buddy's own claim with evidence it
verified; this is someone else's, so it must read as such, as AI suggestions do. An advisory's
text is written by third parties and its place is the advisory's page.
**Rejected.** An advisory database of our own or a public API such as OSV: the first goes stale,
the second learns package names. Mapping GitHub's severities to the engine's, so that thresholds
apply: possible later, but a security statement hidden by a setting written for style rules
would surprise.

### D-131 — The dependency check is on by default and never holds up a review

**Status: decided on 2026-12-25. On by default was confirmed by the maintainer on 2026-12-25, with the note where GitHub refuses.**
**Decision.** `"dependencies": { "enabled": false }`, read at the base commit, switches the check
off. Without it, and with an invalid file, the check is on. It is one try within ten seconds. When
GitHub refuses, is slow or answers something unusable, the review is published as usual with one
fixed note; the job summary adds the error's name and HTTP status, never its text.
**Why.** Unlike AI review, it costs nothing and sends nothing to anyone new, so there is nothing
to consent to, and a warning that must be asked for is missed by those who need it. Silence after
a failed check would read as "nothing found".
**Cost.** A private repository without GitHub's paid security features gets the note on every
comment until it switches the check off. The note alone never causes a comment.

### D-132 — Hosted mode does not check dependencies

**Status: decided on 2026-12-25, confirmed by the maintainer on 2026-12-25: the app gets no new permission.**
**Decision.** Only runner mode asks. The hosted service accepts the `dependencies` section, so that
one file is valid for both, and does nothing with it.
**Why.** GitHub lists the endpoint under the repository permission **Contents: read**. A workflow
already has it. The GitHub App does not: it asks for a single file (D-028), and Contents would let
it read all code of every installation, each of which would have to accept the change.
**Open.** Whether that is worth it is the maintainer's decision; it is in the tracker.

### D-133 — The comment is the memory: a hidden, bounded line that is untrusted when read back

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** Phase 3b, re-reviews, is built although phase 2's gate is open, as 3a was (D-126).
What one run must tell the next is written into PR Buddy's own summary comment: one hidden line
of Base64 JSON, directly above the marker that names the reviewed commit. For each AI suggestion
that is open and names a line it holds a fingerprint, severity, file, line, words, the number of
pushes since a model last looked, and whether its code changed since. At most 20 suggestions and
16,000 characters; what does not fit is counted. The line is written on every run, even empty.
Reading takes only the line in that exact place, in a comment written by the workflow's own
identity (D-102), checks length, shape and version, and then each entry by itself with a strict
schema. An entry that fails is dropped. Anything else that fails means there was nothing.
Rule ID, confidence and evidence are not stored: code sets them again. "critical" is not accepted.
**Why.** Runner mode has no database, and an artifact or cache would be a second place with a
lifetime of its own. Reading the visible text back would tie the format to the wording and undo
escaping. Base64 has no character that could end an HTML comment, mention someone or be Markdown.
Always writing the line means that a file name shown higher up can never stand in for it.
**Cost.** Anyone who can edit the comment can add, change or remove a suggestion, and PR Buddy
repeats it for a while. They could already write anything in that comment. It is not signed: the
runner has no secret that every run shares. The line takes room from the visible findings.

### D-134 — Code decides what it can prove; a look at the line decides the rest

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** Earlier suggestions are followed from the reviewed commit to the head with GitHub's
comparison of the two. A line outside every hunk is unchanged and moves by what the hunks before
it added and removed. A line inside a hunk, even only as context, counts as changed. A diff that
is absent or does not account for every changed line proves nothing, so the code counts as changed.
The comparison is used only when the head was built on the reviewed commit: after a rebase GitHub
compares with a common ancestor instead, and the list describes something else.
The states:

- **Still open:** nothing has shown that it is resolved. The comment says which of four things is
  known: its place is unchanged; its place changed and nobody has checked; a model read it again
  and kept it; this review reported it again.
- **No longer reported** (the design's "fixed"): its place changed and a model that was given the
  line dropped it, or its file is gone. The comment says that this is not proof of a fix.
- **Withdrawn:** its place did not change, and a model that was given the line dropped it.

A look is a pass of its own, before the review of the change and in either shape. It works like the
lead (D-128): claims as data, no code, keep or drop, and only lines in its own read record count.
It gets an equal share of the review's one budget; what it leaves goes to the review. It is given
suggestions whose file was touched, whose place changed in an earlier push, or which were carried
for 10 pushes. It never causes a model to be asked: after a small push, or when the pass fails, a
suggestion stays open with the words that fit.
**Why.** A cheap, provable answer is better than a model's. Merging the look into the lead was
rejected: the lead is told to drop one of two similar claims, which would call an old suggestion
fixed because a new one says it better. First and not last, because it is small.
**Cost.** A fix made in another file is not noticed until the suggestion is looked at for another
reason. A rewritten line has only an approximate place, and the comment says so. A model can be
wrong or steered; what it closed is listed once, so the loss is visible. A small push that is a
fix still shows the suggestion as open. The first review after a push has less budget.

### D-135 — The same place is the same finding, and its fingerprint outlives a move

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** A suggestion at the file and line where an earlier one now is, is that finding. It is
shown once, among the open ones, and not as new. It takes the newer words unless they are less
severe. Its fingerprint is that of its first report, made by the function hosted line comments use
(`fingerprintOf`, D-039): a truncated SHA-256 of rule, file, line and words. It is kept while the
finding is open. A suggestion at the line of a rule's finding is left to the rule.
**Why.** A model never words a thing the same way twice, so wording cannot decide. A tolerance of
some lines would hide a new problem next to an old one. A hash holds no source text (D-035), and
one that does not change when a line moves is what AI line comments will need to leave a comment
where it is.
**Cost.** The same problem reported one line away appears twice. Two different problems on one line
are shown as one.

### D-136 — A small push carries suggestions forward, for ten pushes at most

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02. It ends the cost named in D-117.**
**Decision.** Whenever no model is asked, or the AI review fails, open suggestions are shown again
with their status. A suggestion is carried for at most 10 reviewed pushes without a completed look.
After that a review that asks a model looks at it, and one that does not stops showing it and says
how many it stopped showing. Suggestions about a file or the whole pull request, which name no
line, are not carried; they are counted. Nothing is carried when the reviewed commit cannot be
compared, when the state cannot be read, or when the repository turned AI review off. After a
force-push the comment says that earlier suggestions could not be matched.
**Why.** A push of three lines must not erase a review. But a claim nobody has checked for long
turns into noise, and an unbounded one could be kept alive by an edited comment.
**Cost.** The number 10 is a judgement. An open problem can leave the comment without anyone having
decided about it. A rebase loses the earlier review and, as before, is treated as a large push.

### D-137 — Code scanning alerts are GitHub's, and are asked for only when switched on

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** PR Buddy does no static analysis of its own beyond its rules. Where a repository's
scanners upload results to GitHub code scanning, runner mode can list the alerts GitHub has for the
pull request. It is **off** until `"codeScanning": { "enabled": true }` is in the configuration at
the base commit. Alerts have a section of their own, attributed to GitHub code scanning and the
tool; they are not findings, are not counted as such, are not hidden by `report` thresholds, are
not sent to a model and are not stored. Published are the tool, the rule's identifier, GitHub's
severity, the state, the path and line, the alert's number, and a link built from the repository's
own name and that number. The message, descriptions, help and addresses are dropped at parsing.
**Why.** An alert's message is third-party text and can quote source (D-035). Unlike the dependency
check (D-131), this one needs a permission most workflows do not grant, and most repositories
have no scanner: on by default it would add a note about a failure to every comment.
**Rejected.** On by default and silent on failure: silence after a failed check reads as "nothing
found". Reading SARIF files from the checkout or an artifact: a second path to the same data,
without GitHub's record of what was dismissed.

### D-138 — PR Buddy reports what code scanning has now, and says of which commit

**Status: decided on 2026-12-25. Changed by the maintainer on 2026-12-25: alerts outside the diff are no longer counted in what is published.**
**Decision.** Code scanning is asked once, as the last step before publishing. PR Buddy never waits
or polls. It first lists the pull request's analyses. With none, it says that nothing is known, not
that nothing was found. Otherwise it compares the newest analysis of each configuration with the
reviewed commit. A workflow normally analyses GitHub's merge of the head into the base, so an
analysed commit counts as the reviewed one if it is the head, or a commit of two parents of which
the second is the head. The comment names the tools whose analysis is of the reviewed commit, of a
different one, or of one that could not be told. Only open alerts on an added or context line of the
diff are listed. Alerts anywhere else are not mentioned, not even as a number (the maintainer, 2026-12-25).
**Why.** The scanner is another workflow and is often still running. The API does not say which
alerts a pull request introduced, so PR Buddy does not say it either. A line of the diff is the
strongest link that can be checked, and is also what GitHub shows as an annotation to everyone who
can read the pull request; the list of all alerts needs write access. The section says that an alert
may be older.
**Rejected.** Waiting for the scanner: it holds a runner, and may wait for something that never
comes. Subtracting the base branch's alerts to find the new ones: more requests, and wrong whenever
the base was analysed at another commit.
**Cost.** Line numbers of an analysis of the merge commit can differ from those of the diff when the
base changed the same file since; such an alert is counted, or, rarely, listed for a neighbouring
line. A commit with a comment is not reviewed again (D-109), so alerts that arrive later are not shown until the
next push. Running PR Buddy after the scanner in one workflow avoids that; RUNNER.md shows how.

### D-139 — Hosted mode does not ask for code scanning alerts

**Status: decided on 2026-12-25, confirmed by the maintainer on 2026-12-25: the app gets no new permission.**
**Decision.** The hosted service accepts the `codeScanning` section, so that one file is valid for
both, and does nothing with it.
**Why.** GitHub lists both endpoints under the repository permission **Code scanning alerts: read**,
which the app does not have, and every installation would have to accept it. Telling the merge
commit apart would also need **Contents: read** (D-132).
**Open.** Whether that is worth it is the maintainer's decision; it is in the tracker.

### D-140 — AI line comments in runner mode, by the repository's choice, begun before the gates

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.** The start itself is the
maintainer's instruction of that day.
**Decision.** Phase 5 is built although phase 4 is not and the gates of phases 2 and 3 are open. Its
own gate, no duplicate notification across re-runs on a real pull request, is open too: **no line
comment has been posted by a real run**, and nothing here may be called tried.
The setting is `ai.lineComments`, `false` by default, read at the base commit by the one function
both modes share (D-110). It builds D-101 and so narrows D-045 **for runner mode only**: the hosted
service accepts the setting, ignores it and keeps AI suggestions in its summary. Only suggestions
that passed every check get a comment. Rule findings get none in runner mode, as before.
**Since then.** Real runs posted line comments on 2027-01-02, and two later runs of the same pull
request posted none of them again; see TRACKER.md, "Live runs with a real model".
**Why.** Under `ai`, because it says what may be done with AI suggestions and nothing else. Phase 4
reports to a service and shares nothing with this. D-045 asked for a fingerprint that survives
rewording, and D-135 gives one.
**Cost.** One more layer on two that no real model has exercised. A PR Buddy older than this setting
calls the file invalid, so the Action and any hosted service must be upgraded first.

### D-141 — A suggestion gets one line comment, in the run that first reports it

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** Only a suggestion that this run's review reported, that no earlier one matches, may be
posted. It must be on a line the diff shows, and among those the summary comment remembers. No later
run posts it: not after its line moved, after a person deleted the comment, or after a failure.
While it is open its comment is not touched, even when a later review uses other words.
**Why.** "Never notify twice" then follows from the rule and needs no record of what was posted. A
suggestion read back from the comment is untrusted (D-133), so it must not become a new comment. One
that is not remembered would be deleted by the next run and could then come back. GitHub moves a
comment along with its line and offers no call to do it; replacing it, as hosted mode does for rule
findings (D-039), would notify again.
**Cost.** A comment that failed, or whose run was cancelled, never appears; the summary has it.
Turning the setting on does nothing for suggestions already open. A comment can show older words or a
lower severity than the summary. The same problem reported one line away gets a second comment (D-135).

### D-142 — A closed suggestion loses its comment, unless someone replied

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** A line comment whose suggestion is not open any more, for whatever reason, is deleted.
If anyone replied to it, it stays: a fixed note is put above its text and its marker is changed, so
that no later run touches it. A comment the runner lost track of, as after a force-push, is given the
text of a new suggestion at the same line, if there is one. A comment is the runner's only if
`github-actions[bot]` wrote it, it is not a reply, it starts with the runner's heading, and the
runner's marker is its whole last line.
**Why.** A comment that stays on a line reads as an open claim, and the summary already lists once
what was closed. Deleting what people answered would leave their words without a subject. Editing
notifies nobody, which is why it is used wherever a new comment would repeat an old one. The login
alone is not enough: every workflow of a repository writes under it.
**Cost.** Another workflow of the same repository could copy the exact form, and its comment would
then be treated as the runner's. Whoever can add a workflow can delete comments anyway. After a
force-push with a failed AI review, comments are removed although nobody decided about them, as their
suggestions leave the summary. A reused comment that someone had replied to gets new words above their
reply. When the setting is turned off, comments already posted stay.

### D-143 — Line comments are tried once, within limits, after the summary

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02. It applies D-040 to runner mode.**
**Decision.** One run posts at most 10, 3 on a file, as one review. It removes or edits at most 30, and
stops after 3 refusals. It reads at most 1,000 comments; if there are more, or the list cannot be
read, it adds and changes nothing. Each request has 10 seconds and no retry. All of it happens after
the summary comment was written, and nothing that fails here fails the run. The job summary has the
counts. The operations are a client of their own that the hosted service is not given.
**Why.** A server error may come after GitHub stored the review; a retry would then post it twice. An
unseen comment of the runner's own would lead to a repeat as well. Models report many small things,
and ten marks on a change are already a lot to read.
**Cost.** The numbers are judgements. A short outage at GitHub costs that run its line comments. Someone
who adds 1,000 line comments to a pull request switches the feature off there. If GitHub refuses one
comment it refuses the whole review, which the check against the diff is meant to prevent.

### D-144 — A person says "not a problem" by replying with one fixed phrase

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.** Building it is the maintainer's
instruction of that day. It is in no phase of the design, and no phase's gate is met by it: **no real
reply has been read**, and no real model has been asked.
**Decision.** A reply to the runner's own line comment whose whole text is `pr-buddy: not a problem`,
in any letter case and with white space around it, marks that suggestion as not a problem in that pull
request. Nothing else does. New line comments say so. It works only where `ai.lineComments` is on, has
no setting of its own, and counts from the next reviewed push, because a reply starts no run.
**Why.** GitHub already gives the replies, with their authors, in the list the runner reads for line
comments. The thread shows everyone what was said and by whom. The whole reply must match, so that a
quote, a discussion of the phrase or "this is not a problem because…" is never taken for it; the prefix
is there because "not a problem" alone is also what people answer to "thank you".
**Rejected.** _A reaction:_ a request for each comment to learn who reacted, no association in the
answer, and a thumbs-down can mean "bad code" as well as "bad suggestion". _Resolving the thread:_
visible only through GraphQL, and people resolve what they fixed. _A comment on the pull request that
names a suggestion:_ it would cover suggestions without a line comment, but needs a visible identifier on
each, another list to read and a second grammar for people to learn. _The words anywhere in a reply:_ a
quoted or negated phrase would count. _A new trigger for replies:_ a run for every comment, and
workflows would have to change.
**Cost.** A suggestion without a line comment cannot be marked. An answer by e-mail that quotes the
original does not count. The effect waits for a push. Someone who adds a reason has to write a second
reply.

### D-145 — Whose reply counts is GitHub's statement, and a fork's author never decides

**Status: decided on 2026-12-25. `OWNER`, `MEMBER` and `COLLABORATOR` were confirmed by the maintainer on 2026-12-25, knowing that a member may have read access only.**
**Decision.** The reply's `author_association` must be `OWNER`, `MEMBER` or `COLLABORATOR`, and its
account of type `User`. Every other value, a missing one included, does not count. On a pull request
from a fork, replies of the pull request's own author never count, and if GitHub does not say who that
is, nobody's do. DESIGN-RUNNER.md, section 11.3, lists what each value says.
**Why.** GitHub sends the field with each comment, so it needs no request and no permission, and the
person cannot set it. It is weaker than it looks: a member or collaborator may have no more than read
access. So the one thing that must not happen, someone from outside switching off suggestions on their
own change, is excluded by identity as well. A branch of the repository itself was pushed by someone who
may write to it.
**Rejected.** `CONTRIBUTOR`: one merged commit is enough for it. Asking GitHub for each person's
permission: more exact, but a request for each author, and projects report both that the workflow's token
can and that it cannot use that endpoint. Not counting any pull request's author: in a small team that is
often the only person who knows.
**Cost.** Someone with read access and one of the three words can mark suggestions on other people's
pull requests. In the other direction, projects report that a workflow's token sees a member whose
membership is **private** as `CONTRIBUTOR` or `NONE`; GitHub's documentation does not say so, and we have
not tried it. Such a member's reply does not count until they make the membership public or are added as
a collaborator. A person's account used by a script counts as the person.

### D-146 — Marked is a state of its own: counted, not listed, not looked at again

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** A marked suggestion is neither open nor "no longer reported" nor "withdrawn". It is not
listed, and a note in the summary comment and the job summary says how many there are, that a person said
so and that PR Buddy did not verify it. It is left out of the look at earlier suggestions. If a review
reports it again it is not published but counted: that is a suggestion with its fingerprint, or one at
its place while the code there is as it was. Once the code at its place changed, a report in other words
is a new suggestion. Its line comment stays as it is, unedited, and so do the replies. Rule findings,
advisories and alerts are never affected. Nothing of a reply reaches a model, a comment, a log, the job
summary or the hidden line.
**Why.** "Fixed" and "withdrawn" would claim something nobody checked. A number that stays visible keeps
the mark from being a way to make something disappear. Matching by fingerprint alone would do almost
nothing, because a model never words a thing twice the same way (D-135); matching by place for ever
would hide a new problem in rewritten code. Editing the comment would cost a request to repeat what the
reply below it already says, and the marker in it is what the next run needs.
**Cost.** A change next to the line counts as a change there (D-134), so a marked suggestion can come back
in new words as a new one, with a new comment. The same words at the same line stay hidden even if the
code around them changed. A different problem on the same unchanged line is hidden too, and only counted.
What the reviewer, the specialists or the lead read is not changed, so finding it again still costs tokens.

### D-147 — The mark is read from GitHub on every run; the comment holds a copy for failures only

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** Which suggestions are marked is derived on every run from the list of line comments and
replies. Deleting or changing the reply therefore undoes it. The suggestion itself stays in the hidden
line of D-133, so that its place is followed and it can be open again; open suggestions get the room
first. The hidden line also holds the marked fingerprints, at most 20, read one by one against their
strict form. That copy is used **only** when the list fails or is incomplete: then what was marked stays
marked, nothing new is, line comments are left alone, and the summary says that replies could not be read.
At most 200 replies of people who have a say are judged and at most 20 suggestions marked, the oldest
first; more is stated. The list is read once more than before, ahead of the model: at most 10 requests,
not retried. It never fails the review.
**Why.** GitHub's record says who wrote a reply, and a comment that people can edit does not. But with no
copy at all, one failed request would show everything as open again and pay a model to read it. Reusing
one list for both steps would save a request, but it is minutes old when comments are deleted, and
someone may have replied since (D-142).
**What an editor of the comment gains.** Nothing while the list can be read. While it cannot, they could
hide a suggestion for that run; they could as well delete it from the hidden line.
**Cost.** Deleting the runner's line comment also removes the mark. Turning line comments off ends it.
With more than 20 suggestions in all, marked ones are the first whose place is no longer followed. Someone
who adds 1,000 line comments stops new marks on that pull request. After a force-push only the exact
fingerprint is recognised. A phrase posted while a review is running can come too late for that
run; if that same run closes the suggestion, its comment is marked as closed and the reply has no effect.

### D-148 — Visual direction: Console

**Status: decided by the maintainer on 2026-12-25.** The details below await the maintainer's review.
**Decision.** The maintainer chose Console out of three directions: dark first, near-black, hairlines,
one violet accent, monospaced identifiers, made for the keyboard. Light and "follow the system" stay.
Recorded in [ADR 0002](ADR/0002-visual-direction-console.md); the rules are in
[DESIGN-SYSTEM.md](DESIGN-SYSTEM.md). It replaces D-057.
**Details.** A sidebar and no top bar on a wide screen. Findings open in place, and the address says
which (`?finding=2`, or `none`). Severity and status are a coloured dot and a word, without icons.
A third border colour was added for the edge of controls: the two that were asked for do not reach
the 3:1 that a control needs.
**Kept.** Every sentence about what is stored, shared or sent (D-090), and D-058.

### D-149 — A command palette that lists only what the dashboard can do

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** Ctrl+K or Cmd+K, and a visible button, open a list of the destinations, the other themes
and "Sign out". It takes its destinations from the same list as the navigation. It is written here on
the browser's own modal `dialog`, with no dependency.
**Why.** It makes the keyboard enough. A search over reviews would be useful, but the read API has none,
and a box that looks like a search and finds nothing breaks D-058. So it says what it does.
**Cost.** On some browsers Ctrl+K is a shortcut of the browser's own; on a signed-in page it is taken.

### D-150 — Geist Sans and Geist Mono

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** The two bundled fonts are Geist Sans (400, 500, 600) and Geist Mono (400, 500), latin
subset, from `@fontsource`. They replace IBM Plex (D-055).
**Why.** They are drawn as a pair for interfaces and code, and their licence, the SIL Open Font License
1.1, allows bundling, as the Content-Security-Policy requires.

### D-151 — The design system is enforced by a test

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** `tokens.css` is the only file with raw values. `apps/web/tests/styles.test.ts` reads the
style sheets and fails for a colour, size, space, layer, duration or easing written anywhere else, for
an undocumented breakpoint, for a missing rule about reduced motion, transparency or contrast, and for
a pair of colours without enough contrast. The reader of the style sheets is a few lines in the test.
**Why.** A written rule about tokens is followed until someone is in a hurry. The maintainer asked for a
system that must be followed.
**Limits.** It reads declarations, not pictures: it cannot tell that a page is badly laid out. Sizes such
as widths and heights are not checked, and neither are the class names a component uses.

### D-152 — Layout follows the room the content has

**Status: decided on 2026-12-25, confirmed by the maintainer on 2027-01-02.**
**Decision.** Only the sidebar depends on the window's width. Everything else uses container queries. On a
narrow page a table's rows become blocks of labelled lines; the elements carry explicit table roles,
because browsers drop them when the display changes.
**Why.** The same table stands beside a sidebar, under a bar and at 200% zoom. The window's width says
nothing about its room. Scrolling a table sideways hides the columns that matter.

### D-153 — Panels, one shadow and one gradient

**Status: decided on 2026-12-25, at the maintainer's request for more depth and character.**
**Decision.** Tables, figures, findings, the facts of a review and the boxes of the settings stand on
panels: the surface colour inside a hairline with the large radius. Column and fact labels are small
capitals. The command palette casts the only shadow. The front page has the only gradient, a light in
the accent behind its headline, and its three statements are panels with an icon each. A page's
blocks fade in and rise as it arrives. Still none: blurs, images, sample data, decoration that
moves on its own.
**Why.** The first Console design used hairlines alone, and on real data it read as flat: a list and
the page around it had the same weight. A surface says where a list begins and ends without adding
colour. The shadow separates the one thing that floats. The gradient and the icons use only tokens,
so the style-sheet test and the contrast checks still hold.
**Rejected.** A picture of a review on the front page: it would be sample data (D-058).

### D-154 — Room for a reasoning model's thinking on OpenAI and Azure

**Status: decided on 2027-01-02, by the maintainer, after a live review failed.**
**Decision.** For the `openai` and `azure` providers, the output limit sent with a request is the
caller's limit for the answer plus 6,000 tokens (`REASONING_ALLOWANCE_TOKENS`): 8,000 for the
hosted review and 10,000 for one step of the runner's tool loop. Anthropic, Bedrock and
`openai-compatible` are unchanged. The limits on the reply itself (characters accepted,
suggestions kept) and the runner's budget of tokens, which counts what the provider reports, are
unchanged.
**Why.** On the Chat Completions API, `max_completion_tokens` covers a reasoning model's thinking
as well as its answer. A review by `gpt-5` on Azure of a 27-line file thought for about 1,500
tokens, reached the limit of 2,000 and returned an answer cut in the middle, so the review failed
with `invalid-response` and the pull request got no suggestions. The same model asked directly
with more room answered in under 2,000 tokens in all. Nothing in a request says whether a model
reasons, so the room is given to every model of these two providers; a model that does not think
does not use it.
**Cost.** The most output one hosted review can be charged for on these providers rises from 2,000
to 8,000 tokens. The operator still chooses the model, and with it the price.
**Rejected.** Sending `reasoning_effort`: a model that does not reason refuses the request. A
setting for the operator: one more thing to get wrong, for a number that has one sensible value.
Reading the model's name to guess whether it reasons: on Azure the name is a deployment's, chosen
by the customer. A new failure reason for a reply that was cut: the stored reasons are a fixed set
in the schema, and a cut reply is an unusable reply.

### D-155 — PR Buddy reviews its own pull requests with its released Action

**Status: decided on 2027-01-02, on the maintainer's instruction to run the Action on this repository.**
**Decision.** This repository is in runner mode with AI review on (`.github/pr-buddy.json`), and
`.github/workflows/pr-buddy.yml` runs the Action at the commit of a release, by its full SHA. It is
never `uses: ./`. The provider's key and address are secrets of the repository; the address is a
secret only because it names the maintainer's resource. The pin is moved by hand after a release.
**Why.** The synthetic cases and the test repository hold planted defects. Real changes, by real
contributors, are the only place where false alarms, cost and wording show. Using the Action the
way any repository would also tests its documentation.
**Why a released commit.** `uses: ./` would build the Action from the pull request's own files and
run it with the job's token and secrets: a pull request would be executing its code, which runner
mode forbids (R1). A released commit is code that passed review.
**Cost.** A change to the runner is not reviewed by itself, only by the last release. A pull
request from a fork, and one by Dependabot, gets no secret: the rules run and the model is not
asked. The key pays for every review of this repository's own branches.
**Rejected.** The hosted service for this repository: nothing runs it at present. Line comments
(`ai.lineComments`): the summary is enough until the suggestions have been read for a while.

### D-156 — A model's reasoning goes back to it unchanged, and an empty reply is not an answer

**Status: decided on 2027-01-02, after the first evaluation run with a real model.**
**Context.** Two of 35 reviews of that run ended as `invalid-response`. One was reproduced, and
the shape of each reply was looked at, never its text. After five steps with tools, the sixth
reply held no block at all: stop reason `tool_use`, 24 output tokens, nothing to read and
nothing to run. The loop took "no tool request" for the answer, and an empty answer is not JSON.
The first reply of that conversation had held a reasoning block, which the adapter left out when
it sent the conversation back. The second failure did not happen again and is not explained.
**Decision.** Two changes, each enough on its own for the case that was seen.

1. The Anthropic adapter sends a reply's reasoning blocks (`thinking`, `redacted_thinking`) back
   exactly as they came and in their place. They travel with the reply as `AiTurn.replay`, which
   the loop hands back and which only the adapter that made it reads.
2. The loop does not take a reply with neither text nor a tool request for an answer. It makes
   the same request once more (`MAX_EMPTY_TURN_RETRIES`), as one more step inside the same limits.
   A conversation that still ends on such a reply, the closing one included, has failed as
   `invalid-response`.

**Why.** Anthropic's API asks for reasoning blocks to be passed back unchanged with the rest of
the turn. A model that is shown its own turn without them goes on from an incomplete record. And
an empty reply cost a whole review where one more request, of a few dozen tokens, gets an answer.
**What this does not change.** The blocks are held in memory for one conversation, like the rest
of it, and are never logged, stored or published (D-046). Nothing already sent is changed later:
those blocks are only valid in a conversation that is only added to, and the loop was already
that. The limits on steps, tokens and time are the same.
**Cost.** At most one more request in a conversation. A provider's adapter now has a way to carry
something the loop does not understand; it stays out of every type that is stored or published.
**Not done.** Amazon Bedrock's API has the same kind of block, and its adapter still leaves it
out: no Bedrock credential is at hand to try a change against, and a wrong guess would break a
provider that works. The adapter does not read the stop reason, so a reply cut off by the limit
on output still ends as `invalid-response` without saying why.
**Rejected.** Reading an empty reply as "no suggestions": a failure would look like a clean
review. Going straight to the closing request: it ends the model's reading early for a fault
that is not its own.
**Seen on 2027-01-02.** The case that had failed completed four times out of four, and the whole
evaluation set completed with Claude and with `gpt-5`: 329 requests, none empty. In Claude's run
56 replies held reasoning and 64 requests sent it back. The second failure of the first run did
not happen again and is not explained.

### D-157 — Phase 4 starts on the maintainer's instruction, with earlier gates partly open

**Status: decided on 2027-01-02, on the maintainer's instruction to build phase 4.**
**Decision.** Reporting to a service and the usage views are built now. Phase 1's gate is met.
The gates of phases 2, 3a, 3b and 5 are met in part: both shapes of the AI review, re-reviews and
line comments were seen on real pull requests with one model, and the evaluation set was run
with two. What is open is listed in TRACKER.md.
**Why.** D-106 made the dashboard wait until the Action alone had shown useful results. It has
run on real pull requests and on a labelled set, and its usage is the thing the maintainer asked
to see next.
**Cost.** No PR Buddy service is running at present, so a report from a real run to a real
service cannot be seen until one is. The phase's own gate, forged, replayed and cross-tenant
reports, is met by tests against keys made in the test, not by GitHub's.

### D-158 — The identity token is verified by PR Buddy's own code, for one algorithm

**Status: decided on 2027-01-02.**
**Decision.** The service verifies GitHub's identity token with Node's `crypto`: `RS256` only,
against RSA keys read from GitHub's key set at a fixed address. The claims are then checked by a
Zod schema and by the rules of DESIGN-RUNNER.md, section 16.2. No library is added.
**Why.** What is needed is small and fixed: one issuer, one algorithm, one key type. The usual
ways such a check goes wrong are choices it does not have: the token cannot pick the algorithm,
a key cannot come from the token, and the key set's address is not configurable. The project
already signs and verifies by hand where the need is this narrow (webhook signatures, SigV4),
and each dependency of the API is one more thing to trust at every release.
**Cost.** The code must be tested against the known attacks itself: an unsigned token, one signed
with a shared secret, a key name that is not GitHub's, a changed claim, a wrong issuer, audience
or time. A second algorithm or issuer, such as GitHub Enterprise Server's, would need new code.
**Rejected.** A general library for tokens: it would do more than is needed, and its defaults
would have to be narrowed to the same single case.

### D-159 — A report cannot say which repository, pull request or run it is about

**Status: decided on 2027-01-02. It carries out D-103.**
**Decision.** The repository, the pull request's number, the run and its attempt are taken from
the token's claims. The report's schema has no field for any of them. The head and base commit
and everything else come from the report.
**Why.** What separates tenants must come from what GitHub signed. A field that is not there
cannot be trusted by mistake.
**Cost.** The token of a `pull_request` event names the merge commit, not the head, so the
reviewed commit is the run's own statement. A workflow can misstate its own repository's results.
It could do that in its comment too; the dashboard shows such a review as reported by a runner.

### D-160 — Reporting is off until the operator, an owner and the workflow each turn it on

**Status: decided on 2027-01-02.**
**Decision.** The endpoint exists only with `RUNNER_REPORTS=on` and a configured dashboard. An
installation's reports are refused until one of its owners turns reporting on in the dashboard;
that setting is stored per installation, changed only by an owner, under the same checks as an
AI key (D-072, D-075), and audited. The Action reports only when its workflow gives an address.
A repository is known from the `repositories` table, and its stored owner and name must be the
token's.
**Why.** Each party decides for what is theirs: the operator what the service accepts and
stores, the account's owners what enters their history, the repository where its results go.
Without the owners' switch, anyone who can edit a workflow could fill an account's history.
**Cost.** The dashboard can now change two things, not one (D-056). A repository the service
has never received an event for cannot report; installing the app and opening one pull request
is enough. A repository that was renamed reports again after its next event.
**Rejected.** Asking GitHub on every report which installation a repository belongs to: it
would make an unauthenticated request cause a request to GitHub before anything is known about
the sender's right to report.

### D-161 — One report for each attempt of a run

**Status: decided on 2027-01-02.**
**Decision.** A stored report is unique by repository, run and attempt, in the database. A
second one is answered `409` and changes nothing. A token is also refused 15 minutes after it
was issued, whatever its own expiry says.
**Why.** A copied token and report must not be usable again, and a token that is still valid
must not be usable for a second, different report. The run is the natural unit: GitHub numbers
it, and the number is signed.
**Cost.** A report that was stored cannot be corrected. A run that is re-run reports again, as a
new attempt; the history then holds both, as it holds every hosted attempt.

### D-162 — A reported review is stored as a hosted one is, and marked as a runner's

**Status: decided on 2027-01-02. It keeps D-031, D-035 and D-046.**
**Decision.** A report becomes a row of `reviews` with `source = 'runner'`, its findings and
rule executions, and a row of `ai_reviews` when a model was asked. Only the rules' findings are
stored. AI suggestions are counted, never stored. Only a run that reviewed and wrote or needed
no comment reports; one that was gated, superseded or could not write does not.
**Why.** One shape for both sources means one set of queries limited by installation, one
retention and one deletion on uninstall. Suggestion text is not stored in hosted mode, and a
report is not a way around that.
**Cost.** The hosted service also records that it skipped a runner repository's pull request,
so such a push has two rows: the skip and the report. Lists show both.

### D-163 — Reporting never changes a run, and the token goes to one address only

**Status: decided on 2027-01-02.**
**Decision.** The Action reports after the comments are written. One attempt, 10 seconds, no
retry. Any failure is a sentence in the job summary and nothing else. The address must be
`https` with no path, query or credentials. A redirect is refused. Only the status of the answer
is read. The token is registered as a value to mask and is never printed.
**Why.** The review is the product; the report is bookkeeping (D-040, D-034). A token followed
through a redirect would be handed to whoever the redirect names. An error body may say
anything (D-062).
**Cost.** A report lost to a short outage stays lost. The history of a service may have gaps
that the pull requests do not.

### D-164 — Usage is shown in requests and tokens, never in money

**Status: decided on 2027-01-02. It is the next step named in D-124.**
**Decision.** `ai_reviews` stores the number of requests and of requests without a token
count. `GET /api/usage` adds them and the tokens up over 30 days, by day, repository and
model, split by source, for the session's installations only. The dashboard shows those numbers.
**Why.** The service knows what providers reported. It does not know a provider's prices, which
differ by contract and change; an amount would be a guess shown as a fact (D-058). In runner
mode the workflow gives prices and its own comment shows an estimate (D-125).
**Cost.** A reader who wants an amount multiplies by their own prices.

### D-165 — An organisation level above the repository's, and conditions instead of more levels

**Status: proposed on 2027-01-02 with DESIGN-CONTROL.md. Not built. Awaits the maintainer's review, as do D-166 to D-182.**
**Decision.** Settings have two levels: the organisation's and the repository's. The
organisation's never comes from the repository under review, and it applies whenever it exists:
a repository does not opt in. Lists add up, limits and fail policies take the stricter value, a
`locked` setting cannot be changed below, and no setting exceeds a ceiling in code. Paths and
people are conditions inside a level, not levels: a `paths` entry sets what is decided for a
file, a `people` entry what is decided for a review by its author. One pure function combines
them, beside `parseRepositoryConfiguration` (D-110).
**Why.** The proposal had four levels and an `extends` key in the repository's file. A pull
request touches many paths, so a "path level" has no single value for a model or a budget. And
a level that applies only when the level below asks for it cannot lock anything.
**Cost.** An organisation cannot exempt one repository by leaving a key out; it names the
repository in its own settings.

### D-166 — In runner mode the organisation level is an input of the Action

**Status: proposed on 2027-01-02. Answers open question 1 of DESIGN-CONTROL.md.**
**Decision.** The Action takes the organisation's settings as JSON text in an input, at most
64 KB. It reads no second repository and asks no service. The organisation keeps the text where
only its owners can change it: its own reusable workflow, or an organisation-level variable.
**Why.** The workflow's token cannot read another private repository. A second token would be a
long-lived secret with read access, and a fork's pull request would not get it. A service in the
path of every review is what runner mode exists to avoid (D-106), and reporting must never
change a run (D-163). GitHub already delivers a reusable workflow and a variable to a run
without a credential.
**Cost.** PR Buddy cannot tell whether the text it was given is the organisation's: it trusts
the workflow, as it does for the model and the key (D-173). 64 KB holds settings, not long
guidance; organisation guidance of any length has to be in each repository or be short.

### D-167 — A person is a GitHub user ID; a login is refused

**Status: proposed on 2027-01-02.**
**Decision.** Wherever settings match a person, they say `id:<number>`. A login there makes the
file invalid. The author of a pull request is taken from GitHub's API with the rest of it
(D-019), and an author whose account is gone matches nobody. A label is kept for display and is
published as escaped text. The dashboard resolves a login when it is typed and stores the ID.
**Why.** A login changes, and one that was given up can be registered by someone else, who
would inherit an owner's rights over a protected path. A file at a commit cannot be rewritten
with the ID, so "resolve once" would mean "resolve at every review". Sessions, operators and
the audit table already use the ID (D-093).
**Cost.** A settings file is harder to read and to write. RUNNER.md must give the command that
looks an ID up.

### D-168 — Guidance is read at the base commit from one folder, and the tools do not return it

**Status: proposed on 2027-01-02. It is the addition D-129 describes, and changes D-129 when built.**
**Decision.** An organisation's guidance is Markdown under `.github/pr-buddy/`, named in
settings, fetched from GitHub at the commit the settings were read at, by its entry in the tree.
A link, another folder, another ending or a never-sent name (D-115) is refused. It is bounded:
8 KB a file, 20 files, 24 KB in a pass. It is placed after the fixed instructions in a labelled
block. The runner's tools do not return that folder. A pull request that changes it is reported
by `sensitive-file-changes`. The fixed instructions stay fixed text. Runner mode only.
**Why.** D-129 named the conditions: the base commit, a fixed list of names, bounds, and a trial
with hostile guidance. The checkout is the head commit, so a model that could read the folder
would meet a rewritten version under the same name as its guidance. GitHub's contents API
follows a link inside a repository, and a settings file must not be able to name a key file as
guidance. The hosted app may read one file (D-028) and must not gain a permission unasked.
**Cost.** Guidance cannot be kept anywhere else in a repository, and not in the hosted service.
Guidance can still leave a model blind to something, in plain words; code cannot tell.
The trial with hostile guidance is part of the phase's gate and has not been made.

### D-169 — A defined reviewer is one more specialist, under every rule a specialist has

**Status: proposed on 2027-01-02.**
**Decision.** Settings may define up to 12 reviewers, each with guidance, globs, a named model,
an effort and a severity ceiling of at most `high`. Each is a pass with its own record of what
it read (D-127), a fixed confidence and no `critical` (D-044). The lead keeps or drops by
identifier, and only what its own record holds is published (D-128). A file counts under its old
path as well as its new one. Verify, a second pass that may only drop, is off by default and
stays in the design only if the evaluation set shows that it earns its cost. Runner mode only
(D-114).
**Why.** Everything that makes a model's finding publishable is code that applies to a pass,
whoever wrote its guidance. A renamed file would otherwise leave the reviewer for its old
folder. The lead already tries to disprove each finding; a second attempt doubles the cost of
the strongest model for a gain nobody has measured.
**Cost.** Passes run in turn (D-127), so many reviewers make a slow review, and the budget
decides how many run. Twelve is a judgement.

### D-170 — `protected-paths` reports who opened the pull request, and says that is all it knows

**Status: proposed on 2027-01-02.**
**Decision.** A deterministic rule reports a changed file under a protected path when the pull
request's author is not among its owners. A renamed file is matched under both paths. Its
wording is "opened by someone who is not listed as an owner", its confidence is below 1, and the
documentation sends people to CODEOWNERS or a ruleset for enforcement. The engine's context
gains the author's ID as an optional field.
**Why.** A finding never claims more than its evidence shows (D-010). The author of a pull
request is not the author of its commits: anyone with push access can add to an owner's open
pull request. Commit authors are free text, and who pushed is known only from an event (D-019).
**Cost.** The rule can be passed by having an owner open the pull request. Counting an owner's
approving review instead would need reviews read and a run on every review; it is left out.

### D-171 — A status says what was checked; rules count, and a model only where asked

**Status: proposed on 2027-01-02. Adds to D-100; does not replace it.**
**Decision.** A status is off unless a level turns it on. An entry of its policy counts rule
findings unless it says `"source": "ai"`. A rule that failed, an AI review that did not finish,
a required reviewer that did not run and files left out for size make the outcome "not
complete", which is never reported as passed and fails only if the policy says so. A "not a
problem" from the pull request's own author does not clear a finding that fails the status, and
such a finding is not dropped after ten small pushes: while one is open, a push is not small.
PR Buddy still does not approve or request changes.
**Why.** D-100 says an unverifiable model is not fit to gate a merge. That holds: text in a pull
request can persuade a model to report nothing, and no filter restores a finding that was never
made. So a model counts only where an organisation asked for it, knowing that it guards against
mistakes and not against intent. D-136 carries suggestions without asking a model, and D-145
lets a member mark their own; either would let an author clear their own failure.
**Cost.** D-136 gains an exception that costs a request per push while a failure is open. An
author cannot dismiss a false positive on their own pull request; someone else must.

### D-172 — In runner mode the status is the job's result; the hosted app writes a check run

**Status: proposed on 2027-01-02.**
**Decision.** In runner mode the job fails when the policy fails. No check run is written and
no permission is added. In hosted mode the app writes a check run at the end of a review, which
needs `checks: write`; the operator adds it on purpose and the service works without it.
**Why.** A check run from a workflow needs a permission a fork's run does not have, can be left
"in progress" by a cancelled run, and can be written by any other workflow with the same token.
A job's result needs nothing new, exists for forks, and is what a workflow required by a ruleset
is judged by. The hosted app has no job, and its check run carries the app's identity.
**Cost.** A job has two states, so "not complete" is a passing job with a stated gap unless the
policy fails it. A failing job now means either that PR Buddy broke or that the policy failed;
the comment and the summary must say which. RUNNER.md says today that findings never fail a job.

### D-173 — In runner mode PR Buddy does not enforce; the documentation says who does

**Status: proposed on 2027-01-02.**
**Decision.** DESIGN-CONTROL.md and RUNNER.md state that a pull request from the repository can
change the workflow that reviews it, that no setting binds someone who does, and that
enforcement is a workflow the organisation requires from outside the repository or the hosted
app. No feature is described as enforced without that sentence.
**Why.** The workflow for a pull request is taken from the pull request. Nothing inside an
Action can change that, and claiming otherwise would be the kind of statement D-107 forbids.
**Cost.** The honest description is less attractive than "locked".

### D-174 — One budget for a review, ceilings in code, and shared budgets only with a service

**Status: proposed on 2027-01-02.**
**Decision.** Everything a review asks a model draws from one budget: specialists, lead,
verify, parts, repeated requests and retries. Settings choose limits below ceilings that are
constants: 200 requests, 4,000,000 tokens, 30 minutes. A request without a usage count is
charged at the most it could have used. A pull request's use for a day is kept in the hidden
line of the comment (D-133). Budgets for a repository's day and an organisation's month exist
only with a service, are not exact in runner mode, and their overrun is stated: the runs in
flight times one review's budget. When the service cannot be asked, the review runs within its
own budget and says the shared one was not checked. A limit never stops the rules (D-109).
**Why.** D-127 made one budget for a review by several passes; every new stage in this design
is another way to spend, and a budget per part or per reviewer would multiply the total by a
number settings choose. Today an unreported request is charged nothing, so a provider that
reports no usage has no token limit. Runs share no state, and reporting must not change a run
(D-163): a shared budget in runner mode can only be approximate, and the design must not accept
a number that nothing enforces.
**Cost.** Asking a service what is left is a new request in a run's path, by the
organisation's choice. The ceilings are judgements made before any large review was measured.

### D-175 — Cost is an estimate from prices the organisation entered, and never by person

**Status: proposed on 2027-01-02. Extends D-125; changes D-164 for installations that enter prices.**
**Decision.** A named model may carry prices for a million input, cached input and output
tokens. Where it does, the job summary and the dashboard show an estimate for each stage,
called an estimate, without a currency. Where it does not, requests and tokens are shown.
Usage is broken down by organisation, repository, reviewer and model, not by person.
**Why.** D-125 and D-164 refuse an amount because the service does not know a price. An
organisation that enters its own removes that objection, on the terms D-125 set for a workflow.
Cost by person would rank people by what their work cost to review, and nothing in the design
needs it.
**Cost.** An estimate still differs from a bill. Prices are kept current by hand.

### D-176 — A model is a name the organisation defines; a run has one provider

**Status: proposed on 2027-01-02.**
**Decision.** The organisation level maps names such as `default` and `strong` to a model of the
provider the workflow configured. Repositories, reviewers and stages use the names. There is
still no default model (D-061): without an organisation level there is one model, the
workflow's. Models of several providers in one run are not part of this design.
**Why.** A repository's file may be public and is changed by many; a deployment's name and a
price belong with whoever holds the key. A second provider in one run means a second key, a
second adapter and a second way for a key to be wrong.
**Cost.** A cheap model from one provider and a strong one from another cannot be combined.

### D-177 — A request may be tried again after a rate limit, inside the budget

**Status: proposed on 2027-01-02. Changes D-048 for runner mode when built.**
**Decision.** In runner mode a request answered with 429 or a 5xx status is sent again at most
twice, after the wait the provider names and at most 30 seconds, and only while the review's
time and request limits allow. Each attempt counts as a request. The hosted reviewer keeps one
request and no retry. Cached input is counted apart from other input, and the adapters read why
a reply ended.
**Why.** D-048 chose no retry for one request on a shared service. A review of a dozen passes
that dies on one rate limit throws away everything before it, and a provider that counts a
request's output cap against its rate limit makes that likely. The error's body is still never
read (D-062); a wait is a header.
**Cost.** A review can take longer. A provider that never recovers costs three requests
instead of one.

### D-178 — Parts share a review's ceiling, and stacking never narrows the rules or the status

**Status: proposed on 2027-01-02.**
**Decision.** A large change may be reviewed in parts by directory; the parts share the one
budget (D-174), and files in no part are listed. Over a file limit no model is asked and the
outcome is "not complete". For a pull request that contains the commits of another open one
into the same base, the AI review may leave those out if PR Buddy's comment on the other names
that head as reviewed. The rules and the status always cover everything a pull request would
merge.
**Why.** The proposal gave each part its own budget and described stacking as a base that is not
the default branch, which GitHub's diff already handles. If the status followed the narrowed
view, a change could sit in a first pull request that is never merged and arrive unexamined on
the second.
**Cost.** A stacked pull request's rule findings repeat those of the one below it.

### D-179 — "Not a problem" is remembered across pull requests only by a service, and no model answers a reply

**Status: proposed on 2027-01-02. Adds to D-144 to D-147.**
**Decision.** A mark on an AI suggestion may hide a matching suggestion in later pull requests
of the same repository for 90 days, 365 at most. The match is reviewer, path and a keyed hash of
the line's text. The store is the service, through reports. It is counted in the comment, listed
in the dashboard with who decided, and removable by an owner. Rule findings are never affected
(D-146). A suggestion that fails the status is remembered only when someone other than the
pull request's author marked it. A model that answers a reply is not built.
**Why.** The comment is the memory of one pull request (D-133); nothing in runner mode outlives
one except a service, and PR Buddy does not write to a repository. Nothing of a reply reaches a
model today (D-146): a reply is text from a person who is not instructing it, a comment would
start a paid request for anyone allowed to comment, and the answer would be a model's free text
published in reply to text that steered it.
**Cost.** Without a service a team marks the same thing in every pull request. A hash of a line
is derived from source; it is keyed and cannot be turned back, and the privacy page must say it
is kept.

### D-180 — A notification's address is a secret, and a card carries counts and a link

**Status: proposed on 2027-01-02. Replaces phase 6 of DESIGN-RUNNER.md, section 17.**
**Decision.** Settings name targets and events, never an address. In runner mode the workflow
passes each address as an input; in hosted mode an owner stores it encrypted (D-073), only for
hosts on a fixed list for each kind of target, and the organisation's own webhook is offered in
runner mode only. Requests are `https`, follow no redirect, and only their status is read. A
card holds the repository, the pull request's number and link, the outcome, the failing entry
and counts. It is sent once for a head commit, after the comment, and never again.
**Why.** An incoming webhook's address is its credential. A service that calls an address a
customer typed can be pointed at anything (D-074). A title, a file name or a finding's text in
a chat system is content stored outside GitHub, which PR Buddy does not do anywhere (D-031,
D-046). An Action cannot read a secret by its name, only what the workflow passes.
**Cost.** A card says less than people may want; they follow the link. Hosted mode supports two
kinds of target.

### D-181 — The dashboard edits organisation settings; it does not score, and re-runs only its own reviews

**Status: proposed on 2027-01-02. A third write, after D-075 and D-160.**
**Decision.** An owner edits the organisation's settings in the dashboard, behind the checks of
every write (D-072, D-075), with an audit row holding who, when, before and after. For a key or
an address the row says that it changed and never a value. Who changed which setting and when is
kept as audit rows are today, also after uninstalling (D-079); the before and after values are kept
365 days and deleted with the installation (D-069). The dashboard queues a hosted review again; it cannot start a
workflow. Private evaluation sets are scored in the organisation's own CI.
**Why.** Settings are an organisation's own text, not a pull request's content, so D-031 does
not forbid storing them; a key's value is another matter (D-073). Starting a workflow needs a
permission the app must not gain unasked (D-132). Scoring needs a checkout, tools and the
organisation's key spent on the service's initiative, none of which the service has (D-058,
D-114).
**Cost.** After an uninstall the log says that a setting was changed and by whom, not what it
was changed to.

### D-182 — New settings join the one file, and a newer file keeps its mode

**Status: proposed on 2027-01-02.**
**Decision.** The new sections are added to `.github/pr-buddy.json`; a file that uses one says
`"version": 2`. From this version on, `version` and `review.mode` are read first and on their
own: a file from a newer version than the reader keeps its mode and loses everything else.
**Why.** An unknown section makes a file invalid to older code, and invalid means hosted mode
(D-110). With an old service and a new Action, both review: the two reviewers D-105 forbids.
That already exists for the sections `v0.5.0` added and cannot be fixed in released code. Read
first, the mode survives the next change of format. A second file would avoid it for old
versions too, but the hosted app may read one file (D-028).
**Cost.** The hazard stays for services older than this change. The upgrade notes must say:
upgrade both, then change the file.

### D-183 — Usage counts the reviews in which a model was asked, and never fills a gap

**Status: decided on 2027-01-02, while building the usage views. It details D-164. The numbers
D-165 to D-182 belong to the proposals of DESIGN-CONTROL.md.**
**Decision.** A row of `ai_reviews` counts as an AI review when at least one request was made, or
when the number was not recorded and the review was not skipped. A review that sent nothing, or
whose key could not be used, is left out. A number that no review recorded is `null` in the answer
and words on the page; beside a sum stands the number of reviews it does not cover. The lists by
repository and by model hold 50 rows, those with the most tokens first. A sum of tokens is held to
the largest whole number JavaScript can represent exactly.
**Why.** The operator's page counts outcomes; this one counts use, and a review that asked nothing
used nothing. Reviews stored before the numbers were recorded are not free, so they may not look it.
A runner may report any token count, and one absurd report must not make the page unreadable.
**Cost.** The number of AI reviews here can be lower than in the history. For up to 30 days after an
upgrade some figures are incomplete, and say so. A false count from a runner still distorts its own
account's figures; they are shown apart from the service's own.

## 3. Glossary

| Term       | Meaning                                                                                 |
| ---------- | --------------------------------------------------------------------------------------- |
| Context    | The validated description of one pull request given to the engine                       |
| Rule       | A deterministic check with an ID, version, default severity and options schema          |
| Draft      | What a rule returns, before the engine validates and stamps it                          |
| Finding    | A validated, stamped result reported to the caller                                      |
| Evidence   | The facts a finding is based on, as label and value pairs                               |
| Diagnostic | A note that the engine rejected or corrected something a rule returned                  |
| New side   | The lines of a file as they are after the change; the only lines a finding may point at |
| Hunk       | One contiguous block of changes in a patch, introduced by an `@@` header                |

## 4. Open questions

| #   | Question                                                                                         | Needed by                    |
| --- | ------------------------------------------------------------------------------------------------ | ---------------------------- |
| Q1  | Answered by D-029: neither; SQL is hand-written                                                  | —                            |
| Q2  | Answered by D-018 and D-066: an in-process queue, with requests stored so they survive a restart | —                            |
| Q3  | Should findings also be allowed on removed lines (the old side)?                                 | M2                           |
| Q4  | Which static-analysis and secret-scanning tools to integrate rather than re-implement?           | M3                           |
| Q5  | Should third-party rules run in a worker thread with a hard time limit?                          | When third-party rules exist |

## 5. Lessons learned

Add an entry whenever something surprising costs time.

| Date       | Lesson                                                                                                                                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-10-10 | The project folder is inside OneDrive. Keep `node_modules` out of it (it lives in a Docker volume) so OneDrive does not try to sync tens of thousands of files.                                                                     |
| 2026-10-10 | A well-known library is not automatically safe on hostile input. Measure the worst case of anything that touches pull request content before depending on it (see D-011).                                                           |
| 2026-10-10 | typescript-eslint supports TypeScript below 6.1, so the project uses TypeScript 6 even though 7 is released. Check that peer range before upgrading TypeScript.                                                                     |
| 2026-10-10 | Two Compose files with the same project name share containers and volumes. The example production stack took over the development database's container until it was given a name of its own. Name every Compose project explicitly. |
| 2026-10-10 | `docker compose up` does not rebuild an image. A restart after a merge ran the old code until `--build` was passed.                                                                                                                 |
