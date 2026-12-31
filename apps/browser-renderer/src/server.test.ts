import { it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createRenderer } from "./server.js";

it("guards rendering with an RPC secret and an explicit opt-in", async () => {
  vi.stubEnv("ENABLE_PLAYWRIGHT", "false");
  const key = randomUUID();
  const app = createRenderer(key);
  try {
    const req = {
      method: "POST" as const,
      url: "/v1/capture",
      payload: { html: "<h1>Offline fixture</h1>" },
    };
    expect((await app.inject(req)).statusCode).toBe(401);
    expect((await app.inject({ ...req, headers: { authorization: "Bearer " + key } })).statusCode).toBe(503);
  } finally {
    await app.close();
    vi.unstubAllEnvs();
  }
});
it.runIf(process.env.PRODSPAN_RENDERER_TEST === "true")(
  "renders offline WebP and a changed pixel mask",
  async () => {
    vi.stubEnv("ENABLE_PLAYWRIGHT", "true");
    const key = randomUUID();
    const app = createRenderer(key, process.env.PRODSPAN_TEST_BROWSER_EXECUTABLE);
    try {
      const capture = async (html: string, previous?: string) => {
        const res = await app.inject({
          method: "POST",
          url: "/v1/capture",
          headers: { authorization: "Bearer " + key },
          payload: { html, previous },
        });
        expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
        return res.json();
      };
      const first = await capture(
        '<style>body{background:white}</style><script>document.body.style.background="black"</script>',
      );
      const second = await capture("<style>body{background:black}</style>", first.screenshot);
      expect(Buffer.from(first.screenshot, "base64").subarray(8, 12).toString()).toBe("WEBP");
      expect(second.ratio).toBeGreaterThan(0.95);
      expect(Buffer.from(second.mask, "base64").subarray(8, 12).toString()).toBe("WEBP");
    } finally {
      await app.close();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
