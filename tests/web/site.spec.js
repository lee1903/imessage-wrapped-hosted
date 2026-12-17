// End-to-end tests of the website against the synthetic fixture (tests/fixture.py).
// The key privacy test: once files are chosen, the page makes zero network requests.
import { expect, test } from "@playwright/test";
import { copyFileSync, readFileSync } from "node:fs";

const FX = "tests/.fixtures/";

// Collects every request (page, iframe and worker) and every CSP violation reported to the console.
function watch(page) {
  const w = { requests: [], csp: [], errors: [] };
  page.context().on("request", (r) => w.requests.push(r.url()));
  // Only real CSP reports. (A missing analytics script logs "Refused to execute… MIME type", which isn't one.)
  const isCsp = (t) => /Content[- ]Security[- ]Policy/i.test(t);
  page.on("console", (m) => { if (isCsp(m.text())) w.csp.push(m.text()); });
  page.on("pageerror", (e) => w.errors.push(String(e)));
  page.on("worker", (wk) => wk.on("console", (m) => { if (isCsp(m.text())) w.csp.push(m.text()); }));
  return w;
}
// blob: and data: are in-memory reads (WebKit reads File slices through blob: URLs), not network.
const network = (urls) => urls.filter((u) => !/^(blob|data):/.test(u));

async function ready(page) {
  await page.goto("/");
  await expect(page.locator("#status")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
}
async function make(page, { db = "chat.db", vcf = "contacts.vcf", year = "2026" } = {}) {
  await page.locator("#pickDb").setInputFiles(FX + db);
  if (vcf) await page.locator("#pickVcf").setInputFiles(FX + vcf);
  await page.locator("#year").selectOption(year);
  await page.locator("#goBtn").click();
}
const report = (page) => page.frameLocator("#report");

test("loads under the CSP with no violations or errors", async ({ page }) => {
  const w = watch(page);
  await ready(page);
  await expect(page.locator("h1")).toContainText("Your year");
  await expect(page.locator("#privacy")).toContainText("How your data stays private");
  // Link preview: the summary slide, with a description.
  expect(await page.locator('meta[property="og:image"]').getAttribute("content")).toMatch(/img\/sample-summary\.jpg$/);
  expect(await page.locator('meta[property="og:description"]').getAttribute("content")).toBeTruthy();
  // Site icons: real image files, at the paths search engines look for.
  for (const path of ["/favicon.ico", "/favicon-192.png", "/apple-touch-icon.png"]) {
    await expect(page.locator(`link[href="${path.slice(1)}"]`)).toHaveCount(1);
    const r = await page.request.get(path);
    expect(r.status()).toBe(200);
    expect(r.headers()["content-type"]).toMatch(/^image\//);
  }
  // The three sample slides load (from this site).
  const imgs = page.locator(".showcase img");
  await expect(imgs).toHaveCount(3);
  for (const i of await imgs.all()) await expect.poll(() => i.evaluate((el) => el.complete && el.naturalWidth)).toBe(675);
  await expect(page.locator('a[href="https://github.com/lee1903/imessage-wrapped-hosted"]').first()).toBeVisible();
  expect(w.csp).toEqual([]);
  expect(w.errors).toEqual([]);
  // Everything comes from this site.
  for (const u of network(w.requests)) expect(new URL(u).origin).toBe(new URL(page.url()).origin);
  // The worker's own fetches are observed too, so "zero requests" in the next test means something.
  const paths = network(w.requests).map((u) => new URL(u).pathname);
  for (const p of ["/pyodide/pyodide.asm.wasm", "/pyodide/tzdata-2025.3-py2.py3-none-any.whl", "/imwrapped/stats.py",
                   "/imwrapped/report/report.html", "/imwrapped/fonts/BricolageGrotesque-latin.woff2"])
    expect(paths).toContain(p);
});

test("makes the report with zero network requests after files are chosen", async ({ page }) => {
  const w = watch(page);
  await ready(page);
  await page.waitForLoadState("networkidle");
  const before = w.requests.length;
  await make(page);
  await expect(page.locator("#result")).toBeVisible();
  await expect(report(page).locator(".slide.active")).toBeVisible();
  await expect(report(page).locator("html")).toHaveAttribute("data-ready", "1");
  // Move through every slide so all of it renders.
  const n = Number(await report(page).locator("html").getAttribute("data-slides"));
  expect(n).toBeGreaterThan(10);
  await report(page).locator("#story").click(); // the story gets key presses once it has focus; this also moves to slide 2
  for (let i = 2; i < n; i++) await page.keyboard.press("ArrowRight");
  await expect(report(page).locator(".slide.active")).toHaveAttribute("aria-label", new RegExp(`^Slide ${n} of`));
  await expect(report(page).locator("#slides")).toContainText("Alice"); // contacts were applied
  await expect(report(page).locator("#slides")).toContainText("group joke one");
  await expect(report(page).locator("#zipBtn")).toBeHidden(); // the website has its own download buttons
  // In-page links don't navigate, so page analytics has nothing to report.
  const url = page.url();
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" })); // the nav is replaced while the story is on screen
  await page.locator('nav a[href="#privacy"]').click();
  await page.locator('a[href="#steps"]').click();
  expect(page.url()).toBe(url);
  expect(network(w.requests.slice(before))).toEqual([]);
  expect(w.csp).toEqual([]);
  expect(w.errors).toEqual([]);
});

test("works offline once ready", async ({ page, context }) => {
  await ready(page);
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await make(page);
  await expect(page.locator("#result")).toBeVisible();
  await expect(report(page).locator("#slides")).toContainText("Alice Example");
  await context.setOffline(false);
});

test("downloads a self-contained HTML report", async ({ page }, testInfo) => {
  const w = watch(page);
  await ready(page);
  await make(page);
  await expect(page.locator("#result")).toBeVisible();
  const before = w.requests.length;
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator("#dlHtml").click()]);
  expect(dl.suggestedFilename()).toBe("imessage-wrapped-2026.html");
  const html = readFileSync(await dl.path(), "utf8");
  expect(html).toContain("window.__WRAPPED_DATA__=");
  expect(html).toContain("Alice Example");
  expect(html).not.toMatch(/(src|href)\s*=\s*["']?(https?:)?\/\//i);
  expect(html).not.toMatch(/<link/i);
  expect(network(w.requests.slice(before))).toEqual([]);

  // Opened on its own (as people do with the download or the command line's report), it has an
  // "All slides" button that saves the zip with no network at all.
  const solo = await page.context().newPage();
  const soloReqs = [];
  solo.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) soloReqs.push(r.url()); });
  const file = testInfo.outputPath("imessage-wrapped-2026.html"); // downloads are saved without an extension
  copyFileSync(await dl.path(), file);
  await solo.goto("file://" + file);
  await expect(solo.locator("html")).toHaveAttribute("data-ready", "1");
  await expect(solo.locator("#zipBtn")).toBeVisible();
  const [zipDl] = await Promise.all([solo.waitForEvent("download", { timeout: 90_000 }), solo.locator("#zipBtn").click()]);
  expect(zipDl.suggestedFilename()).toBe("imessage-wrapped-2026-slides.zip");
  const zip = readFileSync(await zipDl.path());
  expect(zip.readUInt16LE(zip.length - 22 + 10)).toBe(Number(await solo.locator("html").getAttribute("data-slides")));
  expect(soloReqs).toEqual([]);
});

test("downloads all slides as PNGs in a zip", async ({ page }) => {
  const w = watch(page);
  await ready(page);
  await make(page);
  await expect(report(page).locator("html")).toHaveAttribute("data-ready", "1");
  const n = Number(await report(page).locator("html").getAttribute("data-slides"));
  const before = w.requests.length;
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), page.locator("#dlZip").click()]);
  expect(dl.suggestedFilename()).toBe("imessage-wrapped-2026-slides.zip");
  const zip = readFileSync(await dl.path());
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  // End-of-central-directory record: number of entries.
  expect(zip.readUInt16LE(zip.length - 22 + 10)).toBe(n);
  // First entry is a 1080x1920 PNG.
  const nameLen = zip.readUInt16LE(26), png = zip.subarray(30 + nameLen);
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
  expect(network(w.requests.slice(before))).toEqual([]);
  expect(w.csp).toEqual([]);
});

test("saves the current slide as a PNG", async ({ page }) => {
  await ready(page);
  await make(page);
  await expect(report(page).locator("html")).toHaveAttribute("data-ready", "1");
  const [dl] = await Promise.all([page.waitForEvent("download"), report(page).locator("#pngBtn").click()]);
  expect(dl.suggestedFilename()).toBe("imessage-wrapped-01.png");
  expect(readFileSync(await dl.path()).subarray(1, 4).toString()).toBe("PNG");
});

test("opens a top group chat's own Wrapped, and downloads just that", async ({ page }) => {
  const w = watch(page);
  await ready(page);
  await page.waitForLoadState("networkidle");
  const before = w.requests.length;
  await make(page);
  const rep = report(page), stories = page.locator("#stories button"), active = rep.locator(".slide.active");
  await expect(rep.locator("html")).toHaveAttribute("data-ready", "1");
  await expect(stories).toHaveText(["Your 2026", "Test Group", "(415) 555-0104, Bob"]);
  await expect(stories.first()).toHaveAttribute("aria-pressed", "true");

  // The last slide of the main story is the menu. It isn't an image to save.
  await rep.locator("#story").click(); // gives it keyboard focus
  await page.keyboard.press("End");
  await expect(active.locator(".pick")).toHaveCount(2);
  await expect(rep.locator("#pngBtn")).toBeHidden();
  await active.locator(".pick").first().focus();
  await page.keyboard.press("Space");
  await expect(active).toContainText("Test Group");
  await expect(stories.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(active).toContainText(/Test Group\s*Wrapped\s*2026\s*The group chat's year in texts\./);
  await expect(page.locator("#result h2")).toHaveText("Test Group 2026 Wrapped");
  const text = await rep.locator("#slides").textContent();
  expect(text).toContain("funniest people in the chat");
  expect(text).not.toMatch(/sticker|hype/i);

  // Downloads follow the open story.
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator("#dlHtml").click()]);
  expect(dl.suggestedFilename()).toBe("imessage-wrapped-test-group-2026.html");
  const html = readFileSync(await dl.path(), "utf8");
  expect(html).toContain("my group joke");
  expect(html).not.toContain("hi day 10"); // from a one-on-one chat
  const n = Number(await rep.locator("html").getAttribute("data-slides"));
  const [zipDl] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), page.locator("#dlZip").click()]);
  expect(zipDl.suggestedFilename()).toBe("imessage-wrapped-test-group-2026-slides.zip");
  const zip = readFileSync(await zipDl.path());
  expect(zip.readUInt16LE(zip.length - 22 + 10)).toBe(n);

  // Back goes to the menu; the page's buttons work too.
  await rep.locator("#backBtn").click();
  await expect(active.locator(".pick")).toHaveCount(2);
  await stories.nth(2).click();
  await expect(active).toContainText("(415) 555-0104, Bob");
  await stories.first().click();
  await expect(active).toContainText("Your year in texts");
  await expect(page.locator("#result h2")).toHaveText("Your 2026 Wrapped");
  await expect(rep.locator("#backBtn")).toBeHidden();
  expect(network(w.requests.slice(before))).toEqual([]);
  expect(w.csp).toEqual([]);
  expect(w.errors).toEqual([]);
});

test("the header offers the Wrappeds and downloads once you scroll past them", async ({ page }) => {
  await ready(page);
  const top = page.locator("#topResult"), brand = page.locator(".brand");
  await expect(top).toBeHidden();
  await make(page);
  await expect(report(page).locator("html")).toHaveAttribute("data-ready", "1");
  await expect(page.locator("#stories button").first()).toBeInViewport();
  await expect(top).toBeHidden(); // the controls above the story are still on screen
  await expect(brand).toBeVisible();

  // With the whole story on screen, the header has them, whatever the window's height.
  for (const height of [600, 720, 900, 1100]) {
    await page.setViewportSize({ width: 1280, height });
    await page.locator("#stories").evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(top).toBeHidden();
    await page.locator(".frame-wrap").evaluate((e) => e.scrollIntoView({ block: "end", behavior: "instant" }));
    await expect(top).toBeVisible();
  }
  await expect(brand).toBeHidden();
  const pills = top.locator(".story-btn");
  await expect(pills).toHaveText(["Your 2026", "Test Group", "(415) 555-0104, Bob"]);
  await pills.nth(1).click();
  await expect(report(page).locator(".slide.active")).toContainText("Test Group");
  await expect(pills.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#stories button").nth(1)).toHaveAttribute("aria-pressed", "true");
  // The download button opens a menu; Escape, or a click in the story, closes it.
  const menu = page.locator("#dlMenu"), dlBtn = page.locator("#dlMenuBtn");
  await expect(menu).toBeHidden();
  await dlBtn.click();
  await expect(menu.locator("button")).toHaveText(["Download HTML", "Download slides (.zip)"]);
  await expect(dlBtn).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await dlBtn.click();
  await report(page).locator("#story").click();
  await expect(menu).toBeHidden();
  await dlBtn.click();
  const [dl] = await Promise.all([page.waitForEvent("download"), top.locator(".js-dl-html").click()]);
  await expect(menu).toBeHidden();
  await dlBtn.click();
  expect(dl.suggestedFilename()).toBe("imessage-wrapped-test-group-2026.html");
  const [zip] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), top.locator(".js-dl-zip").click()]);
  expect(zip.suggestedFilename()).toBe("imessage-wrapped-test-group-2026-slides.zip");
  await expect(menu).toBeHidden();
  await expect(top.locator(".js-dl-zip")).toHaveText("Download slides (.zip)"); // the label comes back
  await expect(page.locator("#dlZip")).toHaveText("Download slides (.zip)");

  // Past the story, the usual header returns. (A short window, so the story is off screen at the footer.)
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.locator(".foot").evaluate((e) => e.scrollIntoView({ behavior: "instant" }));
  await expect(top).toBeHidden();
  await expect(brand).toBeVisible();
});

test("explains wrong files", async ({ page }) => {
  await ready(page);
  await page.locator("#pickDb").setInputFiles(FX + "not-sqlite.db");
  await expect(page.locator("#error")).toContainText("That's not chat.db");
  await expect(page.locator("#goBtn")).toBeDisabled();

  // Contacts are required: chat.db alone isn't enough.
  await page.locator("#pickDb").setInputFiles(FX + "chat.db");
  await expect(page.locator("#goBtn")).toBeDisabled();
  await page.locator("#pickVcf").setInputFiles(FX + "contacts.vcf");
  await expect(page.locator("#goBtn")).toBeEnabled();

  await make(page, { db: "other.db" }); // a SQLite file, but not from Messages
  await expect(page.locator("#error")).toContainText("not the one Messages uses");
  await expect(page.locator("#goBtn")).toBeEnabled();

  await make(page, { year: "2021" });
  await expect(page.locator('#progress [data-stage="crunching"]')).toHaveText("Generating your iMessage Wrapped 2021");
  await expect(page.locator("#error")).toContainText("No messages that year");
  await expect(page.locator("#error")).toContainText("2021");

  await page.locator("#pickDb").setInputFiles({ name: "chat.db-wal", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await expect(page.locator("#error")).toContainText("Pick chat.db instead");
});

test("scrolls to the button once both files are in, then past the progress box", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 700 });
  await ready(page);
  const box = (sel) => page.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, gap: innerHeight - r.bottom }; });
  await page.locator("#slotDb").evaluate((e) => e.scrollIntoView({ block: "end", behavior: "instant" }));
  const y = await page.evaluate(() => scrollY);
  await page.locator("#pickDb").setInputFiles(FX + "chat.db");
  await expect(page.locator("#slotDb")).toHaveAttribute("data-filled", "true");
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => scrollY)).toBe(y); // one file isn't enough
  expect((await box("#goBtn")).gap).toBeLessThan(0);
  await page.locator("#pickVcf").setInputFiles(FX + "contacts.vcf");
  await expect.poll(async () => Math.round((await box(".offline-tip")).gap)).toBe(40);
  expect((await box("#goBtn")).top).toBeGreaterThan(52); // clear of the nav bar

  // Keep the worker from answering, so the progress box stays up.
  await page.evaluate(() => { Worker.prototype.postMessage = () => {}; });
  await page.locator("#goBtn").evaluate((b) => b.click());
  await expect.poll(async () => Math.round((await box("#progress")).gap)).toBe(64);
});

test("supports drag and drop, sorting files by content", async ({ page }) => {
  await ready(page);
  const files = [["contacts.vcf", "text/vcard"], ["chat.db", "application/octet-stream"]].map(([n, t]) =>
    ({ name: n, type: t, b64: readFileSync(FX + n).toString("base64") }));
  const dt = await page.evaluateHandle((files) => {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
    return dt;
  }, files);
  // Both files dropped on step 1's box: each still lands in the right place.
  await page.locator("#slotDb").dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.locator("#slotDb")).toHaveAttribute("data-filled", "true");
  await expect(page.locator("#slotVcf")).toHaveAttribute("data-filled", "true");
  await expect(page.locator("#goBtn")).toBeEnabled();
});

test("sample slides are a fanned row on desktop, not a swipeable one", async ({ page }) => {
  await page.goto("/");
  const row = page.locator(".showcase");
  expect(await row.evaluate((r) => r.scrollWidth <= r.clientWidth)).toBe(true);
  expect(await row.getAttribute("tabindex")).toBeNull();
  await expect(page.locator(".showcase-dots")).toBeHidden();
  // the outer slides are still tilted
  expect(await page.locator(".showcase .s-left").evaluate((i) => getComputedStyle(i).transform)).not.toBe("none");
  // the summary slide comes first in the page but sits in the middle
  const x = await page.locator(".showcase img").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
  expect(x[1]).toBeLessThan(x[0]);
  expect(x[0]).toBeLessThan(x[2]);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  test.skip(({ browserName }) => browserName !== "webkit", "isMobile is WebKit/Chromium-specific; one is enough");
  test("asks to use a Mac", async ({ page }) => {
    const w = watch(page);
    await page.goto("/");
    await expect(page.locator("#phone")).toBeVisible();
    await expect(page.locator("#phone")).toContainText("Open this on your Mac");
    await expect(page.locator("#steps")).toBeHidden();
    await expect(page.locator("#sendLink")).toBeVisible();
    await expect(page.locator("#sendLink")).toHaveText("Send link to my Mac");
    await expect(page.locator("#status")).toBeHidden();
    // Python isn't downloaded on phones.
    await page.waitForLoadState("networkidle");
    expect(w.requests.filter((u) => u.includes("/pyodide/"))).toEqual([]);
  });
  test("sample slides swipe one at a time, starting on the summary slide", async ({ page }) => {
    await page.goto("/");
    const row = page.locator(".showcase");
    const centred = () => row.evaluate((r) => {
      const mid = r.getBoundingClientRect().left + r.clientWidth / 2;
      return [...r.querySelectorAll("img")].findIndex((i) => { const b = i.getBoundingClientRect(); return Math.abs(b.left + b.width / 2 - mid) < 2; });
    });
    const dots = () => page.locator(".showcase-dots i").evaluateAll((d) => d.map((x) => x.classList.contains("on")));
    await expect(page.locator(".showcase-dots")).toBeVisible();
    expect(await centred()).toBe(0);
    await expect(page.locator(".showcase img").first()).toHaveAttribute("src", /sample-summary/);
    expect(await dots()).toEqual([true, false, false]);
    // each slide is most of the screen wide, and the page itself doesn't scroll sideways
    expect(await page.locator(".showcase img").nth(1).evaluate((i) => i.getBoundingClientRect().width / innerWidth)).toBeGreaterThan(0.65);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await row.evaluate((r) => r.scrollBy({ left: 10_000 }));
    await expect.poll(centred).toBe(2);
    await expect.poll(dots).toEqual([false, false, true]);
  });
  test("Send link to my Mac opens the share sheet with just the page's link", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "share", { configurable: true, value: async (d) => { window.__shared = d; } });
    });
    await page.goto("/#privacy");
    await page.locator("#sendLink").click();
    const shared = await page.waitForFunction(() => window.__shared).then((h) => h.jsonValue());
    expect(shared).toEqual({ title: "iMessage Wrapped", url: new URL("/", page.url()).href });
  });
  test("Send link to my Mac copies the link where there's no share sheet", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } });
    });
    await page.goto("/");
    await page.locator("#sendLink").click();
    await expect(page.locator("#sendLink")).toHaveText("Link copied");
    await expect(page.locator("#sendNote")).toContainText("open it on your Mac");
    expect(await page.evaluate(() => window.__copied)).toBe(new URL("/", page.url()).href);
  });
});
