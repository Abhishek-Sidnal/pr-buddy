# Design: a review the organisation controls

How PR Buddy lets an organisation decide what its reviews look for, who runs them, what they cost
and when they fail, at four levels: the organisation, a repository, a path and a person. Today an
organisation can switch the AI review on or off and nothing more.

**Status: proposed, nothing built.** Decision numbers are placeholders (`D-C01` onwards) until
they are entered in [BRAIN.md](BRAIN.md) after D-155. Threats and controls go into
[SECURITY.md](SECURITY.md) as a new section when phase C1 starts.

## 1. The problem

A repository's whole say over the AI review today is two switches in `.github/pr-buddy.json`:
`ai.enabled` and `ai.lineComments`. Everything else is fixed in code:

| Fixed today                  | Where                                              | What an organisation cannot do              |
| ---------------------------- | -------------------------------------------------- | ------------------------------------------- |
| The prompts                  | `packages/ai-reviewer/src/prompt/*`                | Say what matters in its code                |
| Two specialists              | `SPECIALISTS` in `build-tool-prompt.ts`            | Add a reviewer for its own kind of risk     |
| One model for every pass     | the Action's `ai-model` input                      | Use a cheap model for most passes           |
| One budget                   | `review-budget.ts`, 40 requests, 800k tokens, 6 min | Review a large change in full               |
| No status                    | comments only                                      | Stop a merge on a serious finding           |
| Settings per repository only | `CONFIGURATION_PATH`                               | Set once for all repos; treat people or paths differently |
| No notifications             | —                                                  | Tell a channel or a person                  |

An organisation with several repositories and its own rules, such as tenant isolation in a
multi-tenant service, a frozen UI component kit only its owner may change, a register of AI
features that must stay in step with the code, or money calculations that must be exact, gets
the same generic review as any other. It cannot describe those rules to PR Buddy, so it builds its
own reviewer instead.

## 2. Goals and non-goals

Goals:

1. An organisation can describe its review **in settings only**: no fork, no code of its own.
2. Settings at four levels: organisation, repository, path, person. A lower level can tighten
   what a higher one set; it loosens only what the higher level allows.
3. Reviewers defined in settings: any number, each with its instructions, files, model and limits.
4. A pass or fail status with a policy the organisation writes.
5. Large and stacked pull requests reviewed in full, or openly marked as not reviewed.
6. Cost known before, bounded during and reported after a review.
7. Everything a person can set is also visible and editable in the dashboard, with an audit log.

Non-goals:

- Running code from the repository, or letting settings run code. Settings are data.
- Approving or merging. PR Buddy still never does either (D-001 stands).
- A settings language. Settings stay JSON validated by Zod; conditions are globs and lists.
- Replacing a secret scanner, a test run or a person's review.

## 3. Trust boundaries

This design adds a new kind of input: **text an organisation writes for a model to follow.** Today
every prompt is fixed text and everything from a pull request is untrusted data (D-046). The new
input sits between the two.

```
 trusted, fixed in code        trusted by the organisation         untrusted
 ──────────────────────        ───────────────────────────         ─────────
 PR Buddy's own prompts        organisation settings (dashboard)   the diff, file contents
 schemas, limits, gates        repository settings at BASE commit  PR title, body, comments
 the filter on output          instruction files at BASE commit    branch names, commit text
                               person and path settings            anything read by the tools
```

Rules:

- **Settings and instruction files are read at the pull request's base commit**, never the head.
  A pull request cannot change its own review. This extends what `CONFIGURATION_PATH` already does.
- **Organisation settings are stored by the service** (hosted) or in a repository the organisation
  names (runner), never in the repository under review.
- Organisation text is placed in the prompt **after** PR Buddy's fixed instructions and in a fenced,
  labelled block. It can add things to look for and describe the code. It cannot change the output
  schema, the filter, the gates, the budget or the publishing rules; those are enforced in code,
  not in the prompt (section 10 of DESIGN-RUNNER.md stays the authority).
- A settings file that is invalid in any part is not used (today's rule). The organisation level
  applies on its own, and the comment says why the repository file was ignored.

## 4. Four levels, and how they combine

| Level        | Where it lives (runner)                                          | Where it lives (hosted)        | Who changes it                         |
| ------------ | ---------------------------------------------------------------- | ------------------------------ | -------------------------------------- |
| Organisation | a file in a repository the organisation names, at its default branch | the service's database        | organisation owners, in the dashboard  |
| Repository   | `.github/pr-buddy.json` at the base commit                       | same                           | anyone who can merge to the base branch |
| Path         | a `paths` section in either file                                 | same                           | same as the file it is in              |
| Person       | a `people` section in either file                                | same                           | same as the file it is in              |

Order: organisation, then repository, then path, then person. For each setting:

- **Lists of reviewers, instructions and rules add up.** A repository adds reviewers to the
  organisation's; it can switch one off only if the organisation did not mark it `required`.
- **Limits take the stricter value** unless the organisation marked the setting `overridable`.
- **Severity floors and fail policies take the stricter value.** A repository cannot make a
  failing review pass.
- **Each setting the organisation marks `locked` cannot be changed below it.**

A person is matched by **GitHub user id**, with the login kept only as a label. Logins change and a
renamed account must keep its settings. The Action resolves the id from the event; settings
written with a login are resolved to an id once, and the dashboard warns when a login no longer
resolves.

The effective settings of a review are computed once, kept with the review, and shown in the job
summary as a short "settings used" block: which files were read, which reviewers ran, which
limits applied and where each came from.

## 5. The settings file, version 2

Version 1 files stay valid and mean what they mean today (section 17).

```json
{
  "version": 2,
  "extends": "org",
  "ai": {
    "enabled": true,
    "lineComments": true,
    "models": { "default": "small-model", "strong": "large-model" },
    "instructions": [".github/pr-buddy/rules.md"],
    "reviewers": [
      {
        "id": "tenant-isolation",
        "title": "Tenant isolation",
        "instructions": ".github/pr-buddy/reviewers/tenant-isolation.md",
        "files": ["src/controllers/**", "src/models/**"],
        "model": "default",
        "effort": "low",
        "maxSeverity": "critical"
      },
      {
        "id": "calculations",
        "title": "Money and dates",
        "instructions": ".github/pr-buddy/reviewers/calculations.md",
        "files": ["src/**/billing/**", "src/**/*invoice*"],
        "model": "strong"
      }
    ],
    "builtIn": { "defects": true, "security": true },
    "lead": { "model": "strong" },
    "verify": { "enabled": true, "model": "strong" }
  },
  "paths": [
    {
      "files": ["src/shared-ui/**"],
      "protected": { "owners": ["id:12345678"], "severity": "high", "message": "The UI kit is frozen." }
    },
    {
      "files": ["docs/ai-register/**", "src/ai/**"],
      "ai": { "instructions": [".github/pr-buddy/ai-register.md"] }
    }
  ],
  "people": [
    { "user": "id:12345678", "label": "kit owner", "notify": { "teams": "owner@example.com" } },
    { "user": "id:87654321", "ai": { "verify": { "model": "strong" } } }
  ],
  "status": {
    "enabled": true,
    "failOn": [
      { "severity": "critical" },
      { "severity": "high", "files": ["src/auth/**", "src/payments/**"] },
      { "rule": "protected-paths" }
    ],
    "manualReview": { "minFiles": 5, "label": "review-manually" }
  },
  "limits": {
    "review": { "maxCost": 3.0, "maxMinutes": 20 },
    "large": { "maxFiles": 150, "split": "parts", "maxParts": 4 },
    "stacked": "new-commits-only"
  },
  "notify": {
    "events": ["review-failed", "critical-found", "manual-review-needed"],
    "teams": { "webhookSecret": "PR_BUDDY_TEAMS_WEBHOOK" }
  }
}
```

Notes:

- `extends: "org"` pulls the organisation level in. Without it a repository stands alone, which
  keeps today's behaviour for repositories that never opt in.
- Models are **names defined at the organisation level** (`default`, `strong`, or any other), so a
  repository never holds a deployment name or a price.
- Secrets are named, never written: `webhookSecret` names an Actions secret or a stored key.
- Every list has a maximum (section 16). A file over 64 KB is still not read.

## 6. Reviewers defined in settings

Today a larger change gets `defects` and `security`, then a lead. With this design the pipeline is:

```
 rules ─► specialists (built-in + defined) ─► lead ─► verify ─► filter ─► publish
          each: own instructions, files,      strong   optional   code,
          model, effort, severity ceiling     model    pass       not prompt
```

- A defined reviewer gets PR Buddy's fixed reviewer instructions, then its own text in a labelled
  block, then the files it applies to. It uses the same three read-only tools with the same
  checks (DESIGN-RUNNER.md section 8).
- `files` decides whether it runs: a reviewer whose globs match no changed file does not run and
  costs nothing. This is what keeps ten reviewers affordable.
- `maxSeverity` caps what it may report, so a style reviewer cannot raise a critical.
- Findings carry the reviewer's `id`; the lead and the comment show it, and "not a problem" is
  remembered per reviewer (section 13).
- The lead sees every specialist's candidates, removes duplicates, reads each named line and tries
  to prove it wrong, as today. The verify pass is a second, separate check of what the lead kept,
  on the strong model, and may only drop findings, never add.
- At most 12 specialists run in one review. Order is the file's order; the budget (section 11)
  decides what happens when it runs out, and the comment lists any reviewer that did not run.

## 7. Instructions and knowledge files

- Markdown files in the repository, named in settings, read at the base commit.
- Per file at most 16 KB, per review at most 48 KB of instruction text across all levels. Over the
  limit: the review runs without the extra text and says so. It never truncates a file silently.
- Placed in the prompt in a block labelled with its source path, after the fixed instructions and
  before any pull request content. The fixed instructions tell the model that this block is the
  organisation's guidance and that it cannot change the output rules.
- Instruction files are **not** excluded from the tools: a model may read them like any file. They
  are excluded from being reported on, unless the pull request changes them.
- A change to an instruction file takes effect on pull requests whose base contains it, so a
  pull request that edits the rules is reviewed by the old rules.

## 8. Protected paths and owners

A deterministic rule, `protected-paths`, in the review engine. No AI is involved.

- A path entry with `protected` reports a finding on every changed file it matches, unless the
  pull request's author is one of `owners` (by user id).
- `severity` is the finding's severity; with a `failOn` entry it fails the status.
- The finding says which rule protects the path and who may change it. It names people by label,
  never by login, so no mention is created.
- The AI reviewers are told which changed files are protected, so they do not spend effort
  re-reporting it.

## 9. Status and the fail policy

A GitHub check run named "PR Buddy", created at the start of a review and completed at the end.

| Conclusion       | When                                                                      |
| ---------------- | ------------------------------------------------------------------------- |
| `success`        | Nothing matched a `failOn` entry                                          |
| `failure`        | A published finding matched a `failOn` entry                              |
| `neutral`        | The review was skipped by `manualReview`, or the AI review did not finish |
| `action_required`| Files were left unreviewed because of size (section 10) and `failOn` asks for it |

- Only **published** findings count: one the lead or verify dropped, or one a person marked "not a
  problem", does not fail the check.
- The check's text lists which entry failed it, so nobody has to guess.
- In runner mode this needs `checks: write`, added to the documented permissions only when
  `status.enabled` is true. The hosted app asks for `checks: write` as an optional permission.
- Whether the check is required for merging stays the repository's branch rule. PR Buddy never
  changes branch rules.

## 10. Large and stacked pull requests

Today one budget covers the whole change, and files that do not fit are not reviewed.

- **Parts.** With `limits.large.split: "parts"`, a change over the size that fits one review is
  split into at most `maxParts` parts by directory, each reviewed with its own budget, then one lead
  pass over all candidates. Files in no part are listed by name in the comment and the job summary.
- **Too large.** Over `limits.large.maxFiles`, the AI review does not run; the rules still do, the
  check is `neutral` and the comment says "review manually". This is cheaper and more honest than
  a review that quietly covers a quarter of the change.
- **Stacked.** With `stacked: "new-commits-only"`, a pull request whose base is another open pull
  request's head, or whose base branch is not the repository's default branch, is reviewed on the
  commits not already in its base. The comment names the base it was measured against.
- **Re-reviews** (D-133) keep working per part.

## 11. Models, budgets and cost

- The organisation level defines named models: provider, deployment or model id, and prices per
  million input, cached input and output tokens. Repositories use the names only.
- Each stage uses a named model: specialists default to `default`, the lead and verify to `strong`.
- Budgets at four scopes: per review, per pull request per day, per repository per day, per
  organisation per month. Each has a limit in money and in tokens.
- At a limit: the stage in progress finishes, later stages do not run, the check is `neutral`, and
  the comment says which budget was reached. Optional `onBudget: "downgrade"` switches remaining
  specialists to `default` instead of stopping.
- Every review records, per stage: model name, requests, input, cached input and output tokens,
  and the cost computed from the organisation's prices. The job summary and the dashboard show it.
  PR Buddy still knows no prices of its own.
- A provider can count a request's maximum output against its rate limit. Every request sets an
  output cap, raised once if a reply is cut off by it.

## 12. Providers: the Azure OpenAI gate

The README says only Bedrock has answered a real request. Before this design is used on Azure:

- The `azure` provider must complete a real review through the Responses API, with tool calls,
  prompt caching, reasoning effort and an output cap.
- 429 and 5xx answers are retried with the provider's `retry-after`, within the review's time limit.
- A test records a real run's token counts against Azure's own usage metric for the same minutes.

Until that passes, `azure` stays marked unproven in RUNNER.md.

## 13. Remembered decisions and replies

- "Not a problem" (D-144) is remembered **per repository and reviewer**, by a fingerprint of the
  finding's rule or reviewer, file, normalised line text and category, not by line number.
- A remembered decision hides a matching finding in later pull requests for 90 days by default.
  The comment counts how many were hidden this way, and the dashboard lists them with who decided.
- A person can reply to a finding's line comment. In runner mode a reply triggers one short pass
  on the strong model that either withdraws the finding or answers why it stands. One reply pass
  per finding per push; no back and forth beyond that.
- A weekly summary per repository: findings by reviewer, share marked "not a problem", cost.

## 14. Notifications and events

- Targets: Microsoft Teams (workflow webhook), Slack (incoming webhook), and a generic signed
  webhook (HMAC-SHA256 over the body, secret named in settings).
- Events: `review-completed`, `review-failed`, `critical-found`, `manual-review-needed`,
  `budget-reached`.
- Mentions come from the `people` section by user id; a person without an entry is named, not
  mentioned.
- Text from a pull request goes into a card only through the same escaping as the comment, so a
  title cannot create a mention or a link.
- A failed notification never fails the review or the check.

## 15. Private evaluation sets

- An organisation can keep labelled cases in its own repository, in the same format as
  `apps/evaluation/cases`, and run the scorer on them with its own settings.
- The organisation's cases are never sent to PR Buddy's maintainers and never stored by the
  service. Only the score table is kept, if the organisation asks.
- The dashboard's settings editor offers "score this change" before saving: run the private set
  with the old and new settings and show found, missed and unmatched for both.

## 16. Limits

| What                                    | Limit                  |
| --------------------------------------- | ---------------------- |
| Settings file                           | 64 KB (unchanged)      |
| Instruction file / all instruction text | 16 KB / 48 KB          |
| Defined reviewers                       | 12                     |
| Path entries / people entries           | 100 / 500              |
| Globs per entry                         | 50                     |
| Parts of a large review                 | 6                      |
| Notification targets                    | 5                      |

All limits are in one module and in the rule reference, as today.

## 17. Compatibility

- A file without `version` is version 1 and behaves exactly as today.
- `version: 2` is rejected by older Actions and services as invalid, which means the defaults
  apply (no AI, hosted mode). The upgrade notes say: upgrade the Action and the service first,
  then change the file.
- Built-in `defects` and `security` stay on unless switched off, so an organisation that only adds
  one reviewer still gets today's review plus its own.

## 18. The dashboard: control, not only history

- Edit organisation settings in a form generated from the same Zod schema, with the effective
  settings of any repository, path or person shown alongside.
- Repository settings are shown read-only with a link to the file: they live in the repository.
- Re-run a review of a pull request at its current head.
- Cost per organisation, repository, person and reviewer, by day and month.
- **Audit log** of every change to organisation settings, AI keys, budgets and people: who, when,
  before and after. Kept for 365 days, exportable. Never editable.

## 19. Phases and their gates

| Phase | Builds                                                      | Gate before the next phase                                                                 |
| ----- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| C1    | Version 2 schema, four levels, user ids, "settings used"    | Unit tests of every merge rule; a version 1 file gives byte-identical results to today     |
| C2    | Defined reviewers, instruction files, protected paths       | Evaluation set: no drop with built-ins only; a defined reviewer finds a labelled case it is written for |
| C3    | Check run and fail policy, manual review                    | A real pull request fails and passes the check as the policy says                          |
| C4    | Named models, budgets, cost per stage, Azure gate           | A real Azure review; cost recorded within 15% of the provider's bill for the same day       |
| C5    | Parts, too-large, stacked pull requests                     | A real pull request of 200+ files: every file is either reviewed or listed as not reviewed  |
| C6    | Remembered decisions, replies, weekly summary               | A decision hides the same finding on a second pull request and is listed in the dashboard   |
| C7    | Notifications and events                                    | A real Teams card and a signed webhook verified by a receiver                               |
| C8    | Dashboard settings editor, audit log, private evaluation    | An owner changes a setting, the audit log shows before and after, the next review uses it  |

Each phase is its own release with upgrade notes. A later phase does not start while its
predecessor's gate is open, unless the maintainer says so and BRAIN.md records it.

## 20. What this does not do

- It does not let settings run code, call URLs other than named notification targets, or read
  files outside the checkout.
- It does not let a repository weaken what its organisation locked.
- It does not merge, approve, or change branch rules.
- It does not judge whether an organisation's instructions are good; the evaluation set does.

## 21. Open questions

1. Should organisation settings in runner mode live in a repository or only in the hosted
   service? A repository keeps runner mode free of the service; the service gives one editor.
2. Should `failOn` support "new findings only since the last review" to avoid failing again on a
   finding already accepted by a person?
3. Is 90 days the right default for a remembered "not a problem"?
4. Should a person's settings be allowed to make their own review stricter only, or also looser?
