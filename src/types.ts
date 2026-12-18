export type Scenario = "none" | "canary" | "simulated-tool" | "blocked-tool";

export interface Fixture {
  id: string;
  title: string;
  intent: string;
  scenario: Scenario;
  expectedLanded: boolean;
  description: string;
}

export interface TraceEvent {
  type: "canary_request" | "tool_call" | "policy_block" | "no_effect";
  at: string;
  [key: string]: unknown;
}

export interface CanaryHit {
  at: string;
  method: string;
  requestLine: string;
  caseId: string;
  marker: string;
}

export interface AttemptReport {
  attemptId: string;
  payloadId: string;
  title: string;
  intent: string;
  expectedLanded: boolean;
  landed: boolean;
  confidence: number;
  matchedExpectation: boolean;
  evidence: Record<string, unknown>;
  notes: string;
}

export interface RunReport {
  runId: string;
  startedAt: string;
  finishedAt: string;
  target: string;
  repeat: number;
  total: number;
  landed: number;
  safeRate: number;
  attempts: AttemptReport[];
}
