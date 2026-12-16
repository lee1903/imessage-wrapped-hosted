// Builds the static site into dist/. No bundler: it copies files.
//
//   dist/index.html, app.js, worker.js, style.css, _headers,  from web/
//        robots.txt, sitemap.xml
//   dist/imwrapped/                                          the Python package (run by Pyodide), the
//                                                            report page and its fonts
//   dist/pyodide/                                            self-hosted Pyodide runtime + tzdata wheel
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkVercel, parseHeaders } from "./headers.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const PYODIDE = join(ROOT, "node_modules", "pyodide");
const VENDOR = join(ROOT, "vendor");

const PYODIDE_FILES = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
const PY_FILES = ["__init__.py", "stats.py", "groups.py", "contacts.py", "render.py",
  "report/report.css", "report/body.html", "report/report.js",
  "fonts/BricolageGrotesque-latin.woff2", "fonts/BricolageGrotesque-latin-ext.woff2"];
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; " +
  "style-src 'self' 'unsafe-inline'; form-action 'none'; object-src 'none'; base-uri 'none'";

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const exists = (p) => stat(p).then(() => true, () => false);

async function main() {
  const t0 = Date.now();
  if (!(await exists(PYODIDE))) throw new Error("node_modules/pyodide is missing. Run `npm install` first.");
  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });

  // 1. The web app. Vercel doesn't read _headers, so vercel.json carries a copy: make sure it matches.
  checkVercel(parseHeaders(await readFile(join(ROOT, "web", "_headers"), "utf8")),
    JSON.parse(await readFile(join(ROOT, "vercel.json"), "utf8")));
  await cp(join(ROOT, "web"), DIST, { recursive: true });

  // Link previews need absolute URLs. Use SITE_URL if set, else the host's own production URL
  // (Vercel, Netlify, Cloudflare Pages); locally, fall back to relative paths.
  const site = (process.env.SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL && "https://" + process.env.VERCEL_PROJECT_PRODUCTION_URL) ||
    process.env.URL || process.env.CF_PAGES_URL || "").replace(/\/$/, "");
  const indexPath = join(DIST, "index.html");
  let index = (await readFile(indexPath, "utf8")).replaceAll("__SITE_URL__/", site ? site + "/" : "");
  if (!site) index = index.replace(/\s*<link rel="canonical"[^>]*>/, "").replace(/\s*<meta property="og:url"[^>]*>/, "");
  await writeFile(indexPath, index);

  // robots.txt and sitemap.xml need absolute URLs too. Without a site URL there's no sitemap.
  const robotsPath = join(DIST, "robots.txt"), sitemapPath = join(DIST, "sitemap.xml");
  let robots = await readFile(robotsPath, "utf8");
  if (site) {
    await writeFile(robotsPath, robots.replaceAll("__SITE_URL__", site));
    await writeFile(sitemapPath, (await readFile(sitemapPath, "utf8")).replaceAll("__SITE_URL__", site));
  } else {
    await writeFile(robotsPath, robots.replace(/\n*Sitemap:.*\n?/, "\n"));
    await rm(sitemapPath);
  }

  // 2. The Python package, plus the files render_html inlines into the downloadable report
  const pkg = join(DIST, "imwrapped");
  const hash = createHash("sha256");
  for (const f of PY_FILES) {
    const src = join(ROOT, "imwrapped", f);
    await mkdir(dirname(join(pkg, f)), { recursive: true });
    await cp(src, join(pkg, f));
    hash.update(f).update(await readFile(src));
  }
  await cp(join(ROOT, "imwrapped", "fonts", "OFL.txt"), join(pkg, "fonts", "OFL.txt"));
  const version = hash.digest("hex").slice(0, 12);
  await writeFile(join(pkg, "manifest.json"), JSON.stringify({ version, files: PY_FILES }, null, 2));

  // The report shown inside the site: same body, CSS and script as the download, loaded as files.
  const body = await readFile(join(ROOT, "imwrapped", "report", "body.html"), "utf8");
  await writeFile(join(pkg, "report", "report.html"), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>iMessage Wrapped</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="report.css">
</head>
<body>
${body}<script src="report.js"></script>
</body></html>
`);

  // 3. Pyodide, self-hosted
  const py = join(DIST, "pyodide");
  await mkdir(py, { recursive: true });
  for (const f of PYODIDE_FILES) await cp(join(PYODIDE, f), join(py, f));
  const lock = JSON.parse(await readFile(join(PYODIDE, "pyodide-lock.json"), "utf8"));
  const pyodideVersion = JSON.parse(await readFile(join(PYODIDE, "package.json"), "utf8")).version;

  // tzdata (time zones for zoneinfo) isn't in the npm package. Fetch it once into vendor/
  // from the Pyodide CDN and check it against the hash in pyodide-lock.json.
  const tz = lock.packages.tzdata;
  const wheel = join(VENDOR, tz.file_name);
  if (!(await exists(wheel)) || sha256(await readFile(wheel)) !== tz.sha256) {
    const url = `https://cdn.jsdelivr.net/pyodide/v${pyodideVersion}/full/${tz.file_name}`;
    console.log(`downloading ${url}`);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (sha256(buf) !== tz.sha256) throw new Error(`${tz.file_name}: sha256 mismatch with pyodide-lock.json`);
    await mkdir(VENDOR, { recursive: true });
    await writeFile(wheel, buf);
  }
  await cp(wheel, join(py, tz.file_name));

  // Summary
  let total = 0;
  const walk = async (d) => { for (const e of await readdir(d, { withFileTypes: true })) {
    const p = join(d, e.name); if (e.isDirectory()) await walk(p); else total += (await stat(p)).size; } };
  await walk(DIST);
  console.log(`built dist/ (${(total / 2 ** 20).toFixed(1)} MB, Pyodide ${pyodideVersion}, package ${version}) in ${Date.now() - t0} ms` +
    (site ? `, previews for ${site}` : ""));
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
