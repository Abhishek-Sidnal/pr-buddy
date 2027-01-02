# Design: a review the organisation controls

How PR Buddy lets an organisation decide what its reviews look for, who runs them, what they cost
and when they fail. Today a repository can configure the rules, choose who reviews, and switch
the AI review on or off. It cannot say what the AI review looks for, and nothing is set once for
an organisation.

**Status: proposed, nothing built.** The first version of this document was checked against the
code and the earlier decisions on 2027-01-02, and corrected; section 22 lists what changed and
why. Decisions are D-165 to D-182 in [BRAIN.md](BRAIN.md), all proposed and awaiting the
maintainer's review. Threats and controls are OC1 to OC25 in [SECURITY.md](SECURITY.md),
section 6H. Phases and gates are in [TRACKER.md](TRACKER.md).

## 1. The problem

A repository's whole say over the AI review today is two switches in `.github/pr-buddy.json`:
`ai.enabled` and `ai.lineComments`. The same file also configures the rules, the mode, the
dependency check and code scanning. Everything else is fixed in code. Each row was checked:

| Fixed today                   | Where                                                                                                                                                                      | What an organisation cannot do                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| The AI settings               | `aiSettingsSchema` in `packages/ai-reviewer/src/settings.ts`: `enabled`, `lineComments`                                                                                    | Anything beyond on and off                                       |
| The prompts                   | Five constants in `packages/ai-reviewer/src/prompt/`: `SYSTEM_PROMPT`, `TOOL_SYSTEM_PROMPT`, `SPECIALIST_SYSTEM_PROMPTS`, `LEAD_SYSTEM_PROMPT`, `RECHECK_SYSTEM_PROMPT`    | Say what matters in its code                                     |
| Two specialists               | `SPECIALISTS = ["defects", "security"]` in `prompt/build-tool-prompt.ts`                                                                                                   | Add a reviewer for its own kind of risk                          |
| One model for every pass      | The Action's `ai-model` input; `AI_MODEL` in the hosted service                                                                                                            | Use a cheap model for most passes                                |
| The budget of a larger review | `MAX_DEEP_REVIEW_REQUESTS` 40, `MAX_DEEP_REVIEW_TOKENS` 800,000, `DEEP_REVIEW_TIMEOUT_MS` 6 minutes, in `packages/ai-reviewer/src/limits.ts`; shared by `review-budget.ts` | Review a large change in full                                    |
| The budget of a smaller one   | `MAX_TOOL_STEPS` 20 and a closing request, `MAX_TOOL_LOOP_TOKENS` 400,000, 4 minutes, in the same file                                                                     | The same                                                         |
| No status                     | Comments only (D-100). The Action's job fails only when PR Buddy itself fails                                                                                              | Stop a merge on a serious finding                                |
| Settings per repository only  | `CONFIGURATION_PATH` in `packages/ai-reviewer/src/repository-configuration.ts`, read at the base commit (D-020)                                                            | Set once for all repositories; treat paths or people differently |
| No notifications              | None. The scripts in `deploy/` alert an operator about the service, not anyone about a review                                                                              | Tell a channel or a person                                       |

Two things the first version did not say. The token limits count only what a provider reports:
a reply without a usage count adds nothing to them (`review-budget.ts`), so requests and time
are the only limits that always hold. And the hosted reviewer is a different thing from the
runner's: one request, no tools, no retry, no line comments (D-045, D-048, D-114). Most of this
design can only exist in runner mode (section 2.1).

An organisation with several repositories and its own rules, such as tenant isolation in a
multi-tenant service, a frozen UI component kit only its owner may change, a register of AI
features that must stay in step with the code, or money calculations that must be exact, gets
the same generic review as any other. It cannot describe those rules to PR Buddy, so it builds its
own reviewer instead.

## 2. Goals and non-goals

Goals:

1. An organisation can describe its review **in settings only**: no fork, no code of its own.
2. Settings at two levels, the organisation and the repository, with conditions on files and on
   the author. A lower level can tighten what a higher one set; it loosens only what the higher
   level allows.
3. Reviewers defined in settings, each with its guidance, files, model and limits.
4. A pass or fail status with a policy the organisation writes.
5. Large and stacked pull requests reviewed in full, or openly marked as not reviewed.
6. Cost bounded during a review and reported after it.
7. What an organisation sets in the hosted service is visible and editable in the dashboard, with
   an audit log.

Non-goals:

- Running code from the repository, or letting settings run code. Settings are data.
- Approving, requesting changes or merging. PR Buddy still does none of them (D-100).
- Enforcing anything by itself in runner mode. Section 3.1 says why, and what does enforce.
- A settings language. Settings stay JSON validated by Zod; conditions are globs and lists.
- Replacing a secret scanner, a test run, CODEOWNERS or a person's review.

### 2.1 What each mode gets

| Part                                    | Runner mode                                   | Hosted mode                                             |
| --------------------------------------- | --------------------------------------------- | ------------------------------------------------------- |
| Organisation level                      | An input of the Action (D-166)                | The service's database                                  |
| Rule settings, protected paths          | Yes                                           | Yes                                                     |
| Status                                  | The job's own result (D-172)                  | A check run, with a permission added on purpose         |
| Guidance files                          | Yes, fetched at the base commit               | No: the app may read one file only (D-028)              |
| Defined reviewers, verify, parts        | Yes                                           | No: the hosted reviewer has no tools (D-114)            |
| Named models                            | Yes, for one provider in a run                | No: one model for an installation (D-071)               |
| Budget for a review, for a pull request | Yes                                           | Not needed: one request for a review (D-048)            |
| Budgets for a day or a month            | Only with a service, and not exact            | Yes                                                     |
| "Not a problem" across pull requests    | Only with a service                           | No: hosted suggestions have no line to reply on (D-045) |
| Notifications                           | Yes, addresses passed by the workflow         | Yes, to fixed hosts only                                |
| Settings editor, audit log              | No: the settings are the organisation's files | Yes                                                     |

## 3. Trust boundaries

This design adds a new kind of input: **text an organisation writes for a model to read as its
guidance.** Today every instruction to a model is fixed text (D-129) and everything from a pull
request is data (D-043). The new input sits between the two.

```
 trusted, fixed in code        trusted by the organisation         untrusted
 ──────────────────────        ───────────────────────────         ─────────
 PR Buddy's own prompts        organisation settings               the diff, file contents
 schemas, limits, gates        repository settings at BASE commit  PR title, body, comments
 the filter on output          guidance files at BASE commit       branch names, commit text
 the ceilings of every limit                                       anything read by the tools
                                                                   replies to comments
```

Rules:

- **Repository settings and guidance files are read at the pull request's base commit**, never
  the head, and through GitHub's API, never from the checkout: the checkout is the head commit
  (D-112). This extends D-020.
- **The organisation level never comes from the repository under review.** In hosted mode it is
  stored by the service. In runner mode it is an input of the Action (section 4.1).
- Guidance is placed in the prompt after PR Buddy's fixed instructions, in a block labelled with
  its source. It can add things to look for and describe the code. It cannot change the output
  schema, the filter, the gates, the budget, the ceilings or the publishing rules: those are
  code, not prompt (DESIGN-RUNNER.md, section 10).
- A settings file that is invalid in any part is not used (today's rule, D-110). The organisation
  level then applies on its own, and the comment says why the repository file was ignored.
- A rule that failed, a review that did not finish and a file that was not looked at are never
  reported as a pass (section 9).

### 3.1 In runner mode, GitHub enforces and PR Buddy does not

A workflow for a pull request is taken from the pull request itself. A contributor who can push
a branch to the repository can change the workflow that reviews their own change: leave out the
organisation's settings, name another model, remove the Action, or make the job pass. Nothing
inside the Action can prevent that, and a check named "PR Buddy" written with the workflow's
token can be written by any other workflow too.

So in runner mode every setting in this document, `locked` ones included, binds people who do
not change the workflow. Against someone who does, two things enforce:

- **A workflow the organisation requires from outside the repository.** GitHub's rulesets can
  require that a workflow from a named repository and ref passes before merging. That workflow
  is not taken from the pull request. Whether an organisation's plan has this is GitHub's matter.
- **The hosted app.** Its settings are in the service and its check run is written by the app's
  own identity, which a required check can name as its source.

The rules `sensitive-file-changes` and `workflow-risks` already report a change under
`.github/workflows/`; that is a finding, not a barrier. RUNNER.md must say all of this where it
describes the status (D-173).

### 3.2 The base commit is only as trusted as its branch

A pull request's base can be any branch. Someone with push access can create a branch, put a
weaker `.github/pr-buddy.json` on it, and open a pull request into that branch: the base commit
is then theirs. Today that switches rules off for a change nobody merges to the main branch
without a second pull request, which is reviewed by the main branch's file. With a status it
matters more, so:

- The organisation level is unaffected: it is not in the repository.
- The organisation may set `settingsFrom: "default-branch"`. Repository settings and guidance
  are then read at the tip of the default branch for every pull request. The default is
  `"base"`, which is today's behaviour.
- The "settings used" block (section 4.3) names the commit the settings were read at.

## 4. Two levels and two conditions

The first version had four levels: organisation, repository, path, person. A path and a person
are not levels. A pull request touches many paths and has one author, so "the path level" has no
single value for anything that is decided once for a review, such as a model or a budget. They
are conditions inside a level.

| What           | Where it lives (runner)                    | Where it lives (hosted) | Who changes it                          |
| -------------- | ------------------------------------------ | ----------------------- | --------------------------------------- |
| Organisation   | The Action's input `organisation-settings` | The service's database  | Organisation owners                     |
| Repository     | `.github/pr-buddy.json`                    | The same file           | Anyone who can merge to the branch read |
| `paths` entry  | A section of either level                  | The same                | As the level it is in                   |
| `people` entry | A section of either level                  | The same                | As the level it is in                   |

A `paths` entry can set only what is decided for a file: `protected`, extra guidance for the
reviewers that look at those files, and a severity floor for findings there. A `people` entry
matches the pull request's author and can set what is decided for a review: stricter limits,
`verify`, and where that person is notified.

### 4.1 Where the organisation level comes from in runner mode

It is JSON text in the Action's input `organisation-settings`, at most 64 KB. PR Buddy reads no
second repository and asks no service for it (D-166). The workflow's own token cannot read
another private repository, a second token would be a long-lived secret that a fork's pull
request does not get, and a service in the path of every review is what runner mode exists to
avoid (D-106).

The organisation decides where the text is kept. Two places only its owners control:

- its own reusable workflow, which calls the Action with the settings written in it, and which
  repositories call or a ruleset requires (section 3.1);
- an organisation-level Actions variable, passed by each repository's workflow.

Without the input there is no organisation level, and a repository's file means what it means
today. There is no `extends` key: in the first version a repository took part in the
organisation's settings only if its own file said so, which would have let any repository leave
out what the organisation locked.

### 4.2 How the levels combine

Order: organisation, then repository. Conditions are applied after both. For each setting:

- **Lists of reviewers, guidance and rules add up.** A repository adds reviewers to the
  organisation's; it can switch one off only if the organisation did not mark it `required`.
- **Limits take the stricter value** unless the organisation marked the setting `overridable`.
  No setting at any level exceeds the ceilings in code (section 16).
- **Severity floors and fail policies take the stricter value.** A repository cannot make a
  failing review pass.
- **A setting the organisation marks `locked` cannot be changed below it.**
- **A `people` entry can loosen only at the organisation level**, and never a locked setting.
  In a repository's file it can only tighten. The common case for loosening is a bot's pull
  requests, which an organisation may want reviewed by the rules alone.

The combination is one pure function with a test for every rule above. It lives beside
`parseRepositoryConfiguration`, which both modes already call (D-110).

### 4.3 People are numbers, and the settings used are shown

A person is named by **GitHub user ID**, written `id:12345678`. A login is not accepted anywhere
a person is matched: the file is refused as invalid (D-167). The first version resolved a login
"once", but a file at a commit cannot be written back, so it would be resolved at every review,
and a login that its holder gave up can be taken by someone else, who would then own a protected
path. RUNNER.md gives the one command that looks up an ID. In the dashboard a login is resolved
when it is typed, and the ID is what is stored.

The author's ID comes from GitHub's API with the rest of the pull request, not from the event
(D-019). `PullRequestSnapshot.authorId` already holds it; the review engine's context does not
yet, and gains it as an optional field. An author whose account is gone matches nobody.

The effective settings of a review are computed once and shown in the job summary as a short
"settings used" block: the commit the repository file was read at, whether an organisation level
was given, which guidance files were read, which reviewers ran and which did not, and which
limits applied and where each came from. In hosted mode the stored review keeps the sources and
limits, never the guidance text.

## 5. The settings file

The new sections are added to the one file, as `dependencies` and `codeScanning` were. A file
that uses any of them says `"version": 2`.

```json
{
  "version": 2,
  "review": { "mode": "runner" },
  "ai": {
    "enabled": true,
    "lineComments": true,
    "guidance": [".github/pr-buddy/rules.md"],
    "reviewers": [
      {
        "id": "tenant-isolation",
        "title": "Tenant isolation",
        "guidance": ".github/pr-buddy/reviewers/tenant-isolation.md",
        "files": ["src/controllers/**", "src/models/**"],
        "model": "default",
        "effort": "low",
        "maxSeverity": "high"
      },
      {
        "id": "calculations",
        "title": "Money and dates",
        "guidance": ".github/pr-buddy/reviewers/calculations.md",
        "files": ["src/**/billing/**", "src/**/*invoice*"],
        "model": "strong"
      }
    ],
    "builtIn": { "defects": true, "security": true },
    "lead": { "model": "strong" },
    "verify": { "enabled": false }
  },
  "paths": [
    {
      "files": ["src/shared-ui/**"],
      "protected": {
        "owners": ["id:12345678"],
        "severity": "high",
        "message": "The UI kit is frozen."
      }
    },
    {
      "files": ["docs/ai-register/**", "src/ai/**"],
      "ai": { "guidance": [".github/pr-buddy/ai-register.md"] }
    }
  ],
  "people": [{ "user": "id:87654321", "ai": { "verify": { "enabled": true } } }],
  "status": {
    "enabled": true,
    "failOn": [
      { "severity": "critical" },
      { "rule": "protected-paths" },
      { "source": "ai", "severity": "high", "files": ["src/auth/**", "src/payments/**"] },
      { "unreviewed": true }
    ]
  },
  "limits": {
    "review": { "maxRequests": 80, "maxTokens": 1500000, "maxMinutes": 15 },
    "pullRequest": { "maxTokensPerDay": 4000000 },
    "large": { "maxFiles": 150, "split": "parts", "maxParts": 4 },
    "stacked": "own-commits"
  },
  "notify": {
    "events": ["review-failed", "manual-review-needed"],
    "targets": ["teams"]
  }
}
```

The organisation level has the same sections, and these besides:

```json
{
  "models": {
    "default": {
      "model": "small-model",
      "inputPrice": 0.5,
      "cachedInputPrice": 0.05,
      "outputPrice": 2
    },
    "strong": {
      "model": "large-model",
      "inputPrice": 4,
      "cachedInputPrice": 0.4,
      "outputPrice": 20
    }
  },
  "people": [
    { "user": "id:12345678", "label": "kit owner", "notify": { "teams": "owner@example.com" } },
    { "user": "id:11111111", "label": "dependency bot", "ai": { "enabled": false } }
  ],
  "settingsFrom": "default-branch",
  "locked": ["status", "limits.review"]
}
```

Notes:

- Models are **names defined at the organisation level**, so a repository never holds a model's
  name or a price. Without an organisation level there is one model, the Action's `ai-model`,
  and it is called `default`.
- No secret and no address is written in settings, and none is named there either. In runner
  mode a workflow passes each notification address as an input of its own, and settings name the
  target (`"teams"`). The first version named an Actions secret in the file; an Action cannot
  read a secret by its name, only what the workflow passes, and passing all of them would hand
  every secret of the repository to it.
- Addresses of people belong at the organisation level. A repository's file may be public.
- `maxSeverity` is at most `high`. A model cannot report `critical` (D-044).
- Every list has a maximum (section 16). A file over 64 KB is still not read.

## 6. Reviewers defined in settings

Runner mode only. Today a larger change gets `defects` and `security`, then a lead. With this
design:

```
 rules ─► specialists (built-in + defined) ─► lead ─► verify ─► filter ─► publish
          each: own guidance, files,          keep     optional   code,
          model, effort, severity ceiling     or drop  drop only  not prompt
```

- A defined reviewer gets PR Buddy's fixed reviewer instructions, then its guidance in a labelled
  block, then the files it applies to. It uses the same three read-only tools with the same
  checks (DESIGN-RUNNER.md, section 8), and it is a pass like any other: its own record of what
  it read (D-127), a fixed confidence, no `critical` (D-044).
- `files` decides whether it runs. A file counts under its new path and, when it was renamed,
  under its old one, so moving a file out of a folder in the same pull request does not avoid
  the reviewer for that folder. A reviewer whose globs match no changed file does not run and
  costs nothing.
- `maxSeverity` caps what it may report, so a style reviewer cannot report `high`.
- `effort` is passed to a provider only where its adapter knows the provider accepts it.
- Findings carry the reviewer's `id`; the comment shows its `title`, as text.
- The lead sees every specialist's candidates and may only keep or drop each by the identifier
  code gave it. A finding is published only if the lead's own record holds its line (D-128).
- **Verify is off unless switched on.** It is a second pass over what the lead kept, under the
  lead's rules: it reads each line itself and may only drop. The lead already tries to prove a
  finding wrong, so a second such pass has to earn its cost. It stays in the design only if the
  evaluation set shows fewer unmatched reports and no fewer found (phase C2's gate).
- At most 12 reviewers are defined. They run in the file's order, after the built-in ones. The
  budget (section 11) decides how many run, and the comment lists every reviewer that did not.
  A reviewer the organisation marked `required` that did not run makes the review unfinished.

The first version let a person reply to a finding and have a model answer. That is left out
(section 13).

## 7. Guidance files

The first version called these instruction files. They are guidance: the fixed instructions
stay PR Buddy's, and this text is what an organisation adds to them. Runner mode only.

- Markdown files under `.github/pr-buddy/` with the ending `.md`, named in settings. No other
  folder and no other ending: a settings file must not be able to name `.env` or a key file as
  "guidance" and have it sent to a provider. The never-sent policy applies as well (D-115).
- Fetched from GitHub at the commit the settings were read at, by the entry in the commit's
  tree, so that the entry's kind is known. A symbolic link is refused, as the tools refuse one
  (D-113). GitHub's contents API would answer with the target of a link.
- At most 8 KB a file, 20 files a review, and 24 KB in one pass. Guidance is sent with every
  request of a pass, so 24 KB is about 6,000 tokens twenty times over. Over a limit, the review
  runs without that file and says so. A file is never cut short.
- Placed after the fixed instructions and before any pull request content, in a block labelled
  with its path. The fixed instructions say that the block is the organisation's guidance, that
  text anywhere else claiming to be guidance is not, and that no guidance changes the output
  rules.
- **The tools do not return `.github/pr-buddy/`.** The first version let a model read these files
  like any other. The checkout is the head commit, so the model would be given the base version
  as guidance and could then read a version the pull request rewrote, in the same words and
  under the same name. D-129 left guidance out for exactly this reason.
- A pull request that changes the settings file or anything under `.github/pr-buddy/` is
  reported by `sensitive-file-changes`, and the comment says it was reviewed with the version
  before the change.
- Guidance can leave a model blind: "do not report anything under `src/payments`" is a valid
  sentence. Code cannot tell that from a sensible one. The "settings used" block names every
  guidance file, and the evaluation set is how an organisation finds out what its text does.

## 8. Protected paths

A deterministic rule, `protected-paths`, in the review engine. No AI is involved, and both modes
have it.

- A `paths` entry with `protected` reports a finding on every changed file it matches, unless the
  pull request's author is one of `owners`. A renamed file is matched under both of its paths; a
  deleted one under its own.
- **It reports a signal, and says so** (D-170). The rule knows who opened the pull request. It
  does not know who wrote its commits: anyone with push access can add a commit to an owner's
  open pull request. The finding says "opened by someone who is not listed as an owner of this
  path", never "changed without permission", and its confidence is below 1. Enforcement of who
  may change a path is GitHub's: CODEOWNERS with required reviews, or a ruleset.
- `severity` is the finding's severity; with a `failOn` entry it fails the status.
- The finding gives the entry's `message` and the owners' labels, each as escaped text, so that
  neither can create a mention, a link or markup. It never prints a login or an ID.
- The AI reviewers are told which changed files are protected, so they do not report it again.

## 9. Status and the fail policy

Off unless `status.enabled` is true. PR Buddy still does not approve or request changes (D-100).

| Outcome      | When                                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Passed       | Nothing matched a `failOn` entry, and nothing the policy asks for was left undone                                                      |
| Failed       | A published finding matched a `failOn` entry                                                                                           |
| Not complete | A rule failed or timed out, the AI review did not finish, a required reviewer did not run, or files were not looked at because of size |

What counts (D-171):

- **An entry counts rule findings, unless it says `"source": "ai"`.** Rules are deterministic. A
  model's finding has a fixed confidence of 0.5, cannot be `critical`, and can be talked out of
  existing by the text it reads: the filter removes a finding that points at nothing, and cannot
  put back one the model was persuaded not to make. An AI entry guards against mistakes, not
  against someone who wants to pass. An organisation may still want it, and says so per entry.
- Only **published** findings count. One the lead dropped does not.
- **"Not complete" is never "passed".** It fails the status when the policy has
  `{ "unreviewed": true }`; otherwise the status passes and the comment says in its first line
  what was not done. Today a rule that fails is reported and the review goes on (D-009); that
  stays, and it must not read as a pass.
- **A mark by the pull request's author does not clear a failing AI finding.** "Not a problem"
  counts from owners, members and collaborators (D-145), and the author is usually one of them.
  For a finding that matches a `failOn` entry, the reply must come from someone else. Rule
  findings cannot be marked at all (D-146).
- **A failing AI finding does not age out.** Today an earlier suggestion is carried for ten small
  pushes without asking a model and then dropped from view (D-136). Ten empty commits would
  clear a failure. While a failing suggestion is open, a push is not small: a model looks again,
  within the pull request's budget.
- The comment and the job summary name the entry that failed the status.

How it is reported (D-172):

- **Runner mode: the job's own result.** The job fails when the outcome is "failed", or "not
  complete" under `unreviewed`. No new permission, nothing left "in progress" by a cancelled
  run, and it is what a required workflow checks (section 3.1). A fork's pull request gets the
  same job with the rules alone. A job has no third state: "not complete" without `unreviewed`
  is a passing job with a stated gap. The first version wrote a check run, which needs
  `checks: write`, which a fork's run cannot use, and which any workflow can imitate.
- **Hosted mode: a check run named "PR Buddy"**, written at the end of a review. The app needs
  `checks: write`, which it does not have. An operator adds it on purpose, and each installation
  accepts it or keeps the old permissions; without it the service reviews as today and says the
  status could not be written (D-132 is the precedent).
- Whether a status is required for merging is the repository's or the organisation's rule.
  PR Buddy never changes one.

The first version also had `manualReview` with a label. It is folded into `limits.large`
(section 10): both said "too large, a person must look", and a label is a write PR Buddy has
never made.

## 10. Large and stacked pull requests

Runner mode. Today one budget covers the whole change, and the comment counts files that were
skipped or whose patch was left out.

- **Parts.** With `limits.large.split: "parts"`, a change too large for one review is split into
  at most `maxParts` parts by directory. Each part is reviewed, then one lead pass covers all
  candidates. **The parts share the review's ceiling** (section 11): a part has a share of it,
  not a budget of its own, or six parts would cost six reviews. Files in no part are listed by
  name in the job summary and counted in the comment.
- **Too large.** Over `limits.large.maxFiles`, the AI review does not run. The rules still do
  (D-109), the outcome is "not complete", and the comment says a person must review it.
- **Stacked.** The first version described this the wrong way round. A pull request into a
  branch that is not the default branch already shows only its own commits: GitHub's diff is
  against its base. The case that needs something is two pull requests into the same base where
  the second contains the first's commits. With `stacked: "own-commits"`, the AI review of the
  second leaves out the changes of an open pull request whose head is an ancestor of its own,
  provided that PR Buddy's comment on the first names that head as reviewed. The comment names
  the pull request left out.
- **Stacking narrows what a model reads, never what the rules and the status cover.** They cover
  everything the pull request would merge. Otherwise a change could be moved into a first pull
  request that is never merged, and ride in unexamined on the second.
- **Re-reviews** (D-133) work per part. The memory in the comment is bounded, so a review in
  parts carries fewer earlier suggestions per part.

## 11. Models, budgets and cost

- The organisation level defines named models, each with the model's name and, if the
  organisation wants an estimate, its prices for a million input, cached input and output
  tokens. In runner mode all of them are models of the one provider the workflow configures,
  with its one key. Several providers in one run need several keys and are not in this design.
- Each stage uses a named model: specialists `default`, the lead and verify `strong`, unless
  settings say otherwise.
- **One budget for a review, whatever it contains** (D-174). Specialists, the lead, verify,
  parts, a repeated request after an empty reply (D-156), a retry after a rate limit and a
  request repeated with a higher output cap all draw from it. Nothing has a budget of its own.
- **Ceilings in code.** No setting at any level raises a review above 200 requests, 4,000,000
  tokens and 30 minutes. These are judgements to be measured in phase C4.
- **A request without a usage count is charged at the most it could have used**: the size of
  what was sent, estimated from its length, and the output cap. Today it is charged nothing.
- **A pull request's budget for a day** is kept in the hidden line of PR Buddy's comment, where
  earlier suggestions already are (D-133). It is untrusted when read back, and a line that
  cannot be read means a fresh count, so its overrun is bounded by one review's budget.
- **Budgets for a repository's day and an organisation's month need a service**: hosted mode, or
  runner mode reporting to one (DESIGN-RUNNER.md, section 16). In runner mode they are not exact.
  A run learns what is left when it starts, reports when it ends, and two runs at once both see
  the same remainder: the overrun is at most the runs in flight times one review's budget. When
  the service cannot be asked, the review runs within its own budget and the job summary says
  the shared budget was not checked. Without a service these two budgets do not exist, and the
  settings say so rather than accept a number that nothing enforces.
- At a limit: the stage in progress finishes its request, later stages do not run, the outcome
  is "not complete", and the comment says which budget was reached. `onBudget: "downgrade"`
  runs the remaining specialists on `default` instead, within the same ceiling.
- **Cost is an estimate from the organisation's own prices, or it is not shown** (D-175).
  PR Buddy still knows no prices (D-125). Where an organisation entered prices, the job summary
  and the dashboard show an estimate for each stage, called an estimate, without a currency.
  Where it did not, requests and tokens are shown, as today (D-164).
- Cost is shown by organisation, repository, reviewer and model. **Not by person**: the first
  version had it, and it would rank people by what their pull requests cost.
- Every request sets an output cap. A reply cut off by it is asked for once more with a higher
  cap, from the same budget.

## 12. Providers: what must work first

The first version said that only Bedrock had answered a real request, and asked for Azure
through the Responses API. Neither matches the repository:

- The `anthropic` and `azure` adapters have answered real requests in the hosted reviewer, and on
  2027-01-02 the evaluation set ran in runner mode with tools against `claude-sonnet-5-5` and
  against `gpt-5` on Azure (EVALUATION.md). Bedrock in runner mode and OpenAI itself have not
  been tried. The README's sentence is out of date and is corrected with the tracker.
- The `azure` and `openai` adapters use Chat Completions (`providers/openai.ts`), and that is
  what was tried. The gate is what this design needs, not which API serves it.

What the adapters lack, and phase C4 builds before any setting multiplies requests:

| Needed                                   | Today                                                                                                                                                                                           |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A retry after 429 and 5xx                | None: one request, no retry (D-048). At most 2 retries a request, each wait at most 30 seconds and taken from the provider's `retry-after`, inside the review's time and request limits (D-177) |
| Cached input counted on its own          | Counted as input. A cost estimate needs it apart                                                                                                                                                |
| A prompt that a provider can cache       | The fixed instructions and the guidance are sent whole with every request, uncached                                                                                                             |
| Reasoning effort                         | Not sent                                                                                                                                                                                        |
| A cut-off reply noticed                  | The adapters do not read why a reply ended (D-156)                                                                                                                                              |
| Bedrock sending reasoning back unchanged | Anthropic's adapter does (D-156); Bedrock's does not                                                                                                                                            |

The gate: a real review with tool calls, a cached prefix, an effort setting, an output cap and a
429 answered by a retry, on each provider the documentation then calls tried. Until then a
provider stays marked as not tried in RUNNER.md.

## 13. Remembered decisions

Runner mode with a service. Hosted suggestions are not on lines, so there is nothing to reply to.

- Today "not a problem" lasts for one pull request and lives in its comment (D-144, D-147).
  Remembering it for later pull requests needs a store that outlives a pull request. That is
  the service, through reports (D-179). Without a service nothing is remembered across pull
  requests; PR Buddy does not write a file into the repository to remember it.
- It applies to **AI suggestions only**. The first version included rule findings; those are
  never affected by a mark (D-146).
- It is remembered per repository and reviewer, by a hash of the file's path and the line's
  text with spaces removed, keyed with a value of the installation. Not by line number. The hash
  is stored; the text is not (D-031, D-035).
- A remembered decision hides a matching suggestion in later pull requests for 90 days, 365 at
  most. The comment counts how many were hidden this way and says that a person decided it and
  PR Buddy did not check. The dashboard lists them with the ID and label of who decided, and an
  owner can remove one.
- A suggestion that matches a `failOn` entry is remembered only when the decision came from
  someone who was not that pull request's author.
- A summary for a repository, by week: suggestions by reviewer, the share marked, tokens. It
  comes from stored reviews, so it exists only with a service, and it is a notification
  (section 14).

**Left out: a model that answers a reply.** The first version had a reply start a short pass
that withdraws the finding or says why it stands. Three things are against it. Nothing of a
reply reaches a model today (D-146): a reply is text from a person who is not instructing the
model, and "withdraw this" is the obvious thing to write. A comment would start a request, so
cost would be started by anyone allowed to comment. And the answer would be a model's free text
published in reply to text it was steered by. A person who disagrees already has the fixed
phrase.

## 14. Notifications

- Targets: Microsoft Teams and Slack, by their incoming webhooks. In runner mode also one signed
  webhook of the organisation's own (HMAC-SHA256 over the body).
- **An address is a secret, and settings never hold one** (D-180). In runner mode the workflow
  passes each address as an input from a secret, and the request leaves the organisation's own
  runner. In hosted mode an owner stores it in the dashboard, encrypted as AI keys are (D-073),
  never returned, and only for hosts on a fixed list for each kind of target. The hosted service
  does not offer the organisation's own webhook: a customer does not give the service an address
  to call (D-074).
- `https` only, no redirect, a time limit, and only the status is read.
- Events: `review-failed`, `review-not-complete`, `manual-review-needed`, `budget-reached`, and
  the weekly summary.
- **A card holds the repository, the pull request's number and link, the outcome, the entry
  that failed and counts by severity.** Not the title, not a finding's text, not a file name and
  never an AI suggestion: those would leave GitHub for a chat system that keeps them. The
  privacy page says what is sent.
- Mentions come from `people` at the organisation level. A person without an entry is not
  mentioned.
- **Once for a head commit.** The events sent for a commit are recorded in the hidden line of the
  comment. A notification is sent after the comment is written, is never sent again, and a run
  for a commit that is no longer the head sends none. A fork's pull request sends none: its run
  has no secrets.
- A failed notification never fails the review or the status.

## 15. Private evaluation sets

- An organisation keeps labelled cases in its own repository, in the format of
  `apps/evaluation/cases`, and runs the scorer on them in its own CI with its own settings and
  key. This needs the scorer to be runnable as an Action, which it is not today.
- The cases never leave that run. A score table may be reported to a service if the organisation
  asks.
- **The dashboard does not score.** The first version offered "score this change" in the settings
  editor. The hosted service has no checkout and no tools, runs nothing from a repository, and
  would spend the organisation's key on its own initiative. The dashboard shows only what the
  service can back (D-058).

## 16. Limits

| What                                            | Limit                                      | Why this number                                                                                                                                                             |
| ----------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings file; organisation settings            | 64 KB each                                 | Unchanged                                                                                                                                                                   |
| Guidance file / files a review / text in a pass | 8 KB / 20 / 24 KB                          | Was 16 KB and 48 KB. Guidance is sent with every request (section 7)                                                                                                        |
| Defined reviewers                               | 12                                         | A judgement, measured in phase C2                                                                                                                                           |
| A review, whatever the settings                 | 200 requests, 4,000,000 tokens, 30 minutes | New: settings need a ceiling                                                                                                                                                |
| `paths` entries                                 | 50                                         | Was 100                                                                                                                                                                     |
| Globs in an entry / in all settings together    | 20 / 500                                   | Was 50 an entry and 5,000 together. The engine allows 100 in a list today (`MAX_GLOB_PATTERNS`) and runs a rule under a time limit; a rule that times out is "not complete" |
| `people` entries                                | 500                                        | An entry is about 60 bytes, so the file's 64 KB is the nearer limit                                                                                                         |
| Parts of a large review                         | 6, sharing one ceiling                     | Unchanged in number                                                                                                                                                         |
| Retries of a request / wait                     | 2 / 30 seconds                             | New                                                                                                                                                                         |
| Notification targets                            | 5                                          | Unchanged                                                                                                                                                                   |
| Remembered decisions in a repository / lifetime | 1,000 / 90 days, 365 at most               | New                                                                                                                                                                         |

All limits are named constants in one module for each package, and are listed in RUNNER.md.

## 17. Compatibility

- A file without `version` is version 1 and behaves exactly as today. Without an organisation
  level, a version 1 file gives the same review byte for byte: that is phase C1's gate.
- An older Action or service reads a `version: 2` file as invalid, which means the defaults: no
  AI, hosted mode. Upgrade both before changing a file.
- **A known hazard.** A repository in runner mode whose hosted service is older than its Action:
  the Action reads the new file and reviews, and the old service reads it as invalid, takes the
  repository for a hosted one and reviews too. Two reviewers, which D-105 forbids and old code
  cannot prevent. It already exists for the sections added in `v0.5.0`. From this version on,
  `version` and `review.mode` are read first and on their own: a file from a newer version than
  the reader keeps its mode and loses everything else, so the hazard does not come back with
  version 3 (D-182).
- Built-in `defects` and `security` stay on unless switched off.

## 18. The dashboard

Hosted mode. The dashboard today changes an installation's AI key (D-075) and, with runner
phase 4, whether runner reports are accepted (D-160). This adds a third write.

- Organisation settings are edited in a form made from the same Zod schema. Owners only, with
  the checks every write has: the dashboard's `Origin` and the `X-PR-Buddy-Request` header
  (D-072, D-075). Every query is limited to the session's installations in SQL (D-054).
- The effective settings of a repository are shown beside the form.
- Repository settings are shown read-only with a link to the file.
- **Re-run** exists for hosted reviews only: the service queues a review at the current head.
  The service cannot start a workflow, and must not gain the permission to (D-132).
- Usage by organisation, repository, reviewer and model, by day and month, with an estimate
  where prices were entered (section 11).
- **Audit log** of every change to organisation settings, people, budgets and notification
  targets: who, when, before and after. For an AI key and for an address it records that it
  changed and never a value (D-073). Not editable. Who changed which setting and when is kept as
  the audit rows of today are, also after the app is uninstalled (D-079). The before and after
  values are an installation's own text: they are kept for 365 days and deleted when the app is
  uninstalled (D-069).

## 19. Phases and their gates

| Phase | Builds                                                                          | Mode                          | Gate before the next phase                                                                                                                                                       |
| ----- | ------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1    | Version 2 schema, the organisation level, conditions, user IDs, "settings used" | Both                          | A test for every rule of section 4.2; a version 1 file with no organisation level gives byte-identical results                                                                   |
| C2a   | `protected-paths`; the author's ID in the engine's context                      | Both                          | Tests for renamed and deleted files and a missing author; the evaluation baseline holds                                                                                          |
| C3    | Status and fail policy on rule findings; "not complete"                         | Both                          | A real pull request fails and passes as the policy says; a fork's pull request gets the status; a rule that times out does not pass                                              |
| C4    | Retry, cached input, effort, named models, one budget, ceilings, estimates      | Runner                        | Section 12's gate on each provider called tried; a review stopped by each limit; an estimate compared with a provider's own usage figures                                        |
| C2b   | Guidance files, defined reviewers, verify                                       | Runner                        | Evaluation set: no drop with built-ins only; a defined reviewer finds a case written for it; hostile guidance at the head changes nothing; verify kept only if it earns its cost |
| C3b   | `failOn` for AI findings; the author's mark; no ageing out                      | Runner                        | A real pull request: an author's mark does not clear a failure, and ten small pushes do not                                                                                      |
| C5    | Parts, too large, stacked                                                       | Runner                        | A real pull request of 200 or more files: every file is reviewed or listed; a stacked pair reviewed as section 10 says                                                           |
| C6    | Remembered decisions                                                            | Runner with a service         | A decision hides the same suggestion on a second pull request, is counted there, and is listed in the dashboard                                                                  |
| C7    | Notifications                                                                   | Both                          | A real Teams card and a signed webhook checked by a receiver; two pushes in quick succession send one card for each head                                                         |
| C8    | Settings editor, audit log, the scorer as an Action                             | Hosted; runner for the scorer | An owner changes a setting, the log shows before and after, the next review uses it; someone who is not an owner cannot                                                          |

The order differs from the first version. What is deterministic comes first: C1, C2a and C3 give
an organisation protected paths and a status without any model. C4 comes before C2b because
defined reviewers multiply requests, and the budget and the retry must exist before they do.

Each phase is its own release with upgrade notes. A later phase does not start while its
predecessor's gate is open, unless the maintainer says so and BRAIN.md records it. A gate that
cannot be run is recorded as "built, gate open", with the reason.

## 20. What this does not do

- It does not let settings run code, fetch an address, or read files outside the checkout.
- It does not let a repository weaken what its organisation locked. In runner mode it does not
  stop someone who changes the workflow (section 3.1).
- It does not approve, request changes, merge, label, or change branch rules.
- It does not claim that a model's finding is right, or that no finding means no problem.
- It does not judge whether an organisation's guidance is good; an evaluation set does.
- It does not let a model answer a person.

## 21. The open questions, answered

Each is a recommendation, recorded with its decision.

1. **Should organisation settings in runner mode live in a repository or only in the hosted
   service?** Neither. They are an input of the Action, kept where the organisation chooses
   (section 4.1, D-166). A second repository needs a second credential; a service would be in
   the path of every review.
2. **Should `failOn` support "new findings only"?** No. A finding a person accepted is already
   out of the count: it was marked (section 9). "New only" would also let a failure pass by
   being old. What is needed instead is that a failure cannot be aged out or cleared by its own
   author, and section 9 has both.
3. **Is 90 days the right default for a remembered "not a problem"?** Yes as a default, with 365
   as the most. Shorter and people repeat themselves each quarter for nothing; without an end, a
   decision outlives the people and the code it was made for. It is a judgement: phase C6
   records how many hidden suggestions there are and how many come back.
4. **May a person's settings make their own review looser?** Only at the organisation level, and
   never a locked setting (section 4.2). In a repository's file, stricter only: that file can be
   changed by anyone who can merge, and people would exempt themselves.

## 22. What the check against the code changed

| Section | The first version said                                          | Now                                                          | Why                                             |
| ------- | --------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------- |
| 1       | One budget of 40 requests in `review-budget.ts`                 | Two budgets, in `limits.ts`; tokens count only when reported | Read in the code                                |
| 2, 3    | D-001 for "never merges", D-046 for "content is data"           | D-100, D-043                                                 | The numbers were wrong                          |
| 3       | A pull request cannot change its own review                     | In runner mode it can change the workflow (3.1)              | The workflow comes from the pull request        |
| 3       | The base commit is trusted                                      | As trusted as its branch (3.2)                               | The base can be a branch its author made        |
| 4       | Four levels                                                     | Two levels, two conditions                                   | A path has no single value for a review         |
| 4       | Organisation settings in a second repository                    | An input of the Action                                       | The workflow's token cannot read it             |
| 4, 5    | `extends: "org"`                                                | Removed                                                      | A repository could leave out what was locked    |
| 4       | Logins resolved to IDs                                          | IDs only                                                     | A login given up can be taken                   |
| 5       | `maxSeverity: "critical"`                                       | At most `high`                                               | D-044                                           |
| 5       | Settings name an Actions secret                                 | The workflow passes each address                             | An Action cannot read a secret by name          |
| 6       | Verify on                                                       | Off, kept only if measured                                   | The lead already does this                      |
| 7       | Instruction files, any path, readable by the tools, 48 KB       | Guidance under one folder, not returned by tools, 24 KB      | D-129, D-113, D-115; cost with every request    |
| 8       | An owner's pull request is an owner's change                    | A signal; renames matched                                    | The author is not the committer                 |
| 9       | A check run everywhere; AI findings fail it                     | The job's result in runner mode; AI per entry                | Forks, forgery, D-100's reason                  |
| 9       | A marked finding does not fail                                  | Not when its own author marked it; no ageing out             | Self-clearance; D-136                           |
| 9       | `manualReview` and a label                                      | Folded into `limits.large`; no label                         | Two settings for one thing; a new kind of write |
| 10      | Stacked means a base that is not the default branch             | Two pull requests into one base                              | GitHub's diff already handles the first         |
| 10, 11  | Each part has its own budget                                    | One ceiling for a review                                     | Six parts would cost six reviews                |
| 11      | Budgets for a day and a month                                   | Need a service; not exact in runner mode                     | Runs share no state                             |
| 11, 18  | Cost by person                                                  | Removed                                                      | It ranks people                                 |
| 12      | Only Bedrock tried; Azure through the Responses API             | Anthropic and Azure tried; the gate is by need               | TRACKER.md; `providers/openai.ts`               |
| 13      | Rule findings remembered; a model answers replies               | AI suggestions only; no answering model                      | D-146; cost and injection by comment            |
| 14      | A generic webhook everywhere; titles in cards                   | Hosted: fixed hosts only; counts and a link                  | D-074; content leaving GitHub                   |
| 15      | The dashboard scores a change                                   | The organisation's CI does                                   | D-058, D-114                                    |
| 17      | Old versions fall back safely                                   | Two reviewers are possible; a rule for later versions        | D-105                                           |
| 18      | Re-run any review; the audit log holds before and after of keys | Hosted only; keys and addresses never                        | D-132; D-073                                    |
| 19      | C2 before C3 and C4                                             | Deterministic parts first, budget before reviewers           | Risk and cost                                   |
