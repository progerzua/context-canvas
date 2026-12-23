// Dual-pane Independent Views regression in Chrome (CDP):
// Two live Canvas instances of ONE shared Canvas in the same DOM (no iframes), backed by real core/state.
//   node core/tools/cdp_dual_views.mjs <examples/dual-views/out/index.html>
import { resolve } from "node:path";
import { launch, connect, results, sleep } from "./cdp.mjs";

const page = resolve(process.argv[2] || "examples/dual-views/out/index.html");
const R = results();
const { chrome, first } = await launch(0, "dual-views", "1440,900");

try {
  const requests = [];
  const consoleErrors = [];
  const P = await connect(first, m => {
    if (m.method === "Network.requestWillBeSent") requests.push(m.params.request.url);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
      consoleErrors.push(m.params.args.map(a => a.value ?? a.description ?? "").join(" "));
    }
  });
  const { send, ev, click, key } = P;
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");

  const mouse = (type, x, y, buttons = 1) =>
    send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  const wheel = async (x, y, dy) => {
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: dy });
    await sleep(60);
  };
  const drag = async (x0, y0, x1, y1, steps = 6) => {
    await mouse("mousePressed", x0, y0);
    for (let i = 1; i <= steps; i++) {
      await mouse("mouseMoved", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
    }
    await mouse("mouseReleased", x1, y1, 0);
  };
  const nearView = (a, b) =>
    Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.s - b.s) < 1e-6;
  const viewA = () => ev("__dualDemo.getPaneA().getView()");
  const viewB = () => ev("__dualDemo.getPaneB().getView()");
  const waitReady = async () => {
    for (let i = 0; i < 120; i++) {
      try {
        const ok = await ev("(() => { const a = __dualDemo?.getPaneA(), b = __dualDemo?.getPaneB(); return Boolean(a && b && a.getSnapshot() && b.getSnapshot()); })()");
        if (ok) {
          await ev("Promise.all([__dualDemo.getPaneA().ready, __dualDemo.getPaneB().ready]).then(() => 1)");
          return;
        }
      } catch {}
      await sleep(50);
    }
    throw new Error("dual-views panes did not settle");
  };
  const blockPos = (paneSel, id) =>
    ev(`(() => { const e = document.querySelector(${JSON.stringify(`${paneSel} .block[data-block="${id}"]`)}); return e ? { x: parseInt(e.style.left, 10), y: parseInt(e.style.top, 10), hidden: e.hidden } : null; })()`);
  const blockHeaderCenter = (paneSel, id) =>
    ev(`(() => { const q = document.querySelector(${JSON.stringify(`${paneSel} .block[data-block="${id}"] .bh`)}).getBoundingClientRect(); return { x: q.left + Math.min(80, q.width / 2), y: q.top + q.height / 2 }; })()`);
  const emptySpotIn = paneSel =>
    ev(`(() => {
      const vp = document.querySelector(${JSON.stringify(paneSel)} + ' [data-role="viewport"]');
      const r = vp.getBoundingClientRect();
      for (let y = r.bottom - 20; y > r.top + 80; y -= 16) {
        for (let x = r.left + 16; x < r.right - 16; x += 16) {
          const el = document.elementFromPoint(x, y);
          if (el === vp) return { x: Math.round(x), y: Math.round(y) };
        }
      }
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.7) };
    })()`);
  const wiresCount = paneSel => ev(`document.querySelectorAll(${JSON.stringify(paneSel)} + ' [data-role="wires"] path.wire').length`);

  await send("Page.navigate", { url: "file://" + page });
  await sleep(200);
  await ev("localStorage.clear(); location.reload(); 1");
  await sleep(300);
  await waitReady();

  const kbdProbe = () => ev(`(() => {
    const pan = document.querySelector('#pane-a [data-mode="pan"]');
    return { count: document.querySelectorAll("kbd").length, pan: pan ? pan.innerHTML : "" };
  })()`);
  const kbdBefore = await kbdProbe();
  await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const kbdAfter = await kbdProbe();
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(150);
  R.check(
    "window resize keeps every toolbar kbd",
    kbdBefore.count === 14 && kbdAfter.count === kbdBefore.count && kbdAfter.pan.includes("<kbd"),
    JSON.stringify({ kbdBefore, kbdAfter }),
  );
  await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const chromeAt900 = await ev(`(() => {
    const shown = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const s = getComputedStyle(el);
      return s.display !== "none" && s.visibility !== "hidden";
    };
    return {
      title: shown('#pane-a [data-role="title"]'),
      reset: shown('#pane-a [data-role="reset"]'),
      exportBtn: shown('#pane-a [data-role="export"]'),
      kbd: shown('#pane-a [data-mode="pan"] kbd'),
      compact: shown('#pane-a [data-role="mode-compact"]'),
    };
  })()`);
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(150);
  R.check(
    "a 900px window keeps dual-views chrome outside the tiling host",
    chromeAt900.title && chromeAt900.reset && chromeAt900.exportBtn && chromeAt900.kbd && !chromeAt900.compact,
    JSON.stringify(chromeAt900),
  );
  const fitInset = await ev(`(() => {
    const root = document.getElementById("pane-a");
    const vp = root.querySelector('[data-role="viewport"]');
    const tb = root.querySelector('[data-role="toolbar"]');
    let bounds = null;
    for (const e of root.querySelectorAll(".block")) {
      if (e.hidden) continue;
      const x = parseFloat(e.style.left), y = parseFloat(e.style.top);
      const r = { x0: x, y0: y, x1: x + e.offsetWidth, y1: y + e.offsetHeight };
      bounds = bounds ? {
        x0: Math.min(bounds.x0, r.x0), y0: Math.min(bounds.y0, r.y0),
        x1: Math.max(bounds.x1, r.x1), y1: Math.max(bounds.y1, r.y1),
      } : r;
    }
    const vr = vp.getBoundingClientRect();
    const area = (pad, top) => ({ x0: pad, y0: top, x1: vr.width - pad, y1: vr.height - pad });
    const pageFit = __canvasFrontend.fitToBounds(bounds, area(28, tb.offsetHeight + 56));
    const tileFit = __canvasFrontend.fitToBounds(bounds, area(10, tb.offsetHeight + 8));
    __dualDemo.getPaneA().fit();
    const actual = __dualDemo.getPaneA().getView();
    const dist = (a, b) => !a || !b ? 1e9 : Math.abs(a.s - b.s) * 1000 + Math.abs(a.y - b.y) + Math.abs(a.x - b.x);
    const box = root.getBoundingClientRect();
    root.style.width = Math.round(box.width * 0.72) + "px";
    return { pageDist: dist(actual, pageFit), tileDist: dist(actual, tileFit), actual, pageFit, tileFit };
  })()`);
  await sleep(180);
  const afterResize = await viewA();
  await ev(`document.getElementById("pane-a").style.width = ""; 1`);
  await sleep(120);
  R.check(
    "dual-views fit uses the page inset and does not refit just because the box changed",
    fitInset.pageDist + 0.5 < fitInset.tileDist && nearView(afterResize, fitInset.actual),
    JSON.stringify(fitInset),
  );

  // 1. Offline, zero iframes, zero duplicate IDs, two panes with different sizes & positions and same block IDs.
  R.check(
    "loads offline with zero network requests",
    requests.every(u => u.startsWith("file:") || u.startsWith("data:")),
    JSON.stringify(requests.filter(u => !/^(file|data):/.test(u))),
  );
  const layoutInfo = await ev(`(() => {
    const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
    const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
    const ra = document.getElementById('pane-a').getBoundingClientRect();
    const rb = document.getElementById('pane-b').getBoundingClientRect();
    const ba = [...document.querySelectorAll('#pane-a .block:not([hidden])')].map(e => e.dataset.block).sort();
    const bb = [...document.querySelectorAll('#pane-b .block:not([hidden])')].map(e => e.dataset.block).sort();
    return { iframes: document.querySelectorAll('iframe').length, dupIds, ra: { l: Math.round(ra.left), t: Math.round(ra.top), w: Math.round(ra.width), h: Math.round(ra.height) }, rb: { l: Math.round(rb.left), t: Math.round(rb.top), w: Math.round(rb.width), h: Math.round(rb.height) }, ba, bb };
  })()`);
  R.check(
    "two panes in one DOM (no iframes), zero duplicate IDs, same block IDs, different sizes and positions",
    layoutInfo.iframes === 0 &&
      layoutInfo.dupIds.length === 0 &&
      JSON.stringify(layoutInfo.ba) === JSON.stringify(layoutInfo.bb) &&
      layoutInfo.ba.length >= 4 &&
      layoutInfo.ra.w !== layoutInfo.rb.w &&
      layoutInfo.rb.l > layoutInfo.ra.w &&
      layoutInfo.rb.t > 0,
    JSON.stringify(layoutInfo),
  );

  // 2. Real wheel zoom in right pane B: preserves exact world point under cursor in offset container; A unchanged.
  const vA0 = await viewA();
  const vB0 = await viewB();
  R.check("left (explanation) and right (code) panes start with distinct cameras", !nearView(vA0, vB0), JSON.stringify({ vA0, vB0 }));

  const spotB = await emptySpotIn("#pane-b");
  const worldBefore = await ev(`(() => {
    const vp = document.querySelector('#pane-b [data-role="viewport"]').getBoundingClientRect();
    const v = __dualDemo.getPaneB().getView();
    return { x: (${spotB.x} - vp.left - v.x) / v.s, y: (${spotB.y} - vp.top - v.y) / v.s };
  })()`);
  await wheel(spotB.x, spotB.y, -300);
  const vB1 = await viewB();
  const worldAfter = await ev(`(() => {
    const vp = document.querySelector('#pane-b [data-role="viewport"]').getBoundingClientRect();
    const v = __dualDemo.getPaneB().getView();
    return { x: (${spotB.x} - vp.left - v.x) / v.s, y: (${spotB.y} - vp.top - v.y) / v.s };
  })()`);
  const vA1 = await viewA();
  R.check(
    "wheel zoom in offset right pane B holds world point under cursor and does not move A",
    vB1.s > vB0.s &&
      Math.abs(worldAfter.x - worldBefore.x) < 1e-6 &&
      Math.abs(worldAfter.y - worldBefore.y) < 1e-6 &&
      nearView(vA1, vA0),
    JSON.stringify({ vB0, vB1, worldBefore, worldAfter, vA0, vA1 }),
  );

  // 3. Real pan drag in B does not move A.
  const spotB2 = await emptySpotIn("#pane-b");
  await drag(spotB2.x, spotB2.y, spotB2.x + 110, spotB2.y + 55);
  const vB2 = await viewB();
  const vA2 = await viewA();
  R.check(
    "real drag pan in B moves B and leaves A unchanged",
    Math.abs(vB2.x - vB1.x - 110) <= 2 && Math.abs(vB2.y - vB1.y - 55) <= 2 && nearView(vA2, vA0),
    JSON.stringify({ dx: vB2.x - vB1.x, dy: vB2.y - vB1.y, vA0, vA2 }),
  );

  // 4. Real click on arrow/ref chip in B + Backspace in B does not move A.
  await ev("__dualDemo.getPaneB().focus('money/E1', { instant: true, remember: false, flash: false }); 1");
  await sleep(60);
  const vBPreArrow = await viewB();
  const chipB = await ev(`(() => { const q = document.querySelector('#pane-b .block[data-block="money/E1"] .ref[data-ref="money/C1:8-9"]').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await click(chipB.x, chipB.y);
  const menuCheck = await ev(`(() => {
    const mB = document.querySelector('#pane-b [data-role="arrowmenu"]');
    const mA = document.querySelector('#pane-a [data-role="arrowmenu"]');
    const rB = document.getElementById('pane-b').getBoundingClientRect();
    const rm = mB.getBoundingClientRect();
    return {
      openB: mB.classList.contains('open'),
      openA: mA.classList.contains('open'),
      insideB: rm.left >= rB.left && rm.right <= rB.right + 1 && rm.top >= rB.top && rm.bottom <= rB.bottom + 1,
    };
  })()`);
  R.check("arrow menu opens inside B bounds only, never in A", menuCheck.openB && !menuCheck.openA && menuCheck.insideB, JSON.stringify(menuCheck));
  const goCodeBtnB = await ev(`(() => { const b = document.querySelector('#pane-b [data-role="arrowmenu"] button[data-go="code"]'); const q = b.getBoundingClientRect(); return { x: q.left + 20, y: q.top + q.height / 2 }; })()`);
  await click(goCodeBtnB.x, goCodeBtnB.y);
  for (let i = 0; i < 60; i++) {
    if (await ev(`document.querySelector('#pane-b .block[data-block="money/C1"] [data-line="8"]').classList.contains('flash')`)) break;
    await sleep(40);
  }
  const arrowLandB = await ev(`({
    flashB: document.querySelector('#pane-b .block[data-block="money/C1"] [data-line="8"]').classList.contains('flash'),
    flashA: document.querySelector('#pane-a .block[data-block="money/C1"] [data-line="8"]').classList.contains('flash'),
    backB: !document.querySelector('#pane-b [data-role="back"]').hidden,
    backA: !document.querySelector('#pane-a [data-role="back"]').hidden,
  })`);
  R.check(
    "following an arrow in B flashes lines & enables Back in B only; A stays untouched",
    arrowLandB.flashB && !arrowLandB.flashA && arrowLandB.backB && !arrowLandB.backA && nearView(await viewA(), vA0),
    JSON.stringify(arrowLandB),
  );
  await key("Backspace");
  await sleep(750);
  const vBBack = await viewB();
  R.check(
    "Backspace returns B to where it came from without moving A",
    nearView(vBBack, vBPreArrow) && nearView(await viewA(), vA0),
    JSON.stringify({ vBBack, vBPreArrow }),
  );

  // 5. Target UX: click link in Left explanation -> "В іншій панелі" glides Right pane to code lines; Left stays put.
  await ev("__dualDemo.getPaneA().focus('money/E1', { instant: true, remember: false, flash: false }); 1");
  await ev(`document.querySelectorAll('#pane-b .flash').forEach(e => e.classList.remove('flash')); 1`);
  await sleep(60);
  const vALeft = await viewA();
  const chipA = await ev(`(() => { const q = document.querySelector('#pane-a .block[data-block="money/E1"] .ref[data-ref="money/C1:8-9"]').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await click(chipA.x, chipA.y);
  const otherBtnA = await ev(`(() => { const b = document.querySelector('#pane-a [data-role="arrowmenu"] button[data-pane="code"]'); const q = b.getBoundingClientRect(); return { x: q.left + 20, y: q.top + q.height / 2 }; })()`);
  await click(otherBtnA.x, otherBtnA.y);
  for (let i = 0; i < 60; i++) {
    if (await ev(`document.querySelector('#pane-b .block[data-block="money/C1"] [data-line="8"]').classList.contains('flash')`)) break;
    await sleep(40);
  }
  await sleep(150);
  const crossCheck = await ev(`(() => {
    const ln = document.querySelector('#pane-b .block[data-block="money/C1"] [data-line="8"]').getBoundingClientRect();
    const rb = document.getElementById('pane-b').getBoundingClientRect();
    return { inB: ln.top > rb.top + 40 && ln.bottom < rb.bottom - 10, backB: !document.querySelector('#pane-b [data-role="back"]').hidden };
  })()`);
  R.check(
    "left explanation link opens target code lines in right pane B while left pane A stays put",
    crossCheck.inB && crossCheck.backB && nearView(await viewA(), vALeft),
    JSON.stringify(crossCheck),
  );

  // 6. Active-pane hotkeys & pin note input protection + shared pins & note sync across panes.
  const bSpot = await emptySpotIn("#pane-b");
  await click(bSpot.x, bSpot.y); // focus B
  await key("KeyP");
  const modeCheck = await ev(`({ aPin: document.getElementById('pane-a').classList.contains('mode-pin'), bPin: document.getElementById('pane-b').classList.contains('mode-pin') })`);
  R.check("hotkey P activates pin mode ONLY in active pane B", !modeCheck.aPin && modeCheck.bPin, JSON.stringify(modeCheck));

  // Pick a visible viewport spot AFTER pinpanel & banner appear in mode-pin.
  const pinSpot = await emptySpotIn("#pane-b");
  const revBeforePin = await ev("__dualDemo.store.getSnapshot('shop', 'overview').rev");
  await click(pinSpot.x, pinSpot.y);
  await sleep(100);
  const pinsSync = await ev(`({
    rev: __dualDemo.store.getSnapshot('shop', 'overview').rev,
    aCount: document.querySelectorAll('#pane-a [data-role="pins"] .pin').length,
    bCount: document.querySelectorAll('#pane-b [data-role="pins"] .pin').length,
  })`);
  R.check(
    "pin added in B syncs to A immediately without reload",
    pinsSync.rev === revBeforePin + 1 && pinsSync.aCount === 1 && pinsSync.bCount === 1,
    JSON.stringify(pinsSync),
  );

  // Type hotkey characters ("cfp") inside B's pin note input: hotkeys must NOT fire; note must sync to A.
  await ev(`document.querySelector('#pane-b [data-role="pinlist"] input').focus(); 1`);
  await send("Input.insertText", { text: "cfp ok" });
  await ev(`(() => { const i = document.querySelector('#pane-b [data-role="pinlist"] input'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  await key("KeyC"); // typing while focused in input must not toggle copy mode
  await sleep(100);
  const noteCheck = await ev(`({
    aNote: document.querySelector('#pane-a [data-role="pinlist"] input')?.value,
    bNote: document.querySelector('#pane-b [data-role="pinlist"] input')?.value,
    bCopy: document.getElementById('pane-b').classList.contains('mode-copy'),
    aCopy: document.getElementById('pane-a').classList.contains('mode-copy'),
  })`);
  R.check(
    "typing in pin note input is protected from hotkeys and syncs note to A",
    noteCheck.aNote === "cfp ok" && noteCheck.bNote === "cfp ok" && !noteCheck.bCopy && !noteCheck.aCopy,
    JSON.stringify(noteCheck),
  );
  // Exit pin mode in B
  await ev("document.getElementById('pane-b').focus(); 1");
  await key("Escape");
  R.check("Escape exits pin mode in B", await ev("!document.getElementById('pane-b').classList.contains('mode-pin')"));

  // 7. Independent per-pane theme.
  await ev("__dualDemo.getPaneA().setTheme('light'); __dualDemo.getPaneB().setTheme('dark'); 1");
  const themes = await ev(`({
    bgA: getComputedStyle(document.querySelector('#pane-a [data-role="viewport"]')).backgroundColor,
    bgB: getComputedStyle(document.querySelector('#pane-b [data-role="viewport"]')).backgroundColor,
  })`);
  R.check("per-pane theme isolates dark B from light A", themes.bgA !== themes.bgB, JSON.stringify(themes));
  await ev("__dualDemo.getPaneB().setTheme('light'); 1");

  // 8. Resizing ONLY B (without resizing window or A) updates B's measurements & cursor zoom accuracy.
  const winBefore = await ev("({ w: innerWidth, h: innerHeight })");
  const rectABefore = await ev("(() => { const r = document.getElementById('pane-a').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()");
  const vABeforeResize = await viewA();
  await ev("__dualDemo.getPaneB().fit(); 1");
  const fitBWide = await viewB();
  await ev("(() => { const b = document.getElementById('pane-b'); b.style.flex = 'none'; b.style.width = '420px'; b.style.height = '480px'; return 1; })()");
  await sleep(120);
  await ev("__dualDemo.getPaneB().fit(); 1");
  const fitBNarrow = await viewB();
  const rectAAfter = await ev("(() => { const r = document.getElementById('pane-a').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()");
  const rectBAfter = await ev("(() => { const r = document.getElementById('pane-b').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()");
  const winAfter = await ev("({ w: innerWidth, h: innerHeight })");
  const spotBResized = await emptySpotIn("#pane-b");
  const wResizedBefore = await ev(`(() => { const vp = document.querySelector('#pane-b [data-role="viewport"]').getBoundingClientRect(); const v = __dualDemo.getPaneB().getView(); return { x: (${spotBResized.x} - vp.left - v.x) / v.s, y: (${spotBResized.y} - vp.top - v.y) / v.s }; })()`);
  await wheel(spotBResized.x, spotBResized.y, -240);
  const wResizedAfter = await ev(`(() => { const vp = document.querySelector('#pane-b [data-role="viewport"]').getBoundingClientRect(); const v = __dualDemo.getPaneB().getView(); return { x: (${spotBResized.x} - vp.left - v.x) / v.s, y: (${spotBResized.y} - vp.top - v.y) / v.s }; })()`);
  R.check(
    "resizing ONLY B updates B measurements & fit without changing window or A",
    winBefore.w === winAfter.w &&
      winBefore.h === winAfter.h &&
      JSON.stringify(rectABefore) === JSON.stringify(rectAAfter) &&
      nearView(await viewA(), vABeforeResize) &&
      rectBAfter.w === 420 &&
      rectBAfter.h === 480 &&
      Math.abs(fitBNarrow.s - fitBWide.s) > 0.02 &&
      Math.abs(wResizedAfter.x - wResizedBefore.x) < 1e-6 &&
      Math.abs(wResizedAfter.y - wResizedBefore.y) < 1e-6,
    JSON.stringify({ rectBAfter, fitBWide, fitBNarrow }),
  );
  // Restore B flex sizing for subsequent drags
  await ev("(() => { const b = document.getElementById('pane-b'); b.style.flex = '1'; b.style.width = ''; b.style.height = '100%'; return 1; })()");
  await sleep(100);

  // 9. Shared move via real drag in A: applied ONCE in real core/state, both A and B update without reload.
  await ev("__dualDemo.getPaneA().focus('money/C1', { instant: true, remember: false, flash: false }); 1");
  await sleep(60);
  const countBeforeMove = await ev("__dualDemo.dispatched.length");
  const revBeforeMove = await ev("__dualDemo.store.getSnapshot('shop', 'overview').rev");
  const posC1Before = await blockPos("#pane-a", "money/C1");
  const hdrA = await blockHeaderCenter("#pane-a", "money/C1");
  await drag(hdrA.x, hdrA.y, hdrA.x + 120, hdrA.y + 70);
  await sleep(100);
  const moveAfter = await ev(`({
    cmds: __dualDemo.dispatched.slice(${countBeforeMove}).map(x => x.cmd.kind),
    rev: __dualDemo.store.getSnapshot('shop', 'overview').rev,
    manual: __dualDemo.store.getSnapshot('shop', 'overview').placements['money/C1'].manual,
  })`);
  const posC1A = await blockPos("#pane-a", "money/C1");
  const posC1B = await blockPos("#pane-b", "money/C1");
  R.check(
    "shared move sends exactly one move command and updates both A and B without reload",
    JSON.stringify(moveAfter.cmds) === '["move"]' &&
      moveAfter.rev === revBeforeMove + 1 &&
      posC1A.x === moveAfter.manual.x &&
      posC1A.y === moveAfter.manual.y &&
      posC1B.x === moveAfter.manual.x &&
      posC1B.y === moveAfter.manual.y &&
      (posC1A.x !== posC1Before.x || posC1A.y !== posC1Before.y),
    JSON.stringify({ moveAfter, posC1A, posC1B, posC1Before }),
  );

  // 10. Unplace & Place + Arrow updates + Other canvas (investigate) & Project block preserved.
  await ev("__dualDemo.getPaneA().focus('money/C1', { instant: true, remember: false, flash: false }); 1");
  await sleep(60);
  const wiresBeforeA = await wiresCount("#pane-a");
  const wiresBeforeB = await wiresCount("#pane-b");
  const unplaceBtnA = await ev(`(() => { const q = document.querySelector('#pane-a .block[data-block="money/C1"] .unplace').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await click(unplaceBtnA.x, unplaceBtnA.y);
  await sleep(100);
  const unplacedState = await ev(`({
    hiddenA: document.querySelector('#pane-a .block[data-block="money/C1"]').hidden,
    hiddenB: document.querySelector('#pane-b .block[data-block="money/C1"]').hidden,
    addBtnA: Boolean(document.querySelector('#pane-a .block[data-block="money/E1"] .addtarget[data-block="money/C1"]')),
    addBtnB: Boolean(document.querySelector('#pane-b .block[data-block="money/E1"] .addtarget[data-block="money/C1"]')),
    wiresA: document.querySelectorAll('#pane-a [data-role="wires"] path.wire').length,
    wiresB: document.querySelectorAll('#pane-b [data-role="wires"] path.wire').length,
    inProject: DEMO_DATA.blocks.some(b => b.id === 'money/C1'),
    onInvestigate: Boolean(__dualDemo.store.getSnapshot('shop', 'investigate').placements['money/C1']),
  })`);
  R.check(
    "unplace removes block and arrows from BOTH views of overview while keeping block in Project and on investigate canvas",
    unplacedState.hiddenA &&
      unplacedState.hiddenB &&
      unplacedState.addBtnA &&
      unplacedState.addBtnB &&
      unplacedState.wiresA < wiresBeforeA &&
      unplacedState.wiresB < wiresBeforeB &&
      unplacedState.inProject &&
      unplacedState.onInvestigate,
    JSON.stringify(unplacedState),
  );

  // Re-place money/C1 from B's "+ на полотно" button -> returns at remembered position with arrows in BOTH panes.
  await ev("__dualDemo.getPaneB().focus('money/E1', { instant: true, remember: false, flash: false }); 1");
  await sleep(60);
  const addBtnB = await ev(`(() => { const q = document.querySelector('#pane-b .block[data-block="money/E1"] .addtarget[data-block="money/C1"]').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await click(addBtnB.x, addBtnB.y);
  await sleep(100);
  const replacedA = await blockPos("#pane-a", "money/C1");
  const replacedB = await blockPos("#pane-b", "money/C1");
  R.check(
    "re-placing money/C1 in B restores block, remembered position, and arrows in BOTH panes",
    !replacedA.hidden &&
      !replacedB.hidden &&
      replacedA.x === posC1A.x &&
      replacedA.y === posC1A.y &&
      replacedB.x === posC1A.x &&
      replacedB.y === posC1A.y &&
      (await wiresCount("#pane-a")) === wiresBeforeA &&
      (await wiresCount("#pane-b")) === wiresBeforeB,
    JSON.stringify({ replacedA, replacedB, expected: posC1A }),
  );

  // 11. Reset in A clears manual positions in BOTH panes, keeps pins, fits ONLY initiator A (even when subscribe already applied rev), and leaves B's camera untouched.
  const vABeforeReset = await viewA();
  const vBBeforeReset = await viewB();
  const resetBtnA = await ev(`(() => { const q = document.querySelector('#pane-a [data-role="reset"]').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await click(resetBtnA.x, resetBtnA.y);
  await sleep(100);
  const resetCheck = await ev(`({
    allNull: Object.values(__dualDemo.store.getSnapshot('shop', 'overview').placements).every(p => p.manual === null),
    pins: __dualDemo.store.getSnapshot('shop', 'overview').pins.length,
    posA: { x: parseInt(document.querySelector('#pane-a .block[data-block="money/C1"]').style.left, 10), y: parseInt(document.querySelector('#pane-a .block[data-block="money/C1"]').style.top, 10) },
    posB: { x: parseInt(document.querySelector('#pane-b .block[data-block="money/C1"]').style.left, 10), y: parseInt(document.querySelector('#pane-b .block[data-block="money/C1"]').style.top, 10) },
  })`);
  const vAAfterReset = await viewA();
  const vBAfterReset = await viewB();
  R.check(
    "reset clears manual positions in both panes, keeps pins, fits initiator A, and does not hijack B's camera",
    resetCheck.allNull &&
      resetCheck.pins === 1 &&
      resetCheck.posA.x === resetCheck.posB.x &&
      resetCheck.posA.y === resetCheck.posB.y &&
      !nearView(vAAfterReset, vABeforeReset) &&
      nearView(vBAfterReset, vBBeforeReset),
    JSON.stringify({ resetCheck, vABeforeReset, vAAfterReset, vBBeforeReset, vBAfterReset }),
  );

  // 12. External command dispatched through the store updates BOTH panes without reload.
  await ev(`__dualDemo.externalDispatch({ kind: "move", id: "ext-move-1", project: "shop", canvas: "overview", block: "money/C1", expect: null, to: { x: 240, y: 580 } })`);
  await ev(`__dualDemo.externalDispatch({ kind: "pin.add", id: "ext-pin-1", project: "shop", canvas: "overview", pin: { id: "ext-p1", x: 300, y: 600, note: "від агента" } })`);
  await sleep(80);
  const extCheck = await ev(`({
    aPos: { x: parseInt(document.querySelector('#pane-a .block[data-block="money/C1"]').style.left, 10), y: parseInt(document.querySelector('#pane-a .block[data-block="money/C1"]').style.top, 10) },
    bPos: { x: parseInt(document.querySelector('#pane-b .block[data-block="money/C1"]').style.left, 10), y: parseInt(document.querySelector('#pane-b .block[data-block="money/C1"]').style.top, 10) },
    aPins: document.querySelectorAll('#pane-a [data-role="pins"] .pin').length,
    bPins: document.querySelectorAll('#pane-b [data-role="pins"] .pin').length,
  })`);
  R.check(
    "external commands through the store port update both panes immediately",
    extCheck.aPos.x === 240 &&
      extCheck.aPos.y === 580 &&
      extCheck.bPos.x === 240 &&
      extCheck.bPos.y === 580 &&
      extCheck.aPins === 2 &&
      extCheck.bPins === 2,
    JSON.stringify(extCheck),
  );

  // 13. Close B mid-animation: zero errors, A stays responsive.
  await ev("__dualDemo.getPaneB().focus('N1', { remember: true, flash: true }); __dualDemo.closePaneB(); 1");
  await sleep(800); // wait past both animation (650ms) and onLand flash timer (600ms)
  const subsAfterClose = await ev("__dualDemo.subscriberCount()");
  R.check("closing B during animation unsubscribes B cleanly with zero exceptions", subsAfterClose === 2 && !P.exceptions.length && !consoleErrors.length, JSON.stringify({ subsAfterClose, exceptions: P.exceptions, consoleErrors }));

  // 14. Close B immediately after sending an in-flight command: store finishes it, A updates, B late result causes no error, reopening B shows new state.
  await ev("__dualDemo.openPaneB(); 1");
  await waitReady();
  await ev("__dualDemo.getPaneB().focus('money/C1', { instant: true, remember: false, flash: false }); 1");
  await sleep(60);
  const revBeforeInflight = await ev("__dualDemo.store.getSnapshot('shop', 'overview').rev");
  await ev("__dualDemo.setDelayMs(250); 1");
  const hdrB = await blockHeaderCenter("#pane-b", "money/C1");
  await drag(hdrB.x, hdrB.y, hdrB.x + 95, hdrB.y + 45);
  await ev("__dualDemo.closePaneB(); 1"); // dispose initiator BEFORE store runs the delayed command
  await sleep(450);
  await ev("__dualDemo.setDelayMs(0); 1");
  const inflightAfter = await ev(`({
    rev: __dualDemo.store.getSnapshot('shop', 'overview').rev,
    manual: __dualDemo.store.getSnapshot('shop', 'overview').placements['money/C1'].manual,
    posA: { x: parseInt(document.querySelector('#pane-a .block[data-block="money/C1"]').style.left, 10), y: parseInt(document.querySelector('#pane-a .block[data-block="money/C1"]').style.top, 10) },
  })`);
  R.check(
    "command already sent by B completes after B is disposed and updates A without reload",
    inflightAfter.rev === revBeforeInflight + 1 &&
      inflightAfter.posA.x === inflightAfter.manual.x &&
      inflightAfter.posA.y === inflightAfter.manual.y &&
      (inflightAfter.manual.x !== 240 || inflightAfter.manual.y !== 580),
    JSON.stringify(inflightAfter),
  );
  await ev("__dualDemo.openPaneB(); 1");
  await waitReady();
  const reopenedBPos = await blockPos("#pane-b", "money/C1");
  R.check(
    "reopening B shows the position committed while B was closed",
    reopenedBPos.x === inflightAfter.manual.x && reopenedBPos.y === inflightAfter.manual.y,
    JSON.stringify({ reopenedBPos, manual: inflightAfter.manual }),
  );

  // 15. Repeated mount/dispose cycles + double dispose do NOT leak subscriptions or multiply gesture reactions.
  const baseSubs = await ev("__dualDemo.subscriberCount()");
  let cycleClean = true;
  for (let i = 0; i < 4; i++) {
    const b = await ev("(() => { const p = __dualDemo.getPaneB(); p.dispose(); p.dispose(); __dualDemo.closePaneB(); return __dualDemo.subscriberCount(); })()");
    if (b !== baseSubs - 1) cycleClean = false;
    await ev("__dualDemo.openPaneB(); 1");
    await waitReady();
    const after = await ev("__dualDemo.subscriberCount()");
    if (after !== baseSubs) cycleClean = false;
  }
  R.check("repeated mount/dispose (including double dispose) never leaks store subscriptions", cycleClean, `baseSubs=${baseSubs}`);

  await ev("__dualDemo.getPaneB().focus('money/C1', { instant: true, remember: false, flash: false }); 1");
  await sleep(60);
  const countBeforeSingle = await ev("__dualDemo.dispatched.length");
  const hdrB2 = await blockHeaderCenter("#pane-b", "money/C1");
  await drag(hdrB2.x, hdrB2.y, hdrB2.x - 60, hdrB2.y + 40);
  await sleep(100);
  const afterCyclesCmds = await ev(`__dualDemo.dispatched.slice(${countBeforeSingle}).map(x => x.cmd.kind)`);
  R.check(
    "after 4 mount/dispose cycles, one drag still emits exactly one move command",
    JSON.stringify(afterCyclesCmds) === '["move"]',
    JSON.stringify(afterCyclesCmds),
  );

  // 16. Dispose B DURING pin note 180ms debounce: typed text is flushed to the store and never lost.
  const flushedText = await ev(`(() => {
    const inp = document.querySelector('#pane-b [data-role="pinlist"] input');
    inp.value = 'нотатка під час debounce';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    // Close B immediately (well before the 180ms debounce timer fires) — no change/blur dispatched.
    __dualDemo.closePaneB();
    return 1;
  })()`);
  await sleep(250);
  const noteFlushCheck = await ev(`({
    storeNote: __dualDemo.store.getSnapshot('shop', 'overview').pins[0]?.note,
    aInputNote: document.querySelector('#pane-a [data-role="pinlist"] input')?.value,
  })`);
  R.check(
    "dispose during pin note debounce flushes entered text without loss and updates A",
    flushedText === 1 &&
      noteFlushCheck.storeNote === "нотатка під час debounce" &&
      noteFlushCheck.aInputNote === "нотатка під час debounce",
    JSON.stringify(noteFlushCheck),
  );
  await ev("__dualDemo.openPaneB(); 1");
  await waitReady();
  R.check(
    "reopening B shows the debounced note flushed on dispose",
    (await ev(`document.querySelector('#pane-b [data-role="pinlist"] input')?.value`)) === "нотатка під час debounce",
  );

  // 17. Dispose BEFORE port.ready resolves + stale rev protection between subscribe and ready.
  const earlyDisposeCheck = await ev(`(async () => {
    const F = window.__canvasFrontend;
    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;left:0;top:0;width:400px;height:300px;';
    document.body.appendChild(host);
    let resolveReady;
    const subs = new Set();
    let cur = null;
    const delayedPort = {
      projectId: 'shop',
      canvasId: 'overview',
      getSnapshot: () => cur,
      ready: new Promise(r => { resolveReady = r; }),
      subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
      send: cmd => Promise.resolve({ result: { ok: false, kind: cmd.kind, id: cmd.id, reason: 'bad-command', message: 'stub' }, snapshot: cur }),
    };
    const inst = F.mountCanvas(host, { data: DEMO_DATA, paneId: 'early-dispose', port: delayedPort });
    const subsBefore = subs.size;
    inst.dispose();
    const subsAfter = subs.size;
    // Resolve ready AFTER dispose and also push a snapshot — must stay clean and silent.
    cur = { rev: 5, placements: { 'money/C1': { manual: { x: 10, y: 20 } } }, pins: [], imported: true };
    resolveReady(cur);
    for (const fn of [...subs]) fn(cur);
    await inst.ready;
    const htmlAfter = host.innerHTML;
    host.remove();

    // Also test a live pane receiving rev 7 via subscribe BEFORE ready resolves with stale rev 3: rev 7 must win.
    const host2 = document.createElement('div');
    host2.style.cssText = 'position:absolute;left:0;top:0;width:400px;height:300px;';
    document.body.appendChild(host2);
    let resolveReady2;
    const subs2 = new Set();
    let cur2 = null;
    const racePort = {
      projectId: 'shop',
      canvasId: 'overview',
      getSnapshot: () => cur2,
      ready: new Promise(r => { resolveReady2 = r; }),
      subscribe(fn) { subs2.add(fn); return () => subs2.delete(fn); },
      send: cmd => Promise.resolve({ result: { ok: false, kind: cmd.kind, id: cmd.id, reason: 'bad-command', message: 'stub' }, snapshot: cur2 }),
    };
    const inst2 = F.mountCanvas(host2, { data: DEMO_DATA, paneId: 'race-rev', port: racePort });
    // Newer rev 7 arrives via subscribe while ready is still pending, then ready resolves with older rev 3.
    cur2 = { rev: 7, placements: { 'money/C1': { manual: { x: 333, y: 444 } } }, pins: [], imported: true };
    for (const fn of [...subs2]) fn(cur2);
    resolveReady2({ rev: 3, placements: { 'money/C1': { manual: { x: 1, y: 2 } } }, pins: [], imported: true });
    await inst2.ready;
    const snap2 = inst2.getSnapshot();
    inst2.dispose();
    host2.remove();
    return { subsBefore, subsAfter, htmlAfter, raceRev: snap2?.rev, raceManual: snap2?.placements?.['money/C1']?.manual, subs2After: subs2.size };
  })()`);
  R.check(
    "dispose before ready leaves clean DOM/0 subscriptions, and stale ready never rolls back newer subscribe rev",
    earlyDisposeCheck.subsBefore === 1 &&
      earlyDisposeCheck.subsAfter === 0 &&
      earlyDisposeCheck.htmlAfter === "" &&
      earlyDisposeCheck.raceRev === 7 &&
      earlyDisposeCheck.raceManual?.x === 333 &&
      earlyDisposeCheck.raceManual?.y === 444 &&
      earlyDisposeCheck.subs2After === 0,
    JSON.stringify(earlyDisposeCheck),
  );

  // 18. MessagePortStatePort owner dispose settles awaiting send() explicitly with PortDisposedError (never hangs).
  const mpCancelCheck = await ev(`(async () => {
    const F = window.__canvasFrontend;
    const mp = F.createMessagePortStatePort({ canvasKey: 'shop~overview' });
    const p = mp.send({ kind: 'move', id: 'mp-pending-1', project: 'shop', canvas: 'overview', block: 'money/C1', expect: null, to: { x: 1, y: 2 } });
    mp.dispose();
    let code = null, cmdId = null;
    try { await p; }
    catch (err) { code = err && err.code; cmdId = err && err.commandId; }
    let afterCode = null;
    try { await mp.send({ kind: 'move', id: 'mp-after-1', project: 'shop', canvas: 'overview', block: 'money/C1', expect: null, to: { x: 1, y: 2 } }); }
    catch (err) { afterCode = err && err.code; }
    return { code, cmdId, afterCode };
  })()`);
  R.check(
    "MessagePortStatePort.dispose() explicitly rejects awaiting send() with PortDisposedError",
    mpCancelCheck.code === "port-disposed" &&
      mpCancelCheck.cmdId === "mp-pending-1" &&
      mpCancelCheck.afterCode === "port-disposed",
    JSON.stringify(mpCancelCheck),
  );

  R.check("zero uncaught page exceptions", !P.exceptions.length, JSON.stringify(P.exceptions));
  R.check("zero console.error calls", !consoleErrors.length, JSON.stringify(consoleErrors));
} catch (e) {
  R.error(e);
} finally {
  const ok = R.print();
  chrome.kill();
  process.exitCode = ok ? 0 : 1;
}
