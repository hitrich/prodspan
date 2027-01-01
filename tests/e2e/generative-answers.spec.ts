import { expect, test } from "@playwright/test";

test("Browse all ten specialists with the keyboard without losing a draft", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/overview?copilot=open");
  const rail = page.getByRole("group", { name: "Choose a specialist" });
  const helpers = rail.getByRole("button");
  await expect(helpers).toHaveCount(10);
  const draft = page.getByLabel("Ask product expert", { exact: true });
  await draft.fill("Can we isolate the cause?");
  await helpers.first().press("End");
  await expect(helpers.last()).toHaveAttribute("aria-pressed", "true");
  await expect(helpers.last()).toBeInViewport({ ratio: 0.95 });
  await expect(draft).toHaveValue("Can we isolate the cause?");
  await helpers.last().press("Home");
  await expect(helpers.first()).toHaveAttribute("aria-pressed", "true");
  await expect(helpers.first()).toBeInViewport({ ratio: 0.95 });
  await expect(draft).toHaveValue("Can we isolate the cause?");
  await expect(page.locator(".ps-turn")).toHaveCount(0);
});

test("A saved layout can lead with the agent's finding and only plot cited, verified numbers", async ({
  page,
}) => {
  const thread = "01950000-0000-7000-8000-000000000811";
  const source = {
    sourceKind: "decision_log",
    verificationStatus: "verified",
    sourceUri: "/bets",
    authoritativeNumbers: [
      { entity: "Review links", label: "p50", unit: "days", value: 3 },
      { entity: "Review links", label: "p90", unit: "days", value: 7 },
    ],
  };
  const card = {
    cardId: "schedule",
    verified: true,
    cardType: "lno_outcome_audit",
    payload: { cardType: "lno_outcome_audit" },
    ui: "root = Answer([Insight(), Schedule()])",
  };
  const row = {
    id: thread,
    role: "assistant",
    model_id: "fixture",
    content_markdown: "### Delivery\n- Keep time for review [[ev_calc_review]].",
    structured_cards: [card],
    citations: {
      ev_calc_other: {
        ...source,
        authoritativeNumbers: source.authoritativeNumbers.map((v) => ({ ...v, value: 99 })),
      },
      ev_calc_review: source,
    },
  };
  await page.route("**/v1/expert/threads/" + thread, (route) =>
    route.fulfill({ json: { id: thread, title: "Review links", messages: [row] } }),
  );
  const answer = page.getByRole("region", { name: "Completed analysis" });
  const sections = answer.locator('[data-openui="answer"]');
  await page.goto("/bets?copilot=open&threadId=" + thread);
  await expect(sections.locator(":scope > :first-child")).toHaveClass(/\bps-response\b/);
  await expect(sections.getByRole("listitem")).toContainText("Keep time for review");
  await expect(answer).toContainText("Plan around 3 days");
  await expect(answer).not.toContainText("99 days");

  card.ui = 'root = Answer([Query("unavailable"), Schedule()])';
  await page.reload();
  await expect(sections.locator(":scope > :first-child")).toHaveAccessibleName("Delivery estimate");
  await expect(answer).toContainText("Allow 7 days");
  await expect(answer).toContainText("Keep time for review");

  card.verified = false;
  await page.reload();
  await expect(answer).toContainText("could not be confirmed");
  await expect(sections).toHaveCount(0);
  await expect(answer.getByRole("button", { name: "Review the bet" })).toHaveCount(0);
});

test("A connected helper keeps its proposed action separate from the cited observation", async ({ page }) => {
  const id = "01950000-0000-7000-8000-000000000819";
  const card = {
    cardId: "interview",
    cardType: "ost_diagnostic",
    helperId: "bloom",
    verified: true,
    ui: "root = Answer([Discovery(), Insight()])",
    modelFallback: false,
    payload: { cardType: "ost_diagnostic", obstacle: "Export stalls", citationIds: ["ev_sig_export"] },
  };
  const row = {
    id,
    role: "assistant",
    helper_id: "bloom",
    model_id: "connected-helper",
    content_markdown:
      "The preview stalls before download [[ev_sig_export]].\nQuestion: What did you try after the preview stopped?",
    structured_cards: [card],
    citations: {
      ev_sig_export: {
        sourceKind: "clustered_issue",
        sourceUri: "/issues/export",
        verificationStatus: "verified",
        excerpt: "Export stalls",
      },
    },
  };
  await page.route("**/v1/expert/threads/" + id, (route) =>
    route.fulfill({ json: { id, helper_id: "bloom", title: "Export issue", messages: [row] } }),
  );
  await page.goto("/overview?copilot=open&threadId=" + id);
  const answer = page.locator(".ps-turn[data-helper-id=bloom] .ps-answer");
  await expect(answer.locator("[data-openui]")).toBeVisible();
  await expect(answer).toContainText("What did you try after the preview stopped?");
  await expect(answer).not.toContainText("The preview stalls before download");
  await answer.getByRole("button", { name: "Why", exact: true }).click();
  await expect(answer).toContainText("The preview stalls before download");
  await answer.getByRole("button", { name: "Finished", exact: true }).click();
  await expect(answer).toContainText("last time you finished");
  const edit = answer.getByRole("button", { name: "Edit question" });
  await edit.click();
  const input = answer.getByLabel("Interview question", { exact: true });
  await input.fill("What made the export work?");
  await input.press("Escape");
  await expect(edit).toBeFocused();
  await expect(answer).toContainText("last time you finished");
  await edit.click();
  await input.fill("What made the export work?");
  await input.press("Control+Enter");
  await expect(answer).toContainText("What made the export work?");
  await answer.getByRole("button", { name: "Restore original question" }).click();
  await expect(answer).toContainText("last time you finished");
  await answer.locator("summary").filter({ hasText: "View sources" }).click();
  await expect(answer).toContainText("Answered by connected-helper");
  row.model_id = "deterministic";
  card.modelFallback = true;
  card.ui = "root = Answer([Discovery()])";
  await page.reload();
  await expect(answer).toContainText("This analysis uses workspace data");
  await expect(answer).not.toContainText("What did you try after the preview stopped?");
  await expect(answer.locator(".ps-response")).toHaveCount(0);
});
