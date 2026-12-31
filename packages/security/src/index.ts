import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
export * from "./autonomy-policy";
export { canonicalize } from "json-canonicalize";
export { blake3 } from "@noble/hashes/blake3.js";

function keyring() {
  const active = process.env.PRODSPAN_VAULT_KEY_ID || "v1";
  const keys: Record<string, string> = JSON.parse(process.env.PRODSPAN_VAULT_PREVIOUS_KEYS || "{}");
  keys[active] = process.env.PRODSPAN_VAULT_KEY || "";
  return { active, keys };
}

function getKey(id: string) {
  const { keys } = keyring();
  const key = Buffer.from(Object.hasOwn(keys, id) ? (keys[id] ?? "") : "", "base64");
  if (key.length !== 32 || !/^[a-zA-Z0-9_-]{1,40}$/.test(id))
    throw Object.assign(new Error("Credential vault is unavailable"), {
      statusCode: 503,
      code: "VAULT_NOT_CONFIGURED",
    });
  return key;
}

function seal(value: Buffer, key: Buffer, aad: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const data = Buffer.concat([cipher.update(value), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

function open(value: Buffer, key: Buffer, aad: Buffer) {
  const cipher = createDecipheriv("aes-256-gcm", key, value.subarray(0, 12));
  cipher.setAAD(aad);
  cipher.setAuthTag(value.subarray(12, 28));
  return Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]);
}

/** Each secret has its own encrypted DEK. Tenant ID and KEK ID are authenticated. */
export function encrypt(value: string, workspaceId: string): Buffer {
  const { active } = keyring();
  const aad = Buffer.from(`prodspan:${workspaceId}:${active}`);
  const dek = randomBytes(32);
  try {
    return Buffer.concat([
      Buffer.from([active.length]),
      Buffer.from(active),
      seal(dek, getKey(active), aad),
      seal(Buffer.from(value), dek, aad),
    ]);
  } finally {
    dek.fill(0);
  }
}

export function decrypt(value: Buffer, workspaceId: string): string {
  const offset = 1 + (value[0] ?? 0);
  const id = value.toString("utf8", 1, offset);
  const aad = Buffer.from(`prodspan:${workspaceId}:${id}`);
  const dek = open(value.subarray(offset, offset + 60), getKey(id), aad);
  try {
    return open(value.subarray(offset + 60), dek, aad).toString("utf8");
  } finally {
    dek.fill(0);
  }
}
