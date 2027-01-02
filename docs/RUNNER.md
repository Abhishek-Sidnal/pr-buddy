# PR Buddy as a GitHub Action (runner mode)

How to review a repository's pull requests with PR Buddy inside the repository's own CI, with no
PR Buddy service involved. Design: [DESIGN-RUNNER.md](DESIGN-RUNNER.md).

> **Status: phase 1 was released in `v0.4.0`, and the AI review of phases 2, 3 and 5 in `v0.5.0`. The
> AI review was tried on a real repository with one model on 2027-01-02.** The Action runs PR Buddy's
> deterministic rules and posts one summary comment. It can also ask an AI model that reads the
> repository (section 9). What has been tried on a real repository, and what has not, is in
> [TRACKER.md](TRACKER.md) under Milestone 7. It is not yet described as generally available:
> see the open checks in DESIGN-RUNNER.md, section 19.

## 1. What you get

- The same rules as the hosted service ([RULES.md](RULES.md)), run on GitHub's runner.
- One summary comment on the pull request, updated on each push and never repeated.
- A job summary that says what was found, or which gate stopped the run.
- Nothing from the pull request is installed, built or run, and no checkout is needed.

It never approves, requests changes, blocks or merges.

## 2. Turn it on

Two changes, both on the repository's **default branch**.

**1. Select runner mode** in `.github/pr-buddy.json`:

```json
{
  "review": { "mode": "runner" }
}
```

**2. Add the workflow.** Copy [`examples/runner-workflow.yml`](../examples/runner-workflow.yml) to
`.github/workflows/pr-buddy.yml`, and replace `<full commit SHA>` with the commit of PR Buddy
you want to run. Pin a commit, not a branch: a branch can move.

The mode is read from the pull request's **base** commit, so:

- A pull request that adds or changes `.github/pr-buddy.json` is reviewed by the mode the base
  branch already has. The change takes effect for pull requests opened or updated after it is
  merged.
- Until the base branch says `runner`, the Action does nothing and says so in the job summary.

If the PR Buddy app is also installed on the repository, the hosted service sees the same
setting and stops reviewing that repository. A repository is never reviewed by both.

**If the PR Buddy app is installed too, its service must know about runner mode first.** A
service older than this feature treats `review.mode` as an unknown setting, calls the file
invalid and reviews the repository as before, beside the Action. Upgrade the service, then
select runner mode.

## 3. Permissions

| Permission              | Why                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `contents: read`        | To read `.github/pr-buddy.json` at the base commit, and GitHub's dependency review |
| `pull-requests: write`  | To read the pull request and write comments                                        |
| `security-events: read` | Only for code scanning alerts, if you switch them on (section 11)                  |
| `id-token: write`       | Only to report to a PR Buddy service, if you name one (section 12)                 |

No other permission is needed. Do not use `pull_request_target`: the Action refuses to run on
it, because that event gives a repository's secrets to a run that handles code from a fork.

## 4. What stops a run

Each of these ends the run early, with a line in the job summary and a passing job.

| Gate                                  | What happens                                      |
| ------------------------------------- | ------------------------------------------------- |
| The base branch is not in runner mode | Nothing. The summary says how to select it        |
| The pull request is closed or merged  | Nothing                                           |
| The pull request is a draft           | Nothing, until it is marked ready                 |
| This commit was already reviewed      | Nothing: the comment names the commit it reviewed |
| A newer commit arrived during the run | The result is dropped; the newer run publishes    |

A push that changes fewer than 50 lines of code since the last review is reported as a small
re-push. The rules run again anyway: they cost nothing, and the comment must not keep a finding
the push removed. A small re-push asks no AI model; see "After a push" in section 9.

The job **fails** when the configuration at the base commit cannot be read at all, or when
GitHub refuses a request. It then publishes nothing.

## 5. Pull requests from forks

GitHub gives a fork's pull request a token that cannot write. PR Buddy still runs the rules, and
puts the findings in the job summary when it cannot comment. Nothing is loosened to change that.

## 6. The comment

It appears as **GitHub Actions**, because it is written with the workflow's own token. PR Buddy
only ever updates a comment that carries its marker and was written by that identity. It never
edits a person's comment, or another automation's.

A pull request with no findings gets no comment. If an earlier comment exists, it is updated to
say that nothing is left.

## 7. Differences from the hosted service

|                                 | Hosted                   | Runner                                   |
| ------------------------------- | ------------------------ | ---------------------------------------- |
| Rules                           | The same                 | The same                                 |
| Summary comment                 | Yes, as the PR Buddy app | Yes, as GitHub Actions                   |
| Line comments for rule findings | Yes                      | No                                       |
| Line comments for AI findings   | No                       | Optional (section 9)                     |
| AI review                       | Optional, the diff only  | Optional, with reading                   |
| Advisories about dependencies   | No                       | Yes (section 10)                         |
| Code scanning alerts            | No                       | Optional (section 11)                    |
| History and dashboard           | Yes                      | With a service, if reported (section 12) |
| Runs where                      | The service              | The repository's CI                      |

## 8. Limits

- Linux runners only: the Action is a container.
- The image is built at the start of each run. In the first real runs a whole job, build included,
  took 34 to 39 seconds.
- The Action pins its own base image by digest; you pin the Action by commit.

## 9. AI review (optional)

Released in `v0.5.0`. Tried on real pull requests with one model on 2027-01-02. With it, a model reviews the pull
request and may **read the rest of the repository** to check what a diff cannot show: who calls
something that changed, or how something that is used is defined.

### Turn it on

Three things, all needed. Without any one of them the rules run alone and the job summary says
which is missing.

1. **The repository allows it.** On the default branch, `.github/pr-buddy.json`:

   ```json
   {
     "review": { "mode": "runner" },
     "ai": { "enabled": true }
   }
   ```

2. **The workflow names a provider and passes a key from a secret.** See
   [`examples/runner-workflow.yml`](../examples/runner-workflow.yml). Add the key under
   Settings → Secrets and variables → Actions. Never write it in the workflow file.

   | Provider            | Inputs                                                                      |
   | ------------------- | --------------------------------------------------------------------------- |
   | `anthropic`         | `ai-model`, `ai-api-key`                                                    |
   | `openai`            | `ai-model`, `ai-api-key`                                                    |
   | `azure`             | `ai-model` (the deployment), `ai-api-key`, `ai-base-url` (`…/openai/v1`)    |
   | `bedrock`           | `ai-model`, `aws-region`, and `ai-api-key` or the `aws-*` access key inputs |
   | `openai-compatible` | `ai-model`, `ai-base-url`, and `ai-api-key` if the server needs one         |

   Claude deployed on Azure AI Foundry is reached with Anthropic's API, not Azure's: use
   `anthropic` with the deployment's name as `ai-model` and
   `ai-base-url: https://<resource>.cognitiveservices.azure.com/anthropic`.

3. **The workflow checks out the head commit, without stored credentials:**

   ```yaml
   - uses: actions/checkout@<full commit SHA>
     with:
       ref: ${{ github.event.pull_request.head.sha }}
       persist-credentials: false
   ```

   `ref` matters. By default GitHub checks out a merge commit, whose line numbers can differ
   from the pull request's. PR Buddy verifies the checkout and asks no model if it is at any
   other commit.

### One reviewer, or two specialists and a lead

PR Buddy chooses from the size of the change; there is no setting.

| Change                                                                          | Review                           |
| ------------------------------------------------------------------------------- | -------------------------------- |
| Fewer than 200 changed lines of code, in fewer than 10 files, or only documents | One reviewer                     |
| Anything larger                                                                 | Two specialists, and then a lead |

One specialist looks for defects and one for security weaknesses. The lead then reads the line each
of their suggestions names and tries to prove it wrong. A suggestion is published only if the lead
kept it **and** was really given that line. The comment says how many the lead decided against and
how many it did not check; neither kind is shown. If the lead fails, no AI suggestion is published
for that push.

Documentation, lockfiles, deleted files and files without a diff do not count towards the size.
Your project's own conventions are not checked.

### What the model can do

It gets three tools and nothing else: read lines of a file, find lines that contain an exact
text, and list a folder. It cannot write, run anything or reach the network.

- It never sees `.env` files, private keys, lockfiles or anything under `.git`.
- It never follows a symbolic link.
- Files over 1 MiB and files that are not text are not read.
- **A suggestion is published only if it points at a line the model was actually given**, in the
  diff or by a tool. Anything else is dropped and counted.

Its suggestions appear in the summary comment under "AI suggestions", apart from the rules'
findings and marked as unverified. They can also be put on their lines: see "Comments on lines" below.

### What it costs, and what stops it

The model's provider bills the key's owner. PR Buddy bounds each review:

| Limit                           | One reviewer | Specialists and lead, together |
| ------------------------------- | ------------ | ------------------------------ |
| Requests to the model           | 20, + 1      | 40                             |
| Tokens, as the provider reports | 400,000      | 800,000                        |
| Characters returned by tools    | 400,000      | 400,000                        |
| Time                            | 4 minutes    | 6 minutes                      |

A larger change therefore has about twice the budget of a small one. Tokens are counted
after each reply, so a review can go past that limit by its last requests.

At a limit on requests, tokens or text, the model is asked for the answer it has, and the
comment says that it stopped early.

The comment's notes and the job summary say how many requests were made and how many input and
output tokens the provider reported, for the whole review. The job summary adds tool calls and lines
read and, for a larger change, what each part used. A request the
provider gave no count for, such as one that failed, is named as missing from the total. When
there is nothing to comment on, only the job summary has the numbers.

**To see an estimated cost,** give both prices, for a million tokens, as plain decimal numbers:

| Input             | Meaning                                                     |
| ----------------- | ----------------------------------------------------------- |
| `ai-input-price`  | What a million input tokens of your model cost, like `2.50` |
| `ai-output-price` | What a million output tokens cost, in the same currency     |

PR Buddy knows no prices: take them from your provider and keep them current. The result is an
estimate and names no currency. It prices all input alike, while providers bill input they
cached at other rates, so your bill can differ. If a price is missing or invalid the review runs
as usual, shows no cost and says why.

No model is asked when:

| Situation                                           | What happens                            |
| --------------------------------------------------- | --------------------------------------- |
| The pull request comes from a fork                  | Rules only: a fork receives no secrets  |
| A push changed fewer than 50 lines of code          | Rules only, and the comment says so     |
| The pull request is too large to load completely    | Rules only, and the comment says so     |
| There is no checkout, or not of the head commit     | Rules only, and the comment says so     |
| The provider fails, times out or answers unreadably | The rules' result is published as it is |

### After a push

AI suggestions of an earlier review are not lost and not repeated. The comment shows them in a
section of their own:

| Heading            | What it means                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Still open         | Nothing has shown that it is resolved. Its "Status" says whether the code there changed and whether a model checked again  |
| No longer reported | The code there changed and a model that read it again did not confirm the problem, or the file is gone. Not proof of a fix |
| Withdrawn          | The code there did not change, but a model that read it again did not confirm the problem                                  |

- After a small push no model is asked. Suggestions stay, even at a line you just fixed, until a
  larger push has them checked.
- A larger push has a model look again at suggestions in files that the push touched, within the same
  limits. Suggestions in other files stay open, so a fix made elsewhere is not noticed at once.
- A suggestion is carried for at most 10 pushes without such a look, and at most 20 are carried.
  Those about a whole file or the whole pull request are not. The notes count what was left out.
- After a force-push or a rebase the review starts afresh and says so.
- PR Buddy has no database here: it remembers suggestions in a hidden line at the end of its own
  comment. If you edit or delete that comment, it forgets them.

### Comments on lines

Built, and tried on one real pull request on 2027-01-02. To have AI suggestions on their lines as well, on the
default branch:

```json
{
  "review": { "mode": "runner" },
  "ai": { "enabled": true, "lineComments": true }
}
```

No permission is needed beyond section 3. **Upgrade first:** a version of PR Buddy that does not know
`lineComments` calls the file invalid (see section 10 for what follows).

- The summary comment still lists every suggestion. A line comment is an addition.
- Only new suggestions on a line that the pull request's diff shows: at most 3 on a file and 10 for each
  run, the most severe first. They go out together, as one review.
- Each says that an AI model wrote it and that it is not verified. None offers a change to commit.
- **After a push,** a suggestion that is still open keeps its comment, and nothing is posted again, even
  if you deleted the comment. GitHub moves the comment with its line, or marks it as outdated.
- When a suggestion is no longer reported or withdrawn, its comment is deleted. If someone replied, it
  stays, with a note that it is closed.
- After a force-push, a comment at the line of a new suggestion gets the new text. The others are deleted,
  or marked as closed.
- PR Buddy changes only its own line comments, never those of people, apps or other workflows.
- A comment that GitHub refuses is not tried again. The job summary says how many were posted, kept,
  removed or failed.
- Suggestions that were open before you turned this on get no line comment. Turning it off leaves the
  comments that are there; delete them by hand.

### Saying that a suggestion is not a problem

Built, and tried once on a real pull request on 2027-01-02. It needs "Comments on lines" above, and nothing else. Reply
to PR Buddy's comment on the line with exactly this, and nothing more:

```
pr-buddy: not a problem
```

Capital letters do not matter. Any other word, a quote or a full stop makes it an ordinary reply; put your
reasons in a second one.

- **It counts from the next push that is reviewed.** A reply does not start a run, and running the job again
  for the same commit does nothing.
- The suggestion is then no longer listed as open, no model is asked about it again, and it is not reported
  again in this pull request. The comment and the job summary say how many were marked. PR Buddy does not
  check whether you are right.
- **To undo it,** delete or change the reply. From the next reviewed push on, the suggestion is open again.
- The line comment stays, with your reply. If you delete it, the mark is gone too.

**Who may:** the repository's owner, members of its organisation, and collaborators, as GitHub labels them on
the comment. These labels do not say that someone may write to the repository. Others, bots, and the author of
a pull request from a fork are ignored. If your membership of the organisation is private, GitHub may label
you a contributor for the workflow; then make it public or have yourself added as a collaborator.

**What it does not do:**

- It works for AI suggestions only, never for a rule's finding, an advisory or a code scanning alert.
- A suggestion without a line comment cannot be marked.
- If the code at that place changes, a new problem reported there is shown again.
- After a force-push only a suggestion in the very same words at the same line is recognised.
- It is not remembered for other pull requests, and PR Buddy does not learn from it.
- At most 20 suggestions can be marked on one pull request, and 200 replies are looked at.
- If GitHub does not give the complete list of replies, what was marked before stays marked, nothing new is,
  and the comment says so.

An AI problem never fails the job.

## 10. Advisories about dependencies

Built, and not yet tried against GitHub's real endpoint. On each review PR Buddy asks GitHub which
dependency versions the pull request adds or changes to have a published security advisory. The
comment and the job summary then list, for each: severity, package, version, ecosystem, manifest
and a link to the advisory. It is GitHub's data, labelled as such, and not a rule's finding.

- **No other service is asked,** and no permission is needed beyond section 3.
- **Where it works:** public repositories, and private ones with GitHub Code Security or Advanced
  Security, with the dependency graph on. Elsewhere GitHub refuses, and an existing or needed
  comment carries one note that the check could not be made. The review is otherwise unchanged.
- **To switch it off,** on the default branch: `"dependencies": { "enabled": false }`.
- **Upgrade first.** A version of PR Buddy older than this setting calls the file invalid. An older
  Action then does nothing, and an older hosted service, if its app is installed too, reviews the
  repository as before. Move both to a version that knows the setting before adding it.
- At most 20 advisories are listed; the rest are counted.
- It says that a version is affected, not that your project uses the affected part. No advisory
  listed does not mean that a version is safe.

## 11. Code scanning alerts

Built, and not yet tried with a real alert. If the repository runs CodeQL, Semgrep or another scanner
that uploads its results to GitHub code scanning, PR Buddy can list the open alerts for the pull
request beside its own review. It runs no scanner itself. **Off by default.** To turn it on:

1. In `.github/pr-buddy.json` on the default branch: `"codeScanning": { "enabled": true }`.
2. In PR Buddy's workflow, under `permissions`: `security-events: read`.

For each alert the comment and the job summary show the severity, rule, tool, file, line and a link.
The alert's message is not copied: follow the link. Only alerts on lines of the pull request's diff
are listed, at most 20, and further ones on the diff are counted. Alerts anywhere else are not
mentioned, not even as a number. An alert may be older than the pull request: GitHub
does not say which ones it introduced.

- **Timing.** PR Buddy does not wait for the scanner. It shows what GitHub has at that moment, says
  whether that is about the reviewed commit, and says so if there is no analysis yet. A commit PR
  Buddy has commented on is not reviewed again, so results that arrive later appear only after the
  next push. Without a comment, running the job again asks again. To have them in
  time, put PR Buddy in the scanner's workflow and let its job wait: `needs: <the scanner's job>`,
  with `if: ${{ !cancelled() }}` so that it also runs when the scanner fails.
- **Who can see it.** GitHub shows annotations on a pull request to everyone who can read it, and the
  list of all alerts only to people with write access. A comment is for everyone who can read the pull
  request: it lists alerts on the diff, and gives only the number of the others.
- **Where it works:** public repositories, and private ones with GitHub Code Security or Advanced
  Security. If GitHub refuses, for example because the permission is missing, the comment carries
  one note and the review is otherwise unchanged.
- **Upgrade first**, as in section 10: an older version calls a file with this setting invalid.

## 12. Reporting to a PR Buddy service (optional)

Built, and not yet tried: no real identity token has been requested from GitHub, and no real service
has received a report. If someone runs a PR Buddy service for you, a run can tell it what it found, so
that the review is kept in that service's history. Without this, no PR Buddy service hears of a run.

**What it needs.** All of these:

1. The service's operator has switched on reports from runners.
2. The PR Buddy app is installed on the repository, and an owner of that installation has turned
   reporting on for it in the service's dashboard, under Settings, "Runner reports".
3. In PR Buddy's workflow, the permission and the address:

   ```yaml
   permissions:
     contents: read
     pull-requests: write
     id-token: write
   ```

   ```yaml
   with:
     report-url: https://pr-buddy.example.com
   ```

   The address is `https` and a host, with no path, query or user name.

There is no key to store. GitHub signs a short-lived token that says which repository, pull request and
run this is, made out to that address, and PR Buddy sends it with the report. `id-token: write` lets
the job ask for such tokens; it gives no access to the repository.

| Sent                                                                                  | Never sent                                          |
| ------------------------------------------------------------------------------------- | --------------------------------------------------- |
| The reviewed head and base commit, and when the run started and ended                 | File contents and diffs                             |
| The rules' findings, with file and line, and how each rule ran                        | The pull request's title and description            |
| How many files were skipped or had no readable diff, and what became of the comment   | The text or place of an AI suggestion               |
| For an AI review: provider, model, result, number of suggestions, requests and tokens | The conversation with the model, its key, any price |

**When.** Once, after the comments are written, with 10 seconds for the answer and no second try. A
report that fails changes nothing about the review and never fails the job. A run that did not review
is not reported. Neither is a pull request from a fork, because GitHub gives its run no such token.

**What the job summary says:**

| It says that…                                        | What to do                                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------------- |
| The review was reported                              | Nothing                                                                |
| `report-url` is not valid                            | Give only `https://` and the host                                      |
| The job may not ask for an identity token            | Add `id-token: write` to the workflow's permissions                    |
| GitHub gave no usable identity token                 | Nothing, if it happens once                                            |
| Reporting is not turned on for this repository       | Check the address, and points 1 and 2 above                            |
| The service already had a report of this attempt     | Nothing: the first one was kept                                        |
| The report was not accepted, and the answer's status | Ask the service's operator. Without a status, no answer came           |
| The report is too large, or not in the right form    | Nothing was sent. Too large means over 256 KB, from very many findings |
