import { expect, test } from "@playwright/test";

test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Requires the seeded workspace");

test("The home logo turns toward the pointer, rests and respects the shared motion setting", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/radar");
  const home = page.getByRole("link", { name: "ProdSpan overview" });
  const body = home.locator(".span-turn");
  const mascot = home.locator(".span-mascot");
  await expect(mascot).toHaveAttribute("aria-hidden", "true");
  const poses = await body.evaluate(async (el) => {
    const img = new Image();
    img.src = getComputedStyle(el).backgroundImage.slice(5, -2);
    await img.decode();
    return img.naturalWidth / img.naturalHeight;
  });
  expect(poses).toBe(13);
  await expect
    .poll(() =>
      mascot.evaluate((el) =>
        el
          .getAnimations({ subtree: true })
          .some((a) => a instanceof CSSAnimation && a.animationName === "span-blink"),
      ),
    )
    .toBe(true);
  await home.locator("strong").hover();
  await expect(body).toHaveCSS("background-position", "100% 50%");
  await page.mouse.move(500, 100);
  await expect(body).toHaveCSS("background-position", "50% 50%");
  await page.getByRole("button", { name: "AI helpers", exact: true }).click();
  await page.getByRole("button", { name: "Pause character motion" }).click();
  await page.keyboard.press("Escape");
  await expect(home.locator(".brand")).toHaveAttribute("data-still", "true");
  await home.locator("strong").hover();
  await expect(body).toHaveCSS("background-position", "50% 50%");
  await expect.poll(() => mascot.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await home.press("Enter");
  await expect(page).toHaveURL(/\/overview/);
  await page.reload();
  await expect(home.locator(".brand")).toHaveAttribute("data-still", "true");
});

test("The logo remains a visible, static home link on a narrow touch screen with reduced motion", async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 320, height: 640 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  try {
    await page.goto("/launch?theme=light");
    const home = page.locator(".mobile-brand");
    await expect(home).toHaveAccessibleName("ProdSpan overview");
    await expect(home.locator(".span-mascot")).toBeInViewport();
    await expect(home.locator("strong")).toBeHidden();
    expect(
      await home.locator(".span-mascot").evaluate((el) => el.getAnimations({ subtree: true }).length),
    ).toBe(0);
    await home.tap();
    await expect(page).toHaveURL(/\/overview/);
  } finally {
    await page.close();
  }
});
