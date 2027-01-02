import { RUNNER_REPORT_PATH } from "@pr-buddy/github-client";

export const SERVICE = "https://pr-buddy.example.test";
export const IDENTITY = {
  url: "https://identity.example.test/token?api-version=2.0",
  token: "REQUEST-TOKEN-CANARY",
};
export const IDENTITY_TOKEN = "IDENTITY-TOKEN-CANARY";

export interface SentRequest {
  readonly url: string;
  readonly init: RequestInit;
}

/** An answer, an error to throw, or "never": no answer until the request is stopped. */
export type FakeAnswer = Response | Error | "never";

/**
 * GitHub's endpoint for identity tokens and a PR Buddy service, behind one `fetch`. Nothing
 * reaches the network. `log` holds what happened in order: requests, and text written.
 */
export class FakeReportService {
  readonly sent: SentRequest[] = [];
  readonly log: string[] = [];
  identity: () => FakeAnswer = () => Response.json({ value: IDENTITY_TOKEN });
  service: () => FakeAnswer = () => new Response("BODY-CANARY", { status: 201 });

  readonly fetch: typeof fetch = (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    this.sent.push({ url, init });
    this.log.push(`${init.method ?? "GET"} ${url}`);
    const answer = url === `${SERVICE}${RUNNER_REPORT_PATH}` ? this.service() : this.identity();
    if (answer instanceof Error) {
      return Promise.reject(answer);
    }
    if (answer === "never") {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new DOMException("Stopped.", "AbortError"));
        });
      });
    }
    return Promise.resolve(answer);
  };

  readonly writeOutput = (text: string): void => {
    this.log.push(text);
  };

  /** The report that was sent, as text; empty when there was none. */
  get reportText(): string {
    const body = this.sent.find(({ init }) => init.method === "POST")?.init.body;
    return typeof body === "string" ? body : "";
  }
}
