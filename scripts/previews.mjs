// Renders the sample slides shown on the landing page from made-up data (scripts/preview_data.py).
//
//   npm run previews        -> web/img/sample-*.jpg
//
// Slides are found by their heading, so this keeps working if slides are added or reordered.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const SLIDES = [
  { file: "sample-left-on-read.jpg", find: "Left on read" },
  { file: "sample-summary.jpg", find: "in texts.", last: true },
  { file: "sample-funniest.jpg", find: "funniest people" },
];

const tmp = mkdtempSync(join(tmpdir(), "imw-previews-"));
const html = join(tmp, "preview.html");
execFileSync("python3", ["scripts/preview_data.py", html], { stdio: "inherit" });
mkdirSync("web/img", { recursive: true });

const browser = await chromium.launch();
// 540x960 CSS pixels at 1.25x = 675x1200 images (shown at about 260px wide, so sharp on retina)
const page = await browser.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 1.25 });
await page.goto("file://" + html);
await page.locator("html[data-ready]").waitFor();
const texts = await page.$$eval("#slides .slide", (els) => els.map((e) => e.textContent));
for (const s of SLIDES) {
  const i = s.last ? texts.length - 1 : texts.findIndex((t) => t.includes(s.find));
  if (i < 0 || !texts[i].includes(s.find)) throw new Error(`no slide containing "${s.find}"`);
  await page.goto(`file://${html}?export=${i + 1}`);
  await page.locator("html[data-ready]").waitFor();
  await page.waitForTimeout(1200); // let the entrance animations finish
  await page.screenshot({ path: join("web/img", s.file), type: "jpeg", quality: 84 });
  console.log(`slide ${i + 1} -> web/img/${s.file}`);
}
await browser.close();
