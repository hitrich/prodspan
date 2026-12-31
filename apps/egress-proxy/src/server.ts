import Fastify from "fastify";
import { crawl, crawlSchema } from "@prodspan/comp-intel/crawler";

export function createEgressProxy(key: string | undefined) {
  const app = Fastify({ bodyLimit: 8192 });
  if (!key || key.length < 24) throw new Error("Set CRAWLER_RPC_SECRET");
  app.get("/health", () => ({ status: "ready" }));
  app.post("/v1/capture", async (req, res) => {
    if (req.headers.authorization !== "Bearer " + key) return res.code(401).send();
    const parsed = crawlSchema.safeParse(req.body);
    if (!parsed.success) return res.code(400).send();
    try {
      return await crawl(parsed.data);
    } catch {
      return res.code(422).send({ message: "Unable to acquire a public document" });
    }
  });
  return app;
}
