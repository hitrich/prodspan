# From an idea to a launch

Open **Growth** in the workspace sidebar. Product leads and owners can save reports, experiments and campaigns. A reviewer can inspect the evidence before committing to work. In a read-only demo, use the existing examples.

## Evaluate an opportunity

Open **Idea Radar** with `g i`. Hover over an idea or focus its title with Tab to preview a report. On a phone, step through the preview with the arrow buttons. Select **Ceiling** to examine the opportunity’s potential or **Reach** to see how readily the team can reach buyers. Neither score predicts revenue.

Open an idea or select **View recommendation** to read its reports. **Strategy** shows the buyer, budget, competitive advantage and market estimates. **Checks** explains which requirements it meets.

![Idea Radar and the original evidence for a shortlisted idea](assets/radar.png)

Select **Review idea**. Describe the buyer's problem, the change that makes a solution feasible and its date. Add reports one by one or review the results of a search or file import. These are the available source types.

| Source | Input | What qualifies |
| --- | --- | --- |
| GitHub issues | Public search terms or a repository qualifier | Old unresolved issues with at least 50 reactions or 25 comments about workarounds |
| Community discussions | A Hacker News topic, an optional authorized Reddit search or a JSON post export | Specific buyer complaints backed by engagement |
| Pricing changes | The workspace's tracked competitors | Major price increases, new restrictions or packaging changes |
| App Store reviews | Numeric app ID | Detailed one- and two-star reviews of established apps |
| Job listings | Public Lever board name | Repeated manual work in a paid role |
| Platform releases | GitHub owner and repository | Platform changes that could make a new solution viable |
| Manual report | Public HTTPS source, observation date and exact quote | A distinct report the reviewer can trace to its origin |

A public search sends the query to the selected provider. Pricing changes come from the workspace. Use public terms. The server caches eligible results and stores redacted excerpts. Verify both the underlying problem and the date directly with the source. The filters cannot establish the truth of a claim. The Acme demo uses explicitly fictional reports.

CSV and JSON imports accept up to 100 rows. Include `sourceUrl` and `text`. Supply `observedAt` as a date or an ISO timestamp. You can also import an authorized Reddit JSON post listing. Only public posts with a date, score and public thread ID are considered. Author names are omitted. File-based evidence remains labeled as imported.

For optional Reddit search, mount a read-only file containing a current authorized OAuth access token in the API container. Set `PRODSPAN_REDDIT_TOKEN_FILE` to its path, `PRODSPAN_REDDIT_WORKSPACE_ID` to the permitted workspace UUID and `PRODSPAN_REDDIT_USER_AGENT` to your application's identifier. Rotate the token file through your credential manager. The API reads it when it contacts the provider. Leave these variables unset to use Hacker News and file imports only. Do not add credentials to a public demo.

The shortlist requires at least five independent reports across at least two domains. Repeated quotes and reports from the same canonical origin count once. The median age must be at most 180 days. Explain the advantage, barrier, budget and dated change, then enter the market assumptions. A penalty of 40 or more or a missing mandatory condition sends the review to **Needs revision**. Revise an idea to submit a new review. **Promote to bet** creates a draft bet and its launch plan in one transaction. The original review moves to **Promoted**.

## Test a change in direction

Open **Pivot Studio** with `g p`. Add or select a product surface. Inspect the source of each reading, including any manual entries. Missing denominators stay unknown. Compare the overall return rate with repeat use in specific cohorts.

Select a percentage to see it on the grid. In **New analysis**, expand **Measured by ProdSpan** to check what the app already knows. The preview updates as you enter missing figures. Leave unknown values blank. Entering zero records a measurement.

![Pivot Studio showing a retained cohort, three paths and an active experiment](assets/pivot.png)

The analysis distinguishes weak customer value, onboarding friction, margin pressure, limited distribution and competitive pressure. Strong three-month retention in a small cohort can be a reason to look for more customers like those who stayed. Insufficient evidence calls for more measurements.

Compare the three options for changing the buyer, narrowing the workflow or changing the price or distribution channel. Check the pass and stop criteria before **Start 14-day test**. Record observations with **Log results**. Review the decision at the end. Acting early requires an explicit human exception. A new bet stays in draft for review.

## Run a launch

Open **Launch** with `g l`. Choose a shortlisted idea, analysis or strategic bet. The effort split is a planning estimate. For instance, the initial consumer split is 20% product and 80% distribution. The developer tools default is 65% and 35%. Market saturation and shareability can change the estimate. The two shares always total 100%.

![The Launch funnel highlights the drop from signup to activation alongside the campaign comparison](assets/launch.png)

Select a funnel stage to see its count and how it compares with the preceding step. The funnel uses a logarithmic scale so small stages remain visible. Read exact values from the labels. A break in the funnel indicates missing measurements.

Sorting campaigns changes the metric shown by the comparison bars. Use **Show all metrics** beside the sort controls to inspect every figure while keeping the current filters. In **Clip studio**, use **Rank by** to compare opening hooks, then open a hook for its script and results.

- **Channels** compares clips and creators, paid acquisition, referrals, developer relations, founder updates, organic search and enterprise outreach. Read the six funnel stages from impressions through purchases. Open a campaign for the plan, economics and tracking details. When signups fail to activate, investigate the first abandoned step before increasing spend.
- **Clip studio** compares six opening approaches. Drag across the daily chart or use the arrow keys and Enter to narrow the dates. Use **Model costs** for scenarios and **Check a bounty** for an individual clip. The review considers reach, likes, geographic mix, suspicious activity, warm-up, disclosure and cleared rights. Estimates use the entered rates, caps and budget. ProdSpan does not pay creators, post content or change external ad budgets.
- **Readiness** tracks billing and tax, privacy and disclosures, lifecycle email, support, community and creator payouts. Select **Only blockers** to see what prevents a launch status change.
- **Timeline** covers the 30 days before and after the launch date. Open a milestone to review the deliverable and acceptance criteria.

Connect [attribution events](../packages/connectors/README.md#record-distribution-and-acquisition) using a campaign's tracking code. Use the [TypeScript](../packages/sdk) or [Python](../packages/sdk-python) client with an ingestion key. Check the weekly [briefing](http://localhost:3000/briefing?cadence=weekly) for the launch section. The daily report retains its four product sections.

## Review an agent plan

The **Launch strategy** lens can draft a question from the current page. Check the attached launch or analysis in **Expert context** before sending. **Review agent plan** lets you inspect the proposed engineering changes without sending them. To dispatch, [pair a local agent](../packages/agent-bridge), choose it and confirm the plan. The handoff uses a human review step. [MCP clients](../packages/mcp-server) can read shortlisted opportunities and launch plans or propose changes to the inbox. The reviewer can reject, approve or reverse a supported change.

For a checkout that predates these screens, back up the stores, apply the [migrations](verification.md) and restart the API, web app and worker. Use the demo reset only on a disposable Acme workspace.
