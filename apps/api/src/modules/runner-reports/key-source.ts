import { createPublicKey, type KeyObject } from "node:crypto";
import { z } from "zod";
import type { Logger } from "../../logger.js";

/** Where GitHub publishes the keys that sign identity tokens. Fixed: no setting changes it. */
export const KEY_SET_URL = "https://token.actions.githubusercontent.com/.well-known/jwks";

/** How long a key set is used before it is read again. */
export const KEY_SET_LIFETIME_MS = 60 * 60 * 1_000;
/** The least time between two reads, whatever asks for them and however the last one ended. */
export const MIN_READ_INTERVAL_MS = 60 * 1_000;
/** Longest wait for GitHub's answer. The Action waits 10 seconds for ours. */
const READ_TIMEOUT_MS = 5_000;
export const MAX_KEY_SET_BYTES = 64 * 1_024;
const MAX_KEYS = 100;
export const MAX_KEY_ID_LENGTH = 200;
/** RS256 needs a key of at least this size (RFC 7518, section 3.3). */
const MIN_MODULUS_BITS = 2_048;

const base64UrlSchema = z.string().regex(/^[A-Za-z0-9_-]+$/);

const keySetSchema = z.object({ keys: z.array(z.unknown()).max(MAX_KEYS) });

/** An RSA key for signatures. A key of any other kind in the set is passed over. */
const signingKeySchema = z.object({
  kty: z.literal("RSA"),
  use: z.literal("sig").optional(),
  alg: z.literal("RS256").optional(),
  kid: z.string().min(1).max(MAX_KEY_ID_LENGTH),
  n: base64UrlSchema,
  e: base64UrlSchema,
});

/** The key set could not be used. The name says why; nothing of the answer is carried. */
class KeySetError extends Error {
  constructor(reason: "Status" | "TooLarge" | "Unreadable" | "Empty") {
    super("GitHub's key set could not be used.");
    this.name = `KeySet${reason}`;
  }
}

/** Finds the public key that a token's header names. */
export interface KeySource {
  /** `undefined` when there is no such key, or it could not be read. Never rejects. */
  find(keyId: string): Promise<KeyObject | undefined>;
}

export interface KeySourceOptions {
  readonly logger: Logger;
  /** Replaces the global `fetch`; used by tests. */
  readonly fetch?: typeof fetch;
  /** Replaces the clock; used by tests. */
  readonly now?: () => number;
  /** Shorter in tests. */
  readonly timeoutMs?: number;
}

/** Reads a body as text, giving up as soon as it is longer than allowed. */
async function readBounded(response: Response): Promise<string> {
  if (response.body === null) {
    throw new KeySetError("Unreadable");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > MAX_KEY_SET_BYTES) {
      await reader.cancel();
      throw new KeySetError("TooLarge");
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseKeySet(text: string): ReadonlyMap<string, KeyObject> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // A JSON error quotes the text it could not parse.
    throw new KeySetError("Unreadable");
  }
  const keySet = keySetSchema.safeParse(value);
  if (!keySet.success) {
    throw new KeySetError("Unreadable");
  }

  const keys = new Map<string, KeyObject>();
  for (const candidate of keySet.data.keys) {
    const parsed = signingKeySchema.safeParse(candidate);
    if (!parsed.success) {
      continue;
    }
    const { kid, kty, n, e } = parsed.data;
    const key = createPublicKey({ key: { kty, n, e }, format: "jwk" });
    if ((key.asymmetricKeyDetails?.modulusLength ?? 0) >= MIN_MODULUS_BITS) {
      keys.set(kid, key);
    }
  }
  if (keys.size === 0) {
    throw new KeySetError("Empty");
  }
  return keys;
}

/**
 * GitHub's key set, kept for an hour. A key name that is not in it causes a new read, and there
 * is at most one read a minute, so tokens with invented names cannot make the service send
 * requests. A read that fails leaves the keys as they were (D-158).
 */
export function createGitHubKeySource(options: KeySourceOptions): KeySource {
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? READ_TIMEOUT_MS;

  let keys: ReadonlyMap<string, KeyObject> = new Map();
  let readAt = Number.NEGATIVE_INFINITY;
  let attemptedAt = Number.NEGATIVE_INFINITY;
  let reading: Promise<void> | undefined;

  async function read(): Promise<void> {
    try {
      const response = await send(KEY_SET_URL, {
        headers: { accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new KeySetError("Status");
      }
      keys = parseKeySet(await readBounded(response));
      readAt = now();
    } catch (error) {
      options.logger.warn(
        { errorName: error instanceof Error ? error.name : "NonError" },
        "GitHub's keys for identity tokens could not be read",
      );
    }
  }

  return {
    async find(keyId) {
      const known = keys.get(keyId);
      if (known !== undefined && now() - readAt < KEY_SET_LIFETIME_MS) {
        return known;
      }
      // Requests that arrive during a read wait for that one.
      if (reading === undefined && now() - attemptedAt >= MIN_READ_INTERVAL_MS) {
        attemptedAt = now();
        reading = read().finally(() => {
          reading = undefined;
        });
      }
      await reading;
      return keys.get(keyId);
    },
  };
}
