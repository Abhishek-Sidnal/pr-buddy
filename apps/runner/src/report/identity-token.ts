import { z } from "zod";
import { IDENTITY_TOKEN_TIMEOUT_MS, MAX_IDENTITY_TOKEN_LENGTH } from "../limits.js";
import { withTimeLimit } from "./with-time-limit.js";

/** Where and with what a job asks GitHub for an identity token. GitHub sets both, or neither. */
export interface IdentityRequest {
  readonly url: string;
  /** A credential of this job. It is sent to `url` and nowhere else. */
  readonly token: string;
}

export type IdentityTokenResult =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly httpStatus?: number };

/**
 * The characters a signed token is made of. None of them can end a header or a line, so the
 * token cannot add a second workflow command to the one that masks it.
 */
const answerSchema = z.object({
  value: z
    .string()
    .max(MAX_IDENTITY_TOKEN_LENGTH)
    .regex(/^[A-Za-z0-9._-]+$/),
});

function isHttps(url: string): boolean {
  return URL.canParse(url) && new URL(url).protocol === "https:";
}

/**
 * Asks GitHub for a token that says which run this is, made out to one audience. Never rejects:
 * without a token there is no report, and the review is what it was.
 */
export async function requestIdentityToken(
  send: typeof fetch,
  request: IdentityRequest,
  audience: string,
): Promise<IdentityTokenResult> {
  if (!isHttps(request.url)) {
    return { ok: false };
  }
  try {
    return await withTimeLimit(IDENTITY_TOKEN_TIMEOUT_MS, async (signal) => {
      const response = await send(`${request.url}&audience=${encodeURIComponent(audience)}`, {
        headers: { authorization: `bearer ${request.token}` },
        redirect: "error",
        signal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        return { ok: false, httpStatus: response.status };
      }
      const answer = answerSchema.safeParse(await response.json());
      return answer.success ? { ok: true, token: answer.data.value } : { ok: false };
    });
  } catch {
    // The error is dropped unread: it may name the address, which belongs to this job alone.
    return { ok: false };
  }
}
