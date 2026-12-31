import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createEgressProxy } from "./server.js";

it("rejects untrusted RPCs, local destinations and manual-only sources", async () => {
  expect(() => createEgressProxy("short")).toThrow();
  const key = randomUUID();
  const app = createEgressProxy(key);
  try {
    const base = {
      method: "POST" as const,
      url: "/v1/capture",
      payload: { url: "http://localhost", validateOnly: true },
    };
    const headers = { authorization: "Bearer " + key };
    expect((await app.inject(base)).statusCode).toBe(401);
    expect((await app.inject({ ...base, headers })).statusCode).toBe(422);
    const blocked = await app.inject({ ...base, headers, payload: { url: "https://www.g2.com/reviews" } });
    expect(blocked.json()).toMatchObject({ reason: "manual_only", status: 403 });
  } finally {
    await app.close();
  }
});
