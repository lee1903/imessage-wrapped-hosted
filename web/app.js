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
  result: $("#result"), frame: $("#report"), again: $("#again"),
  stories: $("#stories"), actions: $(".actions"), top: $(".top"), topResult: $("#topResult"),
  // These are on the page twice: above the story, and in the header once you scroll past those.
  storyRows: [...document.querySelectorAll(".js-stories")],
  dlHtml: [...document.querySelectorAll(".js-dl-html")], dlZip: [...document.querySelectorAll(".js-dl-zip")],
};

const state = { db: null, vcf: null, busy: false, ready: false, html: null, groupHtmls: [], story: null, year: null }; // story: null = the main one, else a group's index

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
  let ok = true;
  for (const f of files) {
    const kind = await classify(f);
    if (kind === "db") setDb(f);
    else if (kind === "vcf") setVcf(f);
    else { showError(kind); ok = false; }
  }
  // Both files are in: bring the button, and the Wi-Fi line under it, into view.
  if (ok && state.db && state.vcf && !state.busy) reveal($(".offline-tip"));
}
const size = (b) => b > 2 ** 30 ? (b / 2 ** 30).toFixed(1) + " GB" : b > 2 ** 20 ? (b / 2 ** 20).toFixed(0) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
// Scrolls just far enough to show all of el, with the space around it set by its scroll-margin
// (style.css). Smooth, unless the visitor prefers reduced motion.
const reveal = (el) => el.scrollIntoView({ block: "nearest" });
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
  $("#progressYear").textContent = state.year;
  updateGo();
  els.result.hidden = true;
  updateHeader();
  els.progress.hidden = false;
  els.readBar.style.width = "0";
  els.readCount.textContent = "";
  stage("reading", "active"); // spins from the click, including any wait for Python to finish loading
  stage("crunching", "");
  reveal(els.progress);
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
  state.groupHtmls = m.groupHtmls;
  updateGo();
  window.__wrappedTiming = { ms: m.ms, wasmMB: m.wasmMB }; // read by the benchmark script
  await frameReady;
  els.progress.hidden = true;
  els.result.hidden = false;
  document.querySelector(".js-result-year").textContent = state.year;
  await new Promise(requestAnimationFrame);
  const stats = JSON.parse(m.stats);
  fillStories(stats);
  els.frame.contentWindow.WrappedReport.onStory = markStory;
  els.frame.contentWindow.postMessage({ type: "wrapped-data", stats }, location.origin);
  els.result.scrollIntoView({ behavior: "smooth" });
  document.documentElement.dataset.result = "shown";
}

// The row of stories above the report: your own Wrapped, then your top group chats'. It stays in step
// with the story open in the report, and the download buttons save that one.
function fillStories(stats) {
  const names = stats.group_wrapped.map((g) => els.frame.contentWindow.WrappedReport.chatName(g.name));
  els.stories.hidden = !names.length;
  for (const row of els.storyRows) row.replaceChildren(...[`Your ${stats.year}`, ...names].map((name, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "story-btn"; b.textContent = name;
    b.addEventListener("click", () => els.frame.contentWindow.WrappedReport.open(i ? i - 1 : null, 0));
    return b;
  }));
}
function markStory(k) {
  state.story = k;
  const on = k === null ? 0 : k + 1;
  for (const row of els.storyRows) {
    [...row.children].forEach((b, i) => b.setAttribute("aria-pressed", String(i === on)));
    // The header's row scrolls sideways when it doesn't fit: keep the open story in view.
    const b = row.children[on];
    row.scrollTo({ left: b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2 });
  }
  $("#resultWho").textContent = k === null ? "Your" : els.storyRows[0].children[on].textContent;
}

// The header's download button opens a small menu. It closes when you pick HTML, when the slides are
// done, on Escape, or when you click or tab elsewhere. Safari doesn't focus a clicked button, so this
// listens on the whole page, and inside the story's frame, whose events don't reach the page.
function toggleDlMenu(open) {
  if (!open && $("#dlMenu").contains(document.activeElement)) $("#dlMenuBtn").focus({ preventScroll: true });
  $("#dlMenu").hidden = !open;
  $("#dlMenuBtn").setAttribute("aria-expanded", String(open));
}
$("#dlMenuBtn").addEventListener("click", () => toggleDlMenu($("#dlMenu").hidden));
$("#topDl .js-dl-html").addEventListener("click", () => toggleDlMenu(false));
const closeDlMenu = (e) => { if (!$("#dlMenu").hidden && !$("#topDl").contains(e.target)) toggleDlMenu(false); };
const escDlMenu = (e) => { if (e.key === "Escape" && !$("#dlMenu").hidden) toggleDlMenu(false); };
document.addEventListener("focusin", closeDlMenu);
frameReady.then(() => {
  for (const doc of [document, els.frame.contentDocument]) {
    doc.addEventListener("pointerdown", closeDlMenu);
    doc.addEventListener("keydown", escDlMenu);
  }
});

// While your story is on screen but its controls have scrolled under the header, the header shows them.
function updateHeader() {
  const nav = els.top.offsetHeight;
  const on = !els.result.hidden && els.actions.getBoundingClientRect().bottom <= nav
    && els.frame.getBoundingClientRect().bottom > nav;
  els.top.classList.toggle("in-result", on);
  els.topResult.inert = !on;
  if (!on) toggleDlMenu(false);
  els.top.querySelector(".top-in").inert = on;
}
{
  let frame = 0;
  const queue = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(updateHeader); };
  addEventListener("scroll", queue, { passive: true });
  addEventListener("resize", queue);
}

function download(blob, name) {
  const u = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = u; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60_000);
}
els.dlHtml.forEach((btn) => btn.addEventListener("click", () => {
  const html = state.story === null ? state.html : state.groupHtmls[state.story];
  if (html) download(new Blob([html], { type: "text/html" }), `${els.frame.contentWindow.WrappedReport.fileBase()}-${state.year}.html`);
}));
els.dlZip.forEach((btn) => btn.addEventListener("click", async () => {
  const rep = els.frame.contentWindow.WrappedReport;
  if (!rep) return;
  const labels = els.dlZip.map((b) => [...b.childNodes]);
  const say = (text) => els.dlZip.forEach((b) => { b.textContent = text; });
  els.dlZip.forEach((b) => { b.disabled = true; });
  $("#topDl").classList.add("busy");
  const name = `${rep.fileBase()}-${state.year}-slides.zip`;
  try {
    const blob = await rep.slidesZip((i, n) => say(i < n ? `Drawing slide ${i + 1} of ${n}…` : "Zipping…"));
    download(blob, name);
  } catch (e) {
    showError("crash", "Couldn't draw the slides: " + (e && e.message || e));
  } finally {
    els.dlZip.forEach((b, i) => { b.disabled = false; b.replaceChildren(...labels[i]); });
    $("#topDl").classList.remove("busy");
    toggleDlMenu(false);
  }
}));
els.again.addEventListener("click", () => {
  els.result.hidden = true;
  updateHeader();
  state.html = null; state.groupHtmls = []; state.story = null;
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

// Sample slides: on phones they're a swipeable row (style.css) that starts, like any scrolling row,
// at its first slide. Keep the dots under it in step. On wider screens the row doesn't scroll.
{
  const row = $(".showcase"), dots = [...document.querySelectorAll(".showcase-dots i")];
  const imgs = [...row.querySelectorAll("img")];
  const phoneLayout = matchMedia("(max-width:734px)");
  const update = () => {
    const mid = row.scrollLeft + row.clientWidth / 2;
    const dist = imgs.map((img) => Math.abs(img.offsetLeft + img.offsetWidth / 2 - mid));
    const on = dist.indexOf(Math.min(...dist));
    dots.forEach((d, i) => d.classList.toggle("on", i === on));
  };
  // A scrollable region should be reachable by keyboard; on wider screens there's nothing to scroll.
  const setUp = () => { if (phoneLayout.matches) row.tabIndex = 0; else row.removeAttribute("tabindex"); };
  let frame = 0;
  row.addEventListener("scroll", () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); }, { passive: true });
  phoneLayout.addEventListener("change", setUp);
  setUp();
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
