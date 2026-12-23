// Step 6 browser regressions: pins (pin.add, pin.note, pin.remove, pins.clear), reset,
// one-time import.legacy (including old KEYS.imported coordinate flag), and place/unplace
// strictly over canvas-cmd via MessagePort (no canvas-op from the canvas page).
//   node core/tools/cdp_pins_reset.mjs <projects out/index.html> <project id> <canvas id> <block A> <block B>
// e.g. … examples/projects/out/index.html content all c/C1 c/C2
import { resolve } from "node:path";
import { launch, connect, results, sleep } from "./cdp.mjs";

const [pageArg, PID, CID, A, B] = process.argv.slice(2);
const page = resolve(pageArg);
const KEY = `${PID}~${CID}`;
const R = results();
const { chrome, first } = await launch(0, "pins-reset");

try {
  const contexts = [];
  const gone = new Set();
  const P = await connect(first, m => {
    if (m.method === "Runtime.executionContextCreated") contexts.push(m.params.context);
    if (m.method === "Runtime.executionContextDestroyed") gone.add(m.params.executionContextId);
  });
  const { send, evIn, click, key } = P;
  const ev = e => evIn(null, e);
  await send("Page.enable");
  await send("Runtime.enable");

  const frameId = async () => ((await send("Page.getFrameTree")).result.frameTree.childFrames || [])[0]?.frame.id;
  const frameCtx = async canvasKey => {
    for (let i = 0; i < 200; i++) {
      const fid = await frameId();
      const ctx = contexts
        .filter(c => c.auxData && c.auxData.frameId === fid && c.auxData.isDefault && !gone.has(c.id))
        .at(-1)?.id;
      if (ctx) {
        try {
          if (await evIn(ctx, `!!window.__settled && CANVAS === ${JSON.stringify(canvasKey)} && !!confirmed`)) return ctx;
        } catch {}
      }
      await sleep(50);
    }
    throw new Error(`canvas ${canvasKey} did not load`);
  };
  const fr = () => ev("(() => { const q = document.getElementById('frame').getBoundingClientRect(); return { x: q.left, y: q.top }; })()");
  const clickIn = async (ctx, sel) => {
    const p = await evIn(
      ctx,
      `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const q = e.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`,
    );
    if (!p) throw new Error("not found: " + sel);
    const f = await fr();
    await click(f.x + p.x, f.y + p.y);
  };
  const mouse = (type, x, y, buttons = 1) =>
    send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  const dragBlock = async (ctx, id, dx, dy) => {
    const f = await fr();
    const h = await evIn(
      ctx,
      `(() => { const q = els[${JSON.stringify(id)}].querySelector('.bh').getBoundingClientRect(); return { x: q.left + 60, y: q.top + 14 }; })()`,
    );
    const sx = f.x + h.x;
    const sy = f.y + h.y;
    await mouse("mousePressed", sx, sy);
    for (let i = 1; i <= 5; i++) await mouse("mouseMoved", sx + (dx * i) / 5, sy + (dy * i) / 5);
    await mouse("mouseReleased", sx + dx, sy + dy, 0);
  };
  const waitFor = async (ctx, expr, ms = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evIn(ctx, expr)) return true;
      await sleep(50);
    }
    return false;
  };
  const storeCanvas = (k = KEY) => ev(`store.state.canvases[${JSON.stringify(k)}]`);
  const instrument = () => ev("window.__cmds = []; window.__processed = []; 1");

  await send("Page.navigate", { url: "file://" + page });
  await sleep(300);
  await ev("localStorage.clear(), window.__beforeReload = 1, location.reload(), 1");
  // Wait for the reloaded start page (the marker is gone) to have run its script (not a guessed time): under load 400 ms was not always enough.
  let shellReady = false;
  for (let i = 0; i < 300 && !shellReady; i++) { try { shellReady = await ev("window.__beforeReload === undefined && typeof openProject === 'function' && document.readyState === 'complete'"); } catch {} if (!shellReady) await sleep(50); }
  if (!shellReady) throw new Error("the start page did not load within 15 s");
  await ev(`openProject(${JSON.stringify(PID)}); openCanvas(${JSON.stringify(CID)}); 1`);
  await instrument();
  let ctx = await frameCtx(KEY);

  // 1. Pins via canvas-cmd: pin.add, pin.note, stale pin.note, pin.remove, pins.clear, stale pins.clear.
  const rev0 = (await storeCanvas()).rev;
  await clickIn(ctx, 'button[data-mode="pin"]');
  const f0 = await fr();
  // At fit zoom a fixed pixel offset can land on a neighbouring drag handle.
  // Hit-test the actual code lines after the first pin panel opens as well.
  const pinOnCode = async (id, count) => {
    const spot = await evIn(ctx, `(() => {
      const block = els[${JSON.stringify(id)}];
      for (const line of block.querySelectorAll(".ln")) {
        const r = line.getBoundingClientRect();
        const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
        if (document.elementFromPoint(x, y)?.closest(".ln") === line) return {x,y};
      }
      return null;
    })()`);
    if (!spot) throw new Error("no visible line for a pin in " + id);
    await click(f0.x + spot.x, f0.y + spot.y);
    if (!await waitFor(ctx, `!pending.size && pins.length === ${count}`)) {
      throw new Error("pin click on " + id + " sent " + await ev("__cmds.map(c => c.kind).join(', ')"));
    }
  };
  await pinOnCode(A, 1);
  await pinOnCode(B, 2);
  await clickIn(ctx, 'button[data-mode="pan"]');

  const cPins = await storeCanvas();
  const keyPinsVal = await evIn(ctx, "localStorage.getItem(KEY_PINS)");
  R.check(
    "pin.add goes through canvas-cmd into store (n=1,2), never writes KEY_PINS",
    cPins.pins.length === 2 &&
      cPins.pins[0].n === 1 &&
      cPins.pins[1].n === 2 &&
      cPins.rev === rev0 + 2 &&
      keyPinsVal === null,
    JSON.stringify({ pins: cPins.pins, rev: cPins.rev, rev0, keyPinsVal }),
  );

  // Edit P1's note via input + change; survives reload.
  const p1Id = cPins.pins[0].id;
  await evIn(
    ctx,
    `(() => { const inp = document.querySelector('#pinlist input[data-pin=${JSON.stringify(p1Id)}]'); inp.value = 'перевірити округлення'; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`,
  );
  await waitFor(ctx, `!pending.size && pins.find(p => p.id === ${JSON.stringify(p1Id)})?.note === 'перевірити округлення'`);
  await ev("location.reload(), 1");
  await sleep(300);
  await instrument();
  ctx = await frameCtx(KEY);
  R.check(
    "pin.note persists in store and survives reload",
    (await storeCanvas()).pins.find(p => p.id === p1Id)?.note === "перевірити округлення" &&
      (await evIn(ctx, `document.querySelector('#pinlist input[data-pin=${JSON.stringify(p1Id)}]')?.value`)) === "перевірити округлення",
  );

  // Stale pin.note is refused with a visible notice and keeps store's newer note.
  await ev(
    `store.command({ kind: "pin.note", id: "other-note-1", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(CID)}, pin: ${JSON.stringify(p1Id)}, expect: "перевірити округлення", note: "зміна агента" }, ${JSON.stringify(KEY)})`,
  );
  await evIn(
    ctx,
    `sendCommand({ kind: "pin.note", id: "stale-note-1", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(CID)}, pin: ${JSON.stringify(p1Id)}, expect: "перевірити округлення", note: "застаріла" }), 1`,
  );
  await waitFor(ctx, "!pending.size && !document.getElementById('notice').hidden");
  R.check(
    "stale pin.note is refused with notice and restores confirmed note",
    (await storeCanvas()).pins.find(p => p.id === p1Id)?.note === "зміна агента" &&
      (await evIn(ctx, `document.querySelector('#pinlist input[data-pin=${JSON.stringify(p1Id)}]')?.value`)) === "зміна агента",
  );
  await evIn(ctx, "document.getElementById('notice').hidden = true, 1");

  // Remove P1 by clicking its × button.
  await clickIn(ctx, `#pinlist button[data-del][data-pin="${p1Id}"]`);
  await waitFor(ctx, `!pending.size && pins.length === 1`);
  R.check(
    "pin.remove removes only the chosen pin",
    (await storeCanvas()).pins.length === 1 && !(await storeCanvas()).pins.some(p => p.id === p1Id),
  );

  // Stale pins.clear is refused and keeps remaining pin.
  const staleRev = (await storeCanvas()).rev;
  await ev(
    `store.command({ kind: "pin.add", id: "other-pin-1", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(CID)}, pin: { id: "agent-p1", x: 12, y: 34, note: "a" } }, ${JSON.stringify(KEY)})`,
  );
  await evIn(
    ctx,
    `sendCommand({ kind: "pins.clear", id: "stale-clear-1", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(CID)}, expectRev: ${staleRev} }), 1`,
  );
  await waitFor(ctx, "!pending.size && !document.getElementById('notice').hidden");
  R.check(
    "stale pins.clear is refused and preserves pins",
    (await storeCanvas()).pins.length === 2 && (await evIn(ctx, "pins.length")) === 2,
  );
  await evIn(ctx, "document.getElementById('notice').hidden = true, 1");

  // Clear pins via button.
  await clickIn(ctx, "#clearpins");
  await waitFor(ctx, "!pending.size && pins.length === 0");
  R.check("pins.clear clears all pins in store and UI", (await storeCanvas()).pins.length === 0);

  // 2. Reset via canvas-cmd: button visible in project mode, clears manual positions, keeps pins, refuses stale.
  R.check("reset button is visible on a project canvas", await evIn(ctx, "!document.getElementById('reset').hidden"));
  await evIn(ctx, "addPin({ x: 55, y: 66 }), 1");
  await waitFor(ctx, "!pending.size && pins.length === 1");
  await evIn(ctx, `fit([${JSON.stringify(A)}]), 1`);
  await sleep(100);
  await dragBlock(ctx, A, 140, 80);
  await waitFor(ctx, `!pending.size && !!manualOf(${JSON.stringify(A)})`);
  const manualBefore = (await storeCanvas()).placements[A].manual;

  // Stale reset is refused and keeps manual position.
  const staleResetRev = (await storeCanvas()).rev - 1;
  await evIn(
    ctx,
    `sendCommand({ kind: "reset", id: "stale-reset-1", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(CID)}, expectRev: ${staleResetRev} }), 1`,
  );
  await waitFor(ctx, "!pending.size && !document.getElementById('notice').hidden");
  R.check(
    "stale reset is refused and keeps manual position",
    JSON.stringify((await storeCanvas()).placements[A].manual) === JSON.stringify(manualBefore),
  );
  await evIn(ctx, "document.getElementById('notice').hidden = true, 1");

  // Real click on #reset resets all placements to automatic and keeps pins.
  await clickIn(ctx, "#reset");
  await waitFor(ctx, `!pending.size && manualOf(${JSON.stringify(A)}) === null`);
  const afterReset = await storeCanvas();
  R.check(
    "reset clears manual positions, keeps pins, and returns block to automatic layout",
    Object.values(afterReset.placements).every(p => p.manual === null) &&
      afterReset.pins.length === 1 &&
      (await evIn(ctx, `Math.round(pos[${JSON.stringify(A)}].x) === Math.round(AUTO[${JSON.stringify(A)}].x) && Math.round(pos[${JSON.stringify(A)}].y) === Math.round(AUTO[${JSON.stringify(A)}].y)`)),
    JSON.stringify({ placements: afterReset.placements, pins: afterReset.pins }),
  );
  await ev("location.reload(), 1");
  await sleep(300);
  await instrument();
  ctx = await frameCtx(KEY);
  R.check(
    "after reload, reset layout and pin stay confirmed",
    (await storeCanvas()).placements[A].manual === null && (await storeCanvas()).pins.length === 1,
  );

  // 3. Place & unplace go strictly over canvas-cmd (zero canvas-op) and restore remembered position after pan.
  await evIn(ctx, `fit([${JSON.stringify(B)}]), 1`);
  await sleep(100);
  await dragBlock(ctx, B, 90, 50);
  await waitFor(ctx, `!pending.size && !!manualOf(${JSON.stringify(B)})`);
  const posB = await evIn(ctx, `({ x: Math.round(pos[${JSON.stringify(B)}].x), y: Math.round(pos[${JSON.stringify(B)}].y) })`);
  await ev("window.__processed = []; 1");
  await clickIn(ctx, `[id="b-${B}"] .unplace`);
  await waitFor(ctx, `!pending.size && !placed.has(${JSON.stringify(B)})`);
  // Pan far away before re-placing so viewCentre != remembered position.
  await evIn(ctx, "view.x += 2500; view.y += 1800; applyView(); 1");
  await clickIn(ctx, "#blocksbtn");
  await clickIn(ctx, `#blocklist [data-place="${B}"]`);
  await waitFor(ctx, `!pending.size && placed.has(${JSON.stringify(B)})`);
  const posBAfter = await evIn(ctx, `({ x: Math.round(pos[${JSON.stringify(B)}].x), y: Math.round(pos[${JSON.stringify(B)}].y) })`);
  const procTypes = await ev("__processed.map(p => p.type)");
  R.check(
    "place & unplace use canvas-cmd only (no canvas-op) and restore remembered position after pan",
    procTypes.length >= 2 &&
      procTypes.every(t => t === "canvas-cmd") &&
      posBAfter.x === posB.x &&
      posBAfter.y === posB.y,
    JSON.stringify({ procTypes, posB, posBAfter }),
  );

  // 4. One-time import.legacy with snapshot.imported & old KEYS.imported coordinate flag.
  // 4a: Fresh canvas (imported: false, no KEYS.imported) imports both legacy KEY_LAYOUT and KEY_PINS once.
  const cid1 = await ev(`store.createCanvas(${JSON.stringify(PID)}, "Імпорт обидва")`);
  const K1 = `${PID}~${cid1}`;
  await ev(
    `store.command({ kind: "place", id: "seed-imp-1", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(cid1)}, block: ${JSON.stringify(A)}, to: null }, ${JSON.stringify(K1)})`,
  );
  const k1Prefix = `canvas-app:demo:canvas:${K1}`;
  await ev(
    `localStorage.setItem(${JSON.stringify(k1Prefix + ":layout:v1")}, JSON.stringify({ ${JSON.stringify(A)}: { x: 321, y: 654 } })); localStorage.setItem(${JSON.stringify(k1Prefix + ":pins:v1")}, JSON.stringify([{ n: 1, x: 77, y: 88, note: "old pin" }])); localStorage.removeItem(${JSON.stringify(k1Prefix + ":imported:v1")}); 1`,
  );
  await ev(`openCanvas(${JSON.stringify(cid1)}), 1`);
  let ctx1 = await frameCtx(K1);
  await waitFor(ctx1, "!pending.size && confirmed.imported === true");
  const s1 = await storeCanvas(K1);
  R.check(
    "import.legacy imports legacy positions and pins once when imported=false",
    s1.imported === true &&
      s1.placements[A].manual?.x === 321 &&
      s1.placements[A].manual?.y === 654 &&
      s1.pins.length === 1 &&
      s1.pins[0].note === "old pin",
    JSON.stringify(s1),
  );
  const revAfterImport = s1.rev;
  await ev("location.reload(), 1");
  await sleep(300);
  ctx1 = await frameCtx(K1);
  await sleep(300);
  R.check("after reload with imported=true, import.legacy is not sent again", (await storeCanvas(K1)).rev === revAfterImport);

  // 4b: Canvas with imported=false BUT old KEYS.imported=true imports ONLY pins (does NOT re-apply old positions).
  const cid2 = await ev(`store.createCanvas(${JSON.stringify(PID)}, "Імпорт лише піни")`);
  const K2 = `${PID}~${cid2}`;
  await ev(
    `store.command({ kind: "place", id: "seed-imp-2", project: ${JSON.stringify(PID)}, canvas: ${JSON.stringify(cid2)}, block: ${JSON.stringify(A)}, to: null }, ${JSON.stringify(K2)})`,
  );
  const k2Prefix = `canvas-app:demo:canvas:${K2}`;
  await ev(
    `localStorage.setItem(${JSON.stringify(k2Prefix + ":layout:v1")}, JSON.stringify({ ${JSON.stringify(A)}: { x: 999, y: 888 } })); localStorage.setItem(${JSON.stringify(k2Prefix + ":pins:v1")}, JSON.stringify([{ n: 1, x: 44, y: 55, note: "legacy pin only" }])); localStorage.setItem(${JSON.stringify(k2Prefix + ":imported:v1")}, "true"); 1`,
  );
  await ev(`openCanvas(${JSON.stringify(cid2)}), 1`);
  const ctx2 = await frameCtx(K2);
  await waitFor(ctx2, "!pending.size && confirmed.imported === true");
  const s2 = await storeCanvas(K2);
  R.check(
    "when old coordinate migration flag is set, import.legacy imports pins only and does not re-apply KEY_LAYOUT",
    s2.imported === true &&
      s2.placements[A].manual === null &&
      s2.pins.length === 1 &&
      s2.pins[0].note === "legacy pin only",
    JSON.stringify(s2),
  );

  R.check("no exceptions", !P.exceptions.length, JSON.stringify(P.exceptions));
} catch (e) {
  R.error(e);
} finally {
  const ok = R.print();
  chrome.kill();
  process.exitCode = ok ? 0 : 1;
}
