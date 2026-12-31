# ProdSpan MCP

Use `https://your-host/v1/mcp` as a Streamable HTTP endpoint. Set `Authorization` to `Bearer ` followed by a newly generated MCP key. In the workspace settings, issue a `ps_mcp` key with `mcp:read`. Add `mutations:propose` only if the client should be able to put draft edits in the inbox.

## Local stdio

From a checkout with dependencies installed, inject `PRODSPAN_MCP_TOKEN` through the client's secret manager. Set `PRODSPAN_URL` to the server origin. Remote origins must use HTTPS. A loopback development origin such as `http://127.0.0.1:4000` is also supported.

```sh
pnpm --silent --filter @prodspan/mcp-server start
```

The relay reads one JSON-RPC message per line and writes responses to stdout. An HTTP failure produces a generic JSON-RPC error. Raw credentials and remote error pages stay out of the protocol stream.

## Protocol

- Start with `initialize` and `notifications/initialized`. List capabilities with `tools/list`, `resources/list`, `resources/templates/list` and `prompts/list`.
- Try `prodspan_get_surface_health` with an empty arguments object, or `prodspan_query_signals` with `{"q":"type:friction","from":"now-24h","limit":10}`.
- Query `prodspan_get_unicorn_candidates` for ideas that passed review and `prodspan_get_gtm_blueprint` for a launch plan. Use `prodspan_propose_pivot` to send a change to an analysis or blueprint to the human review inbox. A client cannot approve its own proposal.
- Use `prodspan_propose_mutation` with an RFC 6902 `patch_ops` array to request an edit. The server accepts `add`, `replace`, `remove` and `test`. Proposals carry the key creator's current membership and require human review in ProdSpan. Revoking a key prevents new calls.
- For live notifications use HTTP directly. Open `GET /v1/mcp` with `Accept: text/event-stream` and retain the returned `Mcp-Session-Id`. Send that header on `DELETE /v1/mcp` to close. Reconnect when the server closes the stream for reauthentication. The stdio relay handles request and response messages only.

Run `pnpm --filter @prodspan/mcp-server test` for protocol tests. The API integration suite also covers drafting, human approval, rollback and key revocation against the real stores.
