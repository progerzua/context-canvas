// The workspace start page: switching projects and canvases, and coming back to the same place.
//   node core/tools/cdp_workspace.mjs <workspace out/index.html>
// Needs a workspace whose first project has at least two canvases of the SAME review (so a view stored by
// review id instead of canvas id would show up as a failure) and a second project.
// Zoom and pan are real wheel and drag events on the canvas frame.
import { resolve } from "node:path";
import { launch, connect, results, sleep } from "./cdp.mjs";

const page = resolve(process.argv[2]);
const R = results();
const { chrome, first } = await launch(0, "workspace");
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
  // The canvas frame's current page, once it has settled and shows the expected canvas.
  const frameCtx = async (canvasId) => {
    for (let i = 0; i < 200; i++) {
      const fid = await frameId();
      const ctx = contexts.filter(c => c.auxData && c.auxData.frameId === fid && c.auxData.isDefault && !gone.has(c.id)).at(-1)?.id;
      if (ctx) { try { if (await evIn(ctx, `!!window.__settled && CANVAS === ${JSON.stringify(canvasId)}`)) return ctx; } catch {} }
      await sleep(50);
    }
    throw new Error(`canvas ${canvasId} did not load`);
  };
  const shell = async () => ev("({ project: state.project, canvas: state.canvas, current: [...document.querySelectorAll('#side button[aria-current=true]')].map(b => b.dataset.project || b.dataset.canvas) })");
  const clickSide = async (attr, id) => { const r = await ev(`(() => { const b = document.querySelector('#side button[data-${attr}="${id}"]'); const q = b.getBoundingClientRect(); return { x: q.left + 30, y: q.top + q.height / 2 }; })()`); await click(r.x, r.y); };
  const frameBox = await (async () => { await send("Page.navigate", { url: "file://" + page }); await sleep(300); return null; })();
  // Start clean: no stored selection, views or layouts.
  await ev("localStorage.clear(), location.reload(), 1"); await sleep(300);
  const W = await ev("WS");
  const [A, B] = W.projects;
  const same = A.canvases.filter((c, i, all) => all.findIndex(d => d.review === c.review) !== i || all.filter(d => d.review === c.review).length > 1);
  if (same.length < 2 || !B) throw new Error("the workspace needs two canvases of one review in its first project, and a second project");
  const [c1, c2] = same;                                   // two canvases of the same review
  let s = await shell();
  R.check(`first open: project ${A.id}, its first canvas ${A.canvases[0].id}`, s.project === A.id && s.canvas === A.canvases[0].id, JSON.stringify(s));
  await frameCtx(A.canvases[0].id);

  const area = async () => { const r = await ev("(() => { const q = document.getElementById('frame').getBoundingClientRect(); return { x: q.left, y: q.top, w: q.width, h: q.height }; })()"); return r; };
  const fr = await area();
  // An empty spot of the canvas (no block under it), in shell coordinates.
  const emptySpot = async ctx => { const p = await evIn(ctx, `(() => { for (let y = innerHeight - 60; y > 140; y -= 30) for (let x = 40; x < innerWidth - 40; x += 30) { const e = document.elementFromPoint(x, y); if (e && e.id === 'viewport') return { x, y }; } return null; })()`); return { x: fr.x + p.x, y: fr.y + p.y }; };
  const wheel = async (x, y, dy) => { await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: dy }); await sleep(60); };
  const drag = async (x, y, dx, dy) => {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + (dx * i) / 6, y: y + (dy * i) / 6, button: "left", buttons: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y: y + dy, button: "left", buttons: 0, clickCount: 1 });
  };
  const viewOf = ctx => evIn(ctx, "({ x: view.x, y: view.y, s: view.s })");
  const near = (a, b) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.s - b.s) < 1e-6;
  const blockRect = (ctx, id) => evIn(ctx, `(() => { const r = document.getElementById('b-${id}').getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), visible: r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight }; })()`);
  const waitSaved = () => sleep(300);                      // the page stores its view 120 ms after the last change

  // 1. A → the second canvas of the same review; zoom in on a block and pan.
  await clickSide("canvas", c2.id);
  let ctx = await frameCtx(c2.id);
  s = await shell();
  R.check(`${A.id} → ${c2.id}: selected and marked`, s.canvas === c2.id && s.current.includes(c2.id) && s.current.includes(A.id), JSON.stringify(s));
  const blk = await evIn(ctx, "DATA.blocks.find(b => b.kind === 'code').id");
  const br = await evIn(ctx, `(() => { const r = document.getElementById('b-${blk}').getBoundingClientRect(); return { x: r.left + Math.min(80, r.width / 2), y: r.top + Math.min(60, r.height / 2) }; })()`);
  for (let i = 0; i < 4; i++) await wheel(fr.x + br.x, fr.y + br.y, -200);
  const sp = await emptySpot(ctx);
  await drag(sp.x, sp.y, 120, 70);
  await waitSaved();
  const V2 = await viewOf(ctx), R2 = await blockRect(ctx, blk);
  R.check(`zoomed in on ${blk} with the wheel and panned with a drag`, V2.s > 1 && R2.visible, JSON.stringify({ V2, R2 }));

  // 2. B, change its zoom there.
  await clickSide("project", B.id);
  const bc = B.canvases[0].id;
  let ctxB = await frameCtx(bc);
  s = await shell();
  R.check(`${B.id}: first visit opens its first canvas ${bc}`, s.project === B.id && s.canvas === bc, JSON.stringify(s));
  const spB = await emptySpot(ctxB);
  for (let i = 0; i < 3; i++) await wheel(spB.x, spB.y, 250);
  await waitSaved();
  const VB = await viewOf(ctxB);

  // 3. Back to A: its last canvas, the same view, the block where it was.
  await clickSide("project", A.id);
  ctx = await frameCtx(c2.id);
  s = await shell();
  const back = await viewOf(ctx), backR = await blockRect(ctx, blk);
  R.check(`back in ${A.id}: its last canvas ${c2.id} is selected`, s.project === A.id && s.canvas === c2.id && s.current.includes(c2.id), JSON.stringify(s));
  R.check(`back in ${A.id}: the same zoom and position`, near(back, V2), JSON.stringify({ was: V2, now: back }));
  R.check(`back in ${A.id}: ${blk} is where it was on screen`, backR.visible && Math.abs(backR.left - R2.left) <= 1 && Math.abs(backR.top - R2.top) <= 1, JSON.stringify({ was: R2, now: backR }));

  // 4. Reload the start page: the same project, canvas, zoom and position.
  await ev("location.reload(), 1"); await sleep(300);
  ctx = await frameCtx(c2.id);
  s = await shell();
  const afterReload = await viewOf(ctx), rr = await blockRect(ctx, blk);
  R.check(`after reload: project ${A.id}, canvas ${c2.id}`, s.project === A.id && s.canvas === c2.id && s.current.includes(c2.id), JSON.stringify(s));
  R.check("after reload: the same zoom and position", near(afterReload, V2), JSON.stringify({ was: V2, now: afterReload }));
  R.check(`after reload: ${blk} is where it was on screen`, rr.visible && Math.abs(rr.left - R2.left) <= 1 && Math.abs(rr.top - R2.top) <= 1, JSON.stringify({ was: R2, now: rr }));
  await clickSide("project", B.id);
  ctxB = await frameCtx(bc);
  R.check(`after reload: ${B.id} keeps its own zoom`, near(await viewOf(ctxB), VB), JSON.stringify({ was: VB, now: await viewOf(ctxB) }));

  // 5. Two canvases of the same review keep separate views.
  await clickSide("project", A.id); await frameCtx(c2.id);
  await clickSide("canvas", c1.id);
  let ctx1 = await frameCtx(c1.id);
  const V1a = await viewOf(ctx1);
  R.check(`${c1.id} (same review as ${c2.id}) does not get ${c2.id}'s view`, !near(V1a, V2), JSON.stringify({ c1: V1a, c2: V2 }));
  const sp1 = await emptySpot(ctx1);
  await drag(sp1.x, sp1.y, -150, 40); await wheel(sp1.x, sp1.y, 300);
  await waitSaved();
  const V1 = await viewOf(ctx1);
  await clickSide("canvas", c2.id);
  ctx = await frameCtx(c2.id);
  R.check(`switching back to ${c2.id}: its view is unchanged by ${c1.id}`, near(await viewOf(ctx), V2), JSON.stringify({ was: V2, now: await viewOf(ctx) }));
  await clickSide("canvas", c1.id);
  ctx1 = await frameCtx(c1.id);
  R.check(`and ${c1.id} has its own changed view`, near(await viewOf(ctx1), V1), JSON.stringify({ was: V1, now: await viewOf(ctx1) }));
  const keys = await evIn(ctx1, "Object.keys(localStorage).filter(k => k.includes(':view:')).sort()");
  R.check("views are stored per canvas, not per review", keys.some(k => k.endsWith(`:view:${c1.id}:v1`)) && keys.some(k => k.endsWith(`:view:${c2.id}:v1`)), JSON.stringify(keys));
  R.check("no exceptions", !P.exceptions.length, JSON.stringify(P.exceptions));
} catch (e) { R.error(e); }
finally { const ok = R.print(); chrome.kill(); process.exitCode = ok ? 0 : 1; }
