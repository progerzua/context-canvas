// The move contract in the browser: a drag on a project canvas ends in one "move" command to the store.
//   node core/tools/cdp_move.mjs <projects out/index.html> <project id> <canvas id> <block A> <block B> <block C>
// e.g. … examples/projects/out/index.html content all c/C1 c/C2 c/T1
// Covers: a completed drag (one command, the position survives a reload), Escape and pointercancel (no command),
// a stale move (refused, the block goes to the current position, a visible reason), a failed write (visible,
// "Повторити" with the same id then succeeds), a lost answer (the same id sent again, applied once), a switch
// to another canvas before the answer, a late snapshot that must not take the page back, pins untouched.
import { resolve } from "node:path";
import { launch, connect, results, sleep } from "./cdp.mjs";

const [pageArg, PID, CID, A, B, C] = process.argv.slice(2);
const page = resolve(pageArg), KEY = `${PID}~${CID}`;
const R = results();
const { chrome, first } = await launch(0, "move");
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
  const frameCtx = async key => {
    for (let i = 0; i < 200; i++) {
      const fid = await frameId();
      const ctx = contexts.filter(c => c.auxData && c.auxData.frameId === fid && c.auxData.isDefault && !gone.has(c.id)).at(-1)?.id;
      if (ctx) { try { if (await evIn(ctx, `!!window.__settled && CANVAS === ${JSON.stringify(key)} && !!confirmed`)) return ctx; } catch {} }
      await sleep(50);
    }
    // Evidence for a canvas that never got its state: what the page and the start page hold at that moment.
    const fid = await frameId();
    const ctx = contexts.filter(c => c.auxData && c.auxData.frameId === fid && c.auxData.isDefault && !gone.has(c.id)).at(-1)?.id;
    let page = null; try { page = await evIn(ctx, "({ CANVAS, settled: !!window.__settled, port: !!storePort, queued: portQueue.length, confirmed: confirmed && confirmed.rev, href: location.href.slice(-80) })"); } catch (e) { page = String(e.message).slice(0, 120); }
    let shell = null; try { shell = await ev("({ frameShows: frameCanvas(), src: frame.getAttribute('src').slice(-80), ports: __ports(), delayIncoming: window.__delayIncoming, delayAnswers: window.__delayAnswers, drop: window.__dropAnswers })"); } catch (e) { shell = String(e.message).slice(0, 120); }
    console.error("EVIDENCE did-not-load:", JSON.stringify({ key, page, shell }));
    throw new Error(`canvas ${key} did not load`);
  };
  const fr = () => ev("(() => { const q = document.getElementById('frame').getBoundingClientRect(); return { x: q.left, y: q.top }; })()");
  const header = async (ctx, id) => { const f = await fr(); const p = await evIn(ctx, `(() => { const q = els[${JSON.stringify(id)}].querySelector('.bh').getBoundingClientRect(); return { x: q.left + 60, y: q.top + 14 }; })()`); return { x: f.x + p.x, y: f.y + p.y }; };
  const mouse = (type, x, y, buttons = 1) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  const dragStart = async (ctx, id, dx, dy) => { const h = await header(ctx, id); await mouse("mousePressed", h.x, h.y); for (let i = 1; i <= 5; i++) await mouse("mouseMoved", h.x + (dx * i) / 5, h.y + (dy * i) / 5); return { x: h.x + dx, y: h.y + dy }; };
  const dragEnd = p => mouse("mouseReleased", p.x, p.y, 0);
  const cmds = () => ev("__cmds.length");
  const conf = (ctx, id) => evIn(ctx, `manualOf(${JSON.stringify(id)})`);
  const posOf = (ctx, id) => evIn(ctx, `({ x: Math.round(pos[${JSON.stringify(id)}].x), y: Math.round(pos[${JSON.stringify(id)}].y) })`);
  const storeManual = id => ev(`store.state.canvases[${JSON.stringify(KEY)}].placements[${JSON.stringify(id)}].manual`);
  const rev = () => ev(`store.state.canvases[${JSON.stringify(KEY)}].rev`);
  const waitFor = async (ctx, expr, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await evIn(ctx, expr)) return true; await sleep(50); } return false; };
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // Every command that reached the store (logged by the start page as it arrives on a port).
  const instrument = () => ev("window.__cmds = []; 1");

  await send("Page.navigate", { url: "file://" + page }); await sleep(300);
  await ev(`localStorage.clear(); localStorage.setItem(${JSON.stringify("x")}, "1"); window.__beforeReload = 1; location.reload(); 1`);
  // Wait for the reloaded start page (the marker is gone) to have run its script (not a guessed time).
  let shellReady = false;
  for (let i = 0; i < 300 && !shellReady; i++) { try { shellReady = await ev("window.__beforeReload === undefined && typeof openProject === 'function' && document.readyState === 'complete'"); } catch {} if (!shellReady) await sleep(50); }
  if (!shellReady) throw new Error("the start page did not load within 15 s");
  await ev(`openProject(${JSON.stringify(PID)}); openCanvas(${JSON.stringify(CID)}); 1`);
  await instrument();
  let ctx = await frameCtx(KEY);

  // 1. A completed drag: one command, the store has the new manual position, and it survives a reload.
  const r0 = await rev(), p0 = await posOf(ctx, A);
  const end = await dragStart(ctx, A, 160, 90); await dragEnd(end);
  await waitFor(ctx, `!pending.size && !!manualOf(${JSON.stringify(A)})`);
  const pA = await posOf(ctx, A), mA = await storeManual(A);
  R.check("a completed drag sends exactly one move command", (await cmds()) === 1, String(await cmds()));
  R.check("the store holds the dropped position as manual, rev + 1", eq(mA, pA) && (await rev()) === r0 + 1 && (pA.x !== p0.x || pA.y !== p0.y), JSON.stringify({ mA, pA, p0 }));
  await ev("location.reload(), 1"); await sleep(300); await instrument();
  ctx = await frameCtx(KEY);
  R.check("after a reload the block is where it was dropped", eq(await posOf(ctx, A), pA), JSON.stringify(await posOf(ctx, A)));

  // 2. Escape during a drag: nothing sent, the block goes back.
  let before = await posOf(ctx, B);
  let e2 = await dragStart(ctx, B, 120, 60);
  await evIn(ctx, "document.body.focus(), 1"); await P.key("Escape"); await dragEnd(e2); await sleep(400);
  R.check("Escape during a drag sends no command and puts the block back", (await cmds()) === 0 && eq(await posOf(ctx, B), before), JSON.stringify({ cmds: await cmds(), now: await posOf(ctx, B), before }));

  // 3. pointercancel (the system took the gesture): nothing sent, the block goes back.
  e2 = await dragStart(ctx, B, -90, 70);
  await evIn(ctx, "vp.dispatchEvent(new PointerEvent('pointercancel', { pointerId: drag.pid, bubbles: true })), 1");
  await dragEnd(e2); await sleep(400);
  R.check("pointercancel sends no command and puts the block back", (await cmds()) === 0 && eq(await posOf(ctx, B), before), JSON.stringify({ cmds: await cmds(), now: await posOf(ctx, B), before }));

  // 4. Stale: someone moves A while the reader drags it; the reader's command is refused, the block goes to the current position.
  e2 = await dragStart(ctx, A, 100, -50);
  const theirs = { x: -700, y: -400 };
  await ev(`store.command({ kind: "move", id: "someone-else-1", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(CID)}, block: ${JSON.stringify(A)}, expect: ${JSON.stringify(mA)}, to: ${JSON.stringify(theirs)} }, ${JSON.stringify(KEY)}).result.ok`);
  await dragEnd(e2);
  await waitFor(ctx, "!pending.size && !document.getElementById('notice').hidden");
  R.check("a stale move is refused: the manual move of the other side stays", eq(await storeManual(A), theirs), JSON.stringify(await storeManual(A)));
  R.check("the page puts the block at the current position", eq(await posOf(ctx, A), theirs), JSON.stringify(await posOf(ctx, A)));
  R.check("and says why", /тим часом перемістили/.test(await evIn(ctx, "document.getElementById('notice').textContent")), await evIn(ctx, "document.getElementById('notice').textContent"));
  await evIn(ctx, "document.getElementById('notice').hidden = true, 1");

  // 5. A failed write: visible, nothing changed; "Повторити" sends the same id, which then succeeds.
  const revF = await rev(), mB = await storeManual(B), beforeB = await posOf(ctx, B);
  await ev("window.__failWrites = true, 1");
  e2 = await dragStart(ctx, B, 130, 40); await dragEnd(e2);
  await waitFor(ctx, "!pending.size && !document.getElementById('notice').hidden");
  const failedId = await ev("__cmds.at(-1).id");
  R.check("a failed write changes nothing in the store", (await rev()) === revF && eq(await storeManual(B), mB));
  R.check("the page shows the reason and puts the block back", /Не збережено/.test(await evIn(ctx, "document.getElementById('notice').textContent")) && eq(await posOf(ctx, B), beforeB), JSON.stringify({ text: await evIn(ctx, "document.getElementById('notice').textContent"), now: await posOf(ctx, B), beforeB }));
  await ev("window.__failWrites = false, 1");
  const f0 = await fr(), rb = await evIn(ctx, "(() => { const q = document.querySelector('#notice button').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()");
  await click(f0.x + rb.x, f0.y + rb.y);
  await waitFor(ctx, `!pending.size && !!manualOf(${JSON.stringify(B)})`);
  R.check("'Повторити' sends the same command id", (await ev("__cmds.at(-1).id")) === failedId);
  R.check("and then it is saved, once", (await rev()) === revF + 1 && !!(await storeManual(B)) && (await ev(`store.state.doneOrder.filter(x => x === ${JSON.stringify(failedId)}).length`)) === 1);

  // 6. A lost answer: the page sends the same id again; the store applies it once.
  const revL = await rev();
  await ev("window.__dropAnswers = 1, 1");
  e2 = await dragStart(ctx, C, 80, 80); await dragEnd(e2);
  await waitFor(ctx, `!pending.size && !!manualOf(${JSON.stringify(C)})`, 8000);
  const sent = await ev("__cmds.slice(-2).map(c => c.id)");
  R.check("a lost answer: the same command id is sent again", sent.length === 2 && sent[0] === sent[1], JSON.stringify(sent));
  R.check("and applied once (rev + 1)", (await rev()) === revL + 1 && (await ev(`store.state.doneOrder.filter(x => x === ${JSON.stringify(sent[0])}).length`)) === 1);

  // 7. A late snapshot (an older rev) never takes the page back.
  const revNow = await evIn(ctx, "confirmed.rev"), placedNow = await evIn(ctx, "placed.size");
  await ev(`__currentPort().postMessage({ type: "canvas-state", canvas: ${JSON.stringify(KEY)}, snapshot: { rev: 0, placements: {}, pins: [] } }), 1`); await sleep(300);
  R.check("an older snapshot arriving late is ignored", (await evIn(ctx, "confirmed.rev")) === revNow && (await evIn(ctx, "placed.size")) === placedNow);

  // 8. Switch to another canvas before the answer: the move is applied to its own canvas, nothing else changes.
  const other = await ev(`store.createCanvas(${JSON.stringify(PID)}, "Інший канвас")`);
  const K2 = `${PID}~${other}`;
  await ev(`store.placeOp({ id: "seed-1", op: "place", canvas: ${JSON.stringify(K2)}, block: ${JSON.stringify(A)} }), 1`);
  await ev(`openCanvas(${JSON.stringify(CID)}), 1`); ctx = await frameCtx(KEY);
  // Step 4 left A far off-screen (-700, -400): bring it into view before dragging it.
  await evIn(ctx, `fit([${JSON.stringify(A)}]), 1`); await sleep(100);
  const revS = await rev(), aBefore = await storeManual(A), sentBefore = await cmds();
  await ev("window.__delayAnswers = 2500, 1");                     // the answer stays on its way through the switch
  e2 = await dragStart(ctx, A, 70, 140); await dragEnd(e2);
  // Each stage separately, before the navigation: the drag made one command, the start page received it, the
  // store applied it (the answer is still delayed). Only then the switch.
  const proposed = await waitFor(ctx, "pending.size === 1", 3000);
  R.check("the drag produced one move waiting for its answer", proposed, JSON.stringify({ pending: await evIn(ctx, "pending.size"), drag: await evIn(ctx, "!!drag"), pos: await posOf(ctx, A) }));
  const pendingId = await evIn(ctx, "[...pending.keys()][0] || null");
  let received = false; for (let i = 0; i < 60 && !received; i++) { received = (await cmds()) > sentBefore && (await ev(`__cmds.some(c => c.id === ${JSON.stringify(pendingId)})`)); if (!received) await sleep(50); }
  R.check("the start page received that command before the switch", received, JSON.stringify({ sent: await cmds(), sentBefore, pendingId }));
  R.check("the store applied it before the switch (the answer is still on its way)", (await rev()) === revS + 1 && !eq(await storeManual(A), aBefore), JSON.stringify({ rev: await rev(), revS, m: await storeManual(A) }));
  await ev(`openCanvas(${JSON.stringify(other)}), 1`);
  const ctx2 = await frameCtx(K2); await sleep(2800);
  await ev("window.__delayAnswers = 0, 1");
  R.check("after the switch the late answer reaches nobody and the move stays applied once", (await rev()) === revS + 1 && (await ev(`store.state.doneOrder.filter(x => x === ${JSON.stringify(pendingId)}).length`)) === 1 && (await evIn(ctx2, "!pending.size && CANVAS")) === K2, JSON.stringify({ rev: await rev(), revS }));
  R.check("the other canvas is not touched", (await ev(`store.state.canvases[${JSON.stringify(K2)}].placements[${JSON.stringify(A)}].manual`)) === null && (await evIn(ctx2, "placed.size")) === 1);
  await ev(`openCanvas(${JSON.stringify(CID)}), 1`); ctx = await frameCtx(KEY);
  R.check("back on the first canvas, the block is at the confirmed position", eq(await posOf(ctx, A), await storeManual(A)), JSON.stringify({ pos: await posOf(ctx, A), m: await storeManual(A) }));

  // 8x. Immediate switch: the page sent the command (its id recorded where it is sent), and the reader clicks another
  // canvas in the sidebar at once, without waiting for the start page to receive it or for rev + 1.
  // 8y. The same, with the start page holding incoming messages, so the old command is processed after the switch.
  for (const [label, delay] of [["immediate switch", 0], ["command processed after the switch", 800]]) {
    await ev(`openCanvas(${JSON.stringify(CID)}), 1`); ctx = await frameCtx(KEY);
    await evIn(ctx, `fit([${JSON.stringify(A)}]), 1`); await sleep(100);
    await evIn(ctx, "window.__sentIds = []; { const send = sendCommand; sendCommand = (cmd, tries) => { if (!tries) __sentIds.push(cmd.id); return send(cmd, tries); }; } 1");
    await ev(`window.__processed = []; window.__delayIncoming = ${delay}; window.__raw = []; if (!window.__rawOn) { window.__rawOn = 1; addEventListener("message", e => __raw.push({ type: e.data && e.data.type, id: e.data && e.data.cmd && e.data.cmd.id, fromFrame: e.source === frame.contentWindow, sourceNull: e.source === null, t: Math.round(performance.now()) }), true); } 1`);
    const revA0 = await rev(), mA0 = await storeManual(A);
    const B0 = JSON.stringify(await ev(`store.state.canvases[${JSON.stringify(K2)}]`));
    const side = await ev(`(() => { const q = document.querySelector('#canvases button[data-canvas=${JSON.stringify(other)}]').getBoundingClientRect(); return { x: q.left + 40, y: q.top + q.height / 2 }; })()`);
    e2 = await dragStart(ctx, A, -60, 90); await dragEnd(e2);
    let sentId = null; for (let i = 0; i < 100 && !sentId; i++) { sentId = await evIn(ctx, "__sentIds[0] || null"); if (!sentId) await sleep(20); }
    await click(side.x, side.y);                                      // at once
    R.check(`${label}: the page sent the move before the click`, !!sentId);
    await frameCtx(K2);
    let applied = 0; for (let i = 0; i < 100 && !applied; i++) { applied = await ev(`store.state.doneOrder.filter(x => x === ${JSON.stringify(sentId)}).length`); if (!applied) await sleep(50); }
    await sleep(300);
    const after = await ev(`({ revA: store.state.canvases[${JSON.stringify(KEY)}].rev, done: store.state.doneOrder.filter(x => x === ${JSON.stringify(sentId)}).length, processed: __processed.filter(p => p.id === ${JSON.stringify(sentId)}) })`);
    if (after.done !== 1) console.error(`EVIDENCE ${label}:`, JSON.stringify({ sentId, raw: await ev("__raw"), cmdsInShell: await ev(`__cmds.filter(c => c.id === ${JSON.stringify(sentId)}).length`), clickAt: await ev("Math.round(performance.now())") }));
    R.check(`${label}: applied on A exactly once`, after.done === 1 && after.revA === revA0 + 1 && !eq(await storeManual(A), mA0), JSON.stringify({ ...after, revA0 }));
    R.check(`${label}: B unchanged`, JSON.stringify(await ev(`store.state.canvases[${JSON.stringify(K2)}]`)) === B0);
    if (delay) R.check(`${label}: the start page processed it while the frame already showed B`, after.processed.length >= 1 && after.processed.every(p => p.frameShows === K2), JSON.stringify(after.processed));
    await ev("window.__delayIncoming = 0, 1");
  }
  await ev(`openCanvas(${JSON.stringify(CID)}), 1`); ctx = await frameCtx(KEY);

  // 8z. A → B → A with an immediate switch each time: every move applied once, on its own canvas.
  {
    const revA0 = await rev(), revB0 = await ev(`store.state.canvases[${JSON.stringify(K2)}].rev`), sent = [];
    const hop = async (from, to, block, key, dx) => {
      let c = await frameCtx(key);
      await evIn(c, `fit([${JSON.stringify(block)}]), 1`); await sleep(80);
      await evIn(c, "window.__sentIds = []; { const send = sendCommand; sendCommand = (cmd, tries) => { if (!tries) __sentIds.push(cmd.id); return send(cmd, tries); }; } 1");
      const e = await dragStart(c, block, dx, 50); await dragEnd(e);
      let id = null; for (let i = 0; i < 100 && !id; i++) { id = await evIn(c, "__sentIds[0] || null"); if (!id) await sleep(20); }
      const side = await ev(`(() => { const q = document.querySelector('#canvases button[data-canvas=${JSON.stringify(to)}]').getBoundingClientRect(); return { x: q.left + 40, y: q.top + q.height / 2 }; })()`);
      await click(side.x, side.y);
      sent.push(id);
    };
    await hop(CID, other, A, KEY, 40);
    await hop(other, CID, A, K2, -40);
    await hop(CID, other, A, KEY, 30);
    await frameCtx(K2); await sleep(800);
    const counts = await ev(`${JSON.stringify(sent)}.map(id => store.state.doneOrder.filter(x => x === id).length)`);
    R.check("A → B → A, switching at once each time: every move applied exactly once", sent.every(Boolean) && counts.every(n => n === 1), JSON.stringify({ sent, counts }));
    R.check("A → B → A: A got its two moves, B its one", (await rev()) === revA0 + 2 && (await ev(`store.state.canvases[${JSON.stringify(K2)}].rev`)) === revB0 + 1, JSON.stringify({ revA: await rev(), revA0, revB: await ev(`store.state.canvases[${JSON.stringify(K2)}].rev`), revB0 }));
  }
  await ev(`openCanvas(${JSON.stringify(CID)}), 1`); ctx = await frameCtx(KEY);

  // 8u. A → B → A while the old move of A is still held by the start page: the new A page gets the old snapshot
  // first; when the old move is applied, the new A page must see the confirmed position and rev without a reload.
  {
    await ev(`openCanvas(${JSON.stringify(CID)}), 1`); ctx = await frameCtx(KEY);
    await evIn(ctx, `fit([${JSON.stringify(A)}]), 1`); await sleep(80);
    await evIn(ctx, "window.__sentIds = []; { const send = sendCommand; sendCommand = (cmd, tries) => { if (!tries) __sentIds.push(cmd.id); return send(cmd, tries); }; } 1");
    const rev0 = await rev(), B0 = JSON.stringify(await ev(`store.state.canvases[${JSON.stringify(K2)}]`));
    await ev("(window.__delayIncoming = 2500), 1");                    // the old move waits in the start page
    const e = await dragStart(ctx, A, 55, 65); await dragEnd(e);
    let id = null; for (let i = 0; i < 100 && !id; i++) { id = await evIn(ctx, "__sentIds[0] || null"); if (!id) await sleep(20); }
    const sideB = await ev(`(() => { const q = document.querySelector('#canvases button[data-canvas=${JSON.stringify(other)}]').getBoundingClientRect(); return { x: q.left + 40, y: q.top + q.height / 2 }; })()`);
    await click(sideB.x, sideB.y); await frameCtx(K2);
    const sideA = await ev(`(() => { const q = document.querySelector('#canvases button[data-canvas=${JSON.stringify(CID)}]').getBoundingClientRect(); return { x: q.left + 40, y: q.top + q.height / 2 }; })()`);
    await click(sideA.x, sideA.y);
    ctx = await frameCtx(KEY);
    const early = await evIn(ctx, "confirmed.rev");
    R.check("A again before the old move is applied: the new page starts from the old snapshot", early === rev0 && (await rev()) === rev0, JSON.stringify({ early, rev0, store: await rev() }));
    let applied = 0; for (let i = 0; i < 100 && !applied; i++) { applied = await ev(`store.state.doneOrder.filter(x => x === ${JSON.stringify(id)}).length`); if (!applied) await sleep(50); }
    await ev("(window.__delayIncoming = 0), 1");
    let seen = null; for (let i = 0; i < 60; i++) { seen = await evIn(ctx, `({ rev: confirmed.rev, pos: { x: Math.round(pos[${JSON.stringify(A)}].x), y: Math.round(pos[${JSON.stringify(A)}].y) }, notice: !document.getElementById('notice').hidden })`); if (seen.rev === rev0 + 1) break; await sleep(50); }
    const m = await storeManual(A);
    R.check("then the old move is applied exactly once", applied === 1 && (await rev()) === rev0 + 1, JSON.stringify({ applied, rev: await rev(), rev0 }));
    R.check("and the new A page shows the confirmed position and rev without a reload", seen.rev === rev0 + 1 && eq(seen.pos, m) && !seen.notice, JSON.stringify({ seen, m }));
    R.check("B unchanged", JSON.stringify(await ev(`store.state.canvases[${JSON.stringify(K2)}]`)) === B0);
  }

  // 8w. A port speaks only for its own canvas: a command for another canvas, or a message addressed elsewhere, is not applied.
  {
    const revB0 = await ev(`store.state.canvases[${JSON.stringify(K2)}].rev`);
    await ev("window.__processed = []; 1");
    await evIn(ctx, `storePort.postMessage({ type: "canvas-cmd", canvas: CANVAS, cmd: { kind: "move", id: "foreign-1", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(other)}, block: ${JSON.stringify(A)}, expect: null, to: { x: 5, y: 5 } } }), 1`);
    await evIn(ctx, `storePort.postMessage({ type: "canvas-cmd", canvas: ${JSON.stringify(K2)}, cmd: { kind: "move", id: "foreign-2", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(other)}, block: ${JSON.stringify(A)}, expect: null, to: { x: 6, y: 6 } } }), 1`);
    await sleep(400);
    R.check("a command for another canvas sent through this canvas's port is refused", (await ev(`store.state.canvases[${JSON.stringify(K2)}].rev`)) === revB0 && (await ev(`!store.state.doneOrder.includes("foreign-1") && !store.state.doneOrder.includes("foreign-2")`)), JSON.stringify(await ev("__processed")));
  }

  // 8v. Old ports are closed after the grace period: only the current one stays open.
  // Ports retired by the steps above keep the default grace of 5 s; these switches use 200 ms. Wait past both.
  await ev("(window.__portGrace = 200), 1");
  for (const c of [other, CID, other, CID]) { await ev(`openCanvas(${JSON.stringify(c)}), 1`); await frameCtx(`${PID}~${c}`); }
  await sleep(5600);
  const ports = await ev("__ports()");
  R.check("old ports are closed: only the current one is open", ports.length === 1 && ports[0].current && ports[0].key === KEY, JSON.stringify(ports));
  await ev("(window.__portGrace = undefined), 1");
  ctx = await frameCtx(KEY);

  // 8b. A canvas with a very long name: its id stays short and moves on it are accepted.
  const longId = await ev(`store.createCanvas(${JSON.stringify(PID)}, "${"Дуже довга назва канваса ".repeat(8)}")`);
  const KL = `${PID}~${longId}`;
  await ev(`store.placeOp({ id: "seed-long", op: "place", canvas: ${JSON.stringify(KL)}, block: ${JSON.stringify(B)} }), openCanvas(${JSON.stringify(longId)}), 1`);
  let ctxL = await frameCtx(KL);
  R.check(`a long canvas name gives a short id (${longId.length} characters)`, longId.length <= 42, longId);
  const revL0 = await ev(`store.state.canvases[${JSON.stringify(KL)}].rev`);
  await evIn(ctxL, `fit([${JSON.stringify(B)}]), 1`); await sleep(100);
  e2 = await dragStart(ctxL, B, 60, 60); await dragEnd(e2);
  await waitFor(ctxL, "!pending.size");
  R.check("a move on that canvas is accepted", (await ev(`store.state.canvases[${JSON.stringify(KL)}].rev`)) === revL0 + 1 && (await ev("__cmds.at(-1).id.length")) <= 120);
  await ev(`openCanvas(${JSON.stringify(CID)}), 1`); ctx = await frameCtx(KEY);

  // 8c. A fractional position (a project description may give "x": 1.5): a drag from it is accepted.
  await ev(`(() => { const c = store.state.canvases[${JSON.stringify(KEY)}]; c.placements[${JSON.stringify(C)}].manual = { x: 1.5, y: 0.25 }; c.rev++; store.write(store.state); return 1; })()`);
  await ev("location.reload(), 1"); await sleep(300); await instrument();
  ctx = await frameCtx(KEY);
  const revFr = await rev();
  await evIn(ctx, `fit([${JSON.stringify(C)}]), 1`); await sleep(100);
  e2 = await dragStart(ctx, C, 50, 30); await dragEnd(e2);
  await waitFor(ctx, "!pending.size");
  R.check("a drag from a fractional position is accepted (expect {x: 1.5, y: 0.25})", (await rev()) === revFr + 1 && eq(await ev("__cmds.at(-1).expect"), { x: 1.5, y: 0.25 }) && (await evIn(ctx, "document.getElementById('notice').hidden")), JSON.stringify({ rev: await rev(), revFr, expect: await ev("__cmds.at(-1) && __cmds.at(-1).expect") }));

  // 9. Pins stay as they were through all of this.
  await evIn(ctx, "addPin({ x: 11, y: 22 }), 1");
  e2 = await dragStart(ctx, B, 40, 40); await dragEnd(e2); await waitFor(ctx, "!pending.size");
  R.check("pins are untouched by moves", await evIn(ctx, "pins.some(p => p.x === 11 && p.y === 22)"));
  R.check("no exceptions", !P.exceptions.length, JSON.stringify(P.exceptions));
} catch (e) { R.error(e); }
finally { const ok = R.print(); chrome.kill(); process.exitCode = ok ? 0 : 1; }
