// Follow an arrow: ref chip -> menu -> glide to the lines -> flash -> back; line tag -> menu;
// the wire's middle; a drag still pans. Two windows: layout and pins follow through storage.
//   node core/tools/cdp_arrow.mjs <out/index.html>
// The link and blocks it uses are picked from the page (the first comment -> code link).
import { resolve } from "node:path";
import { launch, connect, openClean, results, sleep, settled, SAMPLE_LINK, centerOf } from "./cdp.mjs";

const page = resolve(process.argv[2]);
const R = results();
const { chrome, port, first } = await launch(0, "arrow");
try {
  const A = await connect(first);
  await openClean(A, "file://" + page);
  const english = await A.ev('document.documentElement.lang === "en"');
  const names = english ? { code: "code", comment: "comment", block: "block" } : { code: "код", comment: "коментар", block: "блок" };
  const L = await A.ev(SAMPLE_LINK);
  if (!L) throw new Error("the page has no link to code lines");
  const lineSel = `#b-${L.block} [data-line="${L.a}"]`;

  // 1. Ref chip -> menu with both ends, longest first, with lengths.
  await A.ev(`view.s = 1; view.x = 600 - pos.${L.from}.x; view.y = 200 - pos.${L.from}.y; applyView(); 1`);
  const chip = await A.ev(centerOf(`#b-${L.from} .ref[data-ref="${L.ref}"]`));
  await A.click(chip.x, chip.y);
  const m1 = await A.ev("({ open: menuOpen(), items: [...document.querySelectorAll('#arrowmenu button')].map(b => b.textContent) })");
  R.check(`click on ref ${L.from} → ${L.ref} opens the menu with two ends`, m1.open && m1.items.length === 2, JSON.stringify(m1));
  const d = m1.items.map(s => +s.replace(/.*?([\d\s ]+) px$/, "$1").replace(/\D/g, ""));
  R.check("the far end comes first, with lengths", new RegExp(`${names.code} ${L.block} · ${L.a}`).test(m1.items[0]) && d[0] >= d[1] && d[0] > 0, JSON.stringify(m1.items));
  const before = await A.ev("({ ...view })");
  const b0 = await A.ev(centerOf("#arrowmenu button"));
  await A.click(b0.x, b0.y);
  // Watch the view instead of sampling it once at a guessed time: a glide shows states between start and end.
  const seen = [];
  for (let t = 0; t < 40; t++) { seen.push(await A.ev("({ ...view })")); await sleep(40); }
  const end = seen.at(-1), key = v => `${Math.round(v.x)},${Math.round(v.y)},${v.s.toFixed(3)}`;
  const between = new Set(seen.map(key).filter(k => k !== key(before) && k !== key(end)));
  R.check("the move is a glide, not a jump", between.size >= 1, `${between.size} states between start and end`);
  // The flash starts when the glide ends; wait for it rather than for a fixed time.
  for (let t = 0; t < 60 && !(await A.ev(`document.querySelector('${lineSel}').classList.contains('flash')`)); t++) await sleep(50);
  const land = await A.ev(`(() => { const e = document.querySelector('${lineSel}'), r = e.getBoundingClientRect(); return { inView: r.top > 90 && r.bottom < innerHeight - 10, flash: e.classList.contains('flash'), hl: e.classList.contains('hl'), s: view.s, trail: trail.length, back: !document.getElementById('back').hidden }; })()`);
  R.check(`lands on ${L.block} line ${L.a} at a readable size`, land.inView && land.s >= 0.85, JSON.stringify(land));
  R.check("the target line is highlighted and flashes", land.hl && land.flash, JSON.stringify(land));
  R.check("the back button appears", land.back && land.trail === 1, JSON.stringify(land));
  await A.key("Backspace");
  // Wait for the glide back to finish (the view stops changing) instead of a fixed time.
  let back = null;
  for (let i = 0, last = ""; i < 80; i++) { await sleep(60); back = await A.ev("({ ...view, trail: trail.length })"); const k = `${back.x},${back.y},${back.s}`; if (k === last) break; last = k; }
  R.check("Backspace returns to where the arrow was followed", Math.abs(back.x - before.x) < 1 && Math.abs(back.y - before.y) < 1 && back.trail === 0, JSON.stringify(back));

  // 2. The tag on the code line -> the comment end first.
  await A.ev(`view.s = 1; view.x = 200 - pos.${L.block}.x; view.y = 400 - pos.${L.block}.y - lineBox('${L.block}', ${L.a}).top; applyView(); 1`);
  const tag = await A.ev(centerOf(`#b-${L.block} .tag[data-t="${L.from}"][data-ref="${L.ref}"]`));
  R.check("the target line carries a tag naming the source block", !!tag);
  if (tag) {
    await A.click(tag.x, tag.y);
    const m2 = await A.ev("[...document.querySelectorAll('#arrowmenu button')].map(b => b.textContent)");
    R.check("click on the tag offers the comment first", new RegExp(`${names.comment} ${L.from}`).test(m2[0]), JSON.stringify(m2));
    await A.key("Escape");
    R.check("Esc closes the menu", !(await A.ev("menuOpen()")));
  }

  // 3. The middle of a wire.
  await A.ev(`fit(['${L.from}', '${L.block}']); 1`); await sleep(100);
  const wirePt = await A.ev(`(() => {
    for (const p of document.querySelectorAll('#wires .hit')) {
      const len = p.getTotalLength();
      for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
        const q = p.getPointAtLength(len * f), x = view.x + q.x * view.s, y = view.y + q.y * view.s;
        if (x < 0 || y < 100 || x > innerWidth || y > innerHeight) continue;
        const el = document.elementFromPoint(x, y);
        if (el && el.classList.contains('hit')) return { x, y };
      }
    }
    return null; })()`);
  R.check("a wire's middle is clickable", !!wirePt);
  if (wirePt) {
    await A.click(wirePt.x, wirePt.y);
    const m3 = await A.ev("({ open: menuOpen(), n: document.querySelectorAll('#arrowmenu button').length })");
    R.check("click on a wire opens the menu with both ends", m3.open && m3.n === 2, JSON.stringify(m3));
    await A.key("Escape");
  }

  // 4. A drag on empty canvas pans and opens no menu.
  const empty = await A.ev(`(() => { for (let y = innerHeight - 60; y > 120; y -= 40) for (let x = 40; x < innerWidth - 200; x += 40) { const e = document.elementFromPoint(x, y); if (e && e.id === 'viewport') return { x, y }; } return null; })()`);
  const v0 = await A.ev("({ ...view })");
  await A.send("Input.dispatchMouseEvent", { type: "mousePressed", x: empty.x, y: empty.y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 5; i++) await A.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: empty.x + i * 20, y: empty.y, button: "left", buttons: 1 });
  await A.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: empty.x + 100, y: empty.y, button: "left", buttons: 0, clickCount: 1 });
  const v1 = await A.ev("({ ...view, menu: menuOpen() })");
  R.check("a drag on empty canvas pans, no menu", Math.round(v1.x - v0.x) === 100 && !v1.menu, JSON.stringify({ dx: v1.x - v0.x, menu: v1.menu }));

  // 4b. Every link has its wire, and a link that starts in a code block works like any other.
  R.check("one wire per link", (await A.ev("document.querySelectorAll('#wires path.wire').length")) === (await A.ev("targets.length")), JSON.stringify(await A.ev("({ wires: document.querySelectorAll('#wires path.wire').length, targets: targets.length })")));
  const CL = await A.ev("(() => { const t = targets.find(t => byId[t.from].kind === 'code' && !t.whole); return t ? { from: t.from, ref: t.ref, block: t.block, a: t.a } : null; })()");
  if (CL) {
    await A.ev(`view.s = 1; view.x = 600 - pos.${CL.from}.x; view.y = 300 - pos.${CL.from}.y - (els.${CL.from}.offsetHeight - 80); applyView(); 1`);
    const c = await A.ev(centerOf(`#b-${CL.from} .crefs .ref[data-ref="${CL.ref}"]`));
    R.check(`code block ${CL.from} shows its own link ${CL.ref}`, !!c);
    if (c) {
      await A.click(c.x, c.y);
      const m = await A.ev("[...document.querySelectorAll('#arrowmenu button')].map(b => b.textContent)");
      R.check(`its menu offers both ends (${names.block} ${CL.from} ↔ ${names.code} ${CL.block})`, m.length === 2 && m.some(t => new RegExp(`${names.code} ${CL.block} · ${CL.a}`).test(t)) && m.some(t => new RegExp(`${names.block} ${CL.from}`).test(t)), JSON.stringify(m));
      await A.key("Escape");
      R.check(`the target line ${CL.block}:${CL.a} is highlighted`, await A.ev(`document.querySelector('#b-${CL.block} [data-line="${CL.a}"]').classList.contains('hl')`));
    }
  }

  // 5. A second window of the same page: layout, pins and reset follow.
  const created = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent("file://" + page)}`, { method: "PUT" })).json();
  const B = await connect(created.webSocketDebuggerUrl);
  await B.send("Runtime.enable"); await settled(B.ev);
  const id = await A.ev("DATA.blocks[0].id");
  const waitB = async (expr, want) => { for (let i = 0; i < 30; i++) { const v = await B.ev(expr); if (v === want) return v; await sleep(100); } return B.ev(expr); };
  await A.ev(`pos.${id}.x += 333; applyPositions(); savePositions(); 1`);
  const ax = await A.ev(`pos.${id}.x`);
  const bx = await waitB(`pos.${id}.x`, ax);
  R.check(`a move of ${id} appears in the other window`, bx === ax && (await B.ev(`document.getElementById('b-${id}').style.left`)) === ax + "px", JSON.stringify({ ax, bx }));
  await A.ev("addPin({ x: 123, y: 456 }), 1");
  for (let i = 0; i < 30 && !(await B.ev("pins.some(p => p.x === 123 && p.y === 456)")); i++) await sleep(100);
  R.check("a new pin appears in the other window", await B.ev("pins.some(p => p.x === 123 && p.y === 456)"));
  await A.ev("document.getElementById('reset').click(), 1");
  const ar = await A.ev(`pos.${id}.x`);
  R.check("reset reaches the other window", (await waitB(`pos.${id}.x`, ar)) === ar);
  R.check("no exceptions in the page", !A.exceptions.length && !B.exceptions.length, JSON.stringify([...A.exceptions, ...B.exceptions]));
} catch (e) { R.error(e); }
finally { const ok = R.print(); chrome.kill(); process.exitCode = ok ? 0 : 1; }
