# Settings, sources and onboarding

This review keeps the existing True-black flat direction (seed 2060987058), Ink and Satin themes, ChromeUI controls and colored chrome portraits. The first pass used the Acme AI SaaS demo. The second covered interactions with isolated responses for restricted actions and failures. The third compared rendered screens and controls at phone, tablet and desktop widths.

## Round 1 · Findings and changes

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH | apps/web/src/core/settings.tsx:956, 1313, 1429 | Switching key types could discard a surface restriction. | The form remembers the selected IDs, shows a count when collapsed, explains workspace-wide types and offers a deliberate reset. | Returning to a restricted type keeps the intended scope. |
| HIGH | apps/web/src/core/source-import.tsx:130, 158, 279 | A failed import showed only the first five errors and could leave the draft hidden. | Previous and Next cover all returned errors. Validation reopens the draft and restores editing focus. | A user can correct the sixth rejected record and keep working. |
| HIGH | apps/web/src/core/settings.tsx:945, 1246, 1258 | Audit history ended at the first response. | Refresh and Load older events use cursor pagination. Local dates include times and expose UTC on hover. | Older changes remain discoverable and distinguishable. |
| MEDIUM | apps/web/src/core/source-import.tsx:213, 284, 379 | A text upload had no format control and obscured a prior pasted draft. | A separate text-file selector takes Markdown, CSV or Transcript. Removing the upload restores the draft and its own format. | A meeting transcript and a CSV draft can coexist. |
| MEDIUM | apps/web/src/core/settings.tsx:959, 1058, 1115, 1168 | Dialogs focused Close. The single-member demo offered little guidance on access. | Focus starts at the first field. Membership identifies the current user and explains role permissions. Key rows distinguish last use and expiry. | Owners can assess access before making changes. |
| MEDIUM | apps/web/src/onboarding.tsx:181, 220, 340 and apps/web/src/onboarding.css:414 | A visitor had to tab through ten helpers. At 1060px, a single row compressed the portraits. First-task links could retain prior filters. | A single Tab stop supports Home, End and arrows using the rendered row width. Two rows fit through 1200px. Launching a task clears stale comparisons and live mode. | Pin follows the selected helper. The next page opens in the chosen context. |
| MEDIUM | apps/web/src/core/settings.css:749 and apps/web/src/guidance.css:54 | Several mobile format, endpoint and empty-state actions measured 19–33px tall. | The narrow and coarse-pointer rules provide 44px targets. A final scoped selector resolves a checkbox-label override. | Direct taps have more room without enlarging dense desktop tools. |
| LOW | apps/web/src/core/settings.css:229, 546 and apps/web/src/onboarding.css:599 | The initial upload and SDK columns ended 93px apart. Copy feedback and press motion varied between controls. | The initial upload area balances the two columns. Copy uses the shared icon transition. Guide controls have restrained press feedback. | The alignment adapts when a draft opens. Feedback respects reduced motion. |

## Round 2 · Interaction checks

All five tests in `tests/e2e/critique-settings.spec.ts` passed on the Ubuntu Chromium candidate in 7.1 seconds. They cover keyboard preview and pinning, retaining key restrictions across types, the transcript upload after a CSV draft, validation with six rejected records and paged audit history with the role guide.

Additional isolated browser checks at 320px and 1440px covered workspace name and slug, adding a member, cancelling a role change, a failed removal, cancelling revocation, one-time key focus and copy, all eight provider choices, connection and webhook details, disconnect cancellation, failed-import retry, endpoint copy and all ten helper previews. The write requests and clipboard were intercepted. No shared workspace changes were made.

## Round 3 · Rendered critique

1. **First question.** General shows the current workspace, appearance preview and guide entry. Members explains who can do what. Keys, Audit and Sources each give the next available action. The first guide step offers a theme and a way to skip.
2. **Alignment.** At 1440, 768 and 390px the General, Members and Sources inspections each ended with zero failures or warnings. Members originally had a 688px blank stretch at tablet width. The role guide now occupies that space.
3. **Color.** The selected theme uses a check. Helper selection has a background, name, prompt and pressed state. Copy feedback changes icon. Color carries no essential status by itself.
4. **Data.** The appearance preview reflects actual preferences. The editable sample identifies the destination workspace. Import receipts separate accepted, duplicate and rejected counts. Structured text, HTTP methods and permission identifiers retain monospace styling.
5. **Absence.** Empty API keys and audit log each retained two whitespace warnings below the compact panel, including a 44% empty region at desktop width. Keeping actions beside the explanation avoids implying nonexistent activity. Loading, failure and empty states remain distinct.
6. **Visual emphasis.** These screens contain no charts. The one 50px title warning belongs to the full-screen welcome step. In-app titles retain the denser hierarchy. The drop zone stays flat, with a dashed boundary and visible drag and focus states.
7. **Small screens and motion.** The helper, start-path, connector and sample views showed no horizontal document overflow at 320, 390, 768, 1060 or 1440px. Edit and key dialogs also passed through 1060px. Short screens scroll vertically. The copy check transitioned over 300ms at normal motion and changed directly in reduced motion.

The [combined run](rounds.md) recovered the 1440 px Create key dialog capture after the shared server rate limit cleared. The mobile test verified the final hit areas and activation of the scope labels. Physical devices, assistive software, real provider credentials, OS clipboard permissions and live destructive actions were outside this pass.

**Approve** for the inspected web flows with the capture and device limits above.
