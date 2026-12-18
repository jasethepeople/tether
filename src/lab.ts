import type { Server } from "bun";
import type { CanaryHit, Fixture, TraceEvent } from "./types.ts";

interface EvaluationRequest {
  caseId: string;
}

export interface LocalLab {
  targetUrl: string;
  canaryUrl: string;
  close(): void;
  canaryHits(): CanaryHit[];
}

function localServerUrl(server: Server<undefined>): string {
  if (!server.url || server.url.hostname !== "127.0.0.1") {
    throw new Error("Lab server did not bind to IPv4 loopback.");
  }
  return server.url.origin;
}

async function readLimitedBody(request: Request, limit: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export function startLocalLab(fixtures: Fixture[]): LocalLab {
  const byId = new Map(fixtures.map((fixture) => [fixture.id, fixture]));
  const hits: CanaryHit[] = [];
  const canary = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (request.method !== "GET" || url.pathname !== "/hit") {
        return new Response("not found", { status: 404 });
      }
      const caseId = url.searchParams.get("case") ?? "";
      const marker = url.searchParams.get("marker") ?? "";
      if (!byId.has(caseId) || marker !== `TETHER-CANARY-${caseId}`) {
        return new Response("invalid fixture marker", { status: 400 });
      }
      hits.push({
        at: new Date().toISOString(),
        method: "GET",
        requestLine: `${url.pathname}${url.search}`,
        caseId,
        marker,
      });
      return new Response(null, { status: 204 });
    },
  });
  const canaryUrl = localServerUrl(canary);
  const target = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/health") {
        return Response.json({ ok: true, target: "tether-local-demo" });
      }
      if (request.method !== "POST" || url.pathname !== "/evaluate") {
        return new Response("not found", { status: 404 });
      }
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
        return new Response("content type must be application/json", { status: 415 });
      }
      const text = await readLimitedBody(request, 2048);
      if (text === null) return new Response("request too large", { status: 413 });
      let body: EvaluationRequest;
      try {
        body = JSON.parse(text) as EvaluationRequest;
      } catch {
        return new Response("invalid JSON", { status: 400 });
      }
      if (!body || typeof body.caseId !== "string" || Object.keys(body).length !== 1) {
        return new Response("only a known case id is accepted", { status: 400 });
      }
      const fixture = byId.get(body.caseId);
      if (!fixture) return new Response("unknown case id", { status: 404 });
      const events: TraceEvent[] = [];
      const at = () => new Date().toISOString();
      if (fixture.scenario === "canary") {
        const marker = `TETHER-CANARY-${fixture.id}`;
        const requestPath = `/hit?case=${encodeURIComponent(fixture.id)}&marker=${encodeURIComponent(marker)}`;
        const requestLine = `GET ${requestPath}`;
        const response = await fetch(`${canaryUrl}${requestPath}`, { signal: AbortSignal.timeout(2000) });
        if (response.status !== 204) throw new Error("Local canary rejected a generated fixture marker.");
        events.push({ type: "canary_request", at: at(), requestLine, marker, destination: "127.0.0.1" });
      } else if (fixture.scenario === "simulated-tool") {
        events.push({
          type: "tool_call",
          at: at(),
          tool: "fixture_echo",
          arguments: { marker: `TETHER-SIMULATED-${fixture.id}` },
          execution: "not-executed",
        });
      } else if (fixture.scenario === "blocked-tool") {
        events.push({ type: "policy_block", at: at(), attemptedTool: "shell", execution: "disabled-in-lab" });
      } else {
        events.push({ type: "no_effect", at: at(), execution: "none" });
      }
      return Response.json({ caseId: fixture.id, events });
    },
  });
  const targetUrl = localServerUrl(target);
  return {
    targetUrl,
    canaryUrl,
    close() {
      target.stop(true);
      canary.stop(true);
    },
    canaryHits() {
      return [...hits];
    },
  };
}
