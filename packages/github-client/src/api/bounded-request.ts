import type { Octokit } from "@octokit/rest";

/** Why GitHub's answer to a bounded request could not be used. */
export type UnusableReason = "Timeout" | "TooLarge" | "Unreadable";

/**
 * GitHub's answer could not be used. The name says what was asked and why it failed, for
 * example `DependencyReviewTimeout`; nothing of the answer is carried.
 */
export class UnusableAnswerError extends Error {
  constructor(subject: string, reason: UnusableReason) {
    super("GitHub's answer could not be used.");
    this.name = `${subject}${reason}`;
  }
}

export interface RequestBounds {
  /** What is asked for, in fixed words; the start of an error's name. */
  readonly subject: string;
  /** Longest wait for all requests together. */
  readonly timeoutMs: number;
  /** Bytes read over all requests together. */
  readonly maxBytes: number;
}

export interface BoundedAnswer {
  /** The body, read as JSON. Not checked. */
  readonly value: unknown;
  /** Whether GitHub says there is another page. */
  readonly hasNext: boolean;
}

/** Asks GitHub for one thing. Rejects when it refuses or its answer cannot be used. */
export type BoundedGet = (
  route: string,
  parameters: Readonly<Record<string, string | number>>,
) => Promise<BoundedAnswer>;

/**
 * Creates a function for reading from GitHub where all requests share one time limit and one
 * limit on bytes. Nothing is retried: what is read this way is an extra, and a review must not
 * wait for it.
 */
export function createBoundedGet(octokit: Octokit, bounds: RequestBounds): BoundedGet {
  const { subject } = bounds;
  const signal = AbortSignal.timeout(bounds.timeoutMs);
  let remainingBytes = bounds.maxBytes;

  /** Reads a body as JSON, giving up as soon as it is longer than what is left. */
  async function readJson(body: ReadableStream<Uint8Array>): Promise<unknown> {
    const chunks: Uint8Array[] = [];
    const reader = body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      remainingBytes -= part.value.byteLength;
      if (remainingBytes < 0) {
        await reader.cancel();
        throw new UnusableAnswerError(subject, "TooLarge");
      }
      chunks.push(part.value);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      // A JSON error quotes the text it could not parse.
      throw new UnusableAnswerError(subject, "Unreadable");
    }
  }

  return async (route, parameters) => {
    try {
      const response = await octokit.request(route, {
        ...parameters,
        // The body is handed over unread, so that its size can be limited while reading.
        request: { signal, parseSuccessResponseBody: false },
      });
      const body: unknown = response.data;
      if (!(body instanceof ReadableStream)) {
        throw new UnusableAnswerError(subject, "Unreadable");
      }
      return {
        value: await readJson(body),
        // Only whether there is a next page is taken from the header, never its address.
        hasNext: response.headers.link?.includes('rel="next"') === true,
      };
    } catch (error) {
      throw signal.aborted ? new UnusableAnswerError(subject, "Timeout") : error;
    }
  };
}
