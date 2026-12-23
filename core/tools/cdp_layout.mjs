// Layout and the reader's state, on any review:
//   node core/tools/cdp_layout.mjs <review folder | review.json>
// Builds variants of the description in memory (into the test folder, never beside the review):
//   base   the description as it is
//   plus   the same review with a new group of two blocks and one new single block (a rebuild after changes)
//   other  another review id with the same block ids
//   baked  the description with a baked "layout" for its first block
// and checks: the automatic layout has no overlaps; moves and pins survive a reload and a rebuild; the reader's
// blocks never move; a new group lands on free space as one piece; overlaps of the reader's blocks are reported;
// two reviews with the same block ids keep separate state; baked layout < the reader's own; reset.
import { readFileSync, statSync, mkdtempSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildReview, writeOut } from "../lib/build.mjs";
import { launch, connect, results, settled, sleep, WORK } from "./cdp.mjs";

let input = resolve(process.argv[2]);
if (statSync(input).isDirectory()) input = join(input, "review.json");
const baseDir = dirname(input), raw = JSON.parse(readFileSync(input, "utf8"));
const R = results();

const RUN = mkdtempSync(join(WORK, "layout-"));
function variant(name, f) {
  const d = structuredClone(raw); f(d);
  const r = buildReview(d, { baseDir });
  if (r.errors.length) throw new Error(`${name}: ${r.errors.join("; ")}`);
  // A folder of this run only: two runs at once (another review, another agent) never share variant pages.
  return "file://" + writeOut(r, join(RUN, name));
}
const ids = raw.blocks.map(b => b.id);
const NEW = ["Z90", "Z91", "Z92"].filter(id => !ids.includes(id));
if (NEW.length < 3) throw new Error("the review already uses Z90–Z92");
const url = {
  base: variant("base", () => {}),
  plus: variant("plus", d => {
    d.groups = { ...(d.groups || {}), zextra: { title: "Нова група", place: "row" } };
    d.blocks.push(
      { id: "Z90", kind: "explain", title: "Нове пояснення 1", group: "zextra", html: "<p>Додано після того, як читач розклав полотно.</p>" },
      { id: "Z91", kind: "explain", title: "Нове пояснення 2", group: "zextra", html: "<p>Друге з тієї ж групи.</p>" },
      { id: "Z92", kind: "explain", title: "Окремий новий блок", html: "<p>Без групи.</p>" });
  }),
  other: variant("other", d => { d.id = d.id + "-other"; delete d.storageKey; d.title = (d.title || d.id) + " (інше рев’ю)"; }),
  baked: variant("baked", d => { d.layout = { [ids[0]]: { x: -4000, y: -3000 } }; }),
  // Review of task 4 by Architect: a comment wider than the 460 px the lane used to reserve covered the next column.
  wide: variant("wide", d => {
    const code = d.blocks.find(b => b.kind === "code");
    d.groups = { ...(d.groups || {}), zcolumn: { title: "Ще колонка", place: "column" } };
    d.authors = { ...(d.authors || {}), zwide: "Широкий" };
    d.blocks.push(
      { id: "Z93", kind: "code", group: "zcolumn", path: "extra.py", segments: [{ start: 1, lines: [{ n: 1, text: "column = 2" }, { n: 2, text: "more = True" }] }] },
      { id: "Z94", kind: "comment", author: "zwide", width: 1100, label: "Дуже широкий коментар", html: "<p>Ширший за смугу.</p>", refs: [code.id] });
    // The ref goes to the code block's first shown line, so the comment sits in the lane next to it.
    const first = code.segments ? code.segments[0].start : (Array.isArray(code.lines) ? (Array.isArray(code.lines[0]) ? code.lines[0][0] : code.lines[0].from) : 1);
    d.blocks.at(-1).refs = [`${code.id}:${first}`];
  }),
};

const { chrome, first } = await launch(0, "layout");
try {
  const P = await connect(first);
  const { ev, send } = P;
  await send("Page.enable"); await send("Runtime.enable");
  const open = async u => { await send("Page.navigate", { url: u }); await sleep(100); return settled(ev); };
  const reload = async () => { await send("Page.reload"); await sleep(100); return settled(ev); };
  const posNow = async () => JSON.parse(await ev("JSON.stringify(pos)"));

  // 1. The automatic layout.
  await open(url.base);
  await ev("localStorage.clear(), 1"); await reload();
  const AUTO = await posNow();
  R.check("every block is placed", ids.every(id => AUTO[id]), JSON.stringify(Object.keys(AUTO)));
  R.check("automatic layout: no overlapping blocks", (await ev("JSON.stringify(overlaps())")) === "[]", await ev("JSON.stringify(overlaps())"));
  R.check("no overlap warning", await ev("ovBtn.hidden"));
  const key = await ev("KEY_LAYOUT");
  // arrange: each near block sits in the lane right of its target's column, and a lane keeps the order of the lines.
  if (await ev("!!DATA.arrange")) {
    const bad = await ev(`(() => { const out = [];
      for (const n of DATA.arrange.near) {
        const col = DATA.arrange.columns.find(c => c.includes(n.block));
        const right = Math.max(...col.map(id => pos[id].x + W(id)));
        if (pos[n.id].x < right) out.push(n.id + ' is not right of the column of ' + n.block);
      }
      const lanes = {};
      for (const n of DATA.arrange.near) (lanes[pos[n.id].x] ||= []).push(n);
      for (const ns of Object.values(lanes)) {
        const line = n => n.a === undefined ? pos[n.block].y : targetY({ block: n.block, a: n.a, b: n.b });
        const byLine = [...ns].sort((p, q) => line(p) - line(q) || 0).map(n => n.id), byY = [...ns].sort((p, q) => pos[p.id].y - pos[q.id].y).map(n => n.id);
        // Blocks about the same line may come in either order.
        const sameLine = (i) => line(ns.find(n => n.id === byLine[i])) === line(ns.find(n => n.id === byY[i]));
        if (byLine.every((id, i) => id === byY[i] || sameLine(i))) continue;
        if (byLine.join() !== byY.join()) out.push('lane order ' + byY.join(' ') + ' differs from line order ' + byLine.join(' '));
      }
      return out; })()`);
    R.check("arrange: near blocks stand right of their target's column, in line order", bad.length === 0, JSON.stringify(bad));
    // How far a near block ends up from its line depends on how many blocks the author put near one column:
    // that is reported by look (nearDrift), not failed here.
  }

  // 2. Move a block and drop a pin, then reload and rebuild.
  const a = ids[0];
  await ev(`pos.${a} = { x: pos.${a}.x + 500, y: pos.${a}.y - 300 }; applyPositions(); savePositions(); addPin({ x: 77, y: 88 }); 1`);
  const moved = (await posNow())[a];
  await reload();
  R.check(`after a reload ${a} stays where it was moved`, JSON.stringify((await posNow())[a]) === JSON.stringify(moved));
  R.check("after a reload the pin is back", await ev("pins.some(p => p.x === 77 && p.y === 88) && document.querySelectorAll('#pins .pin').length === pins.length"));

  // Store the whole arrangement as a reader would have it (every block placed), then open the rebuilt page.
  await ev("savePositions(), 1");
  const STORED = await posNow();
  await open(url.plus);
  const now = await posNow();
  const same = id => now[id] && now[id].x === STORED[id].x && now[id].y === STORED[id].y;
  R.check("after a rebuild the reader's blocks have not moved", ids.every(same), ids.filter(id => !same(id)).join(" "));
  R.check("after a rebuild the pin is back", await ev("pins.some(p => p.x === 77 && p.y === 88)"));
  R.check("new blocks are placed", NEW.every(id => now[id]), JSON.stringify(NEW.map(id => now[id])));
  const ov = JSON.parse(await ev("JSON.stringify(overlaps())"));
  const newHit = ov.filter(p => p.some(x => NEW.includes(x)));
  R.check("new blocks land on free space (no overlap)", newHit.length === 0, JSON.stringify(newHit));
  const autoPlus = JSON.parse(await ev("JSON.stringify(AUTO)"));
  const rel = (P, i, j) => `${P[i].x - P[j].x},${P[i].y - P[j].y}`;
  // The variant's automatic place for the new group is where the reader's blocks are, so it must have been moved;
  // otherwise this check proves nothing about free-space placement.
  const touched = await ev(`["Z90", "Z91"].some(n => Object.keys(pos).filter(id => !${JSON.stringify(NEW)}.includes(id)).some(id => meets({ x0: AUTO[n].x, y0: AUTO[n].y, x1: AUTO[n].x + W(n), y1: AUTO[n].y + H(n) }, rectOf(id), FREE_GAP)))`);
  if (touched) R.check("the new group was moved off its automatic place (it touched the reader's blocks)", now.Z90.x !== autoPlus.Z90.x || now.Z90.y !== autoPlus.Z90.y, JSON.stringify({ now: now.Z90, auto: autoPlus.Z90 }));
  else R.check("the new group keeps its free automatic place", now.Z90.x === autoPlus.Z90.x && now.Z90.y === autoPlus.Z90.y);
  R.check("the new group moves as one piece", rel(now, "Z91", "Z90") === rel(autoPlus, "Z91", "Z90"), `${rel(now, "Z91", "Z90")} vs ${rel(autoPlus, "Z91", "Z90")}`);

  // 3. Two of the reader's blocks overlap (one grew): reported, shown on click, gone when apart.
  const [b1, b2] = ids.slice(0, 2);
  // Overlaps the earlier steps may have made on purpose (step 2 moved a block 500 px); the pair below adds one more.
  const ovBefore = await ev("JSON.stringify(overlaps())");
  await ev(`pos.${b2} = { x: pos.${b1}.x + 30, y: pos.${b1}.y + 30 }; applyPositions(); savePositions(); 1`);
  await reload();
  const ovs = JSON.parse(await ev("JSON.stringify(overlaps())"));
  R.check(`overlap of ${b1} and ${b2} is reported`, ovs.some(p => p.includes(b1) && p.includes(b2)) && !(await ev("ovBtn.hidden")), await ev("ovBtn.textContent"));
  const v0 = await ev("JSON.stringify(view)");
  await ev("ovBtn.click(), 1"); await sleep(300);
  R.check("the warning shows the pair", (await ev("JSON.stringify(view)")) !== v0 && (await ev(`els.${b1}.classList.contains('flash-block') || els.${b2}.classList.contains('flash-block')`)));
  await ev(`pos.${b2} = { x: -50000, y: -50000 }; applyPositions(); updateOverlaps(), 1`);
  const ovAfter = await ev("JSON.stringify(overlaps())");
  // b2 is now far away, so the earlier overlaps remain except those b2 was part of.
  const expected = JSON.stringify(JSON.parse(ovBefore).filter(p => !p.includes(b2)));
  R.check("when the pair is apart, only the earlier overlaps remain (and the warning only if there are any)", ovAfter === expected && (await ev("ovBtn.hidden")) === (expected === "[]"), `${ovBefore} -> ${ovAfter}, expected ${expected}`);

  // 4. Another review with the same block ids keeps its own state.
  await open(url.other);
  const otherKey = await ev("KEY_LAYOUT");
  const oAuto = JSON.parse(await ev("JSON.stringify(AUTO)")), oNow = await posNow();
  R.check("another review uses another storage key", otherKey !== key, `${key} vs ${otherKey}`);
  R.check(`its ${a} is at its own automatic place, not the moved one`, oNow[a].x === oAuto[a].x && oNow[a].y === oAuto[a].y, JSON.stringify({ now: oNow[a], auto: oAuto[a] }));
  R.check("it has no pins of the first review", await ev("pins.length === 0"));
  await ev(`pos.${a} = { x: 12345, y: 0 }; applyPositions(); savePositions(); 1`);
  await open(url.base);
  R.check("a move in the other review does not reach the first", (await posNow())[a].x !== 12345);

  // 5. Baked layout from the description: used when the reader has nothing stored; the reader's own wins.
  await ev("localStorage.clear(), 1");
  await open(url.baked);
  R.check(`baked layout places ${a}`, JSON.stringify((await posNow())[a]) === JSON.stringify({ x: -4000, y: -3000 }), JSON.stringify((await posNow())[a]));
  await ev(`pos.${a} = { x: -3000, y: -3000 }; applyPositions(); savePositions(); 1`);
  await reload();
  R.check("the reader's own position wins over the baked one", (await posNow())[a].x === -3000);
  await ev("document.getElementById('reset').click(), 1"); await sleep(200);
  R.check("reset goes back to the baked layout", (await posNow())[a].x === -4000 && (await ev(`localStorage.getItem(KEY_LAYOUT)`)) === null);

  // 5b. A comment wider than the default lane does not cover the next column (automatic layout, then reset).
  await ev("localStorage.clear(), 1");
  await open(url.wide);
  const wideOv = await ev("JSON.stringify(overlaps())");
  R.check("a 1100 px comment in a lane overlaps nothing", wideOv === "[]", wideOv);
  // Any block that starts right of the wide comment's left edge and shares its rows must start after its right edge.
  const intruders = await ev("Object.keys(pos).filter(id => id !== 'Z94' && pos[id].x > pos.Z94.x && pos[id].x < pos.Z94.x + W('Z94') && pos[id].y < pos.Z94.y + H('Z94') && pos.Z94.y < pos[id].y + H(id))");
  R.check("nothing starts under the wide comment's width in its rows", intruders.length === 0, JSON.stringify(intruders));
  await ev("document.getElementById('reset').click(), 1"); await sleep(200);
  R.check("after reset the wide comment still overlaps nothing", (await ev("JSON.stringify(overlaps())")) === "[]");

  // 6. Reset on the plain page: the automatic layout again, nothing stored.
  await open(url.base);
  await ev("document.getElementById('reset').click(), 1"); await sleep(200);
  R.check("after reset: automatic layout, no overlaps, nothing stored", (await ev("JSON.stringify(overlaps())")) === "[]" && JSON.stringify(await posNow()) === JSON.stringify(AUTO) && (await ev("localStorage.getItem(KEY_LAYOUT)")) === null);
  R.check("no exceptions", !P.exceptions.length, JSON.stringify(P.exceptions));
} catch (e) { R.error(e); }
finally { const ok = R.print(); chrome.kill(); process.exitCode = ok ? 0 : 1; }
