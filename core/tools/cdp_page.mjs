// The page on its own: every block rendered, one wire per link, no overlaps; header drag moves a block
// and the wires follow; pan over code selects nothing; copy mode copies clean code; pins with the
// nearest line; reset; wheel zoom; both themes; opens from disk with no network.
//   node core/tools/cdp_page.mjs <out/index.html>
// Blocks and lines are picked from the page: the first block, and the first code block's first lines.
import { resolve } from "node:path";
import { launch, connect, openClean, results, sleep, settled } from "./cdp.mjs";

const page = resolve(process.argv[2]);
const R = results();
const { chrome, first } = await launch(0, "page");
try {
  const requests = [];
  const P = await connect(first, m => { if (m.method === "Network.requestWillBeSent") requests.push(m.params.request.url); });
  const { ev, send, key, click } = P;
  await send("Network.enable");
  await openClean(P, "file://" + page);
  const mouse = (type, x, y, buttons = 1) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  const drag = async (x0, y0, x1, y1) => { await mouse("mousePressed", x0, y0); for (let i = 1; i <= 6; i++) await mouse("mouseMoved", x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * i) / 6); await mouse("mouseReleased", x1, y1, 0); };

  const nData = await ev("DATA.blocks.length");
  R.check(`every block rendered (${nData})`, (await ev("document.querySelectorAll('.block').length")) === nData);
  const wt = await ev("({ w: document.querySelectorAll('#wires path.wire').length, t: targets.length })");
  R.check(`one wire per link (${wt.t})`, wt.w === wt.t, JSON.stringify(wt));
  R.check("no blocks overlap", (await ev("JSON.stringify(overlaps())")) === "[]", await ev("JSON.stringify(overlaps())"));
  // Every line of code or text shows its source text literally: "<div>" stays text, never markup.
  const lit = await ev(`(() => { const bad = []; let n = 0;
    for (const b of DATA.blocks.filter(b => b.kind === 'code')) for (const s of b.segments) for (const l of s.lines) {
      n++; const el = document.querySelector('#b-' + b.id + ' [data-line="' + l.n + '"] .code');
      if (!el || el.textContent !== l.text || el.querySelector(':not(span)')) bad.push(b.id + ':' + l.n);
    } return { n, bad: bad.slice(0, 5) }; })()`);
  R.check(`every code and text line shows its text literally (${lit.n} lines)`, lit.bad.length === 0, JSON.stringify(lit.bad));
  // A block shows a revision only when its own origin has one (a git commit); text from a folder or inline has none.
  const stamps = await ev(`DATA.blocks.filter(b => b.kind === 'code').map(b => ({ id: b.id, stamp: b.stamp || null, shown: (document.querySelector('#b-' + b.id + ' .bh .bm') || {}).textContent || '' }))`);
  const wrong = stamps.filter(x => x.stamp ? !x.shown.includes(x.stamp) : / · /.test(x.shown));
  R.check("each code or text block shows its own revision, or none", wrong.length === 0, JSON.stringify(wrong));
  const imgs = await ev("Promise.all([...document.querySelectorAll('.block img')].map(i => i.decode().then(() => i.naturalWidth > 0, () => false)))");
  R.check(`every image in the blocks is loaded (${imgs.length})`, imgs.every(Boolean), JSON.stringify(imgs));
  R.check("the page loads nothing from the network", requests.every(u => u.startsWith("file:") || u.startsWith("data:")), JSON.stringify(requests.filter(u => !/^(file|data):/.test(u))));

  // 1. Header drag (static canvas opens locked; unlock explicitly before dragging a block).
  const A = await ev("DATA.blocks[0].id");
  await ev(`view.s = 1; view.x = 40 - pos.${A}.x; view.y = 140 - pos.${A}.y; applyView(); 1`);
  const lockPt = await ev("(() => { const b = document.querySelector('[data-role=\"lock\"]'); if (!b || b.hidden || b.getAttribute('aria-pressed') !== 'true') return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
  R.check("static review opens with block drag locked", Boolean(lockPt));
  if (lockPt) await click(lockPt.x, lockPt.y);
  const before = await ev(`({ x: pos.${A}.x, y: pos.${A}.y })`);
  const hb = await ev(`(() => { const r = document.querySelector('#b-${A} .bh').getBoundingClientRect(); return { x: r.left + 120, y: r.top + 15 }; })()`);
  await drag(hb.x, hb.y, hb.x + 200, hb.y + 100);
  const after = await ev(`({ x: pos.${A}.x, y: pos.${A}.y })`);
  R.check(`header drag moves ${A}`, after.x - before.x === 200 && after.y - before.y === 100, JSON.stringify({ before, after }));
  const saved = await ev(`JSON.parse(localStorage.getItem(KEY_LAYOUT) || 'null')?.${A}`);
  R.check("the move is saved under this review's key", saved && saved.x === after.x, JSON.stringify(saved));
  const W0 = await ev("document.querySelector('#wires').innerHTML");
  const linked = await ev("targets.length ? targets[0].block : null");
  if (linked) {
    await ev(`pos.${linked}.x += 300; applyPositions(); 1`);
    R.check("wires redraw when a linked block moves", W0 !== (await ev("document.querySelector('#wires').innerHTML")));
    await ev(`pos.${linked}.x -= 300; applyPositions(); 1`);
  }

  // 2. Pan over code selects nothing.
  // The code block with the longest first segment; up to three of its lines (a one-line block works too).
  const CB = await ev("(() => { const cs = DATA.blocks.filter(b => b.kind === 'code'); if (!cs.length) return null; const b = cs.reduce((m, b) => (b.segments[0].lines.length > m.segments[0].lines.length ? b : m)); return { id: b.id, n: b.segments[0].lines.slice(0, 3).map(l => l.n) }; })()");
  if (!CB) throw new Error("the page has no code block");
  const LAST = CB.n.at(-1);
  const L = n => `#b-${CB.id} [data-line="${n}"] .code`;
  await ev(`view.s = 1; view.x = 40 - pos.${CB.id}.x; view.y = 300 - pos.${CB.id}.y - lineBox('${CB.id}', ${CB.n[0]}).top; applyView(); 1`);
  const at = await ev(`(() => { const r = document.querySelector('${L(CB.n[0])}').getBoundingClientRect(); return { x: r.left + 40, y: r.top + 8 }; })()`);
  const v0 = await ev("({ x: view.x, y: view.y })");
  await drag(at.x, at.y, at.x + 150, at.y + 60);
  const v1 = await ev("({ x: view.x, y: view.y, sel: getSelection().toString().length })");
  R.check("pan mode: a drag over code pans", Math.round(v1.x - v0.x) === 150 && Math.round(v1.y - v0.y) === 60, JSON.stringify(v1));
  R.check("pan mode: nothing selected", v1.sel === 0);
  const at2 = await ev(`(() => { const r = document.querySelector('${L(CB.n[0])}').getBoundingClientRect(); return { x: r.left + 40, y: r.top + 8 }; })()`);

  // 3. Copy mode: clean code.
  await key("KeyC");
  R.check("key C switches to copy mode", await ev("document.body.classList.contains('mode-copy') && mode === 'copy'"));
  const copied = await ev(`(() => {
    const a = document.querySelector('${L(CB.n[0])}'), b = document.querySelector('${L(LAST)}');
    const r = document.createRange(); r.setStart(a, 0); r.setEnd(b, b.childNodes.length);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    const dt = new DataTransfer(); document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
    return dt.getData('text/plain'); })()`);
  const expected = await ev(`DATA.blocks.find(b => b.id === '${CB.id}').segments[0].lines.slice(0, ${CB.n.length}).map(l => l.text).join('\\n')`);
  R.check(`copy of ${CB.id} lines ${CB.n[0]}–${LAST} is the source text exactly`, copied === expected, JSON.stringify({ copied, expected }));
  const v2 = await ev("({ x: view.x, y: view.y })");
  await drag(at2.x, at2.y, at2.x + 150, at2.y);
  const v3 = await ev("({ x: view.x, y: view.y })");
  R.check("copy mode: a drag over code does not pan", v3.x === v2.x && v3.y === v2.y);
  await key("Escape");
  R.check("Esc returns to pan mode", await ev("mode === 'pan' && !document.body.classList.contains('mode-copy')"));

  // 4. Pins.
  await key("KeyP");
  R.check("key P switches to pin mode", await ev("mode === 'pin'"));
  await mouse("mousePressed", at2.x, at2.y); await mouse("mouseReleased", at2.x, at2.y, 0);
  const pinsTxt = await ev("pins.map(pinText)");
  R.check(`a click drops P1 with its coordinate and the nearest line of ${CB.id}`, pinsTxt.length === 1 && new RegExp(`^P1 x=-?\\d+ y=-?\\d+, in ${CB.id} L\\d+$`).test(pinsTxt[0]), pinsTxt[0]);
  R.check("pins are saved under this review's key", await ev("JSON.parse(localStorage.getItem(KEY_PINS)).length === 1"));
  await key("Escape");

  // 5. Reset and zoom.
  await ev("document.getElementById('reset').click(), 1");
  const reset = await ev(`({ x: pos.${A}.x, y: pos.${A}.y, auto: AUTO.${A}, saved: localStorage.getItem(KEY_LAYOUT) })`);
  R.check(`reset puts ${A} back on its automatic place`, reset.x === reset.auto.x && reset.y === reset.auto.y && reset.saved === null, JSON.stringify(reset));
  const s0 = await ev("view.s");
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 800, y: 500, deltaX: 0, deltaY: -300 });
  await sleep(100);
  R.check("the wheel zooms in", (await ev("view.s")) > s0);

  const chooseWheel = mode => ev(`(() => {
    const select = document.querySelector(".wheel-mode");
    select.value = ${JSON.stringify(mode)};
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return select.value;
  })()`);
  const scroll = async (deltaX, deltaY, modifiers = 0) => {
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 800, y: 500, deltaX, deltaY, modifiers });
    await sleep(120);
    return ev("({...view})");
  };
  await sleep(180);
  const start = await ev("({...view})");
  const swipe = await scroll(13, 21);
  R.check("auto pans both axes without zoom", swipe.s === start.s && swipe.x < start.x && swipe.y < start.y);
  R.check("the Trackpad button selects the manual mode", await ev(`(() => {
    const button = document.querySelector('.wheel-buttons button[value="trackpad"]');
    button.click();
    return button.getAttribute("aria-pressed") === "true";
  })()`));
  const fast = await scroll(0, -300);
  R.check("trackpad pans even a coarse vertical scroll", fast.s === swipe.s && fast.y > swipe.y);
  const pinch = await scroll(0, -12, 2);
  R.check("ctrl-wheel zooms in trackpad mode", pinch.s > fast.s);
  await chooseWheel("mouse");
  const fine = await scroll(0, -8);
  R.check("mouse zooms even a fine scroll", fine.s > pinch.s);
  await send("Page.reload");
  await sleep(200);
  await settled(ev);
  R.check("wheel preference survives reload", await ev("document.querySelector('.wheel-mode')?.value === 'mouse'"));
  await chooseWheel("auto");

  // 6. Themes: #theme=dark and #theme=light change the canvas colour.
  // A hash change alone does not reload the page, so go through about:blank and wait for it to settle.
  const bg = async t => {
    await send("Page.navigate", { url: "about:blank" }); await sleep(100);
    await send("Page.navigate", { url: `file://${page}#theme=${t}` }); await settled(ev);
    return ev("[document.documentElement.dataset.theme, getComputedStyle(document.getElementById('viewport')).backgroundColor].join(' ')");
  };
  const dark = await bg("dark"), light = await bg("light");
  R.check("dark and light themes differ", dark !== light && /^dark rgb/.test(dark) && /^light rgb/.test(light), `${dark} / ${light}`);
  R.check("no exceptions", !P.exceptions.length, JSON.stringify(P.exceptions));
} catch (e) { R.error(e); }
finally { const ok = R.print(); chrome.kill(); process.exitCode = ok ? 0 : 1; }
