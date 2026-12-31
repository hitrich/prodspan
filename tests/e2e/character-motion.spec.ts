import { expect, test } from "@playwright/test";
import { crew, ids } from "../../apps/web/src/helpers/crew";

test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Requires the seeded workspace");
test.use({ reducedMotion: "no-preference" });

test("The ten portraits use distinct gestures and settle after replay", async ({ page }) => {
  test.setTimeout(60000);
  const strips = new Set<string>();
  page.on("request", (request) => {
    if (request.url().endsWith("-act.webp")) strips.add(new URL(request.url()).pathname);
  });
  await page.goto("/overview");
  const trigger = page.getByRole("button", { name: "AI helpers", exact: true });
  await expect(trigger).toBeVisible();
  expect(strips.size).toBe(0);
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "AI helpers" });
  const face = dialog.locator(".helper-portrait .helper-figure");
  const styles = await dialog
    .locator(".helper-grid .helper-move")
    .evaluateAll((nodes) => nodes.map((el) => getComputedStyle(el).animationName));
  expect(new Set(styles).size).toBe(ids.length);
  const moves = new Set<string>();
  for (const id of ids) {
    await dialog.getByRole("radio", { name: new RegExp("^" + crew[id].name) }).click();
    await expect(face).toHaveAttribute("data-figure", id);
    const result = await face.evaluate(async (el) => {
      const until = performance.now() + 5000;
      while (!el.hasAttribute("data-reaction") && performance.now() < until)
        await new Promise(requestAnimationFrame);
      const body = el.querySelector(".helper-body")!;
      const animation = body
        .getAnimations()
        .find((a) => a instanceof CSSAnimation && a.animationName === "crew-sculpt");
      if (!animation) throw Error("Missing 3D gesture");
      animation.pause();
      animation.currentTime = Number(animation.effect!.getTiming().duration) * 0.46;
      const style = getComputedStyle(body);
      const move = style.animationName.split(", ").find((name) => name !== "crew-sculpt");
      const position = style.backgroundPosition;
      const frame = new Image();
      frame.src = style.backgroundImage.slice(5, -2);
      await frame.decode();
      animation.play();
      return {
        move,
        position,
        frames: frame.naturalWidth / frame.naturalHeight,
        strip: new URL(frame.src).pathname,
      };
    });
    expect(result.frames).toBe(13);
    expect(result.strip).toBe("/helpers/" + id + "-act.webp");
    expect(result.position).toBe("100% 50%");
    expect(result.move).toMatch(/^crew-/);
    moves.add(result.move!);
  }
  expect(moves.size).toBe(ids.length);
  expect(strips.size).toBe(ids.length);
  await expect(face).not.toHaveAttribute("data-reaction");
  await dialog.getByRole("button", { name: crew.volt.gesture }).press("Enter");
  await expect(face).toHaveAttribute("data-reaction", "play");
  await expect(face).not.toHaveAttribute("data-reaction");
  await dialog.getByRole("button", { name: "Pin Volt" }).click();
  await expect(face).toHaveAttribute("data-reaction", "pin");
  await dialog.getByRole("button", { name: "Pause character motion" }).click();
  await expect(dialog.locator("[data-reaction]")).toHaveCount(0);
  await expect(dialog.locator('[data-animate="true"]')).toHaveCount(0);
  await dialog.getByRole("radio", { name: /^Forge/ }).hover();
  expect(
    await dialog.evaluate((el) =>
      el
        .getAnimations({ subtree: true })
        .some((a) => a instanceof CSSAnimation && a.animationName.startsWith("crew-")),
    ),
  ).toBe(false);
});

test("The welcome characters respond to hover and recover from a missed pose download", async ({ page }) => {
  await page.goto("/overview?welcome=1");
  const welcome = page.locator(".start-art .portrait");
  const center = welcome.locator('[data-figure="orbit"]');
  const bloom = welcome.locator('[data-figure="bloom"]');
  await center.hover();
  await expect(center).toHaveAttribute("data-reaction", "play");
  await page.route("**/helpers/bloom-act.webp", (route) => route.abort(), { times: 1 });
  const missed = page.waitForEvent("requestfailed", (req) => req.url().endsWith("/bloom-act.webp"));
  await bloom.hover();
  await missed;
  await expect(bloom).not.toHaveAttribute("data-reaction");
  await expect(bloom.locator(".helper-body")).toHaveCSS("background-image", /\/helpers\/bloom\.webp/);
  await bloom.click();
  await expect(bloom).toHaveAttribute("data-reaction", "play");
  await page.getByRole("button", { name: "Pause helper motion" }).click();
  await expect(welcome.locator("[data-reaction]")).toHaveCount(0);
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 610 } });
  test("A tap attracts the other helpers, then they look forward again", async ({ page }) => {
    await page.goto("/overview");
    await page.getByRole("button", { name: "AI helpers", exact: true }).tap();
    const first = page.locator(".helper-grid .helper-body").first();
    await page.getByRole("radio", { name: /^Scout/ }).tap();
    await expect(page.locator(".helper-portrait .helper-figure")).toHaveAttribute("data-reaction", "play");
    await expect(first).not.toHaveCSS("background-position", "50% 50%");
    await expect(first).toHaveCSS("background-position", "50% 50%");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("radio", { name: /^Ember/ }).tap();
    await expect(page.locator(".helper-stage [data-animate=true]")).toHaveCount(0);
    await expect(page.locator(".helper-stage [data-reaction]")).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "AI helpers" })).toBeVisible();
  });
});

test("Expert reflects the stream lifecycle and never celebrates a failed answer", async ({ page }) => {
  // Keep this a browser-only exercise. No prompts or changes leave the browser.
  const thread = "01950000-0000-7000-8000-000000000888";
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let count = 0;
  await page.route("**/v1/expert/threads**", async (route) => {
    if (route.request().url().endsWith("/messages")) {
      await gate;
      const body =
        ++count === 1
          ? "event: done\ndata: {}\n\n"
          : 'event: error\ndata: {"message":"No analysis available"}\n\n';
      return route.fulfill({ contentType: "text/event-stream", body });
    }
    return route.fulfill({ json: { id: thread, messages: [] } });
  });
  await page.goto("/overview?copilot=open");
  const avatar = page.locator(".ps-lens .expert-helper .helper-figure");
  const editor = page.getByLabel("Ask product expert");
  await editor.fill("What changed?");
  await editor.press("Enter");
  await expect(avatar).toHaveAttribute("data-mood", "thinking");
  release();
  await expect(avatar).toHaveAttribute("data-mood", "answered");
  await expect(avatar).toHaveAttribute("data-reaction", "answer");
  await editor.fill("Which accounts?");
  await editor.press("Enter");
  await expect(avatar).toHaveAttribute("data-mood", "trouble");
  await expect(avatar).not.toHaveAttribute("data-reaction");
  await expect(editor).toHaveValue("Which accounts?");
});
