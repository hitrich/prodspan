import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { artifact, readArtifact } from "./artifacts.ts";

const ws = "01950000-0000-7000-8000-000000000001";
const other = "01950000-0000-7000-8000-000000000002";
const blob = Buffer.from("evidence\0payload");
const s3 = "PRODSPAN_ARTIFACT_S3_";

beforeEach(() => {
  vi.stubEnv("PRODSPAN_ARTIFACT_STORAGE", undefined);
  for (const key of Object.keys(process.env)) if (key.startsWith(s3)) vi.stubEnv(key, undefined);
});
afterEach(() => vi.unstubAllEnvs());

it("isolates tenants and verifies content after concurrent local writes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "artifacts-"));
  try {
    vi.stubEnv("ARTIFACT_DIR", dir);
    const [key, duplicate] = await Promise.all([artifact(ws, blob), artifact(ws, blob)]);
    expect(key).toBe(duplicate);
    expect(await readArtifact(ws, key)).toEqual(blob);
    await expect(readArtifact(other, key)).rejects.toMatchObject({ statusCode: 404 });
    await expect(readArtifact(ws, "../" + key)).rejects.toMatchObject({ statusCode: 404 });
    await expect(artifact("../" + ws, blob)).rejects.toMatchObject({ statusCode: 404 });
    await writeFile(join(dir, ws, key), "tampered");
    await expect(artifact(ws, blob)).rejects.toMatchObject({ statusCode: 502 });
    await expect(readArtifact(ws, key)).rejects.toMatchObject({ statusCode: 502 });
  } finally {
    await rm(dir, { recursive: true });
  }
});

it("uses signed, workspace-scoped S3 paths and refuses partial configuration", async () => {
  vi.stubEnv(s3 + "REGION", "us-east-1");
  await expect(artifact(ws, blob)).rejects.toThrow("Incomplete");
  const objects = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    if (!req.headers.authorization?.startsWith("AWS4-HMAC-SHA256 Credential=fixture/"))
      return res.writeHead(403).end();
    const key = req.url ?? "";
    if (req.method === "PUT") {
      if (req.headers["if-none-match"] !== "*") return res.writeHead(400).end();
      if (objects.has(key)) return res.writeHead(412).end();
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      objects.set(key, Buffer.concat(chunks));
      return res.writeHead(200).end();
    }
    res.writeHead(objects.has(key) ? 200 : 404).end(objects.get(key));
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing port");
    vi.stubEnv(s3 + "BUCKET", "fixture");
    vi.stubEnv(s3 + "ACCESS_KEY_ID", "fixture");
    vi.stubEnv(s3 + "SECRET_ACCESS_KEY", "fixture");
    vi.stubEnv(s3 + "ENDPOINT", "http://insecure.example");
    await expect(artifact(ws, blob)).rejects.toThrow("Invalid");
    vi.stubEnv(s3 + "ENDPOINT", "http://127.0.0.1:" + address.port);
    const key = await artifact(ws, blob);
    const path = "/fixture/" + ws + "/sha256/" + key.slice(0, 2) + "/" + key;
    expect(objects.get(path)).toEqual(blob);
    expect(await artifact(ws, blob)).toEqual(key);
    expect(await readArtifact(ws, key)).toEqual(blob);
    await expect(readArtifact(other, key)).rejects.toMatchObject({ statusCode: 404 });
    objects.set(path, Buffer.from("tampered"));
    await expect(readArtifact(ws, key)).rejects.toMatchObject({ statusCode: 502 });
  } finally {
    server.close();
  }
});
