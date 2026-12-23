// The Sequential article (core/frontend/article.ts) in Chrome, on a static test page this script builds: the
// synthetic example examples/reading, the material stand-in, materials released by hand to play "late" loading.
//   node core/tools/cdp_article.mjs [--shots <dir>]
// Checks: two sources and the old route, C1 twice with its own lines, the reading place kept across an update above
// it while material loads late, the reader's own scroll never fought, two independent reading places, 240 px,
// keyboard reach, a route that is gone, an error answer that keeps the place, and dispose. No server, no host: those are the workspace's.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { launch, connect, results, sleep, WORK } from "./cdp.mjs";
import { loadProject } from "../lib/project.mjs";
import { projectInput, readCollection } from "../state/dist/collection.js";
import { normalizeProvenance } from "../state/dist/reading.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EX = join(ROOT, "examples", "reading");
const shotFlag = process.argv.indexOf("--shots");
const shotDir = shotFlag >= 0 ? resolve(process.argv[shotFlag + 1] || "") : null;
if (shotFlag >= 0 && !process.argv[shotFlag + 1]) throw new Error("--shots needs a directory");
if (shotDir) mkdirSync(shotDir, { recursive: true });

// ---------- data, in Node ----------
const loaded = loadProject(join(EX, "projects", "p", "project.json"), { resolve: true });
if (loaded.errors.length) throw new Error(loaded.errors.join("\n"));
const model = loaded.model;
const input = projectInput(model);
const TOUR = JSON.parse(readFileSync(join(EX, "tour-t.json"), "utf8"));
const collectionOf = (placements, tours = [TOUR]) => {
  const st = placements ? { placements: Object.fromEntries(placements.map(b => [b, { manual: null }])) } : null;
  const r = readCollection(input.value, "a", st, tours);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.value;
};
const revParse = (repo, ref) => execFileSync("git", ["-C", repo, "rev-parse", `${ref}^{commit}`], { encoding: "utf8" }).trim();
const provenance = Object.fromEntries(model.blocks.map(b => {
  const o = b.block.origin;
  return [b.gid, normalizeProvenance({ ns: b.ns, origin: o, headSha: o && o.type === "git" ? revParse(o.repo, o.headRef) : null })];
}));
const blocks = Object.fromEntries(model.blocks.map(b => [b.gid, b.block.segments
  ? { kind: "lines", path: b.block.path, revision: provenance[b.gid].value?.sha ?? null, segments: b.block.segments.map(s => ({ start: s.start, lines: s.lines.map(l => ({ n: l.n, text: l.text })) })) }
  : { kind: "html", title: b.block.title ?? b.block.label ?? b.gid }]));
// The update "above risk": intro's caption grows and its lines change (as a CLI tour.step.edit would make them).
const LONG = "Уся арифметика грошей в одному файлі. " + "Довше пояснення, що зсуває все нижче. ".repeat(12);
const DATA = {
  base: collectionOf(null),
  // Its lines change too, so its material is mounted anew and arrives late.
  above: collectionOf(null, [{ ...TOUR, steps: TOUR.steps.map((s, i) => (i === 0 ? { ...s, caption: LONG, range: [8, 22] } : s)) }]),
  routeGone: collectionOf(["C1", "E1", "N1"]),
  provenance, blocks,
};

// ---------- the page ----------
const harness = `
import { mountArticle } from "./article.ts";
import { mountMaterialStub } from "./material-stub.ts";
const D = window.__data;
const held = [];
let hold = false;
const saved = new Map();
const payload = a => {
  const b = D.blocks[a.block];
  return b.kind === "lines" ? { status: "ready", kind: "lines", path: b.path, revision: b.revision, segments: b.segments, range: a.range }
    : { status: "ready", kind: "html", html: "", title: b.title };
};
const host = {
  mountMaterial: mountMaterialStub,
  loadMaterial: (a, signal) => new Promise((ok, fail) => {
    const go = () => ok(payload(a));
    signal.addEventListener("abort", () => fail(new Error("aborted")));
    if (hold) held.push(go); else setTimeout(go, 0);
  }),
  open: a => { window.__opened.push(a); },
  saveState: s => { saved.set(JSON.stringify(s.source), JSON.parse(JSON.stringify(s))); window.__saves++; },
  loadState: src => saved.get(JSON.stringify(src)),
};
window.__opened = []; window.__saves = 0;
const prov = new Map(Object.entries(D.provenance));
window.__a = {
  handle: null,
  mount(initial) { this.handle = mountArticle(document.getElementById("pane"), { project: "p", collection: "a" }, initial ?? null, host); },
  update(which) { this.handle.update({ state: "ready", collection: D[which], provenance: prov }); },
  fail() { this.handle.update({ state: "error", message: "сервер недоступний" }); },
  hold(on) { hold = on; },
  release() { const n = held.length; held.splice(0).forEach(f => f()); return n; },
  held: () => held.length,
  saved: () => Object.fromEntries(saved),
};
`;
const bundle = buildSync({
  stdin: { contents: harness, resolveDir: join(ROOT, "core", "frontend"), loader: "ts" },
  bundle: true, write: false, format: "iife", logLevel: "silent",
}).outputFiles[0].text;
const css = readFileSync(join(ROOT, "core", "frontend", "article.css"), "utf8");
const html = `<!doctype html><meta charset="utf-8"><title>article</title>
<style>html,body{margin:0;height:100%}#pane{height:100vh;width:100%} .material-stub pre{margin:0;font:12px/18px monospace;white-space:pre} .material-stub[data-status=loading]{min-height:18px}</style>
<style>${css}</style><div id="pane"></div>
<script>window.__data = ${JSON.stringify(DATA).replace(/</g, "\\u003c")};</script><script>${bundle}</script>`;
const pageFile = join(WORK, "article-test.html");
writeFileSync(pageFile, html);

// ---------- Chrome ----------
const R = results();
const { chrome, first } = await launch(0, "article", "900,700");
try {
  const consoleErrors = [];
  const P = await connect(first, m => {
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") consoleErrors.push(m.params.args.map(a => a.value ?? a.description ?? "").join(" "));
  });
  const { send, ev, key } = P;
  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.navigate", { url: pathToFileURL(pageFile).href });
  for (let i = 0; i < 50 && !(await ev("Boolean(window.__a)").catch(() => false)); i++) await sleep(50);
  const paint = () => ev("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
  const quiet = async () => { for (let i = 0; i < 40; i++) { await sleep(100); } };   // > the article's quiet time
  const shot = async name => {
    if (!shotDir) return;
    const r = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(shotDir, `${name}.png`), Buffer.from(r.result.data, "base64"));
  };
  const pick = src => ev(`(() => { const s = document.querySelector(".sq-source-select"); s.value = ${JSON.stringify(src)}; s.dispatchEvent(new Event("change", { bubbles: true })); return s.value; })()`);
  /** The item's top from the top of the scrolled panel, as the reader sees it. */
  const offsetOf = k => ev(`(() => { const b = document.querySelector(".sq-body"), e = document.querySelector('.sq-item[data-key=${JSON.stringify(k)}]'); return e ? Math.round(e.getBoundingClientRect().top - b.getBoundingClientRect().top) : null; })()`);
  const scrollTo = async (k, off) => {
    await ev(`(() => { const b = document.querySelector(".sq-body"), e = document.querySelector('.sq-item[data-key=${JSON.stringify(k)}]'); b.scrollTop += e.getBoundingClientRect().top - b.getBoundingClientRect().top - ${off}; return b.scrollTop; })()`);
    await paint(); await sleep(400);                          // the article saves the place 250 ms after a move
  };

  // 1. Sources.
  await ev("__a.mount(null), __a.update('base'), 1");
  await paint(); await sleep(200);
  const opts = await ev(`[...document.querySelectorAll(".sq-source-select option")].map(o => [o.value, o.textContent])`);
  R.check("the picker offers all blocks, the own tour and the old route", JSON.stringify(opts.map(o => o[0])) === JSON.stringify(["all", "tour:t", "tour:ns/walk"]), JSON.stringify(opts));
  const all = await ev(`[...document.querySelectorAll(".sq-item")].map(e => e.dataset.key)`);
  R.check("all blocks: every member once, in order", JSON.stringify(all) === JSON.stringify(["C1", "E1", "ns/C1", "N1"]), JSON.stringify(all));
  await pick("tour:t"); await paint(); await sleep(200);
  const t = await ev(`[...document.querySelectorAll(".sq-item")].map(e => ({ key: e.dataset.key, name: [...e.querySelectorAll(".sq-target-name")].map(x => x.textContent), caption: e.querySelector(".sq-caption")?.textContent ?? "", first: e.querySelector(".material-stub pre")?.textContent.split("\\n")[0].trim() ?? null, buttons: e.querySelectorAll(".sq-open").length }))`);
  R.check("tour t: intro, why, risk; C1 twice with its own lines and caption",
    t.length === 3 && t[0].name[0] === "C1:8–23" && t[2].name[0] === "C1:20–23" && t[0].caption !== t[2].caption && t[1].name[0] === "E1",
    JSON.stringify(t));
  R.check("both C1 show the code of their block from its first line, each in its own mount",
    t[0].first?.startsWith("8") && t[2].first?.startsWith("8") && (await ev(`document.querySelectorAll('.sq-item[data-key="intro"] .material-stub, .sq-item[data-key="risk"] .material-stub').length`)) === 2,
    JSON.stringify(t.map(x => x.first)));
  await ev(`document.querySelector('.sq-item[data-key="risk"] .sq-open').click(), 1`);
  const opened = await ev("__opened.at(-1)");
  R.check("open beside hands the exact target: risk's C1:20–23 with its full SHA expected",
    opened && opened.block === "C1" && opened.range.a === 20 && opened.range.b === 23 && opened.step?.occurrence === "risk" && /^[0-9a-f]{40}$/.test(opened.expected?.sha ?? ""),
    JSON.stringify(opened));
  await shot("1-tour-t");

  // 2. An update above risk while the material loads late: risk comes back to the same key and offset.
  await ev("document.querySelector('.sq-body').style.maxHeight = '320px', 1");
  await paint();
  await scrollTo("risk", 0);
  const before = { state: await ev("__a.handle.getState()"), off: await offsetOf("risk") };
  await ev("__a.hold(true), __a.update('above'), 1");          // intro grows above; its material is new: held
  await paint(); await sleep(150);
  const midHeld = await ev("__a.held()");
  await ev("__a.hold(false), __a.release()");
  await quiet();
  const after = { state: await ev("__a.handle.getState()"), off: await offsetOf("risk") };
  R.check("an update above risk keeps risk at the same key and screen offset, also after late material",
    midHeld > 0 && before.state.key === "risk" && after.state.key === "risk" && Math.abs(before.off - after.off) <= 1 && Math.abs(before.state.offset - after.state.offset) <= 1,
    JSON.stringify({ before: [before.state.key, before.state.offset, before.off], after: [after.state.key, after.state.offset, after.off], midHeld }));
  await shot("2-after-update");

  // 3. The reader scrolls while a restoration waits for material: their scroll wins.
  await ev("__a.hold(true), __a.update('base'), 1");
  await paint(); await sleep(100);
  const held3 = await ev("__a.held()");
  const box = await ev(`(() => { const r = document.querySelector(".sq-body").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 50 }; })()`);
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: box.x, y: box.y, deltaX: 0, deltaY: -120 });
  await sleep(200);
  const mine = await ev("document.querySelector('.sq-body').scrollTop");
  await ev("__a.hold(false), __a.release()");
  await quiet();
  const later = await ev("document.querySelector('.sq-body').scrollTop");
  R.check("the reader's own scroll is never fought by a pending restoration", held3 > 0 && Math.abs(later - mine) <= 1, JSON.stringify({ held3, mine, later }));

  // 4. Two independent reading places: tour t at risk, all blocks at ns/C1; each comes back.
  await scrollTo("risk", 20);
  const tPlace = await offsetOf("risk");
  await pick("all"); await paint(); await sleep(200);
  await scrollTo("ns/C1", 10);
  const allPlace = await offsetOf("ns/C1");
  await pick("tour:t"); await quiet();
  const tBack = await offsetOf("risk");
  await pick("all"); await quiet();
  const allBack = await offsetOf("ns/C1");
  R.check("two reading places, one per source, each comes back", Math.abs(tPlace - tBack) <= 1 && Math.abs(allPlace - allBack) <= 1, JSON.stringify({ tPlace, tBack, allPlace, allBack }));

  // 5. Remount from the host's state (a reload): the same place.
  await pick("tour:t"); await quiet();
  await scrollTo("risk", 30);
  const st = await ev("__a.handle.getState()");
  const off5 = await offsetOf("risk");
  await ev(`__a.handle.dispose(), document.getElementById("pane").childElementCount`);
  const empty = await ev(`document.getElementById("pane").childElementCount`);
  await ev(`__a.mount(${JSON.stringify(st)}), document.querySelector(".sq-body").style.maxHeight = "320px", __a.update("base"), 1`);
  await quiet();
  const off5b = await offsetOf("risk");
  R.check("dispose leaves nothing; a remount from the saved state returns to risk at its offset", empty === 0 && Math.abs(off5 - off5b) <= 1, JSON.stringify({ empty, off5, off5b }));
  await ev("__a.handle.dispose(), 1");
  await ev("__a.handle.dispose(), 1");
  R.check("a second dispose is harmless", (await ev(`document.getElementById("pane").childElementCount`)) === 0);

  // 5b. An error answer keeps the place: the first answer after a reload, and an error between two ready ones.
  await ev(`__a.mount(${JSON.stringify(st)}), document.querySelector(".sq-body").style.maxHeight = "320px", __a.fail(), 1`);
  await paint();
  const errState = await ev("__a.handle.getState()");
  const errShown = await ev(`document.querySelector(".sq-article").dataset.state`);
  await ev("__a.handle.dispose(), 1");
  await ev(`__a.mount(${JSON.stringify(errState)}), document.querySelector(".sq-body").style.maxHeight = "320px", __a.update("base"), 1`);
  await quiet();
  const off5c = await offsetOf("risk");
  await ev("__a.fail(), 1"); await paint();
  const midErr = await ev("__a.handle.getState()");
  await ev("__a.update('base'), 1"); await quiet();
  const off5d = await offsetOf("risk");
  R.check("an error answer keeps the reading place: after a reload, and between two ready answers",
    errShown === "error" && errState.key === st.key && errState.offset === st.offset && Math.abs(off5c - off5) <= 1
      && midErr.key === st.key && Math.abs(off5d - off5) <= 1,
    JSON.stringify({ errShown, errState: [errState.key, errState.offset], st: [st.key, st.offset], off5, off5c, midErr: [midErr.key, midErr.offset], off5d }));
  await ev("__a.handle.dispose(), 1");
  // A message about a place that moved is not left over an error screen.
  const goneKey = { ...st, key: "gone", order: ["intro", "why", "risk", "gone"] };
  await ev(`__a.mount(${JSON.stringify(goneKey)}), __a.update("base"), 1`); await paint();
  const said = await ev(`document.querySelector(".sq-notice").textContent`);
  await ev("__a.fail(), 1"); await paint();
  const afterErr = await ev(`document.querySelector(".sq-notice").textContent`);
  R.check("the place message shows on data, and is gone on an error screen", /gone/.test(said) && afterErr === "", JSON.stringify({ said, afterErr }));
  await ev("__a.handle.dispose(), 1");

  // 6. The old route: one group with both targets; one off the Collection says why. Then the route goes.
  await ev(`__a.mount(null), __a.update("base"), 1`);
  await pick("tour:ns/walk"); await paint(); await sleep(200);
  const g = await ev(`(() => { const e = document.querySelector('.sq-item[data-key="2"]'); return { targets: e.querySelectorAll(".sq-target").length, off: e.querySelectorAll(".sq-off-collection .sq-why").length, caption: e.querySelector(".sq-caption").textContent }; })()`);
  R.check("an old group: one item, its caption once, two targets, the missing one explained", g.targets === 2 && g.off === 1, JSON.stringify(g));
  await ev(`__a.update("routeGone"), 1`); await paint();
  const gone = await ev(`({ state: document.querySelector(".sq-article").dataset.state, status: document.querySelector(".sq-status").textContent, chosen: document.querySelector(".sq-source-select").selectedOptions[0].textContent })`);
  R.check("the route gone: said so, still chosen, no other article", gone.state === "route-gone" && /ns\/walk/.test(gone.status) && /недоступний/.test(gone.chosen), JSON.stringify(gone));
  await ev(`__a.update("base"), 1`); await paint();
  R.check("the route back: the same article", (await ev(`document.querySelectorAll(".sq-item").length`)) === 2);

  // 7. Keyboard: Tab reaches the picker and an open button.
  await ev("document.activeElement && document.activeElement.blur(), 1");
  const reached = new Set();
  for (let i = 0; i < 12; i++) { await key("Tab"); reached.add(await ev("document.activeElement.className")); }
  R.check("the keyboard reaches the source picker and open beside", reached.has("sq-source-select") && reached.has("sq-open"), JSON.stringify([...reached]));

  // 8. 240 px: the picker, the captions and open beside are inside the panel.
  await send("Emulation.setDeviceMetricsOverride", { width: 240, height: 600, deviceScaleFactor: 1, mobile: false });
  await pick("tour:t"); await paint(); await sleep(300);
  const narrow = await ev(`(() => {
    const w = document.documentElement.clientWidth;
    const inside = sel => [...document.querySelectorAll(sel)].every(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.right <= w + 0.5; });
    return { w, picker: inside(".sq-source-select"), captions: inside(".sq-caption"), open: inside(".sq-open"), names: inside(".sq-target-name"),
      pageScroll: document.documentElement.scrollWidth > w };
  })()`);
  R.check("240 px: picker, captions, names and open beside inside, no page-wide scroll",
    narrow.w === 240 && narrow.picker && narrow.captions && narrow.open && narrow.names && !narrow.pageScroll, JSON.stringify(narrow));
  await shot("3-narrow-240");

  R.check("no console errors or exceptions", consoleErrors.length === 0 && P.exceptions.length === 0, [...consoleErrors, ...P.exceptions].join(" | "));
  if (!R.print()) process.exitCode = 1;
} catch (e) {
  R.error(e);
  R.print();
  process.exitCode = 1;
} finally {
  chrome.kill();
}
