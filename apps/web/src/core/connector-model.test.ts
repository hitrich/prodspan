import { describe, expect, it } from "vitest";
import { type Connector, type Provider, connectorPayload, isProvider } from "./connector-model";

const source: Connector = {
  id: "5e702d2f-7a18-4c10-aac2-802ffaf8db00",
  name: "Billing",
  provider: "stripe",
  config: { poll_interval_sec: 300 },
  has_credentials: true,
  status: "active",
  last_error: null,
  last_synced_at: null,
  last_webhook_at: null,
  last_webhook_accepted: null,
};

describe("connector setup", () => {
  it("accepts known entry links only", () => {
    for (const slug of [null, "__proto__", "constructor", "unknown"]) expect(isProvider(slug)).toBe(false);
    for (const slug of ["github", "custom_webhook"]) expect(isProvider(slug)).toBe(true);
  });

  it("limits config to provider fields, preserving the surface and numeric project ID", () => {
    const data = connectorPayload("posthog", {
      name: "  Usage  ",
      project_id: " 032 ",
      region: "eu",
      surface: "editor",
      channels: "C01",
      credentials: "  read-token  ",
      minutes: "10",
      secret: "",
    });
    expect(data).toEqual({
      provider: "posthog",
      name: "Usage",
      config: { surface_slug: "editor", project_id: "032", region: "eu", poll_interval_sec: 600 },
      credentials: "read-token",
      webhook_secret: undefined,
    });
  });

  it("never submits hidden polling fields on a custom webhook", () => {
    const data = connectorPayload("custom_webhook", {
      name: "Private service",
      secret: "fixture-signing-secret",
      credentials: "stale",
      subdomain: "stale",
      minutes: "12",
    });
    expect(JSON.parse(JSON.stringify(data))).toEqual({
      name: "Private service",
      provider: "custom_webhook",
      webhook_secret: "fixture-signing-secret",
      config: {},
    });
  });

  it("keeps saved credentials out of edits and supports switching to manual sync", () => {
    const edited = connectorPayload("stripe", { name: "Billing", minutes: "1440" }, source);
    expect(edited.config.poll_interval_sec).toBe(86400);
    expect(edited.credentials).toBeUndefined();
    expect(edited.webhook_secret).toBeUndefined();
    expect(
      connectorPayload("stripe", { name: "Billing", minutes: "manual" }, source).config.poll_interval_sec,
    ).toBeUndefined();
  });

  it("normalizes each provider’s selection before saving", () => {
    expect(
      connectorPayload("github", { name: "Code", repos: "prod/cut, prod/render prod/cut" }).config.repos,
    ).toEqual(["prod/cut", "prod/render"]);
    expect(
      connectorPayload("slack", { name: "Feedback", channels: "C1202,  C1212" }).config.channels,
    ).toEqual(["C1202", "C1212"]);
    expect(connectorPayload("zendesk", { name: "Support", subdomain: " Support-CA " }).config.subdomain).toBe(
      "support-ca",
    );
  });

  const invalid: [Provider, Record<string, string>, RegExp][] = [
    ["github", { repos: "missing-owner" }, /owner\/repository/],
    ["github", { repos: "org/.." }, /owner\/repository/],
    ["github", { repos: Array.from({ length: 11 }, (_, i) => "org/repo" + i).join(",") }, /10/],
    ["slack", { channels: "#support" }, /channel IDs/],
    ["posthog", { project_id: "abc", region: "eu" }, /numeric/],
    ["posthog", { project_id: "24", region: "aa" }, /region/],
    ["stripe", { credentials: "Bearer key" }, /token/],
    ["linear", { credentials: "token", minutes: "2" }, /minutes/],
    ["intercom", { credentials: "token", minutes: "8.5" }, /minutes/],
    ["zendesk", { subdomain: "tenant.zendesk.com" }, /subdomain|zendesk.com/],
    ["custom_webhook", { secret: "short" }, /signing secret/],
  ];
  it.each(invalid)("blocks invalid %s setup before posting", (provider, fields, message) => {
    expect(() => connectorPayload(provider, { name: "Source", ...fields })).toThrow(message);
  });
});
