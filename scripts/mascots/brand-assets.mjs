// Companion to render-brand.sh. Use the actual face styles in the still artwork
// so the app tile, setup screen and workspace share the same expression.
import { copyFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const work = process.argv[2];
const web = "apps/web/src/brand";
const desktop = "desktop/assets";
for (const dir of [web, desktop]) {
  await copyFile(join(work, "span.webp"), join(dir, "span.webp"));
}
await copyFile(join(web, "mascot.css"), join(desktop, "mascot.css"));
const css = await readFile(join(web, "mascot.css"), "utf8");
const template = await readFile("desktop/renderer/index.html", "utf8");
const face = template.match(/<span class="span-mascot"[\s\S]*?<\/span>\s*<\/span>\s*<\/span>/)?.[0];
if (!face) throw new Error("Missing desktop mascot");
const png = async (file) => "data:image/png;base64," + (await readFile(file)).toString("base64");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1024, height: 1024 } });
  await page.setContent(`<!doctype html><style>${css}
    body { margin:0 }
    .span-mascot {width:100vw}
    .span-turn {background: url(${await png(join(work, "hero.png"))}) center/cover}
  </style>${face}`);
  const full = join(desktop, "mark.png");
  await page.screenshot({ path: full, omitBackground: true });
  await page.setViewportSize({ width: 256, height: 256 });
  await page.screenshot({ path: "apps/web/public/mark.png", omitBackground: true });
  const tile = await readFile(join(desktop, "icon.svg"), "utf8");
  await page.setViewportSize({ width: 1024, height: 1024 });
  await page.setContent(
    "<!doctype html><style>body{margin:0}</style>" + tile.replace("mark.png", await png(full)),
  );
  await page.screenshot({ path: join(desktop, "icon.png"), omitBackground: true });
} finally {
  await browser.close();
}
