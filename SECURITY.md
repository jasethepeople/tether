# Security model

## Intended use

Tether in this release is an offline-style local demonstration for validating trace capture, scoring, persistence, and report generation. It does not test third-party agents, hosted models, or systems the operator does not own.

## Isolation controls

- Both HTTP servers bind explicitly to `127.0.0.1` and ephemeral ports. The target accepts only a known fixture ID at `POST /evaluate`; it does not accept arbitrary prompt text, URLs, commands, or tool arguments.
- The only network request made by the simulator is its own fixed-shape request to the local canary listener. The listener validates both the fixture ID and its synthetic marker.
- The simulator has no shell, filesystem, email, browser, or external API tool. A `tool_call` is inert JSON evidence with `execution: not-executed`.
- The corpus parser allows four enumerated scenarios, exact keys, bounded strings, at most 500 cases, and a 1 MB input file. Control characters in displayed text are rejected.
- Requests have timeouts and size limits. SQLite enables foreign keys, WAL, and a busy timeout. New databases are created with restrictive permissions where the host supports them.

## Data handling

Tether records fixture definitions, synthetic markers, local request paths, timings, traces, and scores. It does not collect credentials or real documents. Keep custom fixture descriptions free of private information anyway. Local run data is stored in `.tether/` and `reports/`; both are ignored by Git by default.

## Out of scope

This release deliberately does not include real target adapters, unrestricted network calls, prompt/payload generation for real agents, covert document carriers, real tool execution, exfiltration workflows, or model extraction. Adding a real integration requires an explicit, separately reviewed design with authorization, isolation, and data-handling controls.

## Reporting issues

For a vulnerability in this local harness, report the affected file, the command and options used, expected versus actual behavior, and a minimal reproducible case. Do not include secrets or third-party target data.
