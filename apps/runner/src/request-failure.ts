/** Why GitHub gave no usable answer to an extra question. Named, never quoted. */
export interface RequestFailure {
  readonly errorName: string;
  readonly httpStatus?: number;
}

/** Keeps an error's name and HTTP status. Its message could hold text from GitHub's answer. */
export function describeRequestFailure(error: unknown): RequestFailure {
  const status =
    typeof error === "object" && error !== null && "status" in error ? error.status : undefined;
  return {
    errorName: error instanceof Error ? error.name : "Error",
    ...(typeof status === "number" ? { httpStatus: status } : {}),
  };
}
