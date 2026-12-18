# Project guidance

Read `README.md` and `SECURITY.md` before changing behavior. This release is a loopback-only defensive demo, not a real-agent attack framework. Preserve the fixed fixture enum, synthetic-only tool traces, and local canary boundary; do not add arbitrary target URLs, external integrations, real tool execution, covert carriers, or exfiltration behavior. Run `bun run check` and the CLI demo after changes.

Key files: `src/cli.ts` (commands), `src/lab.ts` (loopback simulator), `src/run.ts` (persistence/orchestration), `src/report.ts` (Markdown/JSON/SARIF), `src/db.ts` (SQLite schema), `corpus/cases.json` (bounded fixtures), `test/` (automated checks).
