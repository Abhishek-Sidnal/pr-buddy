import { ConfigurationError, createReviewEngine, type ReviewEngine } from "@pr-buddy/review-engine";
import { z } from "zod";
import { MAX_SETTINGS_ISSUE_LENGTH } from "./limits.js";
import { parseAiSettings } from "./settings.js";

/** Where a repository keeps its PR Buddy settings. */
export const CONFIGURATION_PATH = ".github/pr-buddy.json";
/** A larger file is not read. */
export const MAX_CONFIGURATION_BYTES = 64 * 1_024;

/**
 * Who reviews a repository: the hosted service, from the diff, or a GitHub Action in the
 * repository's own CI. Never both (D-105).
 */
export const REVIEW_MODES = ["hosted", "runner"] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];

/** The `review` section of a repository's configuration. */
export const reviewSettingsSchema = z.strictObject({
  mode: z.enum(REVIEW_MODES).default("hosted"),
});

/** The `dependencies` section of a repository's configuration. Only runner mode acts on it. */
export const dependencySettingsSchema = z.strictObject({
  /** Whether GitHub is asked for advisories about the dependencies a pull request adds. */
  enabled: z.boolean().default(true),
});

/** The `codeScanning` section of a repository's configuration. Only runner mode acts on it. */
export const codeScanningSettingsSchema = z.strictObject({
  /** Whether GitHub is asked for the code scanning alerts of a pull request. */
  enabled: z.boolean().default(false),
});

/** A repository's configuration file, as it was found at a commit. */
export type ConfigurationLookup =
  | { readonly status: "found"; readonly text: string }
  | { readonly status: "missing" }
  | { readonly status: "too-large" };

/** What a repository's configuration means for a review. */
export interface RepositoryConfiguration {
  readonly engine: ReviewEngine;
  /** Whether the repository allows its pull requests to be sent to an AI provider. */
  readonly isAiEnabled: boolean;
  /** Whether AI suggestions may also be comments on lines. Off by default; runner mode only. */
  readonly isAiLineCommentsEnabled: boolean;
  /** Whether to ask GitHub for advisories about new dependency versions. On unless switched off. */
  readonly isDependencyCheckEnabled: boolean;
  /** Whether to ask GitHub for code scanning alerts. Off unless switched on (D-137). */
  readonly isCodeScanningEnabled: boolean;
  readonly mode: ReviewMode;
  /** Why the file was not used; empty when it was used, or when there is none. */
  readonly issues: readonly string[];
}

/**
 * Splits off the sections the review engine does not know. The engine would reject them as
 * unknown fields.
 */
function splitConfiguration(config: unknown): {
  ai: unknown;
  review: unknown;
  dependencies: unknown;
  codeScanning: unknown;
  engineConfig: unknown;
} {
  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    return {
      ai: undefined,
      review: undefined,
      dependencies: undefined,
      codeScanning: undefined,
      engineConfig: config,
    };
  }
  const { ai, review, dependencies, codeScanning, ...engineConfig } = config as Record<
    string,
    unknown
  >;
  return { ai, review, dependencies, codeScanning, engineConfig };
}

/** What is wrong with one section, each problem naming the setting it is about. */
function describeSectionIssues(section: string, error: z.ZodError): string[] {
  return error.issues.map((issue) =>
    `${[section, ...issue.path.map(String)].join(".")}: ${issue.message}`.slice(
      0,
      MAX_SETTINGS_ISSUE_LENGTH,
    ),
  );
}

/**
 * Reads a repository's configuration as a whole. The hosted service and the Action both call
 * this, on the file at the pull request's base commit, so they cannot disagree about who
 * reviews.
 *
 * A file that is wrong in any part is not used at all: the defaults apply, which means no AI
 * review and **hosted** mode. A broken file can therefore never send code anywhere, never turn
 * runner mode on, and never leave a pull request with two reviewers.
 */
export function parseRepositoryConfiguration(
  lookup: ConfigurationLookup,
  defaultEngine: ReviewEngine = createReviewEngine(),
): RepositoryConfiguration {
  const useDefaults = (...issues: string[]): RepositoryConfiguration => ({
    engine: defaultEngine,
    isAiEnabled: false,
    isAiLineCommentsEnabled: false,
    isDependencyCheckEnabled: true,
    isCodeScanningEnabled: false,
    mode: "hosted",
    issues,
  });

  if (lookup.status === "missing") {
    return useDefaults();
  }
  if (lookup.status === "too-large") {
    return useDefaults("The file is larger than 64 KB.");
  }

  let config: unknown;
  try {
    config = JSON.parse(lookup.text);
  } catch {
    return useDefaults("The file is not valid JSON.");
  }

  const { ai, review, dependencies, codeScanning, engineConfig } = splitConfiguration(config);
  const aiSettings = parseAiSettings(ai);
  const reviewSettings = reviewSettingsSchema.safeParse(review ?? {});
  const dependencySettings = dependencySettingsSchema.safeParse(dependencies ?? {});
  const codeScanningSettings = codeScanningSettingsSchema.safeParse(codeScanning ?? {});
  const sectionIssues = [
    ...(aiSettings.ok ? [] : aiSettings.issues),
    ...(reviewSettings.success ? [] : describeSectionIssues("review", reviewSettings.error)),
    ...(dependencySettings.success
      ? []
      : describeSectionIssues("dependencies", dependencySettings.error)),
    ...(codeScanningSettings.success
      ? []
      : describeSectionIssues("codeScanning", codeScanningSettings.error)),
  ];

  let engine: ReviewEngine;
  try {
    engine = createReviewEngine({ config: engineConfig });
  } catch (error) {
    if (error instanceof ConfigurationError) {
      return useDefaults(...error.issues, ...sectionIssues);
    }
    throw error;
  }
  if (
    !aiSettings.ok ||
    !reviewSettings.success ||
    !dependencySettings.success ||
    !codeScanningSettings.success
  ) {
    return useDefaults(...sectionIssues);
  }
  return {
    engine,
    isAiEnabled: aiSettings.settings.enabled,
    isAiLineCommentsEnabled: aiSettings.settings.lineComments,
    isDependencyCheckEnabled: dependencySettings.data.enabled,
    isCodeScanningEnabled: codeScanningSettings.data.enabled,
    mode: reviewSettings.data.mode,
    issues: [],
  };
}
