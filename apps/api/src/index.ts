import { closeDb } from "@prodspan/db";
import { buildApi } from "./app";
import { redis } from "./http";

if (
  process.env.NODE_ENV === "production" &&
  process.env.PRODSPAN_DEMO === "true" &&
  (process.env.PRODSPAN_READ_ONLY !== "true" || process.env.PRODSPAN_ALLOW_UNAUTH_PUBLIC_SANDBOX !== "true")
) {
  throw new Error("Production demo requires an explicitly enabled, read-only public sandbox.");
}
const api = await buildApi();
async function close() {
  await api.close();
  redis?.disconnect();
  await closeDb();
}
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    void close();
  });
const url = await api.listen({ host: process.env.HOST || "0.0.0.0", port: Number(process.env.PORT || 4000) });
console.info("ProdSpan API available at", url);
