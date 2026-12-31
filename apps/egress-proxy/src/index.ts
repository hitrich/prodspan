import { createEgressProxy } from "./server.js";
const app = createEgressProxy(process.env.CRAWLER_RPC_SECRET);
await app.listen({ port: 3128, host: "0.0.0.0" });
