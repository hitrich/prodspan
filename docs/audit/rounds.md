# ProdSpan interface review

This review covers the web workspace, desktop setup and the new [growth workflows](../growth.md). It follows individual screens through populated, empty, filtered and recoverable error states. The [measurements](rounds.json) record what was rendered and what was exercised. A control observation means a single rendered element at one width. The counts include repeated controls and disabled controls. They do not imply that someone clicked every possible combination.

## What changed

The first screen a user sees depends on what the workspace contains. A first-time user can choose a helper and appearance, inspect an editable example, connect a source or start with an idea. A team with data can trace a customer report back to a release. A team with repeat use and little new traffic can inspect the retained cohort in Pivot Studio and plan distribution. These paths share workspace selection, focus handling, shortcut help and explicit review before high-impact actions.

### Navigation and input

| Priority | Location | What went wrong | Change and check |
| --- | --- | --- | --- |
| HIGH | `packages/chrome-ui/src/layers.tsx:278`, `:321`, `:351` | A filtered command could remain selected outside the visible list. A stationary pointer could also undo keyboard selection. | Keep the selected item in view. Reset list position after filtering. Pointer movement selects a row. Check the first and last options, a query with no results and opening the guide. |
| HIGH | `apps/web/src/workspace.tsx:494`, `:691`, `:898` | Opening a short navigation drawer could hide the current page. Dismissing a menu could strand keyboard focus. | Scroll the active destination into view. Support Escape, arrows, Home and End and return focus to the trigger. Verify all three growth shortcuts at 320 × 568. |
| HIGH | `apps/web/src/product/inbox.tsx:400` | A shared proposal button announced a field name that omitted its visible tier and summary. Voice commands could miss it on Overview, the issue, Strategy, Bets and AI inbox. | Derive its name from the rendered change and expose the detailed before and after values as its description. Recheck every affected page in both themes. |
| MEDIUM | `apps/web/src/workspace-tools.tsx:49`, `:178`, `:197` | Shortcut help was hard to browse. Shared links could bring back unwanted pins from a nested return location. | Group and filter shortcuts. Show the platform's modifier keys. Allow letter shortcuts to be disabled. Preview the URL, choose relative or fixed UTC dates and exclude pinned filters and expert context. |
| MEDIUM | `apps/web/src/workspace.tsx:212`, `apps/web/src/app/interactions.css:344` | Switching between signup and sign-in could retain a revealed password. Inconsistent touch feedback made it difficult to judge an action. | Conceal the field on mode changes. Use a short press response on enabled controls. Skip the effect for disabled or static controls and reduced motion. |

### Growth and onboarding

| Priority | Location | What went wrong | Change and check |
| --- | --- | --- | --- |
| HIGH | `apps/web/src/product/launch.css:572`, `:718`, `:783` | A fixed table row height caused campaign metrics to overlap at tablet width. The page itself had no horizontal overflow, so the original width check missed it. | Let stacked rows grow with the labels. Inspect the campaign and hook tables below the fold. Check the bottom edge of cells against the next row at four widths. |
| HIGH | `apps/web/src/product/pivot.tsx:364` | Three path controls omitted their visible wording from the accessible name. | Begin with “Pass and stop criteria” and append the path. Verify the labels with axe and scope each score check to its own article. |
| MEDIUM | `apps/web/src/product/radar.tsx:229`, `:478`, `apps/web/src/product/radar-editor.tsx:189` | The phone search hint was clipped. The revision action wrapped away from its related controls. A partially entered report could be lost. | Shorten the search prompt, keep actions together and require adding or clearing a draft before advancing. Inspect five imported citations before promotion. |
| MEDIUM | `apps/web/src/product/launch.tsx:194`, `apps/web/src/product/launch-clips.tsx:125` | Funnel percentages lacked a clear denominator. Missing clip activity could look like a measured zero. | Show the preceding stage, include paywall visits, mark absent readings and offer a seven- or 30-day chart. Keyboard and pointer users can inspect dates and reset a zoom. |
| MEDIUM | `apps/web/src/onboarding.tsx:292`, `apps/web/src/product/launch-controls.tsx:323`, `apps/web/src/product/radar.tsx:343` | A new workspace can have no signals, surfaces, bets or launch targets. A blank table would give little direction. | Route an empty launch into bets or idea review. Verify the complete route in an isolated account, including CSV selection, evidence review, creating a draft bet and reopening the plan on a phone. |
| MEDIUM | `desktop/renderer/setup.js:109`, `:132`, `desktop/src/main.cjs:309` | Pasting a full workspace path was hard to recover from. Copying the local startup command required manual selection. | Offer the server origin for review and a narrowly scoped copy action with a keyboard fallback. Exercise setup, switching, offline recovery and workspace navigation in Electron. |

### Screen-level findings

- [Overview and Surfaces](rounds-overview.md) covers chart reading, axis labels, gestures, comparison, table sorting and transitions.
- [Signals and issue evidence](rounds-investigation.md) covers filters, PQL, time ranges, triage, drill-down, the waterfall and keyboard recovery.
- [Planning](rounds-planning.md) covers the strategy canvas and outline, bets, competitors, rules, alerts and briefings.
- [Expert and connections](rounds-expert.md) covers the helper picker, lens menu, commands, drafts, routing, autonomy, inbox and confirmation flows.
- [Settings and first use](rounds-settings.md) covers the guide, imports, source connectors, credentials, account controls and empty pages.

## Review rounds

| Pass | Captures | Controls observed | Purpose |
| --- | ---: | ---: | --- |
| First inspection | 82 | 4,149 | Establish reading order, focus, touch targets, overflow and transitions. |
| Revised workspace | 82 | 4,478 | Revisit changes made by the five reviewers on a single test server. |
| Dialog and recovery pass | 94 | 4,214 | Restrict control counts to the active modal. Include invalid routes, the expanded key dialog and new-rule form. |
| Growth pages | 36 | 1,248 | Inspect the three new destinations, rejection audit, evidence drawer, four launch tabs and briefing. |
| Growth follow-up | 44 | 1,558 | Add below-the-fold table inspections and check the tablet fix. |
| Release workspace | 106 | 4,764 | Repeat the full route and workspace control inventory with Growth enabled. |
| Release growth details | 44 | 1,558 | Repeat the growth inspection on the release build. |

The inventories used 1440 × 900, 768 × 1024, 390 × 844 and 320 × 640. The last three use simulated touch. The command palette, account menu, workspace switcher, navigation, shortcuts, guide, missing page and share dialog are additional states. [The inspection script](../../scripts/audit-workspace.mjs) records labels, bounds, disabled state, overflow, possible obstructions, overlap and page or API errors. The separate browser suites exercise behavior. Each account test uses a disposable private signup endpoint. The test harness respects the existing sign-in rate window.

## Release checks

Across three account configurations and the screenshot suite, **all 207 distinct Playwright cases passed**. The test inventory was matched by filename, case and source location to avoid counting a repeated case twice. The populated workspace run passed 123, the write-enabled run passed 38, six ran on the signup instance and 64 checked rendering, timing and accessibility. The first three runs overlap. The write tests verified the new fifth weekly briefing section, evidence exports, campaign creation, conflicting changes, a streamed launch plan, rejection review and duplicate promotion protection.

The 64 visual comparisons cover 16 pages at 1440 and 1024 px in Ink and Satin. None reported a page or network error, horizontal document overflow or serious or critical axe violation. The highest observed layout shift was 0.0047521 against a 0.01 limit. The slowest measured command interaction was 136 ms against a 200 ms limit. The first comparison pass caught the proposal naming issue at 16 combinations of page, theme and width. The corrected build passed against the same images and thresholds.

Production build, lint and TypeScript passed. The test server ran 331 regular Vitest cases, 46 database and service integration cases, 42 deterministic expert cases, nine bridge contract checks and two Python client checks. The regular Vitest count excludes opt-in cases. Some focused suites also exercise code in the regular run. The theme checks cover 451 distinct properties and 68 foreground and background contrast combinations. Nine desktop tests and Electron smoke checks covered setup, connectivity and the remote workspace.

Chromium averaged 60 fps with no recorded long frame in the six motion exercises. The p95 frame interval was at most 16.8 ms while moving over the guide and helpers, scrubbing the chart, scrolling Signals, dragging a rule threshold and panning Strategy. In the expert toggle replay at one-tenth speed, the enabled press reached 0.96 scale and both icons crossed over during a 300 ms transition. Reduced motion applied the end state immediately with no press scale.

The performance results are lab measurements. Keyboard event timing measures opening and closing Commands in Chromium. A screen recording or screenshot alone cannot measure interaction latency. The checks do not establish field INP on other hardware.

### Growth data and safety

- PostgreSQL verification found 42 tables and 41 forced tenant policies. The two stores verified scoped erasure, and the write tests covered concurrent edits and duplicate promotion. A real MCP proposal stayed pending until an authorized human session accepted it. Rollback restored the prior value.
- The sample data contained 120,000 product signals and 2,142 distribution events. The seven-day GTM-1 funnel measured **21.24 ms p95** over 30 warm queries against a 60 ms limit. The idea gate measured **0.099 ms p95 for five citations** and **1.79 ms for 100** over 2,000 timed calls each against a 15 ms limit.
- The default and crawler configurations keep their existing service counts. Compose limits remain 4,288 MiB and 5,184 MiB. These are configured caps. The review did not measure peak memory on every device.
- The release dry run verified OpenAPI references for 147 paths and 203 operations, both JavaScript entry points, the Python wheel and the agent bridge CLI in a separate consumer.

## Reading the screens

I kept the existing True-black flat direction, seed `2060987058`, with no redraw. Ink and Satin use Inter with tabular figures and JetBrains Mono for technical values. The chrome helpers identify the current expert. The blue and amber effort bar lets someone follow the same product and distribution decision from a report to an experiment to a campaign.

| Screen | First question | What carries the answer |
| --- | --- | --- |
| Sign in | Which server am I entering? | The ProdSpan identity, local server explanation and two credential fields share one column. The helper moves above the form on a phone. |
| [Overview](../assets/overview.png) | Which metric changed and which area needs attention? | The selected reading leads into a coral line with a dashed comparison and matching legend. Health scores and the issue queue follow. |
| [Idea Radar](../assets/radar.png) | Which problem has independent reports? | Report and domain counts sit beside the two scores. The selected quote and original evidence are within reach. |
| [Pivot Studio](../assets/pivot.png) | Are people leaving or are too few arriving? | A diagnosis sits above its inputs and recommended action. A 14-day test tracks the result against explicit thresholds. |
| [Launch](../assets/launch.png) | Where are buyers dropping out? | The weakest stage and target lead into the full funnel. The campaign table, clip operations, readiness and timeline share a launch selection. |

The phone layout folds navigation into a drawer, changes wide rows into labelled stacks and keeps primary actions visible. At tablet width the campaign table was the weak point in the first review. Variable row height removed the collisions. In the final captures, tracks, legends and cards use the available column width. Local scrolling lets users reach a long navigation list. Clipped illustration edges stay inside the guide. The release inventory covered **150 captures and 6,322 control observations** with no detected row overlap or page or API error.

For the captured example, 10,006 weekly users compared with 8,486 gives a 17.9% increase. The launch shows 19 activations from 206 signups, or 9.2%. Ten paywall visits from 19 activations is 52.6% and nine purchases from ten visits is 90%. The 40% product and 60% distribution shares add to 100%. Missing evaluations use a dash. Numeric zero remains a reading. Counts for open proposals and issues refer to actionable queues.

The design-taste source check returned 109 suggestions and zero failures. These include focus and overlay styling, fixed-width identifiers, date formatting and missing-value marks. The rendered checks passed at 1440, 768 and 390 px. All three Growth pages had zero warnings. Two choices warrant review.

| Priority | Location | Finding and decision |
| --- | --- | --- |
| LOW | `apps/web/src/core/overview.css:190`, `:237`, `:261` | The inspector counted 51% of Overview text below 13 px. Short axis labels, release identifiers and secondary readings stay compact to keep each value with its unit and comparison. The larger readings and accessible chart table provide alternate ways to inspect the numbers. |
| LOW | `apps/web/src/onboarding.css:378` | The sign-in heading reaches 40 px on desktop. This is a standalone form with a single task. The heading balances the illustration and scales down to 30 px on a phone. |

The rendered check allowed `placeholder-data` for the synthetic [Acme workspace](../../seeds/acme-ai-saas). The demo customer names, release history, activity, revenue, reviews, attribution and test results come from the seed. Use a separate workspace and connect real sources before making decisions. See [verification steps](../verification.md) for the test setup.

## Limits and recommendation

**Not verified** on physical Windows or Intel Mac hardware, native screen readers, all combinations of permissions and provider failures, or every animation at one-tenth speed. Hardware testing on this Mac covered Apple silicon. The Mac builds use ad hoc signing and have not been notarized. The Windows build is unsigned. The preview uses synthetic data. No real campaign spend, creator payment, public post, paid model request, live third-party account connection or external agent dispatch was made. The integration tests used local connections and disposable records. The recommendations and bounty estimates require human review.

**Approve** for the reviewed web workflows and the tested desktop setup.
