# AI workspace critique

This pass keeps the workspace’s true-black-flat direction, seed 2060987058, Inter Variable, JetBrains Mono and ChromeUI controls. The colorful helper portraits distinguish specialties. No redraw was needed.

## Protect the user’s decisions

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH | `apps/web/src/product/inbox.tsx:159`, `:375`, `:1160` | The inbox accepted letter actions independently of shortcut preferences. | Row and inline handlers check the preference, modal state, command palette, repeated keys and text composition. | Respect user control. An ordinary keystroke should never change a record when shortcuts are off. |
| HIGH | `apps/web/src/product/inbox.tsx:470` | A single X or D rejected an item immediately. Only batch rejection explained the consequence. | Both entry points show the affected proposal, review note and irreversible consequence before submitting. Escape and Cancel dismiss. | Prevent accidental destructive changes, particularly where approval and rejection are adjacent. |
| HIGH | `apps/web/src/product/connections.tsx:432`, `:1134` | Changing AI settings tabs discarded routing or autonomy edits. Restoring defaults could leave a false pending state. | Compare effective settings, show the change count and let people keep editing or explicitly discard before switching tabs. | Preserve work and ask only when real changes are pending. This guard covers the AI tab strip. |
| HIGH | `apps/web/src/product/copilot.tsx:609`, `:1157` | A mistyped slash command looked like a question ready to send. | While typing an unknown command, Enter and Send wait and the prompt explains how to recover via Commands. | Give error feedback before an unintended model request. |

## Show the active task

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| MEDIUM | `apps/web/src/product/copilot.tsx:694`, `:718`, `:1008`, `:1117` | History shared the active composer and context. Expert shortcuts could compete with a nested picker. | History owns search and archive filtering. Resume draft restores focus and text. Expert defers to the open picker, dialog or command palette. | Separate browsing from sending and keep keyboard navigation predictable. |
| MEDIUM | `apps/web/src/product/inbox.tsx:1013`, `:1209`, `apps/web/src/product/inbox.css:150`, `:305` | Secondary filters dominated the phone, the changed field disappeared and the desktop comparison competed with red actions. | Phones show the proposed value and time beside the status. Filters disclose a count and reset. Desktop aligns neutral before/after values, review and rejection. | Make the actual change visible before opening a record. |
| MEDIUM | `apps/web/src/product/connections.tsx:844`, `:893`, `apps/web/src/product/connections.css:125` | Key naming and client setup relied on placeholder or nearby text. Cloud switches and timeout values varied visually. | Label endpoint, workspace and key name, explain default access before optional permissions and align timeouts. | Preserve instructions through typing and make comparable controls predictable. |

## Motion and input

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| MEDIUM | `apps/web/src/helpers/companions.tsx:334`, `:373`, `:392`, `apps/web/src/helpers/companions.css:419`, `apps/web/src/product/copilot.tsx:959` | Small touch targets and abrupt icon swaps made pin and motion state harder to follow. | Shared state icons accompany pressed state, names and reduced-motion descriptions. Helpers and their actions have 44px minimum touch targets. | Make state reversible and readable without depending on animation. |
| LOW | `apps/web/src/product/copilot.tsx:249`, `:319` | Sparse citation or tool data could leave an empty label. | Missing metadata uses a readable fallback. | Distinguish unknown values from zero. |
| MEDIUM | `apps/web/src/product/connections.tsx:195`, `:844`, `apps/web/src/product/inbox.tsx:479` | The candidate’s shared copy and dialog actions measured 32–36px on a simulated phone. | Reported to the shared controls owner for a consistent touch treatment. | Recheck small buttons on the final build. |

## Review rounds

1. Inspected source states and recorded the original dashboard and panel at 1440, 768, 390 and 320px. The app inspector reported clear connections, routing, autonomy, MCP and inbox screens apart from whitespace warnings on short data sets. The Expert overlay at 768px covered the background Overview heading by design. Compact background type and the sparse queue contributed warnings. The source scan flagged shadow declarations including disabled shadows, actual floating surfaces, mascots and inset row selection. The Acme seed was explicitly allowed.
2. Recorded 52 candidate views at those widths across dark and light themes with reduced motion. Checked the provider chooser, pairing form, routing, autonomy, MCP, queue, proposal detail, patch editor, helpers, Expert, lenses, commands and history. The only controls past the horizontal viewport in this scan were tabs in intentional scrolling strips. Checked the mobile dark and compact light captures and the desktop queue for hierarchy, clipping and focus.
3. Four Chromium regressions in `tests/e2e/critique-expert.spec.ts` passed on the rebuilt test host in 8.2s. A follow-up 390px probe checked cloud provider fields, a dirty route, the discard dialog, expanded inbox filters, invalid JSON, rejection confirmation and helper target sizes. A shared request limit interrupted further probing. No test submitted a proposal, key, setting or question. Results live under `/data/prodspan/review-results/rounds-expert` on Ubuntu. Biome format and lint passed for the scoped files.

## Screen checks

1. The inbox leads with pending decisions, connection setup leads with the first provider, Expert leads with the proposed question and history leads with search.
2. The filter group, table and mobile rows share the content edges. Blank space follows the three proposals instead of stretching the table. The history footer keeps the return action reachable.
3. Inter is visible immediately. The neutral workspace uses color for risk, status, selection and the existing helper artwork.
4. Three proposed rows equal Needs review 3, All 3 and the sidebar count 3. Other statuses total zero. The five-minute meter shows 0 of 10 applied. The candidate targets change from 75 to 71 and from 37 to 41, differences of −4 and +4. Mobile and desktop show the same proposed values.
5. Zero counts remain explicit. Missing audit data has a dash. Each count has a status or inbox label.
6. The auto-apply meter has ten cells and a numeric limit. No series legend is needed. The command list scrolls on short screens.
7. Mobile navigation folds away. Search, filter count, field preview, decision status and access to the full review remain visible.

**Not verified** in this pass were live paid model output, real credentials, connected bridge pairing, external provider failures, real approval or rollback, conflict resolution against a changing record, persisted conversation deletion, 10% animation replay, native assistive technology and a final full inspector rerun. The helper gaze, hover transitions, permission gates, streaming, cancellation, evidence, tool, error and empty states were additionally reviewed in code. The shared shell and dialog adjustments require integration verification.

The [combined run](rounds.md) also covered the growth director, the two new card types in the expert suite, and a launch plan review on a disposable workspace. The test closed the review before dispatch.

Approve for the inspected AI workspace interactions.
