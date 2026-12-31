# ProdSpan agent bridge

Use Node 22 or newer and a working OS credential store. From the ProdSpan source checkout, install workspace dependencies and connect with an explicit path to a repository you trust.

```sh
pnpm --filter @prodspan/agent-bridge connect --agent codex_cli --cwd /path/to/repo --server https://prodspan.example.org
```

Once a vetted release is published to your registry, you can also run the packaged client directly inside that repository.

```sh
npx @prodspan/agent-bridge connect --agent codex_cli --server https://prodspan.example.org
```

Enter the displayed code in **Settings → AI**. Pairing lasts five minutes. The client stores the 24-hour credential in Keychain, Credential Manager or the Linux credential store. Use `--pair` for a fresh code. Use `--http` for a proxy that blocks WebSocket. Plain HTTP is limited to loopback development. For remote connections the HTTPS endpoint must support TLS 1.3 and have a trusted certificate.

The bridge sends outbound requests only. Confirm each invocation and review its result in the terminal before sharing. Codex, Claude Code, Antigravity, Gemini CLI and Cursor use their local CLI in read-only or planning modes. Custom MCP clients use a reviewed local reply file. The paired path is a working-directory boundary for the bridge. A CLI may still access resources allowed by your operating system. For confidential work use a disposable checkout and restrictive permissions. Revoke the connection in **Settings → AI** when finished.

Use `--ephemeral` to pair for one session without saving the credential in the OS keychain. Reconnect by pairing again. Non-interactive sessions decline every invocation. Agent output requires local review before transmission.
