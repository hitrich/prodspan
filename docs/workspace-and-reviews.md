# Workspaces and decision reviews

Run `pnpm db:migrate` before starting the updated API and worker. The upgrade extends the existing PostgreSQL and ClickHouse databases. The first new migrations are numbered 0006 because this repository already has migrations through 0005. Back up an existing deployment before applying them. A new workspace starts in **Core pulse**.

## Choose what to show

| Sidebar selection | Workspace links | Playbook |
| --- | --- | --- |
| Core pulse | Overview, Signals, AI Inbox, Briefing | Build combines product, engineering and research. Grow covers distribution. |
| Growth strategy | Adds Surfaces, Strategy & Bets, Competitors and Check Rules | Four separate roles |
| Full lifecycle | Adds Idea Radar, Pivot Studio, Launch and AI connections | Four separate roles |

Owners set the default for the workspace. Other members can change their view for the current browser session. A link or command opens any authorized destination. **Show in navigation** expands the rail to include that page. On phones, open the navigation drawer to find this action under the current page. Settings and Data sources remain available separately. Use ⌘K or Ctrl+K to find a page without changing the rail.

On **Overview**, select a metric to see its full trend. Move across the chart or use the arrow keys to inspect the same point in time across metrics. On a product surface, **Open issues** sorts issues by recent activity, **Friction** shows the matching reports, and **At risk** ranks issues by annual revenue exposure.

## Ask what to do next

Open **Ask expert** on the page you’re working on. The question and current selection determine which controls appear. Saved answers use the same controls as new answers.

- Ask why an export is stuck. Switch from **Impact** to **Customer report** to read a matching comment when one is available. Preview the next playbook step with the arrows. **View playbook** opens the full plan where you can mark steps complete.
- On **Strategic bets**, ask how long the first bet will take. Switch between **Typical** and **Conservative** to see the extra working days in the simulation. The saved delivery plan stays unchanged.
- Ask which idea to pursue in **Idea Radar**. Check the buyer’s current workaround and spend, then choose **Test with a buyer**. Select **Paid help**, **Manual fix** or **No fix** to tailor the three questions before copying them.
- Ask where people drop off in **Launch**. If activation is the problem, move the target to see how many more people would need to reach their first success at the current signup volume. Exploring a target leaves the launch plan unchanged.

Use **View sources** to check the underlying reports. If a recommendation fails a required review, the answer explains why to pause and where to investigate.

## Review an AI trace

1. Open **Signals → AI answers** at `/signals?mode=ai_traces`. Choose a time range, filter to the suite or model you want, and select **Sample for review**. Use the pass³ gap to find inconsistent repeated tasks.
2. Read the linked evidence in the review drawer. Copilot replies linked to a private thread are visible only to its author. Defer a label if there is insufficient evidence. A signal title alone may be insufficient.
3. With focus in **Code trace**, use **P** for pass, **F** for fail, **S** to defer, **1–9** to toggle categories, and **N** to write an observation. Omit identifying details. The note field accepts ordinary typing. Choose the benchmark split before saving. The first reviewer fixes the split for that trace and suite.
4. Use **Calibrate judge** after a second reviewer has independently labeled held-out cases. The first two human labels determine Cohen’s κ. The first human label and the automated grade determine sensitivity and specificity. A trusted result requires κ ≥ 0.60, Youden’s J ≥ 0.20 and at least 80% real traces. The corrected pass rate uses the last 30 days of automated grades and the Rogan–Gladen correction. Missing denominators remain unknown. The synthetic demo cannot qualify.
5. Export the development or held-out labels as JSONL. Exports include notes and trace IDs. Review the file before sharing it. Deferred records are excluded.

For a repeated task with `n` trials and `c` passes, passᵏ is `C(c,k)/C(n,k)`. Pass@k is `1 − C(n−c,k)/C(n,k)`. A task with insufficient trials has no estimate. Send a consistent `task_run_group_id` for comparable attempts. Separate models, prompt versions, features, surfaces and suites remain separate. The burn rule uses the lower of the one-hour and six-hour rates relative to the configured reliability or dollar budget. Sparse tasks do not count as perfect outcomes.

Use the **surface** drawer to set the intelligence tier and dollar values for correct decisions and errors. The calibration view applies these assumptions to observed counts. From an issue, open **Related work** to compare when a link was valid with when it was recorded. The graph traverses up to five hops, eight adjacent links per node and 100 displayed edges. These links record provenance and do not establish statistical causation.

## Review an expert run

**Auto** uses the question and current page to select a lens. Explicit choices and commands take precedence. Select **Review plan** before sending to inspect the steps, limit synthesis, disable proposals or give direction. **Stop** cancels the known checkpoint. A dropped network connection can resume the same run. The [API guide](../packages/ai-expert/README.md) covers replay, budgets and outbound tool locks.

In **AI connections → Charter**, define glossary terms with valid PQL filters. Owners control the extra iron laws for citations, account diversity, automatic application and external handoff. Golden rules and preferences guide the answer. The server enforces the fixed checks. The event log is append-only. A compacted projection retains the original taint flag, and large entries go to the run scratchpad. The threshold uses an estimate of 28% of the context window with a separate input-budget limit.

Ten routing slots are available. Eligible low-cost tasks prefer configured local connections. Without a provider, filtering, calculation and compaction work locally. A configured independent verifier receives only the evidence, charter and draft for high-stakes reviews. Without that connection the local check can detect missing references and unsafe instructions, but it cannot assess all semantic conflicts. Review the evidence before acting.

In **AI Inbox**, choose **Review** to compare the current value with the suggestion and see what approving it changes. In the Cutroom sample, grouping the 92% stalls under render timeouts categorizes the issue. The export failure still needs a fix. Open the issue to read more reports, or use **Edit suggestion** to adjust the category before approving. **Technical details** contains the underlying operations and review history.

A veto blocks approval. Revised high-stakes decisions need a fresh proposal. A group can include two to seventeen linked changes. Each still needs review. **Undo linked changes** reverses applied changes in reverse order and rejects pending steps in one transaction. If a newer human edit conflicts, no reversal is committed.

**Skills & monitors** shows six checks for cache reuse, overdue bet outcomes, competitor changes, repeated circuit trips, silent bridges and judge drift. They use the existing worker and Valkey. The checks make no model calls. The reservation ceiling is $2.50 per workspace per UTC day for watchdog work. It does not cap interactive model spend.

## Evaluate a skill revision

The worker mines recent human corrections daily. An owner can also choose **Find revisions**. A batch needs 5–15 distinct edits, rejections or reversals for the same skill during the last 14 days. Candidates use the changed fields. Customer text cannot become a new instruction through an Inbox edit.

1. Copy the evaluation details of each pending revision for the skill. One run ID selects the generation that shares those training records. The compiler assembles two or three alternatives from a fixed vocabulary of corrective instructions. It never edits the core safety rules.
2. Collect paired baseline and candidate ratings from three distinct calibrated judges. Each judge must score every non-deferred held-out trace in the suite exactly once. The operator runs `pnpm skills:evaluate <workspace> <run> <panel.json>`. A dash in place of the file reads JSON from standard input.
3. The file is a JSON array with one panel per candidate in the generation. Each panel contains an `eval_suite_id`, the copied `candidate_sha256`, and a `judges` array. Use the same three judges for every candidate. Each judge has a `judge_id` matching a stored calibration and a `ratings` array of objects such as `{"trace_id":"example","baseline":false,"candidate":true}`.
4. The gate requires 54/54 deterministic checks, three trusted calibrations, at least 80% real examples, no majority-pass regressions and at least 15 percentage points of improvement by majority vote. The CLI is a trusted operator boundary. It does not authenticate externally supplied ratings.
5. Only the highest-scoring eligible candidate reaches **AI Inbox**. The shorter revision wins a tie. An owner can inspect the revision and approve or reject it. Approval adds workspace instructions to the pinned skill. Rollback withdraws the revision. Files in the base skill pack remain unchanged.

### Run paired comparisons on local models

Instead of importing ratings, run `pnpm skills:evaluate <workspace> <run> <cases.json> --local`. The input has `eval_suite_id` and a `cases` array. Provide one case per held-out trace with `trace_id`, a redacted `question`, an array of `evidence` strings and a `rubric`. The labels export provides the trace IDs. Prepare the evidence separately to control what the models receive.

This optional mode uses the first keyless local connection on the `deep_product_strategy` route and the first three keyless local connections on `independent_verifier`. Set `AI_LOCAL_ENDPOINT_ALLOWLIST` as described in the [provider guide](../packages/ai-expert/README.md). All four need distinct model IDs and the three judges need trusted calibrations for the same suite. The tool replays the baseline once per case, alternates which answer each judge sees first, and scores the variants without including the author’s instructions in the judge context. It uses no hosted fallback. With two variants, budget for nine requests per case.

Add `--reflect` after `--local` to try a third revision when there are fewer than three. This uses the first keyless local model on `entailment_and_routing` to propose a single additional check from the skill and the structure of 5–15 corrections. The model receives field names, operation types, value types, lengths and outcomes. It does not receive the patch values. The server restricts the format and size of the new instruction. It must pass the same gate as the built-in alternatives. Review the wording before approving it.

## Compare product decisions

- On a **bet**, open **Value of a discovery test** and compare up to three options. Replace example probabilities and costs. A test that cannot change the decision has zero information value. Test spend and delay reduce net value.
- In **Pivot Studio**, record the three RITE rounds as the experiment progresses. The evidence comes from your tests.
- In **Launch**, the next-week channel and hook allocations use Beta–Bernoulli sampling from observed trials. They are suggestions. They do not move money.
- Ask the expert about gross margin, then open **12m FinOps & PTU**. Enter your contract limits and unit prices. The projection uses logistic adoption and 22 workdays each month. Compare volume, peak limits, unit counts, annual cost and the first month when reserved capacity is cheaper.
