# ProdSpan Desktop

**Install once and start a product on your computer.** You can collect feedback, plan a design and track a launch offline. There’s no account to create, server to set up or AI key to enter.

## Install

[Download ProdSpan for Mac or Windows](https://github.com/hitrich/prodspan/releases/latest). Choose one installer under **Assets**. You can ignore the source code and checksum files.

### Mac

1. On macOS 13 or later, open the Apple menu and choose **About This Mac**. If **Chip** says Apple M1, M2 or another Apple chip, choose **Apple silicon**. If **Processor** says Intel, choose **Intel**. [Apple’s guide](https://support.apple.com/en-us/116943) shows where to look.
2. Open the downloaded `.dmg` file. Drag **ProdSpan** onto **Applications** in the same window.
3. Open **Applications** in Finder and double-click **ProdSpan**. You can eject the installer.

### Windows

1. Download **Windows 64-bit (x64)**. To check your PC, open **Settings → System → About** and look for **x64-based processor** under **System type**.
2. Open **ProdSpan-Windows-x64-Setup.exe**. Select **Install**, leave **Open ProdSpan** selected and choose **Finish**.
3. Next time, open **ProdSpan** from the Start menu or the desktop shortcut. The installer is just for your Windows account.

### If your computer blocks installation

Use the installer from [ProdSpan’s GitHub releases](https://github.com/hitrich/prodspan/releases). If you’re unsure where the file came from or your computer reports malware or damage, stop. On a managed computer, ask your IT team for help.

- **Mac** — This build has an ad hoc signature and no Apple notarization. If macOS can’t verify the developer, [Apple’s guide](https://support.apple.com/en-us/102445) explains how to review that specific app in **System Settings → Privacy & Security**.
- **Windows** — The installer is unsigned. You may see an unknown publisher warning, and some computers block unsigned installers. See [Microsoft’s SmartScreen guidance](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).

Keep your system protections enabled. If you already use a team workspace, you can also open its link in a browser.

## Try your first product

Open ProdSpan to explore **Cutroom**, a fictional video review app. Everything in the sample is editable. Choose **Quick guide** in the sidebar any time.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../docs/readme/local-overview-dark.png">
  <img src="../docs/readme/local-overview.png" width="100%" alt="Cutroom’s first screen shows the next idea, the customer notes behind it and the launch checklist.">
</picture>

1. Open **Feedback → Find patterns**. Expand the notes behind the first suggestion to see why some clients leave before approving a video.
2. Open **Ideas** and choose the one about approving a cut without signing up. You can see the customer comments that support it.
3. Go to **Product brief → Draft a brief**. Read the draft, then edit the problem, proposed design and success measure. Save the version you want to build.
4. Choose **Copy design prompt** to take the saved brief into an AI tool of your choice. Check the text for anything sensitive before pasting it elsewhere.
5. Under **Launch**, try **Suggest tasks**. Add the ones you need, check them off and record how the test went.

Choose **New product** to start with your own idea. Click the product name in the sidebar to switch between projects. **Ask expert** works offline. It groups related notes, finds relevant quotes and suggests next steps using this product’s information. It runs on-device and doesn’t call an AI service.

## Keep a backup

Your saved changes stay on this computer. **Backups → Save a backup** creates a file with all local products, including customer comments. Store it privately. To move to another computer, install ProdSpan there and choose **Backups → Restore a backup**. Restoring adds copies and keeps existing work.

## Connect

Use this optional step if your team already shares a ProdSpan workspace. Team projects, connected AI models and integrations live in that workspace. Connecting leaves your local projects on this computer. The two workspaces don’t sync.

1. Choose **Connect to a team**. Paste the address your team uses in a browser, such as `https://prodspan.example.org`. Check the suggested address if you pasted a link to a particular page.
2. Select **Connect** and sign in if prompted. On your first visit you can [pick a starting point](../docs/setup-paths.md), take a short tour or skip the guide. **Help → Getting Started** replays it.
3. To work offline again, choose **File → Open Local Workspace**. ProdSpan remembers which workspace you used last.

**Upgrading from 0.1.0?** ProdSpan still opens your saved team workspace. If it’s unavailable, choose **Open local workspace** on the connection screen. Use **Connect to a team** to return later.

### Reconnect or change servers

Choose **Try again** after checking your connection. **File → Change Server** lets you enter another address. **Cancel** takes you back. Each team address has its own sign-in and preferences. Use **File → Forget Server** to clear the saved connection and its local sign-in. Your personal projects and the team’s records stay in place. Sign out in the team workspace first if you also need to end the session on the server.

### Server compatibility

<details>
<summary>For people running a team workspace</summary>

Use compatible ProdSpan web and API builds on the same HTTPS address. The desktop app checks `GET /v1/auth/options` for boolean `signup` and `oidc` values and opens `/overview`. The first connection and **Help → Getting Started** open `/overview?welcome=1`. A server running an older version may omit the guide.

For the [optional developer demo](../docs/demo.md), enter `http://localhost:3000`. Loopback HTTP works for development. An HTTP address on a private IPv4 network requires confirmation and should be used only for isolated tests.

</details>

## Update or uninstall

To update, quit ProdSpan and install the new version using the same steps. On Mac, replace the old app when Finder asks. On Windows, run the new installer. This version has no automatic updater.

Save a backup before uninstalling. On a shared computer, sign out and choose **File → Forget Server** for each workspace you used. On Mac, move the app from Applications to the Trash. On Windows, open **Settings → Apps → Installed apps**, find **ProdSpan** and choose **Uninstall**. Your team’s workspace stays on the server. Uninstalling can leave your local projects on the computer. If you want to remove them too, first check your backup, then remove the ProdSpan data folder listed below.

## Privacy and permissions

- Local projects and backups are plain JSON files. The app keeps the current save and the previous one in `local-workspace` under `~/Library/Application Support/ProdSpan` on macOS or `%APPDATA%\ProdSpan` on Windows. The whole local workspace can hold up to 16 MiB. A damaged latest save can be recovered from the previous one.
- The desktop app reads local data only for the local workspace. Team pages have no desktop bridge. Each team origin has a separate browser partition. The optional `connection.json` contains the last team address and whether to reopen the local workspace.
- Local mode loads its artwork and fonts from the app. **Copy** and **Copy design prompt** use the system clipboard. Saving and restoring backups use native file pickers. The app denies requests to read the clipboard, record media, use location or send notifications.
- Team workspace navigation stays on the chosen origin. External HTTPS links ask for confirmation before opening in the system browser. Non-HTTPS external links and custom protocol launches are blocked.
- Single sign-on opens a separate login window. Confirm the provider only if you recognize its hostname. The supported flow uses one HTTPS provider origin with a callback to the same ProdSpan origin. A provider that rejects embedded browsers or changes domains during sign-in may require signing in through the web browser instead. The browser and desktop app maintain separate sessions.
- The packaged builds enable [Electron’s cookie encryption and ASAR integrity checks](https://www.electronjs.org/docs/latest/tutorial/fuses). macOS may ask for Keychain access to the app’s cookie store after an ad hoc rebuild. Verify the app’s source before responding. Setup does not need a password for the Mac or any Keychain changes.

## Run from source

Use Node.js 22.14 or newer and npm. This is a standalone project outside the web pnpm workspace. From the repository root, run the following commands. Electron downloads the platform runtime on first use.

```sh
cd desktop
npm ci
npm start
```

The local screens use the system appearance and reduced-motion preference. To preview the dark appearance, run `npm start -- --dark-mode`.

## Test

Run these in `desktop/`. The local test starts with an empty profile and exercises a full offline journey, including backups and reopening the app. The team test starts two disposable HTTP servers to check sign-in boundaries, switching and recovery.

```sh
npm test
npm run test:local
npm run test:smoke
```

On a headless Linux host with Xvfb, prefix each Electron test command with `xvfb-run -a`. To include a clipboard write in an isolated Xvfb session, set `PRODSPAN_TEST_CLIPBOARD=1`. This replaces the test session’s clipboard.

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

The installer build uses Inno Setup. The `-Bootstrap` option downloads and verifies a pinned compiler in a temporary directory. Omit it if `ISCC.exe` is already on your path. Run the smoke test only on a disposable Windows runner. It installs the app, saves a product offline, reinstalls it, verifies the saved work and removes the app. End users only need the installer.

Both platforms also produce a versioned ZIP for local testing. The native icons live in `build-icons/`. After replacing the 1024 × 1024 source PNG, run `node scripts/icons.mjs` on macOS to regenerate the icons.

See [desktop releases](../docs/release.md#desktop-releases) for checksums, build attestations and the publication process.

### Verification status

The [desktop workflow](https://github.com/hitrich/prodspan/actions/workflows/desktop.yml) reports each build separately. It checks the installed client on macOS with Apple silicon, macOS with Intel and Windows x64. Its isolated test workspaces use sample data. It does not test your network, identity provider or organization’s installation policy.
