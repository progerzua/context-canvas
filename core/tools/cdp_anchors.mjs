// Two writings of one address in one block ([[C1:2-2]] and [[C1:2]], fixtures/address-anchors): each arrow starts
// from its own chip, and following an arrow back to its comment end, from the arrow or from its tag on the target line,
// lands on (flashes) that same chip.
//   node core/tools/cdp_anchors.mjs [out/index.html]   (default: builds core/test/fixtures/address-anchors)
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, connect, openClean, results, sleep, WORK } from "./cdp.mjs";
import { buildReview, writeOut } from "../lib/build.mjs";

let page = process.argv[2] ? resolve(process.argv[2]) : null;
if (!page) {
  const r = buildReview(join(dirname(fileURLToPath(import.meta.url)), "..", "test", "fixtures", "address-anchors", "review.json"));
  if (r.errors.length) throw new Error(r.errors.join("\n"));
  page = writeOut(r, join(WORK, "address-anchors-out"));
}
const R = results();
const { chrome, first } = await launch(0, "anchors");
try {
  const A = await connect(first);
  await openClean(A, "file://" + page);
  await A.ev("fit(['E1', 'C1']); 1"); await sleep(300);
  const geo = await A.ev(`(() => {
    const chips = [...document.querySelectorAll('#b-E1 .ref')];
    const box = e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const starts = [...document.querySelectorAll('#wires .hitend[data-side="comment"]')].map(c => ({ ti: +c.dataset.ti, ...box(c) }));
    return { refs: chips.map(c => c.dataset.ref), chips: chips.map(box), starts };
  })()`);
  R.check("E1 has two chips written C1:2-2 and C1:2", JSON.stringify(geo.refs) === '["C1:2-2","C1:2"]', JSON.stringify(geo.refs));
  R.check("two arrows start from E1", geo.starts.length === 2, JSON.stringify(geo.starts));
  const near = (s, c) => Math.abs(s.y - c.y) < 12;
  R.check("the arrows start at two heights", geo.starts.length === 2 && Math.abs(geo.starts[0].y - geo.starts[1].y) > 30, JSON.stringify(geo.starts));
  R.check("each arrow starts beside its own chip", geo.starts.length === 2 && near(geo.starts[0], geo.chips[0]) && near(geo.starts[1], geo.chips[1]), JSON.stringify(geo));
  // The way back: open each arrow from its comment end (both arrows share the code end, line 2, where the top hit
  // area would answer for either), take the comment end from the menu; its own chip flashes.
  for (const s of geo.starts) {
    // Frame both blocks again (the previous way back moved the view), and wait until the view stops moving.
    await A.key("Escape");
    await A.ev("fit(['E1', 'C1']); 1");
    for (let i = 0, last = ""; i < 60; i++) { await sleep(60); const k = await A.ev("`${view.x},${view.y},${view.s}`"); if (k === last) break; last = k; }
    await A.ev("document.querySelectorAll('#b-E1 .ref').forEach(c => c.classList.remove('flash')); 1");
    const end = await A.ev(`(() => { const c = document.querySelector('#wires .hitend[data-ti="${s.ti}"][data-side="comment"]'), r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await A.click(end.x, end.y);
    const btn = await A.ev(`(() => { const b = [...document.querySelectorAll('#arrowmenu button')].find(b => /E1/.test(b.textContent)); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    R.check(`arrow ${s.ti}: the menu offers the comment end`, !!btn);
    if (!btn) continue;
    await A.click(btn.x, btn.y);
    let lit = [];
    for (let t = 0; t < 80 && !lit.length; t++) { await sleep(50); lit = await A.ev("[...document.querySelectorAll('#b-E1 .ref')].map((c, i) => c.classList.contains('flash') ? i : -1).filter(i => i >= 0)"); }
    // E1's arrows come in the order of its chips: the k-th arrow belongs to the k-th chip.
    const k = geo.starts.indexOf(s);
    R.check(`arrow ${s.ti} (chip ${k}, ${geo.refs[k]}): the way back flashes its own chip`, lit.length === 1 && lit[0] === k, JSON.stringify({ lit, own: k }));
    await A.key("Escape");
  }
  // The tags on C1 line 2 (one per arrow): a click on the k-th tag, then the comment end, flashes the k-th chip.
  const nTags = await A.ev("document.querySelectorAll('#b-C1 .tag[data-t=\"E1\"]').length");
  R.check("line 2 of C1 carries one tag per arrow", nTags === 2, String(nTags));
  for (let k = 0; k < nTags; k++) {
    await A.key("Escape");
    await A.ev("fit(['E1', 'C1']); 1");
    for (let i = 0, last = ""; i < 60; i++) { await sleep(60); const v = await A.ev("`${view.x},${view.y},${view.s}`"); if (v === last) break; last = v; }
    await A.ev("document.querySelectorAll('#b-E1 .ref').forEach(c => c.classList.remove('flash')); 1");
    const t = await A.ev(`(() => { const e = document.querySelectorAll('#b-C1 .tag[data-t="E1"]')[${k}], r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, ref: e.dataset.ref }; })()`);
    await A.click(t.x, t.y);
    const btn = await A.ev(`(() => { const b = [...document.querySelectorAll('#arrowmenu button')].find(b => /E1/.test(b.textContent)); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    R.check(`tag ${k} (${t.ref}): the menu offers the comment end`, !!btn);
    if (!btn) continue;
    await A.click(btn.x, btn.y);
    let lit = [];
    for (let i = 0; i < 80 && !lit.length; i++) { await sleep(50); lit = await A.ev("[...document.querySelectorAll('#b-E1 .ref')].map((c, i) => c.classList.contains('flash') ? i : -1).filter(i => i >= 0)"); }
    R.check(`tag ${k} (${t.ref}): the way back flashes chip ${k}`, lit.length === 1 && lit[0] === k, JSON.stringify({ lit, own: k }));
  }
  R.check("no page exceptions", A.exceptions.length === 0, A.exceptions.join(" | "));
} catch (e) { R.error(e); }
chrome.kill();
process.exit(R.print() ? 0 : 1);
