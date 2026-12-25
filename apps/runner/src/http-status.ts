/** Whether an error from GitHub's client carries this HTTP status. */
export function hasStatus(error: unknown, status: number): boolean {
  return (
    typeof error === "object" && error !== null && "status" in error && error.status === status
  );
}
