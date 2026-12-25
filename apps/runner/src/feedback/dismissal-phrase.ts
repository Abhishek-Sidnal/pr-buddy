import { MAX_DISMISSAL_REPLY_LENGTH } from "../limits.js";

/**
 * What a person replies to a line comment to say that its suggestion is not a problem. The prefix
 * keeps it from being typed by accident: "not a problem" alone is also an answer to "thank you".
 */
export const DISMISSAL_PHRASE = "pr-buddy: not a problem";

/**
 * Whether a reply is the phrase and nothing else. Letter case and white space around it do not
 * matter; a quote, a full stop or any other word makes it an ordinary reply. The text is untrusted,
 * so its length is checked first and it is compared, never searched.
 */
export function isDismissal(reply: string): boolean {
  return (
    reply.length <= MAX_DISMISSAL_REPLY_LENGTH && reply.trim().toLowerCase() === DISMISSAL_PHRASE
  );
}
