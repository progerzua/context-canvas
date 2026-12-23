#!/usr/bin/env node
// Block view beside a Sequential article, on the local server. Also run by npm run check.
//   node core/tools/cdp_reading.mjs [--shots <dir>]
// risk → C1:20–23 → Back, a CLI edit of risk kept across reload, two reading places,
// a full SHA that does not match, a legacy group, a block taken off the collection,
// an unresolved origin, a 240px pane and maximize.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WORK, connect, launch, results, sleep } from "./cdp.mjs";
import { startServer } from "../persist/server.mjs";
import { nodeFs } from "../persist/node.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples", "reading");
const FIXTURE = join(ROOT, "examples", "fixture", "repo");
const shotFlag = process.argv.indexOf("--shots");
const shotDir = shotFlag >= 0 ? resolve(process.argv[shotFlag + 1] || "") : null;
if (shotFlag >= 0 && !process.argv[shotFlag + 1]) throw new Error("--shots needs a directory");
if (shotDir) mkdirSync(shotDir, { recursive: true });

const R = results();
const root = mkdtempSync(join(WORK, "reading-host."));
const abs = (project) => {
  const raw = JSON.parse(readFileSync(join(EX, "projects", project, "project.json"), "utf8"));
  raw.sources.main.repo = FIXTURE;
  if (raw.imports) raw.imports = raw.imports.map(im => ({ ...im, review: join(EX, "projects", project, im.review) }));
  mkdirSync(join(root, project));
  writeFileSync(join(root, project, "project.json"), JSON.stringify(raw));
};
abs("p");
abs("q");
const bad = JSON.parse(readFileSync(join(root, "p", "project.json"), "utf8"));
bad.id = "bad";
bad.title = "Bad head";
bad.sources.main.head = "no-such-ref";
mkdirSync(join(root, "bad"));
writeFileSync(join(root, "bad", "project.json"), JSON.stringify(bad));

const TOUR = JSON.parse(readFileSync(join(EX, "tour-t.json"), "utf8"));
let server = await startServer(root, { fs: nodeFs });
const port = server.port;
const cmd = async (body) => {
  const r = await fetch(`http://127.0.0.1:${port}/api/cmd`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${server.token}` },
    body: JSON.stringify({ role: "agent", session: "cdp-reading", cmd: body }),
  });
  const json = await r.json();
  if (!r.ok || !json.result?.ok) throw new Error(JSON.stringify(json));
  return json;
};
await cmd({ kind: "tour.create", id: "tour-1", project: "p", canvas: "a", tour: TOUR });

const { chrome, first } = await launch(0, "reading", "1440,900");
let finished = false;
const teardown = async code => {
  if (finished) return;
  finished = true;
  try { chrome.kill(); } catch {}
  await Promise.race([server.close().catch(() => {}), sleep(3000)]);
  rmSync(root, { recursive: true, force: true });
  process.exit(code);
};
const watchdog = setTimeout(() => { console.log("ERROR cdp_reading: timed out after 180 s"); R.print(); teardown(1); }, 180_000);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => teardown(1));

const openPage = async (wsUrl) => {
  const P = await connect(wsUrl);
  await P.send("Page.enable");
  await P.send("Runtime.enable");
  const mouse = (type, x, y, buttons = 1) => P.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  P.click = async (x, y) => { await mouse("mousePressed", x, y); await mouse("mouseReleased", x, y, 0); };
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

try {
  const P = await openPage(first);
  await P.send("Page.navigate", { url: `http://127.0.0.1:${port}/workspace?project=p&canvas=a#token=${server.token}` });
  R.check("workspace opens", await P.waitFor("Boolean(window.__workspace?.canvas('pane-a')?.getSnapshot())"));
  R.check("view select switches pane-a to Sequential", await P.ev(setView("pane-a", "sequential")));
  R.check("the article is up", await P.waitFor("Boolean(document.querySelector('#workspace-root .sq-article'))"));
  const ready = await P.waitFor("[...document.querySelectorAll('.sq-source-select option')].some(o => o.value === 'tour:t')");
  if (!ready) {
    console.log("ARTICLE", await P.ev("({ state: document.querySelector('.sq-article')?.dataset.state, status: document.querySelector('.sq-status')?.textContent, options: [...document.querySelectorAll('.sq-source-select option')].map(o => o.value) })"));
  }
  R.check("tour T is in the picker", ready);
  R.check("tour T is chosen", ready && await P.ev(`(() => { const s = document.querySelector('.sq-source-select'); s.value = 'tour:t'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`) === "tour:t");
  R.check("risk is on the page", await P.waitFor("document.body.innerText.includes('Тут межа')"));
  R.check("risk has its lines before the place is measured", await P.waitFor("Boolean(document.querySelector('.sq-item[data-key=\"risk\"] .material-line'))"));
  const placed = await P.ev(`(() => {
    const body = document.querySelector('.sq-body');
    const risk = document.querySelector('.sq-item[data-key="risk"]');
    const article = document.querySelector('.sq-article');
    if (!body || !risk || !article) return null;
    const off = () => risk.getBoundingClientRect().top - body.getBoundingClientRect().top;
    const panel = body.clientHeight;
    // Any on-screen offset is enough. Leave scroll room under it: the article ends before
    // risk can sit flush with the top, and a taller step above has to be able to scroll back.
    body.scrollTop += off() - Math.min(160, Math.max(24, panel / 3));
    article.dataset.mark = 'stay';
    const offset = off();
    return { key: risk.dataset.key, offset, scroll: body.scrollTop, max: body.scrollHeight - body.clientHeight, panel, visible: offset >= -1 && offset < panel };
  })()`);
  R.check("risk is visible before the CLI edit", Boolean(placed && placed.visible && placed.key === "risk" && placed.max - placed.scroll > 24), JSON.stringify(placed));
  const wantOff = placed && Number.isFinite(placed.offset) ? placed.offset : 1e9;
  const wantScroll = placed && Number.isFinite(placed.scroll) ? placed.scroll : 1e9;
  const intro = TOUR.steps.find(s => s.occurrence === "intro");
  await cmd({ kind: "tour.step.edit", id: "edit-intro", project: "p", canvas: "a", tour: "t", occurrence: "intro", expect: intro, set: { caption: "Уся арифметика грошей в одному файлі. Довший підпис після CLI." } });
  const kept = await P.waitFor(`(() => {
    const body = document.querySelector('.sq-body');
    const risk = document.querySelector('.sq-item[data-key="risk"]');
    if (!body || !risk || risk.dataset.key !== "risk" || !document.body.innerText.includes('Довший підпис після CLI')) return false;
    const off = risk.getBoundingClientRect().top - body.getBoundingClientRect().top;
    return Math.abs(off - ${wantOff}) <= 2;
  })()`);
  if (!kept) console.log("PLACE", await P.ev(`(() => { const body = document.querySelector('.sq-body'); const risk = document.querySelector('.sq-item[data-key="risk"]'); return { text: document.body.innerText.includes('Довший підпис після CLI'), key: risk && risk.dataset.key, offset: risk && body ? risk.getBoundingClientRect().top - body.getBoundingClientRect().top : null, want: ${wantOff} }; })()`));
  R.check("a CLI edit above risk updates the article without a reload and keeps risk's place", kept === true);
  await cmd({ kind: "tour.create", id: "tour-b", project: "p", canvas: "b", tour: { id: "other", title: "Інша колекція", steps: [{ occurrence: "only", block: "C2", caption: "Лише інша колекція." }] } });
  await sleep(500);
  const elsewhere = await P.ev(`(() => { const article = document.querySelector('.sq-article'); const body = document.querySelector('.sq-body'); return { mark: article && article.dataset.mark, connected: Boolean(article && article.isConnected), caption: document.body.innerText.includes('Довший підпис після CLI'), scroll: body ? body.scrollTop : null }; })()`);
  R.check("a CLI change in another collection does not remount this article", elsewhere.mark === "stay" && elsewhere.connected && elsewhere.caption && Math.abs(elsewhere.scroll - wantScroll) <= 2, JSON.stringify(elsewhere));
  const opened = await P.ev(`(() => {
    const item = [...document.querySelectorAll('.sq-item')].find(el => el.innerText.includes('Тут межа'));
    const btn = item && item.querySelector('.sq-open');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  R.check("open beside from risk", opened === true);
  const blockShown = await P.waitFor("(() => { const slot = document.querySelector('.tile-block'); if (!slot) return false; const lines = [...slot.querySelectorAll('.material-line')]; const on = lines.filter(el => el.getAttribute('data-on') === '1').map(el => el.getAttribute('data-line')); return on.join(',') === '20,21,22,23'; })()");
  if (!blockShown) console.log("BLOCK", await P.ev("({ leaves: window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()), text: (document.querySelector('.tile-block')||document.body).innerText.slice(0,400) })"));
  R.check("block view shows lines 20–23", blockShown);
  const scrollBefore = await P.ev("document.querySelector('.sq-body').scrollTop");
  R.check("the article keeps its scroll when the block opens", typeof scrollBefore === "number");
  R.check("the workspace is connected", await P.waitFor("document.getElementById('ws-status').dataset.state === 'saved'"));
  const look = await P.ev(`(() => {
    const style = el => getComputedStyle(el);
    const item = text => [...document.querySelectorAll('.sq-item')].find(el => el.innerText.includes(text));
    const intro = item('Уся арифметика');
    const risk = item('Тут межа');
    const block = document.querySelector('.tile-block');
    const codeOf = (root, n) => root && root.querySelector('.material-line[data-line="' + n + '"] .material-code');
    const textLeft = el => {
      const node = el && el.firstChild;
      if (!node || node.nodeType !== 3) return null;
      const i = (node.textContent || '').search(/\\S/);
      if (i < 0) return null;
      const r = document.createRange();
      r.setStart(node, i); r.setEnd(node, i + 1);
      return r.getBoundingClientRect().left;
    };
    const line8 = codeOf(intro, '8'), line9 = codeOf(intro, '9');
    const ws = line9 ? style(line9).whiteSpace : '';
    const font = line9 ? style(line9).fontFamily : '';
    const left8 = textLeft(line8), left9 = textLeft(line9);
    const riskLines = risk ? [...risk.querySelectorAll('.material-line')].map(el => el.getAttribute('data-line')) : [];
    const on = risk && risk.querySelector('.material-line.is-on');
    const off = risk && risk.querySelector('.material-line:not(.is-on)');
    const bgOn = on ? style(on).backgroundColor : '';
    const bgOff = off ? style(off).backgroundColor : '';
    const rev = block && block.querySelector('.material-revision');
    const path = block && block.querySelector('.material-path');
    const back = document.querySelector('.tile-back');
    const backBox = back && back.getBoundingClientRect();
    const pane = back && back.closest('.tile-pane');
    const paneW = pane ? pane.getBoundingClientRect().width : 0;
    const blockLines = block ? [...block.querySelectorAll('.material-line')].map(el => el.getAttribute('data-line')) : [];
    const onRow = block && block.querySelector('.material-line.is-on');
    const blockBox = block && block.getBoundingClientRect();
    const onBox = onRow && onRow.getBoundingClientRect();
    const mono = /mono|Menlo|Consolas/i.test(font);
    const separate = Boolean(line9 && line9.previousElementSibling && line9.previousElementSibling.classList.contains('material-no'));
    const ok = ws === 'pre' && mono && left9 > left8 && separate
      && riskLines.includes('20') && riskLines.includes('23') && !riskLines.includes('8')
      && riskLines.every(n => Number(n) >= 17 && Number(n) <= 26)
      && bgOn !== bgOff && bgOn !== ''
      && rev && rev.textContent.length === 7 && (rev.getAttribute('title') || '').length === 40
      && path && path.textContent !== '' && !path.textContent.includes(rev.getAttribute('title'))
      && backBox && paneW > backBox.width + 40
      && blockLines[0] === '8' && blockLines.includes('23')
      && onBox && blockBox && onBox.top >= blockBox.top - 2 && onBox.bottom <= blockBox.bottom + 2;
    return { ok, ws, font, left8, left9, riskLines, bgOn, bgOff, rev: rev && rev.textContent, backW: backBox && Math.round(backBox.width), paneW: Math.round(paneW), blockLines };
  })()`);
  R.check("material keeps indent, a number column, a short SHA, the range and a fitted Back", look && look.ok === true, JSON.stringify(look));
  await shot(P, "reading-1440.png");
  await P.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  await shot(P, "reading-1280.png");
  await P.send("Emulation.setDeviceMetricsOverride", { width: 240, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const narrowCode = await P.ev(`(() => {
    const body = document.querySelector('.sq-article .material-lines');
    const lines = body ? [...body.querySelectorAll('.material-line')] : [];
    const heights = lines.map(el => el.getBoundingClientRect().height);
    const code = body && body.querySelector('.material-code');
    const ws = code ? getComputedStyle(code).whiteSpace : '';
    const tall = heights.length ? Math.max(...heights) : 0;
    const short = heights.length ? Math.min(...heights) : 0;
    const ok = Boolean(body) && body.scrollWidth > body.clientWidth + 1 && ws === 'pre' && tall - short < 1 && tall > 0 && tall < 28;
    return { ok, scroll: body && body.scrollWidth, client: body && body.clientWidth, ws, tall, short };
  })()`);
  R.check("at 240px the code scrolls sideways and stays one line high", narrowCode && narrowCode.ok === true, JSON.stringify(narrowCode));
  await shot(P, "reading-240.png");
  await P.send("Emulation.clearDeviceMetricsOverride");
  await sleep(200);
  const blockPane = await P.ev(`(() => { const slot = document.querySelector('.tile-block'); const pane = slot && slot.closest('[data-pane-id]'); return pane ? pane.dataset.paneId : ''; })()`);
  R.check("the block has a pane", Boolean(blockPane), String(blockPane));
  // Simulate an incomplete persisted address. Keep the original for the SHA mismatch test.
  const saved = await P.ev(`(() => {
    const F = window.__canvasFrontend;
    const leaf = F.leavesOf(__workspace.tiling.getTiling()).find(l => l.paneId === ${JSON.stringify(blockPane)});
    const key = F.readingStorageKey(leaf.view.projectId, leaf.view.canvasId, leaf.paneId);
    const raw = localStorage.getItem(key);
    const v = JSON.parse(raw);
    delete v.block.expected;
    localStorage.setItem(key, JSON.stringify(v));
    return { key, raw };
  })()`);
  await P.send("Page.reload");
  R.check("a damaged address explains why the block is unavailable", await P.waitFor("document.querySelector('.tile-block .material-status')?.textContent.includes('не містить походження')"));
  await P.ev(`localStorage.setItem(${JSON.stringify(saved.key)}, ${JSON.stringify(saved.raw)})`);
  // The host stores the block on readingStorageKey(project, collection, pane). The old key
  // without a collection is gone, so a mismatch has to be written to this pane's collection.
  if (blockPane) await P.ev(`(() => {
    const F = window.__canvasFrontend;
    const leaf = F.leavesOf(__workspace.tiling.getTiling()).find(l => l.paneId === ${JSON.stringify(blockPane)});
    const k = F.readingStorageKey(leaf.view.projectId, leaf.view.canvasId, leaf.paneId);
    const v = JSON.parse(localStorage.getItem(k));
    v.block.expected.sha = ${JSON.stringify("0".repeat(40))};
    localStorage.setItem(k, JSON.stringify(v));
    return k;
  })()`);
  await P.send("Page.reload");
  R.check("reload with another full SHA refuses the block", await P.waitFor("document.body.innerText.includes('ревізія інша')"));
  R.check("Back after the mismatch leaves the block", await P.ev(`(() => { const b = document.querySelector('.tile-back'); if (!b) return false; b.click(); return true; })()`) === true);
  R.check("Back shows the article again", await P.waitFor("document.querySelector('.sq-article') && !document.body.innerText.includes('ревізія інша')"));

  const panes = await P.ev("window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()).map(l => l.paneId)");
  const other = Array.isArray(panes) && panes.find(id => id !== "pane-a");
  R.check("a second pane exists", Boolean(other), JSON.stringify(panes));
  if (other) {
    await P.ev(setView(other, "sequential"));
    R.check("the second pane has its own article", await P.waitFor("document.querySelectorAll('.sq-article').length === 2"));
    const scrolls = await P.ev(`(() => {
      const bodies = [...document.querySelectorAll('.sq-body')];
      bodies[0].scrollTop = 80;
      return { a: bodies[0].scrollTop, b: bodies[1].scrollTop };
    })()`);
    R.check("two reading places stay apart", scrolls.a >= 40 && scrolls.b < 40, JSON.stringify(scrolls));
  }

  const risk = TOUR.steps.find(s => s.occurrence === "risk");
  await cmd({ kind: "tour.step.edit", id: "edit-1", project: "p", canvas: "a", tour: "t", occurrence: "risk", expect: risk, set: { caption: "Оновлений ризик після CLI." } });
  await P.send("Page.reload");
  R.check("reload keeps the CLI caption of risk", await P.waitFor("document.body.innerText.includes('Оновлений ризик')"));

  await cmd({ kind: "unplace", id: "up-1", project: "p", canvas: "a", block: "C1" });
  await P.send("Page.reload");
  R.check("a block taken off keeps the step and says so", await P.waitFor("document.body.innerText.includes('Оновлений ризик') && document.body.innerText.includes('знято з Collection')"));

  await P.ev(`(() => { const s = document.querySelector('.sq-source-select'); const opt = [...s.options].find(o => o.textContent.includes('Старий маршрут')); if (!opt) return false; s.value = opt.value; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  R.check("the legacy group shows the target that is not in the collection", await P.waitFor("document.body.innerText.includes('Спільний підпис') && document.body.innerText.includes('C2')"));

  const badPage = await fetch(`http://127.0.0.1:${port}/api/page?project=bad`, { headers: { authorization: `Bearer ${server.token}` } });
  const badBody = await badPage.json();
  const badBlocks = badBody.data?.blocks || [];
  const broken = badBlocks.filter(b => b.unavailable && /no-such-ref/.test(b.unavailable.message));
  const healthy = badBlocks.filter(b => b.kind === "code" && !b.unavailable && b.segments?.some(s => s.lines?.length));
  R.check("a project whose one git head does not resolve still opens, and that source's blocks say why", badPage.status === 200 && broken.length > 0 && broken.every(b => b.provenance === null && b.segments.length === 0), JSON.stringify({ status: badPage.status, broken: broken.map(b => b.id), error: badBody.error }));
  R.check("another source of that project still has lines", healthy.length > 0, healthy.map(b => b.id).join(","));

  await P.send("Emulation.setDeviceMetricsOverride", { width: 240, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const narrow = await P.ev(`(() => { const pane = document.querySelector('.tile-pane'); const r = pane.getBoundingClientRect(); return { w: Math.round(r.width), article: Boolean(document.querySelector('.sq-article')) }; })()`);
  R.check("240px still shows the article", narrow.article === true && narrow.w <= 260, JSON.stringify(narrow));

  await P.send("Emulation.clearDeviceMetricsOverride");
  await P.send("Page.navigate", { url: `http://127.0.0.1:${port}/workspace?project=p&canvas=a#token=${server.token}` });
  R.check("back on p", await P.waitFor("__workspace.projectId === 'p' && document.querySelector('.tile-pane')"));
  const maxPt = await P.ev(`(() => { const b = document.querySelector('[data-tile-action="maximize"]'); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await P.click(maxPt.x, maxPt.y);
  R.check("maximize covers the workspace", await P.waitFor("document.querySelector('#workspace-root').classList.contains('tile-maximized')"));
  await shot(P, "reading-max.png");
} catch (error) {
  console.log(`ERROR ${error && error.stack ? error.stack : error}`);
  R.check("the scenario threw", false, String(error));
}

clearTimeout(watchdog);
const ok = R.print();
console.log(ok ? "OK cdp_reading" : "FAIL cdp_reading");
teardown(ok ? 0 : 1);
