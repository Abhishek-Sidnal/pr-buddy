import { providerSettingsSchema, type ProviderSettings } from "@pr-buddy/ai-reviewer";

/** Which environment variable holds each provider setting: the names the API uses. */
const AI_VARIABLES = {
  provider: "AI_PROVIDER",
  model: "AI_MODEL",
  apiKey: "AI_API_KEY",
  baseUrl: "AI_BASE_URL",
  region: "AWS_REGION",
  accessKeyId: "AWS_ACCESS_KEY_ID",
  secretAccessKey: "AWS_SECRET_ACCESS_KEY",
  sessionToken: "AWS_SESSION_TOKEN",
} as const;

export type ProviderEnvironment =
  | { readonly ok: true; readonly settings: ProviderSettings }
  /** `problem` names variables and constraints and never holds a value. */
  | { readonly ok: false; readonly problem: string };

/** Reads the provider for a run that asks a model. CI is refused: such a run costs money. */
export function readProviderEnvironment(
  variables: Readonly<Record<string, string | undefined>>,
): ProviderEnvironment {
  const ci = variables["CI"];
  if (ci !== undefined && ci !== "" && ci !== "false") {
    return {
      ok: false,
      problem: "The evaluation with an AI reviewer does not run in CI: it costs money.",
    };
  }
  const given = Object.fromEntries(
    Object.entries(AI_VARIABLES)
      .map(([setting, name]) => [setting, variables[name]] as const)
      .filter(([, value]) => value !== undefined && value !== ""),
  );
  if (given["provider"] === undefined) {
    return { ok: false, problem: "Set AI_PROVIDER, AI_MODEL and the provider's credentials." };
  }
  const parsed = providerSettingsSchema.safeParse(given);
  if (parsed.success) {
    return { ok: true, settings: parsed.data };
  }
  const names = new Map<unknown, string>(Object.entries(AI_VARIABLES));
  const issues = parsed.error.issues.map(
    (issue) => `${names.get(issue.path[0]) ?? "Settings"}: ${issue.message}`,
  );
  return { ok: false, problem: issues.join("; ") };
}
