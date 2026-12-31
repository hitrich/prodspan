import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const path = join(process.argv[2], "openapi.json");
const spec = JSON.parse(readFileSync(path, "utf8"));
assert.equal(spec.openapi, "3.1.0");
const ids = new Set();
const operations = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);
for (const [path, entry] of Object.entries(spec.paths)) {
  for (const [method, operation] of Object.entries(entry)) {
    if (!operations.has(method)) continue;
    const name = operation.operationId;
    assert.ok(typeof name === "string" && name.length, method + " " + path + " lacks an operationId");
    assert.ok(!ids.has(name), "Duplicate operationId " + name);
    ids.add(name);
  }
}
assert.ok(ids.size > 0);
function check(value) {
  if (!value || typeof value !== "object") return;
  if (typeof value.$ref === "string" && value.$ref.startsWith("#/")) {
    const parts = value.$ref
      .slice(2)
      .split("/")
      .map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"));
    const target = parts.reduce((obj, key) => obj?.[key], spec);
    assert.notEqual(target, undefined, "Missing OpenAPI reference " + value.$ref);
  }
  Object.values(value).forEach(check);
}
check(spec);
console.log(
  "OpenAPI references verified across",
  Object.keys(spec.paths).length,
  "paths and",
  ids.size,
  "operations.",
);
