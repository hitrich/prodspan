# ProdSpan Desktop

Open your team’s ProdSpan workspace in its own window. **Get the workspace link from the person who set up ProdSpan.** If you already use ProdSpan in a browser, copy that address. You can connect without installing any developer tools.

## Install

Choose the installer for your computer on [GitHub Releases](https://github.com/hitrich/prodspan/releases). You only need one file.

### Mac

1. Open the Apple menu and choose **About This Mac**. If **Chip** says Apple M1, M2 or another Apple chip, choose **Apple silicon**. If **Processor** says Intel, choose **Intel**. [Apple’s guide](https://support.apple.com/en-us/116943) shows where to look.
2. Open the downloaded `.dmg` file. Drag **ProdSpan** onto **Applications** in the same window.
3. Open **Applications** in Finder and double-click **ProdSpan**. You can eject the installer.

### Windows

1. Download **Windows 64-bit (x64)**. To check your PC, open **Settings → System → About** and look for **x64-based processor** under **System type**.
2. Open **ProdSpan-Windows-x64-Setup.exe**. Select **Install**, leave **Open ProdSpan** selected and choose **Finish**.
3. Next time, open **ProdSpan** from the Start menu or the desktop shortcut. The installer is just for your Windows account.

### If your computer blocks installation

The Mac app has an ad hoc signature and no Apple notarization. The Windows installer is unsigned. Your computer may show an unidentified developer or unknown publisher warning. If it blocks the app, you can **open your workspace link in your browser** and continue working. Keep security protections enabled. On a managed computer, ask your IT team for help.

[Apple’s app safety guide](https://support.apple.com/en-us/102445) · [Microsoft’s SmartScreen guide](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)

## Connect

![The welcome screen with Get started and I don’t have a link below the five helpers](../docs/assets/welcome.png)

1. Open **ProdSpan** and select **Get started**. Paste your **Workspace address**. A typical link looks like `https://prodspan.example.org`. If you pasted a page link, check the suggested address and select **Use**.
2. Select **Connect**. If you don’t know the address, choose **I don’t have a link** on the welcome screen. The desktop app needs a running workspace. It does not start a server.
3. Sign in if prompted. Choose **I have an idea**, **I’m building a product** or **I already have customers** to open a [personalized checklist](../docs/setup-paths.md). Choose **Continue** for the tour or **Skip guide** to go straight to your workspace.
4. Select **Finish later** to pause. Use **Continue setup** on Overview or **Product setup** in the account menu to resume. **Change path** keeps your saved work.
5. Replay the guide with **Help → Getting Started**. On an ordinary launch, the desktop client reconnects to your saved server.

For a local demo, run this in the [repository root](../README.md) with Docker and Compose installed.

```sh
docker compose up --build --wait
```

Choose **How do I run ProdSpan locally?** on the address screen, then **Use http://localhost:3000**. The demo automatically signs you in to synthetic data. Keep it on loopback.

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

## Update or uninstall

To update, quit ProdSpan and install the new version using the same steps. On Mac, replace the old app when Finder asks. On Windows, run the new installer. This version has no automatic updater.

Before removing ProdSpan from a shared computer, sign out and choose **File → Forget Server** for each workspace you used. On Mac, move the app from Applications to the Trash. On Windows, open **Settings → Apps → Installed apps**, find **ProdSpan** and choose **Uninstall**. Your team’s workspace stays on the server.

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

Run `npm ci` in `desktop/` first. Use the commands for your platform. Build the macOS disk images on a Mac with Xcode command line tools.

```sh
npm run package:mac -- arm64
npm run package:mac -- x64
```

The disk images in `dist/` contain ProdSpan and an Applications shortcut. Set `PRODSPAN_MAC_SMOKE=1` on a matching processor to test the copied application as well as the mounted image. Without signing credentials the app uses an ad hoc signature.

For Windows, run these commands in PowerShell on an x64 Windows build machine.

```powershell
npm run package:win -- x64
./scripts/windows-installer.ps1 -Bootstrap
./scripts/windows-smoke.ps1
```

The installer build uses Inno Setup. The `-Bootstrap` option downloads and verifies a pinned compiler in a temporary directory. Omit it if `ISCC.exe` is already on your path. Run the smoke test only on a disposable Windows runner. It installs, launches and removes the packaged client. End users only need the installer.

Both platforms also produce a versioned ZIP for local testing. The native icons live in `build-icons/`. After replacing the 1024 × 1024 source PNG, run `node scripts/icons.mjs` on macOS to regenerate the icons.

See [desktop releases](../docs/release.md#desktop-releases) for checksums, build attestations and the publication process.

### Verification status

The [desktop workflow](https://github.com/hitrich/prodspan/actions/workflows/desktop.yml) reports each build separately. It checks the installed client on macOS with Apple silicon, macOS with Intel and Windows x64. Its isolated test workspaces use sample data. It does not test your network, identity provider or organization’s installation policy.
