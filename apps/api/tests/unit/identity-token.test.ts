import { constants, createHmac, sign } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  checkIdentityToken,
  MAX_TOKEN_BYTES,
  type TokenCheck,
} from "../../src/modules/runner-reports/identity-token.js";
import { createGitHubKeySource } from "../../src/modules/runner-reports/key-source.js";
import {
  buildClaims,
  createFakeKeyServer,
  createSigningKey,
  encodePart,
  signToken,
  toJwk,
  type Claims,
  type FakeKeyServer,
} from "../helpers/identity-tokens.js";
import { createRecordingLogger } from "../helpers/recording-logger.js";

const AUDIENCE = "https://buddy.example";
const NOW = Date.parse("2027-01-02T12:00:00.000Z");
const NOW_SECONDS = NOW / 1_000;
const MINUTE = 60;

const github = createSigningKey("github-1");
const second = createSigningKey("github-2");
const attacker = createSigningKey("attacker");

let server: FakeKeyServer;
let check: (token: string) => Promise<TokenCheck>;

const claims = (overrides: Claims = {}): Claims => buildClaims(AUDIENCE, NOW, overrides);

beforeEach(() => {
  server = createFakeKeyServer([toJwk(github), toJwk(second)]);
  const keySource = createGitHubKeySource({
    logger: createRecordingLogger(),
    fetch: server.fetch,
    now: () => NOW,
  });
  check = (token) => checkIdentityToken(token, { keySource, audience: AUDIENCE, now: () => NOW });
});

describe("an identity token that GitHub issued for this service", () => {
  it("gives the repository, the pull request and the run", async () => {
    expect(await check(signToken(github, claims()))).toEqual({
      ok: true,
      identity: {
        repositoryId: 2002,
        owner: "acme",
        name: "widgets",
        pullRequestNumber: 7,
        runId: 987654321,
        runAttempt: 1,
      },
    });
  });

  it("is accepted from any key of the set, by its name", async () => {
    expect((await check(signToken(second, claims()))).ok).toBe(true);
  });

  it("uses the system's clock when none is given", async () => {
    const keySource = { find: () => Promise.resolve(github.publicKey) };
    const token = signToken(github, buildClaims(AUDIENCE, Date.now()));

    expect((await checkIdentityToken(token, { keySource, audience: AUDIENCE })).ok).toBe(true);
  });

  it.each<[string, Claims]>([
    ["expired less than a minute ago", { exp: NOW_SECONDS - MINUTE + 1 }],
    ["valid in less than a minute", { nbf: NOW_SECONDS + MINUTE }],
    ["issued fifteen minutes ago", { iat: NOW_SECONDS - 15 * MINUTE }],
  ])("is accepted within the tolerance: %s", async (_what, overrides) => {
    expect((await check(signToken(github, claims(overrides)))).ok).toBe(true);
  });
});

describe("a forged signature", () => {
  it.each(["none", "None", "NONE"])("refuses an unsigned token (alg %s)", async (alg) => {
    const unsigned = `${encodePart({ alg, kid: github.keyId })}.${encodePart(claims())}`;

    expect(await check(`${unsigned}.`)).toEqual({ ok: false, reason: "malformed" });
    expect(await check(`${unsigned}.AAAA`)).toEqual({ ok: false, reason: "header" });
  });

  it("refuses RS256 with an empty signature", async () => {
    const [header, payload] = signToken(github, claims()).split(".");

    expect(await check(`${header ?? ""}.${payload ?? ""}.`)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("refuses HS256 signed with the public key as the secret", async () => {
    const signed = `${encodePart({ alg: "HS256", kid: github.keyId })}.${encodePart(claims())}`;
    for (const secret of [
      github.publicKey.export({ type: "spki", format: "pem" }),
      github.publicKey.export({ type: "spki", format: "der" }),
    ]) {
      const mac = createHmac("sha256", secret).update(signed).digest("base64url");

      expect(await check(`${signed}.${mac}`)).toEqual({ ok: false, reason: "header" });
    }
  });

  it("refuses a shared-secret signature that calls itself RS256", async () => {
    const signed = `${encodePart({ alg: "RS256", kid: github.keyId })}.${encodePart(claims())}`;
    const secret = github.publicKey.export({ type: "spki", format: "pem" });
    const mac = createHmac("sha256", secret).update(signed).digest("base64url");

    expect(await check(`${signed}.${mac}`)).toEqual({ ok: false, reason: "signature" });
  });

  it("refuses a key that is not in the key set", async () => {
    expect(await check(signToken(attacker, claims()))).toEqual({
      ok: false,
      reason: "unknown-key",
    });
  });

  it("refuses an attacker's signature under the name of GitHub's key", async () => {
    expect(await check(signToken(attacker, claims(), { kid: github.keyId }))).toEqual({
      ok: false,
      reason: "signature",
    });
  });

  it("refuses a signature by one of GitHub's keys under the name of another", async () => {
    expect(await check(signToken(github, claims(), { kid: second.keyId }))).toEqual({
      ok: false,
      reason: "signature",
    });
  });

  it.each([
    ["jwk", { jwk: toJwk(attacker) }],
    ["jku", { jku: "https://attacker.example/jwks" }],
    ["x5u", { x5u: "https://attacker.example/cert" }],
  ])("never takes a key from the token's %s header", async (_name, header) => {
    expect(await check(signToken(attacker, claims(), header))).toEqual({
      ok: false,
      reason: "unknown-key",
    });
    expect(await check(signToken(attacker, claims(), { ...header, kid: github.keyId }))).toEqual({
      ok: false,
      reason: "signature",
    });
    // The fake server refuses every address but GitHub's, and it was asked only once.
    expect(server.requests).toHaveLength(1);
  });

  it("refuses changed claims under the old signature", async () => {
    const [header, , signature] = signToken(github, claims()).split(".");
    const changed = encodePart(claims({ repository_id: "3003" }));

    expect(await check(`${header ?? ""}.${changed}.${signature ?? ""}`)).toEqual({
      ok: false,
      reason: "signature",
    });
  });

  it("refuses PS256, whether or not it admits to it", async () => {
    for (const [alg, reason] of [
      ["PS256", "header"],
      ["RS256", "signature"],
    ]) {
      const signed = `${encodePart({ alg, kid: github.keyId })}.${encodePart(claims())}`;
      const signature = sign("sha256", Buffer.from(signed), {
        key: github.privateKey,
        padding: constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 32,
      });

      expect(await check(`${signed}.${signature.toString("base64url")}`)).toEqual({
        ok: false,
        reason,
      });
    }
  });

  it("refuses RS384, whether or not it admits to it", async () => {
    for (const [alg, reason] of [
      ["RS384", "header"],
      ["RS256", "signature"],
    ]) {
      const signed = `${encodePart({ alg, kid: github.keyId })}.${encodePart(claims())}`;
      const signature = sign("sha384", Buffer.from(signed), github.privateKey);

      expect(await check(`${signed}.${signature.toString("base64url")}`)).toEqual({
        ok: false,
        reason,
      });
    }
  });

  it.each<[string, Record<string, unknown>]>([
    ["no key name", { kid: undefined }],
    ["an empty key name", { kid: "" }],
    ["a key name that is not text", { kid: 1 }],
    ["an endless key name", { kid: "k".repeat(201) }],
    ["no algorithm", { alg: undefined }],
    ["a list of algorithms", { alg: ["RS256"] }],
    ["an extension that must be understood", { crit: ["exp"] }],
  ])("refuses a header with %s", async (_what, header) => {
    expect(await check(signToken(github, claims(), header))).toEqual({
      ok: false,
      reason: "header",
    });
  });
});

describe("a token that is not one", () => {
  it.each([
    ["nothing", ""],
    ["one part", "abc"],
    ["two parts", "abc.def"],
    ["four parts", "abc.def.ghi.jkl"],
    ["an empty part", "abc..ghi"],
    ["characters that are not base64url", "a+c.d/f.gh="],
  ])("refuses %s", async (_what, token) => {
    expect(await check(token)).toEqual({ ok: false, reason: "malformed" });
  });

  it.each([
    ["not JSON", "no json"],
    ["a list", []],
    ["nothing", "null"],
  ])("refuses a header that is %s", async (_what, header) => {
    expect(await check(`${encodePart(header)}.${encodePart(claims())}.AAAA`)).toEqual({
      ok: false,
      reason: "header",
    });
  });

  it.each([
    ["not JSON", "no json"],
    ["a list", []],
    ["nothing", "null"],
  ])("refuses signed claims that are %s", async (_what, payload) => {
    expect(await check(signToken(github, payload))).toEqual({ ok: false, reason: "claims" });
  });

  it("refuses more than 8 KB, even when it is signed", async () => {
    const token = signToken(github, claims({ filler: "x".repeat(MAX_TOKEN_BYTES) }));

    expect(await check(token)).toEqual({ ok: false, reason: "too-large" });
    expect(server.requests).toEqual([]);
  });
});

describe("a token of GitHub's that is not meant for this", () => {
  it.each<[string, Claims, string]>([
    ["another issuer", { iss: "https://attacker.example" }, "claims"],
    ["the issuer with a slash", { iss: "https://token.actions.githubusercontent.com/" }, "claims"],
    ["another service's address", { aud: "https://other.example" }, "audience"],
    ["this address with a slash", { aud: `${AUDIENCE}/` }, "audience"],
    ["GitHub's default audience", { aud: "https://github.com/acme" }, "audience"],
    [
      "a list that holds the right audience",
      { aud: [AUDIENCE, "https://other.example"] },
      "claims",
    ],
    ["a list of only the right audience", { aud: [AUDIENCE] }, "claims"],
    ["an expiry a minute ago", { exp: NOW_SECONDS - MINUTE }, "expired"],
    ["a start in the future", { nbf: NOW_SECONDS + MINUTE + 1 }, "not-yet-valid"],
    ["an issue time in the future", { iat: NOW_SECONDS + MINUTE + 1 }, "not-yet-valid"],
    [
      "an issue time 16 minutes ago, though it has not expired",
      { iat: NOW_SECONDS - 16 * MINUTE },
      "too-old",
    ],
    ["a push", { event_name: "push" }, "claims"],
    ["pull_request_target", { event_name: "pull_request_target" }, "claims"],
    ["a branch", { ref: "refs/heads/main" }, "claims"],
    ["a branch named like a pull request", { ref: "refs/heads/refs/pull/7/merge" }, "claims"],
    ["the head of a pull request", { ref: "refs/pull/7/head" }, "claims"],
    ["something after the pull request", { ref: "refs/pull/7/merge\n" }, "claims"],
    ["pull request zero", { ref: "refs/pull/0/merge" }, "claims"],
    ["a pull request number too large to store", { ref: "refs/pull/2147483648/merge" }, "claims"],
    ["an owner that is not the repository's", { repository_owner: "rival" }, "claims"],
    ["a repository without an owner", { repository: "widgets" }, "claims"],
    ["a repository with three parts", { repository: "acme/widgets/x" }, "claims"],
    ["a repository with an empty name", { repository: "acme/" }, "claims"],
    ["a repository ID given as a number", { repository_id: 2002 }, "claims"],
    ["a repository ID with a sign", { repository_id: "-2002" }, "claims"],
    ["a repository ID in another notation", { repository_id: "2e3" }, "claims"],
    ["a run ID that is not exact as a number", { run_id: "9007199254740993" }, "claims"],
    ["an attempt too large to store", { run_attempt: "2147483648" }, "claims"],
    ["attempt zero", { run_attempt: "0" }, "claims"],
    ["times given as text", { exp: String(NOW_SECONDS + 300) }, "claims"],
  ])("refuses %s", async (_what, overrides, reason) => {
    expect(await check(signToken(github, claims(overrides)))).toEqual({ ok: false, reason });
  });

  it.each([
    "iss",
    "aud",
    "exp",
    "nbf",
    "iat",
    "event_name",
    "ref",
    "repository_id",
    "repository",
    "repository_owner",
    "run_id",
    "run_attempt",
  ])("refuses a token without %s", async (name) => {
    expect(await check(signToken(github, claims({ [name]: undefined })))).toEqual({
      ok: false,
      reason: "claims",
    });
  });
});
