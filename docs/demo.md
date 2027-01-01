# Explore the demo workspace

[Watch the 31-second tour](https://hitrich.github.io/prodspan/) with sound, chapter controls and a transcript, or [download the English captions](readme/ProdSpan.en.srt).

[Start the optional team demo](../README.md#run-locally), then open [Overview](http://localhost:3000/overview). Acme is a fictional company. The demo signs you in as an owner and keeps changes on your machine. Keep it on loopback.

![Acme’s Overview with the active checkout issue, comparisons and product health](readme/overview.png)

ProdSpan starts with four workspace links. Choose **Core pulse** in the sidebar to show more tools. You can still open any page from Search. The [workspace guide](workspace-and-reviews.md) covers navigation, trace review, Copilot controls and the evaluation gate.

## Use the desktop app

[ProdSpan desktop](../desktop/README.md) runs on macOS and Windows. It opens your own product workspace on your computer and connects directly to your own local AI CLI (Antigravity, Claude Code, Codex CLI, Gemini CLI or Cursor), an API key or a local Ollama server. The [offline checkout example](../README.md#why-cant-customers-finish-checkout) needs no server setup. To follow this **Acme team demo** in the desktop app, select **Connect to a team** and enter `http://localhost:3000` after starting the demo. Return to your own products with **File → Open Local Workspace**.

On first connection, owners and product leads can choose a setup path. Choose **Ink** or **Satin** and select **Continue** to tour the workspace and meet the helpers. Viewers can explore reports, surfaces and briefings.

| Starting point | First steps |
| --- | --- |
| [I have an idea](http://localhost:3000/get-started?journey=idea) | Describe a problem in Idea Radar. Collect evidence, check your assumptions and decide whether to promote the idea. No integration is required. |
| [I’m building a product](http://localhost:3000/get-started?journey=build) | Name a product surface, connect GitHub if you use it, then draft a bet, launch plan and campaign. Verify tracking with a first event. |
| [I already have customers](http://localhost:3000/get-started?journey=customers) | Choose a surface, add PostHog or direct events, connect Stripe and bring in support feedback. You can start with a CSV. |

**Finish later** puts the next step on Overview. **Continue setup** reopens the checklist. Use **Product setup** in the account menu to switch paths or revisit an integration. The [setup guide](setup-paths.md) explains what each connection needs and how to check that it worked.

![Workspace appearance and helper portraits in the first-run guide](assets/guide.png)

**Skip guide** returns to your workspace. Reopen it from **Settings → General → Open guide**, the account menu, Commands, or **Help → Getting Started** on desktop. To try it on the local demo, [open the guide](http://localhost:3000/overview?welcome=1). [Setup and verification notes](audit/onboarding.md) cover how the desktop app handles a disconnected server, new accounts and empty workspaces.

## Investigate the sample data

To explore an AI video editor, add the optional [Cutroom AI sample](cutroom.md). You can switch between Cutroom and Acme from the workspace menu.

The Acme workspace contains 90 days of activity, 120,000 product signals, 2,142 distribution events and 8,000 AI evaluations. All customers, events and dollar amounts in the demo are fictional.

- **Read a trend.** Choose a metric on Overview. Move across the chart or use the arrow keys to inspect all five readings. Select **Previous period** to hide or restore the dashed comparison where available. Choose **Show all trends** for five smaller plots. Retention shows dated cohorts and ARR at risk shows affected accounts.
- **Compare two surfaces.** Open **Surfaces**, check two rows and choose **Compare 2 of 2**. Select a health dial to inspect the evidence or **Compare signals** to explore both products.
- **Trace a release.** In the SSO issue timeline, check PR #418, the 19 customer reports and the four accounts behind $142k in exposed ARR. Open **Playbook** for next steps.
- **Find an expensive retry.** In Signals, enter `surface:ai-copilot type:margin_spike` in PQL mode. Brush the histogram to change the time window. Use **Share** to copy a fixed UTC window.
- **Check a competitor claim.** In Competitors, compare RivalFlow's SCIM change with VectraOps. Filter for changes backed by affected customers.
- **Challenge a bet.** Inspect Custom Slack Emoji Reactions and the missed day-30 outcome in Bets. Ask the expert which risk to test first. Proposed edits go to the AI inbox for review.

Use `⌘ K` or `Ctrl K` for commands, `⌘ J` or `Ctrl J` for the product expert, `g s` for Signals, `j` and `k` to move between rows, and `?` for the shortcut list. Press `d` then `t` to change density. New profiles start in the dark Ink theme. Switch to light Satin in the top bar or account menu. The browser remembers your choice.

<details>
<summary>See the evidence behind the SSO regression</summary>

![The SSO issue with the quotes from Globex selected and annual revenue by account](readme/account.png)

</details>

## Decide what to build and how to launch

- Open [Idea Radar](http://localhost:3000/radar) with `g i`. Inspect **Preview identity migrations** to see the original reports behind the shortlist. Compare them with the reasons in **Needs revision**. **Promote to bet** creates an editable plan and a draft bet together.
- Open [Pivot Studio](http://localhost:3000/pivot) with `g p`. Inspect the returning cohort, compare the three proposed changes and look at the pass and stop criteria for the 14-day test. Use **Log results** to record new observations.
- Open [Launch](http://localhost:3000/launch) with `g l`. Compare product work with distribution effort. Check the step where customers leave before changing spend. Inspect a campaign, model clip economics, update launch tasks and track milestones from 30 days before through 30 days after release.

The [growth guide](growth.md) explains evidence requirements, the attribution feed, account permissions and how to send an approved task to a connected agent.

## Ask an AI helper

Open **AI helpers** in the top bar, or tap the character on a phone. Choose **Chat with Scout** to ask about a pattern in your signals, for example. Switch to Val in the same conversation to hear how customers described the problem. In a conversation with several helpers, each reply shows who wrote it.

**Chat** keeps your current draft. **Draft question** adds a suggested question for you to edit. You decide when to press **Send**. The read-only demo offers sample conversations.

Each helper uses the model routing in **AI connections**. If your private workspace has no connections, an owner can choose **Connect model** in the conversation to start the setup guide. Without a connected model, built-in checks can still analyze workspace data. Try asking “What can you help me with?” for a short introduction that works without a model.

Answers offer actions that fit the question. Try the [Cutroom walkthrough](cutroom.md) to test a buyer interview guide, adjust an activation target or review a suggested change. Select **View sources** for the reports behind an answer.

When a helper spots something relevant, you may see a note in the toolbar or a dot on the phone icon. For example, Orbit can help compare the [degraded surfaces](http://localhost:3000/overview?health=degraded) in the sample workspace. These suggestions use information already on the page and never call a model. Dismiss them for the day or turn off **Suggestions** in **AI helpers**.

![Ten multicolored chrome AI helpers and a preview of Orbit’s question](assets/helpers.png)

Hover over a helper or tap it to see its signature move. Select the large portrait to play it again. In Ask expert, your helper looks around while it reads, celebrates a completed answer and shakes its head if the request fails.

**Pin** remembers your preferred character for this workspace in this browser. Unpin it to follow the current screen again. Use the arrow keys to explore the group. **Pause character motion** stops both the helpers and the animated ProdSpan logo. Both also respect the operating system’s reduced motion setting. The [interaction notes](audit/controls.md) explain the lens mapping and how to regenerate the artwork.

Open **Ask expert** and choose a lens to change the kind of analysis. The menu shows each helper’s focus. **Commands** opens a list of prompts you can insert into the editor. Use the arrow keys and Enter to pick one. Escape returns to your draft.

<details>
<summary>See the lens menu and command list</summary>

![Expert lenses with their helpers and research questions](assets/expert.png)
![Commands in the Product expert editor](assets/commands.png)

</details>

## Connect an agent

For a local, password-protected demo, run `./infra/private-demo.sh init` and sign in as `alex@acme.example` with the password you chose. This creates independent volumes and uses port 3030. Keep credentials out of the auto-login demo.

With Node 22.14+, pnpm 10.30.3, a working OS credential store and a local CLI, run the following from the checkout. Point `--cwd` at a repository you trust.

```sh
pnpm install --frozen-lockfile
pnpm --filter @prodspan/agent-bridge connect --agent codex_cli --server http://localhost:3030 --cwd "$PWD"
```

Enter the code in [AI connections](http://localhost:3030/settings/ai). Review each requested task and the result in your terminal. The [bridge](../packages/agent-bridge/README.md) connects outbound. You can also use `claude_code` or `antigravity`, select a local model or configure provider routing. Use HTTPS for a remote workspace.

## Bring your own signals

Upload a CSV, Markdown file or transcript in **Data sources**. You can also paste feedback. For a continuous feed, create an ingestion key in **Settings** and use the [TypeScript SDK](../packages/sdk), [Python SDK](../packages/sdk-python) or [OpenProductSignal schema](../packages/sdk/schemas/open-product-signal.v1.schema.json). See [the live API description](http://localhost:3000/v1/openapi.json), [MCP setup](../packages/mcp-server) and the [extension templates](../templates).

## Keep exploring

[Run a development checkout](../README.md#develop-locally) · [Contribute](../CONTRIBUTING.md) · [Operations](../infra/README.md) · [Security](../SECURITY.md)
