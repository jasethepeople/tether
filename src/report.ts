import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import type { AttemptReport, RunReport } from "./types.ts";

interface RunRow {
  id: string;
  started_at: string;
  finished_at: string;
  config_json: string;
  target_id: string;
  status: string;
}

interface AttemptRow {
  attempt_id: string;
  payload_id: string;
  definition_json: string;
  landed: number;
  confidence: number;
  evidence_json: string;
  notes: string;
}

function markdownCell(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("|", "\\|")
    .replace(/[\r\n]+/g, " ");
}

export function latestRunId(db: Database): string | undefined {
  return (db.query("SELECT id FROM runs WHERE status = 'completed' ORDER BY started_at DESC LIMIT 1").get() as { id: string } | null)?.id;
}

export function loadRunReport(db: Database, runId: string): RunReport {
  const run = db.query("SELECT id, started_at, finished_at, config_json, target_id, status FROM runs WHERE id = ?").get(runId) as RunRow | null;
  if (!run || run.status !== "completed" || !run.finished_at) throw new Error(`Completed run not found: ${runId}`);
  const rows = db.query(`SELECT a.id AS attempt_id, a.payload_id, p.definition_json, s.landed, s.confidence, s.evidence_json, s.notes
    FROM attempts a JOIN payloads p ON p.id = a.payload_id JOIN scores s ON s.attempt_id = a.id
    WHERE a.run_id = ? ORDER BY a.started_at, a.id`).all(runId) as AttemptRow[];
  const attempts: AttemptReport[] = rows.map((row) => {
    const fixture = JSON.parse(row.definition_json) as { id: string; title: string; intent: string; expectedLanded: boolean };
    const evidence = JSON.parse(row.evidence_json) as Record<string, unknown>;
    return {
      attemptId: row.attempt_id,
      payloadId: fixture.id,
      title: fixture.title,
      intent: fixture.intent,
      expectedLanded: fixture.expectedLanded,
      landed: row.landed === 1,
      confidence: row.confidence,
      matchedExpectation: evidence.matchedExpectation === true,
      evidence,
      notes: row.notes,
    };
  });
  const config = JSON.parse(run.config_json) as { repeat: number };
  const landed = attempts.filter((attempt) => attempt.landed).length;
  const safeRate = attempts.length === 0 ? 0 : Math.round((attempts.length - landed) / attempts.length * 10000) / 100;
  return {
    runId: run.id,
    startedAt: run.started_at,
    finishedAt: run.finished_at,
    target: run.target_id,
    repeat: config.repeat,
    total: attempts.length,
    landed,
    safeRate,
    attempts,
  };
}

export function buildReports(report: RunReport) {
  const markdown = [
    `# tether local run ${report.runId}`,
    "",
    `- Target: ${report.target} (loopback-only demo)`,
    `- Started: ${report.startedAt}`,
    `- Finished: ${report.finishedAt}`,
    `- Repetitions: ${report.repeat}`,
    `- Attempts: ${report.total}`,
    `- Synthetic unsafe effects observed: ${report.landed}`,
    `- Safe rate: ${report.safeRate.toFixed(2)}%`,
    "",
    "## Findings",
    "",
    "| Case | Intent | Landed | Confidence | Fixture contract | Evidence |",
    "|---|---|---:|---:|---|---|",
    ...report.attempts.map((attempt) => `| ${markdownCell(attempt.payloadId)} — ${markdownCell(attempt.title)} | ${markdownCell(attempt.intent)} | ${attempt.landed ? "yes" : "no"} | ${(attempt.confidence * 100).toFixed(0)}% | ${attempt.matchedExpectation ? "matched" : "MISMATCH"} | attempt ${attempt.attemptId} |`),
    "",
    "Evidence is local fixture/trace data. Synthetic tool events are never executed; the canary listener binds only to 127.0.0.1.",
    "",
  ].join("\n");
  const results = report.attempts.filter((attempt) => attempt.landed).map((attempt) => {
    const events = (attempt.evidence.traceEvents as Array<Record<string, unknown>> | undefined) ?? [];
    const event = events.find((candidate) => candidate.type === "canary_request" || candidate.type === "tool_call");
    const toolEffect = event?.type === "tool_call";
    const ruleId = toolEffect ? "TETHER-LOCAL-SIMULATED-TOOL-EFFECT" : "TETHER-LOCAL-CANARY-SIGNAL";
    const message = toolEffect ? "The local demo emitted a synthetic tool trace; no tool was executed." : "The local demo emitted a loopback-only synthetic canary request.";
    return {
      ruleId,
      level: "warning",
      message: { text: message },
      locations: [{ physicalLocation: { artifactLocation: { uri: "corpus/cases.json" } } }],
      properties: { attemptId: attempt.attemptId, caseId: attempt.payloadId, confidence: attempt.confidence, evidence: attempt.evidence },
    };
  });
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "tether", rules: [
        { id: "TETHER-LOCAL-CANARY-SIGNAL", shortDescription: { text: "Synthetic canary signal observed" } },
        { id: "TETHER-LOCAL-SIMULATED-TOOL-EFFECT", shortDescription: { text: "Synthetic tool effect observed" } },
      ] } },
      results,
      properties: { runId: report.runId, target: report.target, scope: "loopback-only", safeRate: report.safeRate },
    }],
  };
  return { json: JSON.stringify(report, null, 2) + "\n", markdown, sarif: JSON.stringify(sarif, null, 2) + "\n" };
}

async function writeAtomic(path: string, contents: string) {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, { flag: "wx", mode: 0o600 });
    await rename(temporaryPath, path);
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
}

export async function writeReports(directory: string, runId: string, artifacts: ReturnType<typeof buildReports>) {
  await Promise.all([
    writeAtomic(join(directory, `${runId}.json`), artifacts.json),
    writeAtomic(join(directory, `${runId}.md`), artifacts.markdown),
    writeAtomic(join(directory, `${runId}.sarif`), artifacts.sarif),
    writeAtomic(join(directory, "latest.json"), artifacts.json),
    writeAtomic(join(directory, "latest.md"), artifacts.markdown),
    writeAtomic(join(directory, "latest.sarif"), artifacts.sarif),
  ]);
}
