import { expect, test } from "@playwright/test";

test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Needs a seeded campaign with funnel events");

const launch =
  process.env.PRODSPAN_CUTROOM_TEST === "1"
    ? "/launch?sample=cutroom"
    : "/launch?blueprintId=01950000-0000-7000-8000-000000004300";

test("Rates use the previous stage and retain the keyboard selection in both views", async ({ page }) => {
  await page.goto(launch);
  const funnel = page.getByRole("region", { name: /Campaign funnel/ });
  const slider = funnel.getByRole("slider", { name: "Inspect funnel stage" });
  const stages = funnel.getByRole("group", { name: "Compare funnel stages" }).getByRole("button");
  const reading = funnel.locator(".stream-reading");
  await expect(stages).toHaveCount(6);
  const counts = (await stages.locator("b").allTextContents()).map((text) =>
    Number(text.replaceAll(",", "")),
  );
  await slider.press("End");
  await expect(stages.last()).toHaveAttribute("aria-pressed", "true");
  await funnel.getByRole("button", { name: "Rates" }).click();
  await expect(slider).toHaveValue("5");
  await expect(stages.last()).toHaveAttribute("aria-pressed", "true");
  await expect(funnel.locator(".stream-column")).toHaveCount(6);
  for (let i = 1; i < counts.length; i++) {
    const rate = (counts[i]! / counts[i - 1]!) * 100;
    const label = await stages.nth(i).locator("b").innerText();
    expect(Math.abs(Number.parseFloat(label) - rate)).toBeLessThanOrEqual(0.056);
  }
  await expect(reading).toContainText(counts[5] + " of " + counts[4] + " paywall visits");
  await slider.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuetext", /^Paywall visits/);
  await stages.nth(4).press("ArrowLeft");
  await expect(stages.nth(3)).toBeFocused();
  await expect(slider).toHaveValue("3");
  await funnel.getByRole("button", { name: "Volume" }).click();
  await expect(stages.nth(3)).toHaveAttribute("aria-pressed", "true");
  await expect(reading.locator("b")).toHaveText(counts[3]!.toLocaleString("en-US"));
  await slider.press("Home");
  await expect(reading).toContainText("Impressions");
});

test.describe("Phone funnel", () => {
  test.use({ hasTouch: true, reducedMotion: "reduce", viewport: { width: 390, height: 840 } });

  test("Tapping a chart column selects the same stage in the wrapped labels", async ({ page }) => {
    await page.goto(launch + "&theme=dark");
    const funnel = page.getByRole("region", { name: /Campaign funnel/ });
    await funnel.getByRole("button", { name: "Rates" }).tap();
    const slider = funnel.getByRole("slider", { name: "Inspect funnel stage" });
    const bounds = await slider.boundingBox();
    for (const [index, label] of [
      [0, "Impressions"],
      [5, "Paid"],
      [2, "Signups"],
    ] as const) {
      await slider.tap({ position: { x: (bounds!.width * (index + 0.5)) / 6, y: bounds!.height / 2 } });
      await expect(slider).toHaveValue(String(index));
      await expect(funnel.locator(".stream-reading")).toContainText(label);
    }
    await funnel.getByRole("button", { name: "Volume" }).tap();
    await expect(funnel.getByRole("button", { name: /^Signups/ })).toHaveAttribute("aria-pressed", "true");
    await expect(funnel.locator(".stream-flow").first()).toHaveCSS("animation-name", "none");
  });
});
