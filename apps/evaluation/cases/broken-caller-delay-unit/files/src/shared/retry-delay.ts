const FIRST_DELAY = 1_000;
const LONGEST_DELAY = 60_000;

/** How long to wait before an attempt, in milliseconds. Doubles each time. */
export function retryDelay(attempt: number): number {
  return Math.min(FIRST_DELAY * 2 ** attempt, LONGEST_DELAY);
}
