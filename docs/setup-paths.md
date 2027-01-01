# Set up ProdSpan

Open **Product setup** in the account menu or visit `/get-started` on your ProdSpan server. A new workspace shows the choices on first launch. [ProdSpan Desktop](../desktop/README.md) starts with a personal workspace on your computer that connects directly to your own local AI CLI (Antigravity, Claude Code, Codex CLI, Gemini CLI or Cursor), an API key or a local Ollama server. **File → Connect to a Team** opens the shared workspace that you use in a browser. The steps below cover team setup.

Owners and product leads can configure these paths. Engineers can import reports and set up tracking with an authorized key. Viewers can explore existing data. Use a private, authenticated server for customer data and credentials. Sample workspaces contain fictional activity.

## I have an idea

1. Select **Describe my idea**. Name the problem, the buyer and the workaround they use today.
2. In **Reports**, add independent examples by hand, upload supported records or look for public reports. Review each source and excerpt before adding it. You can save a draft and return to this step.
3. Fill in your economic assumptions. Select **Save review** and inspect the audit. Follow the specific findings to revise a rejected idea.
4. When the evidence supports the idea, select **Promote to bet** in the shortlisted review. Confirm **Create bet and plan** to prepare a draft launch.

No repository, AI provider or application telemetry is required. Public search depends on the services enabled on your server.

## I’m building a product

1. Choose the product surface you want to improve. For a video editor, the first successful export is a useful place to start.
2. Choose **Connect GitHub** to link a repository. Enter the repository as `owner/name`, select a surface and follow the delivery steps. Use a signed webhook for release events. A GitHub ping only tests connectivity. Send an issue or release event to verify delivery. Select **Do this later** to keep planning without a repository.
3. In **Draft a launch plan**, select an existing bet or create one. Choose a success measure, checkpoint and target. Save the draft bet before reviewing the launch channel, budget and timeline.
4. Create a campaign. Use its unique `utm_campaign` value on campaign links. Plan and campaign creation do not publish posts or buy ads.
5. Verify an event using the instructions below. Review **Launch → Readiness** before shipping.

## I already have customers

1. Pick the surface that the signals describe. The checklist follows the selected surface. A connector configured for a specific surface only counts there.
2. Connect PostHog or send a direct event using the tracking guide.
3. If you use Stripe, choose the account and mode that match your events. Configure a restricted polling token or use the webhook URL and save the endpoint’s signing secret. Check delivery status.
4. Connect Intercom, Zendesk, Slack or Linear. Alternatively, choose **Import feedback** and paste a report or upload a CSV. Check the import receipt for accepted and rejected rows.
5. Inspect the last 30 days of signals. Select a report to inspect its source. Open Overview for health trends as more data arrives.

A completed sync can return zero matching records. A webhook receipt confirms that ProdSpan accepted a new event. Check **Signals** to see the processed result. If an accepted import never appears, check the worker and review failed imports under **Data sources**.

## Verify an event

1. Open **Data sources → Set up event tracking** and choose the surface. A link from a campaign can preselect both the surface and the campaign.
2. Use **Open API keys**. Choose **Create key**, keep the Ingestion type, confirm the allowed surface and the `ingest:write` scope, then save. Store the key in your server environment as `PRODSPAN_INGEST_KEY`. ProdSpan displays it once.
3. Select **Return to tracking** and **I have a key**. Choose a feature-use event or an acquisition stage. The guide generates a cURL request and, on HTTPS or loopback, a Node SDK example. Run one example on a trusted server with access to ProdSpan. Acquisition examples also require a pseudonymous user hash.
4. Select **Verify event**. The guide looks for the event ID, surface and event type. For campaign events it also checks the selected funnel stage and campaign. Keep the same ID for a retry. Use a fresh ID for a new event.

## Other integrations

Expand **More integrations** to choose another source, an AI model or a coding agent. The [connector guide](../packages/connectors/README.md) covers supported event types and authentication.

- **Ask expert** can use a local AI CLI on Desktop (Antigravity, Claude Code, Codex CLI, Gemini CLI or Cursor), a local OpenAI-compatible server such as Ollama, or a cloud API key. Select a provider, test the connection, then configure any custom routing if needed. A workspace owner must configure cloud credentials. If a hosted model has no price configured, ask the server operator to check `PRODSPAN_MODEL_PRICES`.
- **Coding agents** pair with a device code. Run the generated command on the machine with the repository. Enter the code, confirm the selected agent, wait for its heartbeat and review each handoff. The [agent bridge guide](../packages/agent-bridge/README.md) covers installation and transport.

## Pause, resume or switch paths

**Finish later** leaves a reminder on Overview. **Continue setup** returns to the checklist. **Do this later** postpones an optional connection and keeps it separate from the completed count. Expand a saved step and select **Restore step** to bring it back. **Change path** preserves saved work. **Hide setup from toolbar** removes the reminder. Reopen **Product setup** from the account menu whenever you need it.

The active path, selected surface, deferred steps and unfinished Idea Radar reviews are stored on this device for this user and workspace. Unsubmitted launch text, dates and amounts stay in the current tab. Saved reviews, bets, campaigns, connector receipts and events live on the server. A new device can read the shared records after you select a path.

## Upgrade a self-hosted server

Deploy the web app, API and worker from the same checkout. Use your usual migration process, including [0005_connector_delivery.sql](../packages/db/migrations/postgres/0005_connector_delivery.sql), before starting the updated services. The read-only `GET /v1/onboarding` endpoint uses the signed-in workspace session. The checklist treats unavailable event history separately from an empty history.
