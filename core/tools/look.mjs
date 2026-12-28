#!/usr/bin/env node
// look: let an agent see a review's canvas. Builds the page, opens it in a clean browser profile (so no
// reader's stored positions), waits for the layout to settle, and writes pictures and numbers.
//
//   node core/tools/look.mjs <review folder | review.json> [--focus <id>] [--out <dir>] [--theme light|dark]
//
// Without --focus:  overview.png (fit all) + summary.json: fit scale, overlaps (count and example pairs),
//                   the five longest arrows with both ends and their length. geometry.json holds every block
//                   and every link, for when the summary is not enough.
// With --focus Q2:  focus-Q2.png (the block, readable, at scale 1) and one picture per target
//                   (focus-Q2-to-C1-107.png: the target lines with some context, at scale 1), plus route-Q2.png
//                   (the block and its targets together) only when that still reads (scale >= 0.5).
//                   The summary lists the targets and how far each one is (gap: between the blocks' edges).
// With --only C1,C17: only those targets (pictures, route and summary).
// The summary is also printed, so an agent gets the numbers without opening a file.
// Default --out: <review folder>/out/look (gitignored). Private reviews: the pictures are private too.
import { statSync, mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildReview, writeOut } from "../lib/build.mjs";
import { launch, connect, settled, sleep, WORK } from "./cdp.mjs";
import { readReference } from "../state/dist/address.js";

const argv = process.argv.slice(2);
const opt = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const inputArg = argv.find((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
if (!inputArg) { console.error("usage: look.mjs <review folder | review.json> [--focus <id>] [--out <dir>] [--theme light|dark]"); process.exit(2); }
let input = resolve(inputArg);
// A built page (.html) is looked at as it is: no build. Used to compare with pages built elsewhere,
// such as the prototype's hand-laid legacy review page.
const asPage = input.endsWith(".html");
if (!asPage && statSync(input).isDirectory()) input = join(input, "review.json");
const focus = opt("--focus"), theme = opt("--theme") || "light";
// --only C1,C17: with --focus, keep only the targets in these blocks (for a route about one pair or trio).
const only = opt("--only") ? new Set(opt("--only").split(",")) : null;
const out = resolve(opt("--out") || (input.endsWith(".html") ? join(dirname(input), "look") : join(dirname(input), "out", "look")));
mkdirSync(out, { recursive: true });

let built = null, page = input;
if (!asPage) {
  built = buildReview(input);
  if (built.errors.length) { console.error(built.errors.join("\n")); process.exit(1); }
  // The page goes to a fresh folder of its own, so the reader's out/index.html is never touched.
  page = writeOut(built, mkdtempSync(join(WORK, "look-page.")));
}

const W = 1680, H = 1050;
const { chrome, first } = await launch(0, "look", `${W},${H}`);
let exit = 0;
try {
  const P = await connect(first);
  const { ev, send } = P;
  await send("Page.enable"); await send("Runtime.enable");
  // Measurements taken before the layout has settled would be wrong: a timeout is a failure, not a picture.
  const mustSettle = async what => { if (!(await settled(ev, 30000))) throw new Error(`the page did not settle (${what}) within 30 s`); };
  await send("Page.navigate", { url: `file://${page}#theme=${theme}` });
  await mustSettle("first load");
  // A clean view: nothing stored, the start hint off, no toolbar or panels over the canvas.
  await ev("localStorage.clear(), localStorage.setItem(KEY_TOURED, 'true'), 1");
  await send("Page.reload"); await sleep(100); await mustSettle("clean reload");
  await ev(`(() => { const s = document.createElement('style'); s.textContent = '#toolbar, #starthint, #pinpanel, #tour, #banner, #arrowmenu { display: none !important; }'; document.head.appendChild(s); return 1; })()`);
  // The page refits whenever the window is resized; look resizes it for every picture, so keep the real fit
  // for the overview and make the automatic one a no-op.
  await ev("window.__fit = fit; fit = () => {}; 1");

  // Geometry in world coordinates: every block, and every link with its two ends.
  const geo = await ev(`(() => {
    const blocks = Object.keys(pos).map(id => ({ id, kind: byId[id].kind, group: byId[id].group || null, author: byId[id].author || null, x: Math.round(pos[id].x), y: Math.round(pos[id].y), w: W(id), h: H(id) }));
    const links = targets.map(t => {
      const c = els[t.from], chip = c.querySelector('[data-ref="' + t.ref + '"]');
      const sx = pos[t.from].x + W(t.from) / 2, sy = pos[t.from].y + (chip ? relTop(chip, c) + chip.offsetHeight / 2 : 20);
      const tx = pos[t.block].x + W(t.block) / 2, ty = targetY(t);
      // Gap between the two blocks' edges (0 when they touch), and the centre-to-centre run of the arrow.
      const a = rectOf(t.from), b = rectOf(t.block);
      const gap = Math.round(Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1)));
      return { from: t.from, to: t.whole ? t.block : t.block + ':' + t.a + (t.b !== t.a ? '-' + t.b : ''), length: Math.round(Math.hypot(tx - sx, ty - sy)), gap };
    });
    return { blocks, links };
  })()`);
  const overlaps = await ev("overlaps()");
  writeFileSync(join(out, "geometry.json"), JSON.stringify(geo, null, 1) + "\n");

  const shot = async (file, clip) => {
    const r = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}), captureBeyondViewport: !!clip });
    writeFileSync(join(out, file), Buffer.from(r.result.data, "base64"));
    return file;
  };
  // Show a world rectangle at a given scale, with the viewport resized to hold it (capped), and shoot it.
  const showRect = async (file, r, s, pad = 30) => {
    const w = Math.min(4000, Math.ceil((r.x1 - r.x0) * s + 2 * pad)), h = Math.min(6000, Math.ceil((r.y1 - r.y0) * s + 2 * pad));
    await send("Emulation.setDeviceMetricsOverride", { width: Math.max(w, 200), height: Math.max(h, 200), deviceScaleFactor: 1, mobile: false });
    await sleep(120);
    await ev(`stopTourAnim(); view.s = ${s}; view.x = ${pad} - ${r.x0} * ${s}; view.y = ${pad} - ${r.y0} * ${s}; applyView(); 1`);
    await sleep(150);
    const f = await shot(file, { x: 0, y: 0, width: Math.max(w, 200), height: Math.max(h, 200) });
    await send("Emulation.clearDeviceMetricsOverride");
    return f;
  };

  const summary = { review: built ? built.model.review.id : await ev("(DATA.review && DATA.review.id) || document.title"), blocks: geo.blocks.length, links: geo.links.length, theme };
  if (!focus) {
    await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await sleep(120); await ev("__fit(), 1"); await sleep(150);
    summary.fitScale = +(await ev("view.s")).toFixed(3);
    summary.readableAtFit = summary.fitScale >= 0.85;
    summary.overlaps = { count: overlaps.length, examples: overlaps.slice(0, 5) };
    summary.longestArrows = [...geo.links].sort((a, b) => b.length - a.length).slice(0, 5);
    summary.canvas = (() => { const xs = geo.blocks.flatMap(b => [b.x, b.x + b.w]), ys = geo.blocks.flatMap(b => [b.y, b.y + b.h]); return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; })();
    // arrange: how far each near block landed from what it is about: its centre from the line, or its top from
    // the top of a whole target block (the same anchors the page uses). Large drift means too many
    // blocks near one column for the room its lines give; the author can spread them over other columns.
    if (await ev("!!DATA.arrange")) {
      // A near entry on a Diff line names its side ("D1:base:121"); the page measures that side's row.
      const drift = await ev("DATA.arrange.near.filter(n => els[n.id]).map(n => ({ id: n.id, block: n.block, near: n.block + (n.side ? ':' + n.side : '') + (n.a !== undefined ? ':' + n.a : ''), drift: Math.round(n.a === undefined ? pos[n.id].y - pos[n.block].y : pos[n.id].y + H(n.id) / 2 - targetY({ block: n.block, ...(n.side ? { side: n.side } : {}), a: n.a, b: n.b })) }))");
      const far = drift.filter(d => Math.abs(d.drift) > 900).sort((a, b) => Math.abs(b.drift) - Math.abs(a.drift));
      const lanes = {};
      for (const d of drift) (lanes[d.block] ||= []).push(d.id);
      summary.nearDrift = { blocks: drift.length, moreThanAScreen: far.length, worst: far.slice(0, 5), crowdedTargets: Object.entries(lanes).filter(([, v]) => v.length >= 6).map(([k, v]) => ({ target: k, near: v.length })) };
    }
    summary.pictures = [await shot("overview.png")];
  } else {
    if (!(await ev(`!!els[${JSON.stringify(focus)}]`))) throw new Error(`no block ${focus}`);
    const R = id => ev(`(() => { const r = rectOf(${JSON.stringify(id)}); return r; })()`);
    const me = await R(focus);
    const pictures = [await showRect(`focus-${focus}.png`, me, 1)];
    // A link's target as the address grammar reads it ("C1:8-9", "ns/C1", "D1:base:121"), never split by hand.
    const blockOf = to => readReference(to)?.block ?? to;
    const outgoing = geo.links.filter(l => l.from === focus && (!only || only.has(blockOf(l.to)))), incoming = geo.links.filter(l => blockOf(l.to) === focus);
    const detail = [], lineRects = [];
    for (const l of outgoing) {
      const w = readReference(l.to), blk = w?.block ?? l.to;
      let r = await R(blk);
      // Lines of one numbering are framed by their rows. A Diff side's lines deliberately frame the whole block: its
      // rows carry data-row, not data-line, and framing them by side is left until it can be checked in a browser.
      if (w && w.a !== undefined && !w.side) {
        // The linked lines with about eight lines of context above and below, at scale 1.
        const a = w.a, b = w.b;
        const box = await ev(`(() => { const A = lineBox(${JSON.stringify(blk)}, ${a}), B = lineBox(${JSON.stringify(blk)}, ${b || a}); return { top: A.top, bottom: B.top + B.h, line: A.h }; })()`);
        // Keep the block's header (its id and file) in the picture when the lines are near the top.
        const top = box.top < 30 * box.line ? 0 : box.top - 8 * box.line;
        r = { x0: r.x0, x1: r.x1, y0: r.y0 + top, y1: Math.min(r.y1, r.y0 + box.bottom + 8 * box.line) };
      }
      lineRects.push(r);
      const file = `focus-${focus}-to-${l.to.replace(/[:]/g, "-")}.png`;
      pictures.push(await showRect(file, r, 1));
      detail.push({ to: l.to, length: l.length, gap: l.gap, picture: file });
    }
    // The block with all its targets in one picture, only when that still reads. A code target counts only
    // with its linked lines and some context (the reader needs those lines, not the whole file).
    const rects = [me, ...lineRects];
    const u = rects.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));
    const s = Math.min(1, W / (u.x1 - u.x0 + 60), H / (u.y1 - u.y0 + 60));
    summary.focus = { ...(only ? { only: [...only] } : {}), id: focus, kind: await ev(`byId[${JSON.stringify(focus)}].kind`), targets: detail, linkedFrom: incoming.map(l => ({ from: l.from, length: l.length })) };
    if (s >= 0.5) { pictures.push(await showRect(`route-${focus}.png`, u, s)); summary.focus.route = { scale: +s.toFixed(2) }; }
    else summary.focus.route = { scale: +s.toFixed(2), note: "the block and its targets are too far apart to read in one picture; see the target pictures" };
    summary.pictures = pictures;
  }
  if (P.exceptions.length) summary.pageExceptions = P.exceptions;
  summary.out = out;
  writeFileSync(join(out, focus ? `summary-${focus}${only ? "-" + [...only].join("-") : ""}.json` : "summary.json"), JSON.stringify(summary, null, 1) + "\n");
  console.log(JSON.stringify(summary, null, 1));
} catch (e) { console.error("look failed: " + (e.stack || e)); exit = 1; }
finally { chrome.kill(); process.exitCode = exit; }
