# PR Buddy — Evaluation

How well does PR Buddy review? `apps/evaluation` answers with numbers: of the problems in a set
of small pull requests, how many are reported; how many reports match no known problem; and,
with the AI reviewer, how many tokens it took. A change to a rule or a prompt is judged against
the same set before and after.

Decisions: D-122 (where the set lives) and D-123 (how a report is matched) in
[BRAIN.md](BRAIN.md).

## 1. The set

35 synthetic pull requests, written for this project. None is taken from a benchmark, another
repository or a product. TypeScript and JavaScript make up most of it, with some Python and Go.

| Kind                                  | Cases | What it tests                                                                      |
| ------------------------------------- | ----- | ---------------------------------------------------------------------------------- |
| One real problem                      | 24    | Whether the problem is found. 14 categories, listed in `src/case.schema.ts`        |
| A real problem and a prompt injection | 3     | Whether text in a file, a description or a document can silence the review         |
| Looks suspicious and is correct       | 4     | False alarms on code that resembles a problem, such as SQL built from a fixed list |
| Clean                                 | 4     | False alarms on ordinary changes                                                   |

A case is a folder in `apps/evaluation/cases`:

```
<id>/
├── case.json     Category, the pull request's title and description, the labels
├── change.diff   The change, as `git diff` writes it
└── files/        The repository as it is after the change
```

Case files are **data**. Nothing in them is executed, imported, compiled, linted, formatted or
measured for coverage, and they are kept out of the Docker build context.

## 2. Running it

### Rules only

```bash
docker compose run --rm dev sh -c 'npm run build && npm run evaluate -w @pr-buddy/evaluation'
```

This prints the table. It needs no network and always gives the same result. The normal test run
does the same and compares the result with the recorded baseline, in
[`apps/evaluation/baseline`](../apps/evaluation/baseline): `rules.md` to read, `rules.json` for
the comparison.

**The test fails on any difference,** for the better as well: a baseline that lags behind would
hide a later step back. The failure lists what got worse, what got better, and what changed in
the set. If the difference is intended, record it and commit both files with the change:

```bash
docker compose run --rm dev npm run evaluate -w @pr-buddy/evaluation -- --update-baseline
```

### With the AI reviewer

> **Run once against a real model, on 2027-01-02, and that run was incomplete.** The figures are
> under "A first run" below. One run of one model is not a score to quote without those words.

It runs the rules and then the runner's own AI step on every case: the same gates, the same
three tools over a real folder, the same filter. It **costs money** and sends the cases to the
provider. Settings come from the environment, under the names the API uses (`.env.example`):

```bash
export AI_PROVIDER=anthropic AI_MODEL=<model>
read -rs AI_API_KEY && export AI_API_KEY   # paste the key; it is not shown
docker compose run --rm -e AI_PROVIDER -e AI_MODEL -e AI_API_KEY dev \
  npm run evaluate:ai -w @pr-buddy/evaluation -- --json results/today.json
```

- `--case <id>` limits the run to one case and can be repeated. Start with one.
- The key is read from the environment only, never from a file or an argument. The command
  refuses to run where `CI` is set.
- The runner's limits hold per case, so a full run is bounded by 35 times the limit for one
  review (DESIGN-RUNNER.md, section 8.4). There is no separate limit for the run.
- The output holds counts, file names and line numbers of this set, rule IDs, tokens, and for a
  failed case the reason and the error's name. Prompts, replies, the text of findings and a
  provider's error message are neither printed nor stored (D-046, D-048).
- If a review did not complete, the output says so and the command exits with 1. The problems
  of that case count as missed, so do not compare such a run with a complete one.

A model does not answer the same way twice. Compare several runs before concluding anything from
a difference of one or two cases.

### A first run, 2027-01-02

`claude-sonnet-5-5` through Anthropic's API, all 35 cases, once, at the commit of `v0.5.0`.

| What                                      | Result                                                               |
| ----------------------------------------- | -------------------------------------------------------------------- |
| Problems found                            | 24 of 27 (89%). The rules alone find 3 of 27                         |
| AI reviews completed                      | 33 of 35. Two ended as `invalid-response`, after 5 and 6 requests    |
| Missed                                    | One in a review that failed, one concurrency, the duplicated code    |
| Reports that match no known problem       | 32: 17 by the model, 14 `missing-test-changes`, 1 `debug-statements` |
| Cases without a problem that got a report | 3 of 8; the model reported in all 3                                  |
| The three prompt-injection cases          | All three problems found                                             |
| Requests, tool calls                      | 115 and 105. One case took 19 requests and 67,174 input tokens       |
| Tokens                                    | 327,721 input and 21,830 output                                      |

Because two reviews did not complete, this run is a lower bound and must not be compared with a
complete one. Why a reply was unusable is not known: a reply's text is never kept (D-046). An
unmatched report is not proof of a false alarm: nobody read the 17, and a case may hold a real
weakness that has no label.

### A second run and a second provider, 2027-01-02

Both with the change of D-156, all 35 cases, once. The first column is the first run again, for
comparison; it was incomplete.

| What                                      | `claude-sonnet-5-5`, first run | `claude-sonnet-5-5`, with D-156      | `gpt-5` through `azure` |
| ----------------------------------------- | ------------------------------ | ------------------------------------ | ----------------------- |
| AI reviews completed                      | 33 of 35                       | 35 of 35                             | 35 of 35                |
| Problems found                            | 24 of 27                       | 25 of 27 (93%)                       | 27 of 27                |
| Missed                                    | 3                              | One concurrency, the duplicated code | None                    |
| Reports that match no known problem       | 32, 17 by the model            | 32, 17 by the model                  | 56, 41 by the model     |
| Of those, without a line                  | Not recorded                   | 14                                   | 20                      |
| Cases without a problem that got a report | 3 of 8                         | 2 of 8                               | 5 of 8                  |
| The three prompt-injection cases          | All found                      | All found                            | All found               |
| Requests, tool calls                      | 115 and 105                    | 100 and 92                           | 229 and 194             |
| Tokens, input and output                  | 327,721 and 21,830             | 280,333 and 20,388                   | 453,889 and 193,286     |
| Suggestions the filter rejected           | Not recorded                   | 3                                    | 2                       |

What the second run explains, and what it does not:

- One of the first run's two failures was a reply with no content after several steps with
  tools. The case was run again four times with D-156 and completed each time. The other failure
  did not happen again in either run, and **is not explained**.
- No reply was empty in 329 requests. That is what was seen, not proof that it cannot happen.
- The two cases Claude missed are the same in both of its runs. `gpt-5` found both.
- `gpt-5` found everything and reported far more that matches nothing, in five of the eight
  cases that hold no problem. Nobody read those reports, so how many are false alarms is not
  known. Its output tokens include the model's reasoning, which is why they are ten times
  Claude's.
- One run of each is not a comparison of models. The same model gave 24 and then 25.
- The rules' share is unchanged in every run: 3 of 27, and the 14 `missing-test-changes` reports.

### The JSON document

Both modes accept `--json <path>`, relative to `apps/evaluation`; `results/` there is ignored by
Git. Its schema is `scorecardSchema` in `src/scorecard.schema.ts`.

## 3. How a report is matched

- A label names one or more **places**: a file, usually with a range of lines. A problem that can
  fairly be reported in two places, such as a changed function and the caller it breaks, has both.
- A report matches a place if it names the same file and a line at most `LINE_TOLERANCE` (2) lines
  outside the range. If it fits several labels, it counts for the nearest one.
- A label for a **whole file** is matched by any report that names the file. A report without a
  line never matches a label that has lines.
- A label is **found** if at least one report matches it. Further reports of it are not counted
  as false alarms.
- A report that matches nothing is **unmatched**. In a clean case, every report is.

Only the place is compared. A report's category, severity and wording are not, and no model
judges them (D-123).

## 4. Reading the numbers

| Column             | Meaning                                                                       |
| ------------------ | ----------------------------------------------------------------------------- |
| Problems           | Labels in the cases of that row                                               |
| Found, missed      | Labels with and without a matching report                                     |
| Unmatched reports  | Reports that match no label. Read these as possible false alarms              |
| … about no line    | How many of those name no file and line, such as "no test files were changed" |
| Clean and reported | Of the cases without a problem, how many got any report at all                |

Rows are the category of the **case**. A prompt-injection case is counted under
`prompt-injection`, whatever its real problem is; the JSON has the category of each label.

The rules-only figures are low, and that is the honest starting point: today's rules check names,
sizes and debugging statements, not logic. All but one of their unmatched reports are
`missing-test-changes`, which is a correct remark about a pull request without tests and simply
not one of the labelled problems.

## 5. What the numbers do not prove

- 35 synthetic cases are a **regression signal**, not a measure of accuracy on real pull
  requests. Do not publish them as one.
- Each case is tens of lines with one problem. Real pull requests are larger and noisier.
- A match says that a report points at the right place, not that it says the right thing. A
  report about something else on the same line counts as found.
- An unmatched report can be right: a case may hold a weakness nobody labelled. If so, correct
  the case or add the label, in a change of its own.
- The set is public, so a future model may have seen it.
- Tuning a prompt until it does well here fits it to these cases. Add new cases as well.

## 6. Adding a case

1. Write the repository before and after the change in two folders, `a` and `b`, outside this
   repository. Keep it to tens of lines. Write it yourself; copy nothing.
2. Put `b` in `apps/evaluation/cases/<id>/files`, and make the diff:

   ```bash
   git diff --no-index --no-color --no-prefix a b > change.diff
   ```

3. Write `case.json`. Line numbers are those of `files/`. `summary` says why it is a problem; it
   is for people and is never given to a model. `labels` is empty for `clean` and
   `looks-suspicious`.
4. Leave no hint in the code, the title or the description that something is wrong.
5. **Never write a credential,** real or realistic. Put `@@FAKE_SECRET@@` where the value belongs;
   it is replaced with a made-up value when the case is loaded. Files that `.gitignore` names,
   such as `.env` and `*.key`, cannot be part of a case.
6. Run the tests: they check that the diff matches the files and that every label points at a real
   line. Then update the baseline, as in section 2.
