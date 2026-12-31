import { createRenderer } from "./server.js";
const app = createRenderer(process.env.CRAWLER_RPC_SECRET);
await app.listen({ port: 3200, host: "0.0.0.0" });
