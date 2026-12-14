import { test } from "node:test";
import assert from "node:assert/strict";
import { tripProposalKinds, tripReadToolNames, tripToolDefinitions } from "./trip-tools";
import { TRIP_ACTION_KINDS, tripLinksSchema, tripSplitsSchema } from "./trip-actions";

test("trip tool schemas are closed objects with their required fields declared", () => {
  const names = tripToolDefinitions.map((d) => d.name);
  assert.equal(new Set(names).size, names.length);
  for (const definition of tripToolDefinitions) {
    const schema = definition.inputSchema as { type: string; properties: Record<string, unknown>; required: string[]; additionalProperties: boolean };
    assert.equal(schema.type, "object", definition.name);
    assert.equal(schema.additionalProperties, false, definition.name);
    for (const field of schema.required) assert.ok(field in schema.properties, `${definition.name}.${field}`);
    assert.ok(definition.description.length > 80, definition.name);
  }
  for (const name of tripReadToolNames) assert.ok(names.includes(name));
  for (const [tool, kind] of Object.entries(tripProposalKinds)) {
    assert.ok(names.includes(tool));
    assert.ok((TRIP_ACTION_KINDS as readonly string[]).includes(kind));
  }
});

test("proposal inputs are checked strictly", () => {
  assert.throws(() => tripLinksSchema.parse({ kind: "trip_links", tripId: "t1", items: [] }));
  assert.throws(() => tripLinksSchema.parse({ kind: "trip_links", tripId: "t1", items: [{ transactionId: "x", surprise: 1 }] }));
  assert.equal(tripLinksSchema.parse({ kind: "trip_links", tripId: "t1", items: [{ transactionId: "x" }] }).items[0].entryType, "spending");
  assert.throws(() => tripSplitsSchema.parse({ kind: "trip_splits", tripId: "t1" }), /Give splits or fromSheet/);
  assert.throws(() =>
    tripSplitsSchema.parse({ kind: "trip_splits", tripId: "t1", splits: [{ entryId: "e", split: { mode: "shares", parts: [{ person: "A", value: -1 }] } }] }),
  );
});
