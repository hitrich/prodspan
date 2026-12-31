# Investigation review

The critical path starts with a change in signal volume. A product lead needs to isolate the affected accounts, read the evidence and decide what to do without losing the time range or filters. An engineer needs the underlying event, its time, source and release. Both must be able to return to the same results.

## Round 1 · Walkthrough and critique

I used the running Acme demo in Chromium on Ubuntu. The app inspection used the synthetic data allowance only. I inspected the Signals and full issue screens at 1440, 768 and 390 CSS pixels, then sampled raw rows, chart inspection, zoom, the date dialog, triage and the six evidence tabs. The supplemental captures include 320 and 1024 px in light mode. The artifact directory on the test host is `/data/prodspan/review-results/rounds-investigation`. The first run is in `before1`, `before2` and `before-json`.

**Hierarchy.** At 1440 px the histogram and grid share a usable reading order. The loudest row item was the pending AI review, which cut off the name of the issue it concerned. At 768 px the facet panel squeezed a wide table into a narrow pane, cropping the Surface column and pushing ARR out of view. At 390 px two issues of the same severity looked much alike. The figure that explains their order was missing.

**Meaning.** The comparison line lost its key on phones. Hiding a series changed the aggregate while leaving its original label in place. Zooming into a bucket produced the same date twice. In the issue page, the most prominent count was 1,796 while the chart covered a smaller date range. Both counts are useful when their scope is explicit. The four account bars add up to the stated $142k.

**Control and recovery.** Clearing an unsubmitted question could reset filters on the underlying results. In a docked drawer, Down could move keyboard focus back to the grid and open another record. Triage clipped the second finding and its actions on a 320 px phone.

## Round 2 · Changes and rendered review

Locations below are relative to `apps/web/src/core/`. High means an action can unexpectedly change the investigation or hide essential information. Medium affects interpretation or control. Low affects polish.

| Severity | Location | Change and rationale |
| --- | --- | --- |
| High | `filters.tsx:81`, `filters.tsx:424`, `filters.tsx:481` | Keep applied clauses visible in Natural language mode. Clear question retains the current query, cancels translation and returns focus. Validation now points to the suggested PQL when that field is invalid. |
| High | `signals.tsx:1327` | Leave arrow keys with the drawer and focused buttons or links. Keep grid arrows, J/K and Shift+F10. |
| High | `signals.tsx:1023`, `signals.tsx:1071`, `signals.tsx:1161`, `signals.css:1437` | Measure the actual grid. Fit whole default columns, keep a chosen sort when possible, and show context under the title in narrow panes. Explicit column choices remain available. Preserve the title and cell menu when an AI proposal is present. |
| Medium | `histogram.tsx:96`, `histogram.tsx:353`, `histogram.tsx:539`, `signals.css:1636` | Space week labels by day, keep the comparison key legible, label partial totals as visible volume and offer a one-click reset. Keep the touch zoom action separate from plotted values. |
| Medium | `time.tsx:26`, `time.tsx:241`, `time.css:121` | Show actual clock times for same-day windows. Describe the date and timezone, pair the shift buttons and link the invalid fields to a specific correction. |
| Medium | `filters.tsx:808`, `signals.css:945` | Name the repeated filter and exclude buttons with their values. Remove findings whose displayed difference rounds to zero. Reflow complete findings at narrower widths. |
| Medium | `signals.tsx:1119`, `evidence.tsx:1183` | Distinguish unavailable values, true zero and sub-cent costs. Label the issue-wide total “All signals” beside the chart's window count. |
| Medium | `signals.tsx:675`, `signals.tsx:848`, `signals.tsx:1409`, `evidence.tsx:1498` | Pass pending state to the dialog during save, export, merge and issue actions so the feedback and available controls stay consistent. |
| Low | `evidence.tsx:205`, `evidence.css:898` | Capitalize PR, URL, ID and other acronyms consistently. Use the interface typeface for prose and monospace for code and identifiers. |
| Low | `signals.tsx:589`, `signals.css:1908`, `evidence.css:1081` | Reuse the shared play/pause transition, keep hover and press feedback local, and limit travel when reduced motion is requested. |

The second folds and full-page captures are in `after1` and `after2`. At 768 px ARR, Signals and Last seen are now fully visible. At 390 px the previous-period key is present and the first row shows the dollar amount and count. The longest compact label still ended in an ellipsis beside the review shield, so a follow-up rule shortens the secondary line in the smallest title cells.

The first inspection flagged edge text and zero-size collapsed navigation labels on Signals. The second pass found zero failures on both routes after the grid and shared shell updates. The remaining warnings concern small text, 55% below 13 px on the 390 px Signals view and 46% across the full issue review. Primary row labels are 13 px. The smaller sizes serve chart ticks, sublines, compact controls and secondary labels. The issue title stays on one line at 768 px and wraps to two on the phone.

## Round 3 · Regression checks and limits

| Area | Checked against the candidate | Further coverage |
| --- | --- | --- |
| Clustered and raw grids | The new exercise resizes between 768, 390, 320 and 1440 px, checks that default grids fit and verifies that timestamp and source return. | Existing investigation controls cover resizing, cell actions, selection and reset. Custom widths can intentionally scroll. |
| Filters and language | The new exercise clears a question, checks focus and retained filter, then clears the query. | Completion, pin conflicts, PQL translation, saved views and facet editing were reviewed in code. |
| Chart and time | The new exercises check comparison visibility, a partial legend reset, a UTC zoom, next window and invalid date feedback. The captures include tapped buckets and explicit zoom. | Existing chart tests cover keyboard and touch probes, the numeric scale, release markers, undo and cursor alignment. |
| Issue and evidence | Reviewed Waterfall, Quotes, Traces, Culprit, Attributes and Playbook, plus the full issue page. The new check verifies PR capitalization and focus after Down. | Drawer resizing, nested signal and surface history, empty search, copy, back, expert and write actions were reviewed in source. |
| Triage | Compared the rendered controls and findings. A new test checks the width, names and displayed differences at 320 px. | The integrated run passed with the final grid CSS. |
| Loading, empty, errors, permissions and motion | Reviewed branches for blocked queries, no results, unclustered signals, connection guidance, stale selection, retry, forbidden data, unavailable evidence, disabled write actions, busy dialogs and reduced motion. | These branches were not all forced in the read-only demo. No production writes, assistive technology sessions or native desktop tests were performed in this pass. |

The first partial build passed four of six tests in `tests/e2e/critique-signals.spec.ts`. It reproduced both the drawer focus change and the 734 px overflow in narrow triage. That build preceded the two fixes in `signals.tsx` and `signals.css`. The [combined run](rounds.md) passed all six cases, including narrow triage and focus recovery. Biome checked all nine edited source and test files. The supplemental `after-json` captures include an isolated CSS preview and are separate from integrated verification.
