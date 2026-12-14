import { test } from "node:test";
import assert from "node:assert/strict";
import { effortFor, modelLabel } from "./client";
const luna = { id: "gpt-6-luna", name: "GPT-6-Luna", efforts: ["low", "medium", "max"], defaultEffort: "medium" };
const sol = { id: "gpt-6.2-sol", name: "GPT-6.2-Sol", efforts: ["low", "xhigh"], defaultEffort: "low" };
test("switching model keeps the effort when the new model offers it, else takes its default", () => {
  assert.equal(effortFor(sol, "low"), "low");
  assert.equal(effortFor(sol, "max"), "low");
  assert.equal(effortFor(luna, "max"), "max");
  assert.equal(effortFor({ ...luna, efforts: [] }, "max"), null);
});
test("model labels use the catalog's name and name the effort", () => {
  assert.equal(modelLabel({ model: "gpt-6-luna", effort: "max" }), "gpt-6-luna · Max reasoning");
  assert.equal(modelLabel({ model: "gpt-6.2-sol", effort: "xhigh" }, [sol]), "GPT-6.2-Sol · Extra high reasoning");
  assert.equal(modelLabel({ model: "openai/gpt-6-luna-pro", effort: null }), "openai/gpt-6-luna-pro");
});
