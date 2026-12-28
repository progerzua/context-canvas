// Browser CDP verification of the Static Canvas block-drag lock on BOTH standalone HTML paths:
//   1. file:// standalone HTML (template.html: uk + en, single + split.html two panes, narrow viewport)
//   2. HTTP opaque origin (embedded-review.ts: LocalStore + port under exact CSP beta.3, single + ?split=1)
// Performs real pointer drags on block headers (.bh) and compares camera view and block positions before/after.
//   node core/tools/cdp_lock.mjs
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildReview, writeOut } from "../lib/build.mjs";
import { WORK, launch, connect, openClean, results, sleep } from "./cdp.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts";

const dir = mkdtempSync(join(WORK, "lock-"));
const R = results();
const { chrome, first } = await launch(0, "lock");

const mouse = (send, type, x, y, buttons = 1) =>
  send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
const realDrag = async (send, x0, y0, x1, y1, { drop = true } = {}) => {
  await mouse(send, "mousePressed", x0, y0);
  for (let i = 1; i <= 6; i++) {
    await mouse(send, "mouseMoved", x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * i) / 6);
  }
  if (drop) await mouse(send, "mouseReleased", x1, y1, 0);
};

let server;
try {
  // Build uk & en pages from demo-a (has code, explain, comments, links, tours).
  const ukBuilt = buildReview(join(ROOT, "examples/demo-a/review.json"), { lang: "uk" });
  const enBuilt = buildReview(join(ROOT, "examples/demo-a/review.json"), { lang: "en" });
  if (ukBuilt.errors.length || enBuilt.errors.length) {
    throw new Error([...ukBuilt.errors, ...enBuilt.errors].join("\n"));
  }
  const ukFile = writeOut(ukBuilt, join(dir, "uk"));
  const enFile = writeOut(enBuilt, join(dir, "en"));
  const splitFile = join(dir, "uk", "split.html");

  const splitContexts = new Map();
  const P = await connect(first, m => {
    if (m.method === "Runtime.executionContextCreated" && m.params.context.auxData?.isDefault) {
      splitContexts.set(m.params.context.auxData.frameId, m.params.context.id);
    }
  });
  const { ev, evIn, send, key, click } = P;
  const pressEnter = async () => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", code: "Enter", key: "Enter", text: "\r", unmodifiedText: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", code: "Enter", key: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  };

  // --- 1. file:// standalone HTML (uk): default locked, real .bh drag pans camera, unlock -> move -> relock, mid-drag cancel, Esc, narrow ---
  R.check("file:// uk opens clean", await openClean(P, pathToFileURL(ukFile).href));
  const A = await ev("DATA.blocks[0].id");
  await ev(`view.s = 1; view.x = 60 - pos.${A}.x; view.y = 160 - pos.${A}.y; applyView(); 1`);

  const init = await ev(`(() => {
    const b = document.querySelector('[data-role="lock"]');
    const hdr = document.querySelector('#b-${A} .bh');
    return {
      present: Boolean(b && !b.hidden),
      pressed: b?.getAttribute('aria-pressed'),
      text: b?.textContent?.trim(),
      title: b?.title || '',
      cursor: hdr ? getComputedStyle(hdr).cursor : '',
    };
  })()`);
  R.check("file:// uk opens locked with aria-pressed=true, grab cursor, and uk tooltip",
    init.present && init.pressed === "true" && init.text.includes("Закріплено") && init.cursor === "grab" && /початкові файли/.test(init.title),
    JSON.stringify(init));

  // Real drag on .bh while locked -> camera pans, block pos unchanged, nothing saved to localStorage.
  const hb0 = await ev(`(() => { const r = document.querySelector('#b-${A} .bh').getBoundingClientRect(); return { x: r.left + 80, y: r.top + 14 }; })()`);
  const s0 = await ev(`({ v: { x: view.x, y: view.y }, p: { x: pos.${A}.x, y: pos.${A}.y } })`);
  await realDrag(send, hb0.x, hb0.y, hb0.x + 120, hb0.y + 60);
  const s1 = await ev(`({ v: { x: view.x, y: view.y }, p: { x: pos.${A}.x, y: pos.${A}.y }, saved: localStorage.getItem(KEY_LAYOUT) })`);
  R.check("file:// locked .bh drag pans camera and leaves block pos & storage unchanged",
    Math.round(s1.v.x - s0.v.x) === 120 && Math.round(s1.v.y - s0.v.y) === 60 &&
    s1.p.x === s0.p.x && s1.p.y === s0.p.y && s1.saved === null,
    JSON.stringify({ s0, s1 }));

  // Esc in Copy mode returns to Pan and does NOT unlock.
  await key("KeyC");
  await key("Escape");
  R.check("file:// Esc exits Copy -> Pan without unlocking",
    await ev("mode === 'pan' && document.querySelector('[data-role=\"lock\"]').getAttribute('aria-pressed') === 'true'"));

  // Keyboard toggle: focus lock button + Enter unlocks.
  await ev("document.querySelector('[data-role=\"lock\"]').focus(); 1");
  await pressEnter();
  const unlocked = await ev(`({ pressed: document.querySelector('[data-role="lock"]').getAttribute('aria-pressed'), cursor: getComputedStyle(document.querySelector('#b-${A} .bh')).cursor })`);
  R.check("file:// keyboard Enter unlocks and switches header cursor to move",
    unlocked.pressed === "false" && unlocked.cursor === "move", JSON.stringify(unlocked));

  // Real drag on .bh while unlocked -> moves block and saves.
  const hb1 = await ev(`(() => { const r = document.querySelector('#b-${A} .bh').getBoundingClientRect(); return { x: r.left + 80, y: r.top + 14 }; })()`);
  await realDrag(send, hb1.x, hb1.y, hb1.x + 140, hb1.y + 70);
  const s2 = await ev(`({ p: { x: pos.${A}.x, y: pos.${A}.y }, saved: JSON.parse(localStorage.getItem(KEY_LAYOUT) || 'null')?.${A} })`);
  R.check("file:// unlocked .bh drag moves block and saves layout",
    s2.p.x === s0.p.x + 140 && s2.p.y === s0.p.y + 70 && s2.saved?.x === s2.p.x, JSON.stringify(s2));

  // Mid-drag relock cancels active drag without writing preview.
  const hb2 = await ev(`(() => { const r = document.querySelector('#b-${A} .bh').getBoundingClientRect(); return { x: r.left + 80, y: r.top + 14 }; })()`);
  await realDrag(send, hb2.x, hb2.y, hb2.x + 110, hb2.y + 80, { drop: false });
  await ev("document.querySelector('[data-role=\"lock\"]').click(); 1");
  await mouse(send, "mouseReleased", hb2.x + 110, hb2.y + 80, 0);
  const s3 = await ev(`({ pressed: document.querySelector('[data-role="lock"]').getAttribute('aria-pressed'), p: { x: pos.${A}.x, y: pos.${A}.y }, saved: JSON.parse(localStorage.getItem(KEY_LAYOUT) || 'null')?.${A} })`);
  R.check("file:// relock mid-drag cancels unfinished drag and preserves previous committed pos",
    s3.pressed === "true" && s3.p.x === s2.p.x && s3.p.y === s2.p.y && s3.saved?.x === s2.p.x, JSON.stringify(s3));

  // After relock, real .bh drag pans camera again and leaves moved pos intact.
  const hb3 = await ev(`(() => { const r = document.querySelector('#b-${A} .bh').getBoundingClientRect(); return { x: r.left + 80, y: r.top + 14 }; })()`);
  const vBefore = await ev("({ x: view.x, y: view.y })");
  await realDrag(send, hb3.x, hb3.y, hb3.x - 90, hb3.y - 45);
  const s4 = await ev(`({ v: { x: view.x, y: view.y }, p: { x: pos.${A}.x, y: pos.${A}.y } })`);
  R.check("file:// after relock, .bh drag pans camera and keeps coordinates",
    Math.round(s4.v.x - vBefore.x) === -90 && Math.round(s4.v.y - vBefore.y) === -45 &&
    s4.p.x === s2.p.x && s4.p.y === s2.p.y, JSON.stringify({ vBefore, s4 }));

  // Reset layout works while locked (not blocked by lock).
  const resetPt = await ev("(() => { const r = document.getElementById('reset').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
  await click(resetPt.x, resetPt.y);
  R.check("file:// Reset layout works while locked",
    await ev(`localStorage.getItem(KEY_LAYOUT) === null && document.querySelector('[data-role="lock"]').getAttribute('aria-pressed') === 'true'`));

  // Narrow viewport: lock button stays visible and inside viewport.
  await send("Emulation.setDeviceMetricsOverride", { width: 420, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(100);
  const narrow = await ev("(() => { const r = document.querySelector('[data-role=\"lock\"]').getBoundingClientRect(); return { w: r.width, h: r.height, left: r.left, right: r.right }; })()");
  R.check("file:// narrow pane (420px): lock button visible and clickable",
    narrow.w > 40 && narrow.h > 16 && narrow.left >= 0 && narrow.right <= 420, JSON.stringify(narrow));
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  // English build check.
  R.check("file:// en opens clean", await openClean(P, pathToFileURL(enFile).href));
  const enLock = await ev("(() => { const b = document.querySelector('[data-role=\"lock\"]'); return { pressed: b?.getAttribute('aria-pressed'), text: b?.textContent?.trim(), title: b?.title || '' }; })()");
  R.check("file:// en opens locked with English label and tooltip",
    enLock.pressed === "true" && enLock.text.includes("Locked") && /source files/.test(enLock.title), JSON.stringify(enLock));

  // --- 2. file:// split.html: two panes with independent local lock ---
  splitContexts.clear();
  await send("Page.navigate", { url: pathToFileURL(splitFile).href });
  const waitFrames = async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 10000) {
      const tree = await send("Page.getFrameTree");
      const kids = tree.result?.frameTree?.childFrames || [];
      if (kids.length === 2) {
        const c0 = splitContexts.get(kids[0].frame.id), c1 = splitContexts.get(kids[1].frame.id);
        if (c0 && c1) {
          try {
            if ((await evIn(c0, "!!window.__settled")) && (await evIn(c1, "!!window.__settled"))) return [c0, c1];
          } catch {}
        }
      }
      await sleep(80);
    }
    throw new Error("split.html frames did not settle");
  };
  const [cL, cR] = await waitFrames();
  await evIn(cL, `view.s = 1; view.x = 40 - pos.${A}.x; view.y = 260 - pos.${A}.y; applyView(); 1`);
  await evIn(cR, `view.s = 1; view.x = 40 - pos.${A}.x; view.y = 260 - pos.${A}.y; applyView(); 1`);
  R.check("split.html: both panes open locked",
    (await evIn(cL, "document.querySelector('[data-role=\"lock\"]').getAttribute('aria-pressed')")) === "true" &&
    (await evIn(cR, "document.querySelector('[data-role=\"lock\"]').getAttribute('aria-pressed')")) === "true");
  // Unlock left pane ONLY; right pane stays locked and real drag on .bh in right pane pans right camera!
  await evIn(cL, "document.querySelector('[data-role=\"lock\"]').click(); 1");
  const rFrameBox = await ev("(() => { const r = document.querySelectorAll('iframe')[1].getBoundingClientRect(); return { x: r.left, y: r.top }; })()");
  const rHdr = await evIn(cR, `(() => { const r = document.querySelector('#b-${A} .bh').getBoundingClientRect(); return { x: r.left + 60, y: r.top + 14 }; })()`);
  const rBefore = await evIn(cR, `({ v: { x: view.x, y: view.y }, p: { x: pos.${A}.x, y: pos.${A}.y } })`);
  await realDrag(send, rFrameBox.x + rHdr.x, rFrameBox.y + rHdr.y, rFrameBox.x + rHdr.x + 80, rFrameBox.y + rHdr.y + 40);
  const rAfter = await evIn(cR, `({ v: { x: view.x, y: view.y }, p: { x: pos.${A}.x, y: pos.${A}.y }, pressed: document.querySelector('[data-role="lock"]').getAttribute('aria-pressed') })`);
  R.check("split.html: unlocking left leaves right locked; right .bh drag pans right camera only",
    rAfter.pressed === "true" && Math.round(rAfter.v.x - rBefore.v.x) === 80 && rAfter.p.x === rBefore.p.x,
    JSON.stringify({ rBefore, rAfter }));

  // --- 3. HTTP opaque origin (embedded-review.ts: LocalStore + port under exact CSP beta.3, ?split=1) ---
  const htmlBytes = readFileSync(enFile);
  server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    if (req.url?.startsWith("/review")) {
      res.writeHead(200, { "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
      res.end(htmlBytes);
    } else { res.writeHead(404); res.end(); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}/review?split=1`;

  splitContexts.clear();
  await send("Page.navigate", { url: baseUrl });
  let embCtx = null;
  for (let i = 0; i < 150; i++) {
    const tree = await send("Page.getFrameTree");
    const fid = tree.result?.frameTree?.frame?.id;
    const ctx = fid ? splitContexts.get(fid) : null;
    if (ctx && (await evIn(ctx, "Boolean(window.__settled && document.querySelectorAll('body.embedded-review > section.canvas-root').length === 2)").catch(() => false))) {
      embCtx = ctx;
      break;
    }
    await sleep(60);
  }
  const evEmb = expr => evIn(embCtx, expr);
  const emb = await evEmb(`(() => {
    const secs = [...document.querySelectorAll('body.embedded-review > section.canvas-root')];
    return {
      origin: window.origin,
      panes: secs.length,
      locks: secs.map(s => s.querySelector('[data-role="lock"]')?.getAttribute('aria-pressed')),
    };
  })()`);
  R.check("embedded-review (HTTP opaque origin + port): boots with 2 locked panes",
    emb.origin === "null" && emb.panes === 2 && emb.locks[0] === "true" && emb.locks[1] === "true",
    JSON.stringify(emb));

  // Real drag on pane 0 .bh while locked -> world transform (camera) moves, block left/top unchanged!
  const p0Hdr = await evEmb(`(() => {
    const s = document.querySelectorAll('body.embedded-review > section.canvas-root')[0];
    const b = s.querySelector('.block[data-block="${A}"]');
    const r = b.querySelector('.bh').getBoundingClientRect();
    return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2, left: b.style.left, top: b.style.top, world: s.querySelector('[data-role="world"]').style.transform };
  })()`);
  await realDrag(send, p0Hdr.x, p0Hdr.y, p0Hdr.x + 80, p0Hdr.y + 40);
  const p0AfterLocked = await evEmb(`(() => {
    const s = document.querySelectorAll('body.embedded-review > section.canvas-root')[0];
    const b = s.querySelector('.block[data-block="${A}"]');
    return { left: b.style.left, top: b.style.top, world: s.querySelector('[data-role="world"]').style.transform };
  })()`);
  R.check("embedded-review: locked .bh drag pans camera (world transform changes) and keeps block pos",
    p0AfterLocked.world !== p0Hdr.world && p0AfterLocked.left === p0Hdr.left && p0AfterLocked.top === p0Hdr.top,
    JSON.stringify({ p0Hdr, p0AfterLocked }));

  // Unlock pane 0 -> real drag on .bh moves block in shared LocalStore (both panes update!), pane 1 stays locked.
  const p0LockPt = await evEmb("(() => { const r = document.querySelectorAll('body.embedded-review > section.canvas-root')[0].querySelector('[data-role=\"lock\"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
  await click(p0LockPt.x, p0LockPt.y);
  const p0Hdr2 = await evEmb(`(() => {
    const s = document.querySelectorAll('body.embedded-review > section.canvas-root')[0];
    const r = s.querySelector('.block[data-block="${A}"] .bh').getBoundingClientRect();
    return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 };
  })()`);
  await realDrag(send, p0Hdr2.x, p0Hdr2.y, p0Hdr2.x + 90, p0Hdr2.y + 45);
  await sleep(120);
  const embMoved = await evEmb(`(() => {
    const secs = [...document.querySelectorAll('body.embedded-review > section.canvas-root')];
    return {
      locks: secs.map(s => s.querySelector('[data-role="lock"]')?.getAttribute('aria-pressed')),
      lefts: secs.map(s => s.querySelector('.block[data-block="${A}"]')?.style.left),
    };
  })()`);
  R.check("embedded-review: unlocked pane 0 drag moves block in shared store; pane 1 stays locked",
    embMoved.locks[0] === "false" && embMoved.locks[1] === "true" &&
    embMoved.lefts[0] !== p0Hdr.left && embMoved.lefts[0] === embMoved.lefts[1],
    JSON.stringify({ before: p0Hdr.left, embMoved }));

  // Relock pane 0 -> block stays moved, next .bh drag pans camera.
  await click(p0LockPt.x, p0LockPt.y);
  const p0Hdr3 = await evEmb(`(() => {
    const s = document.querySelectorAll('body.embedded-review > section.canvas-root')[0];
    const b = s.querySelector('.block[data-block="${A}"]');
    const r = b.querySelector('.bh').getBoundingClientRect();
    return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2, left: b.style.left, world: s.querySelector('[data-role="world"]').style.transform };
  })()`);
  await realDrag(send, p0Hdr3.x, p0Hdr3.y, p0Hdr3.x - 60, p0Hdr3.y - 30);
  const p0Relocked = await evEmb(`(() => {
    const s = document.querySelectorAll('body.embedded-review > section.canvas-root')[0];
    const b = s.querySelector('.block[data-block="${A}"]');
    return { left: b.style.left, world: s.querySelector('[data-role="world"]').style.transform };
  })()`);
  R.check("embedded-review: relocked pane 0 keeps moved position and pans on .bh drag",
    p0Relocked.left === p0Hdr3.left && p0Relocked.world !== p0Hdr3.world,
    JSON.stringify({ p0Hdr3, p0Relocked }));

  R.check("no page exceptions", P.exceptions.length === 0, P.exceptions.join(" | "));
  P.ws.close();
} catch (e) { R.error(e); }
finally {
  chrome.kill();
  server?.closeAllConnections?.();
  server?.close();
  const ok = R.print();
  process.exit(ok ? 0 : 1);
}
