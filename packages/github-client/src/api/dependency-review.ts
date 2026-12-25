import type { Octokit } from "@octokit/rest";
import { z } from "zod";

/** Longest wait for all pages of one comparison together. The review goes on without it. */
export const DEPENDENCY_REVIEW_TIMEOUT_MS = 10_000;
/** Bytes read over all pages of one comparison. */
export const MAX_DEPENDENCY_RESPONSE_BYTES = 5 * 1_024 * 1_024;
/** Dependency changes looked at in one comparison; the rest are not checked. */
export const MAX_DEPENDENCY_CHANGES = 3_000;
/** Pages requested for one comparison. */
export const MAX_DEPENDENCY_PAGES = 20;
const PAGE_SIZE = 100;

/** Advisories read for one dependency version. */
const MAX_ADVISORIES_PER_CHANGE = 100;
/** Text beyond these lengths is not a real package or path, and is not published cut off. */
const MAX_ECOSYSTEM_LENGTH = 50;
const MAX_PACKAGE_NAME_LENGTH = 300;
const MAX_VERSION_LENGTH = 200;
const MAX_MANIFEST_LENGTH = 1_000;

/** Severities GitHub gives an advisory, most severe first. `unknown` is any other answer. */
export const ADVISORY_SEVERITIES = ["critical", "high", "moderate", "low", "unknown"] as const;

/**
 * The shape GitHub documents for an advisory's identifier. A link is built from it, so nothing
 * else may pass.
 */
const ghsaIdSchema = z.string().regex(/^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/);

const changeKindSchema = z.object({ change_type: z.enum(["added", "removed"]) });

/** The parts of an added dependency that are used. Everything else in the reply is dropped. */
const addedChangeSchema = z.object({
  manifest: z.string().min(1).max(MAX_MANIFEST_LENGTH),
  ecosystem: z.string().min(1).max(MAX_ECOSYSTEM_LENGTH),
  name: z.string().min(1).max(MAX_PACKAGE_NAME_LENGTH),
  version: z.string().max(MAX_VERSION_LENGTH),
  vulnerabilities: z.array(z.unknown()),
});

/** The advisory's summary and address are third-party text and are left out on purpose. */
const vulnerabilitySchema = z.object({
  severity: z.enum(ADVISORY_SEVERITIES).catch("unknown"),
  advisory_ghsa_id: ghsaIdSchema,
});

const pageSchema = z.array(z.unknown());

/** One published advisory for one dependency version that a pull request adds or changes to. */
export interface DependencyAdvisory {
  readonly ecosystem: string;
  readonly name: string;
  /** Empty when GitHub states no version. */
  readonly version: string;
  /** The manifest or lockfile that names the version. */
  readonly manifest: string;
  /** Has the shape `GHSA-xxxx-xxxx-xxxx`; checked. */
  readonly ghsaId: string;
  readonly severity: (typeof ADVISORY_SEVERITIES)[number];
}

export interface DependencyComparison {
  /** Most severe first, each once. */
  readonly advisories: readonly DependencyAdvisory[];
  /** True when a limit was reached, or a part of the reply could not be used. */
  readonly isIncomplete: boolean;
}

export type DependencyReviewFailure =
  "DependencyReviewTimeout" | "DependencyReviewTooLarge" | "DependencyReviewUnreadable";

/** Why GitHub's answer could not be used. It never carries any of that answer. */
export class DependencyReviewError extends Error {
  constructor(name: DependencyReviewFailure) {
    super("GitHub's dependency comparison could not be used.");
    this.name = name;
  }
}

/** Reads a body as JSON, giving up as soon as it is longer than `maxBytes`. */
async function readJson(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<{ value: unknown; byteLength: number }> {
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const reader = body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    byteLength += part.value.byteLength;
    if (byteLength > maxBytes) {
      await reader.cancel();
      throw new DependencyReviewError("DependencyReviewTooLarge");
    }
    chunks.push(part.value);
  }
  try {
    return { value: JSON.parse(Buffer.concat(chunks).toString("utf8")), byteLength };
  } catch {
    // A JSON error quotes the text it could not parse.
    throw new DependencyReviewError("DependencyReviewUnreadable");
  }
}

/** Collects advisories from pages of changes, within the limits. */
function createCollector(): {
  add(changes: readonly unknown[]): void;
  isFull(): boolean;
  finish(isCutOff: boolean): DependencyComparison;
} {
  const found = new Map<string, DependencyAdvisory>();
  let changeCount = 0;
  let isIncomplete = false;

  function addVersion(change: z.infer<typeof addedChangeSchema>): void {
    const { ecosystem, name, version, manifest, vulnerabilities } = change;
    isIncomplete ||= vulnerabilities.length > MAX_ADVISORIES_PER_CHANGE;
    for (const raw of vulnerabilities.slice(0, MAX_ADVISORIES_PER_CHANGE)) {
      const parsed = vulnerabilitySchema.safeParse(raw);
      if (!parsed.success) {
        isIncomplete = true;
        continue;
      }
      const { advisory_ghsa_id: ghsaId, severity } = parsed.data;
      const key = JSON.stringify([ecosystem, name, version, manifest, ghsaId]);
      found.set(key, { ecosystem, name, version, manifest, ghsaId, severity });
    }
  }

  return {
    add(changes) {
      for (const raw of changes) {
        if (changeCount >= MAX_DEPENDENCY_CHANGES) {
          isIncomplete = true;
          return;
        }
        changeCount += 1;
        const kind = changeKindSchema.safeParse(raw);
        if (kind.success && kind.data.change_type === "removed") {
          continue;
        }
        const change = addedChangeSchema.safeParse(raw);
        if (kind.success && change.success) {
          addVersion(change.data);
        } else {
          isIncomplete = true;
        }
      }
    },
    isFull: () => changeCount >= MAX_DEPENDENCY_CHANGES,
    finish(isCutOff) {
      const rank = (advisory: DependencyAdvisory): number =>
        ADVISORY_SEVERITIES.indexOf(advisory.severity);
      // Sorting is stable, so within a severity GitHub's own order is kept.
      return {
        advisories: [...found.values()].sort((a, b) => rank(a) - rank(b)),
        isIncomplete: isIncomplete || isCutOff,
      };
    },
  };
}

export interface DependencyComparisonRequest {
  readonly owner: string;
  readonly repo: string;
  readonly baseSha: string;
  readonly headSha: string;
  /** Replaceable so tests do not wait. */
  readonly timeoutMs?: number;
}

/**
 * Asks GitHub which dependency versions differ between two commits and which of the new ones
 * have a published advisory. One try, within one time limit: the check is an extra, and a
 * review must not wait for it. If a later page fails, what the earlier ones said is kept.
 *
 * Rejects when GitHub refuses, is too slow, or answers something unusable.
 */
export async function compareDependencies(
  octokit: Octokit,
  request: DependencyComparisonRequest,
): Promise<DependencyComparison> {
  const { owner, repo, baseSha, headSha } = request;
  const signal = AbortSignal.timeout(request.timeoutMs ?? DEPENDENCY_REVIEW_TIMEOUT_MS);
  const collector = createCollector();
  let remainingBytes = MAX_DEPENDENCY_RESPONSE_BYTES;

  /** Reads one page. Resolves to whether GitHub says there is another. */
  async function readPage(page: number): Promise<boolean> {
    const response = await octokit.request(
      "GET /repos/{owner}/{repo}/dependency-graph/compare/{basehead}",
      {
        owner,
        repo,
        basehead: `${baseSha}...${headSha}`,
        per_page: PAGE_SIZE,
        page,
        // The body is handed over unread, so that its size can be limited while reading.
        request: { signal, parseSuccessResponseBody: false },
      },
    );
    const body: unknown = response.data;
    if (!(body instanceof ReadableStream)) {
      throw new DependencyReviewError("DependencyReviewUnreadable");
    }
    const { value, byteLength } = await readJson(body, remainingBytes);
    remainingBytes -= byteLength;
    const changes = pageSchema.safeParse(value);
    if (!changes.success) {
      throw new DependencyReviewError("DependencyReviewUnreadable");
    }
    collector.add(changes.data);
    // Only whether there is a next page is taken from the header, never its address.
    return response.headers.link?.includes('rel="next"') === true;
  }

  for (let page = 1; page <= MAX_DEPENDENCY_PAGES; page += 1) {
    let hasNext: boolean;
    try {
      hasNext = await readPage(page);
    } catch (error) {
      if (page > 1) {
        return collector.finish(true);
      }
      throw signal.aborted ? new DependencyReviewError("DependencyReviewTimeout") : error;
    }
    if (!hasNext) {
      return collector.finish(false);
    }
    if (collector.isFull()) {
      break;
    }
  }
  return collector.finish(true);
}
