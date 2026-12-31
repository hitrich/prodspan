import { expect, test } from "@playwright/test";

test("A pending surface sort preserves the comparison and keyboard position", async ({ page }) => {
  await page.goto("/surfaces");
  const table = page.locator(".surfaces-table");
  const nameSort = table.getByRole("button", { name: "Surface", exact: true });
  const mark = table.getByRole("checkbox", { name: "Compare AI Copilot" });
  await mark.check();
  const ranking = page.locator(".surface-readings .chrome-bar-list .chrome-pill");
  await expect(ranking).toHaveCount(1);
  await expect(ranking).not.toHaveAttribute("style", /width:\s*100%/);
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/v1/surfaces?*sort=*",
    async (route) => {
      await wait;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await nameSort.press("Enter");
    await expect(table.locator("table")).toHaveAttribute("aria-busy", "true");
    await expect(mark).toBeChecked();
    await expect(nameSort).toBeFocused();
  } finally {
    release();
  }
  await expect(table.locator("table")).toHaveAttribute("aria-busy", "false");
  await expect(nameSort).toBeFocused();
  await expect(table.locator("tbody tr").first()).toContainText("AI Copilot");
  await expect(mark).toBeChecked();
  await nameSort.press("Enter");
  await expect(table.locator("tbody tr").last()).toContainText("AI Copilot");
  await expect(nameSort).toBeFocused();
});

test("Linked trend values clear together and leave all chart actions visible", async ({ page }) => {
  await page.goto("/overview?trends=all");
  const tray = page.locator(".metric-tray");
  const plots = tray.getByRole("slider");
  const plot = plots.first();
  await expect(plots).toHaveCount(5);
  await plot.press("End");
  await expect(tray.locator("[role=slider][aria-valuenow='30']")).toHaveCount(5);
  await plot.press("Escape");
  await expect(tray.locator("[role=slider][aria-valuenow='1']")).toHaveCount(5);
  await expect(tray.locator("output:visible")).toHaveCount(0);
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await plot.press("Home");
    await expect
      .poll(() =>
        tray.evaluate((root) => {
          const tip = root
            .querySelector(".trend-guide:not([hidden]) .trend-tip:not([hidden])")
            ?.getBoundingClientRect();
          if (!tip) return false;
          const panel = root.querySelector(".trend-panels > div")!.getBoundingClientRect();
          return (
            tip.left >= panel.left - 1 &&
            tip.right <= panel.right + 1 &&
            tip.top >= panel.top &&
            tip.bottom <= panel.bottom + 1 &&
            [...root.querySelectorAll("button")].every((node) => {
              const r = node.getBoundingClientRect();
              return r.right <= tip.left || r.left >= tip.right || r.top >= tip.bottom || r.bottom <= tip.top;
            })
          );
        }),
      )
      .toBe(true);
    await plot.press("Escape");
  }
  await page.emulateMedia({ forcedColors: "active" });
  const scale = tray.locator(".trend-scale").first();
  await expect(scale).toBeVisible();
  expect(await scale.evaluate((node) => getComputedStyle(node, "::before").visibility)).toBe("hidden");
});

test("A narrow attention row retains its surface and release and fits the review actions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto("/overview");
  const row = page.locator(".feed-row").first();
  await expect(row.locator(".feed-inline-surface")).toHaveText("Enterprise SSO");
  await expect(row.locator(".feed-inline-surface")).toBeVisible();
  await expect(row.locator(".feed-inline-release")).toBeVisible();
  await expect(row.locator(".feed-inline-release")).toHaveText(
    (await row.locator(".feed-release").textContent()) ?? "",
  );
  const actions = row.locator(".ps-diff button");
  await expect(actions.first()).toBeVisible();
  expect(
    await actions.evaluateAll((nodes) => new Set(nodes.map((node) => node.getBoundingClientRect().y)).size),
  ).toBe(1);
});
