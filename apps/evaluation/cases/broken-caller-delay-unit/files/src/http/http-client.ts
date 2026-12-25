import { setTimeout as sleep } from "node:timers/promises";
import { retryDelay } from "../shared/retry-delay.js";

const MAX_ATTEMPTS = 4;

export async function getWithRetry(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url);
    if (response.status < 500 || attempt + 1 >= MAX_ATTEMPTS) {
      return response;
    }
    await sleep(retryDelay(attempt));
  }
}
