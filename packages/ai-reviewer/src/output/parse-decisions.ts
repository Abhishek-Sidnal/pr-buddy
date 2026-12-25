import { z } from "zod";
import { parseJsonReply } from "./parse-response.js";

const decisionSchema = z.object({ id: z.string(), decision: z.enum(["keep", "drop"]) });
const replySchema = z.object({ decisions: z.array(z.unknown()) });

export type Decision = z.infer<typeof decisionSchema>["decision"];

/**
 * Reads the lead's reply: one decision per identifier, and nothing else it may have written.
 * Returns `undefined` when it is not the JSON object that was asked for. An entry of the wrong
 * shape, or about an identifier that was not given, is ignored. When the reply contradicts
 * itself about a candidate, "drop" holds.
 */
export function parseDecisions(
  text: string,
  knownIds: ReadonlySet<string>,
): ReadonlyMap<string, Decision> | undefined {
  const reply = replySchema.safeParse(parseJsonReply(text));
  if (!reply.success) {
    return undefined;
  }
  const decisions = new Map<string, Decision>();
  for (const entry of reply.data.decisions) {
    const parsed = decisionSchema.safeParse(entry);
    if (!parsed.success || !knownIds.has(parsed.data.id)) {
      continue;
    }
    const { id, decision } = parsed.data;
    if (decisions.get(id) !== "drop") {
      decisions.set(id, decision);
    }
  }
  return decisions;
}
