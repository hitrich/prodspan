import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { describe, expect, it } from "vitest";
import {
  agents,
  protocol,
  seal,
  serverOrigin,
  task,
  ticket,
  unseal,
  withinRepo,
  type Task,
} from "../src/index.js";
import { commands, openSession, postBridge } from "../src/transport.js";

const secret = randomBytes(32).toString("base64url");
const request: Task = {
  kind: "handoff",
  runId: randomUUID(),
  capability: "code_aware_spec",
  prompt: "Plan a fix.",
  executionMode: "plan_first_human_confirmed",
  handoffFirewallPassed: true,
  timeoutMs: 60000,
};
describe("ProdSpan agent bridge protocol", () => {
  it.each(agents.options)("validates authenticated %s frames", async (agent) => {
    const auth = seal(secret, "client", { kind: "heartbeat", agent });
    const accept = async () => true;
    expect(await unseal(secret, "client", auth, accept)).toMatchObject({ agent });
    await expect(unseal(secret, "server", auth, accept)).rejects.toThrow();
    await expect(unseal(secret, "client", { ...auth, data: "{}" }, accept)).rejects.toThrow();
    await expect(unseal(secret, "client", auth, async () => false)).rejects.toThrow();
    const stale = seal(secret, "client", { kind: "heartbeat", agent }, Date.now() - 61000);
    await expect(unseal(secret, "client", stale, accept)).rejects.toThrow();
  });
  it("rejects unchecked execution and service URLs", () => {
    expect(() => task.parse({ ...request, handoffFirewallPassed: false })).toThrow();
    expect(() => task.parse({ ...request, executionMode: "automatic" })).toThrow();
    for (const url of [
      "http://example.org",
      "ftp://localhost",
      "https://user:secret@localhost",
      "https://example.org/a",
    ])
      expect(() => serverOrigin(url)).toThrow();
    expect(serverOrigin("http://localhost:3000/")).toBe("http://localhost:3000");
    for (const [name, args] of Object.entries(commands))
      if (name !== "custom_mcp") {
        expect(args?.join(" ")).toMatch(/(plan|read-only|ask)/);
        expect(args?.join(" ")).not.toMatch(/skip-permissions|dangerously|yolo/i);
      }
  });
  it("rejects parent traversal and symlink escapes", () => {
    const root = mkdtempSync(join(tmpdir(), "prodspan-scope-"));
    try {
      const repo = join(root, "repo");
      mkdirSync(repo);
      symlinkSync(root, join(repo, "out"));
      expect(() => withinRepo(repo, "..")).toThrow();
      expect(() => withinRepo(repo, "out")).toThrow();
      expect(withinRepo(repo, ".")).toContain("/repo");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("opens an outbound TLS 1.3 socket, receives a signed task and honors 4401", async () => {
    const dir = mkdtempSync(join(tmpdir(), "prodspan-bridge-"));
    const auth = ticket.parse({
      agent: "codex_cli",
      workspace_id: randomUUID(),
      connection_id: randomUUID(),
      user_id: randomUUID(),
      token: "ps_brg_aabbccddeeff_" + secret,
      expires_at: new Date(Date.now() + 60000).toISOString(),
    });
    try {
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-subj",
          "/CN=localhost",
          "-addext",
          "subjectAltName=IP:127.0.0.1",
          "-keyout",
          "key",
          "-out",
          "cert",
        ],
        { cwd: dir, stdio: "ignore" },
      );
      const cert = readFileSync(join(dir, "cert"));
      const server = createServer(
        { key: readFileSync(join(dir, "key")), cert, minVersion: "TLSv1.3" },
        (req, res) => {
          if (req.url === "/v1/ai/bridge/device") res.end("Approved transport");
          else res.writeHead(302, { Location: "/forbidden" }).end();
        },
      );
      const wss = new WebSocketServer({ server, path: "/v1/ai/bridge/session" });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (typeof address !== "object" || !address) throw new Error("Unavailable loopback");
      const client = openSession("https://127.0.0.1:" + address.port, auth, cert);
      const accepted = once(wss, "connection");
      try {
        await once(client, "open");
        const base = "https://127.0.0.1:" + address.port;
        expect((await postBridge(base, "device", {}, undefined, cert)).body).toBe("Approved transport");
        expect((await postBridge(base, "token", {}, undefined, cert)).status).toBe(302);
        const [peer, upgrade] = await accepted;
        expect(client.protocol).toBe(protocol);
        expect(upgrade.socket.getProtocol()).toBe("TLSv1.3");
        expect(upgrade.headers.authorization).toBe("Bearer " + auth.token);
        expect(upgrade.headers["x-prodspan-workspace-id"]).toBe(auth.workspace_id);
        const incoming = once(client, "message");
        peer.send(JSON.stringify(seal(auth.token, "server", request)));
        const [data] = await incoming;
        expect(await unseal(auth.token, "server", JSON.parse(data.toString()), async () => true)).toEqual(
          request,
        );
        const closed = once(client, "close");
        peer.close(4401);
        expect((await closed)[0]).toBe(4401);
      } finally {
        client.terminate();
        wss.close();
        server.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);
});
