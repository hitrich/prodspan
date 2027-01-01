# ProdSpan Desktop

**Your product workspace runs on your computer and connects directly to your own AI.** Import customer feedback, compare designs and plan a launch with local storage—no server, Docker or account required. Connect your own local AI CLI (**Antigravity**, **Claude Code**, **Codex CLI**, **Gemini CLI** or **Cursor**), an API key or a local Ollama server.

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

Open ProdSpan and follow the guide, or choose **Skip guide**. A new personal workspace starts empty. Use **Browse pages** to see all 15 pages.

1. Go to **Data sources → Add surface**. A surface can be your whole product or one part of it, like **Checkout**. Name it and choose **Create surface**.
2. Paste a few customer comments or select **CSV** under **Try a sample**. Select your product surface, choose **Import signals**, then **View latest signals**. [Try four example reports](../README.md#why-cant-customers-finish-checkout).
3. Open **AI connections** to connect your local AI CLI (Antigravity, Claude Code, Codex CLI, Gemini CLI or Cursor), an API key or a local Ollama server—or try **Ask expert** right away for evidence-grounded workspace lookups. Choose **Scout** and ask *“What problems do these customers have in common?”* Use **View sources** to read the original reports.
4. Try **Map possible solutions**. Ask what you could change and how to test it. Use **Strategic bets** to describe the change and **Launch** to plan the rollout.

![Scout answering a question while the original reports stay visible.](../docs/readme/desktop-copilot.png)

## What works offline and with your AI?

**Ask expert** includes ten helpers and does not bundle an AI model. Open **AI connections** to connect directly to a local AI CLI already installed on your machine (**Antigravity**, **Claude Code**, **Codex CLI**, **Gemini CLI** or **Cursor**), an API key or a local OpenAI-compatible server such as **Ollama** or **LM Studio**. Check AI conclusions against the linked reports before you act. Without an AI connection configured, **Ask expert** still runs deterministic workspace evidence lookups.

You can work with your local product data, review evidence and proposed edits, write specifications, plan releases and track outcomes offline. Automated checks run while the desktop app is open. Desktop analytics use a local database. Some estimates can differ slightly from a team workspace.

Tasks that require LLM generation—such as translating a question into search filters, extracting competitor details with AI and generating playbook rationales—use the provider you configure in **AI connections**. Online services and hosted CLI accounts may receive the data needed for your request and may charge you. A shared workspace is required for invitations, live shared links, external agents that need to reach ProdSpan and incoming webhooks.

## Keep a backup

Use your computer’s backup service for the ProdSpan data folder. Quit ProdSpan before copying it. On Mac the folder is `~/Library/Application Support/ProdSpan`. On Windows it’s `%APPDATA%\ProdSpan`. Keep your backup private. The keys that unlock saved connections depend on your operating system account, so a folder copy alone may not work on another computer.

**Upgrading from 0.2** — Your own projects are copied once, with their feedback, ideas, briefs and launch tasks. Start in **Surfaces**. The example stays in the old workspace. **File → Open 0.2 Projects** opens your originals and the old backup tools. Those tools only handle 0.2 projects. Later changes in either workspace stay separate. Choose **File → Open Local Workspace** to return.

## Connect

Use this optional step if your team already shares a ProdSpan workspace. Team projects, connected AI models and integrations live in that workspace. Connecting leaves your local projects on this computer. The two workspaces don’t sync.

1. Choose **File → Connect to a Team**. Paste the address your team uses in a browser, such as `https://prodspan.example.org`. Check the suggested address if you pasted a link to a particular page.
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

- Your local workspace uses embedded PostgreSQL and SQLite in the `workspace` folder. Product records are stored on disk. ProdSpan uses your operating system’s key store to protect the keys for saved credentials. Keep your computer account private. Older 0.2 projects remain in `local-workspace`.
- The desktop app reads local data only for the local workspace. Team pages have no desktop bridge. Each team origin has a separate browser partition. The optional `connection.json` contains the last team address and whether to reopen the local workspace.
- Local mode loads the interface and fonts from the app. The desktop shell denies requests for clipboard reads, media recording, location and notifications.
- Team workspace navigation stays on the chosen origin. External HTTPS links ask for confirmation before opening in the system browser. Non-HTTPS external links and custom protocol launches are blocked.
- Single sign-on opens a separate login window. Confirm the provider only if you recognize its hostname. The supported flow uses one HTTPS provider origin with a callback to the same ProdSpan origin. A provider that rejects embedded browsers or changes domains during sign-in may require signing in through the web browser instead. The browser and desktop app maintain separate sessions.
- The packaged builds enable [Electron’s cookie encryption and ASAR integrity checks](https://www.electronjs.org/docs/latest/tutorial/fuses). macOS may ask for Keychain access to the app’s cookie store after an ad hoc rebuild. Verify the app’s source before responding. Setup does not need a password for the Mac or any Keychain changes.

## Run from source

Use Node.js 22.14 or newer, npm and pnpm 10.30.3. Run these commands from the repository root. Build on the target operating system and processor so native authentication libraries match your platform.

```sh
pnpm install --frozen-lockfile
cd desktop
npm ci
npm run build:desktop
npm start
```

The local screens use the system appearance and reduced-motion preference. To preview the dark appearance, run `npm start -- --dark-mode`.

## Test

After building, run these in `desktop/`. The full test opens every page with the renderer offline, verifies local AI CLI discovery, imports four reports, checks a cited Ask expert response without any configured model and reopens the conversation. The local test checks the 0.2 archive. The team test uses two disposable HTTP servers to check switching and recovery.

```sh
npm test
npm run test:full
npm run test:local
npm run test:smoke
```

On a headless Linux host with Xvfb, prefix each Electron test command with `xvfb-run -a`. To include a clipboard write in an isolated Xvfb session, set `PRODSPAN_TEST_CLIPBOARD=1`. This replaces the test session’s clipboard.

For a running demo with automatic sign-in, the following check uses a fresh profile to exercise the guide, Skip guide, Overview, Ask expert, command palette and Signals navigation. In a demo with setup permissions it also opens all three checklists, switches paths and resumes from Overview. It requires a demo URL. It accepts the private-network warning for that exact test address only.

```sh
npm run test:workspace -- http://localhost:3000
```

## Package

Complete [the source build](#run-from-source) first. In `desktop/`, choose the command matching your processor. Build the macOS disk images on a Mac with Xcode command line tools.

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
