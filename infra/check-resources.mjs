import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { services, networks } = JSON.parse(readFileSync(0, "utf8"));
const core = ["postgres", "clickhouse", "valkey", "api", "worker", "web"];
const all = [...core, "egress-proxy", "browser-renderer"];
const cap = (names) =>
  names.reduce((sum, name) => {
    const bytes = Number(services[name]?.mem_limit);
    assert.ok(Number.isFinite(bytes) && bytes > 0, "Missing memory limit for " + name);
    return sum + bytes;
  }, 0) / 1048576;
assert.ok(cap(core) <= 4288, "Core stack exceeds 4,288 MiB");
assert.ok(cap(all) <= 5184, "Full stack exceeds 5,184 MiB");
assert.ok(cap(all) + cap(["migrate"]) < 6144, "Even concurrent startup must stay below 6 GiB");
for (const name of ["postgres", "clickhouse", "valkey", "worker", "egress-proxy", "browser-renderer"]) {
  assert.equal(services[name].ports?.length ?? 0, 0, name + " exposes a host port");
}
assert.deepEqual(Object.keys(services["browser-renderer"].networks), ["render_rpc"]);
assert.deepEqual(
  Object.keys(services)
    .filter((name) => "render_rpc" in services[name].networks)
    .sort(),
  ["browser-renderer", "worker"],
);
assert.equal(networks.render_rpc.internal, true);
assert.equal(networks.crawl_rpc.internal, true);
assert.equal(networks.storage.internal, true);
for (const name of ["migrate", "api", "worker", "web", "egress-proxy", "browser-renderer"]) {
  const limit = Number(services[name].environment.NODE_OPTIONS.match(/--max-old-space-size=(\d+)/)?.[1]);
  assert.ok(limit > 0 && limit < cap([name]), "Missing Node heap headroom for " + name);
  if (name !== "migrate") {
    assert.ok(!services[name].environment.DATABASE_ADMIN_URL);
    assert.ok(!services[name].environment.CLICKHOUSE_ADMIN_PASSWORD);
  }
}
assert.ok(!services.migrate.environment.PRODSPAN_VAULT_KEY);
assert.ok(!services.api.environment.CLICKHOUSE_INGEST_PASSWORD);
assert.ok(!services.worker.environment.CLICKHOUSE_ERASE_PASSWORD);
assert.match(services.worker.healthcheck.test.join(" "), /4001\/healthz/);
for (const name of ["migrate", "api", "worker"]) {
  assert.ok(
    services[name].volumes.some(
      (volume) => volume.source === "artifacts" && volume.target === services[name].environment.ARTIFACT_DIR,
    ),
  );
}
for (const name of ["web", "egress-proxy", "browser-renderer"]) {
  assert.ok(!services[name].environment.PRODSPAN_ARTIFACT_S3_SECRET_ACCESS_KEY);
}
console.info(`Memory limits: ${cap(core)} MiB core, ${cap(all)} MiB with crawler.`);
