# Charts, Expert and the chrome helpers

[Overview](../assets/overview.png) · [Expert lenses](../assets/expert.png) · [Commands](../assets/commands.png) · [Helper gallery](../assets/helpers.png) · [Evidence](../assets/evidence.png) · [Browser measurements](chrome.json)

This review covers the third pass over the interface. The [first layout review](interface.md) and [earlier helper review](controls.md) preserve the measurements from those builds. The [implementation audit](README.md) tracks the broader release and performance gates.

## Design choices

The direction is True-black flat, seed `1433967486`. We redrew the shell once, from No sidebar to Ruled T-frame, to keep the twelve destinations visible on desktop. ProdSpan retains Inter Variable, JetBrains Mono for commands and identifiers, and the Ink and Satin themes. Navigation folds on phones. The compact header uses the ProdSpan mark in place of a duplicate page title.

The signature interaction is a single guide across five synchronized readings. The main plot has room for a scale, date labels, two distinct line styles and the exact values under the pointer. Arrow keys, Home, End and Escape give the same inspection path from the keyboard. On a phone, tap a point to keep its reading visible. The diagonal arrows open the scoped underlying signals. The all-trends control shows all five plots.

Each of the [ten characters](controls.md#choose-a-helper) has 13 rendered orientations. Their WebP strips total 1,203,470 bytes. The [renderer](../../scripts/mascots/render.cpp) shades the bodies and accessories separately. Examples include Orbit’s champagne ring, Forge’s gold helmet, Regent’s amber crown and Volt’s yellow bolt. Highlights move over the colored metal as the character turns. Pausing and reduced motion preserve the selected character and its question. The supplied video served as a visual reference. The source archive contains the renderer and original artwork.

## Questions by screen

| Screen | Main question |
| --- | --- |
| Overview | What changed and which surface needs attention? |
| Surfaces | Which products account for volume and friction? |
| Signals | Which events explain a spike? |
| Issue and evidence | What shipped, who is affected and what supports the diagnosis? |
| Strategy | Which opportunity supports the selected outcome? |
| Bets | Where is effort going and when might each bet land? |
| Competitors | Which differences affect customers? |
| Check rules | What fired and how would another threshold change the result? |
| Briefing | Which decisions and changes belong in the next report? |
| AI connections | Which agents can handle each request? |
| AI inbox | Which proposals require review or reversal? |
| Data sources | What has been imported and which connection needs work? |
| Settings | Which workspace defaults will apply? |
| Product expert | What question should this lens ask about the current evidence? |
| AI helpers | Whose specialty fits this question? |

## Findings and repairs

Paths in the tables are relative to the repository root. Severities describe the original issue.

### Reliable interaction

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH | `apps/web/src/core/overview.css:379`, `packages/ui/src/telemetry.tsx:45` | A sparkline took the default 300 × 150 canvas size. The table overflowed by 124 px at 1,024 px. Missing styles could throw during rasterization. | A 28 px plot shares a column with the total, uses one line and falls back to the text color. | Keep all comparison columns available and the view usable after a partial load. |
| HIGH | `apps/web/src/app/layout.tsx:24`, `apps/web/src/workspace.tsx:327` | A failed startup script could leave a permanent spinner. | An interrupted app stylesheet retries once in place. A native reload link works even before hydration if a script fails. | Recover the intended view after an interrupted download. |
| HIGH | `apps/web/src/core/metric-tray.tsx:164`, `apps/web/src/product/rules.tsx:1751` | Custom accessible names dropped part of the visible change or incident count. | Both buttons take their names from the visible readings and expose separate instructions or comparison context. | Make the spoken and visible choices agree. |

### Reading data

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| MEDIUM | `apps/api/src/overview.ts:295`, `apps/web/src/core/metric-tray.tsx:156`, `apps/web/src/core/trend-chart.tsx:118` | Five small charts competed for attention. Empty observations looked like measurements. | One plot defaults to the selected measure. Empty intervals stay open. Full comparisons remain available. | Make the baseline, time and magnitude readable together. |
| MEDIUM | `apps/web/src/core/histogram.tsx:113`, `apps/web/src/core/evidence.css:701` | Time labels, hover and release positions were hard to reconcile. | Real buckets drive the bars, time labels, keyboard inspection, zoom and event markers. | Follow a change to evidence without guessing the time range. |
| MEDIUM | `apps/web/src/product/rules-series.ts:44`, `apps/web/src/product/bet-readings.tsx:241` | Dense samples obscured variation and delivery uncertainty. | Daily medians have a range and raw view. Delivery forecasts distinguish p50 from p90. | Keep uncertainty visible while allowing exact inspection. |

### Focus and feedback

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| MEDIUM | `apps/web/src/product/copilot-lens.tsx:79`, `apps/web/src/product/copilot.css:137` | Lens titles gave little guidance. A pointer-opened menu could show a clipped focus outline. | Six helpers show their purpose and selection. Keyboard focus sits inside the row. History has an independent filter. | Choose the right analysis without losing a draft. |
| MEDIUM | `apps/web/src/product/copilot.css:512`, `apps/web/src/app/interactions.css:184` | Hover decoration distracted from the command and shortcut. | The active row changes fill, reserves space for the return symbol and previews the exact insertion and its lens above the list. The global command menu uses the same restrained highlight. | Preserve the pointer target and reading position. |
| MEDIUM | `apps/web/src/product/copilot.tsx:1107`, `apps/web/src/workspace.tsx:1028` | The starting state lacked a clear next action. | Context, a lens-specific question, shortcuts, thread history and a persistent composer share one panel. Drafting and sending are separate actions. | Make the destination and effect of a click visible. |
| LOW | `apps/web/src/app/interactions.css:25`, `apps/web/src/workspace.tsx:298` | Menu elevation, button behavior and theme changes differed across screens. | Shared opaque menus, compact keyboard hints and local hover and press states use the existing ChromeUI controls. | Keep responsive feedback consistent and avoid flashing the whole page. |
| LOW | `scripts/mascots/render.cpp:162`, `apps/web/src/helpers/companions.tsx:157` | The characters shared one chrome finish. | Ten distinct finishes, silhouettes and named specialties appear in the picker and Expert. | Identify a helper even with motion paused. |

## Visual review

1. **Hierarchy.** The five values and selected trend lead Overview. The expert’s lead question comes first in an empty conversation. When the command menu opens, its preview replaces the starter question.
2. **Alignment.** The readings, plot and surface row share edges. At tablet width the third surface spans both columns. At narrow widths the surface table becomes labeled rows. No page exceeded its viewport during the final checks.
3. **Color and type.** Inter is visible from the first screen. The warm red-orange line shows current activity and a neutral dashed line shows prior activity. Health and incident colors carry status. The multicolored characters are the explicit exception for identity. The app controls stay neutral.
4. **Numbers.** In the [captured example](../assets/expert.png), 8,085 versus 8,615 gives −6.2%. A 48.0% margin versus 55.8% gives −7.8 percentage points. The $142k item is the same Enterprise SSO issue in the list and drawer. The summary's $371.2k covers a larger set of affected accounts. Dollar comparisons use the underlying values before compact formatting. The active user KPI counts users over the window, while each plot point covers one interval. M3 uses the saved workspace measure and its plot shows the separately dated day-60 return cohorts. ARR and M3 comparisons use saved baselines. Only metrics with real previous-period samples show the dashed curve.
5. **Missing values.** A dash indicates unavailable data, while measured zeros stay numeric. Blank intervals break the line. Queue counts are paired with the feed or inbox. The surface counter reports the displayed subset of the available products.
6. **Legends.** The guide’s two markers and the chart legend share the solid and dashed encodings. The signal histogram uses consistent bucket positions and paged keys. Tests compare keyboard readings and marker times with the underlying data and check date-label collision at four widths.
7. **Phones.** Navigation folds away. All five readings remain selectable. The focused trend uses the available width, and the menu scrolls within the screen. On very short or narrow screens command descriptions stay available to assistive technology while the separate preview yields space to the options.

### Design inspector exceptions

- The first rendered inspection flagged three failures on each of Overview and Expert. The revised Overview cleared the gradient and button effects. The Acme name was allowed because it identifies the project’s synthetic tenant.
- Expert also cleared the heavy shadow, gradient and button effects. At 768 px the inspector reports the background Overview heading as covered and the chart as dim. This is intentional. The modal covers the inert workspace, holds focus and restores the unobstructed workspace after dismissal. The check verified all three behaviors. The remaining small-type warning includes secondary notes, keyboard hints, axis ticks and the visually hidden data table.
- The design scan of `apps/web/src` returned no failures. Its warnings include overlay shadows, monospace identifiers, the domain term “leverage”, zero-padded dates and missing-value dashes. Scanning the shared token library also flags four references to violet in `packages/ui/src/styles/tokens.css` at lines 95, 96, 210 and 518. They are reserved palette and chart slots in the existing theme contract.

The synthetic data lives in [the Acme seed](../../seeds/acme-ai-saas). It includes account and owner names, four surfaces, timestamps, signals, evaluation traces, issues, amounts, releases, rules, competitors, bets, inbox entries and saved conversations. Use a separate authenticated workspace and its own data for real decisions.

## Verification

The Linux production build completed 14 tasks. TypeScript and Biome passed. The 316 distinct Vitest cases include 274 regular tests, 41 isolated service integration cases and one opt-in browser-renderer case. The latter ran with the renderer’s regular test. Counting each browser scenario once across the staged passes gives 61 read-only interactions, 10 disposable write scenarios, one isolated account flow and 52 visual and accessibility comparisons. The walkthrough used the synthetic workspace. The Expert integration checks use local evaluation and the fallback response.

The [browser matrix](chrome.json) covers 13 routes at 1,024 × 768 and 1,440 × 900 in Ink and Satin. The largest sampled interaction was **152 ms**, cumulative layout shift reached **0.000838**, and maximum page overflow was **0 px**. The checks reported no serious or critical axe findings. The 320 and 390 px browser tests also checked containment across the same routes. At 390 and 1,024 px the signal legend paged forward and back to the starting point. All nine command previews matched the text that would be inserted. The preview kept the same height without clipping. A separate header check covered 12 widths from 320 to 1,440 px.

A rolling dataset changed the precise shape of the active-user line during comparison. The [visual test](../../tests/e2e/vitals.spec.ts) retains the full capture and checks rendered ink across more than 90% of columns before masking that moving canvas for pixel comparison. Axes and labels remain in the comparison. The accepted pixel difference stays at 0.4%. [Interaction checks](../../tests/e2e/controls.spec.ts) also compare the displayed readings against the API. Startup tests interrupt scripts and stylesheets, including one stylesheet after typing a draft. They verify the native reload path, restored styles, one retry and draft preservation.

The two-worker run overlapped other checks and measured Signals command interactions of 216 ms in Satin and 256 ms in Ink at desktop width. Both exceeded 200 ms. With a single worker, the same two checks measured 152 ms and 128 ms. The report records the isolated pass. Performance under contention remains a risk. The [earlier network and ingestion latency findings](README.md#http-timings) remain open and require separate measurements.

### Motion

The [motion benchmark](../../scripts/benchmark-motion.mjs) drives 120 steps for each gesture. These are Chromium callback and main-thread measurements on the Linux server. The grid kept 33 out of 119,994 rows mounted during the measured scroll.

| Gesture | Mean fps | p95 frame interval | Frames above 25 ms | Mean main-thread time per update |
| --- | ---: | ---: | ---: | ---: |
| Linked trend | 60 | 16.7 ms | 0 | 4.04 ms |
| Ten helpers | 60 | 16.8 ms | 0 | 3.34 ms |
| Signal grid | 60 | 16.7 ms | 0 | 9.75 ms |
| Rule threshold | 60 | 16.7 ms | 0 | 3.05 ms |
| Strategy canvas | 60 | 16.8 ms | 0 | 4.01 ms |

At 10% playback through Chromium’s animation controls, the Expert button passed through scale 0.982 on its way to 0.96. The command row had the same bounds before, during and after hover. Keyboard focus remained inside the lens menu. Dismissal returned focus and reduced motion removed the scale change.

**Not verified** on physical touch devices, with a screen reader, in WebKit or Firefox, under sustained production traffic, or against third-party accounts and live AI providers. No separate chart screenshot was available in the request, so the review covered the chart families in the running app.

**Approve** for the reviewed interaction and layout changes in Chromium.

