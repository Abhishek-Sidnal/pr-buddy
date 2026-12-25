import { exec } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(exec);
const THUMBNAIL_WIDTH = 320;

/** Creates a thumbnail next to an upload and returns its path. */
export async function createThumbnail(uploadFolder, upload) {
  const source = join(uploadFolder, upload.originalName);
  const target = `${source}.thumb.jpg`;
  await run(`convert "${source}" -resize ${THUMBNAIL_WIDTH}x "${target}"`);
  return target;
}
