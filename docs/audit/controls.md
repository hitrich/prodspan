# Controls and AI helpers

## Choose a helper

Open **AI helpers** in the header, or tap the chrome character on a phone. The suggested character follows the current screen or open evidence. Each helper has a [voice, specialty and default question](../../packages/domain/src/helpers.ts). The lens determines how Product expert analyzes the question. On growth pages the suggested helper uses the GTM and launch director lens.

| Helper | Focus | Default lens | When they offer help |
| --- | --- | --- | --- |
| Forge | Release checks | Spec and eval architect | You inspect a suspected release or a failing trace and need a regression test. |
| Bloom | Customer discovery | Discovery coach | You open an opportunity with no linked evidence and need an interview question. |
| Pico | Margins and cost | Unit economics CFO | You inspect an AI feature with a measured margin. |
| Orbit | Product health | CPO skeptic | You filter Overview to degraded surfaces and need to pick one to investigate. |
| Ember | Prioritization | CPO skeptic | Your launch loses people between signup and activation. |
| Wisp | Competitors | Competitive strategist | A competitor’s change coincides with churn and you want to check the link. |
| Scout | Signal analysis | Discovery coach | A filtered search returns no results or leaves raw signals ungrouped. |
| Regent | Bet outcomes | Outcome auditor | You review a shipped bet or its forecast slips past the target date. |
| Val | Customer voice | Discovery coach | You open an issue’s customer quotes and want to compare accounts. |
| Volt | Alert design | Spec and eval architect | A draft alert would have fired more than twelve times during its backtest. |

Arrow keys move within the group. Home and End jump to the first and last character. **Pin** remembers one choice for this user and workspace in the current browser. **Pause** stops the character motion in this browser. System reduced motion takes precedence. Escape closes the picker and returns focus.

**Chat** switches speakers and keeps your draft intact. **Draft question** appends the selected prompt. The editor refuses additions that would exceed the prompt limit. Drafts live in memory while the panel is open. The read-only workspace offers **View sample**.

**Send** submits the question to Product expert. The assistant shares the workspace’s model routing, access controls and evidence checks. The conversation preserves the speaker for each reply, including when you switch between Bloom, Scout and Val within the Discovery coach lens. Standalone introductions work locally. A **Local analysis** label means built-in checks produced the analysis.

## Toolbar suggestions

Screens register [suggestions](../../apps/web/src/helpers/insights.ts) based on the current view. For example, Orbit can compare affected customers after you filter to degraded surfaces. When signups outpace activation in a launch, Ember offers to check where customers drop out. A suggestion disappears when you leave that view or its condition clears.

The [timing rules](../../apps/web/src/helpers/timing.ts) allow a suggestion after nine seconds in an eligible view and three seconds of quiet. They leave at least thirty minutes between offers, allow two per rolling day and skip repeated topics for a week. Suggestions wait while you type, use a menu or review a dialog. They stay off during onboarding, in read-only workspaces and while Product expert is open.

On a narrow display, tap the character with the dot to review the suggestion. **Hide suggestions for today** pauses tips until local midnight. The **Suggestions** switch in **AI helpers** stays off until you turn it back on. The browser stores these preferences and the topic identifiers and times of recent suggestions per workspace and user. Suggestions never send a question, start a model request or modify workspace data.

## Artwork and motion

Each helper has two transparent WebP strips in [the web app](../../apps/web/public/helpers). The [renderer](../../scripts/mascots/render.cpp) produces 13 head angles and 13 poses for each signature gesture. The [interaction code](../../apps/web/src/helpers/reactions.ts) decodes the gesture on demand. If the download fails, the helper keeps its normal face and tries again on the next interaction.

Hover or tap a character to see its gesture. In the picker, select the large portrait to replay it, or focus the play button and press Enter. On a touch screen, the other helpers turn toward the one you tap. Pinning a helper adds hearts to its reaction. The [gaze controls](../../apps/web/src/helpers/companions.tsx) track movement inside each group and stop requesting frames once the faces settle.

| Helper | Signature gesture |
| --- | --- |
| Forge | Nods, tips the hard hat and winks |
| Bloom | Fans out the petals with a closed-eye smile |
| Pico | Bounces twice and shakes its ears as coins pop up |
| Orbit | Swings a moon across its gold ring |
| Ember | Flares up with a spray of sparks |
| Wisp | Drifts sideways and blows bubbles |
| Scout | Perks up its ears and leans in to listen |
| Regent | Bows and tips the crown |
| Val | Beats twice and sends out hearts |
| Volt | Winds up, winks and discharges a bolt |

In Ask expert, the helper looks from side to side while a response is pending. It plays its gesture when an answer arrives and shakes its head if the request fails. The connection guides use the same cues while testing a model or waiting for a paired device. Status text remains available with all motion paused.

The committed images work without a rendering toolchain. To regenerate them on Linux with a C++17 compiler, OpenMP and FFmpeg with libwebp, run the following command from the repository root.

```sh
bash scripts/mascots/render.sh
```

The default command also updates the offline desktop welcome screen’s five helpers and shared stylesheet. Keep the frame count in sync with the 13-frame geometry in [character.css](../../apps/web/src/helpers/character.css). Colors, gestures and page defaults are in [crew.ts](../../apps/web/src/helpers/crew.ts). All artwork is local. No source video, remote image or model credential is required.

### Span, the ProdSpan mascot

The [home link](../../apps/web/src/brand/index.tsx) uses the same 13 poses as the helpers. Its coral crest echoes the three strokes in the original mark. Hover over the wordmark for a wink or select it to open Overview. **AI helpers → Pause character motion** stops the animation and pointer tracking in the workspace. The desktop setup screen follows the system motion setting.

Edit the [face and motion](../../apps/web/src/brand/mascot.css) in the web app. On Linux, install the workspace dependencies and Playwright Chromium alongside the rendering tools above. From the repository root, run `bash scripts/mascots/render-brand.sh`. This renders the animated views, synchronizes the desktop styles and generates the transparent logo and app tile. On macOS, run `node desktop/scripts/icons.mjs` to rebuild the macOS and Windows icons from that tile.

## What to test

| Area | Interaction |
| --- | --- |
| Shared controls | Open a desktop select, press Escape and check that only the picker closes. Repeat with a backdrop click. On touch, use the native picker. Check the restored focus, hints and submitted values. |
| Navigation | Move through workspace and account options with the arrows, Home and End. Tab leaves the group. In the link builder, a blocked clipboard leaves the URL selected. |
| Sign-in | Check password visibility, form hints and blank-name rejection. Sign-up and SSO follow the server options exposed as two flags by `GET /v1/auth/options`. |
| Signals and evidence | Reopen completions, widen a facet, restore chart series, undo zoom, reset resized columns and open cell actions by keyboard or touch. On a phone, the issue title opens evidence. Its shield opens the proposed change. |
| Planning | Navigate the opportunity tree, clear filters without losing sort and grouping and move between bet editor sections. Check the order of before and after images. Change an assessment, switch tabs and check the unsaved evidence. |
| Rules and setup | Preview a threshold drag, cancel with Escape or commit it on release. Switch connector providers, review empty file errors, check the pasted draft, change key type and discard routing edits. |
| Expert and review | Keep a draft while searching history, apply a command and open a helper. Check the proposal batch before approving. Invalid edits, unavailable delivery channels and incomplete handoffs include feedback. |

The [browser tests](../../tests/e2e) use the synthetic Acme workspace. The [verification guide](../verification.md) covers isolated writes and browser runs. The [previous review](interface.md) records the baseline and the separate network and ingest measurements.

## Completed checks

- All 14 build tasks, TypeScript, lint and OpenAPI reference validation passed. The combined Vitest runs covered 310 distinct cases, including 41 service integration cases and the optional Chromium renderer. The deterministic Expert suite passed 36 cases.
- The 48 navigation and control scenarios include all ten questions, keyboard selection, the pause control, persistence, dismissal, touch input and draft preservation. Ten additional write tests ran against the disposable tenant. One edited Pico’s question, verified exactly one send and reopened the same text with the unit economics lens. An isolated account test created a workspace, changed its preferences, added a surface, signed out and signed back in.
- The 13 pages in both themes yielded 3,376 rendered text checks and 4,972 default, hover and focus contrast readings. The Strategy metric buttons now use the solid ChromeUI hover token. These checks sample computed colors and cannot measure every pixel of a gradient or every possible application state.
- The saved-view deletion test checked cancellation, focus restoration and a confirmed deletion through the API.
- A separate read-only instance returned Orbit’s sample with no composer or message submission. No live delivery, third-party login or provider inference was exercised.

## Browser measurements from the initial helper release

The [latest verification](chrome.md) covers the multicolored artwork, shared trend chart, lens picker and command menu.

The [per-screen report](controls.json) covers 13 routes in Ink and Satin at 1,024 × 768 and 1,440 × 900. All 52 combinations passed image comparison, the existing layout and interaction budgets, and the check for serious or critical axe findings. The largest layout shift was **0.0008599** and the longest sampled command interaction was **152 ms**. The first comparison lost five static resources on the AI Connections tablet page when Chromium reported `ERR_NETWORK_CHANGED`. Repeating all four AI Connections combinations passed. The report uses those four replacement measurements and the 12 passing rechecks for Overview, Signals and Strategy after the final control changes. The image tolerance is unchanged.

The [motion benchmark](../../scripts/benchmark-motion.mjs) drives 120 steps per interaction. The first ten-character sweep measured 17.14 fps. Removing backdrop blur restored 60 fps. A later threshold run measured 4.08 ms of main-thread time per update. Keeping draft values inside the active guide and reusing date formatters brought the observed average down to 2.66 ms. The signal grid kept 35 rows mounted out of 119,992.

| Interaction | Mean fps | p95 frame interval | Frames above 25 ms | Main-thread mean per visible update |
| --- | ---: | ---: | ---: | ---: |
| Five charts | 60.00 | 16.8 ms | 0 | 5.26 ms |
| Ten helpers | 60.00 | 16.8 ms | 0 | 4.31 ms |
| Signal grid | 60.00 | 16.8 ms | 0 | 12.24 ms |
| Draft rule | 60.00 | 16.7 ms | 0 | 2.66 ms |
| Strategy pan | 60.00 | 16.8 ms | 0 | 9.12 ms |

These measurements describe Linux Chromium with the synthetic fixture. Frame cadence tracks browser callbacks. Worker CPU, production traffic, field interaction percentiles, screen readers and physical touch hardware require separate measurements. The account flow checks application sign-in with a disposable workspace. It does not authenticate against a real identity provider. The Expert checks use the local fallback and sample response, with no connected provider.
