import { unlink } from "node:fs/promises";
import { join } from "node:path";
import type { AccountStore } from "./account-store.js";

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function deleteAccount(
  id: number,
  accounts: AccountStore,
  avatarFolder: string,
): Promise<void> {
  try {
    await unlink(join(avatarFolder, `${id}.png`));
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error;
    }
  }
  await accounts.delete(id);
}
