import { expect, it } from "vitest";
import { extractText } from "./extract-text.js";

it.each(["", "../../etc/passwd", "$(id)", "A".repeat(32)])("refuses %s", async (id) => {
  await expect(extractText("/documents", id)).rejects.toThrow(TypeError);
});
