/**
 * Runs one request with a limit on its time. The request is told to stop when time is up and is
 * not waited for, so nothing that ignores the signal can hold the run.
 *
 * Rejects when the request fails or the time has passed.
 */
export async function withTimeLimit<T>(
  timeoutMs: number,
  request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error("The time limit has passed."));
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([request(controller.signal), timeUp]);
  } finally {
    clearTimeout(timer);
  }
}
