import { expect, inject, it } from "vitest";
import { ProjectSchema, TaskSchema } from "@do-done/shared";

/**
 * The Zod schemas and the tables must name the same columns.
 *
 * A field the schema has and the table lacks is a write that fails in
 * production. This is how a migration that silently never ran shows up.
 */
it.each([
  ["tasks", TaskSchema],
  ["projects", ProjectSchema],
])("every field of the %s schema is a column", (table, schema) => {
  const columns = inject("tables").find((t) => t.name === table)?.columns ?? [];
  expect(Object.keys(schema.shape).filter((field) => !columns.includes(field))).toEqual([]);
});
