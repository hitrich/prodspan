import { join } from "node:path";
import { bootstrap, close } from "../data/pg.mts";
import { importProjects } from "../data/legacy.mts";
import { buildApi } from "../../../apps/api/src/app.ts";
import { issueSession } from "../../../apps/api/src/auth.ts";
import { redis } from "../../../apps/api/src/http.ts";
import { closeDb } from "../../../packages/db/src/index.ts";
import { startDesktopJobs } from "../../../apps/worker/src/desktop.ts";

export async function start() {
  const { userId, workspaceId } = await bootstrap(
    process.env.PRODSPAN_DESKTOP_DATA!,
    join(process.env.PRODSPAN_DESKTOP_RESOURCES!, "migrations"),
  );
  await importProjects(process.env.PRODSPAN_DESKTOP_DATA!, userId, workspaceId);
  process.env.PRODSPAN_WORKSPACES = workspaceId;
  const api = await buildApi();
  await api.ready();
  const stop = await startDesktopJobs();
  const { token, csrf } = await issueSession(userId);

  return {
    csrf,
    async handle({ method, path, headers, payload }) {
      // The renderer has no session token. Only the dedicated, isolated desktop
      // protocol can call this transport. The normal API still checks CSRF and role.
      return api.inject({
        method,
        url: path,
        headers: {
          ...headers,
          host: "workspace.prodspan.invalid",
          cookie: "__Host-prodspan_session=" + token + "; prodspan_csrf=" + csrf,
        },
        payload: payload ? Buffer.from(payload) : undefined,
        payloadAsStream: true,
        remoteAddress: "127.0.0.1",
      });
    },
    async close() {
      await stop();
      await api.close();
      redis?.disconnect();
      await closeDb();
      await close();
    },
  };
}
