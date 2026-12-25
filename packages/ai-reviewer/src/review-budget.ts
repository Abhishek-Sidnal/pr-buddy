import type { ToolLoopLimits } from "./tool-loop.js";
import { addUsage, NO_USAGE, type AiReviewUsage } from "./usage.js";

/** What bounds a review by several passes. Each is a ceiling for all of them together (D-127). */
export interface DeepReviewLimits {
  /** Requests to the model, every closing request included. At least one per pass. */
  readonly maxRequests: number;
  /** Input and output tokens, as the provider reports them. */
  readonly maxTokens: number;
  readonly maxStepOutputTokens: number;
  /** Wall-clock time, in milliseconds. */
  readonly timeoutMs: number;
}

/** Shares one review's limits between its passes, which run one after another. */
export class ReviewBudget {
  readonly #limits: DeepReviewLimits;
  readonly #now: () => number;
  readonly #startedAt: number;
  #usage: AiReviewUsage = NO_USAGE;

  constructor(limits: DeepReviewLimits, now: () => number = Date.now) {
    this.#limits = limits;
    this.#now = now;
    this.#startedAt = now();
  }

  /** What the passes so far used. */
  get usage(): AiReviewUsage {
    return this.#usage;
  }

  get elapsedMs(): number {
    return Math.max(0, Math.round(this.#now() - this.#startedAt));
  }

  /** Counts what a pass used. */
  add(usage: AiReviewUsage): void {
    this.#usage = addUsage(this.#usage, usage);
  }

  /** What is left of every limit. Never negative: a pass can overrun its share. */
  remaining(): DeepReviewLimits {
    const { requests, tokens } = this.#usage;
    const usedTokens = tokens === undefined ? 0 : tokens.inputTokens + tokens.outputTokens;
    return {
      maxRequests: Math.max(0, this.#limits.maxRequests - requests),
      maxTokens: Math.max(0, this.#limits.maxTokens - usedTokens),
      maxStepOutputTokens: this.#limits.maxStepOutputTokens,
      timeoutMs: Math.max(0, this.#limits.timeoutMs - this.elapsedMs),
    };
  }

  /**
   * An equal share of what is left for the passes still to run, or `undefined` when time is up.
   * `maxTokens` can come out at zero: the loop then allows one step and the answer.
   */
  shareOf(passesLeft: number): ToolLoopLimits | undefined {
    const left = this.remaining();
    const requests = Math.floor(left.maxRequests / passesLeft);
    const timeoutMs = Math.floor(left.timeoutMs / passesLeft);
    if (requests < 1 || timeoutMs < 1) {
      return undefined;
    }
    return {
      // The loop's own limit does not count the closing request; this budget does.
      maxSteps: requests - 1,
      maxTokens: Math.floor(left.maxTokens / passesLeft),
      maxStepOutputTokens: left.maxStepOutputTokens,
      timeoutMs,
    };
  }
}
