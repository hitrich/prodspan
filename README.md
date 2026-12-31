<p align="center">
  <a href="https://hitrich.github.io/prodspan/">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/cover.png">
      <img src="docs/readme/film.webp" alt="ProdSpan. Watch the 31-second film with sound and captions. Follow a customer complaint into Idea Radar, compare a competitor, and check the outcome after launch." width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <strong><a href="https://hitrich.github.io/prodspan/" title="31 seconds with sound and English captions">Play film</a></strong>
  · <a href="#run-locally">Run locally</a>
  · <a href="#contribute">Contribute</a>
</p>

<p align="center">
  <strong>ProdSpan is a self-hosted workspace for product and engineering teams.</strong><br>
  Trace a spike in support tickets to a release, see which customers it affected and check whether the fix worked.
</p>

<p align="center">
  <a href="https://github.com/hitrich/prodspan/releases/download/desktop-v0.1.0/ProdSpan-macOS-arm64.dmg"><img src="docs/readme/download-mac-apple.svg" width="248" height="76" alt="Download ProdSpan for macOS with Apple silicon (DMG)"></a>
  <a href="https://github.com/hitrich/prodspan/releases/download/desktop-v0.1.0/ProdSpan-macOS-x64.dmg"><img src="docs/readme/download-mac-intel.svg" width="248" height="76" alt="Download ProdSpan for macOS with an Intel processor (DMG)"></a>
  <a href="https://github.com/hitrich/prodspan/releases/download/desktop-v0.1.0/ProdSpan-Windows-x64-Setup.exe"><img src="docs/readme/download-windows.svg" width="248" height="76" alt="Download ProdSpan for Windows x64 (EXE)"></a>
</p>

<p align="center">
  The desktop app connects to an existing workspace. Have your team’s link ready.<br>
  <a href="desktop/README.md#install">Installation guide</a> · <a href="https://github.com/hitrich/prodspan/releases/tag/desktop-v0.1.0">Release notes</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/crew.png">
    <img src="docs/readme/crew.svg" alt="Span and the ten ProdSpan helpers pass a wave along a golden orbit" width="100%">
  </picture>
</p>

## Install ProdSpan Desktop

**Mac (macOS 13 or later)** — Check **Apple menu → About This Mac**. Choose Apple silicon for an Apple chip, or Intel for an Intel processor. Open the downloaded disk image and drag **ProdSpan** to **Applications**.

**Windows** — Open the setup file, choose **Install**, then **Finish**. You’ll find ProdSpan in the Start menu.

Select **Get started**, paste your workspace link and choose **Connect**. If you don’t have a link, ask your team or [run the demo](#run-locally).

This first release has no Apple notarization or Windows publisher signature. If installation is blocked, open your workspace in a browser. [Installation help](desktop/README.md#if-your-computer-blocks-installation)

## Run locally

Use Git and Docker Compose v2 with `--wait` support. [Explore the demo](docs/demo.md) with 90 days of fictional activity. You can try it without an AI account or API keys.

```sh
git clone --depth 1 https://github.com/hitrich/prodspan.git
cd prodspan
docker compose up --build --wait
```

Open **[localhost:3000](http://localhost:3000/overview)**. The demo signs you in as an owner and saves changes. Keep it on loopback and use sample data only. Run `docker compose down` to stop it and keep your work.

[Password-protected setup](docs/demo.md#connect-an-agent) · [Self-hosting guide](infra/README.md)

## Why are customers signing in twice?

> “We authenticate in Okta and Checkout takes us straight back to the sign-in page.”
>
> Globex, a fictional customer in the Acme demo

Open **Enterprise SSO redirect loop on Checkout** in Overview. The issue brings together **19 quotes**, **4 accounts** and **$142,000 in annual recurring revenue at risk**.

<picture>
  <source media="(max-width: 540px)" srcset="docs/readme/issue-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/issue-dark.png">
  <img src="docs/readme/issue.png" width="100%" alt="Checkout sign-in loop after release v2.14.0. The quote map connects Zendesk reports to four affected accounts and shows the revenue tied to each.">
</picture>

1. In **Quotes**, select **Globex** to read the five reports from that account.
2. In **Release**, inspect pull request **#418** and compare its timing with the spike.
3. In **Playbook**, check renewal deadlines. Promote the issue to a bet when you’re ready to define what success looks like.

<details>
<summary><strong>Follow another decision through the workspace</strong></summary>

### Which customer problem is worth building for?

Open **Idea Radar** to trace an idea to the original reports. In **Competitors**, compare RivalFlow’s SCIM support with Acme’s and inspect the evidence behind the gap. The dollar figure measures the revenue of affected accounts.

### Did the launch work?

In **Strategic bets**, check the results for **Preview workspace imports**. Weekly active teams exceeded the day-seven target and missed the day-thirty target. In **Launch**, select a funnel stage to see where customers left.

![Launch funnel with the selected stage, conversion rates and campaign results](docs/readme/launch.png)

[Discovery and launch guide](docs/growth.md) · [Try the Cutroom AI sample](docs/cutroom.md)

</details>

## Ask an expert

Open **Ask expert** with <kbd>⌘</kbd> + <kbd>J</kbd> or <kbd>Ctrl</kbd> + <kbd>J</kbd>. Start with **Scout** to investigate a spike, then switch to **Val** in the same conversation to read how customers described it.

<picture>
  <source media="(max-width: 540px)" srcset="docs/readme/expert-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/expert-dark.png">
  <img src="docs/readme/expert.png" width="100%" alt="The expert panel opens beside the current workspace with questions tailored to the selected helper.">
</picture>

**Try asking** “Which checkout issue has the most customer evidence?” Open **View sources** to inspect the reports. Built-in checks work offline against workspace data. For model-generated answers, connect a local or hosted model in a [private workspace](docs/demo.md#connect-an-agent).

<details>
<summary><strong>What happens when a helper proposes an edit?</strong></summary>

The workspace policy determines which changes require approval. In **AI inbox**, compare the proposed value with the current one and inspect the supporting reports before deciding. An applied edit can be undone when the underlying record still matches.

![AI inbox showing a proposed classification and the customer report behind it](docs/readme/inbox.png)

[Review controls and evaluation](docs/workspace-and-reviews.md) · [Agent bridge](packages/agent-bridge/README.md) · [MCP server](packages/mcp-server)

</details>

## Bring your own signals

Set up an [authenticated deployment](infra/README.md) before connecting real data. Start with a CSV, a transcript or pasted feedback in **Data sources**. To send events continuously, create an ingestion key in **Settings**.

[TypeScript SDK](packages/sdk) · [Python SDK](packages/sdk-python) · [OpenProductSignal schema](packages/sdk/schemas/open-product-signal.v1.schema.json) · [Setup paths](docs/setup-paths.md)

## Contribute

Reproduce a bug, improve a guide, add a connector or teach a helper when to ask for more evidence. A good first change can be a single test. The [contribution guide](CONTRIBUTING.md) includes one you can run without Docker.

**[Report a bug or suggest a change](https://github.com/hitrich/prodspan/issues/new/choose)** · [Connector starter](templates/connector-starter) · [Skill starter](templates/skill-starter) · [Design notes](DESIGN.md)

Fork the repository, sign off your commits with `git commit -s` and open a pull request against `main`. Please [report vulnerabilities privately](SECURITY.md).

## Develop locally

Use Node.js 22.14 or newer, pnpm 10.30.3 and Docker Compose v2. Stop the demo first to free ports 3000 and 4000. Run these commands from the repository root on the Docker host.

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

## License

The core is licensed under [Apache 2.0](LICENSE). The SDKs, OpenProductSignal schema, agent bridge, skill packs and bundled Chrome UI use MIT. See [NOTICE](NOTICE) for attribution and the [open core pledge](OPEN_CORE_PLEDGE.md) for what stays in the community edition.
