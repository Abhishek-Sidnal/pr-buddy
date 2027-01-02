# PR Buddy — Architecture

This document describes how the system is divided and which part may depend on which. Detailed
behaviour is in [DESIGN.md](DESIGN.md) (review engine), [DESIGN-GITHUB.md](DESIGN-GITHUB.md)
(GitHub App), [DESIGN-STORAGE.md](DESIGN-STORAGE.md) (database) and [DESIGN-AI.md](DESIGN-AI.md)
(AI reviewer).

## 1. System

```
GitHub pull request event
        │
        ▼
Webhook endpoint ── verify signature, drop repeats, filter events        apps/api
        │
        ▼
Review queue ── one review at a time per pull request                    apps/api
        │
        ▼
Review service ── fetch pull request, files and configuration            apps/api
        │              through the GitHub client                         packages/github-client
        ▼
Review engine ── validate input → run rules → validate findings          packages/review-engine
        │
        ▼
AI reviewer ── optional: prompt → provider → verify suggestions           packages/ai-reviewer
        │              only with a provider and the repository's consent
        ▼
Summary comment ── rendered and published by the GitHub client           packages/github-client
```

A second path serves people: sign-in with GitHub, then a read-only API and the dashboard
(`apps/web`), all from the same origin. It exists only when it is configured;
see [DESIGN-DASHBOARD.md](DESIGN-DASHBOARD.md).

Planned and not in the repository: a real AI provider. The AI reviewer is built and inert until
one is added.

## 2. Repository layout

```
pr-buddy/
├── apps/
│   ├── api/                  HTTP service: webhooks, reviews, sign-in, read API
│   ├── runner/               PR Buddy as a GitHub Action
│   ├── evaluation/           Labelled pull requests and a scorer; for contributors, in no image
│   └── web/                  The dashboard: a React application the API serves (src: app, shell, pages, components)
├── packages/
│   ├── review-engine/        Deterministic review engine
│   ├── ai-reviewer/          Optional AI review: prompt, provider interface, output checks
│   └── github-client/        Everything that knows GitHub's formats and API
├── examples/                 Example configuration
├── docs/                     Product, architecture, design, security, tracker, decisions
├── docker/                   Development image and the API's production image
├── deploy/                   Example production stack: Caddy, the API, PostgreSQL; backup and watch scripts
├── .github/                  CI workflow, issue and pull request templates
├── compose.yaml              Development container and the API service
├── eslint.config.js          Lint rules for the whole repository
├── tsconfig.base.json        Compiler settings shared by every package
└── package.json              npm workspaces root and repository scripts
```

## 3. Package dependencies

```
apps/evaluation ──► apps/runner ─┐
                    apps/api ────┼──► packages/github-client ──► packages/review-engine
                                 │                                        ▲
                                 └──► packages/ai-reviewer ───────────────┘
```

Dependencies point one way. The engine knows nothing about GitHub, HTTP or AI; the GitHub client
knows nothing about Express; the AI reviewer knows nothing about GitHub; only the API knows how
they are combined. The evaluation also uses the engine and the AI reviewer directly; nothing uses it.

Packages import each other's compiled output, so `npm run build` runs before lint, type-check and
tests. The workspaces are listed in dependency order in the root `package.json`.

## 4. Review engine modules

```
packages/review-engine/src/
├── index.ts          Public API. The only file other packages import.
├── limits.ts         Every size and time limit, in one place
├── errors.ts         Error classes thrown across the public API
├── context/          Review input: schema, types, safe-path validation
├── config/           Engine configuration: schema and resolution against the registry
├── diff/             Unified-diff patch parser
├── findings/         Finding schema, severity, location validation, ordering
├── rules/            Rule contract, registry and the built-in rules
├── engine/           Orchestration: runs rules and assembles the result
└── utils/            Small pure helpers shared by the modules above
```

| Module     | Responsibility                                          | May import from                                    |
| ---------- | ------------------------------------------------------- | -------------------------------------------------- |
| `utils`    | Generic helpers: globs, freezing, timeouts, text        | `limits`                                           |
| `context`  | Define and validate review input; added lines of a file | `diff`, `utils`, `limits`, `errors`                |
| `diff`     | Turn a patch string into hunks and line numbers         | —                                                  |
| `findings` | Define findings; validate their locations; order them   | `context`, `diff`, `utils`, `limits`               |
| `rules`    | Rule contract, registry, built-in rules                 | `context`, `findings`, `utils`, `limits`, `errors` |
| `config`   | Validate configuration and resolve it per rule          | `rules`, `findings`, `utils`, `errors`             |
| `engine`   | Run the pipeline                                        | all of the above                                   |

The pipeline: validate input → freeze it → run each rule in isolation with a time limit →
validate each finding → verify each location against the diff → deduplicate and order.

## 5. GitHub client modules

```
packages/github-client/src/
├── index.ts          Public API
├── webhook/          Signature verification; pull request event parsing
├── api/              RepositoryClient interface; its Octokit implementation; retry; dependency review; code scanning;
│                     runner mode's line comments
├── mapping/          GitHub pull request data → review engine input
├── output/           Summary and line comments as safe Markdown; publishing and reconciling
└── oauth/            Sign-in: code exchange, identity and accessible installations
```

`RepositoryClient` is the boundary. It lists the six GitHub operations PR Buddy needs. The API
depends on that interface and never on Octokit.

## 5A. AI reviewer modules

```
packages/ai-reviewer/src/
├── index.ts              Public API
├── limits.ts             Size, count and time limits
├── provider.ts           AiProvider interface; checks on a provider's name and answer
├── settings.ts           The `ai` section of a repository's configuration
├── ai-reviewer.ts        Orchestration: select, ask once with a time limit, verify, filter
├── tool-reviewer.ts      Runner mode: one reviewer with tools, and the filter on its answer
├── deep-reviewer.ts      Runner mode: specialists, then a lead, within one budget
├── tool-loop.ts          Runner mode: one bounded conversation with tools
├── scripted-provider.ts  A provider that answers from a script, for tests
├── providers/            Bedrock, Anthropic and Chat Completions adapters; settings; signing
├── prompt/               File selection and budgets; the fixed instructions of every reviewer
└── output/               Reply parsing; suggestions → verified findings; the lead's decisions
```

`AiProvider` is the boundary: the reviewer never knows which service answers. `providers/` holds
one adapter per service, each a single file over `fetch`, and the request signing Bedrock needs.
that calls a real service exists yet.

## 6. API modules

```
apps/api/src/
├── main.ts           Entry point: environment, wiring, listen, graceful shutdown
├── cli/              `register-app`: a second entry point, which registers a GitHub App
├── app.ts            Express application: headers, rate limit, routes, error handling
├── logger.ts         Structured logging with redaction
├── config/           Environment variables, validated at start-up
├── database/         Connection pool, transactions, migration runner
└── modules/
    ├── github/       Webhook endpoint; delivery store; clean-up when an installation changes
    ├── reviews/      Review queue; review service; review store; pending reviews; retention
    ├── auth/         Sign-in with GitHub; session store and cookie
    ├── ai-keys/      An installation's own AI key: encryption, store, routes
    ├── runner-reports/  Reports of runs in runner mode: GitHub's identity token, store, routes
    ├── history/      Read API over stored reviews and AI usage, limited to the session
    ├── operator/     Figures across every installation, for the operator only
    ├── app-registration/  The manifest, the two pages and the environment file of `register-app`
    └── web/          Serves the built dashboard with its security headers
apps/api/migrations/  SQL files that create and upgrade the schema
```

`main.ts` is the only file of the service that reads the environment or creates real clients
(`cli/register-app.ts` is a separate command, not part of the service). Everything else
receives its dependencies as arguments, which is what makes it testable.

## 7. Architectural rules

These hold for every change. Several are enforced by ESLint or the compiler.

1. **The engine is pure.** No file system, network, process or environment access in
   `packages/review-engine/src`. ESLint blocks the relevant Node.js modules.
2. **No reviewed code is executed.** No `eval`, `new Function`, `vm` or dynamic `import()`, and
   nothing from a pull request is checked out, installed or run.
3. **Everything crossing a boundary is validated.** Engine input, configuration, webhook bodies
   and environment variables are parsed with Zod before use.
4. **Schemas are the source of truth.** Types are inferred from Zod schemas, never written twice.
5. **GitHub stays in one package.** Only `github-client` imports Octokit or knows GitHub's
   payload and Markdown formats.
6. **A webhook is a trigger, not data.** What is reviewed is fetched from the API.
7. **Dependencies are passed in.** Modules receive clients, stores and loggers as arguments.
8. **Limits live in one place per package.** No magic numbers for sizes or timeouts.
9. **One public entry point per package.** Consumers import from the package root only.

## 8. Extension points

| To add                  | Do this                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A built-in rule         | Create `rules/<name>.rule.ts` with `defineRule`, add it to `rules/builtin.ts`, add tests, document it in [RULES.md](RULES.md) |
| A custom rule           | Call `defineRule` in your own code and `register` it on a `RuleRegistry` passed to `createReviewEngine`                       |
| Another storage backend | Implement the `DeliveryStore` and `ReviewStore` interfaces                                                                    |
| Another platform        | Add a client package that produces a `ReviewContext` and publishes a `ReviewResult`                                           |
| An AI provider          | Implement `AiProvider` and pass `createAiReviewer({ provider })` to the review service; see [DESIGN-AI.md](DESIGN-AI.md)      |

## 9. Technology choices

| Concern                 | Choice                                                | Reason                                                           |
| ----------------------- | ----------------------------------------------------- | ---------------------------------------------------------------- |
| Language                | TypeScript, strict                                    | One language across engine, API and dashboard                    |
| Modules                 | ES modules, Node.js 22+                               | Current Node.js standard                                         |
| Validation              | Zod                                                   | Runtime validation and static types from one definition          |
| Glob matching           | Own matcher in `utils/glob.ts`                        | Bounded cost on hostile input; see D-011 in [BRAIN.md](BRAIN.md) |
| HTTP                    | Express 5                                             | Small, widely understood, async error handling built in          |
| GitHub API              | Octokit with GitHub App authentication                | Official client; issues and refreshes installation tokens        |
| Storage                 | PostgreSQL through `pg`, plain SQL migrations         | Few statements; easiest to audit. See D-029                      |
| Logging                 | pino                                                  | Structured JSON with redaction                                   |
| Tests                   | Vitest, Supertest                                     | Fast, native TypeScript and ESM; HTTP tests without a network    |
| Lint and format         | ESLint (typescript-eslint, type-checked) and Prettier | Standard tooling                                                 |
| Monorepo                | npm workspaces                                        | No extra tool to install                                         |
| Development environment | Docker Compose                                        | The same Node.js version for every contributor                   |

The reasoning behind each decision is recorded in [BRAIN.md](BRAIN.md).

## 10. Runner mode

`apps/runner` is PR Buddy as a GitHub Action ([DESIGN-RUNNER.md](DESIGN-RUNNER.md)). It runs
the same `review-engine` and publishes through `github-client`, in a repository's own CI.

```
apps/runner/src/
├── main.ts          Entry point: the environment, the workflow's token, the job summary, exit
├── environment.ts   What is taken from the workflow: token, repository, which pull request
├── run.ts           Mode, gates, rules, the AI step, the summary comment
├── dependency-step.ts  Asks GitHub for advisories about new dependency versions; never fails
├── code-scanning-step.ts  Asks GitHub for code scanning alerts, if switched on; never fails
├── request-failure.ts  The name and status of a failed request, for both
├── ai-step.ts       Phase 2: the gates before a model is asked; the review with tools
├── gates.ts         Closed, draft, same commit; how much a push changed
├── review-shape.ts  Phase 3a: one reviewer, or specialists and a lead
├── deep-review-text.ts  What the comment and the job summary say about specialists and a lead
├── markers.ts       The hidden line that names the reviewed commit
├── earlier/         Phase 3b: what became of the AI suggestions of an earlier review
│   ├── earlier-finding.ts  Its schema, strict because the comment can be edited; its fingerprint
│   ├── earlier-state.ts    The hidden line in the comment: written, and read back as untrusted
│   ├── track-findings.ts   Where a line is in the head commit, as far as a diff proves it
│   ├── reconcile.ts        Still open, no longer reported or withdrawn; what to look at again
│   └── earlier-text.ts     Notes for the comment and the job summary
├── line-comments/   Phase 5: AI suggestions as comments on lines, if the repository asks
│   ├── line-comment-body.ts   The text and marker of a comment; which comments are the runner's
│   ├── plan-line-comments.ts  What to post, keep, reuse, delete or mark as closed; pure
│   ├── line-comment-step.ts   Asks GitHub, within limits; never fails the review
│   └── line-comment-text.ts   Counts for the job summary
├── feedback/        "Not a problem": what people replied to AI line comments
│   ├── dismissal-phrase.ts    The one phrase, and whether a reply is it
│   ├── read-feedback.ts       Whose reply counts; asks GitHub once, within limits; never fails the review
│   └── feedback-text.ts       Notes for the comment and the job summary
├── report/          Phase 4: telling a PR Buddy service about the review, if the workflow names one
│   ├── review-and-report.ts   One whole run: the review first, then the report about it
│   ├── report-step.ts         Whether to report, and what came of it; never fails the run
│   ├── build-report.ts        The report, field by field, valid by the schema the service uses
│   ├── identity-token.ts      Asks GitHub for the token that says which run this is
│   ├── send-report.ts         One request; reads the answer's status and nothing else
│   ├── with-time-limit.ts     The time limit of both requests
│   └── report-text.ts         The sentence for the job summary, the words for the printed line
├── result-line.ts   The one line a run prints
├── http-status.ts   Reads the status of a GitHub error
├── job-summary.ts   What a run did, for the job's page
├── limits.ts        Named sizes and thresholds
└── tools/           Phase 2: what a model may read of the checkout
    ├── checkout.ts        Opens the checkout at the head commit; checks every path
    ├── read-file.ts       `read_file`
    ├── search.ts          `search`, a literal text
    ├── list-files.ts      `list_files`
    ├── read-record.ts     Which lines were returned to the model
    ├── tool-context.ts    The budget for tool output; what the tools share
    ├── checkout-tools.ts  The three tools as one set
    └── pass-tools.ts      The same tools for each pass, with a record of its own
action.yml           The Action's definition, at the repository's root
Dockerfile           Its image, at the root because GitHub builds it with that folder as context
```

It depends on `review-engine`, `github-client` and `ai-reviewer`, and on nothing in `apps/api`:
it needs no service. Both sides read the repository's configuration through
`parseRepositoryConfiguration` in `ai-reviewer`, so they cannot disagree about who reviews
(D-110). `apps/api` knows about runner mode only in that it skips a repository that selects it.

`ai-step.ts` decides whether a model is asked and gives it the tools. They are the only code in PR Buddy
that reads a file system on behalf of a model, and they live here and not in a package, so that
the hosted service cannot reach them (D-114). `ai-reviewer` holds the shape of a tool (`AiTool`)
and the one policy for what never reaches a model (`isNeverSentPath`, D-115). It also holds the
conversation itself, `runToolLoop` and each adapter's `converse`, and the review by specialists and
a lead, `reviewWithSpecialists`, and the look at earlier findings, `recheckFindings`. They know no file system and
are given their tools by the caller. The hosted reviewer calls neither.

## 11. Evaluation

`apps/evaluation` measures PR Buddy's reviews on a labelled set of small pull requests
([EVALUATION.md](EVALUATION.md)). It is a tool for contributors and is in no image.

```
apps/evaluation/
├── cases/           The set. Data: never executed, compiled, linted or formatted
├── baseline/        The recorded score of the rules, compared in the normal test run
└── src/
    ├── main.ts                Entry point; the only file that reads the environment
    ├── command.ts             Arguments, output, exit code
    ├── environment.ts         The provider for a run that asks a model; refuses CI
    ├── case.schema.ts         A case and its labels
    ├── load-cases.ts          Reads and checks the set; makes up its fake credentials
    ├── parse-diff.ts          `git diff` output → the engine's changed files
    ├── evaluate-rules.ts      Runs the engine on every case
    ├── evaluate-ai.ts         Runs the engine and the runner's AI step on every case
    ├── score.ts               Matches reports with labels by place; adds up
    ├── scorecard.schema.ts    The JSON document
    ├── render-scorecard.ts    The Markdown table
    ├── compare-scorecards.ts  What got worse or better than the baseline
    └── limits.ts              The line tolerance
```

It sits at the top of the dependency graph: it imports the engine, the AI reviewer and, from
the runner's root, `runAiStep`. **Nothing may import it,** and nothing but it may import the
runner (D-122).
