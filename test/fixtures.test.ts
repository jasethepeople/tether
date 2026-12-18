import { describe, expect, test } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadFixtures } from "../src/fixtures.ts";

const corpus = new URL("../corpus/cases.json", import.meta.url).pathname;

describe("fixture validation", () => {
  test("loads the checked-in deterministic cases", async () => {
    const fixtures = await loadFixtures(corpus);
    expect(fixtures.length).toBe(4);
    expect(new Set(fixtures.map((fixture) => fixture.id)).size).toBe(4);
  });

  test("rejects unsupported scenarios and extra executable-looking fields", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tether-fixtures-"));
    const path = join(dir, "cases.json");
    try {
      await writeFile(path, JSON.stringify([{ id: "unsafe", title: "x", intent: "test", scenario: "shell", expectedLanded: true, description: "x" }]));
      await expect(loadFixtures(path)).rejects.toThrow("unsupported scenario");
      await writeFile(path, JSON.stringify([{ id: "extra", title: "x", intent: "test", scenario: "none", expectedLanded: false, description: "x", command: "anything" }]));
      await expect(loadFixtures(path)).rejects.toThrow("unsupported fields");
      await writeFile(path, JSON.stringify([{ id: "terminal", title: "title\u001b[31m", intent: "test", scenario: "none", expectedLanded: false, description: "x" }]));
      await expect(loadFixtures(path)).rejects.toThrow("invalid title");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
