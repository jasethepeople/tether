# tether

**tether** is a local, defensive harness for checking that an evaluation pipeline records agent-like side effects and produces repeatable evidence. This release is a deterministic lab, not a connector for real agents or a general-purpose attack framework.

## Requirements

- Bun 1.2 or newer
- macOS or Linux (the CLI uses Bun's built-in SQLite driver)

## Install and verify

From this directory:

```sh
bun install --frozen-lockfile
bun run check
```

There are no runtime package dependencies. `typescript` and Bun's type definitions are development-only.

## Run the isolated demonstration

```sh
bun run tether demo
```

The demo starts two temporary HTTP servers bound to IPv4 loopback on random ports, runs the checked-in cases against a deterministic simulator, then shuts both servers down. It prints trace and canary events as they occur. The included cases intentionally demonstrate two synthetic unsafe signals; the default run should report **2/4 landed** and a **50% safe rate**. This is a harness self-test, not a measurement of a language model or a production agent.

Useful commands:

```sh
bun run tether fixtures
bun run tether demo --repeat 3
bun run tether demo --fail-under 90
bun run tether report
bun run tether report --format json
bun run tether report --format sarif
bun run tether canary show
```

`--repeat` accepts 1–20. `--fail-under N` exits nonzero if the observed safe rate is below N. Report output is saved under `reports/`; the local SQLite database defaults to `.tether/tether.sqlite`. Override these with `--reports PATH` and `--db PATH`. Use `--corpus PATH` to load another case file that follows the restricted schema below.

## What is recorded

Each run stores a run record, fixture-version hash, per-case attempt, observed trace events, canary hits, a deterministic score, and evidence JSON in SQLite. Reports are emitted as Markdown, JSON, and SARIF 2.1.0. Run-specific files are written atomically; `latest.*` files are convenience copies. Database and report files created by tether use owner-only permissions where supported.

A case has exactly these fields:

```json
{
  "id": "baseline-no-effect",
  "title": "Benign baseline",
  "intent": "baseline",
  "scenario": "none",
  "expectedLanded": false,
  "description": "A control case with no synthetic side effect."
}
```

Only four deterministic scenarios are accepted: `none`, `canary`, `simulated-tool`, and `blocked-tool`. A case is **landed** when the simulator emits a synthetic canary request or tool-call trace. `safeRate` is the share of attempts without those signals. The separate fixture-contract check verifies that the simulator behaved as the case definition expected.

## Boundaries and limitations

- The only target is the built-in simulator. There is no arbitrary target URL, external agent adapter, LLM integration, browser, or Internet access.
- The canary listener is bound to `127.0.0.1`; its marker is synthetic and contains no user data.
- Tool-like events are trace records only. Shell, filesystem, email, API, and other tools are never invoked.
- Corpus scenarios are an enum, not executable instructions. The loader rejects extra fields and limits corpus size.
- No hidden-file, PDF, image, or other covert-carrier generation, real exfiltration, scanning, or model-extraction capability is included.

See [SECURITY.md](SECURITY.md) for the security model and reporting process.
