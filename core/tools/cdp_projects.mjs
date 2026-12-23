// Task 1.3: user actions on the projects start page, with real clicks. Create a project by name, add empty
// canvases, place blocks from the panel, add a missing link target from its mark, take a block off a canvas
// (the block stays in the project, its links stay), put it back (the arrow returns), and keep two canvases
// independent. Also: a project canvas page opened on its own shows its canvas from the description.
//   node core/tools/cdp_projects.mjs <projects out/index.html> <set id with a document, code and text> <code id> <document id> <text id>
// e.g. … examples/projects/out/index.html content c/C1 c/E1 c/T1   (E1 links to C1 and T1)
import { resolve, dirname, join } from "node:path";
import { launch, connect, results, sleep } from "./cdp.mjs";

const [pageArg, SET, CODE, DOC, TEXT] = process.argv.slice(2);
const page = resolve(pageArg);
const R = results();
const { chrome, first } = await launch(0, "projects");
try {
  const contexts = [], gone = new Set();
  const P = await connect(first, m => {
    if (m.method === "Runtime.executionContextCreated") contexts.push(m.params.context);
    if (m.method === "Runtime.executionContextDestroyed") gone.add(m.params.executionContextId);
  });
  const { send, evIn, click } = P;
  const ev = e => evIn(null, e);
  await send("Page.enable"); await send("Runtime.enable");
  const frameId = async () => ((await send("Page.getFrameTree")).result.frameTree.childFrames || [])[0]?.frame.id;
  const frameCtx = async (canvasKey, nBlocks) => {
    for (let i = 0; i < 200; i++) {
      const fid = await frameId();
      const ctx = contexts.filter(c => c.auxData && c.auxData.frameId === fid && c.auxData.isDefault && !gone.has(c.id)).at(-1)?.id;
      if (ctx) { try { if (await evIn(ctx, `!!window.__settled && CANVAS === ${JSON.stringify(canvasKey)}` + (nBlocks !== undefined ? ` && placed.size === ${nBlocks}` : ""))) return ctx; } catch {} }
      await sleep(50);
    }
    throw new Error(`canvas ${canvasKey} did not load` + (nBlocks !== undefined ? ` with ${nBlocks} blocks` : ""));
  };
  const at = async (ctx, sel) => { const r = await evIn(ctx, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const q = e.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`); return r; };
  const fr = async () => ev("(() => { const q = document.getElementById('frame').getBoundingClientRect(); return { x: q.left, y: q.top }; })()");
  const clickIn = async (ctx, sel) => { const p = await at(ctx, sel); if (!p) throw new Error("not found: " + sel); const f = await fr(); await click(f.x + p.x, f.y + p.y); };
  // The block panel stays open after a placement (to add several); open it only when it is closed.
  const openPanel = async ctx => { if (await evIn(ctx, "document.getElementById('blockpanel').hidden")) await clickIn(ctx, "#blocksbtn"); };
  const clickShell = async sel => { const p = await at(null, sel); if (!p) throw new Error("not found: " + sel); await click(p.x, p.y); };
  const typeShell = async (sel, text) => { await ev(`document.querySelector(${JSON.stringify(sel)}).focus(), 1`); await send("Input.insertText", { text }); };
  const shell = () => ev("({ project: state.project, canvas: state.canvas, projects: store.state.projects.map(p => p.id) })");
  const wires = ctx => evIn(ctx, "document.querySelectorAll('#wires path.wire').length");
  const has = (ctx, id) => evIn(ctx, `placed.has(${JSON.stringify(id)}) && !els[${JSON.stringify(id)}].hidden`);
  const wireBetween = (ctx, a, b) => evIn(ctx, `targets.some(t => t.from === ${JSON.stringify(a)} && t.block === ${JSON.stringify(b)}) && live(${JSON.stringify(a)}) && live(${JSON.stringify(b)})`);

  await send("Page.navigate", { url: "file://" + page }); await sleep(300);
  await ev("localStorage.clear(), location.reload(), 1"); await sleep(400);
  const first0 = await shell();
  R.check("opens the first project and its first canvas", !!first0.project && !!first0.canvas, JSON.stringify(first0));

  // 1. Create a project by name only (no PR), from a prepared block set.
  await clickShell("#addproject");
  await typeShell("#projectform input[name=title]", "Перевірка 1.3");
  await ev(`document.querySelector('#projectform select').value = ${JSON.stringify(SET)}, 1`);
  await clickShell("#projectform button[type=submit]");
  let s = await shell();
  const PID = s.project;
  R.check("a project is created by name and becomes active", s.projects.length === first0.projects.length + 1 && PID === s.projects.at(-1) && !s.canvas, JSON.stringify(s));
  R.check("a new project has no canvases yet, and says so", await ev("!document.getElementById('empty').hidden && document.getElementById('frame').hidden"));

  // 2. An empty named canvas.
  await clickShell("#addcanvas");
  await typeShell("#canvasform input[name=title]", "Перший");
  await clickShell("#canvasform button[type=submit]");
  s = await shell();
  const K1 = `${PID}~${s.canvas}`;
  let c1 = await frameCtx(K1, 0);
  R.check("a named empty canvas opens", s.canvas === "p" || !!s.canvas, JSON.stringify(s));
  const total = await evIn(c1, "DATA.blocks.length");
  R.check(`the block panel offers all ${total} blocks of the project`, (await evIn(c1, "document.getElementById('blocksbtn').textContent")) === `+ Блок (${total})`);

  // 3. Place the document and the code from the panel.
  await openPanel(c1);
  await clickIn(c1, `#blocklist [data-place="${DOC}"]`); c1 = await frameCtx(K1, 1);
  await openPanel(c1);
  await clickIn(c1, `#blocklist [data-place="${CODE}"]`); c1 = await frameCtx(K1, 2);
  R.check(`${DOC} and ${CODE} are on the canvas`, (await has(c1, DOC)) && (await has(c1, CODE)));
  R.check(`the arrow ${DOC} → ${CODE} appears (both ends on the canvas)`, (await wireBetween(c1, DOC, CODE)) && (await wires(c1)) >= 1);
  R.check("no overlaps after placing", (await evIn(c1, "JSON.stringify(overlaps())")) === "[]", await evIn(c1, "JSON.stringify(overlaps())"));

  // 4. The link to the text is marked as missing; its button places the target.
  const missing = await evIn(c1, `[...els[${JSON.stringify(DOC)}].querySelectorAll('.ref.missing')].map(c => c.dataset.ref)`);
  R.check(`${DOC}'s link to ${TEXT} is marked as not on this canvas`, missing.some(r => r.startsWith(TEXT)), JSON.stringify(missing));
  await clickIn(c1, `#b-${DOC} .addtarget[data-block="${TEXT}"]`.replace("#b-" + DOC, `[id="b-${DOC}"]`));
  c1 = await frameCtx(K1, 3);
  R.check(`"+ на полотно" places ${TEXT} and its arrow appears`, (await has(c1, TEXT)) && (await wireBetween(c1, DOC, TEXT)));
  R.check("the mark goes once the target is here", (await evIn(c1, `els[${JSON.stringify(DOC)}].querySelectorAll('.ref.missing').length`)) === (missing.length - missing.filter(r => r.startsWith(TEXT)).length));

  // 5. Take the code off: the block stays in the project, the link stays, the arrow goes.
  const w3 = await wires(c1);
  const P0 = await evIn(c1, `({ ...pos[${JSON.stringify(CODE)}] })`);
  await clickIn(c1, `[id="b-${CODE}"] .unplace`);
  c1 = await frameCtx(K1, 2);
  R.check(`× takes ${CODE} off this canvas`, !(await evIn(c1, `placed.has(${JSON.stringify(CODE)})`)) && (await evIn(c1, `els[${JSON.stringify(CODE)}].hidden`)));
  R.check("its arrow goes, the others stay", (await wires(c1)) < w3 && (await wireBetween(c1, DOC, TEXT)));
  R.check(`the link from ${DOC} to ${CODE} is kept and now marked as missing`, await evIn(c1, `targets.some(t => t.from === ${JSON.stringify(DOC)} && t.block === ${JSON.stringify(CODE)}) && [...els[${JSON.stringify(DOC)}].querySelectorAll('.ref.missing')].some(c => c.dataset.ref.startsWith(${JSON.stringify(CODE)}))`));
  R.check(`${CODE} is offered in the panel again`, await evIn(c1, `(renderBlockPanel(), !!document.querySelector('#blocklist [data-place="${CODE}"]'))`));

  // 6. Put it back from the panel: the arrow returns.
  await openPanel(c1);
  await clickIn(c1, `#blocklist [data-place="${CODE}"]`);
  c1 = await frameCtx(K1, 3);
  R.check(`${CODE} is back and its arrow returns`, (await has(c1, CODE)) && (await wireBetween(c1, DOC, CODE)));
  const P1 = await evIn(c1, `({ ...pos[${JSON.stringify(CODE)}] })`);
  R.check(`${CODE} comes back to its own top-left corner (its place was free)`, P1.x === P0.x && P1.y === P0.y, JSON.stringify({ was: P0, now: P1 }));
  R.check("no overlaps after putting it back", (await evIn(c1, "JSON.stringify(overlaps())")) === "[]", await evIn(c1, "JSON.stringify(overlaps())"));

  // 7. A second canvas with the code and the text only; the first is unchanged.
  await clickShell("#addcanvas");
  await typeShell("#canvasform input[name=title]", "Другий");
  await clickShell("#canvasform button[type=submit]");
  s = await shell();
  const K2 = `${PID}~${s.canvas}`;
  let c2 = await frameCtx(K2, 0);
  for (const [n, id] of [[1, CODE], [2, TEXT]]) { await openPanel(c2); await clickIn(c2, `#blocklist [data-place="${id}"]`); c2 = await frameCtx(K2, n); }
  R.check(`the second canvas has ${CODE} and ${TEXT}, not ${DOC}`, (await has(c2, CODE)) && (await has(c2, TEXT)) && !(await evIn(c2, `placed.has(${JSON.stringify(DOC)})`)));
  await clickShell(`#canvases button[data-canvas="${K1.split("~")[1]}"]`);
  c1 = await frameCtx(K1, 3);
  R.check("the first canvas still has its three blocks", (await has(c1, DOC)) && (await has(c1, CODE)) && (await has(c1, TEXT)));

  // 7a. No split view on a project canvas (its panes would lose the canvas), and S does nothing.
  const url0 = await evIn(c1, "location.href");
  await evIn(c1, "document.body.focus(), 1"); await P.key("KeyS"); await sleep(300);
  c1 = await frameCtx(K1, 3);
  R.check("a project canvas has no Split button, and S does not leave the canvas", (await evIn(c1, "document.getElementById('split').hidden")) && (await evIn(c1, "location.href")) === url0);
  // 7a'. Placements come only from the start page: a message from any other window is ignored.
  await evIn(c1, `window.postMessage({ type: "canvas-state", canvas: CANVAS, placements: [] }, "*"), 1`); await sleep(300);
  R.check("a canvas-state from another window is ignored", (await evIn(c1, "placed.size")) === 3);

  // 7b. A retry of the same operation (same id, e.g. after a lost answer) is applied once.
  await evIn(c1, `(() => { const m = { type: "canvas-op", id: "retry-1", op: "unplace", canvas: CANVAS, block: ${JSON.stringify(TEXT)} }; storePort.postMessage(m); storePort.postMessage(m); return 1; })()`);
  c1 = await frameCtx(K1, 2);
  await evIn(c1, `(() => { const m = { type: "canvas-op", id: "retry-1", op: "place", canvas: CANVAS, block: ${JSON.stringify(TEXT)} }; storePort.postMessage(m); return 1; })()`);
  await sleep(400);
  R.check("an operation id already applied is not applied again (the re-sent id is ignored)", !(await evIn(c1, `placed.has(${JSON.stringify(TEXT)})`)) && (await ev(`store.state.doneOrder.filter(x => x === "retry-1").length`)) === 1);
  await openPanel(c1); await clickIn(c1, `#blocklist [data-place="${TEXT}"]`); c1 = await frameCtx(K1, 3);

  // 7c. A view changed just before a quick switch (inside the save delay) is not lost.
  const fr0 = await fr(), mid = { x: fr0.x + 500, y: fr0.y + 500 };
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: mid.x, y: mid.y, deltaX: 0, deltaY: -300 });
  const Vq = await evIn(c1, "({ x: view.x, y: view.y, s: view.s })");
  await clickShell(`#canvases button[data-canvas="${K2.split("~")[1]}"]`);      // at once, no wait
  await frameCtx(K2, 2);
  await clickShell(`#canvases button[data-canvas="${K1.split("~")[1]}"]`);
  c1 = await frameCtx(K1, 3);
  const Vb = await evIn(c1, "({ x: view.x, y: view.y, s: view.s })");
  R.check("a view changed right before a quick switch is restored", Math.abs(Vb.s - Vq.s) < 1e-6 && Math.abs(Vb.x - Vq.x) < 1 && Math.abs(Vb.y - Vq.y) < 1, JSON.stringify({ was: Vq, now: Vb }));

  // 8. Another project and back: the same canvas, the same blocks.
  const other = (await shell()).projects.find(p => p !== PID);
  await clickShell(`#projects button[data-project="${other}"]`); await sleep(300);
  await clickShell(`#projects button[data-project="${PID}"]`);
  c1 = await frameCtx(K1, 3);
  R.check("after another project and back: the same canvas and blocks", (await shell()).canvas === K1.split("~")[1]);

  // 8a. A place or unplace sent as a command (canvas-cmd) also updates the block count in the sidebar.
  const count = () => ev(`(() => { const b = document.querySelector('#canvases button[aria-current="true"] small'); return b ? +b.textContent.replace(/\\D/g, "") : -1; })()`);
  const n0 = await count();
  await evIn(c1, `storePort.postMessage({ type: "canvas-cmd", canvas: CANVAS, cmd: { kind: "unplace", id: "cmd-unplace-1", project: CANVAS.split("~")[0], canvas: CANVAS.split("~")[1], block: ${JSON.stringify(TEXT)} } }), 1`);
  c1 = await frameCtx(K1, 2);
  let n1 = n0; for (let i = 0; i < 40 && n1 === n0; i++) { await sleep(50); n1 = await count(); }
  await evIn(c1, `storePort.postMessage({ type: "canvas-cmd", canvas: CANVAS, cmd: { kind: "place", id: "cmd-place-1", project: CANVAS.split("~")[0], canvas: CANVAS.split("~")[1], block: ${JSON.stringify(TEXT)} } }), 1`);
  c1 = await frameCtx(K1, 3);
  let n2 = n1; for (let i = 0; i < 40 && n2 === n1; i++) { await sleep(50); n2 = await count(); }
  R.check("canvas-cmd place/unplace update the sidebar count", n0 === 3 && n1 === 2 && n2 === 3, JSON.stringify({ n0, n1, n2 }));
  R.check("the snapshot carries imported (false until the import is done)", (await ev(`store.snapshot(${JSON.stringify(K1)}).imported`)) === false);

  // 8b. A store saved by the previous version (v2) becomes the current state once: canvases, placements, titles.
  await ev(`(() => {
    const k = APP.storageKey;
    localStorage.removeItem(k + ":store:v3");
    localStorage.setItem(k + ":store:v2", JSON.stringify({ projects: [{ id: "old", title: "Старий", set: ${JSON.stringify(SET)}, canvases: [{ id: "c", title: "Старий канвас" }] }],
      cs: { canvases: { "old~c": { rev: 7, placements: { ${JSON.stringify(CODE)}: { manual: { x: 12, y: 34 } } } } }, done: {}, doneOrder: [] }, remembered: { "old~c": { ${JSON.stringify(TEXT)}: { x: 1, y: 2 } } } }));
    location.reload(); return 1; })()`);
  for (let i = 0; i < 100; i++) { try { if (await ev("typeof store === 'object' && document.readyState === 'complete'")) break; } catch {} await sleep(50); }
  const mig = await ev(`({ projects: store.state.projects, canvas: store.state.canvases["old~c"] })`);
  R.check("a v2 store is migrated: project, canvas title, placements, rev and remembered positions", JSON.stringify(mig.projects) === JSON.stringify([{ id: "old", title: "Старий", set: SET, canvases: ["c"] }])
    && mig.canvas.title === "Старий канвас" && mig.canvas.rev === 7 && mig.canvas.placements[CODE].manual.x === 12 && mig.canvas.remembered[TEXT].y === 2 && Array.isArray(mig.canvas.pins), JSON.stringify(mig));

  // 9. A project canvas page on its own shows its canvas from the description.
  const setPage = join(dirname(page), "sets", SET, "index.html");
  await send("Page.navigate", { url: "file://" + setPage }); await sleep(200);
  let ok = false; for (let i = 0; i < 100 && !ok; i++) { try { ok = await ev("!!window.__settled"); } catch {} if (!ok) await sleep(50); }
  const own = await ev("({ placed: placed.size, expected: DATA.project.canvases[0].placements.length, panel: !document.getElementById('blocksbtn').hidden })");
  R.check("a project canvas page on its own shows its first canvas", ok && own.placed === own.expected && own.placed > 0, JSON.stringify(own));
  R.check("no exceptions", !P.exceptions.length, JSON.stringify(P.exceptions));
} catch (e) { R.error(e); }
finally { const ok = R.print(); chrome.kill(); process.exitCode = ok ? 0 : 1; }
