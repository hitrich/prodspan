import { once } from "node:events";
import { WebSocket } from "ws";
import { protocol, type Ticket } from "../src/index.js";

export async function openLocalSocket(origin: string, auth: Ticket) {
  const ws = new WebSocket(origin.replace("http:", "ws:") + "/v1/ai/bridge/session", protocol, {
    headers: {
      authorization: "Bearer " + auth.token,
      "x-prodspan-workspace-id": auth.workspace_id,
    },
  });
  await once(ws, "open");
  return ws;
}
