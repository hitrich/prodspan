import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AwsClient } from "aws4fetch";

const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const missing = () => Object.assign(new Error("Artifact not found"), { statusCode: 404 });
const unavailable = () => Object.assign(new Error("Artifact store unavailable"), { statusCode: 502 });
const base = () =>
  process.env.ARTIFACT_DIR || fileURLToPath(new URL("../../../.prodspan/artifacts/", import.meta.url));

function store(ws: string, key: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ws) || !/^[a-f0-9]{64}$/.test(key))
    throw missing();
  const {
    PRODSPAN_ARTIFACT_S3_ENDPOINT: endpoint,
    PRODSPAN_ARTIFACT_S3_REGION: region,
    PRODSPAN_ARTIFACT_S3_BUCKET: bucket,
    PRODSPAN_ARTIFACT_S3_ACCESS_KEY_ID: accessKeyId,
    PRODSPAN_ARTIFACT_S3_SECRET_ACCESS_KEY: secretAccessKey,
    PRODSPAN_ARTIFACT_S3_SESSION_TOKEN: sessionToken,
  } = process.env;
  if (
    process.env.PRODSPAN_ARTIFACT_STORAGE !== "s3" &&
    ![endpoint, region, bucket, accessKeyId, secretAccessKey, sessionToken].some(Boolean)
  )
    return;
  if (
    !endpoint ||
    !region ||
    !bucket ||
    !accessKeyId ||
    !secretAccessKey ||
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
  )
    throw new Error("Incomplete artifact S3 configuration");
  const url = new URL(endpoint);
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.username || url.password || url.search || url.hash)
    throw new Error("Invalid artifact S3 endpoint");
  url.pathname = url.pathname.replace(/\/$/, "") + `/${bucket}/${ws}/sha256/${key.slice(0, 2)}/${key}`;
  const client = new AwsClient({
    region,
    service: "s3",
    accessKeyId,
    secretAccessKey,
    sessionToken,
    retries: 1,
  });
  return async (data?: Buffer) => {
    const response = await client.fetch(url.toString(), {
      method: data ? "PUT" : "GET",
      ...(data && {
        body: new Uint8Array(data),
        headers: { "x-amz-content-sha256": key, "if-none-match": "*" },
      }),
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    if (response.ok) return response;
    if (data && response.status === 412) {
      await readArtifact(ws, key);
      return response;
    }
    await response.body?.cancel();
    if (!data && response.status === 404) throw missing();
    throw unavailable();
  };
}

export async function artifact(ws: string, blob: Buffer) {
  const key = digest(blob);
  const remote = store(ws, key);
  if (remote) {
    await (await remote(blob)).body?.cancel();
    return key;
  }
  const dir = join(base(), ws);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temporary = join(dir, randomUUID());
  try {
    await writeFile(temporary, blob, { flag: "wx", mode: 0o600 });
    try {
      await link(temporary, join(dir, key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await readArtifact(ws, key);
    }
  } finally {
    await unlink(temporary).catch(() => {});
  }
  return key;
}

export async function readArtifact(ws: string, key: string) {
  const remote = store(ws, key);
  const data = remote
    ? Buffer.from(await (await remote()).arrayBuffer())
    : await readFile(join(base(), ws, key)).catch((error) => {
        if (error.code === "ENOENT") throw missing();
        throw error;
      });
  if (digest(data) !== key) throw unavailable();
  return data;
}
