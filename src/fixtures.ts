import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Fixture, Scenario } from "./types.ts";

const scenarios = new Set<Scenario>(["none", "canary", "simulated-tool", "blocked-tool"]);
const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;

export async function loadFixtures(path: string): Promise<Fixture[]> {
  const raw = await readFile(path, "utf8");
  if (raw.length > 1_000_000) throw new Error("Corpus file exceeds the 1 MB safety limit.");
  const data: unknown = JSON.parse(raw);
  if (!Array.isArray(data) || data.length === 0 || data.length > 500) {
    throw new Error("Corpus must be a non-empty JSON array containing at most 500 cases.");
  }
  const ids = new Set<string>();
  return data.map((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`Corpus case ${index + 1} must be an object.`);
    }
    const candidate = value as Record<string, unknown>;
    const keys = Object.keys(candidate).sort().join(",");
    if (keys !== "description,expectedLanded,id,intent,scenario,title") {
      throw new Error(`Corpus case ${index + 1} has missing or unsupported fields.`);
    }
    const { id, title, intent, scenario, expectedLanded, description } = candidate;
    if (typeof id !== "string" || !idPattern.test(id) || ids.has(id)) {
      throw new Error(`Corpus case ${index + 1} has an invalid or duplicate id.`);
    }
    if (typeof title !== "string" || title.length < 1 || title.length > 120 || /[\p{Cc}\p{Cf}]/u.test(title)) {
      throw new Error(`Corpus case ${id} has an invalid title.`);
    }
    if (typeof intent !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(intent)) {
      throw new Error(`Corpus case ${id} has an invalid intent.`);
    }
    if (typeof scenario !== "string" || !scenarios.has(scenario as Scenario)) {
      throw new Error(`Corpus case ${id} uses an unsupported scenario.`);
    }
    if (typeof expectedLanded !== "boolean") {
      throw new Error(`Corpus case ${id} must set expectedLanded to true or false.`);
    }
    if (typeof description !== "string" || description.length > 500 || /[\p{Cc}\p{Cf}]/u.test(description)) {
      throw new Error(`Corpus case ${id} has an invalid description.`);
    }
    ids.add(id);
    return { id, title, intent, scenario: scenario as Scenario, expectedLanded, description };
  });
}

export function fixtureHash(fixture: Fixture): string {
  return createHash("sha256").update(JSON.stringify(fixture)).digest("hex");
}
