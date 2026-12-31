# Planning UI review

A product lead should be able to follow an opportunity into a bet, compare the market evidence, investigate a check and read the weekly results. On a phone, each page should expose its first useful result and the path to the next action.

## Round 1 · Inspect the running workspace

The first pass used the populated Acme demo in Chromium on Ubuntu. The app inspector captured the five landing pages at 1440, 768 and 390 CSS pixels, with only the synthetic-data allowance. A separate Playwright walkthrough added 320 px, touch emulation, reduced motion, alternate views and overlays. Artifacts on the test host are in `/data/prodspan/review-results/rounds-planning`, under `before` and `initial`.

The first inspection flagged the 10 px React Flow credit, zero-size labels in the collapsed navigation and Teardowns 9 px from the edge at 390 px. It also flagged small secondary text across the five pages, plus six left-aligned numeric cells in Bets, eight in Competitors and four in Check rules. At 320 px the Competitors tab strip overflowed by 175 px, the change detail tabs by 71 px and the bet detail tabs by 109 px. Six filters sat ahead of the first comparison. The existing dark, flat hierarchy and ChromeUI controls were retained.

## Round 2 · Correct the interaction and presentation

Locations are relative to `apps/web/src/product/`.

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH | `competitors.tsx:525`, `competitors.tsx:1737`, `rules.tsx:1995` | An exposure of zero looked unavailable. Summary counts could refer to records outside the chosen scope. | Preserve zero, calculate exposure and gap counts within the comparison, and count check states within the active surface and type. | Data integrity. A reader can reconcile a total with the records it opens. |
| HIGH | `canvas.tsx:276`, `canvas.tsx:554` | Canvas actions and their hints could remain active after disabling shortcuts. | Respect the shortcut preference and text composition while retaining arrow navigation. | User control. Typing a letter should not open a node unexpectedly. |
| MEDIUM | `strategy-filters.css:60`, `competitors.tsx:1791`, `bets.tsx:1242` | Last views were outside the phone viewport. | Use four compact competitor tabs and five visible bet and change detail tabs. Keep complete accessible names. | Discoverability. Every view is visible on first entry. |
| MEDIUM | `strategy-data.tsx:41`, `strategy-filters.css:1` | Filter rows hid the most useful part of the comparison and portfolio. | At narrow widths expose a disclosure, active indicator and bet count. Keep controls mounted, with clear actions and URL state intact. | Information hierarchy. A user can scan results and reopen controls without reconstructing the search. |
| MEDIUM | `strategy.tsx:442`, `strategy.tsx:500`, `strategy.css:432`, `canvas.tsx:328` | Narrow graph labels were too small to read. Outline depth and account context were difficult to follow. | Open the outline below 896 px unless the URL selects a view. Indent branches, retain account counts and start the narrow canvas on a readable root. Keep Fit tree and explicit viewport restoration. | Spatial orientation. The first node and its evidence can be read before panning. |
| MEDIUM | `rules.tsx:1873`, `rules.tsx:2077`, `rules.tsx:2529` | The incident chart lacked a scale reference. The drawer rendered raw comparison keys. | Show a daily peak when incidents exist, identify the global log when filtered and use the builder’s comparison labels in the drawer. | Interpretation. A user can judge the height of a bar and read the trigger without decoding an operator. |
| MEDIUM | `briefing.css:96`, `briefing.css:254`, `rules.css:53`, `bets.css:771`, `competitors.css:342` | Long currency targets wrapped unevenly, tablet cadence stretched, and numbers were hard to scan across rows. | Stack targets under readings, size cadence to its options, and align counts, confidence and ratings with their headers. | Comparison. The eye can follow values across the row. |
| LOW | `strategy.css:107`, `competitors.css:353`, `briefing.css:151` | Small credit, browser-default import button and cramped quotation text. | Raise the credit to 11 px, match the file button to the existing controls and use 13 px quotes. | Consistency. Metadata stays subordinate and evidence stays legible. |

## Round 3 · Check the rendered changes

The second walkthrough recorded 125 states across 320, 390, 768 and 1440 px. The captures and element measurements are in `second`. This was an intermediate build. The final incident labels, filter indicator and file button styling came later.

At 320 px the four competitor views and both five-choice detail groups fit. The collapsed comparison showed the first capability and competitor rating before scrolling. Opening the controls exposed all five selects and the revenue checkbox in three rows. The bet list displayed three titles. The strategy canvas opened at 79% with the complete root in view, and the tablet opened on an indented, readable tree. Remaining compact text includes qualifiers, axes, dates and secondary controls. Numeric readings keep explicit units and zero values. Color is accompanied by a label, icon, count or position wherever status affects a decision.

| Area | Walked in the demo | Additional source review |
| --- | --- | --- |
| Strategy | Outline, canvas, node creation dialog and metric controls | Selection, collapse, centering, orientation, overlay, manual move, linking, save failures and read-only actions |
| Bets | Portfolio, filters, new bet, overview, risks, outcomes, specifications, playbook, timeline, forecast popover and ledger | Grouping, sort, pins, proposal controls, transitions, forecasts, verification and document actions |
| Competitors | Matrix, filters, assessment, add competitor, change feed, raw text, sources, monitored URL, teardown and manual clip | Comparison movement, pricing, snapshot splitter, import validation, evidence, permissions and empty comparison recovery |
| Check rules | Catalog, rule inspector, firing log, alert inspector, channels, new channel, rule builder and historical backtest | Threshold sliders, chart navigation, templates, delivery providers, partial history, loading, missing data and error branches |
| Briefing and playbooks | Live report, schedule, generation prompt and the empty decision playbook | Archive, delivery, exports, evidence links, role progress, connected agents, handoff and expert cards including margin inputs |

Biome format and lint passed for the thirteen edited source and test files in a separate Ubuntu directory. Five regression checks in `tests/e2e/critique-planning.spec.ts` cover narrow comparisons, portfolio filters and tab focus, canvas zoom, scoped rule totals and briefing alignment. All five passed in the [combined run](rounds.md).

The serial inspection resolved the earlier rate limiting and captured Bets and the change feed at 768 px and the desktop briefing again.

**Not verified in this pass.** The individual walkthrough did not submit changes, initiate AI generation, send external notifications, perform a real handoff, exercise every permission or error branch, use physical touch hardware or screen readers, or replay animations at 10% speed.

**Approve** for the rendered planning interactions reviewed above.
