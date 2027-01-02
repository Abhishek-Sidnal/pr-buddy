import { generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createGitHubKeySource,
  KEY_SET_LIFETIME_MS,
  MAX_KEY_SET_BYTES,
  MIN_READ_INTERVAL_MS,
  type KeySource,
} from "../../src/modules/runner-reports/key-source.js";
import {
  createFakeKeyServer,
  createSigningKey,
  toJwk,
  type FakeKeyServer,
} from "../helpers/identity-tokens.js";
import { createRecordingLogger, type RecordingLogger } from "../helpers/recording-logger.js";

const first = createSigningKey("first");
const added = createSigningKey("added");

let clock: number;
let logger: RecordingLogger;
let server: FakeKeyServer;
let source: KeySource;

const isFound = async (keyId: string): Promise<boolean> => (await source.find(keyId)) !== undefined;

beforeEach(() => {
  clock = 1_000_000;
  logger = createRecordingLogger();
  server = createFakeKeyServer([toJwk(first)]);
  source = createGitHubKeySource({
    logger,
    fetch: server.fetch,
    now: () => clock,
    timeoutMs: 50,
  });
});

describe("GitHub's key set", () => {
  it("is read once and kept for an hour", async () => {
    expect((await source.find("first"))?.equals(first.publicKey)).toBe(true);
    clock += KEY_SET_LIFETIME_MS - 1;
    expect(await isFound("first")).toBe(true);
    expect(server.requests).toHaveLength(1);

    clock += 1;
    expect(await isFound("first")).toBe(true);
    expect(server.requests).toHaveLength(2);
  });

  it("is read once for requests that arrive together", async () => {
    const found = await Promise.all([isFound("first"), isFound("first"), isFound("other")]);

    expect(found).toEqual([true, true, false]);
    expect(server.requests).toHaveLength(1);
  });

  it("is read again for a key name it does not hold, which finds a new key", async () => {
    await isFound("first");
    server.answer = () => Response.json({ keys: [toJwk(first), toJwk(added)] });
    clock += MIN_READ_INTERVAL_MS;

    expect(await isFound("added")).toBe(true);
    expect(server.requests).toHaveLength(2);
  });

  it("is read at most once a minute, whatever names are invented", async () => {
    await isFound("first");
    clock += MIN_READ_INTERVAL_MS;
    for (let index = 0; index < 20; index += 1) {
      expect(await isFound(`invented-${index}`)).toBe(false);
    }
    expect(server.requests).toHaveLength(2);

    clock += MIN_READ_INTERVAL_MS - 1;
    expect(await isFound("invented")).toBe(false);
    expect(server.requests).toHaveLength(2);

    clock += 1;
    expect(await isFound("invented")).toBe(false);
    expect(server.requests).toHaveLength(3);
  });

  it("is not asked for again within a minute of a failed read", async () => {
    server.answer = () => new Response("", { status: 503 });

    expect(await isFound("first")).toBe(false);
    expect(await isFound("first")).toBe(false);
    expect(server.requests).toHaveLength(1);
  });

  it("drops a key that GitHub no longer lists", async () => {
    await isFound("first");
    server.answer = () => Response.json({ keys: [toJwk(added)] });
    clock += KEY_SET_LIFETIME_MS;

    expect(await isFound("first")).toBe(false);
  });

  it("uses the global fetch and the system's clock when none are given", async () => {
    vi.stubGlobal("fetch", server.fetch);
    try {
      const found = await createGitHubKeySource({ logger }).find("first");

      expect(found).toBeDefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a read of the key set that fails", () => {
  const failures: [string, string, FakeKeyServer["answer"]][] = [
    ["an error status", "KeySetStatus", () => new Response("KEYS-CANARY", { status: 500 })],
    ["text that is not JSON", "KeySetUnreadable", () => new Response("KEYS-CANARY")],
    ["another shape", "KeySetUnreadable", () => Response.json({ jwks: "KEYS-CANARY" })],
    ["no body", "KeySetUnreadable", () => new Response(null)],
    ["no usable key", "KeySetEmpty", () => Response.json({ keys: [] })],
    [
      "more than it may hold",
      "KeySetTooLarge",
      () => Response.json({ keys: [toJwk(first)], filler: "x".repeat(MAX_KEY_SET_BYTES) }),
    ],
    [
      "no answer in time",
      "TimeoutError",
      (signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(signal.reason as Error);
          });
        }),
    ],
    [
      "something that is not an error",
      "NonError",
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      () => Promise.reject("KEYS-CANARY"),
    ],
  ];

  it.each(failures)("keeps the old keys after %s", async (_what, errorName, answer) => {
    await isFound("first");
    server.answer = answer;
    clock += KEY_SET_LIFETIME_MS;

    expect(await isFound("first")).toBe(true);
    expect(server.requests).toHaveLength(2);
    expect(logger.entries).toEqual([
      {
        level: "warn",
        fields: { errorName },
        message: "GitHub's keys for identity tokens could not be read",
      },
    ]);
  });

  it.each(failures)(
    "finds no key after %s when there are none yet",
    async (_what, _name, answer) => {
      server.answer = answer;

      expect(await isFound("first")).toBe(false);
      expect(logger.text()).not.toContain("KEYS-CANARY");
    },
  );
});

describe("keys that are not for these signatures", () => {
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const short = generateKeyPairSync("rsa", { modulusLength: 1_024 });

  it.each<[string, object]>([
    ["an elliptic curve key", { ...ec.publicKey.export({ format: "jwk" }), kid: "x", use: "sig" }],
    ["a shared secret", { kty: "oct", k: "AAAA", kid: "x" }],
    ["a key for encryption", toJwk(added, { kid: "x", use: "enc" })],
    ["a key for another algorithm", toJwk(added, { kid: "x", alg: "RS512" })],
    ["a short key", { ...short.publicKey.export({ format: "jwk" }), kid: "x" }],
    ["a key without a name", toJwk(added, { kid: undefined })],
    ["a key whose numbers are not encoded", toJwk(added, { kid: "x", n: "not base64url!" })],
    ["something else", ["x"]],
  ])("passes over %s and keeps the others", async (_what, key) => {
    server.answer = () => Response.json({ keys: [key, toJwk(first)] });

    expect(await isFound("x")).toBe(false);
    expect(await isFound("first")).toBe(true);
  });

  it("accepts a key that states neither its use nor its algorithm", async () => {
    server.answer = () =>
      Response.json({ keys: [toJwk(first, { use: undefined, alg: undefined })] });

    expect(await isFound("first")).toBe(true);
  });
});
