# Design: runner mode

How PR Buddy can review a pull request with the whole repository in view, without ever holding
a customer's code. Decisions are in [BRAIN.md](BRAIN.md) (D-096 to D-117, D-124 to D-129, D-133 to D-136 and D-140 to D-147); threats and controls
in [SECURITY.md](SECURITY.md), section 6G.

**Status on 2026-10-11: phase 1 is released in `v0.4.0`; phase 2 is built and has not passed its
gate.** Phase 3a, specialists and a lead, was built on 2026-12-25 on the maintainer's instruction
with that gate still open (D-126), and so were phase 3b, re-reviews (D-133), and phase 5, AI line comments (D-140).
A person's "not a problem" (section 11.3) was added the same day, outside the phases (D-144). All three changes of phase 2 exist and are tested: the tools, the loop with each
provider's adapter, and the reviewer with its filter, wired into the Action. **No real provider
has been asked and no real workflow has run it**; that is the gate (section 18). Phase 2 began
on the maintainer's instruction with two items of phase 1's gate still unverified (D-111). What
was tried is in [TRACKER.md](TRACKER.md). How to use the Action: [RUNNER.md](RUNNER.md).

## 1. The problem

The hosted service sees a pull request's diff and nothing else. It cannot follow a call into
another file, notice a broken caller, or tell that a helper already exists. Giving it more would
mean cloning customers' repositories onto the operator's server and letting a model search
them: the operator would hold source code, need a sandbox, and need far larger machines.

## 2. The answer, and what was decided

Run the deep review **where the code already is**: in the repository's own CI, as a GitHub
Action.

```
                     hosted mode (the default)              runner mode (opt-in)

 runs on             the operator's server                  the repository's CI runner
 sees                the diff                               the whole checkout
 AI key              stored encrypted by the service        a secret of the repository
 compute             the operator's                         the repository's Actions minutes
 code leaves for     the AI provider only                   the AI provider only
```

The two are **alternatives**. Runner mode is not a layer on top of hosted mode, and a
repository never gets both reviews for one event (section 4).

| #   | Decision                                                                                     | Record |
| --- | -------------------------------------------------------------------------------------------- | ------ |
| 1   | PR Buddy's own bounded tool loop over each provider's API. No vendor agent toolkit.          | D-097  |
| 2   | AI findings may be line comments in runner mode: off by default, verified ones only, capped. | D-101  |
| 3   | Comments are posted with the workflow's token and appear as GitHub Actions.                  | D-102  |
| 4   | The AI key is a repository or organisation Actions secret. The service never hands one out.  | D-104  |
| 5   | The Action is for the public, MIT-licensed repository, and is not called generally available | D-107  |
|     | until the checks of section 19 have been made.                                               |        |

Two more follow from the review of this design: dashboard reporting waits until the standalone
Action has proved itself (D-106), and suggested code changes are out of scope until designed
separately (D-108).

Nothing is taken from any other reviewer's source, prompts, rules or configuration. Runner mode
is written for PR Buddy from this design, on PR Buddy's own packages.

## 3. Trust boundaries

**Untrusted, always:** the checkout; the pull request's title, description, commits, file names
and contents; the repository's configuration as proposed by the pull request; every character
a model returns.

**Trusted:** the Action's own code, which comes from PR Buddy at a pinned release or commit and
never from the pull request; the configuration at the pull request's **base** commit; what
GitHub's API says about the pull request; the workflow's secrets.

```
 pull request (untrusted) ──► checkout ──► read-only tools ──► model (untrusted output)
                                                │                     │
            base commit (trusted) ──► config    │ record of what      ▼
                                                └─ was read ──► filter in code ──► comment
```

Prompts ask the model to behave. They are not the boundary. The boundary is code: what the
tools can do, what the filter lets through, and what the workflow's token may touch.

## 4. Choosing a mode, and never both

In `.github/pr-buddy.json`, read at the pull request's **base** commit and validated against
PR Buddy's configuration schema:

```json
{ "review": { "mode": "runner" } }
```

| What the base commit says    | The hosted service                                            | The Action             |
| ---------------------------- | ------------------------------------------------------------- | ---------------------- |
| No file, or no `review.mode` | reviews                                                       | refuses, and says why  |
| `"hosted"`                   | reviews                                                       | refuses, and says why  |
| `"runner"`                   | skips, and records the reason                                 | reviews                |
| A file that fails validation | reviews with defaults, as today, and says the file is invalid | refuses, and says why  |
| The file cannot be fetched   | fails the review, as today                                    | fails; no rules, no AI |

- Each row has **at most one** reviewer. An invalid file never activates both, and never
  activates runner mode.
- The Action reviews only on an explicit, valid `"runner"`. When it cannot establish the mode
  it does nothing that costs money or publishes anything, and fails visibly.
- A pull request cannot switch the mode for its own review, because its own copy of the file is
  never read.
- Neither side needs the other to be reachable. The Action works with no PR Buddy service,
  account or dashboard anywhere (D-105).

## 5. What a run does

```
pull_request event in the repository's CI
  │
  ├─ 1 mode             the configuration at the base commit must say "runner"
  ├─ 2 gates            no model cost (section 6)
  ├─ 3 collect          the changed files and their diffs
  ├─ 4 rules            the same deterministic rules as the hosted service
  ├─ 4a dependencies    GitHub's advisories for the versions the change adds (D-130)
  ├─ 4b replies         if line comments are on: what people called not a problem (section 11.3)
  ├─ 5 AI review        from phase 2: read-only tools over the checkout (sections 8, 9)
  ├─ 5a code scanning   if switched on: the alerts GitHub has now, no waiting (D-138)
  ├─ 6 filter           code decides what is published (section 10)
  ├─ 7 publish          one summary comment; line comments if turned on (section 11)
  └─ 8 job summary      what was found, which gates stopped it, what failed, tokens used
```

Nothing from the pull request is executed: no package installation, build, test, linter, script
or binary. Those would need a security design of their own.

## 6. Gates

Each is checked before any request to a model. Each ends the run with a line in the job summary
that says why.

| Gate          | Stops when                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------ |
| State         | The pull request is closed, merged or a draft                                              |
| Same commit   | PR Buddy's summary comment already names this head commit                                  |
| Size          | More files or more diff than the limits allow: the rules run on what fits, AI does not run |
| Small re-push | A push after a review changed fewer code lines than the threshold: AI does not run (D-109) |
| No key        | No AI key is available, as for a fork's pull request: rules only                           |
| No checkout   | There is no checkout, or it is not at the head commit: rules only (section 8.1, D-112)     |

The gates on the pull request's state and on a repeated commit end the run. The gates on size
and on a small re-push end only the part that costs money: **the rules always run** on a pull
request that is open, ready and at a new commit. They are free, and a comment that kept a
finding the push had removed would be wrong (D-109). After a small re-push, AI suggestions of the
earlier review are carried forward and marked as such (section 11.1). A push whose size cannot be
measured, as after a rebase, counts as large.

The "same commit" gate reads PR Buddy's own comment. A pull request with no findings has no
comment, so a second run for the same commit runs the rules again and still publishes nothing.

## 7. GitHub events and permissions

**Events:** `pull_request` with `opened`, `synchronize`, `reopened` and `ready_for_review`.
Never `pull_request_target`.

| Phase | Workflow permission     | Why                                                    |
| ----- | ----------------------- | ------------------------------------------------------ |
| 1     | `contents: read`        | Read `.github/pr-buddy.json` at the base commit        |
| 1     | `pull-requests: write`  | Read the pull request and its files; write the comment |
| 2     | (none added)            | The dependency check uses `contents: read`             |
| 2     | (none added)            | The checkout uses `contents: read`                     |
| 2     | `security-events: read` | Only when code scanning alerts are switched on (D-137) |
| 4     | `id-token: write`       | Only when reporting to a service is turned on          |
| 5     | (none added)            | Line comments use `pull-requests: write`               |

No other permission is asked for, and none is widened to make a fork's pull request work.

**Phase 1 needs no checkout.** The changed files and their diffs come from GitHub's API, as in
hosted mode, so no contributor code is on the runner at all. From phase 2 the head commit is
checked out for reading, without stored credentials, and still never executed. The workflow
does that with its own step (section 8.1); a repository that leaves the step out keeps the
rules-only review.

A workflow should also set a concurrency group per pull request, so that a newer push cancels
an older run instead of racing it to the comment.

## 8. The tools (from phase 2)

The model starts from the diff and may ask for more through three tools, implemented by the
runner in `apps/runner/src/tools`. The hosted service has no tools and is never given any
(D-114).

| Tool         | Returns                                             | Refuses                               |
| ------------ | --------------------------------------------------- | ------------------------------------- |
| `read_file`  | A range of lines of one file                        | Ranges and files over the size limits |
| `search`     | Lines containing a plain string, with file and line | Patterns; it is a literal string only |
| `list_files` | Paths under a folder                                | More entries than the limit           |

For **every** call, enforced in code:

- The path is resolved against the checkout's root. Anything that leaves it is refused,
  including through `..` and through a symbolic link.
- Credential and other sensitive files are refused, by one policy kept in one place and shared
  with the hosted reviewer.
- Limits apply per file, per response, to the total returned in a review, to the number of
  steps, to tokens, and to wall-clock time.
- The exact path and lines returned are recorded.
- There is no tool that writes, runs a process or opens a network connection, and no tool can
  read the environment.

When a limit is reached, the review stops, what was verified so far is published, and the
comment says that it stopped early.

### 8.1 The checkout

The workflow checks the repository out; the Action does not, and runs no `git`. Two things are
asked of that step:

```yaml
- uses: actions/checkout@<full commit SHA>
  with:
    ref: ${{ github.event.pull_request.head.sha }}
    persist-credentials: false
```

- **`ref` must be the head commit.** For a pull request GitHub checks out a merge commit by
  default. Its line numbers can differ from the head commit's, and the diff, the read record and
  every finding are in the head commit's numbers.
- **`persist-credentials: false`** keeps the workflow's token out of `.git/config`. The tools
  refuse everything under `.git` anyway.

The runner does not take this on trust. It reads `.git/HEAD` as a file and compares it with the
head commit GitHub's API reports. If there is no checkout, or it is at another commit, **no model
is asked**: the rules run as in phase 1 and the job summary says why (D-112).

### 8.2 How a path is checked

In this order, by `resolveInCheckout`:

1. Longer than 1,000 characters, or holding a NUL or a backslash: refused.
2. Starting with `/`, or with a `..` segment anywhere: refused. `..` is not resolved first.
3. Protected by name: refused. That is anything under a folder named `.git`, and every file the
   hosted reviewer never sends (`isNeverSentPath`: credential files other than templates, and
   lockfiles). Names are compared in lower case as well.
4. Not there: refused.
5. **A symbolic link, or a path through one: refused, wherever it points** (D-113). The path's
   real location must be the path itself.

A refusal is fixed text. It never repeats the path, and a tool that refuses records nothing.

`search` and `list_files` walk folders with the same checks: a link is never followed or opened,
`.git` is never entered, and a protected file is never read. `list_files` shows a protected
file's name, because a name is not its content; `read_file` then refuses it.

A file larger than 1 MiB, or holding a NUL byte, is not text for a review and is not read.

### 8.3 What counts as read

`read_file` records the lines it returned, and `search` the matching lines it returned.
`list_files` records nothing. A line is recorded only after the answer that carries it fitted in
the review's budget, so the record never runs ahead of what the model received. The lines of the
diff that the prompt carries are added to the same record in the change that builds the reviewer.

### 8.4 The loop

`runToolLoop`, in `packages/ai-reviewer`, holds the conversation. It knows no provider and no
tool: it is given both.

```
send the pull request ──► reply asks for tools? ──no──► that reply is the answer
        ▲                        │ yes
        │                 run each tool, in order
        └── answers ◄─────  (unknown tool, a tool that fails, too many: a refusal)
```

- **Steps.** At most 20 requests to the model. A reply may ask for several tools; 8 are served
  and the rest refused.
- **Tokens.** The provider's own counts are added up over the requests. At 400,000 the loop
  stops asking for tools. A provider that reports no counts cannot be limited this way; the
  limits on steps and on tool output still hold.
- **Time.** 4 minutes for everything. The request in flight is told to stop.
- **The closing request.** When steps, tokens or the tool budget run out, the model is asked
  once more, with a fixed sentence, for the answer it can give from what it has read. A tool
  request in that reply is ignored. So a limit costs depth, not the whole review (D-116).
- **A reply that says nothing.** A reply with neither text nor a tool request is not an answer.
  The same request is made once more, as one more step. If the conversation still ends on such
  a reply, it has failed as `invalid-response` (D-156).
- **A model's reasoning.** Where a provider returns reasoning blocks that it wants back, the
  adapter sends them back unchanged with the reply they came in. Only Anthropic's adapter does
  this today. They are never logged, stored or published (D-156).
- **When time runs out, or the provider fails or answers malformed,** there is no answer. The
  result says which, by a fixed word and the error's name; nothing of a reply or of an error's
  message is kept.
- **A tool cannot break the loop.** A tool that throws is reported to the model as failed, in
  fixed words. Its error is not passed on: it could quote a path.

The loop never rejects. What it returns is the model's last reply as text, which is untrusted
input for the filter of section 10, and counts: requests, tool calls, tokens, time.

## 9. Depth follows size

Built as phase 3a (D-126 to D-129) and tested with a scripted model. Both shapes were asked of one
real model on 2027-01-02 (TRACKER.md, "Live runs with a real model").

| Change                                                              | Review                           |
| ------------------------------------------------------------------- | -------------------------------- |
| Fewer than 200 changed code lines, in fewer than 10 files with code | One reviewer, as in phase 2      |
| Anything larger                                                     | Two specialists, and then a lead |

Code decides, in `chooseReviewShape`, from the size alone. Added and removed lines count.
Documentation, never-sent files, deleted files and files without a diff do not, so a change to
documentation only always gets one reviewer. No setting and no text has a say.

```
             ┌─► defects  ──► filter ─┐                                        ┌─► kept
 diff ───────┤                        ├─► candidates c1, c2 … ──► lead ──► code ├─► rejected (counted)
             └─► security ──► filter ─┘   (no code with them)   reads  decides └─► unchecked (counted)
```

- **Specialists.** One looks for defects, one for security weaknesses. Each has its own fixed
  instructions, the same first message as the single reviewer, the same tools and a read record
  of its own. Its findings go through the filter of section 10 against that record, by the same
  function the single reviewer uses.
- **Candidates.** What passed, and names a file and a line, gets an identifier from code. Exact
  repeats are dropped.
- **The lead** is given the candidates, and the names and added line ranges of the changed files,
  as one JSON document. It is given no code, title or description. It reads what each candidate
  points at, tries to prove it wrong, and answers "keep" or "drop" for each identifier.
- **Code** publishes a candidate only if the lead kept it and the lead's own record holds its
  line. It is published as it left the filter: the lead cannot reword it, change its severity or
  add another. Of several kept on one line, the most severe stays.

| What the lead does                                    | What happens to the candidate |
| ----------------------------------------------------- | ----------------------------- |
| Keeps it, having been given its line                  | Published                     |
| Drops it, having been given its line                  | Rejected, and counted         |
| Decides either way without having been given its line | Unchecked, and counted        |
| Says nothing about it, or something malformed         | Unchecked, and counted        |
| Says both                                             | "Drop" holds                  |
| Decides about an identifier that was not given        | Ignored                       |
| Fails, runs out of time or answers something else     | Every candidate is unchecked  |

An unchecked candidate is **not published** (D-128). The comment and the job summary say how many
were rejected and how many unchecked, and never what they said.

One specialist that fails does not stop the other or the lead; the comment names the part that is
missing. The review as a whole counts as failed when every specialist failed, or when there were
candidates and the lead did not complete.

**The project's own conventions** were to have a specialist too. It is left out: the text that
states a convention is written by people who do not instruct the model, and may be changed by the
pull request under review (D-129).

## 10. Code decides what is published

1. **Shape.** A finding must match the schema or it is dropped.
2. **Location.** The file must exist in the repository and the line must be a real one.
3. **Read evidence.** The location must be in the record of what the reviewer read in this run.
   The model saying that it looked is not evidence (D-099).
4. **Lead's decision,** in the larger shape: kept by the lead, and in the lead's own record too.
5. **Duplicates** of a rule finding, or of each other, are dropped. In the larger shape a rule's
   place is dropped before the lead, and a second finding on one line after it.
   A finding at the place of an earlier one is that one (section 11.1).
6. **Limits** on findings and on line comments; the rest are counted.
7. **Safe rendering.** Text from a model is published as text, escaped like any text a
   contributor can choose.

As in hosted mode, the model never sets a rule ID, cannot report `critical`, and its findings
are labelled as AI and kept apart from rule findings.

As built in phase 2 (`reviewWithTools`, `toReadFindings`):

- A model is asked only when three things hold: `ai.enabled` at the base commit, a provider in
  the workflow's inputs, and a checkout at the head commit (D-117). The gates of section 6 are
  checked in a fixed order before the provider is even constructed.
- The lines of the diff that the first message carries are recorded as read; so is every line a
  tool returns. A suggestion with a file and a line needs that line in the record; one with a
  file alone needs any line of that file; one with neither concerns the whole pull request.
- A suggestion at the file and line of a rule's finding is dropped: the rule already said it.
- What was dropped is counted in the job summary. Why a suggestion was dropped is not
  published: it would repeat text a model wrote about code it did not read.
- AI suggestions alone are enough for a comment to be posted.

PR Buddy does not approve, request changes, block or merge (D-100). It publishes findings for
people to assess.

## 11. What is published, and exactly once

- **The summary comment.** One per pull request. The Action finds the comment that carries PR
  Buddy's marker **and** was written by the workflow's own identity, and updates it; otherwise
  it creates one. It never edits a person's comment or another automation's, whatever that
  comment contains.
- **GitHub's advisories** for dependency versions the pull request adds or changes to have a
  section of their own, apart from rules and AI, in the comment and in the job summary. They
  alone are enough for a comment to be posted. Limits: [DESIGN-GITHUB.md](DESIGN-GITHUB.md),
  section 10A.
- **Code scanning alerts**, when switched on, have a section too: open alerts on lines of the diff,
  attributed to GitHub code scanning and the tool, with notes on which commit was analysed. They
  alone are enough for a comment; a missing analysis or a failure is not. Limits:
  [DESIGN-GITHUB.md](DESIGN-GITHUB.md), section 10B.
- **The marker names the head commit** that was reviewed. That is what the "same commit" gate
  reads, so running twice for one commit publishes once.
- **Line comments for AI findings (phase 5)** are off unless the repository turns them on: section
  11.2.
- **On a re-review (phase 3b),** what became of earlier AI suggestions is said once, in a section
  of its own: section 11.1.
- **Suggested code changes** are not published. They need their own design for formatting,
  validation against the diff, and idempotent publication (D-108).

Comments appear as GitHub Actions (D-102). A PR Buddy identity for runner mode is not part of
this work.

### 11.1 Re-reviews

Built as phase 3b (D-133 to D-136) and tested with a scripted model only. **No re-review has been
seen on a real pull request.** Rule findings are not part of it: they are computed anew on every run.

**What is remembered.** The end of the summary comment is always these two hidden lines:

```
<!-- pr-buddy:runner earlier=<Base64 of a JSON document> -->
<!-- pr-buddy:runner reviewed=<commit> -->
```

The document holds, for each open AI suggestion that names a file and a line: a fingerprint, its
severity, file, line, words, the pushes since a model last looked, whether its code changed since,
and whether its line is approximate. Nothing else of a review is kept, and nothing is kept elsewhere.

**It is untrusted when it is read back.** Anyone with write access can edit a comment. It is taken
only from the workflow's own comment and only from that place, its length is checked first, and each
entry must pass a strict schema or it is dropped. The rule ID, confidence and evidence are set by
code; `critical` is refused; the words are escaped like any model's. A missing, edited or unreadable
line means that there was nothing earlier. It never fails the run.

**Where a suggestion is now.** GitHub's comparison of the reviewed commit with the head gives each
file's diff:

| What the comparison shows                                         | What is known                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------- |
| The file is not in it                                             | Same line, same code                                    |
| The line is outside every hunk                                    | Same code; the line moves by what hunks before it added |
| The line is inside a hunk, as context                             | The code around it changed; the line is known           |
| The line was removed                                              | The code changed; the line is where it used to be       |
| The diff is missing, or does not account for every changed line   | Nothing, so the code counts as changed                  |
| The file was renamed                                              | As above, under the new name                            |
| The file was removed                                              | It is gone                                              |
| The head is not built on the reviewed commit, or the list was cut | Nothing at all: a fresh review                          |

This follows text, not meaning. A fix in another file changes nothing here.

**The states,** and what each may claim:

| State                                       | When                                                                                    |
| ------------------------------------------- | --------------------------------------------------------------------------------------- |
| Still open                                  | Nothing has shown that it is resolved. One line says what is known; see below           |
| No longer reported ("fixed" in the outline) | Its place changed and a model given the line dropped it, or its file is gone. Not proof |
| Withdrawn                                   | Its place did not change, and a model given the line dropped it                         |

An open one says: the place has not changed and was not checked again; it changed and was not
checked again; a model read it again and still reports it; or this review reported it again.

**Who looks again.** If a model is asked about this push anyway, a pass before the review of the
change looks at the suggestions whose file was touched, whose place changed in an earlier push, or
which were carried for 10 pushes. It works like the lead of section 9: the claims as data, no code,
keep or drop, and only lines in its own read record count. No decision, or no reading, changes
nothing. A suggestion in an untouched file is still open without a model.

**What a small push does.** No model is asked, and none because of earlier suggestions. They are
shown again with their status. The rules run as always.

**The same finding.** A suggestion of the new review at the file and line where an earlier one now
is, is that one: shown once, among the open ones. It keeps the fingerprint of its first report, so
that line comments (section 11.2) can recognise it after its line moved.

**What is not carried,** and is counted in the notes: suggestions that name no line, those that do
not fit the limits, and those carried for 10 pushes that no model looked at. One at the line of a
rule's finding, or below the repository's thresholds, is left out. If the commits cannot be compared,
the comment says that earlier suggestions could not be matched. If AI review is turned off for the
repository, none are shown.

### 11.2 Line comments for AI suggestions

Built as phase 5 (D-140 to D-143) and tested with a scripted model and an in-memory GitHub only. **No
line comment has been posted on a real pull request**, and phase 5's gate is open. Rule findings get
no line comments in runner mode; that has not changed.

**Turning them on.** At the base commit, in `.github/pr-buddy.json`:

```json
{ "review": { "mode": "runner" }, "ai": { "enabled": true, "lineComments": true } }
```

Off by default, and then GitHub is asked nothing about line comments. The hosted service accepts the
setting and ignores it. A file with a malformed value is invalid as a whole (section 4).

**Which suggestions.** Those that this run's own review reported for the first time, after every check
of section 10, on a line that the pull request's diff shows, and that the summary comment remembers
for the next run. The most severe first, at most 3 on a file and 10 in all. The summary comment is
written first and holds every suggestion, so a line comment never says something that it does not.

**One comment for each suggestion, posted at most once.** It carries the fingerprint of section 11.1 in
a hidden last line, and is never posted by a later run: not when its line moved, not when a person
deleted it, not when GitHub refused it.

| What became of the suggestion                     | Its line comment                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| Still open, at the same line                      | Left as it is, also when a later review words it differently       |
| Still open, its line moved                        | Left: GitHub moves a comment with its line, and has no call for it |
| Still open, its line was rewritten                | Left: GitHub marks it as outdated                                  |
| No longer reported, or withdrawn                  | Deleted. If someone replied, kept and marked as closed             |
| No longer shown (carried too long, not matched)   | The same                                                           |
| Not known any more, and reported at the same line | Reused: its text is replaced, which notifies nobody                |
| A second comment for the same suggestion          | Deleted, or marked as closed if someone replied                    |
| Marked as not a problem by a person               | Left as it is: section 11.3                                        |

"Not known any more" is what a force-push or a deleted summary comment leads to: the runner has lost
what it remembered, but its comments are still there.

**Whose comments.** GitHub's API says who wrote each. A comment is the runner's only if all of this
holds: written as `github-actions[bot]`, not a reply, starting with the runner's fixed heading, and
with the runner's marker as its whole last line. The marker differs from the hosted app's. Other
workflows of a repository write under the same name; what they quote does not have that form.

**Failure.** Everything here runs after the summary comment and is never retried. If the comments
already there cannot be listed completely, none is added or changed. New ones go out as one review,
so GitHub sends one notification, or refuses all of them. The job summary gives counts: posted, kept,
reused, removed, marked as closed, failed, left for a later run, and in the summary only.

### 11.3 "Not a problem": a person's answer to an AI suggestion

Not one of the phases of section 18. Added on 2026-12-25 on the maintainer's instruction of that day
(D-144 to D-147), with the gates of phases 2, 3 and 5 open, **and it meets none of them**. Tested with a
scripted model and an in-memory GitHub only: no real reply has been read.

**The gesture.** A reply to the runner's own line comment that consists of this phrase and nothing else:

```
pr-buddy: not a problem
```

Letter case and white space around it do not matter. More words, a full stop, a quote, or the phrase as
one line of a longer reply make it an ordinary reply. The text is compared, not searched, and a reply
longer than 100 characters is not looked at. Every new line comment says how to do it. It needs
`ai.lineComments` (section 11.2), no setting of its own, no permission and no trigger: a reply starts no
run, so it counts **from the next reviewed push on**.

**Left out:** a suggestion that has no line comment cannot be marked. That is one on a line outside the
diff or about no line, one beyond the limits, one whose comment was refused or deleted, and one that was
open before line comments were turned on.

**Whose reply counts.** The account must be of type `User`, and GitHub's `author_association`, which it
states with each comment, must be one of the first three:

| Value                                                        | Counts | What GitHub's word says, and what it does not                                                        |
| ------------------------------------------------------------ | ------ | ---------------------------------------------------------------------------------------------------- |
| `OWNER`                                                      | Yes    | The account that owns the repository. For an organisation's repository nobody has it                 |
| `MEMBER`                                                     | Yes    | A member of the organisation that owns it. **Not** that the person may write to the repository       |
| `COLLABORATOR`                                               | Yes    | Invited to the repository. **Not** with which role: it may be read or triage only                    |
| `CONTRIBUTOR`                                                | No     | A commit of theirs was merged once. Also what GitHub may say of a member whose membership is private |
| `FIRST_TIME_CONTRIBUTOR`, `FIRST_TIMER`, `MANNEQUIN`, `NONE` | No     | Nobody gave them a role                                                                              |
| Missing, or any other word                                   | No     | Nothing is known                                                                                     |

On a pull request **from a fork, its author's own replies never count**, whatever the association: a
member who may only read could otherwise mark suggestions on their own change. On a branch of the
repository itself the author's reply counts, because pushing there needs write access. Bots never count,
the workflow's own identity included. A person's account that a script uses cannot be told from the person.

**What it does.**

| What                             | Marked as not a problem                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------- |
| The summary comment              | Not among the open ones, nor "no longer reported" or "withdrawn". A note gives the number    |
| The job summary                  | The same note                                                                                |
| The look at earlier suggestions  | Left out, so no model is asked about it again. Nothing else that is sent to a model changes  |
| The same fingerprint, reported   | Not published; counted in a second note                                                      |
| Its place, reported in new words | The same, as long as the code there has not changed since it was reported (D-135)            |
| Its place after the code changed | A report in new words is a new suggestion with a comment of its own. It may be a new problem |
| Its line comment                 | Stays, unedited, with the thread. It is neither deleted, marked as closed nor reused         |
| Its place in the code            | Still followed over pushes, without the limit of 10 pushes                                   |
| Rules, advisories, alerts        | Not affected, also on the same line                                                          |

The notes say that a person marked it and that PR Buddy did not verify that. They name neither the
suggestion nor the person, and quote nothing.

**Undoing it.** The replies are read anew on every run. Once the reply is deleted or changed, or its
author has lost the role, the next review treats the suggestion as open again, and a model looks at it if
its code changed. If the runner no longer remembers it, as after a force-push, it cannot be shown again.

**What is remembered.** GitHub's list decides. The hidden line of section 11.1 also keeps the marked
fingerprints, at most 20, for one purpose: when the list cannot be read completely, what was marked
before stays marked, nothing new is, and the comment says so. It is read as strictly as the rest. When
the list can be read, that copy is ignored, so an edited comment cannot mark anything. When it cannot,
someone who edited the comment could hide a suggestion for that run, which deleting its entry does too.

**After a force-push** suggestions are not followed (section 11.1). A marked one is then recognised only
by its exact fingerprint, that is the same words at the same line, and a model rarely repeats its words.

**Requests.** The list of line comments is read once more, before a model is asked: one request for each
100 comments, at most 10. The later reading of section 11.2 stays, because the review takes minutes and
a comment someone has answered by then must not be deleted.

## 12. Keys and forks

- The AI key is passed to the Action from a repository or organisation secret. The runner never
  asks a PR Buddy service for a key, and the service has no route that would return one.
- The key is never logged, never part of a tool's input or output, and never in a comment, a
  finding, the job summary or an artifact.
- **A fork's pull request receives no secrets from GitHub.** The Action then runs the rules only.
  If the read-only token GitHub gives a fork cannot write a comment, the result goes to the job
  summary alone. Nothing is loosened to change that.

## 13. Limits

Named constants, as everywhere in PR Buddy (`apps/runner/src/limits.ts`). Each gets its number
in the phase that builds it.

| Limit                                    | Value         | When it is reached                             |
| ---------------------------------------- | ------------- | ---------------------------------------------- |
| Files and diff size                      | as hosted     | Rules run on what fits; AI does not run        |
| Small re-push threshold                  | 50 code lines | AI does not run; the rules do (D-109)          |
| A path given to a tool                   | 1,000 chars   | Refused                                        |
| A file a tool reads                      | 1 MiB         | Refused; `search` passes over it               |
| Lines per `read_file` call               | 400           | The rest needs another call                    |
| Characters kept of one line              | 500           | The line is cut, with a mark                   |
| One tool answer                          | 40,000 chars  | Fewer lines are returned, and the answer says  |
| All tool answers of one review           | 400,000 chars | The call is refused and the review stops early |
| `search`: text length                    | 3 to 200      | Refused                                        |
| `search`: matches, files, bytes, names   | 50, 5,000,    | The search stops and says there may be more    |
|                                          | 64 MiB, 50k   |                                                |
| `list_files`: entries                    | 200           | The rest are counted                           |
| Steps of one review                      | 20, plus one  | The model is asked for its answer (D-116)      |
| Tool requests served from one reply      | 8             | The rest are refused                           |
| Tokens of one review, as reported        | 400,000       | The model is asked for its answer              |
| All passes of the larger review          | section 13.2  | As above, for each pass's share                |
| Output tokens per request                | 4,000         | The provider cuts the reply                    |
| More per request on OpenAI and Azure     | 6,000         | Room for a model's thinking (D-154)            |
| Wall-clock time of one review            | 4 minutes     | No AI answer; the rules stand                  |
| Earlier suggestions carried              | 20            | The least severe are counted, not carried      |
| Hidden line that remembers them          | 16,000 chars  | The same; a longer one is not read             |
| Pushes carried without a look            | 10            | Looked at, or no longer shown (D-136)          |
| New AI line comments of one run          | 10, 3 a file  | The rest are in the summary only               |
| Line comments removed or edited          | 30            | The rest wait for the next run                 |
| Refused changes to line comments         | 3             | The run tries no more changes                  |
| Line comments read, on a pull request    | 1,000         | None is added or changed                       |
| One request about line comments          | 10 seconds    | It counts as failed; there is no retry         |
| Length of a reply that can be the phrase | 100 chars     | It is an ordinary reply                        |
| Replies judged, of people who have a say | 200           | The oldest count; the comment says so          |
| Suggestions marked as not a problem      | 20            | The first marked count; the comment says so    |

The ceiling is in tokens, which every provider reports, not in money, which depends on a price
PR Buddy does not know (D-125).

### 13.1 Reporting what a review used

The comment's notes and the job summary give one line: requests, input tokens and output tokens,
summed over the whole conversation, the closing request included. They are the provider's own
numbers (D-124):

- A review that stopped early, timed out or failed still reports what was counted until then.
- A request with no count, such as one that failed, is counted as a request and named as missing
  from the total. With no count at all the line says that none was reported, never zero.
- `addUsage` adds two parts of a review together, so the passes of the larger review give one line.

A cost appears only when the workflow gives both `ai-input-price` and `ai-output-price`: plain
decimal numbers, per million tokens, at most 100,000, with at most six decimals. It is called an
estimate, names no currency, and prices cached input like any other. If either is missing or
invalid, no cost is shown, the comment says so and the job summary names the input. It never
decides whether a model is asked (D-109).

### 13.2 The budget of the larger review

One budget for all passes together (D-127). The constants are in `packages/ai-reviewer/src/limits.ts`,
except the one for tool output, which is the runner's.

| Limit                           | One reviewer | Specialists and lead, together |
| ------------------------------- | ------------ | ------------------------------ |
| Requests, closing ones included | 21           | 40                             |
| Tokens, as reported             | 400,000      | 800,000                        |
| Wall-clock time                 | 4 minutes    | 6 minutes                      |
| Characters returned by tools    | 400,000      | 400,000                        |

- The passes run **one after another**: defects, security, lead. Together they would meet a
  provider's rate limit together, and what one used is only known when it has ended.
- A pass may use an **equal share of what is left**: a third, then half, then all. What a pass
  does not use is there for the next.
- A pass that reaches its share of requests, tokens or text is asked for its answer, as in section
  8.4. One that reaches its share of time has no answer.
- With no tokens left, a specialist is not begun; the lead still gets one step of reading and its
  answer, because without it nothing found so far could be published. With no time left, nothing
  is begun.
- Tokens are known only after a reply. A pass can overrun its share by one step and its closing
  request; that comes out of the later passes, and at the end can pass the total.
- **On a re-review** with something to look at again, that pass comes first and is one more pass in
  either shape: half of the single reviewer's budget, or a quarter of the larger one, at most. What
  it leaves goes to the review. The totals do not change.

The comment gives one total (`addUsage`). The job summary adds, for each pass, how it ended, its
tool calls, its time and what it used.

## 14. Providers

Runner mode uses the adapters PR Buddy already has (D-060). Each gains the ability to offer
tools and to receive a tool request, behind the same interface; nothing vendor-specific leaks
past the adapter.

| Provider                | Tool calling in its adapter  | Tried live in runner mode                                                                                       |
| ----------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
| AWS Bedrock (Converse)  | Built from its documentation | No                                                                                                              |
| Anthropic (Messages)    | Built from its documentation | Yes, on 2027-01-02, against a Claude deployment on Azure AI Foundry: through a workflow, and the evaluation set |
| OpenAI                  | Built from its documentation | No                                                                                                              |
| Azure AI Foundry        | Built, as for OpenAI         | The evaluation set on 2027-01-02, from a script; not through a workflow                                         |
| Other compatible server | Varies by server and model   | No                                                                                                              |

A provider or model that does not answer with usable tool requests is reported as unsupported
for runner mode: the rules still run and the comment says that AI review was not possible. The
last column is filled in only by a real request.

## 15. When things go wrong

| Failure                                         | Result                                                                           |
| ----------------------------------------------- | -------------------------------------------------------------------------------- |
| The mode cannot be established                  | No rules, no AI, nothing published; the job fails and says why                   |
| The base commit does not say `runner`           | Nothing published; the job passes and says it did nothing                        |
| A gate applies                                  | Nothing more is done; the job passes and names the gate                          |
| No key, or a fork                               | Rules only                                                                       |
| The provider fails, times out or is unsupported | Rules are published; the comment says AI could not complete                      |
| The model returns something malformed           | That output is dropped; the rest of the review stands                            |
| One specialist fails                            | The others' work stands; the comment names the missing part                      |
| The lead fails or answers something else        | No AI suggestion is published; the comment says how many went unchecked          |
| A limit is reached                              | Verified findings so far are published, marked as stopped early                  |
| The remembered suggestions cannot be read       | A review as if there had been none                                               |
| The reviewed commit cannot be compared          | A fresh review; the comment says so if there were earlier suggestions            |
| The look at earlier suggestions fails           | They stay open, marked as not checked; the comment says so                       |
| The comment cannot be written                   | The job fails; the job summary still holds the result                            |
| A line comment cannot be posted or changed      | Counted in the job summary; the review and its comment stand                     |
| The existing line comments cannot be listed     | None is added or changed; the job summary says so                                |
| The replies to line comments cannot be read     | What was marked before stays marked, nothing new is; the comment says so (D-147) |
| The dependency check fails                      | The review is published with one fixed note (D-131)                              |
| Code scanning cannot be asked                   | The review is published with one fixed note (D-137)                              |
| Code scanning has no analysis yet               | The comment, if there is one, says nothing is known (D-138)                      |
| A rule fails                                    | As in hosted mode: the others run and the failure is counted                     |

An AI problem never fails a review whose rules ran, as in hosted mode (D-048).

## 16. Reporting to a PR Buddy service (phase 4, optional)

Started on the maintainer's instruction of 2027-01-02, while parts of the gates of phases 2, 3 and
5 are open (D-157). It is optional three times over: the operator of a service switches the
endpoint on, an owner of an installation turns reporting on for it, and a repository's workflow
gives the service's address. Where any of the three is missing, nothing is sent or nothing is
stored, and a review is the same as before.

### 16.1 The path of one report

1. The workflow gives the Action the input `report-url`, the address of a PR Buddy service, and
   the job has the permission `id-token: write`.
2. The run reviews as always. After the summary comment and the line comments, and only for a run
   that reviewed and could write its comment, it asks GitHub for an identity token whose audience
   is that address.
3. It sends one `POST <report-url>/runner/reports`, with the token as a bearer credential and the
   report as JSON.
4. The service verifies the token, finds the repository's installation, checks that reporting is
   on for it, validates the report and stores it as a review whose source is `runner`.
5. The job summary says in one fixed sentence what became of the report.

A report never changes the outcome of a run. It is tried once, with a time limit of 10 seconds;
the answer's status is read and its body is not; a redirect is refused, so that the token goes to
no other address (D-163).

### 16.2 The identity token (D-103, D-158)

GitHub signs a short-lived token for a job that asks for one. The service accepts it only when
all of this holds, and answers `401` without saying which check failed:

| Check     | Rule                                                                                       |
| --------- | ------------------------------------------------------------------------------------------ |
| Form      | Three parts; header and claims are JSON objects; at most 8 KB; no `crit` in the header     |
| Algorithm | `RS256`, and no other value                                                                |
| Key       | The header's `kid` names an RSA signing key of 2,048 bits or more in GitHub's key set      |
| Signature | Valid for that key over the first two parts as they were sent                              |
| Issuer    | Exactly `https://token.actions.githubusercontent.com`                                      |
| Audience  | Exactly the service's own public address (`PUBLIC_URL`), as one string                     |
| Time      | Not expired; not used before `nbf`; issued at most 15 minutes ago; 60 seconds of tolerance |
| Event     | `event_name` is `pull_request`, and `ref` is `refs/pull/<number>/merge`                    |
| Claims    | `repository_id`, `repository`, `repository_owner`, `run_id` and `run_attempt` are present  |

The key set is read from `https://token.actions.githubusercontent.com/.well-known/jwks`, a fixed
address, with a time limit of 5 seconds and a size limit of 64 KB. It is kept for an hour. A `kid`
that is not in it causes one new read. There is at most one read a minute for any reason, so tokens
with invented key names cannot make the service send requests. A read that fails keeps the old keys;
when there are none yet, reports are answered `401` until a read succeeds. The verification is PR
Buddy's own code over Node's `crypto`
(D-158). GitHub Enterprise Server, which has its own issuer, is not supported.

### 16.3 What the token says, and what the report says

| Taken from the token only                    | Taken from the report                                   |
| -------------------------------------------- | ------------------------------------------------------- |
| The repository: its ID, owner and name       | The head and base commit that were reviewed             |
| The pull request's number, from `ref`        | When the run started and ended                          |
| The run and its attempt                      | The rules' results and findings, counts, the AI figures |
| That the event was `pull_request`, not a tag | What was done with the summary comment                  |

A report cannot name a repository, a pull request or a run: the schema has no field for them. So
a run can only ever write into the history of its own repository (D-159). What it says there is
the statement of that repository's workflow about its own pull request. The service cannot check
a finding, and does not pretend to: a stored report is shown as reported by a runner.

### 16.4 The report

One JSON document, checked by one schema that the Action and the service share
(`runnerReportSchema` in `packages/github-client`). Unknown fields make it invalid.

| Field                                   | Content                                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------------------- |
| `version`                               | `1`                                                                                       |
| `headSha`, `baseSha`                    | 40 hexadecimal characters each                                                            |
| `startedAt`, `completedAt`              | Times of the run, in order; from a day before the report arrives until 5 minutes after it |
| `comment`                               | `created`, `updated` or `none`                                                            |
| `skippedFileCount`, `omittedPatchCount` | Counts                                                                                    |
| `suppressedFindingCount`                | Count                                                                                     |
| `findings`                              | The rules' findings, each valid by the engine's own schema; at most the engine's          |
| `rules`                                 | For each rule: ID, version, status, number of findings, duration                          |
| `ai`, when a model was asked            | Provider, model, status, why it failed, the error's name, counts, requests, tokens        |

It holds what the service stores for a hosted review, plus the number of requests to the model.
It never holds a file's content, a diff, a title, a description, a tool's output, the
conversation with a model or an AI suggestion's text: AI suggestions are counted, as they are in
hosted mode (D-046, D-162). A rule's finding names a file and a line, as it does in hosted mode.

The service also refuses what its database could not hold: a rule listed twice, a line without a
file, a NUL character or half a surrogate pair in a text, and a line number beyond 2,147,483,647.
The engine makes none of these.

### 16.5 Who may report (D-160)

- **The operator.** The endpoint exists only when `RUNNER_REPORTS` is `on` and the dashboard is
  configured, which gives it a database and a public address. Otherwise the path answers `404`.
- **The installation.** Reporting is off for every installation until one of its owners turns it
  on in the dashboard. That is the second thing the dashboard can change, with the same checks
  as the first (D-072, D-075), and each change is written to the audit table.
- **The repository.** Its ID must belong to a repository the service knows, under that
  installation, with the owner and name the token gives. The service knows a repository from
  the first pull request event it received for it, which means the app is installed on it.

A report that fails any of these is answered `404`, like any row a caller may not see (D-054).

### 16.6 A report is stored once (D-161)

The repository, the run and its attempt are unique among stored reports. A second report for the
same attempt is answered `409` and changes nothing, so a token and a report that were copied
cannot be sent again, and neither can a second report under a token that is still valid.

### 16.7 Answers and limits

| Answer | When                                                                           |
| ------ | ------------------------------------------------------------------------------ |
| `201`  | Stored                                                                         |
| `401`  | No token, or one that fails a check of 16.2                                    |
| `404`  | Reporting is off, or the repository is not known under an installation with it |
| `409`  | This run attempt has reported already                                          |
| `413`  | The body is larger than 256 KB                                                 |
| `415`  | The body is not JSON, by its content type or its text, or is compressed        |
| `422`  | The report is not valid                                                        |
| `429`  | Too many requests from one address: 60 a minute                                |

The token is checked before the body is read, so without a valid one the answer is `401` whatever
the body is. No answer has a body that says more than its status. The service logs the repository's
ID, the run and the outcome, and for a refused token a fixed word for the check that failed. It
never logs the token, a finding or a file name. Stored reports are deleted
with their installation (D-069) and after the retention period (D-068), like hosted reviews.

### 16.8 In the Action

| Situation                                              | What the run does, and says in the job summary            |
| ------------------------------------------------------ | --------------------------------------------------------- |
| No `report-url`                                        | Nothing, and says nothing                                 |
| `report-url` is not an `https` address without a path  | Reviews; says that the input is not valid                 |
| The job may not ask for an identity token              | Reviews; says that `id-token: write` is missing           |
| The run did not review, or could not write its comment | Does not report                                           |
| The report is too large or not valid                   | Sends nothing and asks for no token; says which           |
| GitHub gave no usable identity token                   | Sends nothing to the service; says so, and the status     |
| The service answered `201`                             | Says that the review was reported                         |
| The service answered `409`                             | Says that the service already had a report of the attempt |
| The service answered `404`                             | Says that reporting is not turned on for this repository  |
| Any other answer, no answer in time, or a redirect     | Says that the report was not accepted, and the status     |

A pull request from a fork gets no identity token from GitHub and is not reported; the summary gives
the fork as the reason, and not a missing permission. The token is never printed and is registered
with the runner as a value to mask.

### 16.9 Usage views (D-164)

- `ai_reviews` gains the number of requests and of requests without a token count, for both
  modes (the next step of D-124).
- `GET /api/usage` answers, for the installations of the session and the last 30 days: AI reviews,
  requests, requests without a token count, input and output tokens, and how many reviews have no
  recorded number of requests; as totals, by day, by repository and by model, each split by source.
  Only reviews in which a model was asked are counted (D-183). Reviews without one are on the
  overview and in the history, not here.
- A page "Usage" shows them. It shows tokens, not money: the service holds no price list, and a
  number it cannot back is not shown (D-058).
- A review that a runner reported is marked as such in every list and on its own page.

### 16.10 Not in this phase

A report of a run that did not review; AI suggestions' text; anything sent from the service to a
runner; a stored key reaching a runner (D-104); GitHub Enterprise Server.

## 17. Notifications and measuring outcomes (phase 6, optional)

Later, and only once runner findings have proved useful and re-review tracking reliable: opt-in
notifications to chat, and a clearly defined measure of whether findings were acted on. Neither
is part of the first Action. Notifications are now proposed in
[DESIGN-CONTROL.md](DESIGN-CONTROL.md), section 14 (D-180); nothing is built.

## 18. Phases and their gates

A phase starts only when the one before it has passed its gate. Each is a small change of its
own, with its tests, and with the tracker updated in the same change.

| Phase | Delivers                                                                | Gate before the next phase                                                                                                                                                                                          |
| ----- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | This design, the decisions, the threats                                 | The maintainer has reviewed it                                                                                                                                                                                      |
| 1     | The Action without AI: mode, gates, rules, summary comment, job summary | Tests and security checks pass; tried on a real repository with a clean pull request, one with findings, a draft, a closed one, a repeated commit and a re-push; hosted mode seen not to review a runner repository |
| 2     | The three tools, read evidence, the tool loop, one reviewer, the filter | Unit and adversarial tests pass; real requests to providers with test credentials; every provider not tried is recorded as such                                                                                     |
| 3a    | Specialists and a lead (section 9)                                      | Tests pass, and phase 2's gate is met for both shapes; both seen on real pull requests; finding quality, duplicate rate, what the lead rejects and added cost measured                                              |
| 3b    | Re-reviews: earlier AI findings classified as fixed, open or withdrawn  | Re-reviews seen on real pull requests; no finding posted twice                                                                                                                                                      |
| 4     | Optional reporting to a service; then usage views                       | The endpoint tested for forged, replayed and cross-tenant reports                                                                                                                                                   |
| 5     | AI line comments, off by default                                        | No duplicate notification across re-runs on a real pull request                                                                                                                                                     |
| 6     | Optional notifications; a measure of findings acted on                  | To be defined when it is designed                                                                                                                                                                                   |

Five starts are recorded exceptions to the rule above: phase 2 (D-111), phase 3a (D-126), phase 3b
(D-133), phase 5 (D-140), which was also built before phase 4, and phase 4 itself (D-157). Phase 5's gate is open: no line
comment has been seen on a real pull request. "Not a problem" (section 11.3) was in no phase; it was added on
the maintainer's instruction of 2026-12-25 and meets no gate (D-144). Phase 3 is built and tested with a scripted model; its gate, both shapes and re-reviews
seen on real pull requests, is open. So is phase 2's: a real request to a provider, which now covers
both shapes and the look at earlier suggestions.

Phase 2 is delivered as three changes, so that each can be reviewed on its own. Only the last
one changes what a run does.

| Change | Delivers                                                                   | Status                        |
| ------ | -------------------------------------------------------------------------- | ----------------------------- |
| 2a     | The checkout check, the three tools, the read record, their limits         | Built                         |
| 2b     | Tool calling in each provider's adapter; the bounded tool loop             | Built                         |
| 2c     | The reviewer, the filter, the Action's inputs, the comment; real providers | Built; no real provider tried |

For every phase: the full check from a clean checkout, least-privilege permissions verified,
Actions and images pinned (D-070), a real GitHub workflow exercised, and a record of exactly
what was tried, what passed, what failed and what is unverified. A test, a provider call or a
live check is reported as passed only if it ran.

## 19. Before calling the Action generally available

Decision 5 asks that these be verified, not assumed. As found on 2026-10-11:

| Check                             | Found                                                                                                                                                                |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The repository is public          | Yes                                                                                                                                                                  |
| The license                       | `LICENSE` holds the MIT text, with "PR Buddy contributors" as holder. GitHub's own license detection did not report a license for the repository; not yet understood |
| Where to report a vulnerability   | `SECURITY.md` says to use GitHub's "Report a vulnerability". **Private vulnerability reporting is turned off for the repository, so that route does not work today** |
| Disclosure process                | Described in `SECURITY.md`; never exercised                                                                                                                          |
| A contact for the code of conduct | `CODE_OF_CONDUCT.md` points to "the contact method listed on the repository's page"; none is listed                                                                  |
| Installation instructions         | None exist for the Action, because the Action does not exist                                                                                                         |

None of this blocks building. All of it has to be true before the Action is described as ready
for others.

## 20. What this does not do

- Run the repository's linters or tests.
- Publish suggested code changes.
- Keep a memory of past pull requests or team feedback. "Not a problem" (section 11.3) holds within one
  pull request only.
- Review across repositories. A checkout is one repository.
- Approve, request changes, block or merge.
- Give runner comments PR Buddy's own identity.
