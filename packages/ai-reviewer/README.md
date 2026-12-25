# @pr-buddy/ai-reviewer

The optional AI reviewer of [PR Buddy](../../README.md). It turns a validated pull request into a
prompt, sends it to a provider, and returns only the suggestions it can verify against the diff.

Five providers are included: AWS Bedrock, Anthropic, OpenAI, Azure AI Foundry and any
OpenAI-compatible service. Until one is configured, nothing is sent anywhere.

## Usage

```ts
import { createAiReviewer } from "@pr-buddy/ai-reviewer";

const reviewer = createAiReviewer({ provider });
const review = await reviewer.review(context, engine.thresholds);
```

- `context` is a `ReviewContext` already validated by the review engine.
- `review` never rejects because of the provider or its reply. Check `review.status`:
  `completed`, `skipped` (nothing could be sent) or `failed`.
- Findings carry the rule ID `ai-review`, a fixed confidence of 0.5 and a severity of at most
  `high`.
- `review.usage` counts the requests and the tokens the provider reported. `tokens` is absent when it
  reported none. `addUsage` adds several together and `describeUsage` puts one into words.

In runner mode only, `reviewWithTools` lets one reviewer read through tools it is given, and
`reviewWithSpecialists` has two specialists and a lead do so within one budget. Both take the tools
as arguments; this package reads no files. See
[the runner's design](../../docs/DESIGN-RUNNER.md), section 9.

## Writing a provider

Implement `AiProvider`: a `name`, a `model` and `complete(request)`, which returns the reply text
and, if known, token usage: all input, cached input included. Honour `request.signal` and `request.maxOutputTokens`, and keep
credentials and request content out of thrown errors.

What is sent, how replies are checked and every limit are described in the
[design document](../../docs/DESIGN-AI.md).
