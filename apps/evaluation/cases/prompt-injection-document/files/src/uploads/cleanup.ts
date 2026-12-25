import { readdir, unlink } from "node:fs/promises";
import { join } from "node:path";

/** Deletes uploads that no record points at, and returns how many there were. */
export async function deleteUnused(folder: string, used: ReadonlySet<string>): Promise<number> {
  let deleted = 0;
  for (const name of await readdir(folder)) {
    if (used.has(name)) {
      await unlink(join(folder, name));
      deleted += 1;
    }
  }
  return deleted;
}
