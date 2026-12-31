# ProdSpan interface verification

This follow-up to the [19-spec audit](README.md) uses the production web build against a synthetic Acme workspace. It covers the screens in the [browser suite](../../tests/e2e) and the [motion measurements](../../scripts/benchmark-motion.mjs). [Per-screen data](interface.json) includes both motion runs.

For the subsequent changes to menus, forms, mobile controls and the ten AI helpers, see the [controls and character review](controls.md). The measurements below describe the earlier interface build.

## What changed

| Area | Interaction to try |
| --- | --- |
| Workspace | Use the top bar to switch between ChromeUI Ink and Satin. A new profile starts in Ink. A saved theme takes precedence. Open the command palette or use the grouped rail. |
| Overview | Scrub one chart or use the arrow keys to compare all five metrics at the same observation. Escape clears the cursor. Each canvas caches its plot at device resolution and redraws the pointer once per animation frame. |
| Product surfaces | Compare two surfaces, inspect a health dial, open the combined signal set or follow a firing count. The rules catalog keeps the selected surface and state across reloads. A narrow table changes to labeled rows. |
| Signals | Brush the histogram and undo with Z. Resize and filter cells, page through raw data and review proposals beside the issue. Only visible rows and overscan are mounted. Unchanged rows reuse their cells during scrolling. |
| Evidence | Follow a release, inspect latency or customer reports and open the playbook. An inspection from the comparison closes that dialog first. |
| Strategy and bets | Pan, switch tree orientation or open the keyboard outline. Inspect dependencies, risks, forecast ranges and reported outcomes. All 22 seeded nodes remained mounted across four orientation switches with normal and reduced motion. |
| Competitors and rules | Compare tracked changes. Drag the rule threshold to replay the observed series in a worker. In the demo, checkout conversion uses the SSO step where the fixture records those events. Regular workspaces retain the checkout surface template. |
| Expert, inbox and briefing | Inspect tool activity and citations, review proposed changes, reopen a conversation and view the supporting metrics for a briefing. |
| Setup | Choose an agent or provider, import a source and review workspace display preferences. |

## Production checks

All 14 build tasks passed, along with TypeScript and Biome. Across the default, service and browser-renderer runs, 309 distinct Vitest cases passed, including 41 integration cases and the optional rendering case. All 36 deterministic Expert evaluations passed.

The browser checks cover 13 routes at 1,024 × 768 and 1,440 × 900 in both themes. The final figures combine the full 52-image pass and the subsequent 12 comparisons of Overview, Signals and Check Rules after reserving space for the incident chart and adding a solid fallback to the workspace logo. Chromium recorded no page errors, failed requests, horizontal page overflow or serious or critical axe findings. The largest measured layout shift was **0.000494** against a limit of 0.01. The longest command-palette interaction was **136 ms** against 200 ms.

The separate runs covered 17 navigation and investigation tests, seven controls tests, nine write tests on disposable data and one isolated account test. The account flow created a workspace, persisted settings and a surface, signed out and signed in. The local Expert stream test observed zero unexpected shift during one exchange, two persisted messages and one send across reload. It did not simulate long network stalls.

### Regressions found in the browser

- On the 1,024 px tablet, the revenue column initially required horizontal scrolling. The table now responds to available container width. The 10-width check from 320 to 1,250 px found no clipping. A selection in the comparison previously left the evidence drawer behind a modal. The browser test now checks the resulting drawer and surface.
- At 320 px the compact time picker failed the visible-label check. The visible text now provides its accessible name. A longer description preserves the meaning of the abbreviated range. Small-screen navigation also covers all 13 pages at 320 and 390 px with reduced motion.
- Two 1,024 px comparisons failed when category rankings changed as events crossed the rolling 24-hour cutoff. The visual suite now opens the 90-day signal window, leaving the legend and facets visible with the existing pixel tolerance. Navigation and controls still test the default 24 hours.
- A delayed firing log moved a column in Check Rules by 77 px and produced a shift of 0.008. The chart now reserves its column before counts arrive. A [regression test](../../tests/e2e/controls.spec.ts) delays the real request, then compares column coordinates before and after it completes.
- The solid-background contrast check initially read the dark rail underneath the metallic workspace initial. A fallback matches the darkest silver gradient stop. The two themes passed the rendered text check on all 13 pages and 292 Overview control states per theme. This automated check covers computed colors and does not measure contrast across every pixel of a gradient.

## Motion profile

The browser drove 120 input steps per interaction with normal motion enabled. The first run identified one slow frame while scrolling. After reusing unchanged cells, mean main-thread time per visible scroll update fell from 14.97 to 11.93 ms. The rolling 90-day filter returned 119,982 and 119,977 signals respectively. Both runs kept 35 rows mounted at the final position.

| Interaction | Mean fps | p95 frame interval, ms | Frames over 25 ms | Mean main-thread time per observed update, ms |
| --- | ---: | ---: | ---: | ---: |
| Scrub five linked charts | 60.00 | 16.7 | 0 | 4.73 |
| Scroll the signal grid | 60.00 | 16.7 | 0 | 11.93 |
| Drag a draft rule threshold | 60.00 | 16.7 | 0 | 3.79 |
| Pan the strategy canvas | 60.01 | 16.8 | 0 | 7.17 |

The [benchmark](../../scripts/benchmark-motion.mjs) counts animation frames and samples visible state on each frame. For example, it detects movement of the first mounted row after the initial ten rows of overscan. The CPU column divides Chromium's main-thread task duration by observed changes. The threshold average met the 4 ms objective in both runs. The mean cannot establish a per-frame upper bound or worker execution time. Frame cadence describes browser callbacks and can vary by display, hardware and concurrent load. The [reproduction steps](../verification.md#real-browser) explain how to run the measurements.

## Limits

The browser tests used Linux Chromium. The small screens are emulated viewports. Screen readers, real touch devices, WebKit, Firefox, field percentiles and sustained production traffic need separate verification. The original [HTTP timing](README.md#http-timings) and [ingest latency](README.md#asynchronous-ingestion) misses remain open. The redesign did not change the network path or the [Expert runtime boundaries](expert.md#boundaries-and-remaining-gaps). No external accounts, paid models, public release endpoints or live notification recipients were used.
