import { expect, test } from "@playwright/test";
import type { Evidence, Explore } from "../../apps/web/src/core/models";

const issue = "01950000-0000-7000-8000-000000000101";

test("Reviewing undone answers uses the same page and preserves the original order", async ({ page }) => {
  await page.goto("/signals?mode=ai_traces&from=now-7d");
  const profile = page.getByRole("group", { name: "Filter this page by customer response" });
  const undone = profile.getByRole("button", { name: /^Undone / });
  await expect(undone).toBeVisible();
  const list = page.locator(".trace-list > button");
  const initial = await list.allInnerTexts();
  const matching = initial.filter((row) => row.includes("Undid the result"));
  expect(matching.length).toBeGreaterThan(0);
  await undone.press("Enter");
  await expect(undone).toHaveAttribute("aria-pressed", "true");
  await expect(list).toHaveCount(matching.length);
  expect(await list.allInnerTexts()).toEqual(matching);
  await expect(page.getByRole("progressbar", { name: "Answers reviewed in selection" })).toHaveAttribute(
    "max",
    String(matching.length),
  );
  await undone.press("Enter");
  await expect(list).toHaveCount(initial.length);
  expect(await list.allInnerTexts()).toEqual(initial);
});

test("An account rank opens its linked quotes and search highlights leave the excerpt intact", async ({
  page,
}) => {
  const response = page.waitForResponse(
    (res) => new URL(res.url()).pathname === "/v1/issues/" + issue + "/waterfall",
  );
  await page.goto("/issues/" + issue);
  const { evidence } = (await (await response).json()) as Evidence;
  const quotes = evidence.filter((row) => row.evidence_stage === "qualitative_voice");
  const globex = quotes.filter((row) => row.account_id === "Globex");
  expect(globex.length).toBeGreaterThan(0);
  await page.locator(".issue-rail").getByRole("button", { name: "Read quotes from Globex" }).press("Enter");
  const reader = page.locator(".quote-reader");
  const filter = reader.getByRole("button", { name: /^Globex, / });
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(reader.locator(".quote")).toHaveCount(globex.length);
  const search = reader.getByRole("searchbox", { name: "Search quotes" });
  const excerpt = reader.locator("blockquote").first();
  const original = await excerpt.innerText();
  await search.fill("okTA");
  await expect(excerpt.locator("mark").first()).toHaveText("Okta");
  await expect(excerpt).toHaveText(original);
  await search.fill("[.*");
  await expect(reader.getByText("No customer quotes match this search.")).toBeVisible();
  await search.press("Escape");
  await expect(search).toBeFocused();
  await expect(reader.locator(".quote")).toHaveCount(globex.length);
  await reader.getByRole("button", { name: "All accounts" }).click();
  await expect(reader.locator(".quote")).toHaveCount(quotes.length);
});

test.describe("Touch investigation", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

  test("The quote picker works in a drawer and preserves selections across accounts", async ({ page }) => {
    await page.goto("/signals?drawer=issue:" + issue + "&tab=quotes&theme=dark");
    const reader = page.locator(".quote-reader");
    const globex = reader.getByRole("button", { name: /^Globex, / });
    await globex.tap();
    await expect(globex).toHaveAttribute("aria-pressed", "true");
    const first = reader.locator(".quote").first().getByRole("checkbox");
    await first.tap();
    await reader.getByRole("button", { name: /^Initech, / }).tap();
    await expect(first).toHaveAccessibleName("Initech");
    await expect(first).not.toBeChecked();
    await expect(reader.getByRole("button", { name: "Clear selected quotes" })).toBeVisible();
    await globex.tap();
    await expect(first).toBeChecked();
    await reader.getByRole("button", { name: "Clear selected quotes" }).tap();
    await expect(first).not.toBeChecked();
  });

  test("The peak readout reports the largest visible group in the same interval", async ({ page }) => {
    const response = page.waitForResponse((res) => new URL(res.url()).pathname === "/v1/signals/explore");
    await page.goto("/signals?from=now-7d&tz=UTC&stack=severity&hiddenSeries=info");
    const { histogram } = (await (await response).json()) as Explore;
    const volumes = histogram.map(({ groups }) =>
      Object.entries(groups)
        .filter(([name]) => name !== "info")
        .reduce((sum, [, count]) => sum + count, 0),
    );
    const peak = Math.max(...volumes);
    const interval = volumes.indexOf(peak);
    const counts = Object.entries(histogram[interval]!.groups)
      .filter(([name]) => name !== "info")
      .map(([, count]) => count);
    await page.getByRole("button", { name: /^Inspect peak / }).tap();
    const plot = page.getByRole("slider", { name: /Zoom to a time range/ });
    await expect(plot).toHaveAttribute("aria-valuenow", String(interval + 1));
    await expect(plot.locator(".volume-readout strong").first()).toHaveText(peak.toLocaleString("en-US"));
    await expect(plot.locator(".cursor-leader strong")).toHaveText(
      Math.max(...counts).toLocaleString("en-US"),
    );
  });
});
