import { test, expect } from "@playwright/test";

test("Task search reaches a page outside the rail and exact actions win over matching keywords", async ({
  page,
}) => {
  await page.goto("/overview");
  const trigger = page.getByRole("button", { name: "Find pages and actions" });
  await trigger.click();
  const search = page.getByRole("combobox", { name: "Search or run a command" });
  const result = page.getByRole("option", { selected: true });
  await search.fill("Product setup");
  await expect(result).toContainText("Product setup");
  await search.fill("import feedback");
  await expect(result).toContainText("Data sources");
  await search.press("Enter");
  await expect(page.getByRole("heading", { name: "Data sources", exact: true })).toBeVisible();
  const collapse = page.getByRole("button", { name: "Collapse navigation" });
  const open = page.getByRole("button", { name: "Open navigation" });
  await collapse.press("Enter");
  await expect(open).toBeFocused();
  await open.press("Enter");
  await expect(collapse).toBeFocused();
});

test("Small screens can filter every inbox status and return to pending suggestions", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/ai/inbox");
  const status = page.getByRole("combobox", { name: "Change status" });
  await expect(status.locator("option")).toHaveCount(7);
  await status.selectOption("approved");
  await expect(page).toHaveURL(/status=approved/);
  await expect(status).toHaveValue("approved");
  const pending = page.getByRole("button", { name: "Needs review", exact: true });
  await expect(pending).toBeInViewport();
  await pending.click();
  await expect(status).toHaveValue("proposed");
  await expect(page.getByRole("button", { name: "Review", exact: true }).first()).toBeVisible();
});

test("The inbox stays usable alongside the review when resized", async ({ page }) => {
  await page.goto("/ai/inbox");
  const table = page.getByRole("table", { name: "Suggestions and decisions" });
  const review = table.getByRole("button", { name: "Review", exact: true }).first();
  await review.click();
  const inspector = page.getByRole("dialog", { name: "Review change" });
  const grip = inspector.getByRole("separator", { name: "Inspector width" });
  await expect(grip).toBeVisible();
  for (const width of [1440, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await grip.press("End");
    await expect
      .poll(() =>
        page.evaluate(() => {
          const list = document.querySelector(".ps-inbox-table")!;
          const top = document.querySelector(".topbar")!;
          const left = document.querySelector(".ps-drawer")!.getBoundingClientRect().left;
          return (
            list.clientWidth > 240 &&
            list.getBoundingClientRect().right <= left &&
            top.getBoundingClientRect().right <= left &&
            top.scrollWidth <= top.clientWidth + 1
          );
        }),
      )
      .toBe(true);
  }
  await grip.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect(review).toBeVisible();
});

test("Competitor risk and the comparison arrive together when product areas load slowly", async ({
  page,
}) => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/v1/surfaces", async (route) => {
    await waiting;
    await route.continue();
  });
  const matrix = page.waitForResponse((res) => res.url().endsWith("/v1/competitors/matrix"));
  try {
    await page.goto("/competitors", { waitUntil: "domcontentloaded" });
    await (await matrix).finished();
    await expect(page.getByRole("button", { name: "Add a note" })).toBeVisible();
    await expect(page.locator('.ps-competitors [aria-label="Loading data"]')).toBeVisible();
    await expect(page.locator(".ps-gap-focus")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.locator(".ps-gap-focus")).toBeVisible();
  await expect(page.locator(".ps-matrix-btn").first()).toBeVisible();
});

test("Issue details include one affected accounts list", async ({ page }) => {
  await page.goto("/issues/01950000-0000-7000-8000-000000000101?tab=attributes");
  const impact = page.getByRole("list", { name: "Highest annual recurring revenue by affected account" });
  await expect(impact).toHaveCount(1);
  await expect(impact).toBeVisible();
});
