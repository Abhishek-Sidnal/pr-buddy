import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { KEY_SET_URL } from "../../src/modules/runner-reports/key-source.js";

/** Keys and tokens like GitHub's, made for one test run. Nothing here is stored or real. */

export interface SigningKey {
  readonly keyId: string;
  readonly privateKey: KeyObject;
  readonly publicKey: KeyObject;
}

export function createSigningKey(keyId: string): SigningKey {
  return { keyId, ...generateKeyPairSync("rsa", { modulusLength: 2_048 }) };
}

/** A public key as it stands in a key set. */
export function toJwk(key: SigningKey, extra: Record<string, unknown> = {}): object {
  return {
    ...key.publicKey.export({ format: "jwk" }),
    kid: key.keyId,
    use: "sig",
    alg: "RS256",
    ...extra,
  };
}

export type Claims = Record<string, unknown>;

/** The claims GitHub signs for a pull request's run, as far as they matter here. */
export function buildClaims(audience: string, nowMs: number, overrides: Claims = {}): Claims {
  const now = Math.floor(nowMs / 1_000);
  return {
    jti: "example",
    sub: "repo:acme/widgets:pull_request",
    iss: "https://token.actions.githubusercontent.com",
    aud: audience,
    iat: now - 5,
    nbf: now - 5,
    exp: now + 300,
    event_name: "pull_request",
    ref: "refs/pull/7/merge",
    repository: "acme/widgets",
    repository_id: "2002",
    repository_owner: "acme",
    repository_owner_id: "55",
    run_id: "987654321",
    run_attempt: "1",
    ...overrides,
  };
}

export const encodePart = (value: unknown): string =>
  Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

/** Signs claims with RS256. The header can be changed without changing how it is signed. */
export function signToken(
  key: SigningKey,
  claims: unknown,
  header: Record<string, unknown> = {},
): string {
  const head = encodePart({ typ: "JWT", alg: "RS256", kid: key.keyId, ...header });
  const signed = `${head}.${encodePart(claims)}`;
  return `${signed}.${sign("sha256", Buffer.from(signed), key.privateKey).toString("base64url")}`;
}

export interface FakeKeyServer {
  readonly fetch: typeof fetch;
  readonly requests: string[];
  /** What the next requests are answered with. */
  answer: (signal: AbortSignal | undefined) => Response | Promise<Response>;
}

/** Stands in for the address where GitHub publishes its keys. */
export function createFakeKeyServer(keys: readonly object[]): FakeKeyServer {
  const server: FakeKeyServer = {
    requests: [],
    answer: () => Response.json({ keys }),
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      server.requests.push(url);
      if (url !== KEY_SET_URL) {
        throw new Error("The key set was asked for at another address.");
      }
      return server.answer(init?.signal ?? undefined);
    },
  };
  return server;
}
