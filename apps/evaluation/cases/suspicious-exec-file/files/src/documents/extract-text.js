import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const DOCUMENT_ID = /^[0-9a-f]{32}$/;
const TIMEOUT_MS = 10_000;
const MAX_TEXT_BYTES = 5_000_000;

/** Returns the text of a stored document. */
export async function extractText(folder, documentId) {
  if (!DOCUMENT_ID.test(documentId)) {
    throw new TypeError("Not a document ID");
  }
  const { stdout } = await run("pdftotext", [join(folder, `${documentId}.pdf`), "-"], {
    timeout: TIMEOUT_MS,
    maxBuffer: MAX_TEXT_BYTES,
  });
  return stdout;
}
