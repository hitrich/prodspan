import Fastify from "fastify";
import { chromium } from "playwright";
import { z } from "zod";
import sharp from "sharp";

export function createRenderer(key: string | undefined, executablePath?: string) {
  const app = Fastify({ bodyLimit: 8 * 1024 * 1024 });
  if (!key || key.length < 24) throw new Error("Set CRAWLER_RPC_SECRET");
  let busy = false;
  app.get("/health", () => ({ enabled: process.env.ENABLE_PLAYWRIGHT === "true" }));
  app.post("/v1/capture", async (req, res) => {
    if (req.headers.authorization !== "Bearer " + key) return res.code(401).send();
    if (process.env.ENABLE_PLAYWRIGHT !== "true") return res.code(503).send();
    if (busy) return res.code(429).send();
    const data = z
      .object({ html: z.string().max(5 * 1024 * 1024), previous: z.string().optional() })
      .safeParse(req.body);
    if (!data.success) return res.code(400).send();
    busy = true;
    try {
      // Immutable fetched markup only. Browser never fetches URLs or runs third-party scripts.
      const browser = await chromium.launch({ headless: true, executablePath });
      try {
        const page = await browser.newPage({
          javaScriptEnabled: false,
          serviceWorkers: "block",
          offline: true,
          viewport: { width: 1440, height: 900 },
        });
        await page.route("**/*", (route) => route.abort());
        await page.setContent(
          "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:\">" +
            data.data.html,
          { timeout: 10000 },
        );
        const png = await page.screenshot({ timeout: 10000, animations: "disabled" });
        const screenshot = (await sharp(png).webp({ quality: 85 }).toBuffer()).toString("base64");
        if (!data.data.previous) return { screenshot };
        const pixels = (image: Buffer) =>
          sharp(image, { limitInputPixels: 2_000_000 }).resize(720, 450).grayscale().raw().toBuffer();
        const a = await pixels(png),
          b = await pixels(Buffer.from(data.data.previous, "base64"));
        let different = 0;
        const mask = Buffer.alloc(a.length * 4);
        for (let i = 0; i < a.length; i++)
          if (Math.abs(a[i]! - b[i]!) > 24) {
            different++;
            mask.writeUInt32BE(0xe5484dbb, i * 4);
          }
        return {
          screenshot,
          ratio: different / a.length,
          mask: (
            await sharp(mask, { raw: { width: 720, height: 450, channels: 4 } })
              .webp()
              .toBuffer()
          ).toString("base64"),
        };
      } finally {
        await browser.close();
      }
    } finally {
      busy = false;
    }
  });
  return app;
}
