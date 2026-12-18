import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadFixtures } from "../src/fixtures.ts";
import { runDemo } from "../src/run.ts";

const corpusPath = new URL("../corpus/cases.json", import.meta.url).pathname;

describe("local demonstration run", () => {
  test("correlates loopback canary events, scores traces, and writes reports", async () => {
    const root = await mkdtemp(join(tmpdir(), "tether-run-"));
    try {
      const fixtures = await loadFixtures(corpusPath);
      const events: string[] = [];
      const result = await runDemo({
        dbPath: join(root, "state", "tether.sqlite"),
        reportDir: join(root, "reports"),
        corpusPath,
        fixtures,
        repeat: 2,
        onEvent: (event) => events.push(event),
      });
      expect(result.report.total).toBe(8);
      expect(result.report.landed).toBe(4);
      expect(result.report.safeRate).toBe(50);
      expect(result.report.attempts.every((attempt) => attempt.matchedExpectation)).toBe(true);
      expect(events.some((event) => event.startsWith("[canary] GET /hit?case=synthetic-canary-request"))).toBe(true);
      const sarif = JSON.parse(await readFile(join(root, "reports", "latest.sarif"), "utf8"));
      expect(sarif.version).toBe("2.1.0");
      expect(sarif.runs[0].results).toHaveLength(4);
      const markdown = await readFile(join(root, "reports", `${result.report.runId}.md`), "utf8");
      expect(markdown).toContain("Evidence is local fixture/trace data");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
