import { fileURLToPath } from "node:url";
import { runCommand } from "./command.js";

/** Entry point of `npm run evaluate` and `npm run evaluate:ai`; the only file that reads the environment. */
process.exitCode = await runCommand(process.argv.slice(2), {
  variables: process.env,
  root: fileURLToPath(new URL("..", import.meta.url)),
  writeOutput: (text) => process.stdout.write(text),
  writeError: (text) => process.stderr.write(text),
});
