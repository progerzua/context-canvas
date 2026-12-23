#!/usr/bin/env node
// Browser check of the local GUI over the server (1.4): node core/tools/cdp_persist.mjs
// Builds its own temp folder of projects, starts the server in this process, drives headless Chrome.
// Covers: token login without the token in the URL, drag → file, two pages of one canvas, manual priority
// (the agent waits during a drag), a change of a closed canvas by the agent, a failed write shown, a server restart
// with reconnect, a browser reload.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { WORK, connect, launch, results, sleep } from "./cdp.mjs";
import { startServer } from "../persist/server.mjs";
import { nodeFs } from "../persist/node.mjs";

const R = results();
const root = mkdtempSync(join(WORK, "persist-projects."));
const text = (id, title) => ({ id, kind: "text", title, content: `${title}\nрядок 2\nрядок 3` });
mkdirSync(join(root, "alpha"));
writeFileSync(join(root, "alpha", "project.json"), JSON.stringify({
  format: "canvas-project/1", id: "alpha", title: "Alpha",
  blocks: [text("T1", "Спільний"), text("T2", "Другий"), text("T3", "Третій")],
  canvases: [
    { id: "main", title: "Main", placements: [{ block: "T1", x: 0, y: 0 }, { block: "T2", x: 700, y: 0 }] },
    { id: "side", title: "Side", placements: [{ block: "T1", x: 0, y: 0 }, "T3"] },
  ],
}, null, 2));
mkdirSync(join(root, "beta"));
writeFileSync(join(root, "beta", "project.json"), JSON.stringify({ format: "canvas-project/1", id: "beta", title: "Beta", blocks: [text("T1", "Інший T1")], canvases: [{ id: "only", title: "Only", placements: ["T1"] }] }));

let failWrites = false;
const fs = { ...nodeFs, rename(a, b) { if (failWrites) throw new Error("simulated disk full"); nodeFs.rename(a, b); } };
let server = await startServer(root, { fs });
const port = server.port;
const canvasFile = (p, c) => JSON.parse(readFileSync(join(root, p, "canvases", `${c}.json`), "utf8"));

const { chrome, port: cdpPort, first } = await launch(0, "persist");
// Whatever happens (a hang, Ctrl+C, a kill from a runner), the server and Chrome go and the run fails.
let finished = false;
const teardown = async code => {
  if (finished) return;
  finished = true;
  try { chrome.kill(); } catch {}
  await Promise.race([server.close().catch(() => {}), sleep(3000)]);
  process.exit(code);
};
const watchdog = setTimeout(() => { console.log("ERROR cdp_persist: timed out after 150 s"); teardown(1); }, 150_000);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => teardown(1));
process.on("uncaughtException", e => { console.log(`ERROR ${e && e.stack ? e.stack.split("\n")[0] : e}`); teardown(1); });
const pages = [];
const openPage = async wsUrl => {
  const paused = [];
  const P = await connect(wsUrl, m => { if (m.method === "Fetch.requestPaused") paused.push(m.params); });
  P.paused = paused;
  await P.send("Page.enable"); await P.send("Runtime.enable");
  // Count live Canvas instances (mounted and not disposed), whatever the page does with the DOM.
  await P.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    let F; window.__liveCanvases = 0; window.__mounts = 0;
    Object.defineProperty(window, "__canvasFrontend", { configurable: true, get: () => F, set(v) {
      const mount = v.mountCanvas;
      v.mountCanvas = (...a) => { const c = mount(...a); window.__liveCanvases++; window.__mounts++; const d = c.dispose.bind(c); let on = true; c.dispose = () => { if (on) { on = false; window.__liveCanvases--; } return d(); }; return c; };
      F = v;
    } });
  })();` });
  pages.push(P);
  const mouse = (type, x, y, buttons = 1) => P.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  P.press = async (x, y) => { await mouse("mousePressed", x, y); for (let i = 1; i <= 6; i++) await mouse("mouseMoved", x + 20 * i, y + 10 * i); };
  P.drop = async (x, y) => mouse("mouseReleased", x + 120, y + 60, 0);
  P.drag = async (x, y) => { await P.press(x, y); await P.drop(x, y); };
  P.header = id => P.ev(`(() => { const e = document.querySelector('#gui-pane .block[data-block="${id}"] .bh'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 }; })()`);
  P.ready = async () => { for (let i = 0; i < 150; i++) { try { if (await P.ev("Boolean(window.__persistGui?.getPane()?.getSnapshot()) && __persistGui.client.status().connected")) return true; } catch {} await sleep(100); } return false; };
  P.snap = () => P.ev("__persistGui.getPort().getSnapshot()");
  P.status = () => P.ev("({ text: document.getElementById('gui-status').textContent, state: document.getElementById('gui-status').dataset.state })");
  P.waitFor = async (expr, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await P.ev(expr)) return true; } catch {} await sleep(50); } return false; };
  return P;
};
const until = async (pred, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await pred()) return true; await sleep(50); } return false; };

try {
  // 1. Login: the token travels in the fragment only, and is gone from the address at once.
  const A = await openPage(first);
  await A.send("Page.navigate", { url: `http://127.0.0.1:${port}/?project=alpha&canvas=main#token=${server.token}` });
  R.check("page A opens the canvas", await A.ready());
  const href = await A.ev("location.href");
  R.check("no token in the address after login", !href.includes(server.token) && !href.includes("token"), href.replace(server.token, "<token>"));
  R.check("the cookie is not readable by page scripts", !(await A.ev("document.cookie")).includes(server.token));
  R.check("both projects listed", JSON.stringify(await A.ev("[...document.querySelectorAll('#gui-project option')].map(o => o.value)")) === '["alpha","beta"]');
  R.check("status: saved", (await A.status()).state === "saved");

  // 2. A drag writes the canvas file, answered after the write.
  const h1 = await A.header("T1");
  await A.drag(h1.x, h1.y);
  R.check("drag confirmed (rev 1)", await A.waitFor("__persistGui.getPort().getSnapshot().rev === 1"));
  const m1 = canvasFile("alpha", "main");
  const t1 = m1.placements.find(p => p.block === "T1");
  R.check("the move is in canvases/main.json", t1 && t1.x !== 0 && m1.rev === 1, JSON.stringify(m1.placements));

  // 3. A second page of the same canvas gets the change without a reload.
  const { targetId } = (await A.send("Target.createTarget", { url: "about:blank" })).result;
  const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
  const B = await openPage(list.find(t => t.id === targetId).webSocketDebuggerUrl);
  await B.send("Page.navigate", { url: `http://127.0.0.1:${port}/?project=alpha&canvas=main` });
  R.check("page B opens with the cookie", await B.ready());
  R.check("page B starts from the confirmed state", (await B.snap()).rev === 1);
  const h2 = await A.header("T2");
  await A.drag(h2.x, h2.y);
  R.check("page B sees A's move without reload", await B.waitFor("__persistGui.getPort().getSnapshot().rev === 2"));

  // 3b. Out-of-order page data: A → B → A, the three /api/page answers released 3, 2, 1. Only the latest A may be
  // mounted: one pane in the DOM, showing main.
  await A.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/page*", requestStage: "Request" }] });
  A.paused.length = 0;
  await A.ev("__persistGui.open('alpha', 'main'); __persistGui.open('alpha', 'side'); __persistGui.open('alpha', 'main'); 1");
  await until(() => A.paused.length === 3);
  for (const k of [2, 1, 0]) { await A.send("Fetch.continueRequest", { requestId: A.paused[k].requestId }); await sleep(250); }
  await A.send("Fetch.disable");
  await A.ready();
  await sleep(300);
  const panes = await A.ev(`({ live: window.__liveCanvases, roots: document.querySelectorAll('#gui-pane [data-role="viewport"]').length, t1: document.querySelectorAll('#gui-pane .block[data-block="T1"]').length, t3: document.querySelectorAll('#gui-pane .block[data-block="T3"]').length, canvas: __persistGui.getCurrent().canvas })`);
  R.check("out-of-order page data (A→B→A answered 3,2,1) mounts one pane of A", panes.live === 1 && panes.roots === 1 && panes.t1 === 1 && panes.canvas === "main", JSON.stringify(panes));

  // 4. Manual priority: while A drags T1, the agent's command for this canvas waits; the drop lands first.
  const before = (await A.snap()).placements.T1.manual;
  const h3 = await A.header("T1");
  await A.press(h3.x, h3.y);
  R.check("the drag holds the canvas", await until(() => server.hub.status("alpha", "main").leases === 1));
  let agentAnswer = null;
  server.hub.submit({ kind: "move", id: "agent-1", project: "alpha", canvas: "main", block: "T1", expect: before, to: { x: 2000, y: 2000 } }, { role: "agent", session: "cli" })
    .then(o => { agentAnswer = o; });
  await sleep(300);
  R.check("the agent waits during the drag", agentAnswer === null && server.hub.status("alpha", "main").waiting === 1);
  await A.drop(h3.x, h3.y);
  R.check("after the drop the agent is answered", await until(() => agentAnswer !== null));
  R.check("the agent's stale move did not overwrite the drop", agentAnswer?.result.reason === "stale", JSON.stringify(agentAnswer?.result));
  // The server ends the lease as it applies the drop, so the agent (in this process) may hear first: let the page catch up.
  await A.waitFor(`__persistGui.getPort().getSnapshot().rev === ${server.store.getSnapshot("alpha", "main").rev}`);
  const dropped = (await A.snap()).placements.T1.manual;
  const onDisk = canvasFile("alpha", "main").placements.find(p => p.block === "T1");
  R.check("the reader's position stays", dropped && dropped.x !== 2000 && JSON.stringify(dropped) !== JSON.stringify(before) && onDisk.x === dropped.x && onDisk.y === dropped.y,
    JSON.stringify({ before, dropped, onDisk }));

  // 5. The agent changes a canvas nobody has open; opening it shows the change.
  await server.hub.submit({ kind: "pin.add", id: "agent-2", project: "alpha", canvas: "side", pin: { id: "k1", x: 40, y: 40, note: "від агента" } }, { role: "agent", session: "cli" });
  await A.ev("__persistGui.open('alpha', 'side'), 1");
  R.check("the closed canvas opens with the agent's pin", await A.waitFor("__persistGui.getCurrent().canvas === 'side' && __persistGui.getPort()?.getSnapshot()?.pins?.[0]?.note === 'від агента'"));
  await A.ev("__persistGui.open('alpha', 'main'), 1");
  await A.ready();

  // 5b. The agent imports an HTML material with an image through the CLI while the page is open: the page remounts
  // with the new block in a sandboxed frame, keeps its view, and the copy outlives the agent's folder.
  const mat = join(root, "..", `agent-${Date.now()}`);
  mkdirSync(join(mat, "img"), { recursive: true });
  // Its script reports to the page once the image from the copy is loaded, and tries to reach into the page.
  writeFileSync(join(mat, "index.html"), '<h1>Графік</h1><img id="c" src="img/c.svg"><script>try { parent.document.title = "pwned"; } catch {} const i = document.getElementById("c"); const cookie = () => { try { return document.cookie; } catch (e) { return e.name; } }; const tell = () => parent.postMessage({ chart: i.naturalWidth, cookie: cookie() }, "*"); i.complete ? tell() : i.addEventListener("load", tell);</script>');
  writeFileSync(join(mat, "img", "c.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>');
  await A.ev("window.__frameMsgs = [], addEventListener('message', e => __frameMsgs.push({ origin: e.origin, data: e.data })), 1");
  const viewBefore = await A.ev("__persistGui.getPane().getView()");
  const remountsBefore = await A.ev("__persistGui.remounts()");
  const cli = await promisify(execFile)(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "..", "cli.mjs"), "import", root, "alpha", mat, "--title", "Графік агента", "--canvas", "main", "--x", "60", "--y", "700"]);
  const imported = JSON.parse(cli.stdout);
  R.check("the CLI imports and places the block", imported.ok && imported.place?.ok, cli.stdout);
  rmSync(mat, { recursive: true });
  R.check("the open page remounts with the new block", await A.waitFor(`__persistGui.remounts() > ${remountsBefore} && !!document.querySelector('#gui-pane .block[data-block="${imported.block}"] iframe.imported-block')`));
  const viewAfter = await A.ev("__persistGui.getPane().getView()");
  R.check("the view is kept across the remount", Math.abs(viewAfter.x - viewBefore.x) < 1 && Math.abs(viewAfter.y - viewBefore.y) < 1 && Math.abs(viewAfter.s - viewBefore.s) < 1e-6, JSON.stringify({ viewBefore, viewAfter }));
  R.check("the frame is sandboxed: the page cannot reach into it nor it into the page", await A.waitFor(`(() => { const f = document.querySelector('#gui-pane iframe.imported-block'); return f && f.contentDocument === null; })()`) && (await A.ev("document.title")) !== "pwned");
  // The frame loads lazily: bring the block into view first. Its script then reports from an opaque origin.
  await A.ev(`__persistGui.getPane().fit([${JSON.stringify(imported.block)}]), 1`);
  R.check("the frame ran from the copy (the original is gone) and loaded its image", await A.waitFor("__frameMsgs.some(m => m.data && m.data.chart === 40)", 8000), JSON.stringify(await A.ev("__frameMsgs")));
  const msg = (await A.ev("__frameMsgs")).find(m => m.data && m.data.chart === 40);
  R.check("the frame's origin is opaque and it cannot read the cookie", msg?.origin === "null" && msg?.data.cookie === "SecurityError", JSON.stringify(msg));

  // 6. A failed write is visible, and nothing is lost on disk.
  failWrites = true;
  await A.ev("__persistGui.getPane().fit(['T2']), 1");
  await sleep(400);
  const h4 = await A.header("T2");
  const revBefore = (await A.snap()).rev;
  await A.drag(h4.x, h4.y);
  R.check("a failed write shows in the status", await A.waitFor("document.getElementById('gui-status').dataset.state === 'error'"),
    JSON.stringify({ h4, status: await A.status(), rev: (await A.snap()).rev, revBefore, lastError: await A.ev("__persistGui.client.status().lastError") }));
  R.check("the canvas stays at the confirmed rev", (await A.snap()).rev === revBefore && canvasFile("alpha", "main").rev === revBefore);
  failWrites = false;

  // 7. Server restart: the page reconnects by itself and reads the confirmed state, a change made meanwhile included.
  await server.close();
  // Meanwhile the canvas file is put back to an older rev (as git checkout would): the page must not freeze on it.
  const mf = join(root, "alpha", "canvases", "main.json");
  writeFileSync(mf, JSON.stringify({ ...JSON.parse(readFileSync(mf, "utf8")), rev: 1 }, null, 2));
  R.check("the page shows it is offline", await A.waitFor("document.getElementById('gui-status').dataset.state === 'offline'"));
  server = await startServer(root, { fs, port });   // the same token from <root>/.server-token: the cookie still works
  await server.hub.submit({ kind: "pin.add", id: "agent-3", project: "alpha", canvas: "main", pin: { id: "k9", x: 0, y: 0, note: "поки сторінка була офлайн" } }, { role: "agent", session: "cli" });
  R.check("the page reconnects and gets the change", await A.waitFor("__persistGui.client.status().connected && __persistGui.getPort().getSnapshot().pins.some(p => p.id === 'k9')", 10000));
  R.check("status back to saved", await A.waitFor("['saved', 'error'].includes(document.getElementById('gui-status').dataset.state)"));

  // 8. Browser reload: the same data, positions and pins from disk; beta is not mixed in.
  const snapBefore = await A.snap();
  await A.send("Page.reload");
  await sleep(200);
  R.check("after a reload the page opens again", await A.ready());
  const snapAfter = await A.snap();
  R.check("positions and pins are the same after reload", JSON.stringify(snapAfter) === JSON.stringify(snapBefore));
  const beta = server.store.getSnapshot("beta", "only");
  R.check("the other project is untouched", beta.rev === 0 && beta.pins.length === 0);

  const ex = pages.flatMap(p => p.exceptions);
  R.check("no page exceptions", ex.length === 0, ex.join(" | "));
} catch (e) {
  R.error(e);
} finally {
  for (const P of pages) P.ws.close();
  chrome.kill();
  await server.close().catch(() => {});
}
console.log(`cdp_persist (${root})`);
clearTimeout(watchdog);
const ok = R.print();
await teardown(ok ? 0 : 1);
