// Standalone Split: two panes of the same page. "Open in the other pane" from the arrow menu, back in that
// pane, a move in one pane shows in the other, the divider, and back to one view.
//   node core/tools/cdp_split.mjs <out/split.html | standalone.html>
import { resolve, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { launch, connect, results, sleep, settled, SAMPLE_LINK } from "./cdp.mjs";

const split = resolve(process.argv[2]);
const R = results();
const { chrome, first } = await launch(0, "split");
try {
  const contexts = [];
  const gone = new Set();
  const P = await connect(first, m => {
    if (m.method === "Runtime.executionContextCreated") contexts.push(m.params.context);
    if (m.method === "Runtime.executionContextDestroyed") gone.add(m.params.executionContextId);
  });
  const { send, evIn, click } = P;
  await send("Page.enable"); await send("Runtime.enable");
  const standalone = basename(split) !== "split.html";
  const expectedFile = pathToFileURL(standalone ? split : resolve(split, "../index.html")).href;
  await send("Page.navigate", { url: pathToFileURL(split).href });
  const camera = "({ x: (innerWidth/2-view.x)/view.s, y: (innerHeight/2-view.y)/view.s, s:view.s })";
  let original;
  if (standalone) {
    R.check("standalone page opened", await settled(P.ev));
    await P.ev("Object.assign(view,{x:-825,y:-462,s:1.75}),applyView(),1");
    original = await P.ev(camera);
    await P.ev("document.getElementById('split').click(), 1");
  }
  const framesOf = async () => {
    const kids = (await send("Page.getFrameTree")).result.frameTree.childFrames || [];
    return Object.fromEntries(kids.map((c, i) => [(c.frame.urlFragment || "").includes("pane=b") ? "b" : (c.frame.urlFragment || "").includes("pane=a") ? "a" : i ? "b" : "a", c.frame.id]));
  };
  // A pane's context is the newest live default context of its frame (the frame first holds about:blank).
  const ctxOf = fid => contexts.filter(c => c.auxData && c.auxData.frameId === fid && c.auxData.isDefault && !gone.has(c.id)).at(-1)?.id;
  let ca, cb, frames, both = false;
  for (let i = 0; i < 150 && !both; i++) {
    frames = await framesOf(); ca = ctxOf(frames.a); cb = ctxOf(frames.b);
    try { both = !!ca && !!cb && (await evIn(ca, "typeof otherPane === 'function' && !!otherPane() && !!window.__settled")) && (await evIn(cb, "typeof otherPane === 'function' && !!otherPane() && !!window.__settled")); } catch {}
    if (!both) await sleep(100);
  }
  R.check("two panes loaded", !!ca && !!cb, JSON.stringify(frames));
  R.check("both panes know they are in a split", both);
  const parentUrl = new URL(await P.ev("location.href"));
  R.check("the same file hosts Split", parentUrl.searchParams.get("split") === "1" && parentUrl.pathname === new URL(expectedFile).pathname);
  const childUrls = await Promise.all([evIn(ca, "location.href"), evIn(cb, "location.href")]);
  R.check("both panes use the same file without nesting another Split", childUrls.every((url, i) => {
    const child = new URL(url);
    return child.pathname === parentUrl.pathname && !child.searchParams.has("split") &&
      new URLSearchParams(child.hash.slice(1)).get("pane") === ["a", "b"][i];
  }) && await evIn(ca, "document.querySelectorAll('iframe').length === 0") && await evIn(cb, "document.querySelectorAll('iframe').length === 0"));
  await evIn(ca, "localStorage.setItem(KEY_TOURED, 'true'), 1");
  const english = await evIn(ca, 'document.documentElement.lang === "en"');
  const prefix = english ? "Other pane · code" : "В іншій панелі: код";
  R.check("both panes offer the localised return action", (await Promise.all([ca, cb].map(c =>
    evIn(c, "document.getElementById('split').textContent")))).every(s => s.includes(english ? "Single pane" : "Одна панель")));
  if (standalone) {
    const left = await evIn(ca, camera);
    R.check("left keeps the original centre and zoom", left.s === original.s &&
      Math.abs(left.x-original.x)<1 && Math.abs(left.y-original.y)<1, JSON.stringify({original,left}));
    const right = await evIn(cb, camera);
    const fitted = await evIn(cb, "fit(), " + camera);
    R.check("right opens fitted to the entire map", Math.abs(right.s-fitted.s)<1e-5 &&
      Math.abs(right.x-fitted.x)<1 && Math.abs(right.y-fitted.y)<1, JSON.stringify({right,fitted}));
  }
  const L = await evIn(ca, SAMPLE_LINK);

  // Pane A: click the ref chip, choose "in the other pane: code".
  await evIn(ca, `view.s = 1; view.x = 120 - pos.${L.from}.x; view.y = 220 - pos.${L.from}.y; applyView(); 1`);
  const bBefore = await evIn(cb, "({ ...view })"), aBefore = await evIn(ca, "({ ...view })");
  const chip = await evIn(ca, `(() => { const r = document.querySelector('#b-${L.from} .ref[data-ref="${L.ref}"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await click(chip.x, chip.y);
  const items = await evIn(ca, "[...document.querySelectorAll('#arrowmenu button')].map(b => b.textContent)");
  R.check("the menu in a pane offers the other pane", items.length === 4 && items.some(t => t.includes(`${prefix} ${L.block} · ${L.a}`)), JSON.stringify(items));
  const btn = await evIn(ca, `(() => { const b = document.querySelector('#arrowmenu button[data-pane=code]'); const r = b.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
  await click(btn.x, btn.y);
  // Wait for the other pane's flash (it starts when its glide ends) instead of a fixed time.
  for (let t = 0; t < 80 && !(await evIn(cb, `document.querySelector('#b-${L.block} [data-line="${L.a}"]').classList.contains('flash')`)); t++) await sleep(50);
  await sleep(200);
  const bAfter = await evIn(cb, `(() => { const ln = document.querySelector('#b-${L.block} [data-line="${L.a}"]'), r = ln.getBoundingClientRect(); return { inView: r.top > 90 && r.bottom < innerHeight - 10 && r.left < innerWidth, flash: ln.classList.contains('flash'), trail: trail.length, s: view.s }; })()`);
  R.check(`the other pane glides to ${L.block} line ${L.a} and flashes it`, bAfter.inView && bAfter.flash && bAfter.trail === 1, JSON.stringify(bAfter));
  const aAfter = await evIn(ca, "({ ...view })");
  R.check("the clicked pane stays where it was", aAfter.x === aBefore.x && aAfter.y === aBefore.y && aAfter.s === aBefore.s);
  await evIn(cb, "goBack(), 1"); await sleep(900);
  const bBack = await evIn(cb, "({ ...view })");
  R.check("back in the other pane returns it", Math.abs(bBack.x - bBefore.x) < 1 && Math.abs(bBack.y - bBefore.y) < 1);

  // Shared layout.
  const id = await evIn(ca, "DATA.blocks[0].id");
  await evIn(ca, `pos.${id} = { x: pos.${id}.x + 210, y: pos.${id}.y }; applyPositions(); savePositions(); 1`);
  const ax = await evIn(ca, `pos.${id}.x`);
  let bx; for (let i = 0; i < 30; i++) { bx = await evIn(cb, `pos.${id}.x`); if (bx === ax) break; await sleep(100); }
  R.check(`a move of ${id} in one pane moves it in the other`, bx === ax, `${ax} vs ${bx}`);
  await evIn(ca, "document.getElementById('reset').click(), 1"); await sleep(300);

  // Divider drag.
  const wa0 = await evIn(null, "document.getElementById('pa').offsetWidth");
  const dx = await evIn(null, "(() => { const r = document.getElementById('divider').getBoundingClientRect(); return r.left + r.width / 2; })()");
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: dx, y: 500, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 6; i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: dx - i * 50, y: 500, button: "left", buttons: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: dx - 300, y: 500, button: "left", buttons: 0, clickCount: 1 });
  const wa1 = await evIn(null, "document.getElementById('pa').offsetWidth");
  R.check("the divider resizes the panes", Math.abs(wa0 - wa1 - 300) < 12, `${wa0} -> ${wa1}`);
  const splitKey = await evIn(ca, "KEY + ':split:v1'");
  R.check("the divider position is stored under this review's key", (await evIn(null, `localStorage.getItem(${JSON.stringify(splitKey)}) !== null`)), splitKey);
  await evIn(null, `localStorage.removeItem(${JSON.stringify(splitKey)}), 1`);

  // One view again.
  await evIn(ca, "toggleSplit(), 1"); await sleep(1500);
  const url = await evIn(null, "location.href");
  R.check("Single pane returns to the same file", url === expectedFile, url);
  R.check("one view offers Split", await evIn(null, "document.getElementById('split').textContent.includes('Split') && !otherPane()"));
  R.check("no exceptions", !P.exceptions.length, JSON.stringify(P.exceptions));
} catch (e) { R.error(e); }
finally { const ok = R.print(); chrome.kill(); process.exitCode = ok ? 0 : 1; }
