import { constants, verify } from "node:crypto";
import { z } from "zod";
import { MAX_KEY_ID_LENGTH, type KeySource } from "./key-source.js";

export const TOKEN_ISSUER = "https://token.actions.githubusercontent.com";
export const MAX_TOKEN_BYTES = 8 * 1_024;
/** A token is refused this long after it was issued, whatever its own expiry says (D-161). */
export const MAX_TOKEN_AGE_SECONDS = 15 * 60;
/** How far GitHub's clock and ours may differ. */
export const CLOCK_TOLERANCE_SECONDS = 60;

const TOKEN_PARTS = 3;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const MERGE_REF = /^refs\/pull\/([1-9]\d{0,9})\/merge$/;
/** The largest value of the database's `integer`. */
const MAX_INTEGER = 2_147_483_647;

/**
 * Only the algorithm and the key's name are taken from the header. A key, or the address of one,
 * that a token brings along (`jwk`, `jku`, `x5u`, `x5c`) is not even read.
 */
const headerSchema = z.object({
  alg: z.literal("RS256"),
  kid: z.string().min(1).max(MAX_KEY_ID_LENGTH),
  // "crit" lists extensions that must be understood. None is, so a token with it is refused.
  crit: z.undefined().optional(),
});

/** GitHub writes numbers in claims as text. Fifteen digits always fit in a JavaScript number. */
const numericIdSchema = z
  .string()
  .regex(/^[1-9]\d{0,14}$/)
  .transform(Number);
const nameSchema = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/);
const secondsSchema = z.number().int().min(0);

const claimsSchema = z.object({
  iss: z.literal(TOKEN_ISSUER),
  // One string. A list that also holds this service's address is a token for others as well.
  aud: z.string(),
  exp: secondsSchema,
  nbf: secondsSchema,
  iat: secondsSchema,
  event_name: z.literal("pull_request"),
  ref: z.string().transform((ref, context) => {
    const pullRequestNumber = Number(MERGE_REF.exec(ref)?.[1]);
    if (!(pullRequestNumber <= MAX_INTEGER)) {
      context.addIssue({ code: "custom", message: "is not the merge commit of a pull request" });
      return z.NEVER;
    }
    return pullRequestNumber;
  }),
  repository_id: numericIdSchema,
  repository: z.string(),
  repository_owner: nameSchema,
  run_id: numericIdSchema,
  run_attempt: numericIdSchema.pipe(z.number().max(MAX_INTEGER)),
});

/** What GitHub signed about a run. Everything that separates one account from another. */
export interface RunIdentity {
  readonly repositoryId: number;
  readonly owner: string;
  readonly name: string;
  readonly pullRequestNumber: number;
  readonly runId: number;
  readonly runAttempt: number;
}

/** Which check failed, for the log. The caller of the service is never told. */
export type TokenFailure =
  | "too-large"
  | "malformed"
  | "header"
  | "unknown-key"
  | "signature"
  | "claims"
  | "audience"
  | "expired"
  | "not-yet-valid"
  | "too-old";

export type TokenCheck =
  | { readonly ok: true; readonly identity: RunIdentity }
  | { readonly ok: false; readonly reason: TokenFailure };

export interface TokenCheckOptions {
  readonly keySource: KeySource;
  /** The service's own public address, which the token must be meant for. */
  readonly audience: string;
  /** Milliseconds since 1970; replaced in tests. */
  readonly now?: () => number;
}

const refuse = (reason: TokenFailure): TokenCheck => ({ ok: false, reason });

/** Reads one part of a token as JSON; `undefined` if it is not. */
function decodeJson(part: string): unknown {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Checks an identity token that GitHub issued to a job (DESIGN-RUNNER.md, section 16.2). The
 * algorithm is fixed, the key comes only from GitHub's key set, and no claim is looked at before
 * the signature is valid. A bad token is a result, never an exception.
 */
export async function checkIdentityToken(
  token: string,
  options: TokenCheckOptions,
): Promise<TokenCheck> {
  if (Buffer.byteLength(token) > MAX_TOKEN_BYTES) {
    return refuse("too-large");
  }
  const parts = token.split(".");
  const [header, payload, signature] = parts;
  if (
    parts.length !== TOKEN_PARTS ||
    header === undefined ||
    payload === undefined ||
    signature === undefined ||
    !parts.every((part) => BASE64URL.test(part))
  ) {
    return refuse("malformed");
  }

  const parsedHeader = headerSchema.safeParse(decodeJson(header));
  if (!parsedHeader.success) {
    return refuse("header");
  }
  const key = await options.keySource.find(parsedHeader.data.kid);
  if (key === undefined) {
    return refuse("unknown-key");
  }
  const isSigned = verify(
    "sha256",
    Buffer.from(`${header}.${payload}`),
    { key, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(signature, "base64url"),
  );
  if (!isSigned) {
    return refuse("signature");
  }

  const parsedClaims = claimsSchema.safeParse(decodeJson(payload));
  if (!parsedClaims.success) {
    return refuse("claims");
  }
  const claims = parsedClaims.data;
  const [owner, name, ...rest] = claims.repository.split("/");
  const parsedName = nameSchema.safeParse(name);
  if (owner !== claims.repository_owner || !parsedName.success || rest.length > 0) {
    return refuse("claims");
  }
  if (claims.aud !== options.audience) {
    return refuse("audience");
  }

  const now = (options.now ?? Date.now)() / 1_000;
  if (now >= claims.exp + CLOCK_TOLERANCE_SECONDS) {
    return refuse("expired");
  }
  if (Math.max(claims.nbf, claims.iat) > now + CLOCK_TOLERANCE_SECONDS) {
    return refuse("not-yet-valid");
  }
  if (now >= claims.iat + MAX_TOKEN_AGE_SECONDS + CLOCK_TOLERANCE_SECONDS) {
    return refuse("too-old");
  }

  return {
    ok: true,
    identity: {
      repositoryId: claims.repository_id,
      owner,
      name: parsedName.data,
      pullRequestNumber: claims.ref,
      runId: claims.run_id,
      runAttempt: claims.run_attempt,
    },
  };
}
