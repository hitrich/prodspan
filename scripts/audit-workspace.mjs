// Read-only inspection of the real demo. Use only with synthetic data.
// The report records visible labels, hit areas and dimensions for every rendered
// control, including those below the fold. It never submits a form or clicks a row.
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const out = process.argv[2] || "test-results/review";
const baseURL = process.env.BASE_URL || "http://127.0.0.1:3000";
const growthOnly = process.argv.includes("--growth");
const growth = [
  "radar",
  "radar?tab=rejected_generic",
  "pivot",
  "launch",
  "launch?tab=clips",
  "launch?tab=ops",
  "launch?tab=timeline",
  "briefing",
];
const pages = [
  "overview",
  "surfaces",
  "signals",
  "issues/01950000-0000-7000-8000-000000000101",
  "strategy",
  "bets",
  "competitors",
  "competitors?tab=diffs",
  "rules",
  "rules/new",
  "briefing",
  "radar",
  "pivot",
  "launch",
  "settings/ai",
  "ai/inbox",
  "sources",
  "settings",
  "settings?tab=keys",
  "overview?welcome=1",
  "missing-page",
];
const viewports = [
  [1440, 900],
  [768, 1024],
  [390, 844],
  [320, 640],
];
const review = [];
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
  for (const [width, height] of viewports) {
    const page = await browser.newPage({
      baseURL,
      viewport: { width, height },
      hasTouch: width <= 768,
      timezoneId: "UTC",
      locale: "en-US",
    });
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(30000);
    let errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (r.url().startsWith(baseURL + "/v1/") && r.status() >= 400) {
        errors.push(r.status() + " " + new URL(r.url()).pathname);
      }
    });
    await page.goto("/overview");
    const env = await page.evaluate(async () => (await fetch("/v1/auth/me")).json());
    if (!env.demo) throw Error("This diagnostic expects the seeded demo.");
    async function capture(name) {
      await page.evaluate(() => document.fonts.ready);
      const id = width + "-" + name;
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      );
      const findings = await page.evaluate(() => {
        const shown = (el) =>
          el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
          el.getClientRects().length &&
          !el.closest("[inert]");
        const desc = (el) =>
          el.getAttribute("aria-label") ||
          el.labels?.[0]?.innerText?.trim() ||
          el.innerText?.trim() ||
          el.title ||
          el.getAttribute("placeholder") ||
          "";
        const rect = (el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y, width, height].map(Math.round);
        };
        const scope = document.querySelector("dialog:modal,[role=dialog][aria-modal=true]") || document;
        const controls = [
          ...scope.querySelectorAll(
            "button,a[href],summary,input,select,textarea,[contenteditable=true],[tabindex],[role=button],[role=option],[role=tab]",
          ),
        ]
          .filter((el) => shown(el) && !el.matches("main"))
          .map((el) => {
            const [x, y, w, h] = rect(el);
            const cx = x + w / 2,
              cy = y + h / 2;
            const top =
              cx > 0 && cx < innerWidth && cy > 0 && cy < innerHeight
                ? document.elementFromPoint(cx, cy)
                : null;
            const covers = top && !el.contains(top) && !top.contains(el);
            return {
              kind: el.getAttribute("role") || el.localName,
              label: desc(el).replace(/\s+/g, " ").slice(0, 70),
              class: el.classList[0],
              x,
              y,
              w,
              h,
              disabled: el.matches(":disabled,[aria-disabled=true]") || undefined,
              coveredBy: covers ? top.classList[0] || top.localName : undefined,
            };
          });
        const scrollers = [
          ...document.querySelectorAll(
            "body,#workspace-content,.page,dialog,.rail,header,.topbar,.panel,.popup,.chrome-command,main",
          ),
        ]
          .filter((el) => shown(el) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
          .map((el) => [el.localName, el.classList[0], el.scrollWidth - el.clientWidth]);
        // A mobile grid can fit its scroll container while overflowing the
        // next row. Include rows below the fold and report the first bad cell.
        const overlaps = [...scope.querySelectorAll("tbody tr")].flatMap((row) => {
          const next = row.nextElementSibling;
          if (!next || !shown(row) || !shown(next)) return [];
          const limit = next.getBoundingClientRect().top;
          return [...row.cells].filter(shown).flatMap((cell) => {
            const spill = cell.getBoundingClientRect().bottom - limit;
            return spill > 2 ? [[row.rowIndex, cell.cellIndex, Math.ceil(spill)]] : [];
          });
        });
        const motion = document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations === Infinity)
          .map((a) => a.animationName || "script");
        return { controls, scrollers, overlaps, motion };
      });
      review.push({ id, ...findings, errors });
      errors = [];
      console.log(
        id,
        findings.controls.length,
        JSON.stringify(findings.scrollers),
        JSON.stringify(findings.motion),
        JSON.stringify(findings.overlaps),
      );
      await page.screenshot({ path: out + "/" + id + ".png", animations: "disabled" });
    }
    for (const route of growthOnly ? growth : pages) {
      await page.goto("/" + route, { waitUntil: "networkidle" });
      await page.locator("h1:visible").first().waitFor();
      const name = route.startsWith("issues/")
        ? "issue"
        : route.includes("?")
          ? route.includes("welcome")
            ? "welcome"
            : route.replace("?tab=", "-")
          : route.replace("/", "-");
      if (name === "settings-keys") {
        await page.getByRole("button", { name: "Create key", exact: true }).first().click();
        const form = page.getByRole("dialog", { name: "Create API key" });
        await form.locator("summary").click();
        await form.getByLabel("Enterprise SSO", { exact: true }).waitFor();
      }
      await capture(name);
      if (growthOnly && (name === "launch" || name === "launch-clips")) {
        const table = page.getByRole("table", {
          name: name === "launch" ? "Campaign performance" : "Hook performance",
        });
        await table.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
        await capture(name + "-data");
      }
      if (growthOnly && name === "radar") {
        await page.getByRole("table", { name: "Market opportunities" }).getByRole("button").first().click();
        await page.locator(".radar-citations figure").first().waitFor();
        await capture("radar-dossier");
      }
      if (name === "welcome") await page.getByRole("button", { name: "Skip guide" }).click();
    }
    if (growthOnly) {
      await page.close();
      continue;
    }
    await page.goto("/overview", { waitUntil: "networkidle" });
    const close = async () => {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(180);
    };
    for (const [shortcut, name] of [
      ["Control+k", "commands"],
      ["?", "shortcuts"],
      ["Control+Shift+d", "sharing"],
    ]) {
      await page.keyboard.press(shortcut);
      const label = {
        commands: "Search or run a command",
        shortcuts: "Keyboard shortcuts",
        sharing: "Build a shareable URL",
      }[name];
      await page.getByRole("dialog", { name: label, exact: true }).waitFor();
      await capture(name);
      await close();
    }
    if (width <= 760) {
      await page.getByLabel("Open navigation").click();
      await page.locator(".rail").waitFor();
      await capture("navigation");
    }
    for (const [trigger, name] of [
      [".workspace-switch", "workspace"],
      [".identity", "account"],
    ]) {
      await page.locator(trigger).click();
      await page.locator(".popup").waitFor();
      await capture(name);
      await close();
    }
    await page.close();
  }
} finally {
  await writeFile(out + "/controls.json", JSON.stringify(review, null, 2));
  await browser.close();
}
const controls = review.flatMap((r) => r.controls);
console.log(
  review.length,
  "screens",
  controls.length,
  "control observations",
  review.reduce((n, r) => n + r.errors.length, 0),
  "page errors",
);
