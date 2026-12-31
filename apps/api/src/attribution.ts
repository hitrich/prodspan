import { registerAttribution } from "@prodspan/connectors";
import type { FastifyInstance } from "fastify";
import { auth } from "./auth";

export { getAttributionRollups } from "@prodspan/db";

export function attributionRoutes(app: FastifyInstance) {
  registerAttribution(app, auth);
}
