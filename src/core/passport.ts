import { z } from "zod";
import { CAPABILITIES } from "./types.js";

/**
 * A provider passport: the structured, test-checked summary of what we know about a provider.
 * It lives in providers/<id>/passport.json next to the human knowledge file (knowledge.md) and
 * the recorded API answers (fixtures/). The onboarding protocol (docs/ONBOARDING.md) moves a
 * provider through the stages below; tests refuse a skipped stage.
 */

/** In order. A provider can't be in a stage before every earlier stage has a date. */
export const STAGES = ["research", "spec", "build", "verified", "published"] as const;
export type Stage = (typeof STAGES)[number];

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

export const PassportSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9]*$/, "lowercase letters and digits; also the tool prefix"),
    vendor: z.string().min(1),
    stage: z.enum(STAGES),
    /** Date each stage was reached; null = not yet. */
    stages: z.object(Object.fromEntries(STAGES.map((s) => [s, date.nullable()])) as Record<Stage, z.ZodNullable<typeof date>>),
    /** Device kinds, in the shared vocabulary (water_heater, switch, plug, light, ac, solar, shutter…). */
    kinds: z.array(z.string()).min(1),
    /** Shared capabilities the connector wires (status, power, climate). */
    capabilities: z.array(z.enum(CAPABILITIES)),
    access: z.object({
      /** How Gesher reaches the device. */
      type: z.enum(["local", "local-bridge", "cloud"]),
      auth: z.string(),
      /** What a user must have or do. */
      needs: z.array(z.string()),
    }),
    api: z.object({
      name: z.string(),
      version: z.string(),
      docs: z.string().url().nullable(),
      official: z.boolean(),
      /** Last date someone checked the API docs or a real device against our spec. */
      checked: date,
    }),
    /** Connector tool names, exactly; checked against the code. */
    tools: z.array(z.string()),
    endpoints: z.array(
      z.object({
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
        path: z.string(),
        /** File in providers/<id>/fixtures; required from stage "verified". */
        fixture: z.string().nullable(),
      }),
    ),
    /** Real devices Gesher was tested on; `tested_by` credits the person (with their consent), `report` links the issue. */
    devices_tested: z.array(
      z.object({ model: z.string(), date, tested_by: z.string().optional(), report: z.string().url().optional() }).strict(),
    ),
    /** A config section with fake values; used by the tests to build the connector. */
    sample_config: z.record(z.string(), z.unknown()),
    relationship: z.string().optional(),
    /** Re-check the API at least this often. */
    review_every_days: z.number().int().positive(),
  })
  .strict();

export type Passport = z.infer<typeof PassportSchema>;

/** Rules beyond the shape: stage order, dates, and what each stage requires. Returns problems. */
export function stageProblems(p: Passport): string[] {
  const problems: string[] = [];
  const at = STAGES.indexOf(p.stage);
  let previous = "";
  STAGES.forEach((s, i) => {
    const d = p.stages[s];
    if (i <= at && d === null) problems.push(`stage "${s}" has no date but the provider is at "${p.stage}"`);
    if (i > at && d !== null) problems.push(`stage "${s}" has a date but the provider is only at "${p.stage}"`);
    if (d !== null) {
      if (d < previous) problems.push(`stage "${s}" (${d}) is dated before an earlier stage (${previous})`);
      previous = d;
    }
  });
  if (at >= STAGES.indexOf("verified")) {
    if (p.devices_tested.length === 0) problems.push(`"verified" needs at least one entry in devices_tested`);
    for (const e of p.endpoints) if (e.fixture === null) problems.push(`"verified" needs a recorded answer for ${e.method} ${e.path}`);
  }
  if (at >= STAGES.indexOf("spec") && p.endpoints.length === 0) problems.push(`"spec" needs the endpoints listed`);
  return problems;
}

/** Headings every knowledge file has, so anyone finds the same thing in the same place. */
export const KNOWLEDGE_SECTIONS = ["## Summary", "## Chain", "## Endpoints", "## Quirks", "## Updating"];
