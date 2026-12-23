#!/usr/bin/env node
// Two Spatial Views of one server collection. Also run by npm run check.
//   node core/tools/cdp_workspace_host.mjs [--shots <dir>]
// Builds a temp folder, starts the local server, and drives headless Chrome:
// login, late /api/page answers, a split, one move seen in both panes, independent cameras,
// and a close that leaves the other pane's port.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { WORK, connect, launch, results, sleep } from "./cdp.mjs";
import { startServer } from "../persist/server.mjs";
import { nodeFs } from "../persist/node.mjs";

const shotFlag = process.argv.indexOf("--shots");
const shotDir = shotFlag >= 0 ? process.argv[shotFlag + 1] : "";
if (shotFlag >= 0 && !shotDir) throw new Error("--shots needs a directory");
if (shotDir) mkdirSync(shotDir, { recursive: true });

const R = results();
const root = mkdtempSync(join(WORK, "unified-projects."));
const text = (id, title) => ({ id, kind: "text", title, content: `${title}\nрядок 2\nрядок 3` });
mkdirSync(join(root, "alpha"));
writeFileSync(join(root, "alpha", "project.json"), JSON.stringify({
  format: "canvas-project/1", id: "alpha", title: "Alpha",
  blocks: [text("T1", "Спільний"), text("T2", "Другий")],
  canvases: [
    { id: "main", title: "Огляд", placements: [{ block: "T1", x: 0, y: 0 }, { block: "T2", x: 700, y: 0 }] },
    { id: "side", title: "Деталь", placements: [{ block: "T1", x: 40, y: 40 }] },
  ],
}, null, 2));
mkdirSync(join(root, "beta"));
writeFileSync(join(root, "beta", "project.json"), JSON.stringify({
  format: "canvas-project/1", id: "beta", title: "Beta",
  blocks: [text("T1", "Інший T1")],
  canvases: [{ id: "only", title: "Єдина", placements: ["T1"] }],
}, null, 2));

let server = await startServer(root, { fs: nodeFs });
const port = server.port;
const canvasFile = (project, canvas) => JSON.parse(readFileSync(join(root, project, "canvases", `${canvas}.json`), "utf8"));

const { chrome, first } = await launch(0, "unified", "1440,900");
let finished = false;
const teardown = async code => {
  if (finished) return;
  finished = true;
  try { chrome.kill(); } catch {}
  await Promise.race([server.close().catch(() => {}), sleep(3000)]);
  process.exit(code);
};
const watchdog = setTimeout(() => { console.log("ERROR cdp_workspace_host: timed out after 180 s"); R.print(); teardown(1); }, 180_000);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => teardown(1));
process.on("uncaughtException", e => { console.log(`ERROR ${e && e.stack ? e.stack.split("\n")[0] : e}`); teardown(1); });

const openPage = async wsUrl => {
  const paused = [];
  const P = await connect(wsUrl, m => { if (m.method === "Fetch.requestPaused") paused.push(m.params); });
  P.paused = paused;
  await P.send("Page.enable");
  await P.send("Runtime.enable");
  const mouse = (type, x, y, buttons = 1) => P.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  P.click = async (x, y) => { await mouse("mousePressed", x, y); await mouse("mouseReleased", x, y, 0); };
  P.press = async (x, y) => { await mouse("mousePressed", x, y); for (let i = 1; i <= 6; i++) await mouse("mouseMoved", x + 20 * i, y + 10 * i); };
  P.drop = async (x, y) => mouse("mouseReleased", x + 120, y + 60, 0);
  P.drag = async (x, y) => { await P.press(x, y); await P.drop(x, y); };
  P.ready = async () => {
    for (let i = 0; i < 150; i++) {
      try {
        if (await P.ev("Boolean(window.__workspace?.canvas('pane-a')?.getSnapshot()) && __workspace.client.status().connected")) return true;
      } catch {}
      await sleep(100);
    }
    return false;
  };
  P.waitFor = async (expr, ms = 5000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      try { if (await P.ev(expr)) return true; } catch {}
      await sleep(50);
    }
    return false;
  };
  return P;
};

const until = async (pred, ms = 5000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await pred()) return true; await sleep(50); }
  return false;
};

try {
  const P = await openPage(first);
  await P.send("Page.navigate", { url: `http://127.0.0.1:${port}/workspace?project=alpha&canvas=main#token=${server.token}` });
  R.check("workspace opens the collection", await P.ready());
  const href = await P.ev("location.href");
  R.check("no token in the address after login", !href.includes(server.token) && !href.includes("token"), href.replace(server.token, "<token>"));
  const tours = await P.ev(`(() => {
    const canvas = __workspace.canvas('pane-a');
    const snap = canvas.getSnapshot();
    const blocks = document.querySelectorAll('#workspace-root .block').length;
    return {
      empty: Array.isArray(snap.tours) && snap.tours.length === 0,
      same: snap.rev === snap.rev && snap.placements && snap.placements.T1 != null,
      blocks,
      live: canvas.getSnapshot().rev === snap.rev && document.querySelectorAll('#workspace-root .block').length === blocks,
    };
  })()`);
  R.check("a snapshot carrying tours: [] leaves the pane up", tours.empty && tours.same && tours.blocks >= 2 && tours.live, JSON.stringify(tours));
  R.check("header names the collection", await P.ev("document.getElementById('ws-collection').textContent") === "Огляд");
  R.check("the word Колекція is in the header", (await P.ev("document.querySelector('.ws-bar').innerText")).includes("Колекція"));
  R.check("status: saved", await P.ev("document.getElementById('ws-status').dataset.state") === "saved");

  // Late page data: alpha → beta → alpha, answers released 3, 2, 1. Only the latest alpha is mounted.
  await P.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/page*", requestStage: "Request" }] });
  P.paused.length = 0;
  await P.ev("__workspace.showProject('alpha'), __workspace.showProject('beta'), __workspace.showProject('alpha'), 1");
  R.check("three page fetches were paused", await until(() => P.paused.length === 3), `paused ${P.paused.length}`);
  for (const k of [2, 1, 0]) {
    await P.send("Fetch.continueRequest", { requestId: P.paused[k].requestId });
    await sleep(200);
  }
  await P.send("Fetch.disable");
  R.check("late answers settle on alpha", await P.waitFor("__workspace.projectId === 'alpha' && __workspace.canvas('pane-a')?.getSnapshot()"));
  const afterLate = await P.ev(`({
    project: __workspace.projectId,
    beta: document.body.innerText.includes("Інший T1"),
    panes: document.querySelectorAll("#workspace-root .tile-pane").length,
    title: document.getElementById("ws-collection").textContent,
  })`);
  R.check("a late beta page is not shown", afterLate.project === "alpha" && afterLate.beta === false && afterLate.panes === 1 && afterLate.title === "Огляд", JSON.stringify(afterLate));

  const splitPt = await P.ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] [data-tile-action="row"]'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2, w: q.width }; })()`);
  R.check("split control is on screen", splitPt.w > 2, JSON.stringify(splitPt));
  await P.click(splitPt.x, splitPt.y);
  R.check("split opens the same collection in a second pane", await P.waitFor("__workspace.canvas('pane-2')?.getSnapshot()?.rev === __workspace.canvas('pane-a').getSnapshot().rev"));
  const leaves = await P.ev(`window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()).map(l => ({ pane: l.paneId, canvas: l.view.canvasId }))`);
  R.check("both panes show main", JSON.stringify(leaves) === '[{"pane":"pane-a","canvas":"main"},{"pane":"pane-2","canvas":"main"}]', JSON.stringify(leaves));
  const ports = await P.ev("({ a: Boolean(__workspace.portOf('pane-a')), b: Boolean(__workspace.portOf('pane-2')) })");
  R.check("each pane holds its own port", ports.a === true && ports.b === true, JSON.stringify(ports));
  const saveShot = async name => {
    if (!shotDir) return;
    const shot = await P.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(resolve(shotDir, name), Buffer.from(shot.result.data, "base64"));
  };

  const header = await P.ev(`(() => { const e = document.querySelector('#workspace-root [data-pane-id="pane-a"] .block[data-block="T1"] .bh'); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 }; })()`);
  const viewRight = await P.ev("__workspace.canvas('pane-2').getView()");
  await P.drag(header.x, header.y);
  R.check("the move reaches both panes", await P.waitFor("__workspace.canvas('pane-a').getSnapshot().rev >= 1 && __workspace.canvas('pane-2').getSnapshot().rev >= 1 && __workspace.canvas('pane-2').getSnapshot().placements.T1.manual.x !== 0"));
  const onDisk = canvasFile("alpha", "main").placements.find(p => p.block === "T1");
  const shown = await P.ev("__workspace.canvas('pane-2').getSnapshot().placements.T1.manual");
  R.check("the move is in canvases/main.json", onDisk && onDisk.x === shown.x && onDisk.y === shown.y, JSON.stringify({ onDisk, shown }));
  const viewRightAfterMove = await P.ev("__workspace.canvas('pane-2').getView()");
  R.check("the other pane's camera stays during the move", Math.abs(viewRight.x - viewRightAfterMove.x) < 1.5 && Math.abs(viewRight.y - viewRightAfterMove.y) < 1.5 && Math.abs(viewRight.s - viewRightAfterMove.s) < 1e-4, JSON.stringify({ viewRight, viewRightAfterMove }));

  const viewA = await P.ev("__workspace.canvas('pane-a').getView()");
  await P.ev(`(() => { const vp = document.querySelector('[data-pane-id="pane-2"] [data-role="viewport"]'); const r = vp.getBoundingClientRect(); vp.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })); return 1; })()`);
  await sleep(100);
  const viewAAfter = await P.ev("__workspace.canvas('pane-a').getView()");
  const viewRightAfter = await P.ev("__workspace.canvas('pane-2').getView()");
  R.check("zooming the right pane leaves the left camera", Math.abs(viewA.s - viewAAfter.s) < 1e-4 && Math.abs(viewRightAfter.s - viewAAfter.s) > 1e-4, JSON.stringify({ viewA, viewAAfter, viewRightAfter }));

  // Exercise the actual server + CLI + SSE path, including repeated targets with distinct captions.
  const tourFile = join(root, "review-tour.json");
  const steps = [
    { occurrence: "intro", block: "T1", range: [1, 2], caption: "Початок" },
    { occurrence: "again", block: "T1", range: [2, 3], caption: "Перевірка" },
  ];
  writeFileSync(tourFile, JSON.stringify({ id: "walk", title: "Маршрут", steps }));
  const cliPath = join(dirname(fileURLToPath(import.meta.url)), "..", "cli.mjs");
  await promisify(execFile)(process.execPath, [cliPath, "tour", root, "alpha", "main", tourFile]);
  const bothHaveTour = await P.waitFor(`["pane-a", "pane-2"].every(id => {
    const tour = __workspace.canvas(id).getSnapshot().tours.find(t => t.id === "walk");
    return tour?.steps.length === 2 && tour.steps[0].caption === "Початок" &&
      tour.steps[1].caption === "Перевірка" && tour.steps[1].range[0] === 2;
  })`);
  R.check("both panes see the real CLI tour with distinct occurrences", bothHaveTour);
  const afterTour = await P.ev(`["pane-a", "pane-2"].map(id => __workspace.canvas(id).getView())`);
  R.check("receiving a tour keeps both independent cameras",
    [viewAAfter, viewRightAfter].every((v, i) => Math.abs(v.x - afterTour[i].x) < 1 &&
      Math.abs(v.y - afterTour[i].y) < 1 && Math.abs(v.s - afterTour[i].s) < 1e-4));

  const pinBtn = await P.ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] [data-mode="pin"]'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await P.click(pinBtn.x, pinBtn.y);
  const pinSpot = await P.ev(`(() => { const vp = document.querySelector('[data-pane-id="pane-a"] [data-role="viewport"]'); const r = vp.getBoundingClientRect(); return { x: r.right - 80, y: r.bottom - 80 }; })()`);
  await P.click(pinSpot.x, pinSpot.y);
  R.check("a pin is on both panes", await P.waitFor("document.querySelectorAll('#workspace-root .pin').length >= 2"));
  R.check("a new pin unfolds the note field", await P.ev("document.querySelector('[data-pane-id=\"pane-a\"] [data-role=\"pinpanel\"]').classList.contains('pin-folded')") === false);
  const typeNote = async (width, height) => {
    await P.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(150);
    await P.ev(`(() => {
      const panel = document.querySelector('[data-pane-id="pane-a"] [data-role="pinpanel"]');
      panel.classList.add('pin-folded');
      panel.querySelector('[data-role="pin-fold"]').setAttribute('aria-expanded', 'false');
      const input = panel.querySelector('[data-role="pinlist"] input');
      input.blur();
      input.focus();
      // The first edit can arrive from the server during blur/focus. Replace the
      // displayed value after focus, as a user selecting the existing note would.
      input.select();
      return 1;
    })()`);
    await P.send("Input.insertText", { text: "cfp" });
    await P.ev(`(() => { const i = document.querySelector('[data-pane-id="pane-a"] [data-role="pinlist"] input'); i.dispatchEvent(new Event("input", { bubbles: true })); return 1; })()`);
    await P.key("KeyC");
    await sleep(40);
    return P.ev(`({
      open: !document.querySelector('[data-pane-id="pane-a"] [data-role="pinpanel"]').classList.contains('pin-folded'),
      value: document.querySelector('[data-pane-id="pane-a"] [data-role="pinlist"] input').value,
      copy: document.querySelector('[data-pane-id="pane-a"] .canvas-root').classList.contains('mode-copy'),
    })`);
  };
  const at1280 = await typeNote(1280, 800);
  R.check("at 1280 a focused note takes cfp and stays out of copy mode", at1280.open === true && at1280.value === "cfp" && at1280.copy === false, JSON.stringify(at1280));
  R.check("the first edit reached both panes before editing again", await P.waitFor(`[...document.querySelectorAll('[data-role="pinlist"] input')].filter(i => i.value === 'cfp').length >= 2`));
  const at240 = await typeNote(500, 700);
  R.check("at 240 a focused note takes cfp and stays out of copy mode", at240.open === true && at240.value === "cfp" && at240.copy === false, JSON.stringify(at240));
  await P.send("Emulation.clearDeviceMetricsOverride");
  await sleep(100);
  const foldPt = await P.ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] [data-role="pin-fold"]'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await P.click(foldPt.x, foldPt.y);
  await P.click(foldPt.x, foldPt.y);
  R.check("the pin draft survives folding", await P.ev("document.querySelector('[data-pane-id=\"pane-a\"] [data-role=\"pinlist\"] input').value === 'cfp'"));
  await P.ev(`document.querySelectorAll('[data-role="pinpanel"]').forEach(p => p.classList.remove('pin-folded')), 1`);
  await sleep(100);
  await saveShot("workspace-host-1440.png");
  await P.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  await saveShot("workspace-host-1280.png");
  await P.send("Emulation.setDeviceMetricsOverride", { width: 500, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  await saveShot("workspace-host-240.png");
  await P.send("Emulation.clearDeviceMetricsOverride");
  await sleep(150);
  const viewBeforeImport = await P.ev("({ a: __workspace.canvas('pane-a').getView(), b: __workspace.canvas('pane-2').getView() })");
  const mat = join(root, "..", `agent-${Date.now()}`);
  mkdirSync(mat);
  writeFileSync(join(mat, "index.html"), "<h1>Імпорт</h1><p>матеріал агента</p>");
  P.paused.length = 0;
  await P.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/page*", requestStage: "Request" }] });
  const cli = await promisify(execFile)(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "..", "cli.mjs"), "import", root, "alpha", mat, "--title", "Імпорт", "--canvas", "main", "--x", "80", "--y", "420"]);
  rmSync(mat, { recursive: true, force: true });
  const imported = JSON.parse(cli.stdout);
  R.check("the CLI import is placed", imported.ok === true && imported.place && imported.place.ok === true, cli.stdout);
  R.check("catalog refresh is in flight", await until(() => P.paused.length > 0));
  const nextFocus = await P.ev(`(() => {
    const host = __workspace.tiling;
    const next = host.getTiling().focusedPaneId === "pane-a" ? "pane-2" : "pane-a";
    host.focus(next);
    return next;
  })()`);
  await P.send("Fetch.disable");
  const blockSel = `#workspace-root .block[data-block="${imported.block}"]`;
  R.check("both panes show the imported block and the pin draft", await P.waitFor(`document.querySelectorAll('${blockSel}').length >= 2 && [...document.querySelectorAll('#workspace-root [data-role="pinlist"] input')].some(i => i.value === 'cfp')`, 8000));
  R.check("a pane focused during catalog refresh remains focused",
    await P.ev("__workspace.tiling.getTiling().focusedPaneId") === nextFocus);
  const noteOnDisk = canvasFile("alpha", "main").pins.some(p => p.note === "cfp");
  R.check("the pin draft is on disk", noteOnDisk);
  const viewAfterImport = await P.ev("({ a: __workspace.canvas('pane-a').getView(), b: __workspace.canvas('pane-2').getView() })");
  const near = (p, q) => Math.abs(p.x - q.x) < 1.5 && Math.abs(p.y - q.y) < 1.5 && Math.abs(p.s - q.s) < 1e-4;
  R.check("import keeps both cameras", near(viewBeforeImport.a, viewAfterImport.a) && near(viewBeforeImport.b, viewAfterImport.b), JSON.stringify({ viewBeforeImport, viewAfterImport }));

  const held = await P.ev("__workspace.canvas('pane-a').getSnapshot().placements.T1.manual");
  const holdPt = await P.ev(`(() => { const e = document.querySelector('#workspace-root [data-pane-id="pane-a"] .block[data-block="T1"] .bh'); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 }; })()`);
  await P.press(holdPt.x, holdPt.y);
  R.check("the drag holds the canvas", await until(() => server.hub.status("alpha", "main").leases === 1));
  let agentAnswer = null;
  server.hub.submit({ kind: "move", id: "agent-hold", project: "alpha", canvas: "main", block: "T1", expect: held, to: { x: 2000, y: 2000 } }, { role: "agent", session: "cli" }).then(o => { agentAnswer = o; });
  await sleep(300);
  R.check("the agent waits during the drag", agentAnswer === null && server.hub.status("alpha", "main").waiting === 1);
  await P.drop(holdPt.x, holdPt.y);
  R.check("the agent's stale move does not overwrite the drop", await until(() => agentAnswer !== null) && agentAnswer.result.reason === "stale", JSON.stringify(agentAnswer && agentAnswer.result));

  await server.hub.submit({ kind: "pin.add", id: "closed-pin", project: "alpha", canvas: "side", pin: { id: "k-side", x: 12, y: 12, note: "закрита" } }, { role: "agent", session: "cli" });
  await P.ev(`(() => { const s = document.querySelector('[data-pane-id="pane-2"] [data-tile-canvas]'); s.value = 'side'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  R.check("opening the closed collection shows the agent's pin", await P.waitFor("__workspace.canvas('pane-2').getSnapshot().pins.some(p => p.note === 'закрита')"));
  R.check("the other pane stays on the open collection", await P.ev("__workspace.canvas('pane-a').getSnapshot().pins.some(p => p.note === 'закрита')") === false);
  await P.ev(`(() => { const s = document.querySelector('[data-pane-id="pane-2"] [data-tile-canvas]'); s.value = 'main'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  R.check("the pane returns to the shared collection", await P.waitFor("__workspace.canvas('pane-2').getSnapshot().placements.T1"));

  const maxPt = await P.ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] [data-tile-action="maximize"]'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await P.click(maxPt.x, maxPt.y);
  await sleep(150);
  const maxed = await P.ev(`(() => { const host = document.querySelector('#workspace-root'); const pane = document.querySelector('[data-pane-id="pane-a"]'); const hr = host.getBoundingClientRect(); const pr = pane.getBoundingClientRect(); return { on: host.classList.contains('tile-maximized'), fills: Math.abs(pr.width - hr.width) < 2 && Math.abs(pr.height - hr.height) < 2, covered: document.querySelectorAll('#workspace-root .tile-covered').length }; })()`);
  R.check("maximize fills the host and covers the other pane", maxed.on && maxed.fills && maxed.covered === 1, JSON.stringify(maxed));
  const backPt = await P.ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] [data-tile-action="maximize"]'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await P.click(backPt.x, backPt.y);
  await sleep(150);
  const restored = await P.ev(`({ on: document.querySelector('#workspace-root').classList.contains('tile-maximized'), panes: document.querySelectorAll('#workspace-root .tile-pane').length })`);
  R.check("restore shows both panes", restored.on === false && restored.panes === 2, JSON.stringify(restored));

  await P.send("Emulation.setDeviceMetricsOverride", { width: 500, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const narrow = await P.ev(`(() => { const pane = document.querySelector('[data-pane-id="pane-a"]'); const w = pane.getBoundingClientRect().width; return { w, narrow: pane.classList.contains('tile-narrow'), menu: getComputedStyle(pane.querySelector('[data-tile-menu]')).display !== 'none' }; })()`);
  R.check("a pane near 240px uses the action menu", narrow.narrow && narrow.menu && narrow.w <= 260 && narrow.w >= 200, JSON.stringify(narrow));
  const pinsFit = await P.ev(`(() => {
    const pane = document.querySelector('[data-pane-id="pane-2"]');
    const panel = pane.querySelector('[data-role="pinpanel"]');
    panel.classList.add('pin-folded');
    const block = pane.querySelector('.block[data-block="T1"]');
    const vp = pane.querySelector('[data-role="viewport"]');
    const pr = panel.getBoundingClientRect();
    const br = block ? block.getBoundingClientRect() : null;
    const vr = vp.getBoundingClientRect();
    const vis = br && {
      left: Math.max(br.left, vr.left), top: Math.max(br.top, vr.top),
      right: Math.min(br.right, vr.right), bottom: Math.min(br.bottom, vr.bottom),
    };
    const overlap = !!(vis && vis.right > vis.left && vis.bottom > vis.top && pr.left < vis.right && pr.right > vis.left && pr.top < vis.bottom && pr.bottom > vis.top);
    const fold = pane.querySelector('[data-role="pin-fold"]');
    panel.classList.remove('pin-folded');
    const buttons = [...pane.querySelectorAll('[data-role="copypins"], [data-role="clearpins"], [data-role="pin-fold"]')];
    const clipped = buttons.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent);
    panel.classList.add('pin-folded');
    return { folded: panel.classList.contains('pin-folded'), overlap, h: pr.height, clipped, label: fold.textContent };
  })()`);
  R.check("a folded pin bar does not cover T1 and its buttons are not clipped", pinsFit.folded && pinsFit.overlap === false && pinsFit.h <= 40 && pinsFit.clipped.length === 0, JSON.stringify(pinsFit));
  const menuPt = await P.ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] [data-tile-menu]'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await P.click(menuPt.x, menuPt.y);
  await sleep(80);
  const menuOpen = await P.ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] [data-tile-action="maximize"]'); const q = b.getBoundingClientRect(); return { w: q.width, h: q.height, label: b.textContent }; })()`);
  R.check("the narrow menu shows maximize", menuOpen.w > 2 && menuOpen.h > 2 && menuOpen.label === "Розгорнути", JSON.stringify(menuOpen));
  await P.send("Emulation.clearDeviceMetricsOverride");
  await sleep(150);

  const beforeReload = await P.ev(`({
    panes: window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()).map(l => l.paneId + ':' + l.view.canvasId).join(','),
    a: __workspace.canvas('pane-a').getView(),
    note: __workspace.canvas('pane-a').getSnapshot().pins.some(p => p.note === 'cfp'),
  })`);
  await P.send("Page.reload");
  R.check("reload opens the collection again", await P.ready());
  const afterReload = await P.ev(`({
    panes: window.__canvasFrontend.leavesOf(__workspace.tiling.getTiling()).map(l => l.paneId + ':' + l.view.canvasId).join(','),
    a: __workspace.canvas('pane-a').getView(),
    note: __workspace.canvas('pane-a').getSnapshot().pins.some(p => p.note === 'cfp'),
  })`);
  R.check("reload keeps the tree, the camera and the pin", afterReload.panes === beforeReload.panes && near(beforeReload.a, afterReload.a) && afterReload.note === true, JSON.stringify({ beforeReload, afterReload }));

  await server.close();
  R.check("the page shows it is offline", await P.waitFor("document.getElementById('ws-status').dataset.state === 'offline'", 8000));
  server = await startServer(root, { fs: nodeFs, port });
  R.check("the page reconnects after the server restart", await P.waitFor("__workspace.client.status().connected && __workspace.canvas('pane-a').getSnapshot().pins.some(p => p.note === 'cfp')", 10000));

  const closePt = await P.ev(`(() => { const b = document.querySelector('[data-pane-id="pane-2"] [data-tile-action="close"]'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await P.click(closePt.x, closePt.y);
  await sleep(150);
  const closed = await P.ev(`({
    panes: document.querySelectorAll("#workspace-root .tile-pane").length,
    a: Boolean(__workspace.portOf("pane-a")),
    b: __workspace.portOf("pane-2"),
    rev: __workspace.canvas("pane-a")?.getSnapshot()?.rev,
  })`);
  R.check("closing one pane keeps the other's port and snapshot", closed.panes === 1 && closed.a === true && closed.b === null && closed.rev >= 1, JSON.stringify(closed));

  const projectBtn = await P.ev(`(() => { const b = document.getElementById('ws-new-project'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await P.click(projectBtn.x, projectBtn.y);
  await P.ev("document.getElementById('ws-create-title').focus(), 1");
  await P.send("Input.insertText", { text: "Зошит" });
  await P.ev("document.getElementById('ws-create').requestSubmit(), 1");
  R.check("a new project opens from the page", await P.waitFor("[...document.querySelectorAll('#ws-project option')].some(o => o.textContent === 'Зошит') && document.getElementById('ws-message').textContent.includes('немає колекцій')"));
  const collectionBtn = await P.ev(`(() => { const b = document.getElementById('ws-new-collection'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await P.click(collectionBtn.x, collectionBtn.y);
  await P.ev("document.getElementById('ws-create-title').focus(), 1");
  await P.send("Input.insertText", { text: "Огляд зошита" });
  await P.ev("document.getElementById('ws-create').requestSubmit(), 1");
  R.check("a new collection opens in a pane", await P.waitFor("document.getElementById('ws-collection').textContent === 'Огляд зошита' && __workspace.canvas('pane-a') && __workspace.canvas('pane-a').getSnapshot() && __workspace.canvas('pane-a').getSnapshot().rev === 0", 8000));
  R.check("no page exceptions", P.exceptions.length === 0, P.exceptions.join(" | "));
} catch (e) {
  R.error(e);
} finally {
  clearTimeout(watchdog);
  const ok = R.print();
  await teardown(ok ? 0 : 1);
}
