# Desktop and first launch

[Native setup](../../desktop/README.md) · [Workspace guide](../assets/guide.png) · [Empty Overview](../assets/empty.png) · [Browser checks](../verification.md#real-browser)

The [implementation audit](README.md) covers the server and its performance gates. This review covers the native client, signed-out pages, first-run guide and workspace states.

## How the guide works

The current first screen offers [three guided setup paths](../setup-paths.md) to owners and product leads. The tour and direct setup actions remain available. The desktop app loads the same server-hosted checklist as the web app.

Desktop keeps its connection screens, illustrations, type and recovery instructions on the device. The workspace runs on the selected server. A new connection requests `/overview?welcome=1`. Later launches open Overview. The first visit to a non-demo Overview opens the guide unless the user is following a shared view. The seeded browser demo goes directly to the product. Direct links to investigation pages remain usable.

The browser remembers unfinished setup per user and workspace. Closing or skipping the guide marks first launch complete. A replay leaves the underlying page mounted and dismissing it preserves the original filters. The appearance choice applies to the device, and the helper pin belongs to the current person and workspace. Choosing a helper previews its question locally. Only an explicit import or send transmits the corresponding content.

The guide uses the existing Ink and Satin finishes, Inter Variable and ChromeUI controls. The near-black background in Ink follows the True-black flat direction, seed `2060987058`. The centered composition and larger type take the place of workspace navigation during setup. No sidebar appears until the user reaches a page they can navigate. Orbit’s ring and the other metallic characters are the signature illustration. All remaining pages use the existing navigation frame.

| Moment | What the person needs to know | Next action |
| --- | --- | --- |
| First launch | Where does my team keep its data? | Enter a server address or open the local demo instructions. |
| Reconnecting | Can I reach the saved address? | Retry, change the address or clear this server’s local data after confirmation. |
| Sign-in | Does this server allow signup or SSO? | Show the methods advertised by that server. |
| Appearance | Which finish do I prefer? | Choose Ink or Satin and see the change immediately. |
| AI helpers | Which question would I ask? | Preview ten helpers, pin one or keep the page suggestion. |
| Starting point | What can I do with this role? | Owners and leads can define a surface or source. Engineers can import. Viewers can explore. |
| First surface | How will the team recognize these events? | Create a named surface and carry it into the import form. |
| First import | Did my reports arrive? | Review accepted, duplicate and rejected rows. Inspect the latest raw signals. |

## Findings and changes

### Task completion

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH | `desktop/src/main.cjs:99`, `desktop/src/windows.cjs:135`, `desktop/renderer/setup.js:55` | No desktop connection or recovery path | Native setup, isolated server sessions, bounded connection attempts, retry and controls to forget a server | A server outage should leave the user with a working screen. |
| HIGH | `apps/web/src/workspace.tsx:141`, `apps/web/src/onboarding.css:457`, `apps/web/src/core/settings.tsx:1250` | The signup brand collided with the title on small screens during review. A second workspace could return to the previous one. | The brand stays in the mobile layout. Creation selects the returned workspace before navigation. | The signup form and destination should agree. |
| HIGH | `apps/web/src/core/overview.tsx:83`, `apps/web/src/core/signals.tsx:106`, `apps/web/src/core/evidence.tsx:246` | A missing dataset, access issue or filter could look like the same empty result. | Loading, denied access, missing records, muted reports, date windows and filters have distinct actions. | Preserve context and avoid presenting unknown values as zero. |
| HIGH | `apps/web/src/core/settings.tsx:385`, `apps/web/src/core/source-import.tsx:127` | First-time imports required a file and partial failures gave little recovery guidance. | Provide an editable example, explicit submit, upload validation and row-level retry. | A failed row should not erase a draft. |
| HIGH | `apps/web/src/product/strategy.tsx:745`, `apps/web/src/product/bets.tsx:1453`, `apps/web/src/product/competitors.tsx:1848`, `apps/web/src/product/briefing.tsx:488`, `apps/web/src/product/rules.tsx:2140` | First-time setup could strand people without a required product surface or source. | Link to the missing prerequisite, preserve relevant planning context, and allow clearing individual filters. | Give a useful next action within each role. |
| HIGH | `apps/web/src/product/connections.tsx:1058`, `apps/web/src/product/inbox.tsx:792`, `apps/web/src/product/copilot.tsx:1025` | Pairing directions assumed an installed CLI. An empty search could obscure a saved conversation. | Show checkout and installed commands, support PowerShell, and clear search and lens together. | Users can connect the tool they have and recover their history. |

### Motion and consistency

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| MEDIUM | `apps/web/src/product/rules.tsx:2049` | The chart and filters appeared after the skeleton and displaced the table by 178 px. | Reserve their space while the requests settle. | Keep the target still while a person is reading. |
| MEDIUM | `apps/web/src/onboarding.tsx:245`, `apps/web/src/helpers/companions.tsx:36`, `apps/web/src/guidance.tsx:7` | A new account landed on a data view without an introduction. | Let people choose appearance, preview helpers and choose a first task. Respect reduced motion and the helper pause setting. | Motion reinforces a change that is also communicated by text, focus and selection. |
| LOW | `apps/web/src/workspace.tsx:783` | Keyboard hints assumed a Mac. | Use the platform modifier for Commands, Ask expert, actions and shortcuts. | A Windows user can follow the visible hint. |

## Three setup paths

The [setup guide](../setup-paths.md) explains prerequisites, optional steps and delivery checks. The [browser tests](../../tests/e2e/journeys.spec.ts) exercise path selection, saving, changing paths, postponing and restoring a step, permissions, loading delays and a first event. The [mobile launch test](../../tests/e2e/growth-empty.spec.ts) checks that a completed Idea Radar review leads back to the same launch and evidence.

The production web build, type checking and lint passed. The default suite passed 361 tests and skipped 49 that need additional conditions. The service suite passed 47. Across the demo, signed-out, isolated write and Cutroom runs, 222 distinct browser cases passed, including targeted reruns. One Overview check requires a still-pending proposal. It passed on newly seeded Acme data after failing on an edited sample. The desktop check exercised switching and resuming all three paths in Electron on Linux.

The signed-in account tests sent locally signed GitHub and Stripe events, created a campaign, ingested a scoped event and imported a CSV. The connector and model browser tests use controlled provider responses. These runs never authorized a third-party account or sent customer data to a vendor.

### Measurements

The [before and after samples](setup-paths.json) cover three checklists in Ink and Satin at 390 and 1440 px. In the initial mobile sample, the checklist moved as progress appeared. The largest layout shift was 0.05243. The dial and count now occupy their final positions while records load. All 12 final samples recorded zero layout shift and zero horizontal overflow. The largest measured step interaction was 32 ms. Short frame samples averaged 60 fps and the slowest 95th percentile frame interval was 16.8 ms. Axe reported no serious or critical issues in the sampled views.

On return to Overview the chart now reserves the height of its mobile date labels. The maximum layout shift on the 390 px reloads fell from 0.01237 to 0.00004. In the wider concurrent run, the Commands shortcut took 232 ms on Surfaces and 248 ms on Signals. The same checks passed three serial runs each at 64–104 ms against the 200 ms budget. These are browser lab results on one Ubuntu host.

## Earlier desktop verification

### Browser and desktop checks

- The production build passed all 14 tasks. TypeScript and lint passed. Vitest reported 274 passes and 42 environment-dependent skips. The [verification guide](../verification.md) lists the separate service tests.
- Playwright covered **100 distinct functional cases** across three runs. The seeded workspace passed 85 cases. A write-enabled run passed 28, including 17 shared with the first run. Four more ran with signup enabled and demo authentication off. Each run skipped cases assigned to the other environments.
- The write run initially exposed a test that tried to scroll a single newly imported CSV row. The test now filters the seeded SDK stream, confirms the grid has scrollable rows and requires scrolling to pause live updates. The full sequence passed with the earlier import still in place.
- In a signed-out workspace, the browser tests registered a new account, returned after sign-out, created a surface, opened an editable example in a second workspace and followed the empty investigation and planning views into the real forms.
- The review covered twelve empty workspace routes at 1440 × 900 and 390 × 844. Additional guide checks covered 320 × 640 with reduced motion, 768 × 1024 and 840 × 580. All three reduced-motion steps were free of serious and critical axe findings. Keyboard checks covered focus, Escape, Back, skipping, resuming and replaying from a filtered page.
- The desktop checks included nine policy tests and Electron on Linux with a temporary profile. The setup and recovery checks exercised invalid addresses, retries, switching servers, storage isolation and downloads. A separate recorded walkthrough connected to a fresh workspace, chose Satin, pinned Scout, created an Accounts surface, submitted two reports, confirmed both in Raw signals and switched to Ink.
- The packaged Apple silicon app launched on a Mac with a test profile. The two macOS signatures and the contents of the Windows archive were checked. See the [desktop verification notes](../../desktop/README.md#verification-status) for the exact platform scope.

### Design and motion

The typography review retained a larger 50 px greeting on the full-window first launch. Workspace headings stay compact. The visual inspector ran at 1440, 768 and 390 px. Its placeholder check was disabled for the seeded Acme workspace name. The guide and shared guidance code passed the design linter. The desktop address field uses a reserved example domain as a placeholder. It starts empty and cannot initiate a connection on its own.

We reviewed the guide entrance, helper selection and step changes at one tenth of normal speed. The guide respects system motion preferences, and a separate control pauses the characters. In Chromium 161 on the Linux host, all six [motion samples](onboarding.json) averaged 60 fps. First launch had a 16.8 ms 95th percentile frame interval and 119 changes in the character’s gaze over 122 sampled frames. Scrolling 119,995 signals mounted 33 rows. No sampled interval exceeded 25 ms. These are short lab samples on one machine.

An initial Check rules capture showed a layout shift of 0.09061 at 1024 px. Reserving the chart and filter area reduced the largest shift across the four direct retests to 0.000151. A later full comparison recorded a 328 ms keyboard interaction in dark mode at that width. The 200 ms interaction budget and 0.01 layout shift limit stayed in place. The keyboard measurement times opening and dismissing Commands in a controlled browser. Real-user interaction latency requires field data.

The serial rerun passed **52 of 52** comparisons across 13 views, both themes and widths of 1024 and 1440 px. The same Check rules shortcut measured 48 ms. The largest event duration was 152 ms on Signals. The highest layout shift was 0.00431 on Briefing. These views showed no page overflow, runtime errors or serious or critical axe findings. The [measurements](onboarding.json) include the earlier outlier and the sample for every view.

### Scope

**Not verified** on physical Intel Macs, Windows PCs, touch hardware, VoiceOver or other screen readers. Live identity providers, paid AI services, public code signing and notarization remain outside this pass. The Windows ZIP is unsigned. The macOS builds use ad hoc signing. Use a compatible ProdSpan server for the workspace and keep automatic demo sign-in isolated from private information.

**Approve** for the reviewed Chromium interface and local desktop evaluation on Apple silicon.
