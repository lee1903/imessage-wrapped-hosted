// Page logic: file picking, the Python worker, progress, and showing/downloading the report.
// Nothing here sends data anywhere. Files go to the worker (same tab) and the stats go to the
// report iframe (same origin) with postMessage.

const $ = (s) => document.querySelector(s);
const els = {
  status: $("#status"), statusText: $("#statusText"),
  pickDb: $("#pickDb"), pickVcf: $("#pickVcf"),
  slotDb: $("#slotDb"), slotVcf: $("#slotVcf"), dbName: $("#dbName"), vcfName: $("#vcfName"),
  dbSub: $("#dbSub"), vcfSub: $("#vcfSub"),
  year: $("#year"), go: $("#goBtn"),
  error: $("#error"), errorTitle: $("#errorTitle"), errorText: $("#errorText"),
  progress: $("#progress"), readBar: $("#readBar"), readCount: $("#readCount"),
  result: $("#result"), frame: $("#report"), dlHtml: $("#dlHtml"), dlZip: $("#dlZip"), again: $("#again"),
};

const state = { db: null, vcf: null, busy: false, ready: false, html: null, year: null };

// ------------------------------------------------------------------ friendly errors
const ERRORS = {
  not_sqlite: ["That's not chat.db", "This file isn't a Messages database. In Finder, go to ~/Library/Messages and copy the file named exactly chat.db (not chat.db-wal or chat.db-shm)."],
  not_messages_db: ["That's not chat.db", "This is a database file, but not the one Messages uses. Look in ~/Library/Messages for the file named exactly chat.db."],
  wal_file: ["Pick chat.db instead", "That's one of chat.db's helper files. Choose the file named exactly chat.db from the same folder."],
  empty: ["That file is empty", "The chat.db you chose has no data in it, so it probably didn't copy properly. Quit Messages and copy it again."],
  malformed: ["chat.db looks damaged or locked", "The file is incomplete, usually because it was copied while Messages was open. Quit Messages (⌘Q), copy chat.db again, and choose the new copy."],
  no_messages: ["No messages that year", "There are no messages from {year} in this chat.db. Try another year, or check that this Mac has your iMessages (Messages › Settings › iMessage › Enable Messages in iCloud)."],
  unreadable: ["Couldn't read that file", "The browser wasn't allowed to read it. If you chose chat.db directly inside ~/Library/Messages, copy it to your Desktop first and choose that copy."],
  oom: ["Ran out of memory", "Your chat.db is too big for this tab's memory. Close other tabs and try again. Chrome usually handles the largest files best."],
  unsupported: ["This browser can't run iMessage Wrapped", "It needs a recent desktop Chrome, Safari (16 or later), Firefox or Edge."],
  crash: ["Something went wrong", "Sorry, the analysis stopped unexpectedly. Try again, or try another browser."],
  wrong_file: ["Not a file we can use", "Drop chat.db (from ~/Library/Messages) and, if you like, a contacts .vcf export."],
};
function showError(code, detail) {
  const [title, text] = ERRORS[code] || ERRORS.crash;
  els.errorTitle.textContent = title;
  els.errorText.textContent = text.replace("{year}", state.year || els.year.value);
  if (detail && (code === "crash" || !ERRORS[code])) els.errorText.textContent += ` (${detail})`;
  els.error.hidden = false;
  els.error.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
const clearError = () => { els.error.hidden = true; };

// ------------------------------------------------------------------ browser and device checks
function isPhone() {
  const ua = navigator.userAgent;
  if (navigator.userAgentData && navigator.userAgentData.mobile) return true;
  return /iPhone|iPod|Android.+Mobile|Windows Phone/i.test(ua) || (/Android/i.test(ua) && Math.min(screen.width, screen.height) < 600);
}
function missingFeatures() {
  const need = {
    WebAssembly: typeof WebAssembly === "object",
    "Web Workers": typeof Worker === "function",
    "File API": typeof File === "function" && typeof Blob.prototype.arrayBuffer === "function",
    BigInt: typeof BigInt64Array === "function",
    FontFace: typeof FontFace === "function",
  };
  return Object.keys(need).filter((k) => !need[k]);
}

// ------------------------------------------------------------------ the worker
let worker;
let readyResolve;
let readyPromise;
function startWorker() {
  readyPromise = new Promise((r) => { readyResolve = r; });
  state.ready = false;
  setStatus("loading", "Getting ready…");
  try {
    worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  } catch (e) {
    return unsupported(String(e));
  }
  worker.onmessage = ({ data }) => onWorker(data);
  worker.onerror = (e) => {
    e.preventDefault();
    if (!state.ready) unsupported(e.message || "The worker couldn't start.");
    else fatal("crash", e.message);
  };
}
function unsupported(detail) {
  setStatus("error", "Not supported");
  $("#unsupported").hidden = false;
  $("#unsupportedDetail").textContent = detail ? `Details: ${detail}` : "";
  els.go.disabled = true;
  if (state.busy) { state.busy = false; els.progress.hidden = true; showError("unsupported"); }
}
function fatal(code, message) {
  // The Python runtime can't be reused after a crash; start a fresh one (served from cache).
  worker.terminate();
  state.busy = false;
  els.progress.hidden = true;
  showError(code, message);
  startWorker();
  updateGo();
}
function onWorker(m) {
  switch (m.type) {
    case "ready":
      state.ready = true;
      readyResolve();
      setStatus("ready", "Ready · works offline");
      updateGo();
      break;
    case "progress":
      if (m.stage === "contacts" || m.stage === "reading") {
        stage("reading", "active");
        if (m.total) {
          const pct = Math.round((100 * (m.done || 0)) / m.total);
          els.readBar.style.width = pct + "%";
          els.readCount.textContent = `${(m.done || 0).toLocaleString()} / ${m.total.toLocaleString()}`;
        }
      } else {
        stage("reading", "done");
        stage("crunching", "active");
      }
      break;
    case "result":
      stage("crunching", "done");
      showResult(m);
      break;
    case "error":
      state.busy = false;
      els.progress.hidden = true;
      showError(m.code, m.message);
      updateGo();
      break;
    case "fatal":
      if (!state.ready) unsupported(m.message);
      else fatal(m.code, m.message);
      break;
  }
}
function setStatus(s, text) { els.status.dataset.state = s; els.statusText.textContent = text; }
function stage(name, s) { const li = els.progress.querySelector(`[data-stage="${name}"]`); if (li) li.dataset.state = s; }

// ------------------------------------------------------------------ choosing files
const SQLITE_MAGIC = "SQLite format 3\0";
async function head(file, n) {
  const buf = new Uint8Array(await file.slice(0, n).arrayBuffer());
  return String.fromCharCode(...buf);
}
async function classify(file) {
  const name = file.name.toLowerCase();
  if (/\.db-(wal|shm|journal)$/.test(name)) return "wal_file";
  let h;
  try { h = await head(file, 64); } catch { return "unreadable"; }
  if (h.startsWith(SQLITE_MAGIC)) return "db";
  if (/^\s*(﻿|\xef\xbb\xbf)?BEGIN:VCARD/i.test(h) || name.endsWith(".vcf")) return "vcf";
  if (file.size === 0 && name.endsWith(".db")) return "empty";
  if (name.endsWith(".db")) return "not_sqlite";
  return "wrong_file";
}
async function addFiles(files) {
  clearError();
  for (const f of files) {
    const kind = await classify(f);
    if (kind === "db") setDb(f);
    else if (kind === "vcf") setVcf(f);
    else showError(kind);
  }
}
const size = (b) => b > 2 ** 30 ? (b / 2 ** 30).toFixed(1) + " GB" : b > 2 ** 20 ? (b / 2 ** 20).toFixed(0) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
function setDb(f) {
  state.db = f;
  els.dbName.textContent = `${f.name} · ${size(f.size)}`;
  els.dbSub.textContent = "Got it. Drop or click again to use a different file.";
  els.slotDb.dataset.filled = "true";
  updateGo();
}
function setVcf(f) {
  state.vcf = f;
  els.vcfName.textContent = `${f.name} · ${size(f.size)}`;
  els.vcfSub.textContent = "Got it. Drop or click again to use a different file.";
  els.slotVcf.dataset.filled = "true";
  updateGo();
}
function updateGo() {
  els.go.disabled = !state.db || !state.vcf || state.busy; // both files are required
  els.go.textContent = state.busy ? "Working…" : state.db && state.vcf && !state.ready ? "Make my Wrapped (getting ready…)" : "Make my Wrapped";
}

els.pickDb.addEventListener("change", () => { if (els.pickDb.files.length) addFiles([...els.pickDb.files]); els.pickDb.value = ""; });
els.pickVcf.addEventListener("change", () => { if (els.pickVcf.files.length) addFiles([...els.pickVcf.files]); els.pickVcf.value = ""; });

// Each step has its own drop box, but files are sorted by their contents, so dropping either file
// on either box (or anywhere on the page) works. Catching drops page-wide also stops the browser
// from navigating to a file dropped outside the boxes.
let dragDepth = 0;
const zones = [els.slotDb, els.slotVcf];
const endDrag = () => { dragDepth = 0; document.body.classList.remove("dragging"); zones.forEach((z) => z.classList.remove("over")); };
addEventListener("dragenter", (e) => { e.preventDefault(); if (++dragDepth === 1) document.body.classList.add("dragging"); });
addEventListener("dragleave", () => { if (--dragDepth <= 0) endDrag(); });
addEventListener("dragover", (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  zones.forEach((z) => z.classList.toggle("over", z.contains(e.target)));
});
addEventListener("drop", (e) => {
  e.preventDefault(); endDrag();
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) addFiles(files);
});

// ------------------------------------------------------------------ year
(function fillYears() {
  const now = new Date();
  const cur = now.getFullYear();
  // In early January, last year is the one people want.
  const def = now.getMonth() === 0 && now.getDate() < 20 ? cur - 1 : cur;
  for (let y = cur; y >= cur - 6; y--) els.year.add(new Option(String(y), String(y), y === def, y === def));
  document.querySelectorAll(".js-year").forEach((n) => { n.textContent = def; });
})();

// ------------------------------------------------------------------ run
els.go.addEventListener("click", async () => {
  if (!state.db || state.busy) return;
  clearError();
  state.busy = true;
  state.year = els.year.value;
  updateGo();
  els.result.hidden = true;
  els.progress.hidden = false;
  els.readBar.style.width = "0";
  els.readCount.textContent = "";
  stage("reading", "active"); // spins from the click, including any wait for Python to finish loading
  stage("crunching", "");
  els.progress.scrollIntoView({ block: "nearest", behavior: "smooth" });
  await readyPromise;
  let tz;
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch {}
  worker.postMessage({ type: "run", db: state.db, vcf: state.vcf, year: state.year, tz });
});

// The report page is loaded (hidden) with the rest of the site, so showing it needs no requests.
const frameReady = new Promise((resolve) => {
  const ok = () => { try { return els.frame.contentWindow.WrappedReport; } catch { return null; } };
  if (ok()) return resolve();
  els.frame.addEventListener("load", resolve, { once: true });
});

async function showResult(m) {
  state.busy = false;
  state.html = m.html;
  updateGo();
  window.__wrappedTiming = { ms: m.ms, wasmMB: m.wasmMB }; // read by the benchmark script
  await frameReady;
  els.progress.hidden = true;
  els.result.hidden = false;
  document.querySelector(".js-result-year").textContent = state.year;
  await new Promise(requestAnimationFrame);
  els.frame.contentWindow.postMessage({ type: "wrapped-data", stats: JSON.parse(m.stats) }, location.origin);
  els.result.scrollIntoView({ behavior: "smooth" });
  document.documentElement.dataset.result = "shown";
}

function download(blob, name) {
  const u = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = u; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60_000);
}
els.dlHtml.addEventListener("click", () => {
  if (state.html) download(new Blob([state.html], { type: "text/html" }), `imessage-wrapped-${state.year}.html`);
});
els.dlZip.addEventListener("click", async () => {
  const rep = els.frame.contentWindow.WrappedReport;
  if (!rep) return;
  const b = els.dlZip, label = b.textContent;
  b.disabled = true;
  try {
    const blob = await rep.slidesZip((i, n) => { b.textContent = i < n ? `Drawing slide ${i + 1} of ${n}…` : "Zipping…"; });
    download(blob, `imessage-wrapped-${state.year}-slides.zip`);
  } catch (e) {
    showError("crash", "Couldn't draw the slides: " + (e && e.message || e));
  } finally {
    b.disabled = false; b.textContent = label;
  }
});
els.again.addEventListener("click", () => {
  els.result.hidden = true;
  state.html = null;
  $("#steps").scrollIntoView({ behavior: "smooth" });
});

// In-page links (#steps, #privacy) scroll without changing the URL, so page analytics never sees a
// "navigation", and nothing is sent after files are chosen.
document.addEventListener("click", (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const id = a.getAttribute("href").slice(1);
  const target = id ? document.getElementById(id) : document.body;
  if (target) target.scrollIntoView({ behavior: "smooth" });
});
// The nav's "Get started" goes where the hero's does (#steps, or #phone on phones).
$(".nav-cta").addEventListener("click", () => {
  const id = document.querySelector(".hero a.btn.primary").getAttribute("href").slice(1);
  document.getElementById(id).scrollIntoView({ behavior: "smooth" });
});

// Sample slides: on phones they're a swipeable row (style.css). Open it on the middle slide and
// keep the dots under it in step. On wider screens the row doesn't scroll and none of this runs.
{
  const row = $(".showcase"), dots = [...document.querySelectorAll(".showcase-dots i")];
  const imgs = [...row.querySelectorAll("img")];
  const phoneLayout = matchMedia("(max-width:734px)");
  const centerOn = (img) => { row.scrollLeft = img.offsetLeft - (row.clientWidth - img.offsetWidth) / 2; };
  const update = () => {
    const mid = row.scrollLeft + row.clientWidth / 2;
    const dist = imgs.map((img) => Math.abs(img.offsetLeft + img.offsetWidth / 2 - mid));
    const on = dist.indexOf(Math.min(...dist));
    dots.forEach((d, i) => d.classList.toggle("on", i === on));
  };
  // Centring once at startup isn't enough: Safari sometimes lays the row out again (or resets its
  // scroll) after this runs, leaving it on the first slide on about half of page loads. So centre
  // again whenever the layout may have changed, until the person touches the row themselves.
  let touched = false;
  for (const type of ["pointerdown", "touchstart", "wheel", "keydown"]) {
    row.addEventListener(type, () => { touched = true; }, { passive: true });
  }
  const settle = () => {
    if (touched || !phoneLayout.matches) return;
    centerOn(imgs[1]);
    update();
  };
  const setUp = () => {
    if (!phoneLayout.matches) { row.removeAttribute("tabindex"); return; }
    row.tabIndex = 0; // a scrollable region should be reachable by keyboard
    settle();
  };
  let frame = 0;
  row.addEventListener("scroll", () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); }, { passive: true });
  phoneLayout.addEventListener("change", setUp);
  setUp();
  requestAnimationFrame(() => requestAnimationFrame(settle)); // after the first layout and paint
  imgs.forEach((img) => { if (!img.complete) img.addEventListener("load", settle, { once: true }); });
  document.fonts?.ready.then(settle);
  addEventListener("load", settle, { once: true });
  new ResizeObserver(settle).observe(row);
}

// "Send link to my Mac" on the phone notice: the share sheet (AirDrop, Messages, Mail…), or copy
// the link where there isn't one. Only the URL is shared: with text as well, iOS AirDrop sends a note.
$("#sendLink").addEventListener("click", async () => {
  const url = location.origin + location.pathname;
  const note = $("#sendNote");
  if (navigator.share) {
    try { await navigator.share({ title: "iMessage Wrapped", url }); return; }
    catch (e) { if (e.name === "AbortError") return; } // closed the sheet; anything else falls through to copy
  }
  try {
    await navigator.clipboard.writeText(url);
    $("#sendLabel").textContent = "Link copied";
    note.textContent = "Paste it into a message or email to yourself, then open it on your Mac.";
    setTimeout(() => { $("#sendLabel").textContent = "Send link to my Mac"; }, 2500);
  } catch {
    note.textContent = "Send yourself this link, then open it on your Mac: " + url;
  }
});

// ------------------------------------------------------------------ boot
// Phones can't get at chat.db, so they get the "open this on your Mac" notice and skip loading Python (13 MB).
if (isPhone()) {
  $("#phone").hidden = false;
  $("#steps").hidden = true;
  els.status.hidden = true;
  document.querySelector('.hero a[href="#steps"]').setAttribute("href", "#phone");
} else {
  const missing = missingFeatures();
  if (missing.length) unsupported("Missing " + missing.join(", "));
  else startWorker();
}
