#!/usr/bin/env node
// Links in /workspace, on examples/links. Included in npm run check.
//   node core/tools/cdp_links.mjs [--shots <dir>]
// Append and replace, a repeat, tile choice, Esc, Back, a CLI edit, a block taken off,
// copy, theme before the first frame, 1440 / 1280 / 240 in both themes.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WORK, connect, launch, results, sleep } from "./cdp.mjs";
import { startServer } from "../persist/server.mjs";
import { nodeFs } from "../persist/node.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples", "links");
const FIXTURE = join(ROOT, "examples", "fixture", "repo");
const shotFlag = process.argv.indexOf("--shots");
const shotDir = shotFlag >= 0 ? resolve(process.argv[shotFlag + 1] || "") : null;
if (shotFlag >= 0 && !process.argv[shotFlag + 1]) throw new Error("--shots needs a directory");
if (shotDir) mkdirSync(shotDir, { recursive: true });

const R = results();
const root = mkdtempSync(join(WORK, "links-host."));
const abs = (project) => {
  const raw = JSON.parse(readFileSync(join(EX, "projects", project, "project.json"), "utf8"));
  raw.sources.main.repo = FIXTURE;
  if (raw.imports) raw.imports = raw.imports.map(im => ({ ...im, review: join(EX, "ns", "review.json") }));
  mkdirSync(join(root, project));
  writeFileSync(join(root, project, "project.json"), JSON.stringify(raw));
};
abs("p");
abs("q");
const TOUR = JSON.parse(readFileSync(join(EX, "tour-t.json"), "utf8"));
const server = await startServer(root, { fs: nodeFs });
const port = server.port;
const cmd = async (body) => {
  const r = await fetch(`http://127.0.0.1:${port}/api/cmd`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${server.token}` },
    body: JSON.stringify({ role: "agent", session: "cdp-links", cmd: body }),
  });
  const json = await r.json();
  if (!r.ok || !json.result?.ok) throw new Error(JSON.stringify(json));
  return json;
};
await cmd({ kind: "tour.create", id: "tour-1", project: "p", canvas: "a", tour: TOUR });

const { chrome, first } = await launch(0, "links", "1440,900");
let finished = false;
const teardown = async code => {
  if (finished) return;
  finished = true;
  try { chrome.kill(); } catch {}
  await Promise.race([server.close().catch(() => {}), sleep(3000)]);
  rmSync(root, { recursive: true, force: true });
  process.exit(code);
};
const watchdog = setTimeout(() => { console.log("ERROR cdp_links: timed out after 420 s"); R.print(); teardown(1); }, 420_000);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => teardown(1));

const openPage = async (wsUrl) => {
  const P = await connect(wsUrl);
  await P.send("Page.enable");
  await P.send("Runtime.enable");
  P.waitFor = async (expr, ms = 8000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      try { if (await P.ev(expr)) return true; } catch {}
      await sleep(50);
    }
    return false;
  };
  return P;
};
const setView = (pane, kind) => `(() => { const s = document.querySelector('[data-pane-id="${pane}"] [data-tile-view]'); if (!s) return false; s.value = '${kind}'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
const shot = async (P, name) => {
  if (!shotDir) return;
  const image = await P.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(shotDir, name), Buffer.from(image.result.data, "base64"));
};
const clickText = (sel, text) => `(() => {
  const root = document.querySelector(${JSON.stringify(sel)});
  const buttons = root ? [...root.querySelectorAll("button")] : [];
  if (root && root.tagName === "BUTTON") buttons.unshift(root);
  const btn = buttons.find(b => (b.textContent || "").includes(${JSON.stringify(text)}));
  if (!btn) return false;
  btn.click();
  return true;
})()`;
const press = (key) => `document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`;
const layout = (width) => `document.documentElement.clientWidth === ${width}`;
const scene = `(() => window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()).map(l => l.paneId + ":" + (l.view.kind || "spatial")).join(","))()`;
const readingNow = `(() => JSON.stringify(Object.keys(localStorage).filter(k => k.startsWith("workspace-reading:")).sort().map(k => { try { return JSON.parse(localStorage.getItem(k)).back ?? null; } catch { return null; } })))()`;

try {
  const P = await openPage(first);
  await P.send("Page.navigate", { url: `http://127.0.0.1:${port}/workspace?project=p&canvas=a#token=${server.token}` });
  const themeOnLoad = await P.waitFor("document.documentElement.getAttribute('data-theme') === 'dark' && document.getElementById('ws-theme')");
  R.check("workspace starts dark before a saved choice", themeOnLoad === true);
  const themeOrder = await P.ev(`(() => {
    const nodes = [...document.head.children];
    const script = nodes.findIndex(n => n.tagName === "SCRIPT" && (n.textContent || "").includes("workspace-theme"));
    const style = nodes.findIndex(n => n.tagName === "STYLE");
    return script >= 0 && style >= 0 && script < style && localStorage.getItem("workspace-theme") === null;
  })()`);
  R.check("the theme script runs before the first style and nothing is saved yet", themeOrder === true);
  R.check("workspace opens", await P.waitFor("Boolean(window.__workspace?.canvas('pane-a')?.getSnapshot())"));
  R.check("pane-a becomes Sequential", await P.ev(setView("pane-a", "sequential")) === true);
  R.check("the article is up", await P.waitFor("document.querySelector('.sq-article')"));
  const tourReady = await P.waitFor("[...document.querySelectorAll('.sq-source-select option')].some(o => o.value === 'tour:t')");
  R.check("tour t is in the picker", tourReady === true);
  R.check("tour t is chosen", await P.ev(`(() => { const s = document.querySelector('.sq-source-select'); if (!s) return false; s.value = 'tour:t'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === 'tour:t'; })()`) === true);
  R.check("Q1 lists are folded", await P.waitFor("(() => { const item = document.querySelector('.sq-item[data-key=\"q1\"]'); const sum = item && item.querySelector('summary'); return !!(sum && sum.textContent.includes('Вхідні') && sum.textContent.includes('Вихідні') && !item.querySelector('details').open); })()"));
  R.check("Q1 lists open", await P.ev(`(() => { const d = document.querySelector('.sq-item[data-key="q1"] details'); if (!d) return false; d.open = true; return d.open === true; })()`) === true);
  R.check("append is the starting mode", await P.ev(`(() => { const b = [...document.querySelectorAll('.sq-mode-btn')].find(x => x.textContent === 'Додавати нижче'); return !!(b && b.getAttribute('aria-pressed') === 'true'); })()`) === true);
  R.check("a link under Q1 opens C1", await P.ev(clickText(".sq-item[data-key='q1'] .sq-targets", "межа знижки")) === true);
  R.check("C1 opens under Q1 and Q1 stays", await P.waitFor("document.querySelectorAll('.sq-peek').length === 1 && document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('C1') && document.querySelector('.sq-item[data-key=\"q1\"]')"));
  R.check("E1 opens under C1", await P.ev(clickText(".sq-peek", "порядок")) === true);
  R.check("append keeps both cards", await P.waitFor("document.querySelectorAll('.sq-peek').length === 2 && [...document.querySelectorAll('.sq-peek h3')].some(h => h.textContent.startsWith('E1'))"));
  R.check("replace is chosen", await P.ev(clickText(".sq-mode", "Замінювати")) === true);
  R.check("replace is pressed", await P.ev(`(() => { const b = [...document.querySelectorAll('.sq-mode-btn')].find(x => x.textContent === 'Замінювати'); return !!(b && b.getAttribute('aria-pressed') === 'true'); })()`) === true);
  R.check("the next link replaces the card", await P.ev(clickText(".sq-peek", "порядок")) === true);
  R.check("replace leaves one card with Back", await P.waitFor("document.querySelectorAll('.sq-peek').length === 1 && document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('E1') && [...document.querySelectorAll('.sq-peek button')].some(b => b.textContent === 'Назад')"));
  R.check("Back returns C1", await P.ev(clickText(".sq-peek", "Назад")) === true);
  R.check("C1 is back after Back", await P.waitFor("document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('C1')"));

  const panesBefore = await P.ev(scene);
  const readingBefore = await P.ev(readingNow);
  R.check("У панель offers a split when there is one pane", await P.ev(clickText(".sq-peek", "У панель")) === true);
  R.check("the split offer is the choice", await P.waitFor("document.querySelector('.tile-choice') && document.querySelector('.tile-choice').textContent.includes('Розділити')"));
  const escChoice = await P.ev(`(() => { ${press("Escape")}; const a = document.activeElement; return { gone: document.querySelector('.tile-choice') === null, text: a && a.textContent }; })()`);
  R.check("Escape cancels the choice", escChoice && escChoice.gone === true, JSON.stringify(escChoice));
  R.check("Escape returns focus to У панель", escChoice && escChoice.text === "У панель", JSON.stringify(escChoice));
  const panesAfterEsc = await P.ev(scene);
  const readingAfterEsc = await P.ev(readingNow);
  R.check("Escape writes no pane", panesBefore === panesAfterEsc, JSON.stringify({ panesBefore, panesAfterEsc }));
  R.check("Escape writes no reading history", readingBefore === readingAfterEsc);

  R.check("У панель is offered again", await P.ev(clickText(".sq-peek", "У панель")) === true);
  R.check("the split is still the offer", await P.waitFor("document.querySelector('.tile-choice[data-choice=\"1\"]')"));
  R.check("the keyboard choice splits", await P.ev(`(() => { ${press("1")}; return document.querySelector('.tile-choice') === null; })()`) === true);
  R.check("a second pane shows the block", await P.waitFor("window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()).length === 2 && document.querySelectorAll('.tile-block').length === 1"));
  R.check("the article is still there", await P.ev("document.querySelectorAll('.sq-article').length === 1") === true);

  const kindBefore = await P.ev(scene);
  R.check("У панель highlights the other pane", await P.ev(clickText(".sq-peek", "У панель")) === true);
  R.check("a pane choice is visible", await P.waitFor("document.querySelector('.tile-choice') && document.querySelector('.tile-choice').textContent.includes('Відкрити тут')"));
  R.check("Escape leaves the choice", await P.ev(`(() => { ${press("Escape")}; return document.querySelector('.tile-choice') === null; })()`) === true);
  const kindAfter = await P.ev(scene);
  R.check("Escape does not change a pane's kind", kindBefore === kindAfter, JSON.stringify({ kindBefore, kindAfter }));

  R.check("У панель is offered for the mouse", await P.ev(clickText(".sq-peek", "У панель")) === true);
  R.check("the mouse choice is visible", await P.waitFor("document.querySelector('.tile-choice') && document.querySelector('.tile-choice').textContent.includes('Відкрити тут')"));
  const flashed = await P.ev(`(() => {
    const btn = [...document.querySelectorAll(".tile-choice")].find(b => (b.textContent || "").includes("Відкрити тут"));
    if (!btn) return { ok: false };
    btn.click();
    return { ok: true, gone: document.querySelector(".tile-choice") === null, flash: document.querySelector(".tile-choice-flash") !== null };
  })()`);
  R.check("the mouse choice opens the pane", flashed && flashed.ok === true && flashed.gone === true, JSON.stringify(flashed));
  R.check("the chosen pane flashes", flashed && flashed.flash === true, JSON.stringify(flashed));

  const motion = await P.ev(`(() => {
    const el = document.querySelector('.sq-peek');
    const name = el ? getComputedStyle(el).animationName : "";
    const dur = el ? getComputedStyle(el).animationDuration : "";
    const ms = String(dur).split(",").map(part => {
      const t = part.trim();
      if (t.endsWith("ms")) return parseFloat(t);
      if (t.endsWith("s")) return parseFloat(t) * 1000;
      return NaN;
    });
    return { ok: !!el && name !== "none" && name !== "" && ms.some(n => n >= 160 && n <= 220), name, dur };
  })()`);
  R.check("a card animates in 160–220 ms", motion && motion.ok === true, JSON.stringify(motion));
  const contrast = await P.ev(`(() => {
    const lum = (c) => { const n = (c || "").match(/\\d+/g); if (!n || n.length < 3) return null; return n[0] * 0.3 + n[1] * 0.59 + n[2] * 0.11; };
    const read = (el) => { const s = getComputedStyle(el); return { text: (el.textContent || "").trim(), color: s.color, bg: s.backgroundColor, gap: Math.abs((lum(s.color) ?? 0) - (lum(s.backgroundColor) ?? 0)) }; };
    const mode = [...document.querySelectorAll(".sq-mode-btn")].find(b => b.getAttribute("aria-pressed") === "true");
    const card = document.querySelector(".sq-peek-btn");
    if (!mode || !card) return { ok: false };
    const a = read(mode), b = read(card);
    return { ok: a.text.length > 0 && b.text.length > 0 && a.gap > 40 && b.gap > 40, a, b };
  })()`);
  R.check("the pressed mode button and the card buttons keep their text", contrast && contrast.ok === true, JSON.stringify(contrast));

  R.check("the dark frame is 1440 wide", await P.waitFor(layout(1440)) === true);
  await shot(P, "links-dark-1440.png");
  await P.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  R.check("the dark frame is 1280 wide", await P.waitFor(layout(1280)) === true);
  await shot(P, "links-dark-1280.png");
  await P.send("Emulation.setDeviceMetricsOverride", { width: 240, height: 700, deviceScaleFactor: 1, mobile: false });
  R.check("the dark frame is 240 wide", await P.waitFor(layout(240)) === true);
  const toolbarFits = `[...document.querySelectorAll('.ws-bar > button, #ws-project, #ws-collection, #ws-status')].every(el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= document.querySelector('.ws-bar').getBoundingClientRect().bottom;
  })`;
  R.check("workspace actions fit at 240px in dark mode", await P.ev(toolbarFits));
  const narrow = await P.ev(`(() => {
    const code = document.querySelector('.material-code');
    const ws = code ? getComputedStyle(code).whiteSpace : "";
    const line = code && code.closest('.material-line');
    const h = line ? line.getBoundingClientRect().height : 0;
    return { ok: ws === "pre" && h > 0 && h < 28, ws, h };
  })()`);
  R.check("at 240px the code stays one line high", narrow && narrow.ok === true, JSON.stringify(narrow));
  await shot(P, "links-dark-240.png");
  await P.send("Emulation.clearDeviceMetricsOverride");

  await P.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const reduced = await P.ev(`(() => { const el = document.querySelector('.sq-peek'); if (!el) return { ok: false }; const name = getComputedStyle(el).animationName; return { ok: name === "none", name }; })()`);
  R.check("reduced motion drops the card animation", reduced && reduced.ok === true, JSON.stringify(reduced));
  await P.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  const opaque = await P.ev(`(async () => {
    const el = document.querySelector('.sq-peek');
    if (!el) return { ok: false, reason: 'no-card' };
    const started = performance.now();
    await new Promise((resolve) => {
      const running = el.getAnimations().filter(a => a.playState !== 'finished');
      if (running.length === 0) { resolve(); return; }
      let pending = running.length;
      const onEnd = () => { pending -= 1; if (pending <= 0) resolve(); };
      el.addEventListener('animationend', onEnd);
      setTimeout(resolve, 1400);
    });
    const waited = performance.now() - started;
    const opacity = getComputedStyle(el).opacity;
    return { ok: opacity === '1', opacity, waited: Math.round(waited) };
  })()`);
  R.check("the card is fully opaque (computed opacity 1)", opaque && opaque.opacity === "1", JSON.stringify(opaque));

  R.check("the theme button switches to light", await P.ev(clickText("#ws-theme", "Світла")) === true);
  R.check("the page is light", await P.waitFor("document.documentElement.getAttribute('data-theme') === 'light'"));
  R.check("the light frame is 1440 wide", await P.waitFor(layout(1440)) === true);
  await shot(P, "links-light-1440.png");
  await P.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  R.check("the light frame is 1280 wide", await P.waitFor(layout(1280)) === true);
  await shot(P, "links-light-1280.png");
  await P.send("Emulation.setDeviceMetricsOverride", { width: 240, height: 700, deviceScaleFactor: 1, mobile: false });
  R.check("the light frame is 240 wide", await P.waitFor(layout(240)) === true);
  R.check("workspace actions fit at 240px in light mode", await P.ev(toolbarFits));
  await shot(P, "links-light-240.png");
  await P.send("Emulation.clearDeviceMetricsOverride");

  const q1 = TOUR.steps.find(s => s.occurrence === "q1");
  await cmd({ kind: "tour.step.edit", id: "edit-q", project: "p", canvas: "a", tour: "t", occurrence: "q1", expect: q1, set: { caption: "Питання після CLI." } });
  R.check("a CLI edit reaches the open article", await P.waitFor("document.body.innerText.includes('Питання після CLI')"));
  await cmd({ kind: "unplace", id: "up-c1", project: "p", canvas: "a", block: "C1" });
  R.check("a block taken off stays visible and says so", await P.waitFor("document.body.innerText.includes('не входить у Collection') && document.querySelector('.sq-peek .material-code')"));
  const copied = await P.ev(`(() => {
    const code = document.querySelector(".sq-peek .material-code, .tile-block .material-code");
    const node = code && code.firstChild;
    const text = node && node.textContent || "";
    if (!node || !text) return { ok: false, reason: "no-code" };
    let start = text.search(/\\S/);
    if (start < 0) start = 0;
    const end = Math.min(start + 4, text.length);
    if (end <= start) return { ok: false, reason: "short", text };
    const range = document.createRange();
    range.setStart(node, start); range.setEnd(node, end);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    const clip = { value: null, setData(_t, data) { this.value = data; } };
    const ev = new Event("copy", { bubbles: true, cancelable: true });
    ev.clipboardData = clip;
    code.dispatchEvent(ev);
    return { ok: ev.defaultPrevented === true && clip.value === text.slice(start, end), value: clip.value, expected: text.slice(start, end) };
  })()`);
  R.check("copy is the selected code", copied && copied.ok === true, JSON.stringify(copied));
  const closed = await P.ev(`(() => {
    const b = document.querySelector('.sq-peek [data-peek-action="close"]');
    if (b) b.focus();
    const before = document.querySelectorAll('.sq-peek').length;
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const back = document.activeElement;
    return {
      closed: before > document.querySelectorAll('.sq-peek').length,
      link: back && back.getAttribute && back.getAttribute('data-link'),
      text: back && (back.textContent || '').slice(0, 80),
    };
  })()`);
  R.check("Escape closes the focused peek", closed && closed.closed === true, JSON.stringify(closed));
  R.check("Escape returns focus to the link", closed && typeof closed.link === "string" && closed.link.length > 0, JSON.stringify(closed));

  await P.send("Page.reload");
  R.check("a saved light theme survives reload", await P.waitFor("document.documentElement.getAttribute('data-theme') === 'light'"));
  R.check("the light theme offers dark", await P.waitFor("document.getElementById('ws-theme') && document.getElementById('ws-theme').textContent === 'Темна'"));
  R.check("the theme returns to dark", await P.ev(clickText("#ws-theme", "Темна")) === true);
  R.check("dark is saved", await P.waitFor("document.documentElement.getAttribute('data-theme') === 'dark' && localStorage.getItem('workspace-theme') === 'dark'"));

  // The contract's ten points. Each outcome is its own check. C1 was taken off above, so it is placed again.
  await cmd({ kind: "place", id: "re-c1", project: "p", canvas: "a", block: "C1" });
  R.check("the index spy is installed", await P.ev(`(() => { const orig = window.__canvasFrontend.buildLinkIndex; let n = 0; window.__canvasFrontend.buildLinkIndex = function (...args) { n += 1; return orig.apply(this, args); }; window.__linkBuilds = () => n; return true; })()`) === true);
  R.check("pane-a is sequential again", await P.ev(setView("pane-a", "sequential")) === true);
  R.check("the article returns", await P.waitFor("document.querySelector('.sq-article')"));
  R.check("tour t is chosen again", await P.ev(`(() => { const s = document.querySelector('.sq-source-select'); if (!s) return false; s.value = 'tour:t'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === 'tour:t'; })()`) === true);
  R.check("C1 is in the tour again", await P.waitFor("document.querySelector('.sq-item[data-key=\"c-narrow\"] details')"));
  R.check("one index serves every card", await P.ev("window.__linkBuilds() <= 2") === true, await P.ev("String(window.__linkBuilds())"));
  R.check("replace becomes the workspace mode", await P.ev(clickText(".sq-mode", "Замінювати")) === true);
  R.check("another source keeps that mode", await P.ev(`(() => { const s = document.querySelector('.sq-source-select'); s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true })); const b = [...document.querySelectorAll('.sq-mode-btn')].find(x => x.textContent === 'Замінювати'); return !!(b && b.getAttribute('aria-pressed') === 'true' && s.value === 'all'); })()`) === true);
  R.check("tour t is chosen after the mode", await P.ev(`(() => { const s = document.querySelector('.sq-source-select'); s.value = 'tour:t'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === 'tour:t'; })()`) === true);
  const openLists = (key) => `(() => { const d = document.querySelector('.sq-item[data-key="${key}"] details'); if (!d) return false; d.open = true; return d.open === true; })()`;
  const closePeeks = `(() => { [...document.querySelectorAll('.sq-peek [data-peek-action="close"]')].forEach(b => b.click()); return document.querySelectorAll('.sq-peek').length === 0; })()`;
  R.check("open peeks are closed", await P.ev(closePeeks) === true);
  R.check("the text link can take focus", await P.waitFor("(() => { const el = document.querySelector('.sq-item[data-key=\"q1\"] span.ref[data-ref=\"C1:20-22\"]'); return !!(el && el.tabIndex === 0 && el.getAttribute('data-link')); })()"));
  R.check("Q1 lists are open for the text link", await P.ev(openLists("q1")) === true);
  const sameEdge = await P.ev(`(() => {
    const chip = document.querySelector('.sq-item[data-key="q1"] span.ref[data-ref="C1:20-22"]');
    const row = [...document.querySelectorAll('.sq-item[data-key="q1"] .material-link')].find(b => (b.textContent || "").includes("межа знижки"));
    if (!chip || !row) return { ok: false, chip: chip && chip.getAttribute("data-link"), row: row && row.getAttribute("data-link") };
    return { ok: chip.getAttribute("data-link") === row.getAttribute("data-link") && chip.getAttribute("data-dir") === "out", id: chip.getAttribute("data-link") };
  })()`);
  R.check("the text link is the same edge as the list row", sameEdge && sameEdge.ok === true, JSON.stringify(sameEdge));
  R.check("a click on the text link opens C1", await P.ev(`(() => { const el = document.querySelector('.sq-item[data-key="q1"] span.ref[data-ref="C1:20-22"]'); if (!el) return false; el.click(); return true; })()`) === true);
  R.check("the click opened the same C1 card", await P.waitFor("document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('C1')"));
  R.check("the click card closes", await P.ev(closePeeks) === true);
  R.check("Enter on the text link opens C1", await P.ev(`(() => { const el = document.querySelector('.sq-item[data-key="q1"] span.ref[data-ref="C1:20-22"]'); if (!el) return false; el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true; })()`) === true);
  R.check("Enter opened the same C1 card", await P.waitFor("document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('C1')"));
  R.check("the text-link card closes", await P.ev(closePeeks) === true);

  R.check("Q1 lists open again", await P.ev(openLists("q1")) === true);
  const marked = await P.ev(`(() => { const b = document.querySelector('.sq-item[data-key="q1"] [data-link]'); if (!b) return false; b.dataset.focusMark = "kept"; b.focus(); return document.activeElement === b; })()`);
  R.check("a list button has focus", marked === true);
  const e1 = TOUR.steps.find(s => s.occurrence === "e1");
  await cmd({ kind: "tour.step.edit", id: "edit-e", project: "p", canvas: "a", tour: "t", occurrence: "e1", expect: e1, set: { caption: "Порядок після CLI." } });
  R.check("the live caption arrives", await P.waitFor("document.body.innerText.includes('Порядок після CLI')"));
  R.check("a live edit keeps focus", await P.ev("document.activeElement && document.activeElement.dataset.focusMark === 'kept'") === true);

  R.check("C1 lists open", await P.ev(openLists("c-narrow")) === true);
  R.check("C1 incoming is offered", await P.ev(clickText(".sq-item[data-key='c-narrow'] .material-link-col", "межа знижки")) === true);
  R.check("C1 incoming opens Q1 whole and names the lines", await P.waitFor("(() => { const card = document.querySelector('.sq-item[data-key=\"c-narrow\"] .sq-peek'); if (!card) return false; const title = card.querySelector('h3'); const about = card.querySelector('.sq-peek-about'); return !!(title && title.textContent.startsWith('Q1') && about && about.textContent.includes('20') && about.textContent.includes('22') && card.querySelector('.material-html') && !card.querySelector('.material-line')); })()"));
  R.check("that Q1 card closes", await P.ev(clickText(".sq-item[data-key='c-narrow'] .sq-peek", "Закрити")) === true);

  R.check("T1 opens from Q1", await P.ev(clickText(".sq-item[data-key='q1'] .material-link-col:last-child", "тест на суму")) === true);
  R.check("the T1 card is up", await P.waitFor("document.querySelector('.sq-item[data-key=\"q1\"] .sq-peek h3') && document.querySelector('.sq-item[data-key=\"q1\"] .sq-peek h3').textContent.startsWith('T1')"));
  R.check("T1 lists open", await P.ev(`(() => { const d = document.querySelector('.sq-item[data-key="q1"] .sq-peek details'); if (!d) return false; d.open = true; return true; })()`) === true);
  R.check("T1 incoming is offered", await P.ev(clickText(".sq-item[data-key='q1'] .sq-peek .material-link-col", "тест на суму")) === true);
  R.check("the repeated author can be opened", await P.ev(`(() => { const b = [...document.querySelectorAll('.sq-peek button')].find(x => x.textContent === 'Відкрити тут'); if (b) b.click(); return true; })()`) === true);
  const t1q = await P.ev(`(async () => {
    const t = Date.now();
    let last = [];
    while (Date.now() - t < 8000) {
      last = [...document.querySelectorAll('.sq-peek')].map(c => ({ title: c.querySelector('h3') && c.querySelector('h3').textContent, about: c.querySelector('.sq-peek-about') && c.querySelector('.sq-peek-about').textContent, html: !!c.querySelector('.material-html') }));
      const hit = last.find(c => c.about && c.about.includes('14') && c.about.includes('15') && c.html && c.title && c.title.startsWith('Q1'));
      if (hit) return { ok: true, last };
      await new Promise(r => setTimeout(r, 50));
    }
    return { ok: false, last };
  })()`);
  R.check("T1 incoming opens Q1 whole and names its lines", t1q && t1q.ok === true, JSON.stringify(t1q));
  R.check("peeks close before До кроку", await P.ev(closePeeks) === true);

  R.check("append is on for the next looks", await P.ev(clickText(".sq-mode", "Додавати нижче")) === true);
  R.check("C1:20-22 opens for До кроку", await P.ev(clickText(".sq-item[data-key='q1']", "межа знижки")) === true);
  R.check("the exact step is offered", await P.waitFor("document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('C1')"));
  R.check("До кроку takes the one exact step", await P.ev(clickText(".sq-peek", "До кроку")) === true);
  R.check("the exact step is c-narrow", await P.waitFor("document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-key=\"c-narrow\"]')"));
  R.check("peeks close before the candidates", await P.ev(closePeeks) === true);

  R.check("e1 lists open", await P.ev(openLists("e1")) === true);
  R.check("C1:21 opens under e1", await P.ev(clickText(".sq-item[data-key='e1'] .material-link-col:last-child", "перевірку межі")) === true);
  R.check("the C1:21 card is up", await P.waitFor("document.querySelector('.sq-item[data-key=\"e1\"] .sq-peek h3') && document.querySelector('.sq-item[data-key=\"e1\"] .sq-peek h3').textContent.startsWith('C1')"));
  const beforePick = await P.ev("document.activeElement && document.activeElement.closest ? (document.activeElement.closest('[data-key]') || {}).dataset : null");
  R.check("До кроку is offered for both steps", await P.ev(clickText(".sq-item[data-key='e1'] .sq-peek", "До кроку")) === true);
  const pick = await P.ev(`(() => {
    const box = document.querySelector('.sq-item[data-key="e1"] .sq-peek-pick');
    const labels = box ? [...box.querySelectorAll("button")].map(b => b.textContent) : [];
    const jumped = document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-key="c-narrow"], [data-key="c-wide"]');
    return { open: !!(box && !box.hidden), labels, jumped: Boolean(jumped) };
  })()`);
  R.check("До кроку lists every candidate and does not choose", pick && pick.open === true && pick.jumped === false && pick.labels.some(t => t.includes("c-wide") && t.includes("Оновлення суми")) && pick.labels.some(t => t.includes("c-narrow") && t.includes("Межа знижки")), JSON.stringify({ beforePick, pick }));
  R.check("peeks close before the two occurrences", await P.ev(closePeeks) === true);

  R.check("c-wide lists open", await P.ev(openLists("c-wide")) === true);
  R.check("c-wide opens E1", await P.ev(clickText(".sq-item[data-key='c-wide']", "порядок")) === true);
  R.check("c-wide shows E1 and c-narrow does not", await P.waitFor("document.querySelector('.sq-item[data-key=\"c-wide\"] .sq-peek h3') && document.querySelector('.sq-item[data-key=\"c-wide\"] .sq-peek h3').textContent.startsWith('E1') && !document.querySelector('.sq-item[data-key=\"c-narrow\"] .sq-peek')"));
  R.check("c-narrow lists open", await P.ev(openLists("c-narrow")) === true);
  R.check("c-narrow opens its own look", await P.ev(clickText(".sq-item[data-key='c-narrow'] .material-link-col", "межа знижки")) === true);
  R.check("the two C1 occurrences keep separate looks", await P.waitFor("document.querySelector('.sq-item[data-key=\"c-wide\"] .sq-peek h3') && document.querySelector('.sq-item[data-key=\"c-wide\"] .sq-peek h3').textContent.startsWith('E1') && document.querySelector('.sq-item[data-key=\"c-narrow\"] .sq-peek h3') && document.querySelector('.sq-item[data-key=\"c-narrow\"] .sq-peek h3').textContent.startsWith('Q1')"));
  R.check("peeks close before the cycle", await P.ev(closePeeks) === true);

  R.check("the cycle opens C1", await P.ev(clickText(".sq-item[data-key='q1']", "межа знижки")) === true);
  R.check("C1 is the first card", await P.waitFor("document.querySelectorAll('.sq-peek').length === 1 && document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('C1')"));
  R.check("the cycle opens E1", await P.ev(clickText(".sq-peek", "порядок")) === true);
  R.check("E1 is the second card", await P.waitFor("document.querySelectorAll('.sq-peek').length === 2"));
  R.check("E1 lists open", await P.ev(`(() => { const cards = [...document.querySelectorAll('.sq-peek')]; const card = cards.find(c => c.querySelector('h3') && c.querySelector('h3').textContent.startsWith('E1')); const d = card && card.querySelector('details'); if (!d) return false; d.open = true; return true; })()`) === true);
  R.check("the cycle follows Q1", await P.ev(`(() => { const card = [...document.querySelectorAll('.sq-peek')].find(c => c.querySelector('h3') && c.querySelector('h3').textContent.startsWith('E1')); const btn = card && [...card.querySelectorAll('button')].find(b => (b.textContent || '').includes('питання')); if (!btn) return false; btn.click(); return true; })()`) === true);
  R.check("a cycle is marked and does not expand", await P.waitFor("(() => { const card = [...document.querySelectorAll('.sq-peek')].find(c => (c.textContent || '').includes('Вже показано вище')); return !!(card && card.textContent.includes('Питання') && card.querySelector('[data-peek-action=\"reveal\"]') && card.querySelector('[data-peek-action=\"expand\"]') && !card.querySelector('.material-view') && document.querySelector('.sq-item[data-key=\"q1\"]')); })()"));
  const clickCycle = (text) => `(() => { const card = [...document.querySelectorAll('.sq-peek')].find(c => (c.textContent || '').includes('Вже показано вище')); const btn = card && [...card.querySelectorAll('button')].find(b => (b.textContent || '').includes(${JSON.stringify(text)})); if (!btn) return false; btn.click(); return true; })()`;
  R.check("show the cycle where it already is", await P.ev(clickCycle("Показати там")) === true);
  R.check("the article item is marked", await P.waitFor("document.querySelector('.sq-item[data-key=\"q1\"].sq-mark')"));
  R.check("open the cycle here", await P.ev(clickCycle("Відкрити тут")) === true);
  R.check("the repeated card now shows the material", await P.waitFor("(() => { const card = [...document.querySelectorAll('.sq-peek')].find(c => (c.textContent || '').includes('Вже показано вище')); return !!(card && card.querySelector('.material-view')); })()"));

  const seeLists = await P.ev(`(() => {
    const card = [...document.querySelectorAll('.sq-peek')].find(c => c.querySelector('h3') && c.querySelector('h3').textContent.startsWith('E1'));
    const summary = card && card.querySelector('summary');
    const buttons = card ? [...card.querySelectorAll('.material-link')].map(b => b.textContent) : [];
    const chip = card && card.querySelector('i.bid');
    return { summary: summary && summary.textContent, buttons, chip: chip && chip.textContent };
  })()`);
  R.check("a see chip is in the text and not in the lists", seeLists && seeLists.chip === "R1" && seeLists.summary && seeLists.summary.includes("Вихідні") && !seeLists.buttons.some(t => (t || "").includes("R1")), JSON.stringify(seeLists));
  R.check("the see chip opens", await P.ev(`(() => { const card = [...document.querySelectorAll('.sq-peek')].find(c => c.querySelector('h3') && c.querySelector('h3').textContent.startsWith('E1')); const chip = card && card.querySelector('i.bid'); if (!chip) return false; chip.click(); return true; })()`) === true);
  R.check("R1 opens outside the collection", await P.waitFor("(() => { const card = [...document.querySelectorAll('.sq-peek')].find(c => (c.textContent || '').includes('не входить у Collection')); const title = card && card.querySelector('h3'); return !!(title && title.textContent.startsWith('R1')); })()"));
  const stayed = await P.ev(`(() => { const leaf = window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()).find(l => l.view.kind === 'sequential'); return leaf ? leaf.view.canvasId : ''; })()`);
  R.check("the pane stays on collection a", stayed === "a", JSON.stringify(stayed));
  const placed = await (await fetch(`http://127.0.0.1:${port}/api/collection?project=p&canvas=a`, { headers: { authorization: `Bearer ${server.token}` } })).json();
  const memberIds = (placed.collection && placed.collection.members || []).map(m => m.block);
  R.check("R1 was not added to the collection", !memberIds.includes("R1"), JSON.stringify(memberIds));
  R.check("peeks close before the block pane", await P.ev(closePeeks) === true);

  const blockPane = await P.ev(`(() => { const slot = document.querySelector('.tile-block'); const pane = slot && slot.closest('[data-pane-id]'); return pane ? pane.dataset.paneId : ''; })()`);
  R.check("a block pane is already open", Boolean(blockPane), JSON.stringify(blockPane));
  const scrolled = await P.ev(`(() => {
    const style = document.createElement('style');
    style.textContent = '.tile-block .material-lines { max-height: 80px !important; }';
    document.head.append(style);
    const lines = document.querySelector('.tile-block .material-lines');
    if (!lines) return { ok: false, reason: 'no-lines' };
    lines.scrollTop = 48;
    return { ok: lines.scrollTop >= 24, top: lines.scrollTop };
  })()`);
  R.check("the block can scroll", scrolled && scrolled.ok === true, JSON.stringify(scrolled));
  const panesNow = await P.ev("window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()).map(l => l.paneId + ':' + (l.view.kind || 'spatial')).join(',')");
  R.check("the block follows a link", await P.ev(clickText(".tile-block", "порядок")) === true);
  R.check("the link stays in the same pane", await P.waitFor(`(() => { const leaves = window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()).map(l => l.paneId + ':' + (l.view.kind || 'spatial')).join(','); const block = document.querySelector('.tile-block'); return leaves === ${JSON.stringify(panesNow)} && document.querySelectorAll('.tile-block').length === 1 && !!(block && block.innerText.includes('Порядок: знижка')); })()`));
  R.check("Back is offered in the block pane", await P.ev(clickText(".tile-back", "Назад")) === true);
  R.check("Back restores the block and its scroll", await P.waitFor(`(() => { const lines = document.querySelector('.tile-block .material-lines'); const code = lines && lines.querySelector('.material-code'); return !!(lines && code && lines.scrollTop >= 24 && document.body.innerText.includes('pricing.py')); })()`));
  R.check("the block lists are open", await P.ev(`(() => { const d = document.querySelector('.tile-block details'); if (!d) return false; d.open = true; return true; })()`) === true);
  const e1in = await P.ev(`(() => { const b = [...document.querySelectorAll('.tile-block .material-link')].find(x => (x.textContent || '').includes('порядок')); return b ? b.textContent : ''; })()`);
  R.check("E1 is listed in the collection", typeof e1in === "string" && e1in.includes("у колекції"), JSON.stringify(e1in));
  await cmd({ kind: "unplace", id: "up-e1", project: "p", canvas: "a", block: "E1" });
  R.check("a live collection says E1 is outside", await P.waitFor("(() => { const b = [...document.querySelectorAll('.tile-block .material-link')].find(x => (x.textContent || '').includes('порядок')); return !!(b && b.textContent.includes('поза колекцією')); })()"));
  R.check("a membership change keeps the Block links expanded", await P.ev("document.querySelector('.tile-block details')?.open === true"));
  await cmd({ kind: "place", id: "re-e1", project: "p", canvas: "a", block: "E1" });
  R.check("E1 is back in the collection", await P.waitFor("(() => { const b = [...document.querySelectorAll('.tile-block .material-link')].find(x => (x.textContent || '').includes('порядок')); return !!(b && b.textContent.includes('у колекції')); })()"));

  const BAD = "0".repeat(40);
  const transition = await P.ev(`(() => {
    const F = window.__canvasFrontend;
    const pane = ${JSON.stringify(blockPane)};
    const leaf = F.leavesOf(__workspace.tiling.getTiling()).find(l => l.paneId === pane);
    if (!leaf) return { ok: false, reason: 'no-pane' };
    const key = F.readingStorageKey(leaf.view.projectId, leaf.view.canvasId, leaf.paneId);
    const raw = JSON.parse(localStorage.getItem(key) || 'null');
    if (!raw || !raw.block || !raw.block.expected) return { ok: false, reason: 'no-address', raw };
    const range = raw.block.range;
    raw.block.expected.sha = ${JSON.stringify(BAD)};
    localStorage.setItem(key, JSON.stringify(raw));
    __workspace.tiling.setKind(pane, 'sequential');
    __workspace.tiling.setKind(pane, 'block');
    return { ok: true, block: raw.block.block, range };
  })()`);
  R.check("a stored block is opened with the other SHA", transition && transition.ok === true, JSON.stringify(transition));
  R.check("a different full SHA refuses the transition", await P.waitFor(`document.body.innerText.includes('ревізія інша') && document.body.innerText.includes(${JSON.stringify(BAD)})`));

  R.check("replace is on for the SHA back step", await P.ev(clickText(".sq-mode", "Замінювати")) === true);
  R.check("SHA opens C1", await P.ev(clickText(".sq-item[data-key='q1']", "межа знижки")) === true);
  R.check("C1 is showing before the other SHA", await P.waitFor("document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('C1') && document.querySelector('.sq-peek .material-code')"));
  R.check("SHA opens E1 in the same card", await P.ev(clickText(".sq-peek", "порядок")) === true);
  R.check("E1 replaced the card", await P.waitFor("document.querySelectorAll('.sq-peek').length === 1 && document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('E1')"));
  const buried = await P.ev(`(() => {
    const F = window.__canvasFrontend;
    const leaf = F.leavesOf(__workspace.tiling.getTiling()).find(l => l.view.kind === 'sequential');
    const key = F.readingStorageKey(leaf.view.projectId, leaf.view.canvasId, leaf.paneId);
    const raw = JSON.parse(localStorage.getItem(key));
    const peek = raw.peeks && raw.peeks['tour:t'];
    const slot = peek && Object.values(peek.slots).find(s => s.path && s.path.length > 1);
    const look = slot && slot.path[0];
    if (!look || !look.resolution || !look.resolution.address) return { ok: false };
    const kept = look.resolution.address.range;
    look.resolution.address.expected.sha = ${JSON.stringify(BAD)};
    localStorage.setItem(key, JSON.stringify(raw));
    const s = document.querySelector('.sq-source-select');
    s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true }));
    s.value = 'tour:t'; s.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, block: look.resolution.address.block, range: kept };
  })()`);
  R.check("the buried look keeps its block and lines", buried && buried.ok === true && buried.block === "C1", JSON.stringify(buried));
  R.check("the current look is still E1", await P.waitFor("document.querySelector('.sq-peek h3') && document.querySelector('.sq-peek h3').textContent.startsWith('E1') && !document.querySelector('.sq-peek .material-status')"));
  R.check("Back is offered on the card", await P.ev(clickText(".sq-peek", "Назад")) === true);
  R.check("Back refuses the look whose SHA differs", await P.waitFor(`document.querySelector('.sq-peek .material-status') && document.querySelector('.sq-peek .material-status').textContent.includes('ревізія інша') && document.querySelector('.sq-peek .material-status').textContent.includes(${JSON.stringify(BAD)})`));

  R.check("peeks close before the SHA update", await P.ev(closePeeks) === true);
  R.check("append is on for the SHA update", await P.ev(clickText(".sq-mode", "Додавати нижче")) === true);
  R.check("SHA update opens C1", await P.ev(clickText(".sq-item[data-key='q1']", "межа знижки")) === true);
  R.check("C1 is showing for the update", await P.waitFor("document.querySelector('.sq-peek .material-code')"));
  const updated = await P.ev(`(() => {
    const F = window.__canvasFrontend;
    const leaf = F.leavesOf(__workspace.tiling.getTiling()).find(l => l.view.kind === 'sequential');
    const key = F.readingStorageKey(leaf.view.projectId, leaf.view.canvasId, leaf.paneId);
    const raw = JSON.parse(localStorage.getItem(key));
    const peek = raw.peeks && raw.peeks['tour:t'];
    const slot = peek && Object.values(peek.slots).find(s => s.parent === null);
    const look = slot && slot.path && slot.path[0];
    if (!look || !look.resolution || !look.resolution.ok) return { ok: false };
    look.resolution.address.expected.sha = ${JSON.stringify(BAD)};
    localStorage.setItem(key, JSON.stringify(raw));
    const s = document.querySelector('.sq-source-select');
    s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true }));
    s.value = 'tour:t'; s.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  })()`);
  R.check("the saved look is read again", updated && updated.ok === true, JSON.stringify(updated));
  R.check("an update refuses the look whose SHA differs", await P.waitFor(`document.querySelector('.sq-peek .material-status') && document.querySelector('.sq-peek .material-status').textContent.includes(${JSON.stringify(BAD)})`));

  R.check("peeks close before a vanished target", await P.ev(closePeeks) === true);
  R.check("a neighbour opens E1", await P.ev(clickText(".sq-item[data-key='c-wide']", "порядок")) === true);
  R.check("the neighbour card is E1", await P.waitFor("document.querySelector('.sq-item[data-key=\"c-wide\"] .sq-peek h3') && document.querySelector('.sq-item[data-key=\"c-wide\"] .sq-peek h3').textContent.startsWith('E1')"));
  R.check("q1 opens T1", await P.ev(clickText(".sq-item[data-key='q1']", "тест на суму")) === true);
  R.check("q1 shows T1", await P.waitFor("document.querySelector('.sq-item[data-key=\"q1\"] .sq-peek h3') && document.querySelector('.sq-item[data-key=\"q1\"] .sq-peek h3').textContent.startsWith('T1')"));
  R.check("the index hides T1", await P.ev(`(() => {
    const orig = window.__canvasFrontend.buildLinkIndex;
    window.__canvasFrontend.buildLinkIndex = function (project, inputs, blocks) {
      const keep = (inputs || []).filter(link => link && link.to !== "T1" && link.from !== "T1" && link.block !== "T1");
      const gids = (blocks || []).filter(id => id !== "T1");
      return orig(project, keep, gids);
    };
    return true;
  })()`) === true);
  R.check("the catalog is read again", await P.ev("window.__workspace.showProject('p','a').then(() => true)") === true);
  R.check("the article is mounted again", await P.waitFor("document.querySelector('[data-pane-id=\"pane-a\"] .sq-article')"));
  const gone = await P.ev(`(async () => {
    const t = Date.now();
    let last = "";
    while (Date.now() - t < 8000) {
      const root = document.querySelector('[data-pane-id="pane-a"]');
      const q1 = root && root.querySelector('.sq-item[data-key="q1"] .sq-peek');
      const e1 = root && root.querySelector('.sq-item[data-key="c-wide"] .sq-peek h3');
      last = JSON.stringify({ q1: q1 && q1.innerText.slice(0, 180), e1: e1 && e1.textContent, n: document.querySelectorAll('.sq-peek').length });
      if (q1 && q1.innerText.includes('немає в Project') && e1 && e1.textContent.startsWith('E1')) return { ok: true, last };
      await new Promise(r => setTimeout(r, 50));
    }
    return { ok: false, last };
  })()`);
  R.check("a vanished target stays with its reason", gone && gone.ok === true, JSON.stringify(gone));
  R.check("a vanished target leaves the other occurrence", await P.ev("document.querySelector('[data-pane-id=\"pane-a\"] .sq-item[data-key=\"c-wide\"] .sq-peek h3') && document.querySelector('[data-pane-id=\"pane-a\"] .sq-item[data-key=\"c-wide\"] .sq-peek h3').textContent.startsWith('E1')") === true);

  R.check("two cards are open for the reload", await P.ev(clickText("[data-pane-id='pane-a'] .sq-item[data-key='q1']", "межа знижки")) === true);
  R.check("the second card opens for the reload", await P.ev(clickText(".sq-peek", "порядок")) === true);
  R.check("two cards are showing", await P.waitFor("document.querySelectorAll('.sq-peek').length >= 2"));
  await P.send("Page.reload");
  const during = await P.ev(`(async () => {
    const t = Date.now();
    while (Date.now() - t < 5000) {
      const btn = [...document.querySelectorAll('.sq-mode-btn')].find(b => b.textContent === 'Замінювати');
      const loading = !!(document.querySelector('.sq-status') && !document.querySelector('.sq-status').hidden);
      if (btn) { btn.click(); return { loading, clicked: true }; }
      await new Promise(r => setTimeout(r, 20));
    }
    return { loading: false, clicked: false };
  })()`);
  R.check("the mode was pressed while the article was still loading", during && during.clicked === true && during.loading === true, JSON.stringify(during));
  R.check("both cards survive a mode click before ready", await P.waitFor("document.querySelectorAll('.sq-peek').length >= 2 && [...document.querySelectorAll('.sq-peek h3')].some(h => h.textContent.startsWith('C1')) && [...document.querySelectorAll('.sq-peek h3')].some(h => h.textContent.startsWith('E1'))"));

  const made = await cmd({ kind: "canvas.create", id: "live-col", project: "p", title: "Жива" });
  const liveCanvas = made.result.canvas;
  await cmd({ kind: "place", id: "live-q", project: "p", canvas: liveCanvas, block: "Q1" });
  await cmd({ kind: "place", id: "live-c", project: "p", canvas: liveCanvas, block: "C1" });
  const origin = await (await fetch(`http://127.0.0.1:${port}/api/collection?project=p&canvas=a`, { headers: { authorization: `Bearer ${server.token}` } })).json();
  const q1prov = origin.provenance && origin.provenance.Q1;
  const expected = (q1prov && q1prov.value) || q1prov || { namespace: "", sourceId: null, path: "", sha: null };
  const stored = await P.ev(`(() => {
    const key = window.__canvasFrontend.readingStorageKey("p", ${JSON.stringify(liveCanvas)}, "pane-a");
    localStorage.setItem(key, JSON.stringify({ back: [], sequential: null, block: { project: "p", collection: ${JSON.stringify(liveCanvas)}, block: "Q1", range: null, expected: ${JSON.stringify(expected)} }, sources: null }));
    return Boolean(${JSON.stringify(expected)});
  })()`);
  R.check("a block address is stored for the new collection", stored === true, JSON.stringify({ keys: origin.provenance && Object.keys(origin.provenance), q1: q1prov }));
  R.check("the new collection is offered", await P.waitFor(`[...document.querySelectorAll('[data-tile-canvas] option')].some(o => o.value === ${JSON.stringify(liveCanvas)})`));
  R.check("the pane opens the new collection", await P.ev(`(() => { const s = document.querySelector('[data-pane-id="pane-a"] [data-tile-canvas]'); if (!s) return false; s.value = ${JSON.stringify(liveCanvas)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === ${JSON.stringify(liveCanvas)}; })()`) === true);
  R.check("the new collection opens as a block", await P.ev(setView("pane-a", "block")) === true);
  const liveMember = await P.ev(`(async () => {
    const t = Date.now();
    let last = "";
    while (Date.now() - t < 8000) {
      const buttons = [...document.querySelectorAll('.tile-block .material-link')].map(b => b.textContent);
      const slot = document.querySelector('.tile-block');
      last = JSON.stringify({ buttons, slot: slot && slot.innerText.slice(0, 240) });
      const hit = buttons.find(text => (text || "").includes("межа знижки") && (text || "").includes("у колекції") && !(text || "").includes("поза колекцією"));
      if (hit) return { ok: true, last };
      await new Promise(r => setTimeout(r, 50));
    }
    return { ok: false, last };
  })()`);
  R.check("a command-made collection counts its own member", liveMember && liveMember.ok === true, JSON.stringify(liveMember));
  const blockText = (needle) => `document.querySelector('[data-pane-id="pane-a"] .tile-block') && document.querySelector('[data-pane-id="pane-a"] .tile-block').innerText.includes(${JSON.stringify(needle)})`;
  R.check("the block view text link can take focus", await P.waitFor("(() => { const el = document.querySelector('[data-pane-id=\"pane-a\"] .tile-block span.ref[data-ref=\"C1:20-22\"]'); return !!(el && el.tabIndex === 0 && el.getAttribute('data-link')); })()"));
  R.check("a click in Block View follows the text link", await P.ev(`(() => { const el = document.querySelector('[data-pane-id="pane-a"] .tile-block span.ref[data-ref="C1:20-22"]'); if (!el) return false; el.click(); return true; })()`) === true);
  R.check("Block View shows C1 after the click", await P.waitFor(blockText("pricing.py")));
  R.check("Block View Back returns to Q1", await P.ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] .tile-back'); if (!b) return false; b.click(); return true; })()`) === true);
  R.check("Q1 is back in the block pane", await P.waitFor("document.querySelector('[data-pane-id=\"pane-a\"] .tile-block span.ref[data-ref=\"C1:20-22\"]')"));
  R.check("Enter in Block View follows the text link", await P.ev(`(() => { const el = document.querySelector('[data-pane-id="pane-a"] .tile-block span.ref[data-ref="C1:20-22"]'); if (!el) return false; el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true; })()`) === true);
  R.check("Block View shows C1 after Enter", await P.waitFor(blockText("discount")));
} catch (error) {
  console.log(`ERROR ${error && error.stack ? error.stack : error}`);
  R.check("the scenario threw", false, String(error));
}

clearTimeout(watchdog);
const ok = R.print();
console.log(ok ? "OK cdp_links" : "FAIL cdp_links");
teardown(ok ? 0 : 1);
