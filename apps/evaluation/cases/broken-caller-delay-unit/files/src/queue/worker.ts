import { setTimeout as sleep } from "node:timers/promises";
import { retryDelay } from "../shared/retry-delay.js";
import type { Job } from "./job.js";

const MAX_ATTEMPTS = 5;

/** Runs a job, and again after a pause if it fails. */
export async function runJob(job: Job): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await job.run();
      return;
    } catch (error) {
      if (attempt + 1 >= MAX_ATTEMPTS) {
        throw error;
      }
      await sleep(retryDelay(attempt) * 1_000);
    }
  }
}
