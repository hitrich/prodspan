# Growth and planning design review

The six reference screens cover choosing an idea, diagnosing a weak result, planning a launch, reviewing clips, adding missing measurements and connecting a source. This pass also follows related controls into Bets, Competitors, Check rules, AI inbox, AI connections and Data sources.

## Direction

The app keeps its graphite ground, Inter type, multicolored helpers and coral accent. The design study used the true-black flat direction with seed 1132214380. The strongest visual mark identifies the current choice. Values, text and focus states carry the same information without color. The light appearance reverses the type and ground while preserving the order of the controls.

## Findings addressed

Locations below are relative to `apps/web/src`. Severity describes the original problem.

### Make the decision visible

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH | `product/radar.tsx:358` | Repeated effort bars competed with seven columns of figures. | The shortlist updates a two-ring preview, a buyer description and a quotation. A single effort split follows the selected idea. | A reviewer can see what supports the score before opening the evidence. |
| HIGH | `product/launch.tsx:170`, `:485` | Six counts and a wide table obscured the step where people left. | Select a funnel stage to inspect its count, conversion and change. Sorting changes the comparison bars. Show all metrics retains the search and filters. | Large and small stages remain legible on a labeled logarithmic scale. The labels preserve exact counts. |
| HIGH | `product/launch-clips.tsx:40`, `:612` | The campaign diagnosis appeared again above a chart and six columns of hook results. | The selected clip campaign leads with the measured total, peak days and a selectable date range. Rank hooks across five metrics and open a script for details. | The chart and list answer the question for the same reporting window. |
| MEDIUM | `product/pivot.tsx:57`, `:210`, `:354`, `:495` | The diagnosis, test, paths and quotes had the same emphasis. | A selectable percentage grid sits beside test progress. Each path shows its score and criteria. The evidence reader steps through customer workarounds. | The next experiment can be checked against its thresholds and the original reports. |
| MEDIUM | `product/bet-readings.tsx:145`, `product/competitors.tsx:766` | Readers had to compare forecasts and capabilities by scanning rows. | Plot estimated annual recurring revenue against median delivery or confidence. Compare capability ratings beside exposed revenue. | The plot uses filtered bets. Previous and next reach overlapping estimates. Text and the detailed list remain available. |
| MEDIUM | `product/rules.tsx:1942`, `product/inbox.tsx:1220` | Understanding a rule or proposal required opening the record. | The trigger or proposal rationale appears beside its subject. | Reviewers can prioritize consequential changes. |

### Keep setup understandable

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH | `core/connector-setup.tsx:219`, `:333` | Provider requirements, credentials and delivery instructions looked like a single long form. | A provider diagram and explanation accompany the relevant fields. Changing provider clears provider-specific fields and preserves the connector name. Delivery and verification are separate steps. | Users can check which system will receive a credential. |
| MEDIUM | `product/pivot-forms.tsx:85` | Measured results and manually entered figures were difficult to distinguish. | A live preview counts each source. Expand measured values, enter missing figures with units, inspect the diagnosis and explicitly save. | A blank remains unknown. Zero counts as a measurement. |
| MEDIUM | `product/connections.tsx:897`, `:963` | The initial choice hid the supported providers. | The setup guide and provider actions sit side by side when space permits. | Someone with a known model or agent can choose it directly. |

### Preserve interaction and access

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH | `product/launch.tsx:1168` | Channels could remain visible after selecting Clip studio. | Distinct component keys separate the two views. A browser test switches tabs and opens a hook. | The visible content follows the selected view. |
| HIGH | `product/radar.tsx:410`, `product/radar.css:94` | A composite button exposed a shortened accessible name. | The title names the button. Buyer, reports and scores describe it. The hit area covers the row. | Voice and keyboard users can target the same title they see. |
| MEDIUM | `product/pivot.css`, `product/launch.css`, `core/connector-setup.css` | A negative margin spilled by eight pixels. Some phone labels collided and long forms pushed actions below the viewport. | Controls fit their containers, date labels thin at narrow widths and connector actions stay in reach. | Touch layouts preserve the current task. |
| LOW | `product/studio.css:1`, `product/controls.css` | Tab underlines and field borders drew as much attention as the data. | Segmented navigation, plain secondary controls, visible focus and shared dialog spacing. | Selection and focus can be distinguished in both themes. |

## Reading the Cutroom example

1. In [Idea Radar](../assets/radar.png), the first of four sample ideas has a ceiling of 73 and reach of 100. Seven reports from seven domains support it. Focusing the second idea changes reach to 67.
2. In [Pivot Studio](../assets/pivot.png), activation is 12.5%, setup drop-off is 87.5% and day 30 retention is 53.3%. Waitlist signups have reached 139 against a goal of 120. Preorders are still at 8 of 15.
3. In [Launch](../assets/launch.png), 260,000 impressions led to 3,840 visits, 576 signups, 72 activations, 36 paywall visits and 18 purchases. The signup-to-activation difference is 504 people.
4. The sample campaign shipped 15 clips. The best three-second hold is 83.1%. Ranking by cost per install puts the lowest measured cost first.

## Verification

The Ubuntu production web build, type check and Biome lint passed. The unit suite passed 361 tests with 49 opt-in tests skipped. Browser checks used synthetic accounts and data.

- The visual suite compared 16 routes at 1440 × 900 and 1024 × 768 in light and dark appearances. All 64 comparisons passed against the reviewed references. The 44 updated references cover 11 routes. The other 20 references remained unchanged.
- A concurrent run measured 208 ms for opening or closing Commands on Pivot Studio. With other browser jobs stopped, that case measured 152 ms. Across the complete serial run, the maximum observed interaction was 152 ms and maximum cumulative layout shift was 0.0054. These are lab samples of the tested interaction.
- Separate axe checks covered Add connector, New traction analysis, Clip studio and Idea Radar at 1440, 390 and 320 pixels. All 12 had zero horizontal overflow and no serious or critical violations. Both dialog actions were in the viewport. Clicking a score opened the matching evidence.
- The focused suite passed 26 tests with three opt-in cases skipped. The isolated owner journey passed with the worker running, including a signed GitHub test event, ingestion and verification.
- A second run enabled writes on a disposable demo. It passed 14 checks, including promoting an idea into a bet and launch plan, creating and archiving a campaign plan and finding imported feedback in Signals. One separate account case was skipped. The running preview passed 13 read-only checks with the private account case skipped.
- Across four viewport sizes, the workspace and growth inspections recorded 6,566 control observations in 150 states. There were zero page errors or overlapping table rows. The flagged inner widths were guide controls extending 12 pixels into the page padding and menus opening across the rail. Screenshots showed those controls inside the viewport.
- The design inspector passed Radar, Launch, Clip studio and Pivot Studio without warnings. For Add connector it flags an obscured Data sources heading. The heading belongs to the inert page behind the modal. The dialog has its own unobscured heading, close control and actions. The two provider marks and three progress symbols have distinct roles. Independent source panels end at their content.
- The two 300 ms score ring transitions completed at one-tenth playback speed through the Web Animations API. With reduced motion enabled, both transitions and the connector transfer animation were absent. The selected title still updated.
- The design source scan reported zero failures and 24 warnings across 22 files. Reviewed warnings include code and token displays, shadow resets, the existing Leverage category and marks for missing values. The Bets list scrolls below the plot and switches to labeled records on narrow screens.

**Not verified** in this pass were native macOS and Windows window behavior, live third-party accounts, assistive hardware and a slowed browser Animations panel review. The Electron shell loads the workspace from its configured server.

**Approve**
