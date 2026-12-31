# ProdSpan desktop

ProdSpan desktop opens your self-hosted workspace in a native window on macOS or Windows. It includes the setup screens and reconnect controls. Your web server still runs the workspace, API, integrations and AI services.

![First launch with the five ProdSpan helpers](../docs/assets/welcome.png)

## Connect

1. Start the web app or get its address from your team. Use the web address, such as `https://prodspan.example.org`, without a workspace path, query string, password or API token.
2. Launch **ProdSpan** and choose **Get started**. Enter the address and select **Connect**.
3. Sign in if prompted. Choose **I have an idea**, **I’m building a product** or **I already have customers** to open a [personalized checklist](../docs/setup-paths.md). Choose **Continue** for the tour or **Skip guide** to go straight to your workspace.
4. Select **Finish later** to pause. Use **Continue setup** on Overview or **Product setup** in the account menu to resume. **Change path** keeps your saved work.
5. Replay the guide with **Help → Getting Started**. On an ordinary launch, the desktop client reconnects to your saved server.

For a local demo, run this in the [repository root](../README.md) with Docker and Compose installed.

```sh
docker compose up --build --wait
```

If you paste a link to a page, select **Use** with the suggested server address to remove its path and query. Check the host before connecting. Choose **How do I run ProdSpan locally?** on the address screen, then **Use http://localhost:3000**. The demo automatically signs you in to synthetic data. Keep it on loopback.

### Server compatibility

Use the **ProdSpan 0.1.0 web and API builds from this checkout**, or compatible newer builds. Host the web UI and API on the same origin. The client checks `GET /v1/auth/options` for JSON containing boolean `signup` and `oidc` values, then opens `/overview`. This is a compatibility check. Confirm the address with your team before entering any credentials. The first connection and **Help → Getting Started** use `/overview?welcome=1`, which requires the web guide in this revision. An earlier web build might connect without displaying it.

Use HTTPS and a trusted certificate. Loopback HTTP works for local development. An explicit HTTP address on a private IPv4 network requires confirmation. Anyone with access to that traffic could see credentials and workspace data. Use that exception only for isolated test networks.

### Reconnect or change servers

A failed startup, failed main page load or closed renderer opens the local recovery screen. Check your network or VPN, then choose **Try again**. For first connections, the server is saved only after both checks pass. If a proxy blocks the public sign-in options endpoint, allow it through or ask your administrator for the correct address.

**File → Change Server** keeps your current workspace open until you connect elsewhere. **Cancel** returns to it. Each server has its own cookies, preferences and browser storage. Switching preserves the previous server’s local session. To remove one, connect to it and choose **File → Forget Server**, or choose **Forget server** on the recovery screen. Confirm to clear that server’s local data and return to setup. This leaves workspace records on the server intact. Sign out in the workspace first if you also need to end the server session.

| Action | macOS | Windows |
| --- | --- | --- |
| Change server | Cmd+, | Ctrl+, |
| Overview | Cmd+Shift+O | Ctrl+Shift+O |
| Back or forward | Cmd+[ or Cmd+] | Alt+Left or Alt+Right |
| Reload | Cmd+R | Ctrl+R |
| Commands | Cmd+K | Ctrl+K |
| Ask expert | Cmd+J | Ctrl+J |

## Privacy and permissions

- The saved connection file contains only a server origin. Look for `connection.json` under `~/Library/Application Support/ProdSpan` on macOS or `%APPDATA%\ProdSpan` on Windows. Session data lives in a separate browser partition for each origin.
- The local setup window loads its fonts and artwork from the app. Its five desktop commands are available only to the local main frame. Workspace pages have sandboxing and context isolation enabled, with no Node.js access or desktop preload. These boundaries follow the [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security).
- The setup screen can copy the displayed, fixed Docker command. The workspace may copy text to the clipboard. Permission requests for reading the clipboard, accessing devices, recording media, location and notifications are denied. Files for import are selected through the native file picker. Signal exports in CSV or NDJSON and briefing exports in Markdown or JSON use the native save dialog.
- Workspace navigation stays on the chosen origin. External HTTPS links ask for confirmation before opening in the system browser. Non-HTTPS external links and custom protocol launches are blocked.
- Single sign-on opens a separate login window. Confirm the provider only if you recognize its hostname. The supported flow uses one HTTPS provider origin with a callback to the same ProdSpan origin. A provider that rejects embedded browsers or changes domains during sign-in may require signing in through the web browser instead. The browser and desktop app maintain separate sessions.
- The packaged builds enable [Electron’s cookie encryption and ASAR integrity checks](https://www.electronjs.org/docs/latest/tutorial/fuses). macOS may ask for Keychain access to the app’s cookie store after an ad hoc rebuild. Verify the app’s source before responding. Setup does not need a password for the Mac or any Keychain changes.

## Run from source

Use Node.js 22.14 or newer and npm. This is a standalone project outside the web pnpm workspace. From the repository root, run the following commands. Electron downloads the platform runtime on first use.

```sh
cd desktop
npm ci
npm start
```

The local screens use the system appearance and reduced-motion preference. To preview dark setup screens, run `npm start -- --dark-mode`.

## Test

Run these in `desktop/`. The smoke test opens real Electron windows in a temporary profile and starts two disposable local HTTP servers. It writes captures to the temporary directory printed at startup.

```sh
npm test
npm run test:smoke
```

On a headless Linux host with Xvfb, use `xvfb-run -a npm run test:smoke`. To include a clipboard write in an isolated Xvfb session, set `PRODSPAN_TEST_CLIPBOARD=1`. This replaces the test session’s clipboard.

For a running demo with automatic sign-in, the following check uses a fresh profile to exercise the guide, Skip guide, Overview, Ask expert, command palette and Signals navigation. In a demo with setup permissions it also opens all three checklists, switches paths and resumes from Overview. It requires a demo URL. It accepts the private-network warning for that exact test address only.

```sh
npm run test:workspace -- http://localhost:3000
```

## Package

Start with `npm ci` in `desktop/`. Build macOS on a Mac. Windows packages can be built on any supported development host. The scripts create a platform folder and a versioned ZIP under `desktop/dist/`. Run only the commands for your targets.

```sh
npm run package:mac -- arm64
npm run package:mac -- x64
npm run package:win -- x64
```

On macOS, extract the ZIP and move **ProdSpan.app** to Applications. On Windows, extract the entire ZIP before opening **ProdSpan.exe**. Keep the executable and resource directories together. The native icons are committed in `build-icons/`. After replacing the 1024 × 1024 source PNG, regenerate both formats on macOS with `node scripts/icons.mjs`.

These are local builds. macOS uses an ad hoc signature without Apple notarization. Windows packages are unsigned. Operating systems can warn about or block these builds. A public release needs appropriate developer signing and distribution checks. There is no automatic publisher or updater.

### Verification status

| Target | Checked |
| --- | --- |
| Apple silicon macOS | Verified the app signature, launched the packaged app and loaded an isolated test workspace. |
| Intel macOS | Built the x64 ZIP and verified the local app signature. No Intel hardware run. |
| Windows x64 | Built the portable ZIP and checked the executable, archive and bundled files. No Windows hardware run. |
| Linux test host | Ran policy tests, Electron setup and recovery flows, storage isolation, download checks and the web workspace smoke test. |

Live identity-provider login and signed public distribution remain unverified. The client needs an available server to display workspace data.
