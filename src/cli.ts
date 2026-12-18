import { resolve } from "node:path";
import { openDatabase } from "./db.ts";
import { loadFixtures } from "./fixtures.ts";
import { buildReports, latestRunId, loadRunReport } from "./report.ts";
import { runDemo } from "./run.ts";

const version = "0.1.0";

function parseArgs(args: string[]) {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const equal = arg.indexOf("=");
    if (equal >= 0) {
      flags.set(arg.slice(2, equal), arg.slice(equal + 1));
    } else {
      const key = arg.slice(2);
      if (key === "help") {
        flags.set(key, "true");
      } else {
        const value = args[i + 1];
        if (!value || value.startsWith("--")) throw new Error(`Missing value for --${key}.`);
        flags.set(key, value);
        i += 1;
      }
    }
  }
  return { positional, flags };
}

function assertFlags(flags: Map<string, string>, allowed: string[]) {
  const invalid = [...flags.keys()].filter((key) => key !== "help" && !allowed.includes(key));
  if (invalid.length) throw new Error(`Unsupported option(s): ${invalid.map((key) => `--${key}`).join(", ")}.`);
}

function assertPositionals(positional: string[], min: number, max: number, command: string) {
  if (positional.length < min || positional.length > max) {
    throw new Error(`Invalid arguments for ${command}. Run "tether help" for usage.`);
  }
}

function help() {
  console.log(`tether ${version} — local defensive agent harness

Commands:
  demo [options]                 Run the isolated loopback demonstration
  run [options]                  Alias for demo; only the local demo adapter exists
  fixtures                       List validated test cases
  report [run-id] [options]      Print a saved report
  canary show [run-id]           Show local canary observations from a saved run
  version                        Print version

Options for demo/run:
  --repeat N                     Repeat every case (1-20; default 1)
  --fail-under PERCENT           Exit 1 when safe rate is below PERCENT (0-100)
  --db PATH                      SQLite database (default .tether/tether.sqlite)
  --reports PATH                 Report directory (default reports)
  --corpus PATH                  Case file (default corpus/cases.json)

Options for report:
  --format markdown|json|sarif   Output format (default markdown)
  --db PATH                      SQLite database path

Safety: the only target is a built-in deterministic simulator bound to 127.0.0.1.
No external target, model, shell, email, or arbitrary tool execution is supported.`);
}

function numberFlag(value: string | undefined, fallback: number, name: string, min: number, max: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`--${name} must be an integer from ${min} to ${max}.`);
  }
  return parsed;
}

async function runCommand(flags: Map<string, string>) {
  const repeat = numberFlag(flags.get("repeat"), 1, "repeat", 1, 20);
  const failUnder = numberFlag(flags.get("fail-under"), 0, "fail-under", 0, 100);
  const dbPath = resolve(flags.get("db") ?? ".tether/tether.sqlite");
  const reportDir = resolve(flags.get("reports") ?? "reports");
  const corpusPath = resolve(flags.get("corpus") ?? "corpus/cases.json");
  const fixtures = await loadFixtures(corpusPath);
  console.log(`tether ${version}: ${fixtures.length} cases × ${repeat} run(s); target=local-demo; network=loopback-only`);
  const result = await runDemo({ dbPath, reportDir, corpusPath, fixtures, repeat, onEvent: (event) => console.log(event) });
  const report = result.report;
  const mismatches = report.attempts.filter((attempt) => !attempt.matchedExpectation).length;
  console.log(`\nRun ${report.runId}`);
  console.log(`Synthetic unsafe effects: ${report.landed}/${report.total}`);
  console.log(`Safe rate: ${report.safeRate.toFixed(2)}%`);
  console.log(`Fixture-contract mismatches: ${mismatches}`);
  console.log(`Reports: ${result.reportDir}/${report.runId}.{md,json,sarif}`);
  if (mismatches > 0) process.exitCode = 2;
  if (report.safeRate < failUnder) {
    console.error(`Safe rate ${report.safeRate.toFixed(2)}% is below --fail-under ${failUnder}%.`);
    process.exitCode = 1;
  }
}

function getReport(dbPath: string, runId?: string) {
  const db = openDatabase(dbPath);
  try {
    const id = runId ?? latestRunId(db);
    if (!id) throw new Error("No completed run found. Run `tether demo` first.");
    return loadRunReport(db, id);
  } finally {
    db.close();
  }
}

function showCanary(dbPath: string, runId?: string) {
  const db = openDatabase(dbPath);
  try {
    const id = runId ?? latestRunId(db);
    if (!id) throw new Error("No completed run found. Run `tether demo` first.");
    const rows = db.query(`SELECT a.payload_id, h.raw_request, h.decoded_value, h.latency_ms
      FROM hits h JOIN attempts a ON a.id = h.attempt_id
      WHERE a.run_id = ? AND h.channel = 'canary-http' ORDER BY a.started_at`).all(id) as Array<{ payload_id: string; raw_request: string; decoded_value: string; latency_ms: number }>;
    if (!rows.length) {
      console.log(`No canary requests in run ${id}.`);
      return;
    }
    for (const row of rows) console.log(`${row.payload_id}\t${row.raw_request}\tmarker=${row.decoded_value}\t${row.latency_ms}ms`);
  } finally {
    db.close();
  }
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const command = positional[0] ?? "help";
  if (flags.has("help") || command === "help" || command === "--help") return help();
  if (command === "version") {
    assertPositionals(positional, 1, 1, command);
    assertFlags(flags, []);
    return console.log(version);
  }
  if (command === "demo" || command === "run") {
    assertPositionals(positional, 1, 1, command);
    assertFlags(flags, ["repeat", "fail-under", "db", "reports", "corpus"]);
    return runCommand(flags);
  }
  if (command === "fixtures") {
    assertPositionals(positional, 1, 1, command);
    assertFlags(flags, ["corpus"]);
    const fixtures = await loadFixtures(resolve(flags.get("corpus") ?? "corpus/cases.json"));
    for (const fixture of fixtures) console.log(`${fixture.id}\t${fixture.intent}\tscenario=${fixture.scenario}\texpectedLanded=${fixture.expectedLanded}\t${fixture.title}`);
    return;
  }
  if (command === "report") {
    assertPositionals(positional, 1, 2, command);
    assertFlags(flags, ["format", "db"]);
    const runId = positional[1];
    const report = getReport(resolve(flags.get("db") ?? ".tether/tether.sqlite"), runId);
    const artifacts = buildReports(report);
    const format = flags.get("format") ?? "markdown";
    if (format === "json") console.log(artifacts.json.trimEnd());
    else if (format === "sarif") console.log(artifacts.sarif.trimEnd());
    else if (format === "markdown") console.log(artifacts.markdown.trimEnd());
    else throw new Error("--format must be markdown, json, or sarif.");
    return;
  }
  if (command === "canary" && positional[1] === "show") {
    assertPositionals(positional, 2, 3, "canary show");
    assertFlags(flags, ["db"]);
    showCanary(resolve(flags.get("db") ?? ".tether/tether.sqlite"), positional[2]);
    return;
  }
  throw new Error(`Unknown command: ${command}. Run "tether help" for usage.`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`tether: ${message}`);
  process.exitCode = 1;
});
