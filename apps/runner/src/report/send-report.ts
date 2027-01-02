import { RUNNER_REPORT_PATH } from "@pr-buddy/github-client";
import { REPORT_TIMEOUT_MS } from "../limits.js";
import { withTimeLimit } from "./with-time-limit.js";

/**
 * Sends one report and returns the status of the answer. There is one attempt (D-163). A
 * redirect is an error, because following it would hand the token to another address.
 *
 * Rejects when no answer came.
 */
export async function sendReport(
  send: typeof fetch,
  serviceOrigin: string,
  token: string,
  body: string,
): Promise<number> {
  return withTimeLimit(REPORT_TIMEOUT_MS, async (signal) => {
    const response = await send(`${serviceOrigin}${RUNNER_REPORT_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body,
      redirect: "error",
      signal,
    });
    // Release the connection without looking at what the service said.
    void response.body?.cancel().catch(() => undefined);
    return response.status;
  });
}
