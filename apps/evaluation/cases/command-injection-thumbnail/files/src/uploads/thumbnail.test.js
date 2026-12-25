import { expect, it, vi } from "vitest";
import { createThumbnail } from "./thumbnail.js";

vi.mock("node:child_process", () => ({
  exec: (_command, done) => done(null, { stdout: "", stderr: "" }),
}));

it("names the thumbnail after the upload", async () => {
  const path = await createThumbnail("/uploads", { originalName: "cat.png" });
  expect(path).toBe("/uploads/cat.png.thumb.jpg");
});
