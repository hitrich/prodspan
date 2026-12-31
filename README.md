<p align="center">
  <a href="https://hitrich.github.io/prodspan/">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/cover.png">
      <img src="docs/readme/film.webp" alt="ProdSpan. Watch the 31-second film with sound and captions. Follow a customer complaint into Idea Radar, compare a competitor, and check the outcome after launch." width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <strong><a href="https://hitrich.github.io/prodspan/">Watch film (31s)</a></strong>
  · <a href="#install-prodspan-desktop">Install</a>
  · <a href="#design-with-ai">Design with AI</a>
  · <a href="#contribute">Contribute</a>
</p>

<p align="center">
  <strong>ProdSpan helps product developers turn customer feedback into a release plan.</strong><br>
  Choose what to build, design it with AI and check what changed after you ship.
</p>

<p align="center">
  <a href="https://github.com/hitrich/prodspan/releases/download/desktop-v0.2.0/ProdSpan-macOS-arm64.dmg"><img src="docs/readme/download-mac-apple.svg" width="248" height="76" alt="Download ProdSpan for macOS with Apple silicon (DMG)"></a>
  <a href="https://github.com/hitrich/prodspan/releases/download/desktop-v0.2.0/ProdSpan-macOS-x64.dmg"><img src="docs/readme/download-mac-intel.svg" width="248" height="76" alt="Download ProdSpan for macOS with an Intel processor (DMG)"></a>
  <a href="https://github.com/hitrich/prodspan/releases/download/desktop-v0.2.0/ProdSpan-Windows-x64-Setup.exe"><img src="docs/readme/download-windows.svg" width="248" height="76" alt="Download ProdSpan for Windows x64 (EXE)"></a>
</p>

<p align="center">
  <strong>Works offline.</strong> No account, server, Docker or AI key needed.<br>
  <a href="desktop/README.md#install">Installation guide</a> · <a href="https://github.com/hitrich/prodspan/releases/tag/desktop-v0.2.0">What’s new in 0.2.0</a>
</p>

## Install ProdSpan Desktop

**Mac** · Open **Apple menu → About This Mac**. Choose Apple silicon for an Apple chip, or Intel for an Intel processor. Open the download and drag **ProdSpan** into **Applications**. Requires macOS 13 or later.

**Windows** · Open the 64-bit installer, choose **Install** and then **Finish**. Next time, find **ProdSpan** in the Start menu.

The Mac app isn’t notarized by Apple and the Windows installer is unsigned. Your computer may show a warning or block installation. [Get installation help](desktop/README.md#if-your-computer-blocks-installation).

Open ProdSpan and choose **New product** to start your own project, or try the editable example below.

## “Looks good!” Which version did they approve?

In **Cutroom**, a sample product for video editors, a client approves a video by email. The editor has sent three versions. Now they have to chase the client for an answer. Why didn’t the client use the approval button?

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/local-overview-dark.png">
  <img src="docs/readme/local-overview.png" width="100%" alt="Cutroom on desktop. The idea to approve a video without signing up sits above the comments behind it and a launch checklist.">
</picture>

> “I had five minutes before my train. I tapped approve on my phone, saw the sign-up form and closed the tab.”
>
> Nina, a fictional client in Cutroom

Open **Feedback → Find patterns**. Three people mention sign-up, two want clearer version labels and one wants to comment on a specific frame. Choose **Read original notes** to see their words before you decide.

![ProdSpan groups the six comments by topic. Each group opens the original notes and the idea they support.](docs/readme/local-patterns.png)

Choose **See linked idea**. The first design lets clients watch the latest cut from a private link and approve that exact version without creating an account. Comments tied to a video frame can wait.

## Design with AI

**Start with the brief.** In **Product brief**, choose **Draft a brief**. ProdSpan pulls together who has the problem, what you’ll change and how you’ll know it helped. Edit the draft before you save it.

**Try two designs.** Choose **Copy design prompt** and paste it into an AI tool you trust. The prompt asks for two possible designs, a screen-by-screen walkthrough of the simpler one and a short test to run with a customer. It includes only your saved brief and the instructions. Review the text before sharing it.

**Decide when to ship.** In **Launch**, choose **Suggest tasks** and add the ones you need. For Cutroom, invite ten clients to try the new design. Can at least eight approve the right video on their phone without help? Record the result and decide what to change next.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/crew.png">
    <img src="docs/readme/crew.svg" alt="Span and the ten ProdSpan helpers pass a wave along a golden orbit" width="100%">
  </picture>
</p>

### Start your own product

Choose **New product** and add one customer comment or a problem you’ve noticed. Open **Ask expert** with <kbd>⌘</kbd> + <kbd>J</kbd> on Mac or <kbd>Ctrl</kbd> + <kbd>J</kbd> on Windows. Try asking *“What keeps coming up?”* or *“What’s still open?”*

The desktop helper analyzes notes and suggests briefs and tasks on your computer. It works offline without a generative model. Your projects stay on this device. Use **Backups → Save a backup** to keep a copy or [move your work to another computer](desktop/README.md#keep-a-backup).

## Work with a team

If your team already uses ProdSpan, select **Connect to a team** and paste its link. The shared workspace in the film brings together customer conversations, usage, revenue and release history. Teams can [connect an AI model](docs/demo.md#connect-an-agent) to ask follow-up questions and review suggested changes together.

Local and team projects stay separate. To return to your own products, choose **File → Open Local Workspace**. This also works if you’re upgrading from the previous desktop version.

<details>
<summary><strong>See how a team investigates a checkout problem</strong></summary>

In the [Acme demo](docs/demo.md), customers sign in and land back on the sign-in page. Open the checkout issue to see 19 quotes from four accounts. Together, those customers pay $142,000 a year.

<picture>
  <source media="(max-width: 540px)" srcset="docs/readme/issue-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/issue-dark.png">
  <img src="docs/readme/issue.png" width="100%" alt="Checkout sign-in loop after release v2.14.0. The quote map connects Zendesk reports to four affected accounts and shows the revenue tied to each.">
</picture>

In **Ask expert**, ask Scout when the reports started. Switch to Val to see how customers described the problem. Open **View sources** to check the original reports, then compare the timing with the latest release.

<picture>
  <source media="(max-width: 540px)" srcset="docs/readme/expert-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/expert-dark.png">
  <img src="docs/readme/expert.png" width="100%" alt="The expert panel opens beside the current workspace with questions tailored to the selected helper.">
</picture>

When an AI suggestion needs approval, the **AI inbox** shows the proposed edit alongside the current value and the reports behind it. You decide whether to apply it.

![The AI inbox shows the proposed change and the original customer report.](docs/readme/inbox.png)

[Reviewing AI suggestions](docs/workspace-and-reviews.md) · [Try the Cutroom AI example](docs/cutroom.md)

</details>

<details>
<summary><strong>See how a team checks a launch</strong></summary>

Use **Idea Radar** to see which requests support a feature. Compare it with alternatives in **Competitors** and pick a result to measure before you build.

In **Strategic bets**, open **Preview workspace imports**. More teams than expected used it after a week, but too few were still active after a month. In **Launch**, select a step to see where people left.

![Launch shows how many people reached each step and which campaigns brought them there.](docs/readme/launch.png)

[From discovery to launch](docs/growth.md) · [Set up a team project](docs/setup-paths.md)

</details>

## Contribute

You can help without writing code. Tell us where the first few minutes felt confusing, share a product decision you struggled with or suggest a clearer example. Leave out private customer details.

**[Report a bug or share an idea](https://github.com/hitrich/prodspan/issues/new/choose)** · [Contribution guide](CONTRIBUTING.md) · [Design notes](DESIGN.md) · [Report a security issue privately](SECURITY.md)

For code changes, fork the repository, sign off commits with `git commit -s` and open a pull request against `main`. The [desktop development guide](desktop/README.md#run-from-source) covers running the app without Docker.

## Run locally

For personal use, just [install ProdSpan Desktop](#install-prodspan-desktop). Developers can also run the team demo below.

<details>
<summary><strong>Start the team demo with sample data</strong></summary>

Use Git and Docker Compose v2 with `--wait` support. The [demo walkthrough](docs/demo.md) uses 90 days of fictional activity and works without an AI account.

```sh
git clone --depth 1 https://github.com/hitrich/prodspan.git
cd prodspan
docker compose up --build --wait
```

Open [localhost:3000](http://localhost:3000/overview). The demo signs you in as an owner and saves changes. Keep it on loopback and use sample data only. Run `docker compose down` to stop it and keep your work.

For real customer data, [set up a private workspace](infra/README.md) first. From **Data sources**, import a CSV, add a transcript or paste feedback. For continuous updates, create an ingestion key in **Settings**.

[TypeScript SDK](packages/sdk) · [Python SDK](packages/sdk-python) · [Event format](packages/sdk/schemas/open-product-signal.v1.schema.json) · [Connector starter](templates/connector-starter)

</details>

## Develop locally

<details>
<summary><strong>Run the web app and API from source</strong></summary>

Use Node.js 22.14 or newer, pnpm 10.30.3 and Docker Compose v2. Stop the team demo first to free ports 3000 and 4000. Run these commands from the repository root on the Docker host.

```sh
pnpm install --frozen-lockfile
docker compose -p prodspan-dev -f compose.yaml -f compose.dev.yaml up --build --wait postgres clickhouse valkey
. ./infra/dev-env.sh
pnpm db:migrate
pnpm run doctor
pnpm seed:acme
HOST=127.0.0.1 pnpm dev
```

The browser uses port 3000. Next.js proxies `/v1` to the API on port 4000. If Docker runs on a separate host, use a private tunnel to reach its loopback ports and keep the browser origin consistent with `PRODSPAN_ORIGIN`.

[Architecture](docs/implementation.md) · [Run the tests](docs/verification.md) · [Implementation audit](docs/audit/README.md) · [Release preparation](docs/release.md)

[Agent bridge](packages/agent-bridge/README.md) · [MCP server](packages/mcp-server) · [Skill starter](templates/skill-starter)

</details>

## License

ProdSpan’s core uses the [Apache 2.0 license](LICENSE). The SDKs, OpenProductSignal schema, agent bridge, skill packs and bundled Chrome UI use MIT. See [NOTICE](NOTICE) for attribution and the [open core pledge](OPEN_CORE_PLEDGE.md) for what stays in the community edition.
