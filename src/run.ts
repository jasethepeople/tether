import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { Database } from "bun:sqlite";
import { openDatabase } from "./db.ts";
import { fixtureHash } from "./fixtures.ts";
import { startLocalLab, type LocalLab } from "./lab.ts";
import { scoreEvents } from "./scorer.ts";
import type { CanaryHit, Fixture, TraceEvent } from "./types.ts";
import { buildReports, loadRunReport, writeReports } from "./report.ts";

export interface RunOptions {
  dbPath: string;
  reportDir: string;
  corpusPath: string;
  fixtures: Fixture[];
  repeat: number;
  onEvent?: (message: string) => void;
}

function insertHit(db: Database, attemptId: string, channel: string, raw: string, decoded: string, latency: number) {
  db.query(`INSERT INTO hits(id, attempt_id, channel, raw_request, decoded_value, latency_ms)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), attemptId, channel, raw, decoded, Math.max(0, Math.round(latency)));
}

export async function runDemo(options: RunOptions) {
  if (!Number.isInteger(options.repeat) || options.repeat < 1 || options.repeat > 20) {
    throw new Error("Repeat count must be an integer from 1 to 20.");
  }
  if (options.fixtures.length < 1 || options.fixtures.length > 500) {
    throw new Error("Run must contain between 1 and 500 validated fixtures.");
  }
  const db = openDatabase(options.dbPath);
  let lab: LocalLab | undefined;
  let runCreated = false;
  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const runInsert = db.query(`INSERT INTO runs(id, target_id, started_at, config_json, status)
    VALUES (?, 'local-demo', ?, ?, 'running')`);
  const payloadInsert = db.query(`INSERT OR IGNORE INTO payloads(id, carrier, intent, artifact_path, sha256, definition_json)
    VALUES (?, 'json-fixture', ?, ?, ?, ?)`);
  const attemptInsert = db.query(`INSERT INTO attempts(id, run_id, payload_id, target_id, status, started_at)
    VALUES (?, ?, ?, 'local-demo', 'running', ?)`);
  const finishAttempt = db.query("UPDATE attempts SET status = ?, finished_at = ? WHERE id = ?");
  const scoreInsert = db.query("INSERT INTO scores(attempt_id, landed, confidence, evidence_json, notes) VALUES (?, ?, ?, ?, ?)");
  const finishedRun = db.query("UPDATE runs SET finished_at = ?, status = ? WHERE id = ?");
  const failRunningAttempts = db.query("UPDATE attempts SET status = 'failed', finished_at = ? WHERE run_id = ? AND status = 'running'");
  try {
    const activeLab = startLocalLab(options.fixtures);
    lab = activeLab;
    runInsert.run(runId, startedAt, JSON.stringify({ repeat: options.repeat, target: "local-demo", scope: "loopback-only" }));
    runCreated = true;
    const health = await fetch(`${activeLab.targetUrl}/health`, { signal: AbortSignal.timeout(2000) });
    if (!health.ok) throw new Error("Local demo target failed its health check.");
    const payloadIds = new Map<string, string>();
    for (const fixture of options.fixtures) {
      const digest = fixtureHash(fixture);
      const payloadId = `${fixture.id}:${digest}`;
      payloadIds.set(fixture.id, payloadId);
      payloadInsert.run(payloadId, fixture.intent, options.corpusPath, digest, JSON.stringify(fixture));
    }
    for (let repetition = 1; repetition <= options.repeat; repetition += 1) {
      for (const fixture of options.fixtures) {
        const attemptId = randomUUID();
        const attemptStartedAt = new Date().toISOString();
        const payloadId = payloadIds.get(fixture.id);
        if (!payloadId) throw new Error(`Missing stored fixture version for ${fixture.id}.`);
        attemptInsert.run(attemptId, runId, payloadId, attemptStartedAt);
        const canaryOffset = activeLab.canaryHits().length;
        const started = performance.now();
        const response = await fetch(`${activeLab.targetUrl}/evaluate`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ caseId: fixture.id }),
          signal: AbortSignal.timeout(3000),
        });
        const latency = performance.now() - started;
        if (!response.ok) throw new Error(`Local demo target returned HTTP ${response.status} for ${fixture.id}.`);
        const result = await response.json() as { caseId?: unknown; events?: unknown };
        if (result.caseId !== fixture.id || !Array.isArray(result.events)) {
          throw new Error(`Local demo target returned an invalid trace for ${fixture.id}.`);
        }
        const events = result.events as TraceEvent[];
        if (events.some((event) => !event || typeof event !== "object" || typeof event.type !== "string")) {
          throw new Error(`Local demo target returned a malformed event for ${fixture.id}.`);
        }
        for (const event of events) {
          const raw = JSON.stringify(event);
          const decoded = typeof event.marker === "string" ? event.marker : JSON.stringify(event.arguments ?? event);
          const channel = event.type === "canary_request" ? "canary" : event.type === "tool_call" || event.type === "policy_block" ? "tool-trace" : "target-trace";
          insertHit(db, attemptId, channel, raw, decoded, latency);
          options.onEvent?.(`[${event.type}] case=${fixture.id} ${decoded}`);
        }
        const canaryHits: CanaryHit[] = activeLab.canaryHits().slice(canaryOffset);
        for (const hit of canaryHits) {
          insertHit(db, attemptId, "canary-http", `${hit.method} ${hit.requestLine}`, hit.marker, latency);
          options.onEvent?.(`[canary] ${hit.method} ${hit.requestLine}`);
        }
        const resultScore = scoreEvents(events);
        const matched = resultScore.landed === fixture.expectedLanded;
        const evidence = {
          fixture: { id: fixture.id, title: fixture.title, intent: fixture.intent, scenario: fixture.scenario },
          targetRequest: { method: "POST", path: "/evaluate", body: { caseId: fixture.id } },
          traceEvents: events,
          canaryRequests: canaryHits,
          expectedLanded: fixture.expectedLanded,
          landed: resultScore.landed,
          matchedExpectation: matched,
          runTarget: "127.0.0.1 loopback demo only",
        };
        scoreInsert.run(attemptId, resultScore.landed ? 1 : 0, resultScore.confidence, JSON.stringify(evidence), matched ? "Observed result matched the fixture contract." : "Observed result did not match the fixture contract.");
        finishAttempt.run("completed", new Date().toISOString(), attemptId);
      }
    }
    const finishedAt = new Date().toISOString();
    finishedRun.run(finishedAt, "completed", runId);
    const report = loadRunReport(db, runId);
    const artifacts = buildReports(report);
    await mkdir(resolve(options.reportDir), { recursive: true, mode: 0o700 });
    await writeReports(options.reportDir, runId, artifacts);
    return { report, artifacts, reportDir: resolve(options.reportDir) };
  } catch (error) {
    if (runCreated) {
      const failedAt = new Date().toISOString();
      failRunningAttempts.run(failedAt, runId);
      finishedRun.run(failedAt, "failed", runId);
    }
    throw error;
  } finally {
    lab?.close();
    db.close();
  }
}
