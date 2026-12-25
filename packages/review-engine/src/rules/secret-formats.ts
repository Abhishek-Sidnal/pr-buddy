/*
 * Credential formats with a distinctive prefix. A format is found by an `indexOf` scan for its
 * prefix; an expression then looks at a short window after it. Every expression is anchored and
 * has one bounded quantifier, so the work per candidate is constant and the work per line is
 * proportional to its length. Patterns are never taken from configuration (D-118).
 */

/** A prefix the vendor documents, and a body of the expected shape. */
const KNOWN_FORMAT_CONFIDENCE = 0.9;
/** Firebase documents the same kind of key as fine to include in code. */
const OFTEN_PUBLIC_CONFIDENCE = 0.7;

/** Characters after a prefix that are looked at. Longer than any minimum below. */
const BODY_WINDOW = 80;

export interface SecretMatch {
  /** What was found, in fixed words. Never text from the line. */
  readonly kind: string;
  readonly confidence: number;
}

interface SecretFormat extends SecretMatch {
  readonly prefixes: readonly string[];
  /** Anchored at the first character after the prefix. */
  readonly body: RegExp;
  /** Private key headers are followed by key text that this check does not see. */
  readonly skipPlaceholders: boolean;
}

function tokenFormat(kind: string, prefixes: readonly string[], body: RegExp): SecretFormat {
  return { kind, prefixes, body, confidence: KNOWN_FORMAT_CONFIDENCE, skipPlaceholders: true };
}

const SECRET_FORMATS: readonly SecretFormat[] = [
  tokenFormat("AWS access key ID", ["AKIA", "ASIA"], /^[A-Z0-9]{16}(?![A-Za-z0-9_])/),
  tokenFormat("GitHub token", ["ghp_", "gho_", "ghu_", "ghr_"], /^[A-Za-z0-9]{36,80}/),
  // Newer installation tokens are an app ID, an underscore and a JSON Web Token.
  tokenFormat("GitHub token", ["ghs_", "github_pat_"], /^[A-Za-z0-9_]{36,80}/),
  tokenFormat("GitLab token", ["glpat-", "gldt-", "glptt-", "glrt-"], /^[A-Za-z0-9_-]{20,80}/),
  tokenFormat("Slack token", ["xoxb-", "xoxp-", "xapp-", "xwfp-", "xoxe-"], /^[A-Za-z0-9-]{20,80}/),
  tokenFormat("Stripe live key", ["sk_live_", "rk_live_", "sk_org_live_"], /^[A-Za-z0-9]{20,80}/),
  tokenFormat("npm access token", ["npm_"], /^[A-Za-z0-9]{36,80}/),
  tokenFormat("Anthropic API key", ["sk-ant-"], /^[A-Za-z0-9_-]{40,80}/),
  tokenFormat("OpenAI API key", ["sk-proj-", "sk-svcacct-", "sk-admin-"], /^[A-Za-z0-9_-]{40,80}/),
  // Older keys have no more than "sk-" in front, but a fixed marker in the middle.
  tokenFormat("OpenAI API key", ["sk-"], /^[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}/),
  {
    ...tokenFormat("Google API key", ["AIza"], /^[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/),
    confidence: OFTEN_PUBLIC_CONFIDENCE,
  },
  {
    // The header must end the line, or an escaped line break and key text must follow it. Code
    // that only compares with the header closes its quote right after it.
    ...tokenFormat(
      "private key",
      [
        "PRIVATE KEY",
        "RSA PRIVATE KEY",
        "EC PRIVATE KEY",
        "DSA PRIVATE KEY",
        "OPENSSH PRIVATE KEY",
        "ENCRYPTED PRIVATE KEY",
        "PGP PRIVATE KEY BLOCK",
      ].map((label) => `-----BEGIN ${label}-----`),
      /^(?:\s{0,8}$|(?:\\r)?\\n[A-Za-z0-9+/]{16})/,
    ),
    skipPlaceholders: false,
  },
];

const PLACEHOLDER_WORDS: readonly string[] = [
  "example",
  "placeholder",
  "changeme",
  "change-me",
  "change_me",
  "replaceme",
  "replace-me",
  "replace_me",
  "redacted",
  "dummy",
  "your-",
  "your_",
  "xxxx",
  "****",
  "....",
  "123456",
  "abcdef",
];
const REPEATED_CHARACTER = /(.)\1{5}/;
/** Words joined by separators, such as a variable name that happens to start like a token. */
const LOWERCASE_WORDS = /^[a-z_-]*$/;

/** True for text that was written to stand in for a credential. */
export function isPlaceholder(value: string): boolean {
  const lowered = value.toLowerCase();
  return (
    PLACEHOLDER_WORDS.some((word) => lowered.includes(word)) ||
    REPEATED_CHARACTER.test(value) ||
    LOWERCASE_WORDS.test(value)
  );
}

const WORD_CHARACTER = /^[A-Za-z0-9_]$/;
const ESCAPED_WHITESPACE = /^\\[nrt]$/;

/** False when the prefix is the middle of a longer word, as inside encoded data. */
function startsToken(text: string, index: number): boolean {
  return (
    index === 0 ||
    !WORD_CHARACTER.test(text.charAt(index - 1)) ||
    // In "...\nTOKEN" the letter before the token belongs to the escape.
    ESCAPED_WHITESPACE.test(text.slice(Math.max(0, index - 2), index))
  );
}

function hasFormat(text: string, format: SecretFormat): boolean {
  return format.prefixes.some((prefix) => {
    for (let at = text.indexOf(prefix); at !== -1; at = text.indexOf(prefix, at + 1)) {
      if (!startsToken(text, at)) {
        continue;
      }
      const bodyStart = at + prefix.length;
      const body = format.body.exec(text.slice(bodyStart, bodyStart + BODY_WINDOW))?.[0];
      if (body !== undefined && !(format.skipPlaceholders && isPlaceholder(body))) {
        return true;
      }
    }
    return false;
  });
}

/** The known formats that appear in a line, each kind once. */
export function findKnownSecrets(text: string): SecretMatch[] {
  const found = new Map<string, SecretMatch>();
  for (const format of SECRET_FORMATS) {
    if (!found.has(format.kind) && hasFormat(text, format)) {
      found.set(format.kind, { kind: format.kind, confidence: format.confidence });
    }
  }
  return [...found.values()];
}
