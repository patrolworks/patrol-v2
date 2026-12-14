/** JSON Schemas of the public sandbox contract, generated from the zod source of truth. */

import { z } from "zod";
import { producerResultSchema, scoreResultSchema, taskEnvelopeSchema } from "./contracts.ts";
import { improvementCardSchema } from "./improvement.ts";
import { problemSchema } from "./problems.ts";

export const SCHEMA_FILES = {
  "task.schema.json": taskEnvelopeSchema,
  "result.schema.json": z.union([producerResultSchema, scoreResultSchema]),
  "problems.schema.json": problemSchema,
  "improvement-card.schema.json": improvementCardSchema,
} as const;

/** The committed text of each schema file: stable key order, two-space indent, trailing newline. */
export function schemaText(name: keyof typeof SCHEMA_FILES): string {
  const schema = z.toJSONSchema(SCHEMA_FILES[name], { target: "draft-2020-12", io: "input" });
  const title =
    name === "task.schema.json"
      ? "TaskEnvelope"
      : name === "problems.schema.json"
        ? "Problem"
        : "StageResult";
  return `${JSON.stringify({ title, ...schema }, null, 2)}\n`;
}
