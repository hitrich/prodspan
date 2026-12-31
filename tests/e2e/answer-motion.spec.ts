import { expect, type Page, test } from "@playwright/test";

async function openAnswer(
  page: Page,
  helper: string,
  payload: { cardType: string } & Record<string, unknown>,
  citations: object,
) {
  const id = "01950000-0000-7000-8000-000000000857";
  const card = { cardId: helper, cardType: payload.cardType, helperId: helper, verified: true, payload };
  const row = {
    id,
    role: "assistant",
    helper_id: helper,
    model_id: "deterministic",
    content_markdown: "Review the findings.",
    structured_cards: [card],
    citations,
  };
  await page.route("**/v1/expert/threads/" + id, (route) =>
    route.fulfill({ json: { id, helper_id: helper, messages: [row] } }),
  );
  await page.goto("/overview?copilot=open&threadId=" + id);
  return page.getByRole("region", { name: "Completed analysis" });
}

test("Pico compares projected usage groups and previews cached scenarios before selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const answer = await openAnswer(
    page,
    "pico",
    {
      cardType: "pricing_margin_simulator",
      calcEvidenceId: "ev_calc_margin",
      baselineGrossMarginPct: 48,
      projectedGrossMarginPct: 78,
      p90PowerUserMarginPct: -14,
      monthlyAiCogsBeforeUsd: 520,
      monthlyAiCogsAfterUsd: 220,
      inputs: { proposed_overrides: { prompt_cache_hit_rate: 0.85, retry_and_agent_step_multiplier: 1 } },
      sensitivityMatrix3x3: [0, 0.5, 0.9].flatMap((cacheHitRate) =>
        [1, 2, 3].map((retryMultiplier) => ({
          cacheHitRate,
          retryMultiplier,
          grossMarginPct: 100 - 50 * (1 - cacheHitRate) * retryMultiplier,
          monthlyAiCogsUsd: 500 * (1 - cacheHitRate) * retryMultiplier,
        })),
      ),
    },
    { ev_calc_margin: { sourceKind: "calculation", verificationStatus: "verified", excerpt: "AI costs" } },
  );
  const figure = answer.getByRole("figure");
  await expect(figure).toContainText("+30");
  await figure.getByRole("button", { name: /Projected for heavy users/ }).click();
  await expect(figure).toHaveAccessibleName("Projected gross margin by usage");
  await expect(figure).toContainText("−92");
  await figure.getByRole("button", { name: /Heavy users/ }).press("ArrowLeft");
  await expect(figure.getByRole("button", { name: /All users/ })).toHaveAttribute("aria-pressed", "true");
  await figure.getByRole("button", { name: "Back to current vs projected" }).click();
  await expect(figure).toContainText("+30");
  await answer.getByRole("button", { name: "Monthly AI cost" }).click();
  await expect(figure).toContainText("−$300.00");
  await expect(figure).not.toContainText("heavy users");
  await answer.locator("summary").filter({ hasText: "Test a scenario" }).click();
  const grid = answer.getByRole("group", { name: "Choose a cache and retry scenario" });
  const first = grid.getByRole("button").first();
  const cell = grid.getByRole("button", { name: /^50% cache hits, 2×/ });
  const cache = answer.getByRole("spinbutton", { name: "Proposed cache hits (%)" });
  await first.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(cell).toBeFocused();
  await expect(answer.locator(".ps-scenario-reading")).toContainText("$500.00");
  await expect(cache).toHaveValue("85");
  await cell.press("Enter");
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  await expect(cache).toHaveValue("50");
  await expect(answer.getByRole("spinbutton", { name: "Retry multiplier", exact: true })).toHaveValue("2");
});

test("Val's reader skips unverified reports and keeps its keyboard position under reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 680 });
  const signal = {
    sourceKind: "product_signal",
    sourceUri: "/issues/export",
    verificationStatus: "verified",
  };
  const answer = await openAnswer(
    page,
    "val",
    { cardType: "ost_diagnostic", obstacle: "Export stalls", citationIds: ["ev_issue"] },
    {
      ev_issue: { ...signal, sourceKind: "clustered_issue", excerpt: "Stalled export" },
      first: { ...signal, excerpt: "I lost the download." },
      hidden: { ...signal, excerpt: "Withheld report", verificationStatus: "unverified_stripped" },
      second: { ...signal, excerpt: "It stopped at the preview." },
      third: { ...signal, excerpt: "I could not share it.", stalenessDays: 80 },
    },
  );
  const reader = answer.getByRole("slider", { name: "Preview customer report" });
  await expect(reader).toHaveAttribute("aria-valuetext", "1 of 3");
  await reader.press("End");
  await expect(reader).toBeFocused();
  await expect(answer.locator("blockquote")).toHaveText("I could not share it.");
  await reader.press("ArrowLeft");
  await expect(answer.locator("blockquote")).toHaveText("It stopped at the preview.");
  await expect(answer.locator("blockquote span")).not.toHaveCSS("animation-name", "ps-page-turn");
  await answer.getByRole("button", { name: "Previous customer report" }).click();
  await expect(reader).toHaveValue("1");
  await answer.locator("summary").filter({ hasText: "View sources" }).click();
  const filters = answer.getByRole("group", { name: "Filter by source type" });
  await expect(filters.getByRole("button", { name: /Customer feedback/ })).toHaveAttribute(
    "aria-description",
    "1 of 3 may be out of date",
  );
  await expect(answer).not.toContainText("Withheld report");
  expect(await answer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
