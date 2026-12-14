// Times the website on a real chat.db and samples the browser's memory while it runs.
//
//   npm run build && npm run bench -- path/to/chat.db [contacts.vcf] [--year 2026] [--browser chromium|webkit]
//
// Memory is the summed resident size (RSS) of all the browser's processes, sampled every 100 ms,
// so it includes the browser's own baseline. The WebAssembly heap size is reported separately.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, webkit } from "@playwright/test";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const year = opt("--year", String(new Date().getFullYear()));
const which = opt("--browser", "chromium");
const [db, vcf] = args.map((p) => resolve(p));
if (!db || !existsSync(db)) { console.error("usage: npm run bench -- path/to/chat.db [contacts.vcf] [--year YYYY] [--browser chromium|webkit]"); process.exit(1); }
if (!existsSync("dist/index.html")) { console.error("run `npm run build` first"); process.exit(1); }

const PORT = 4179;
const server = spawn(process.execPath, ["scripts/serve.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 400));

// KB, summed over rootPid, its descendants, and any other process started from Playwright's browser
// folder (WebKit's web content processes are launched by the system, not as children).
function treeRSS(rootPid) {
  const out = execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss=,command="], { encoding: "utf8" });
  const kids = new Map(), rss = new Map(), counted = new Set();
  for (const line of out.trim().split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/); if (!m) continue;
    const [pid, ppid, r] = [m[1], m[2], m[3]].map(Number);
    rss.set(pid, r); if (!kids.has(ppid)) kids.set(ppid, []); kids.get(ppid).push(pid);
    if (m[4].includes("ms-playwright")) counted.add(pid);
  }
  const stack = [rootPid];
  while (stack.length) { const p = stack.pop(); counted.add(p); stack.push(...(kids.get(p) || [])); }
  let sum = 0; for (const p of counted) sum += rss.get(p) || 0;
  return sum;
}

const type = which === "webkit" ? webkit : chromium;
const browserServer = await type.launchServer();
const rootPid = browserServer.process().pid;
const browser = await type.connect(browserServer.wsEndpoint());
try {
  const page = await browser.newPage();
  const tLoad = Date.now();
  await page.goto(`http://localhost:${PORT}/`);
  await page.locator('#status[data-state="ready"]').waitFor({ timeout: 120_000 });
  const loadMs = Date.now() - tLoad;
  const idleMB = treeRSS(rootPid) / 1024;

  let peak = 0;
  const timer = setInterval(() => { peak = Math.max(peak, treeRSS(rootPid)); }, 100);
  await page.locator("#pickDb").setInputFiles(db);
  if (vcf) await page.locator("#pickVcf").setInputFiles(vcf);
  await page.locator("#year").selectOption(year);
  const t0 = Date.now();
  await page.locator("#goBtn").click();
  await Promise.race([
    page.locator('html[data-result="shown"]').waitFor({ timeout: 600_000 }),
    page.locator("#error").waitFor({ state: "visible", timeout: 600_000 }).then(async () => {
      throw new Error(await page.locator("#error").innerText()); }),
  ]);
  const wall = Date.now() - t0;
  clearInterval(timer);
  const timing = await page.evaluate(() => window.__wrappedTiming);
  console.log(JSON.stringify({
    browser: which, db_mb: Math.round(statSync(db).size / 2 ** 20), year,
    site_load_ms: loadMs, analysis_ms: timing.ms, click_to_report_ms: wall,
    wasm_heap_mb: timing.wasmMB, browser_rss_idle_mb: Math.round(idleMB), browser_rss_peak_mb: Math.round(peak / 1024),
  }, null, 2));
} finally {
  await browser.close();
  await browserServer.close();
  server.kill();
}
