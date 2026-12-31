# ProdSpan workspace design

ProdSpan helps a product team decide what to change. A person should be able to follow a number to a report, follow that report to a proposal, and read the exact change before committing. Preserve the selected workspace, time window and permissions along the way.

## Following a decision through the workspace

Start with one thing a person can act on. An illustration identifies the subject. A chart shows the quantities. Moving the pointer, swiping or using the arrow keys should change the part of the screen under inspection. Keep the action that commits a decision separate.

- Overview pairs the leading change with a subject drawing. The ranked list can measure revenue at risk or signal count. Preserve the selected change and row order when the unit changes. Keep the same metric color in its glyph, miniature, main plot and window selector. Columns always include zero. The [EvilCharts brush](https://evilcharts.com/docs/recharts/ui/brush) and [legend](https://evilcharts.com/docs/recharts/ui/legend) informed the linked views.
- Surfaces compares the top two entries in the current friction ranking or a pair chosen by hand. The chart, legend, table and dialog share series colors. A row hover only highlights the band. Keep the selected total stable during inspection and replay.
- Signals lets people switch between counts and the mix of visible series. The latency ruler points to actual answers. Each thread on the evidence diagram connects a source to the accounts that reported the problem. Use the [Bencho scrubber](https://bencho.dev/blocks/scrubber) as a reference for inspecting a sequence before opening an item.
- AI inbox shows the proposed change beside the queue. Previewing a customer report leaves the review decision untouched. On phones, the report opens inside its row. Briefing uses a lighthouse print and a chapter index with links to the actual report headings. See [affectUI Decision Inbox](https://www.affectui.com/components/decision-inbox) and [Review Center](https://www.affectui.com/components/review-center).
- Strategy highlights an opportunity path before filtering the tree. Bets keeps overlapping forecasts reachable through a second picker. Read prices from the recorded change, preserve missing amounts, and trace each check to the incident timeline. [Refero dashboards](https://styles.refero.design/examples/dashboard-ui-design) informed the relationship between overview and detail.
- Launch separates playback from the reader’s chosen funnel stage. Read the active date and reported totals before committing a clip range. Idea Radar links its ranking to the selected opportunity. Pivot Studio shows the measured share and the current research round. See [Inspora’s progress timeline](https://www.inspora.design/posts/session-progress-and-recovery-timeline).
- Setup uses a dial to jump to an unfinished step. Selecting a sample previews the import. In Settings, a cable car follows the actual theme and the key illustration follows the proposed permission scope. Provider routes, charter checks and recent activity reflect loaded state. The [Rewamp UI registry](https://github.com/palakonweb/Rewamp-UI/blob/main/src/components/docsRegistry.js) and [Neuform dashboard](https://neuform.ai/template/dashboard-interface) informed control grouping and hierarchy.
- Compact navigation uses the same destination diagrams as search. When the pointer or keyboard focus rests on a link, prepare its page code unless the browser requests data savings. Read workspace data only once the person navigates. Browser Back can restore the scroll position of the previous page within the same workspace. Cancel any pending scroll restoration as soon as the person interacts.

Exercise these flows with the overview, investigate, editorial, strategy, growth and setup Playwright suites whose filenames end in `-studio.spec.ts`. Check normal and reduced motion, narrow screens, light and dark themes, keyboard focus, empty states and missing values.

## The working surface

The visual identity comes from the colorful characters, dark ink and precise little instruments. Let the instrument carry the color and movement. Leave reading surfaces quiet. A metric owns one place in a row, even as its value or the selected time window changes.

- **Type.** Use the bundled Figtree for page titles, headings and navigation. Use Instrument Sans for the conversation and its findings. Use the existing system sans for controls and body text, tabular figures for moving values, and monospace for code and shortcuts. Keep the unit next to the value. Label sample data.
- **Layout.** Keep the workspace rail stable. The active tier controls visibility. Direct links and Browse pages reach every destination. Use one shared surface for a comparison. Give the widest area to the changing result. Keep the labels and actions that explain it in view.
- **Color.** Use the semantic [tokens](packages/ui/src/styles/tokens.css) in both themes. Coral identifies a primary selection. Reserve status colors for measured states. Match a series across its plot, key, table and comparison. Pair color with shape, a label or a value. Keyboard focus always has an outline. Selected controls use a quiet fill.
- **Motion.** A pointer, keystroke or change in data moves the relevant mark, fill or indicator. Move the fill behind static labels. Keep the hit targets steady. Use brief feedback for controls, a longer transition when the plot changes scale, and user-controlled replay for a sequence. Respect reduced motion and the separate character preference.
- **Reading order.** On small screens stack the result before secondary context. Retain the selected item, primary action and denominator. Keep hover details accessible by tap or keyboard. Preserve editable drafts on a view change. Closing a temporary layer returns focus to its trigger.
- **Trust.** Show the actual activity and recorded sources. Never simulate an agent's reasoning, progress percentage, verification outcome or provider connection. A hover preview is local. An action that changes data must still use the existing review and permission flow.

## How the expert workspace behaves

The team picker lists each specialty at desktop sizes. In the narrower conversation panel, hovering or focusing a character shows the same detail without moving its button. The [dock](https://bencho.dev/blocks/dock) and [avatar group](https://bencho.dev/blocks/avatar-group) studies informed that relationship. Keep the chosen helper, reasoning lens and source view distinct. A question about the current launch should follow that launch even if the same person was just reviewing another page.

- Each helper has one starting question and two alternatives. The [paper stack](https://bencho.dev/blocks/card-stack) keeps all three at one height. Swipe, use the arrow keys on the question or select the previous and next buttons. A draft stays local. Undo can restore the earlier text only while the inserted draft is unchanged.
- The small illustrations are original SVGs. Orbit’s satellite, Pico’s coins and Val’s waveform identify the task. They carry no measurements. Keep motion inside each drawing, anchored to the relevant part of the object. A page turn or specialist change triggers a single movement. Reduced motion and Pause character motion both keep the drawings still.
- Follow the [composer](https://bencho.dev/blocks/ai-chat-input) and [chat interface](https://www.affectui.com/guides/ai-chat-ui-components-react) references for keeping actions near the editable text. Preview the question above the command list. Insert puts it in the draft. Send starts the request. When Review plan pauses a run, settle the chart and logo and pause idle gestures. The user can change the instructions and permissions before continuing. Display only the activity the service actually reports.
- In an answer, the [scrubber](https://bencho.dev/blocks/scrubber) advances one report or playbook step per stop. Previewing a step leaves its completion status unchanged. The margin view distinguishes heavy users from all users. A scenario preview leaves inputs unchanged until selected. Verify source grouping, ordering and stale counts against the cited records.
- A [command preview](https://bencho.dev/blocks/command) describes a destination. A preview of a workspace tier shows its actual page count. On a chart, use [legend marks](https://evilcharts.com/docs/recharts/ui/legend) to identify measured series. Use the same [time position](https://www.inspora.design/posts/session-progress-and-recovery-timeline) in the plot, legend and table. Keep the preview separate from the selected period used by Ask expert.
- The desktop and phone layouts share a reading order. Keep permission previews, the target comparison in setup and numerical edits in AI inbox next to the original value. The [workspace study](https://neuform.ai/template/dashboard-interface), [compact lists](https://styles.refero.design/style/418b374a-be64-44f0-b17e-1d45308c7e62) and [form registry](https://github.com/palakonweb/Rewamp-UI/blob/main/src/components/docsRegistry.js) informed these layouts.

## Reference decisions

The links below identify the public references behind this pass. The implementation uses the existing React, Motion, SVG and canvas stack. No external component code, imagery, stylesheets or paid files are required. Numbers describe the public indexes inspected during this pass. The galleries change over time.

### 1. EvilCharts

[Component index](https://evilcharts.com/llms.txt) · [Alternate renderer](https://evilcharts.com/docs/echarts/components) · [Brush](https://evilcharts.com/docs/recharts/ui/brush) · [Markers](https://evilcharts.com/docs/recharts/ui/dots) · [Legends](https://evilcharts.com/docs/recharts/ui/legend)

| Element | Fit in ProdSpan |
| --- | --- |
| Line, area, active points and comparison fill | Overview uses the first measured maximum, a signed comparison and a draggable window. Gaps stay empty. A flat series has no invented peak. |
| Bars, stacked areas, combined series | Surfaces pairs totals with share by interval. Launch relates one stage to its predecessor. AI answers uses one bar per event in review order. |
| Tooltips, series settings and legend | Link focus across the axis, value, legend and source row. Keep an exact value available while animating. Use a pattern to distinguish a gap between series. |
| Range selection | Zoom to a real interval. Move either edge or the complete window. Escape returns to the full series. The selected workspace range stays intact. |
| Radial and part-to-whole marks | Use the Radar scale for a score and a median. Use lengths for precise rank comparisons. Avoid pie slices when a list is faster to scan. |
| Calendar, radar polygon, flow links, background treatments | Reserve these for continuous daily coverage, normalized peer dimensions or measured transitions respectively. Omit purely decorative chart backdrops. |

### 2. Rewamp UI

[Public registry](https://raw.githubusercontent.com/palakonweb/Rewamp-UI/main/src/components/docsRegistry.js) · [Public app routes](https://raw.githubusercontent.com/palakonweb/Rewamp-UI/main/src/App.jsx) · [Theme example](https://raw.githubusercontent.com/palakonweb/Rewamp-UI/main/src/components/ui/ThemeToggle.jsx) · [Navigation example](https://raw.githubusercontent.com/palakonweb/Rewamp-UI/main/src/components/ui/MorphingTabNavbarShowcase.jsx)

The public source registry was available when the live domain was unreachable. All 70 entries were considered by family. The route list exposed a showcase and component workbench. A separate landing template catalog could not be verified.

| Entries | Product decision |
| --- | --- |
| 12 navigation bars, 3 sidebars, 2 searches | Carry the selection behind the label. Keep native scrolling and direct keyboard search. Expand hidden destinations in the directory. |
| 3 toggles, 6 cards | Preview the actual theme and spacing in Settings. Let a format choice change the working sample. Show a local file excerpt on demand. |
| 8 buttons | Keep the action in place through hover, press, validation and completion. Use existing confirmation dialogs for consequential decisions. |
| 20 backgrounds, 9 text effects, 2 cursors, 5 AI treatments | Use a short path trace during setup. Keep the default pointer, readable text and original characters. Omit glittering borders, continuous backdrops and ornamental AI orbs. |

### 3. Refero

The [dashboard collection](https://styles.refero.design/examples/dashboard-ui-design) groups twelve examples by analysis, daily work and operations. [Steep](https://styles.refero.design/style/75fdb89f-ca64-41b3-af36-7a78bd09448e) informed chart hierarchy, [Linear](https://styles.refero.design/style/90ce5883-bb24-4466-93f7-801cd617b0d1) informed row alignment and [Superhuman](https://styles.refero.design/style/418b374a-be64-44f0-b17e-1d45308c7e62) informed the relative emphasis of primary and secondary actions.

Apply the same relationships to headings, labels, spacing, separators, filters, counts, inputs and reading panes. Signals keeps the active interval with its leading category. An account opens its reports. The selected account survives a text search. Highlight literal matches in the original quote and leave the source unchanged.

### 4. Bencho

[Interaction catalog](https://bencho.dev/) · [Search trail](https://bencho.dev/blocks/web-search) · [Context meter](https://bencho.dev/blocks/context-meter) · [Avatar group](https://bencho.dev/blocks/avatar-group) · [Card fan](https://bencho.dev/blocks/card-fan) · [Transit map](https://bencho.dev/blocks/metro-map)

The 217 catalog labels break down by interaction into 77 press, 56 hover, 49 drag, 13 loading, 8 type, 6 select, 5 swipe and 3 slide examples. Twenty-four detail pages informed the Copilot review. Use a real lookup trail while streaming. Let the completed reply fold its source list into a count with a small visual key. Expand to inspect one source type, filter the original text, and return with Escape. Keep specialist targets stationary as prompts change. The directory follows each focused destination along a path. Avoid obligatory drag, sound, hidden swipe actions and fake thinking indicators.

### 5. Inspora

Sixteen public studies were reviewed across product and motion categories. The useful relationship is between a control and the measured object it changes. See [stage losses](https://www.inspora.design/posts/patient-funnel-visualization), [direct filtering](https://www.inspora.design/posts/drag-to-filter-animation), [dials](https://www.inspora.design/posts/interactive-cards), [work in progress](https://www.inspora.design/posts/deployment-deck-cards) and [dense activity](https://www.inspora.design/posts/dense-ai-agent-dashboard).

Keep the selected funnel stage through volume and rate views. Put delivery ranges by the associated bet. Give scores a peer median. Link competitor categories to their breakdown. Let a person step through a test window or jump to an incident day. Keep a report's rankings and amounts on a shared baseline.

### 6. Neuform

[Template gallery](https://neuform.ai/templates) · [NovaEstate dashboard](https://neuform.ai/template/novaestate-dashboard) · [Interactive interface](https://neuform.ai/template/interactive-interface) · [Dashboard interface](https://neuform.ai/template/dashboard-interface) · [Analytics platform](https://neuform.ai/template/analytics-platform)

Use the design notes as a way to record repeatable relationships between panels, type, spacing, actions, states and motion. Keep the live workspace in the foreground. This file and the checks below make those relationships reusable across code and generated UI. Skip marketing section layouts, decorative glass and extra display fonts. Public previews and indexed descriptions cover the relevant dashboard templates. They do not expose the entire editable collection.

### 7. affectUI

The [public inventory](https://www.affectui.com/llms.txt) listed 209 components, 69 screens, 22 blocks, 33 illustrations and 11 effects. The following groups were the strongest fits.

| Pattern | Application |
| --- | --- |
| [Flat workspace](https://www.affectui.com/screens/app-shell-flat) and [directory](https://www.affectui.com/blocks/app-directory) | Group the 15 destinations by job. Match each visual junction to a link. Keep tiers and saved views independent from browsing. |
| [Decision inbox](https://www.affectui.com/components/decision-inbox), [review center](https://www.affectui.com/components/review-center), [inline change](https://www.affectui.com/components/inline-diff) | Align the reason, former value and proposed value. Use percentage points for a difference between percentages. Draw duration changes in days. Never draw an ordinal scale for a category. Preserve warnings, approval gates and rollback. |
| [Integration picker](https://www.affectui.com/components/integration-picker) and [model picker](https://www.affectui.com/components/model-picker) | Show the relevant provider paths when the filter changes. Hover and focus identify a route. Only a successful connection check can claim the service is online. |
| [Activity](https://www.affectui.com/components/agent-inbox) and [checkpoints](https://www.affectui.com/components/agent-checkpoints) | Show actual run states and human decisions. Use recorded outcomes and measured latency for review. Avoid fictitious parallel workers, progress estimates or unearned success states. |
| Forms, app screens, supporting artwork and motion | Keep the existing input semantics and domain language. Animate a selected pathway or an actual value change. Keep text, policy, setup errors and retry actions visible. |

## Review before release

1. Compare both themes at desktop and tablet widths. Check 320 and 390 pixel phone layouts, an open drawer, a long field, an empty result and a missing trend. Review real captures alongside the masked baselines.
2. Use the mouse, keyboard and touch. Check forward, reverse, reduced motion, retained selection and restored focus. A hovered or focused control must never move away from the user.
3. Reconcile counts against API responses and displayed filters. Confirm that a filtered source never appears in the wrong group, the old value stays visible in a review, and a preview cannot submit a form.
4. Run the existing build and [verification workflow](docs/verification.md). The focused Playwright suites are `visual-navigation`, `trend-window`, `report-filter`, `copilot-reading`, `launch-explorer` and `source-preview`. Exercise the newer interactions with `expert-prompts`, `answer-motion`, `navigation-motion`, `insight-motion`, `planning-motion` and `workspace-motion`. Keep visual measurement separate from other browser workers.
