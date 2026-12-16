// Runs Python (Pyodide) off the main thread. Everything it needs is fetched from this site
// while the page loads; once it posts "ready" it makes no more requests.
//
// The user's files are mounted read-only with WORKERFS, which reads slices of the File on
// demand, so a multi-gigabyte chat.db is never copied into memory. SQLite opens it with
// ?mode=ro&immutable=1 because WORKERFS can't take locks or write a journal.
import { loadPyodide } from "./pyodide/pyodide.mjs";

const here = (p) => new URL(p, import.meta.url).href;
const post = (msg) => postMessage(msg);

const GLUE = `
import json, sqlite3, sys
sys.path.insert(0, "/lib")
from imwrapped import compute_stats, render_html, WrappedError

def _tz(name):
    try:
        from zoneinfo import ZoneInfo
        ZoneInfo(name)
        return name
    except Exception:
        return None

def run(db, vcf, year, tz, progress):
    """Returns [error_code, message, stats_json, html, group_htmls]: one html per group chat Wrapped."""
    try:
        stats = compute_stats(db, vcf, year=int(year), tz=_tz(tz), progress=progress, immutable=True)
        progress("rendering", None, None)
        return [None, None, json.dumps(stats, ensure_ascii=False), render_html(stats),
                [render_html(g) for g in stats["group_wrapped"]]]
    except WrappedError as e:
        return [e.code, str(e), None, None, None]
    except MemoryError:
        return ["oom", "Ran out of memory.", None, None, None]
    except sqlite3.DatabaseError as e:
        msg = str(e).lower()
        code = "not_sqlite" if "not a database" in msg else "malformed"
        return [code, str(e), None, None, None]

run
`;

let py, run;

const ready = (async () => {
  const t0 = performance.now();
  py = await loadPyodide({ indexURL: here("./pyodide/"), stdout: () => {}, stderr: () => {} });
  await py.loadPackage("tzdata", { messageCallback: () => {}, errorCallback: () => {} });

  // Our Python package: imwrapped/*.py plus the report template and fonts that render_html inlines.
  const manifest = await (await fetch(here("./imwrapped/manifest.json"))).json();
  await Promise.all(manifest.files.map(async (f) => {
    const r = await fetch(here("./imwrapped/" + f));
    if (!r.ok) throw new Error(`Couldn't load ${f} (${r.status})`);
    const path = "/lib/imwrapped/" + f;
    py.FS.mkdirTree(path.slice(0, path.lastIndexOf("/")));
    py.FS.writeFile(path, new Uint8Array(await r.arrayBuffer()));
  }));
  run = py.runPython(GLUE);
  post({ type: "ready", ms: Math.round(performance.now() - t0), version: manifest.version });
})().catch((e) => {
  post({ type: "fatal", code: "unsupported", message: String(e && e.message || e) });
  throw e;
});

function wasmMB() {
  try { return Math.round(py._module.HEAP8.length / 2 ** 20); } catch { return null; }
}

onmessage = async ({ data }) => {
  if (!data || data.type !== "run") return;
  await ready;
  const t0 = performance.now();
  let last = 0;
  const progress = (stage, done, total) => {
    const now = performance.now();
    if (stage === "reading" && done && done !== total && now - last < 80) return; // keep messages cheap
    last = now;
    post({ type: "progress", stage, done: done ?? null, total: total ?? null });
  };
  const blobs = [{ name: "chat.db", data: data.db }];
  if (data.vcf) blobs.push({ name: "contacts.vcf", data: data.vcf });
  let mounted = false;
  try {
    py.FS.mkdirTree("/data");
    py.FS.mount(py.FS.filesystems.WORKERFS, { blobs }, "/data");
    mounted = true;
    const res = run("/data/chat.db", data.vcf ? "/data/contacts.vcf" : null, data.year, data.tz, progress);
    const [code, message, stats, html, groupHtmls] = res.toJs();
    res.destroy();
    if (code) post({ type: "error", code, message });
    else post({ type: "result", stats, html, groupHtmls, ms: Math.round(performance.now() - t0), wasmMB: wasmMB() });
  } catch (e) {
    // Errors here usually mean the WebAssembly runtime itself failed (out of memory, or the file
    // became unreadable). Python can't be trusted after that, so the page starts a fresh worker.
    const msg = String(e && e.message || e);
    const oom = /out of memory|memory access out of bounds|MemoryError|RangeError|Array buffer allocation|allocation failed/i.test(msg);
    const unreadable = /NotReadableError|NotFoundError|could not be read|ENOENT|EIO/i.test(msg);
    post({ type: "fatal", code: oom ? "oom" : unreadable ? "unreadable" : "crash", message: msg.slice(0, 600) });
  } finally {
    if (mounted) { try { py.FS.unmount("/data"); } catch {} }
  }
};
