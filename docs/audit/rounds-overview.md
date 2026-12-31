# Overview and Surfaces review

## Questions and decisions

**Overview** answers “Which product change needs investigation?” The five measures change a shared time plot. The linked inspection cursor compares each interval with a prior reading where available. The retention plot uses its own cohort dates. Surface health and the attention queue lead to releases, evidence and actions.

**Surfaces** answers “Where do people run into trouble?” The volume plot shows the size of the sample. A ranking shows the share of friction signals and the table preserves the relationships to bets, competitors, owners and firing rules. A selection of two opens a comparison.

We kept the existing True-black flat direction, seed `2060987058`, and both Ink and Satin. The face comes from the red trace, the linked time cursor and the segmented health dial. The charts read the API, including sparse histories. The only allowance in the rendered inspector was `placeholder-data` for the name of the Acme SaaS seed in `seeds/acme-ai-saas/`. Keep it on the demo instance. No chart values or identity details are baked into either view.

## Round one

The first read of both pages showed a legible comparison at desktop width. At 768 px and 390 px the Surfaces sort controls looked like four disconnected patches. At 320 px the Overview tooltip covered the toolbar and the proposal rejection action wrapped onto its own row. Keyboard sorting moved focus back to the document on three of the four columns. Hiding the trend cursor after pressing End left its accessible position at 30.

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH | `apps/web/src/core/overview.tsx:886`, `apps/web/src/core/overview.tsx:987` | Sorting replaced the table with a loading view and dropped focus. | Keep the table and selection mounted while changing sort, indicate the pending order, and isolate the retained data by workspace, scope and dates. | Keyboard continuity lets someone reverse a sort without finding the control again. |
| HIGH | `apps/web/src/core/trend-chart.tsx:194`, `apps/web/src/core/trend-chart.tsx:204` | An active interval moved the visual guides, but only the initiating slider announced it. Escape left stale information. | Publish the selected interval to each linked slider and reset all readings on dismissal. | Equivalent feedback keeps keyboard and visual inspection in agreement. |
| MEDIUM | `apps/web/src/core/metric-tray.css:404`, `apps/web/src/core/trend-scale.ts:68` | The narrow tooltip sat over the controls. Hiding alternate daily labels compressed the last date interval. | Show the cursor reading in the time axis on narrow charts. Calculate the visible tick divisions at each width. | A legible scale and an unobstructed control row keep inspection useful on a phone and in the five-chart view. |

## Round two

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| MEDIUM | `apps/web/src/core/overview.tsx:821`, `apps/web/src/core/overview.tsx:859` | Selecting one surface always made its friction bar fill the available track. | Keep the highest rate in the filtered dataset as a common reference and show the selected friction count and denominator. | Consistent chart scales keep the same rate visually comparable. |
| MEDIUM | `apps/web/src/core/overview.tsx:744`, `apps/web/src/core/overview.css:364`, `apps/web/src/core/overview.css:391` | Narrow rows dropped the surface and release. A proposal could wrap only its reject action to a second line. | Move context under the change title as columns fold away. Give the controls fixed space alongside the proposal summary. | Preserve identity and avoid an isolated destructive control. |
| MEDIUM | `apps/web/src/core/overview.css:534`, `apps/web/src/core/overview.css:995`, `apps/web/src/core/overview.tsx:910` | Each sort showed the same double arrow in the idle state. The narrow header had a striped background. | Use one continuous header with a clear active order. Name the next direction and give each narrow sort button a 44 px height. | A static selection cue and larger hit areas make the active sort easier to find. |
| LOW | `apps/web/src/core/metric-tray.tsx:282`, `apps/web/src/core/overview.tsx:341` | Pin and chart display icons changed abruptly. | Use the shared icon pair and pressed state. | Consistent feedback preserves the meaning of each action through reduced motion and reversals. |

## Round three

Replaying the plot toggle at one tenth speed showed a short change in scale, blur and opacity. With reduced motion, the control switched directly to its next state. In forced colors a sizing string appeared over the top tick, making the axis difficult to read.

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| MEDIUM | `apps/web/src/core/metric-tray.css:250`, `tests/e2e/critique-overview.spec.ts:78` | The browser repainted transparent text in forced colors. | Hide the sizing string with visibility while reserving its width. Check the pseudo-element under forced colors. | The visible ticks should supply the only scale. |

## Verification

- Reviewed desktop, tablet and phone captures of Overview and Surfaces. The first rendered inspection passed on both pages with a small-type warning. Chart ticks and secondary labels remain compact. The detail table provides the reading for each interval.
- Inspected the metric summaries, selected and combined plots, current and previous values, date ticks, retention view, pin, health readings, review row context, and grouped actions. Checked the Surfaces ranking, volume plot, sortable columns, selections and comparison state.
- Checked chart labels and cursor placement at nine widths between 320 and 1440 px. The five-minute, 24-hour, seven-day and 90-day windows had no overlapping ticks or overflowing readouts. Simulated coarse pointers at ten widths between 320 and 1024 px. The narrowest proposal summary still truncates to fit the row.
- Checked single, paired and cleared surface selections. The visible row totals, chart heading and sum of 30 volume intervals agreed in each case.
- All three Chromium tests in `tests/e2e/critique-overview.spec.ts` passed again with the forced-color CSS and its final assertion in the [combined run](rounds.md).

**Coverage limits** include physical touch devices, assistive technology, other rendering engines and live provider data. The review used the seeded project and left persistent review decisions unchanged.
