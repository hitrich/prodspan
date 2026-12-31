import type { ApiHooks, Principal } from "@prodspan/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { registerBriefings } from "./briefing.js";
import { forecastBetDuration } from "./calculators/duration-model.js";
import { simulateMarginImpact } from "./calculators/margin-model.js";
import { registerCopilot } from "./copilot.js";
import type { GrowthSources } from "./growth.js";
import { getHistory, registerPlaybooks, savePlaybook } from "./playbooks.js";
import { Bridge } from "./runtime/bridge.js";
import { checkpointRoutes } from "./runtime/checkpoints.js";
import { registerConnections } from "./runtime/connections.js";
import { extract, Router, translate } from "./runtime/providers.js";
import { actor, fail, id } from "./runtime/store.js";
import { MutableEntityTypeSchema } from "./schemas.js";
import { marginInputs } from "./tools.js";

export { authenticateBridgePrincipal } from "./runtime/bridge.js";

let active: Router | undefined;
export const authenticateRunPrincipal = (bearer: string) =>
  (active ?? fail("AI_UNAVAILABLE", 503)).bridge.authenticateRun(bearer);
export const requestPlaybook = (user: Principal, type: string, target: string) => {
  if (user.agent_id || user.role === "viewer") fail("FORBIDDEN_ROLE", 403);
  return savePlaybook(
    user,
    active ?? fail("AI_UNAVAILABLE", 503),
    MutableEntityTypeSchema.parse(type),
    id.parse(target),
  );
};
export const translateNl = async (ws: string, text: string) =>
  translate(active ?? fail("AI_UNAVAILABLE", 503), ws, text);
export const extractChange = async (ws: string, text: string) =>
  extract(active ?? fail("AI_UNAVAILABLE", 503), ws, text);
export async function registerAi(app: FastifyInstance, hooks: ApiHooks, sources: GrowthSources = {}) {
  const bridge = new Bridge(hooks);
  const router = new Router(hooks, bridge);
  active = router;
  app.addHook("onClose", async () => {
    if (active === router) active = undefined;
  });
  await bridge.register(app);
  registerConnections(app, router);
  checkpointRoutes(app, hooks);
  registerPlaybooks(app, router);
  registerBriefings(app, router);
  registerCopilot(app, router, sources);
  app.post("/v1/ai/forecast", async (r) => {
    const a = actor(hooks, r);
    const { surface_id } = z.object({ surface_id: id.optional() }).parse(r.body);
    return forecastBetDuration(r.body, await getHistory(a.workspace_id, surface_id));
  });
  app.post("/v1/ai/margin", async (r) => {
    const a = actor(hooks, r);
    const body = z.record(z.unknown()).parse(r.body);
    if (!body.hydrate_from_surface_id) return simulateMarginImpact(body);
    const observed = await marginInputs(a.workspace_id, id.parse(body.hydrate_from_surface_id));
    if (!observed) fail("NO_MARGIN_BASELINE", 422);
    return simulateMarginImpact({ ...observed.input, ...body });
  });
}
