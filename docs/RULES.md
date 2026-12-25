# PR Buddy — Rule Reference

The deterministic rules built into `@pr-buddy/review-engine`. Every rule can be disabled, given a
different severity and configured; see [Configuration](#configuration).

| Rule                                                | Reports                                                               | Default severity |
| --------------------------------------------------- | --------------------------------------------------------------------- | ---------------- |
| [`pr-description`](#pr-description)                 | A missing or very short description                                   | low              |
| [`max-changed-files`](#max-changed-files)           | More changed files than the configured maximum                        | medium           |
| [`missing-test-changes`](#missing-test-changes)     | Source files edited without any test file being edited                | low              |
| [`max-changed-lines`](#max-changed-lines)           | More added and removed lines than the configured maximum              | medium           |
| [`debug-statements`](#debug-statements)             | `console.log`, `debugger` and similar on added lines                  | low              |
| [`credential-files`](#credential-files)             | Files whose names say they usually hold credentials                   | high             |
| [`hardcoded-secrets`](#hardcoded-secrets)           | Text on added lines that looks like a credential                      | high             |
| [`sensitive-file-changes`](#sensitive-file-changes) | Changes to files that control builds, deployment or review            | medium           |
| [`workflow-risks`](#workflow-risks)                 | Risky settings on lines added to GitHub Actions workflows and actions | medium           |

`debug-statements`, `hardcoded-secrets` and `workflow-risks` point at lines and `credential-files`
at each file. On
GitHub, a finding with a line is also posted as a comment on that line. The other rules describe
the pull request as a whole.

## Configuration

```json
{
  "rules": {
    "<rule-id>": {
      "enabled": true,
      "severity": "medium",
      "options": {}
    }
  }
}
```

| Field      | Values                                      | Default                 |
| ---------- | ------------------------------------------- | ----------------------- |
| `enabled`  | `true`, `false`                             | `true`                  |
| `severity` | `"low"`, `"medium"`, `"high"`, `"critical"` | the rule's own default  |
| `options`  | Depends on the rule                         | the rule's own defaults |

Unknown rule IDs, unknown fields and invalid option values are errors. A complete example is in
[`examples/prbuddy.config.json`](../examples/prbuddy.config.json).

### Reporting thresholds

A repository can hide findings it does not want to see:

```json
{
  "report": {
    "minSeverity": "medium",
    "minConfidence": 0.7
  }
}
```

| Field           | Values                                      | Default | Meaning                                |
| --------------- | ------------------------------------------- | ------- | -------------------------------------- |
| `minSeverity`   | `"low"`, `"medium"`, `"high"`, `"critical"` | `"low"` | Findings less severe are not reported  |
| `minConfidence` | 0 to 1                                      | `0`     | Findings less certain are not reported |

Both limits are inclusive. Rules still run; only reporting changes. The comment states how many
findings were hidden, so a reader can tell that something was left out. A severity set for a rule
in `rules` is applied before the threshold.

### AI review

```json
{
  "ai": { "enabled": true }
}
```

Off by default. When it is on **and** the operator of the service has configured a model provider,
the pull request's title, description and visible diff lines are sent to that provider, and its
suggestions appear in their own section of the comment. They are reported under the ID
`ai-review` with a fixed confidence of 0.5, so `report.minConfidence` above 0.5 hides them. What
is sent, what never is, and how replies are checked: [DESIGN-AI.md](DESIGN-AI.md).

No provider is included yet, so today this setting has no effect.

`"lineComments": true` beside `enabled` also puts verified suggestions on their lines. It is off by
default and works **in runner mode only**: the hosted service accepts it and does nothing with it.
See [RUNNER.md](RUNNER.md), section 9.

### Who reviews

```json
{
  "review": { "mode": "runner" }
}
```

`hosted`, the default, means the PR Buddy service reviews the repository. `runner` means a
GitHub Action in the repository's own CI does, and the service then leaves the repository alone:
[RUNNER.md](RUNNER.md). A repository is never reviewed by both. Like the rest of this file, the
setting is read at the pull request's base commit, and a file that is invalid anywhere means
`hosted`.

### Dependency advisories

```json
{
  "dependencies": { "enabled": false }
}
```

On by default, and **in runner mode only**: the hosted service accepts the setting and does not
check. PR Buddy asks GitHub which dependency versions the pull request adds or changes to have a
published advisory, and lists them in their own section. This is not a rule: `rules` and
`report` do not apply to it. What it needs and shows: [RUNNER.md](RUNNER.md), section 10.

### Code scanning alerts

```json
{
  "codeScanning": { "enabled": true }
}
```

Off by default, and **in runner mode only**: the hosted service accepts the setting and does not
ask. PR Buddy lists the open alerts GitHub code scanning has for the pull request, in their own
section. These are not rules: `rules` and `report` do not apply to them. The workflow needs one more
permission: [RUNNER.md](RUNNER.md), section 11.

### Glob patterns

Options that select files take glob patterns matched against the path from the repository root,
for example `src/services/user.service.ts`.

| Syntax  | Matches                                               | Example                   |
| ------- | ----------------------------------------------------- | ------------------------- |
| `*`     | Any characters within one folder or file name         | `src/*.ts`                |
| `?`     | Exactly one character within one folder or file name  | `file-?.ts`               |
| `**`    | Zero or more folders, when it is a whole path segment | `**/*.test.ts`, `docs/**` |
| `{a,b}` | Either alternative; groups can be nested              | `**/*.{ts,tsx}`           |

Everything else is literal, including `[`, `]`, `(`, `)` and `!`. Matching is case-sensitive, a
pattern must match the whole path, and `*` also matches names that start with a dot. There is no
escape character and no negation.

Limits: 100 patterns per option, 256 characters per pattern, and at most 64 combinations from the
brace groups of one pattern.

## pr-description

Reports a pull request whose description is missing or too short to explain the change.

**How it decides.** HTML comments and Markdown heading lines are removed from the description,
because they are usually an unfilled pull request template. Whitespace is collapsed. If fewer than
`minLength` characters remain, the rule reports.

| Option      | Type            | Default | Meaning                               |
| ----------- | --------------- | ------- | ------------------------------------- |
| `minLength` | integer, 1–5000 | `30`    | Fewest meaningful characters accepted |

**Example finding**

> The pull request description is too short to explain the change.
>
> - Description length: 7 characters, not counting headings and HTML comments
> - Configured minimum: 30 characters

**Limitations.** Length is a proxy for usefulness: thirty characters of filler pass. Template text
that is not a heading or a comment, such as checklist items, is counted as the author's own.

## max-changed-files

Reports a pull request that changes more files than the configured maximum. Large pull requests
are reviewed less carefully.

**How it decides.** Every changed file counts once, whatever its status, unless it matches an
`exclude` pattern.

| Option     | Type            | Default                   | Meaning                                 |
| ---------- | --------------- | ------------------------- | --------------------------------------- |
| `maxFiles` | integer, 1–3000 | `30`                      | Largest file count that is not reported |
| `exclude`  | glob patterns   | package-manager lockfiles | Files that do not count                 |

The default exclusions are `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`,
`pnpm-lock.yaml`, `bun.lock` and `bun.lockb` in any folder. Setting `exclude` replaces this list.

**Example finding**

> The pull request changes 42 files, more than the configured maximum of 30.
>
> - Changed files counted: 42
> - Configured maximum: 30
> - Files excluded from the count: 1

**Limitations.** File count ignores the size of each change: forty one-line edits are reported and
one two-thousand-line file is not.

## missing-test-changes

Reports a pull request that edits source files without editing any file that matches the
repository's test conventions.

**This is a signal, not proof.** Existing tests may already cover the change. The finding says so,
and it is reported with a confidence of 0.6 rather than 1.

**How it decides.**

1. Consider only files whose content was edited. Removed files, pure renames and mode-only changes
   are ignored.
2. If any of them matches `testPatterns`, report nothing.
3. Otherwise report if any of them matches `sourcePatterns` and does not match `ignorePatterns`.

| Option           | Type                        | Default                                                                                      |
| ---------------- | --------------------------- | -------------------------------------------------------------------------------------------- |
| `sourcePatterns` | glob patterns, at least one | JavaScript and TypeScript files                                                              |
| `testPatterns`   | glob patterns, at least one | `*.test.*` and `*.spec.*` script files; anything under `__tests__`, `test`, `tests` or `e2e` |
| `ignorePatterns` | glob patterns               | Type declarations (`*.d.ts`), `*.config.*` and `*.stories.*` script files                    |

"Script files" means the extensions `js`, `jsx`, `mjs`, `cjs`, `ts`, `tsx`, `mts` and `cts`.
Setting an option replaces its default list.

**Example finding**

> The pull request edits 2 source files but no test files. This is a signal, not proof: existing
> tests may already cover the change.
>
> - Edited source files: src/services/user.service.ts, src/routes/users.ts
> - Test file patterns checked: `**/*.{test,spec}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}`, `**/__tests__/**`, `**/{test,tests,e2e}/**`

**Limitations.** The rule looks at file names only. It cannot tell whether an edited test
exercises the edited source, and one edited test file silences it for the whole pull request.

## max-changed-lines

Reports a pull request that adds and removes more lines than the configured maximum. It
complements `max-changed-files`: one file with two thousand changed lines is as hard to review as
forty small edits.

**How it decides.** The added and removed lines of every changed file are summed, leaving out
files that match an `exclude` pattern.

| Option     | Type               | Default                   | Meaning                                 |
| ---------- | ------------------ | ------------------------- | --------------------------------------- |
| `maxLines` | integer, 1 or more | `1000`                    | Largest line count that is not reported |
| `exclude`  | glob patterns      | package-manager lockfiles | Files whose lines do not count          |

**Limitations.** Line counts come from GitHub and include moved code and reformatting.

## debug-statements

Reports debugging statements on lines a pull request adds, and points at each line.

**How it decides.** For each added line of a checked file, it looks for a call to one of the
configured `console` methods, or a `debugger` statement on a line of its own. Lines that start as
a comment, and lines longer than 1,000 characters, are skipped. Lines that were only moved or
left unchanged are not looked at.

| Option           | Type          | Default                                 | Meaning                        |
| ---------------- | ------------- | --------------------------------------- | ------------------------------ |
| `consoleMethods` | method names  | `log`, `debug`, `trace`, `table`, `dir` | `console` methods that count   |
| `include`        | glob patterns | JavaScript and TypeScript files         | Files that are checked         |
| `exclude`        | glob patterns | test files                              | Files that are not checked     |
| `maxFindings`    | integer, 1–50 | `10`                                    | Statements reported one by one |

`console.warn` and `console.error` are not reported by default. Statements beyond `maxFindings`
are counted in one further finding.

**Confidence 0.9.** The rule matches text. A `console.log(` inside a string or a template would
be reported too.

**The line is not quoted.** The finding names the statement and its location. Findings are stored
and published; source code is not.

**Limitations.** JavaScript and TypeScript only. A command-line tool that prints with
`console.log` on purpose will be reported: exclude its files or change `consoleMethods`.

## credential-files

Reports added or edited files whose names say they usually hold credentials.

**How it decides.** A file that still exists after the change is reported if its path matches one
of `patterns` and none of `allow`. Only the name is checked. Removing such a file is not reported.

| Option        | Type          | Default                                                                                                                                                       |
| ------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `patterns`    | glob patterns | `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`, `.netrc`, `.pgpass`, in any folder |
| `allow`       | glob patterns | `.env.example`, `.env.sample`, `.env.template`, `.env.dist`                                                                                                   |
| `maxFindings` | integer, 1–50 | `10`                                                                                                                                                          |

**Confidence 0.8.** A name suggests what a file holds; it does not prove it.

**Limitations.** It does not read file contents, and a harmless file with an alarming name is
reported. Contents are the subject of [`hardcoded-secrets`](#hardcoded-secrets).

## hardcoded-secrets

Reports text on added lines that looks like a credential, and points at each line.

**The value is never repeated.** The finding names the kind of credential and its location. It
holds no part of the value, nor the name it was assigned to: findings are stored and published.

**How it decides.** Each added line is checked for these formats, in every file:

| Kind                  | What is looked for                                                                                                                                                 | Confidence |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| AWS access key ID     | `AKIA` or `ASIA` and 16 capital letters or digits                                                                                                                  | 0.9        |
| GitHub token          | `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` or `github_pat_` and at least 36 characters                                                                                 | 0.9        |
| GitLab token          | `glpat-`, `gldt-`, `glptt-` or `glrt-` and at least 20 characters                                                                                                  | 0.9        |
| Slack token           | `xoxb-`, `xoxp-`, `xapp-`, `xwfp-` or `xoxe-` and at least 20 characters                                                                                           | 0.9        |
| Stripe live key       | `sk_live_`, `rk_live_` or `sk_org_live_` and at least 20 characters                                                                                                | 0.9        |
| npm access token      | `npm_` and at least 36 characters                                                                                                                                  | 0.9        |
| Anthropic API key     | `sk-ant-` and at least 40 characters                                                                                                                               | 0.9        |
| OpenAI API key        | `sk-proj-`, `sk-svcacct-` or `sk-admin-` and at least 40 characters; an older `sk-` key by the marker inside it                                                    | 0.9        |
| Private key           | The opening line of a PEM, OpenSSH or PGP private key, at the end of a line or followed by an escaped line break and key text; a header alone in quotes is ignored | 0.9        |
| Google API key        | `AIza` and 35 characters                                                                                                                                           | 0.7        |
| Credential assignment | A literal value assigned to a name that ends in password, secret, token, API key or similar                                                                        | 0.5        |

An assignment counts when the value is in quotes on the same line, or, in `.env`, YAML,
properties, INI and similar files, when it is the rest of the line. The value must contain a
letter and a digit, no spaces, and at least 8 characters for a password or secret, 16 for a token
or key. Assignments are reported with severity medium unless the rule's severity is configured.

Skipped as placeholders: values with words such as example, changeme, placeholder, dummy or
`your-`; four x's in a row; one character repeated; counting sequences; and, for assignments,
template expressions such as `${NAME}` or `<your-key>`, references such as `process.env.NAME`,
addresses and paths, and values that contain the word password or secret.

| Option              | Type            | Default                                                                     | Meaning                                                |
| ------------------- | --------------- | --------------------------------------------------------------------------- | ------------------------------------------------------ |
| `exclude`           | glob patterns   | none                                                                        | Files that are not checked at all                      |
| `checkAssignments`  | `true`, `false` | `true`                                                                      | Whether assignments are checked; formats always are    |
| `assignmentExclude` | glob patterns   | tests, fixtures, documentation, lockfiles and templates like `.env.example` | Files in which assignments are not checked             |
| `maxFindings`       | integer, 1–50   | `10`                                                                        | Findings listed one by one; at most 5 of them per file |

The most certain findings are listed first. The rest are counted in one further finding.

**What to do with a finding.** Remove the credential and replace it with a new one at its
provider. Deleting the line is not enough: the old value stays in the branch's history.

**Limitations.** This does not replace a dedicated secret scanner. It sees added lines only, one
at a time and up to 5,000 characters of each; it knows the formats above and no others; it does
not find passwords inside addresses or values split over lines; and it never checks whether a
credential works. Firebase documents its Google keys as fine to publish: exclude the file that
holds them. There is no option to add a pattern, on purpose (D-118).

## sensitive-file-changes

Reports changes to files that control how the project is built, deployed, installed or reviewed.
It states a fact, that these files changed; whether the change is right is for a person to judge.

**How it decides.** Any changed file, including a removed one, that matches `patterns`. All
matches are reported together in one finding.

| Option     | Type                        | Default                                                                                                                         |
| ---------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `patterns` | glob patterns, at least one | CI workflows and actions under `.github`, `dependabot.yml`, `pr-buddy.json`, `CODEOWNERS`, Dockerfiles, Compose files, `.npmrc` |

**Limitations.** The list is a starting point. Add your own infrastructure files, such as
Terraform or Kubernetes manifests.

## workflow-risks

Reports risky settings on lines a pull request adds to GitHub Actions workflows
(`.github/workflows/*.yml`, `*.yaml`) and action definitions (`action.yml`, `action.yaml` in any
folder), and points at each line.

**How it decides.** It reads the added lines one by one. Unchanged lines in the diff are used only
to tell whether an added line is part of a script, or of a step that drops its credentials.

| Check                   | Reports an added line that…                                                                                                                                                        | Severity                                     | Confidence |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------- |
| `privileged-trigger`    | adds `pull_request_target` or `workflow_run`                                                                                                                                       | high; `workflow_run` medium                  | 0.8        |
| `script-injection`      | puts text from the event that an outsider can choose (titles, descriptions, comments, branch names, commit messages and authors, wiki page names) into a `run:` or `script:` value | high                                         | 0.8 or 0.5 |
| `write-permission`      | sets `permissions: write-all`, or a scope of the workflow token to `write`                                                                                                         | high for `write-all`; low for a single scope | 0.9 or 0.8 |
| `pull-request-checkout` | checks out the pull request's head with `actions/checkout` where no `persist-credentials: false` is visible on that step, or sets `allow-unsafe-pr-checkout: true`                 | medium; high for the setting                 | 0.6 or 0.9 |
| `unpinned-reference`    | uses an action or reusable workflow without a full commit SHA, or a `docker://` image without a digest. Local references are not reported                                          | medium                                       | 0.9        |
| `inherited-secrets`     | sets `secrets: inherit`                                                                                                                                                            | medium                                       | 0.9        |

`privileged-trigger`, `write-permission` and `inherited-secrets` apply to workflows only. A
severity set for the rule replaces all of these.

| Option           | Type          | Default | Meaning                                      |
| ---------------- | ------------- | ------- | -------------------------------------------- |
| `disabledChecks` | check names   | none    | Checks that are switched off                 |
| `exclude`        | glob patterns | none    | Workflow and action files that are not read  |
| `maxFindings`    | integer, 1–50 | `20`    | Risks reported one by one, most severe first |

At most ten risks of one check and severity are listed for one file. Everything beyond the limits
is counted in one further finding.

**Confidence.** Every check matches text. `script-injection` reports 0.8 when the diff shows that
the line is in a script, and 0.5 when the start of the block is not in the diff; the message then
says "may be a script".

**The line is not quoted.** The finding names the kind of risk, and a trigger, a scope or a kind of
value from a fixed list. It never repeats an action's name or an expression.

**Next to `sensitive-file-changes`.** That rule says once that build files changed and that their
owner should look. This one says what a particular line adds, and nothing when it recognises
nothing.

**What to do.** GitHub explains each risk in its
[secure use reference](https://docs.github.com/en/actions/reference/security/secure-use). Pin
actions to a full commit SHA with the version in a comment, as this repository does; Dependabot
keeps such pins current. If your repository uses GitHub's workflow lockfile instead, switch
`unpinned-reference` off: the rule cannot see a lockfile.

**Limitations.**

- No finding does not mean that a workflow is safe. The rule sees the diff, not the file: a new
  line that is risky only together with an old one is missed.
- It is not a YAML parser. Steps written on one line (`- { uses: … }`), a value on the line after
  its key, and expressions split over lines are missed. Only the first 1,000 characters of a line
  are read.
- When the start of a script is not in the diff, a script line that looks like `key: value` is
  taken for YAML and not reported.
- Untrusted text that reaches a script through a step output, an input or `github.ref_name` is not
  followed.
- A line that was only moved or indented counts as added.

## Writing a rule

```ts
import { createBuiltinRegistry, createReviewEngine, defineRule } from "@pr-buddy/review-engine";
import { z } from "zod";

const noEnvFiles = defineRule({
  id: "no-env-files",
  version: "1.0.0",
  description: "Reports environment files that are part of a pull request.",
  defaultSeverity: "high",
  optionsSchema: z.strictObject({}),
  run: (context) =>
    context.files
      .filter((file) => file.status !== "removed" && file.path.endsWith(".env"))
      .map((file) => ({
        message: "An environment file is part of the pull request.",
        evidence: [{ label: "File", value: file.path }],
        filePath: file.path,
      })),
});

const engine = createReviewEngine({ registry: createBuiltinRegistry().register(noEnvFiles) });
```

Requirements for a rule:

- A pure function of `context` and `options`: no I/O, no shared state, nothing executed from the
  reviewed repository.
- At least one piece of evidence per finding.
- A `filePath` only for a changed file, and a `line` only for an added or unchanged line shown in
  that file's patch. The engine removes anything else.
- A message that claims no more than the evidence shows.
- Positive, negative and edge-case tests.
- A new `version` whenever behaviour changes.
