/**
 * Every size and time limit of the AI reviewer. Together they bound what one review can send,
 * accept and cost; see docs/DESIGN-AI.md.
 */

/** Files in one prompt. */
export const MAX_PROMPT_FILES = 50;
/** Characters of code lines in one prompt, over all files. */
export const MAX_PROMPT_CODE_LENGTH = 100_000;
/** Characters kept from one line; a longer line, usually minified code, is cut. */
export const MAX_PROMPT_LINE_LENGTH = 500;
export const MAX_PROMPT_DESCRIPTION_LENGTH = 4_000;

/** Output tokens a provider is asked to stay within. */
export const MAX_OUTPUT_TOKENS = 2_000;
/**
 * Added to every output limit sent to OpenAI and Azure. There the one limit covers a reasoning
 * model's thinking as well as its answer, and the thinking alone can use up the answer's room
 * (D-154). A model that does not think never uses it.
 */
export const REASONING_ALLOWANCE_TOKENS = 6_000;
/** Characters accepted in a reply; a longer one is rejected unread. */
export const MAX_RESPONSE_LENGTH = 50_000;
/** Suggestions looked at in one reply. */
export const MAX_AI_FINDINGS = 10;
export const MAX_AI_MESSAGE_LENGTH = 600;
export const MAX_AI_SUGGESTION_LENGTH = 600;

export const DEFAULT_AI_TIMEOUT_MS = 60_000;
export const MAX_AI_TIMEOUT_MS = 300_000;

/** Long enough for a Bedrock inference-profile ARN. */
export const MAX_PROVIDER_LABEL_LENGTH = 200;
/** Validation issues are published, so they are bounded. */
export const MAX_SETTINGS_ISSUE_LENGTH = 300;

/*
 * The tool loop, used in runner mode only (docs/DESIGN-RUNNER.md, sections 8 and 13).
 */

/** Requests to the model in one review, the closing one not counted. */
export const MAX_TOOL_STEPS = 20;
/** Input and output tokens of one review, summed over its requests, as the provider reports them. */
export const MAX_TOOL_LOOP_TOKENS = 400_000;
/** Times one conversation asks again after a reply with neither text nor a tool request. */
export const MAX_EMPTY_TURN_RETRIES = 1;
/** Output tokens the model is asked to stay within, per request. */
export const MAX_TOOL_STEP_OUTPUT_TOKENS = 4_000;
/** Wall-clock time for the whole loop. */
export const DEFAULT_TOOL_LOOP_TIMEOUT_MS = 240_000;
export const MAX_TOOL_LOOP_TIMEOUT_MS = 900_000;
/** Tool requests served from one reply; further ones are refused. */
export const MAX_TOOL_CALLS_PER_STEP = 8;
/** Characters kept of one tool's answer, whatever the tool returned. */
export const MAX_TOOL_RESULT_LENGTH = 50_000;
/** A provider's identifier for a tool request, and a tool's name, as accepted from a reply. */
export const MAX_TOOL_CALL_ID_LENGTH = 200;
export const MAX_TOOL_NAME_LENGTH = 64;

/** Prices are given for this many tokens. */
export const TOKENS_PER_PRICE = 1_000_000;
/** A higher price per million tokens is a mistake in the workflow, not a price. */
export const MAX_PRICE_PER_MILLION = 100_000;

/*
 * The larger review: two specialists and a lead (docs/DESIGN-RUNNER.md, sections 9 and 13.2).
 * Each number bounds the whole review, not one of its passes. A pass may use an equal share of
 * what is left, so what one pass does not use is there for the next (D-127).
 */

/** Requests to the model over all passes, every closing request included. */
export const MAX_DEEP_REVIEW_REQUESTS = 40;
/** Input and output tokens over all passes, as the provider reports them. */
export const MAX_DEEP_REVIEW_TOKENS = 800_000;
/** Wall-clock time over all passes, which run one after another. */
export const DEEP_REVIEW_TIMEOUT_MS = 360_000;
