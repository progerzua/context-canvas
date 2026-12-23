// Tiling manager in Chrome: one shared Canvas split into live panes, then project switch and reload.
//   node core/tools/cdp_tiling.mjs <examples/tiling/out/index.html>
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launch, connect, results, sleep } from "./cdp.mjs";

const page = resolve(process.argv[2] || "examples/tiling/out/index.html");
const shotFlag = process.argv.indexOf("--shots");
const shotDir = shotFlag >= 0 ? resolve(process.argv[shotFlag + 1] || "") : null;
if (shotFlag >= 0 && !process.argv[shotFlag + 1]) throw new Error("--shots needs a directory");
if (shotDir) mkdirSync(shotDir, { recursive: true });
const R = results();
const { chrome, first } = await launch(0, "tiling", "1440,900");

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
  const drag = async (x0, y0, x1, y1, steps = 8) => {
    await mouse("mousePressed", x0, y0);
    for (let i = 1; i <= steps; i++) {
      await mouse("mouseMoved", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
    }
    await mouse("mouseReleased", x1, y1, 0);
  };
  const near = (a, b) => a && b && Math.abs(a.x - b.x) < 1.5 && Math.abs(a.y - b.y) < 1.5 && Math.abs(a.s - b.s) < 1e-4;
  const view = id => ev(`__tilingDemo.canvas(${JSON.stringify(id)}).getView()`);
  const leaves = () => ev("F = window.__canvasFrontend, __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId)");
  const waitReady = async () => {
    for (let i = 0; i < 80; i++) {
      const ok = await ev("Boolean(window.__tilingDemo && __tilingDemo.host && __tilingDemo.canvas('pane-a') && __tilingDemo.canvas('pane-a').getSnapshot())").catch(() => false);
      if (ok) {
        await ev("__tilingDemo.canvas('pane-a').ready.then(() => 1)");
        return;
      }
      await sleep(50);
    }
    throw new Error("tiling demo did not settle");
  };
  const clickAction = async (paneId, action) => {
    const pt = await ev(`(() => { const b = document.querySelector('[data-pane-id=${JSON.stringify(paneId)}] [data-tile-action=${JSON.stringify(action)}]'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
    await click(pt.x, pt.y);
    await sleep(80);
  };
  const openAction = async (paneId, action) => {
    const visible = await ev(`(() => {
      const b = document.querySelector('[data-pane-id=${JSON.stringify(paneId)}] [data-tile-action=${JSON.stringify(action)}]');
      if (!b) return false;
      const q = b.getBoundingClientRect();
      return q.width > 2 && q.height > 2;
    })()`);
    if (!visible) {
      const menu = await ev(`(() => {
        const b = document.querySelector('[data-pane-id=${JSON.stringify(paneId)}] [data-tile-menu]');
        const q = b.getBoundingClientRect();
        return { x: q.left + q.width / 2, y: q.top + q.height / 2 };
      })()`);
      await click(menu.x, menu.y);
      await sleep(50);
    }
    await clickAction(paneId, action);
  };
  const paint = () => ev("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  const paneIds = () => ev("__canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId)");
  const emptySpot = paneId => ev(`(() => {
    const vp = document.querySelector('[data-pane-id=${JSON.stringify(paneId)}] [data-role="viewport"]');
    const r = vp.getBoundingClientRect();
    for (let y = r.bottom - 18; y > r.top + 8; y -= 14) {
      for (let x = r.left + 12; x < r.right - 12; x += 14) {
        if (document.elementFromPoint(x, y) === vp) return { x: Math.round(x), y: Math.round(y) };
      }
    }
    return null;
  })()`);

  await send("Page.navigate", { url: "file://" + page });
  await sleep(250);
  await ev("localStorage.clear(); location.reload(); 1");
  await sleep(400);
  await waitReady();
  const saveShot = async (name) => {
    if (!shotDir) return;
    const shot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(resolve(shotDir, name), Buffer.from(shot.result.data, "base64"));
  };
  await saveShot("tiling-start.png");

  R.check(
    "loads offline with zero network requests",
    requests.every(u => u.startsWith("file:") || u.startsWith("data:")),
    JSON.stringify(requests.filter(u => !/^(file|data):/.test(u))),
  );
  const opened = await ev(`(() => {
    const ids = [...document.querySelectorAll("[id]")].map(e => e.id);
    return {
      iframes: document.querySelectorAll("iframe").length,
      dup: ids.filter((id, i) => ids.indexOf(id) !== i),
      panes: __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId),
      subs: __tilingDemo.subscriberCount("shop", "overview"),
    };
  })()`);
  R.check(
    "starts as one shop pane in a single DOM",
    opened.iframes === 0 && opened.dup.length === 0 && opened.panes.length === 1 && opened.subs === 1,
    JSON.stringify(opened),
  );

  const mountsAtOne = await ev("__tilingDemo.mountCount");
  await clickAction("pane-a", "row");
  await clickAction("pane-2", "column");
  await clickAction("pane-a", "column");
  const tree = await ev(`(() => {
    const t = __tilingDemo.host.getTiling();
    const root = t.root;
    const ids = [...document.querySelectorAll("[data-pane-id]")].map(e => e.dataset.paneId);
    const canvases = __canvasFrontend.leavesOf(t).map(l => l.view.canvasId);
    return {
      dir: root.direction,
      left: root.children[0].direction,
      right: root.children[1].direction,
      ids,
      canvases,
      mounts: __tilingDemo.mountCount,
      subs: __tilingDemo.subscriberCount("shop", "overview"),
    };
  })()`);
  R.check(
    "one canvas becomes four nested panes in both directions",
    tree.dir === "row" && tree.left === "column" && tree.right === "column" &&
      tree.ids.slice().sort().join() === "pane-2,pane-3,pane-4,pane-a" &&
      tree.canvases.every(id => id === "overview") &&
      tree.mounts === mountsAtOne + 3 && tree.subs === 4,
    JSON.stringify(tree),
  );
  await saveShot("tiling-1440.png");
  const chromeRow = await ev(`(() => {
    const project = document.querySelector("#tile-project option:checked").textContent;
    const panes = [...document.querySelectorAll(".tile-pane")].map(pane => {
      const tb = pane.querySelector('[data-role="toolbar"]').getBoundingClientRect();
      const menu = pane.querySelector('[data-role="more-menu"]');
      return {
        w: Math.round(pane.getBoundingClientRect().width),
        h: Math.round(tb.height),
        title: pane.textContent.includes(project),
        parked: ["export", "reset", "blocksbtn"].every(role => menu && menu.contains(pane.querySelector("[data-role='" + role + "']"))),
      };
    });
    return { project, panes };
  })()`);
  R.check(
    "a tiling pane toolbar is one row and does not repeat the project title",
    chromeRow.panes.length === 4 && chromeRow.panes.every(p => p.w >= 480 && p.h >= 28 && p.h <= 44 && !p.title && p.parked),
    JSON.stringify(chromeRow),
  );

  const ratioBefore = await ev("__tilingDemo.host.getTiling().root.ratio");
  const gap = await ev(`(() => { const g = document.querySelector('.tile-gap[data-direction="row"]'); const q = g.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await drag(gap.x, gap.y, gap.x + 80, gap.y);
  await sleep(40);
  const afterDrag = await ev(`({ ratio: __tilingDemo.host.getTiling().root.ratio, mounts: __tilingDemo.mountCount })`);
  R.check(
    "dragging a divider changes the ratio and does not remount panes",
    afterDrag.ratio !== ratioBefore && afterDrag.mounts === tree.mounts,
    JSON.stringify({ ratioBefore, afterDrag }),
  );

  await clickAction("pane-2", "maximize");
  const maxed = await ev(`(() => {
    const host = document.getElementById("tile-root").getBoundingClientRect();
    const pane = document.querySelector('[data-pane-id="pane-2"]').getBoundingClientRect();
    const covered = [...document.querySelectorAll(".tile-pane.tile-covered")].map(e => e.dataset.paneId).sort();
    return { focused: __tilingDemo.host.getTiling().maximizedPaneId, covered, fills: Math.abs(pane.width - host.width) < 4 && Math.abs(pane.height - host.height) < 4 };
  })()`);
  R.check("maximize fills the host and covers the other panes", maxed.focused === "pane-2" && maxed.fills && maxed.covered.length === 3, JSON.stringify(maxed));
  await clickAction("pane-2", "maximize");
  const restored = await ev(`({ max: __tilingDemo.host.getTiling().maximizedPaneId, covered: document.querySelectorAll(".tile-covered").length, mounts: __tilingDemo.mountCount })`);
  R.check("restore clears maximize without remounting", restored.max === null && restored.covered === 0 && restored.mounts === tree.mounts, JSON.stringify(restored));

  await click(10, 10);
  const focusPt = await emptySpot("pane-a");
  if (!focusPt) throw new Error("no empty spot in pane-a");
  await click(focusPt.x, focusPt.y);
  const focused = await ev(`({ id: __tilingDemo.host.getTiling().focusedPaneId, active: document.querySelector(".tile-active")?.dataset.paneId })`);
  R.check("clicking a pane focuses it and shows the frame", focused.id === "pane-a" && focused.active === "pane-a", JSON.stringify(focused));

  const vA = await view("pane-a");
  const v2 = await view("pane-2");
  const spot = await emptySpot("pane-2");
  if (!spot) throw new Error("no empty spot in pane-2");
  await wheel(spot.x, spot.y, -240);
  const zoomed = await view("pane-2");
  R.check("wheel zoom changes only the pane under the pointer", zoomed.s !== v2.s && near(await view("pane-a"), vA), JSON.stringify({ v2, zoomed }));
  await drag(spot.x, spot.y, spot.x + 70, spot.y + 40);
  const panned = await view("pane-2");
  R.check("pan moves only that pane", Math.abs(panned.x - zoomed.x) > 20 && near(await view("pane-a"), vA), JSON.stringify({ zoomed, panned }));
  const beforeGo = await view("pane-2");
  await ev(`__tilingDemo.canvas("pane-2").focus("money/C1", { remember: true, flash: false }); 1`);
  await sleep(900);
  await ev(`document.querySelector('[data-pane-id="pane-2"] .tile-canvas').focus(); 1`);
  await key("Backspace");
  await sleep(900);
  R.check("back returns the active pane and leaves the other camera", near(await view("pane-2"), beforeGo) && near(await view("pane-a"), vA), JSON.stringify({ beforeGo, back: await view("pane-2"), a: await view("pane-a") }));

  await ev(`__tilingDemo.canvas("pane-a").focus("money/C1", { instant: true, remember: false, flash: false }); 1`);
  await sleep(40);
  const hdr = await ev(`(() => { const q = document.querySelector('[data-pane-id="pane-a"] .block[data-block="money/C1"] .bh').getBoundingClientRect(); return { x: q.left + 30, y: q.top + q.height / 2, before: document.querySelector('[data-pane-id="pane-2"] .block[data-block="money/C1"]').style.left }; })()`);
  await drag(hdr.x, hdr.y, hdr.x + 80, hdr.y + 36);
  await sleep(80);
  const moved = await ev(`(() => {
    const read = pane => document.querySelector('[data-pane-id="' + pane + '"] .block[data-block="money/C1"]').style.left;
    return { a: read("pane-a"), b: read("pane-2"), before: ${JSON.stringify(hdr.before)} };
  })()`);
  R.check("a move in one pane shows in the other pane of the same canvas", moved.a === moved.b && moved.a !== moved.before, JSON.stringify(moved));

  await click(spot.x, spot.y);
  await key("KeyP");
  await sleep(40);
  const pinSpot = await emptySpot("pane-2");
  await click(pinSpot.x, pinSpot.y);
  await sleep(60);
  const pins = await ev(`({
    a: document.querySelectorAll('[data-pane-id="pane-a"] .pin').length,
    b: document.querySelectorAll('[data-pane-id="pane-2"] .pin').length,
    modeA: document.querySelector('[data-pane-id="pane-a"] .tile-canvas').classList.contains("mode-pin"),
  })`);
  R.check("a pin is shared and the hotkey does not change the other pane", pins.a === 1 && pins.b === 1 && pins.modeA === false, JSON.stringify(pins));
  await ev(`document.querySelector('[data-pane-id="pane-2"] [data-role="pinlist"] input').focus(); 1`);
  await send("Input.insertText", { text: "cfp ok" });
  await ev(`(() => { const i = document.querySelector('[data-pane-id="pane-2"] [data-role="pinlist"] input'); i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()`);
  await key("KeyC");
  await sleep(80);
  const typed = await ev(`({
    value: document.querySelector('[data-pane-id="pane-2"] [data-role="pinlist"] input').value,
    copy: document.querySelector('[data-pane-id="pane-2"] .tile-canvas').classList.contains("mode-copy"),
    other: document.querySelector('[data-pane-id="pane-a"] .tile-canvas').classList.contains("mode-copy"),
  })`);
  R.check("a pin note accepts a hotkey letter without leaving the field", typed.value === "cfp ok" && typed.copy === false && typed.other === false, JSON.stringify(typed));

  await ev(`__tilingDemo.canvas("pane-2").focus("pane-2"); 1`).catch(() => {});
  await click(focusPt.x, focusPt.y);
  await ev(`__tilingDemo.canvas("pane-a").focus("money/E1", { instant: true, remember: false, flash: false }); 1`);
  await sleep(40);
  const sourceBefore = await view("pane-a");
  const chip = await ev(`(() => { const q = document.querySelector('[data-pane-id="pane-a"] .block[data-block="money/E1"] .ref[data-ref="money/C1:8-9"]').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await click(chip.x, chip.y);
  await sleep(40);
  const other = await ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] [data-role="arrowmenu"] button[data-pane="code"]'); const q = b.getBoundingClientRect(); return { x: q.left + 16, y: q.top + q.height / 2 }; })()`);
  await click(other.x, other.y);
  let landed = null;
  for (let i = 0; i < 40 && !landed; i++) {
    landed = await ev(`(() => {
      for (const pane of document.querySelectorAll(".tile-pane")) {
        const line = pane.querySelector('.block[data-block="money/C1"] [data-line="8"]');
        if (line && line.classList.contains("flash")) return pane.dataset.paneId;
      }
      return null;
    })()`);
    if (!landed) await sleep(40);
  }
  R.check(
    "a link opens the line in the other pane and the source camera stays",
    Boolean(landed) && landed !== "pane-a" && near(await view("pane-a"), sourceBefore),
    JSON.stringify({ landed, sourceBefore, after: await view("pane-a") }),
  );

  const sel = await ev(`(() => { const s = document.querySelector('[data-pane-id="pane-4"] [data-tile-canvas]'); s.value = "investigate"; s.dispatchEvent(new Event("change", { bubbles: true })); return s.value; })()`);
  await sleep(120);
  const switched = await ev(`({
    canvas: __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).find(l => l.paneId === "pane-4").view.canvasId,
    shop: __tilingDemo.subscriberCount("shop", "overview"),
    other: __tilingDemo.subscriberCount("shop", "investigate"),
    still: Boolean(document.querySelector('[data-pane-id="pane-a"] .block[data-block="money/E1"]')),
  })`);
  R.check("a pane can show another canvas without remounting its neighbours", sel === "investigate" && switched.canvas === "investigate" && switched.shop === 3 && switched.other === 1 && switched.still, JSON.stringify(switched));

  const kept = await ev(`document.querySelector('[data-pane-id="pane-a"] .tile-canvas')`);
  await clickAction("pane-4", "close");
  await clickAction("pane-3", "close");
  const closed = await ev(`({
    ids: __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId).sort(),
    same: document.querySelector('[data-pane-id="pane-a"] .tile-canvas') === ${"null"},
  })`);
  const sameNode = await ev(`document.querySelector('[data-pane-id="pane-a"] .tile-canvas') != null`);
  R.check("closing two panes keeps the remaining pane identities", closed.ids.join() === "pane-2,pane-a" && sameNode === true, JSON.stringify(closed));
  void kept;

  const beforeReload = await ev(`({ ratio: __tilingDemo.host.getTiling().root.ratio, focus: __tilingDemo.host.getTiling().focusedPaneId })`);
  await ev("location.reload(); 1");
  await sleep(500);
  await waitReady();
  const afterReload = await ev(`({
    ids: __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId).sort(),
    ratio: __tilingDemo.host.getTiling().root.ratio,
    focus: __tilingDemo.host.getTiling().focusedPaneId,
  })`);
  R.check(
    "reload restores the tree, focus and ratio",
    afterReload.ids.join() === "pane-2,pane-a" && afterReload.ratio === beforeReload.ratio && afterReload.focus === beforeReload.focus,
    JSON.stringify({ beforeReload, afterReload }),
  );

  await ev(`__tilingDemo.showProject("content"); 1`);
  await sleep(200);
  const content = await ev(`({
    project: __tilingDemo.projectId,
    panes: __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId),
    money: Boolean(document.querySelector('[data-block="money/E1"]')),
    doc: Boolean(document.querySelector('[data-block="c/E1"], [data-block="c/C1"]')),
  })`);
  await ev(`__tilingDemo.showProject("shop"); 1`);
  await sleep(200);
  const back = await ev(`({
    project: __tilingDemo.projectId,
    ids: __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId).sort(),
    ratio: __tilingDemo.host.getTiling().root.ratio,
    money: Boolean(document.querySelector('[data-block="money/E1"]')),
    doc: Boolean(document.querySelector('[data-block="c/E1"]')),
  })`);
  R.check(
    "switching project and back does not mix the two trees",
    content.project === "content" && content.panes.length === 1 && content.money === false && content.doc === true &&
      back.project === "shop" && back.ids.join() === "pane-2,pane-a" && back.ratio === beforeReload.ratio && back.money === true && back.doc === false,
    JSON.stringify({ content, back }),
  );

  await send("Emulation.setDeviceMetricsOverride", { width: 420, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const narrow = await ev(`(() => {
    const panes = [...document.querySelectorAll(".tile-pane")].map(e => { const r = e.getBoundingClientRect(); return { id: e.dataset.paneId, w: r.width, h: r.height }; });
    return { panes, scroll: document.getElementById("tile-root").scrollWidth, host: document.getElementById("tile-root").clientWidth };
  })()`);
  R.check(
    "a narrow window keeps the minimum pane size and overflows",
    narrow.panes.length === 2 && narrow.panes.every(p => p.w >= 239 && p.h >= 239) && narrow.scroll > narrow.host + 8,
    JSON.stringify(narrow),
  );
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(150);

  const subsBefore = await ev(`__tilingDemo.subscriberCount("shop", "overview")`);
  await ev(`__tilingDemo.canvas("pane-2").focus({ block: "money/C1", lines: [8, 9] }, { flash: true }); __tilingDemo.host.close("pane-2"); 1`);
  await sleep(50);
  const closedAnim = await ev(`({
    gone: !document.querySelector('[data-pane-id="pane-2"]'),
    subs: __tilingDemo.subscriberCount("shop", "overview"),
    errors: 0,
  })`);
  R.check("closing during a glide drops that pane's subscription", closedAnim.gone && closedAnim.subs === subsBefore - 1, JSON.stringify({ subsBefore, closedAnim }));

  const cycleBefore = await ev(`({ mounts: __tilingDemo.mountCount, subs: __tilingDemo.subscriberCount("shop", "overview"), cmds: __tilingDemo.dispatched.length })`);
  await ev(`(() => {
    const host = __tilingDemo.host;
    for (let n = 0; n < 3; n++) {
      const before = new Set(__canvasFrontend.leavesOf(host.getTiling()).map(l => l.paneId));
      host.split("pane-a", "row");
      const added = __canvasFrontend.leavesOf(host.getTiling()).map(l => l.paneId).find(id => !before.has(id));
      host.close(added);
    }
    return 1;
  })()`);
  const cycleAfter = await ev(`({ mounts: __tilingDemo.mountCount, subs: __tilingDemo.subscriberCount("shop", "overview"), cmds: __tilingDemo.dispatched.length, panes: __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId) })`);
  R.check(
    "repeated split and close do not multiply subscriptions or commands",
    cycleAfter.subs === cycleBefore.subs && cycleAfter.cmds === cycleBefore.cmds && cycleAfter.mounts === cycleBefore.mounts + 3 && cycleAfter.panes.join() === "pane-a",
    JSON.stringify({ cycleBefore, cycleAfter }),
  );

  const idsBeforeSplit = await paneIds();
  const spotFocus = await emptySpot("pane-a");
  if (!spotFocus) throw new Error("no empty spot in pane-a");
  const vFocusA = await view("pane-a");
  await wheel(spotFocus.x, spotFocus.y, -280);
  const vFocusZoom = await view("pane-a");
  await clickAction("pane-a", "row");
  const afterSplit = await ev(`(() => {
    const id = __tilingDemo.host.getTiling().focusedPaneId;
    const ae = document.activeElement;
    const pane = ae && ae.closest ? ae.closest("[data-pane-id]") : null;
    return { id, pane: pane ? pane.dataset.paneId : null, role: ae && ae.getAttribute ? ae.getAttribute("data-role") : "" };
  })()`);
  const born = (await paneIds()).find(id => !idsBeforeSplit.includes(id));
  const vBorn = await view(born);
  await key("KeyF");
  await sleep(40);
  const vFocusFit = await view("pane-a");
  R.check(
    "split moves focus to the active pane so F fits that pane",
    Boolean(born) && afterSplit.id === "pane-a" && afterSplit.pane === "pane-a" && afterSplit.role === "viewport" &&
      vFocusZoom.s !== vFocusA.s && Math.abs(vFocusFit.s - vFocusZoom.s) > 1e-4 && near(await view(born), vBorn),
    JSON.stringify({ afterSplit, born, vFocusA, vFocusZoom, vFocusFit }),
  );
  const spotZoom = await emptySpot("pane-a");
  await wheel(spotZoom.x, spotZoom.y, -280);
  const vBeforeClose = await view("pane-a");
  const bornTitle = await ev(`(() => { const q = document.querySelector('[data-pane-id=${JSON.stringify(born)}] [data-role="title"]').getBoundingClientRect(); return { x: q.left + 8, y: q.top + q.height / 2 }; })()`);
  await click(bornTitle.x, bornTitle.y);
  await sleep(40);
  await clickAction(born, "close");
  const afterClose = await ev(`(() => {
    const id = __tilingDemo.host.getTiling().focusedPaneId;
    const ae = document.activeElement;
    const pane = ae && ae.closest ? ae.closest("[data-pane-id]") : null;
    return { id, pane: pane ? pane.dataset.paneId : null, role: ae && ae.getAttribute ? ae.getAttribute("data-role") : "", gone: !document.querySelector('[data-pane-id=${JSON.stringify(born)}]') };
  })()`);
  await key("KeyF");
  await sleep(40);
  const vAfterClose = await view("pane-a");
  R.check(
    "closing the active pane focuses the survivor so F fits it",
    afterClose.gone && afterClose.id === "pane-a" && afterClose.pane === "pane-a" && afterClose.role === "viewport" &&
      Math.abs(vAfterClose.s - vBeforeClose.s) > 1e-4,
    JSON.stringify({ afterClose, vBeforeClose, vAfterClose }),
  );

  await clickAction("pane-a", "row");
  const sidePane = (await paneIds()).find(id => id !== "pane-a");
  await clickAction("pane-a", "maximize");
  await clickAction("pane-a", "row");
  const revealed = await ev(`({
    max: __tilingDemo.host.getTiling().maximizedPaneId,
    covered: document.querySelectorAll(".tile-covered").length,
    panes: document.querySelectorAll(".tile-pane").length,
  })`);
  R.check(
    "splitting a maximized pane restores first so the new pane is visible",
    revealed.max === null && revealed.covered === 0 && revealed.panes === 3,
    JSON.stringify(revealed),
  );
  await clickAction("pane-a", "maximize");
  const focusedHidden = await ev(`__tilingDemo.host.focus(${JSON.stringify(sidePane)}); ({ max: __tilingDemo.host.getTiling().maximizedPaneId, id: __tilingDemo.host.getTiling().focusedPaneId, covered: document.querySelectorAll(".tile-covered").length })`);
  R.check(
    "focusing another pane leaves maximize so the keyboard is not on a hidden pane",
    focusedHidden.max === null && focusedHidden.id === sidePane && focusedHidden.covered === 0,
    JSON.stringify(focusedHidden),
  );
  await ev(`(() => { for (const id of __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId)) { if (id !== "pane-a") __tilingDemo.host.close(id); } return 1; })()`);

  await send("Emulation.setDeviceMetricsOverride", { width: 650, height: 700, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const pane4 = await ev(`(() => {
    const host = __tilingDemo.host;
    const leaves = () => __canvasFrontend.leavesOf(host.getTiling()).map(l => l.paneId);
    host.split("pane-a", "row");
    const pane2 = leaves().find(id => id !== "pane-a");
    host.split("pane-a", "row");
    const before = new Set(leaves());
    host.split(pane2, "row");
    return leaves().find(id => !before.has(id));
  })()`);
  await paint();
  const saved = await ev(`(() => {
    const root = document.getElementById("tile-root");
    root.scrollLeft = root.scrollWidth;
    root.scrollTop = root.scrollHeight;
    return { x: root.scrollLeft, y: root.scrollTop };
  })()`);
  await saveShot("tiling-650-before.png");
  await openAction(pane4, "maximize");
  await paint();
  const maxedBox = await ev(`(() => {
    const root = document.getElementById("tile-root");
    const pane = document.querySelector('[data-pane-id=${JSON.stringify(pane4)}]');
    const pr = pane.getBoundingClientRect();
    const box = root.getBoundingClientRect();
    return {
      max: __tilingDemo.host.getTiling().maximizedPaneId,
      left: Math.round(pr.left - box.left),
      right: Math.round(pr.right - box.right),
      top: Math.round(pr.top - box.top),
      bottom: Math.round(pr.bottom - box.bottom),
      scrollX: root.scrollLeft,
      scrollY: root.scrollTop,
    };
  })()`);
  await saveShot("tiling-650-maximized.png");
  const chromePt = await ev(`(() => {
    const q = document.querySelector('[data-pane-id=${JSON.stringify(pane4)}] .tile-chrome').getBoundingClientRect();
    return { x: Math.round(q.left + 24), y: Math.round(q.top + q.height / 2) };
  })()`);
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: chromePt.x, y: chromePt.y, deltaX: 240, deltaY: 200 });
  await sleep(80);
  const afterWheel = await ev(`(() => {
    const root = document.getElementById("tile-root");
    return { x: root.scrollLeft, y: root.scrollTop, sw: root.scrollWidth, cw: root.clientWidth };
  })()`);
  R.check(
    "maximize after scrolling to the end shows the whole pane and a wheel does not scroll it",
    saved.x > 40 && maxedBox.max === pane4 &&
      Math.abs(maxedBox.left) <= 2 && Math.abs(maxedBox.right) <= 2 &&
      Math.abs(maxedBox.top) <= 2 && Math.abs(maxedBox.bottom) <= 2 &&
      maxedBox.scrollX === 0 && maxedBox.scrollY === 0 &&
      afterWheel.x === 0 && afterWheel.y === 0 && afterWheel.sw <= afterWheel.cw + 1,
    JSON.stringify({ pane4, saved, maxedBox, afterWheel }),
  );
  await openAction(pane4, "maximize");
  await paint();
  const restoredScroll = await ev(`(() => {
    const root = document.getElementById("tile-root");
    const ae = document.activeElement;
    const pane = ae && ae.closest ? ae.closest("[data-pane-id]") : null;
    return {
      max: __tilingDemo.host.getTiling().maximizedPaneId,
      x: root.scrollLeft,
      focused: __tilingDemo.host.getTiling().focusedPaneId,
      pane: pane ? pane.dataset.paneId : null,
      role: ae && ae.getAttribute ? ae.getAttribute("data-role") : "",
    };
  })()`);
  R.check(
    "restore puts the scroll back and focuses the active pane",
    restoredScroll.max === null && Math.abs(restoredScroll.x - saved.x) <= 2 &&
      restoredScroll.role === "viewport" && restoredScroll.pane === restoredScroll.focused,
    JSON.stringify({ saved, restoredScroll }),
  );

  await send("Emulation.setDeviceMetricsOverride", { width: 240, height: 640, deviceScaleFactor: 1, mobile: false });
  await sleep(250);
  await ev(`document.getElementById("tile-root").scrollLeft = 0; 1`);
  const pickerVisible = await ev(`(() => {
    const r = document.getElementById("tile-project").getBoundingClientRect();
    return r.width > 0 && r.left >= 0 && r.right <= innerWidth;
  })()`);
  R.check("the project selector fits at 240px", pickerVisible);
  await saveShot("tiling-240-closed.png");
  const menuPt = await ev(`(() => { const b = document.querySelector('[data-pane-id="pane-a"] [data-tile-menu]'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2, w: q.width, h: q.height }; })()`);
  await click(menuPt.x, menuPt.y);
  await sleep(40);
  const access = await ev(`(() => {
    const pane = document.querySelector('[data-pane-id="pane-a"]');
    const pr = pane.getBoundingClientRect();
    const actions = [...pane.querySelectorAll("[data-tile-action], [data-tile-canvas]")].map(el => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + 4, r.top + r.height / 2);
      return {
        name: el.dataset.tileAction || "canvas",
        w: Math.round(r.width),
        inside: r.left >= pr.left - 1 && r.right <= pr.right + 1 && r.width > 8 && r.height > 8,
        hit: pane.contains(hit),
      };
    });
    const tb = pane.querySelector('[data-role="toolbar"]').getBoundingClientRect();
    const head = pane.querySelector('.block[data-block="money/E1"] .bh')?.getBoundingClientRect();
    const tours = pane.querySelector('[data-role="tours"]');
    return {
      paneW: Math.round(pr.width),
      menu: Math.round(menuOpen(pane)),
      actions,
      toolbarH: Math.round(tb.height),
      headTop: head ? Math.round(head.top) : null,
      toolbarBottom: Math.round(tb.bottom),
      paneBottom: Math.round(pr.bottom),
      tourHidden: tours ? tours.hidden : true,
      paneIdShown: Boolean(pane.querySelector(".tile-id")),
    };
    function menuOpen(root) { return root.classList.contains("tile-menu-open") ? 1 : 0; }
  })()`);
  R.check(
    "at 240px every pane action is inside the pane and reachable",
    access.paneW <= 260 && access.paneW >= 200 && access.menu === 1 &&
      access.actions.length >= 4 && access.actions.every(a => a.inside && a.hit) &&
      access.toolbarH < 56 && access.tourHidden && access.paneIdShown === false &&
      access.headTop !== null && access.headTop >= access.toolbarBottom - 2 && access.headTop < access.paneBottom,
    JSON.stringify(access),
  );
  await ev(`document.querySelector('[data-pane-id="pane-a"] .tile-canvas').focus(); 1`);
  await key("KeyC");
  const compactCopy = await ev(`document.querySelector('[data-pane-id="pane-a"] [data-role="mode-compact"]').textContent`);
  await key("Escape");
  const compactPan = await ev(`document.querySelector('[data-pane-id="pane-a"] [data-role="mode-compact"]').textContent`);
  R.check(
    "compact mode label follows C and Escape",
    compactCopy === "Копія" && compactPan === "Рух",
    JSON.stringify({ compactCopy, compactPan }),
  );
  await saveShot("tiling-240.png");

  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const pairIds = await ev(`(() => {
    const host = __tilingDemo.host;
    const ids = () => __canvasFrontend.leavesOf(host.getTiling()).map(l => l.paneId);
    for (const id of ids()) if (id !== "pane-a") host.close(id);
    host.split("pane-a", "row");
    return ids();
  })()`);
  await paint();
  const frameReport = () => ev(`(() => {
    const focused = __tilingDemo.host.getTiling().focusedPaneId;
    const panes = [...document.querySelectorAll(".tile-pane")].map(pane => {
      const s = getComputedStyle(pane, "::after");
      const r = pane.getBoundingClientRect();
      const hit = document.elementFromPoint(Math.round(r.left + 2), Math.round(r.top + 16));
      return {
        id: pane.dataset.paneId,
        on: s.content !== "none" && s.boxShadow.includes("inset") && Number(s.zIndex) >= 40 && s.pointerEvents === "none",
        hit: Boolean(hit && pane.contains(hit)),
      };
    });
    return { focused, panes };
  })()`);
  const frameOn = (report, id) => {
    const mine = report.panes.find(p => p.id === id);
    return report.focused === id && mine && mine.on && mine.hit && report.panes.every(p => p.id === id || !p.on);
  };
  const sidePaneId = pairIds.find(id => id !== "pane-a");
  await saveShot("tiling-1280-pair.png");
  const frameStart = await frameReport();
  const sideSpot = await emptySpot(sidePaneId);
  await click(sideSpot.x, sideSpot.y);
  await sleep(40);
  const frameClick = await frameReport();
  const frameChromePt = await ev(`(() => {
    const q = document.querySelector('[data-pane-id="pane-a"] .tile-chrome').getBoundingClientRect();
    return { x: Math.round(q.right - 10), y: Math.round(q.top + q.height / 2) };
  })()`);
  await click(frameChromePt.x, frameChromePt.y);
  await sleep(40);
  const frameChrome = await frameReport();
  await ev(`document.querySelector('[data-pane-id=${JSON.stringify(sidePaneId)}] [data-role="fit"]').focus(); 1`);
  await sleep(40);
  const frameKey = await frameReport();
  await ev(`__tilingDemo.host.focus("pane-a"); 1`);
  await sleep(40);
  const frameApi = await frameReport();
  await ev(`__tilingDemo.host.focus(${JSON.stringify(sidePaneId)}); 1`);
  await clickAction(sidePaneId, "close");
  const frameClosed = await frameReport();
  R.check(
    "the active pane frame sits above its contents after every kind of focus",
    frameOn(frameStart, "pane-a") && frameOn(frameClick, sidePaneId) && frameOn(frameChrome, "pane-a") &&
      frameOn(frameKey, sidePaneId) && frameOn(frameApi, "pane-a") && frameOn(frameClosed, "pane-a") &&
      frameClosed.panes.length === 1,
    JSON.stringify({ frameStart, frameClick, frameChrome, frameKey, frameApi, frameClosed }),
  );

  const jumpSide = await ev(`(() => {
    __tilingDemo.host.split("pane-a", "row");
    return __canvasFrontend.leavesOf(__tilingDemo.host.getTiling()).map(l => l.paneId).find(id => id !== "pane-a");
  })()`);
  await paint();
  await ev(`__tilingDemo.canvas("pane-a").focus("money/E1", { instant: true, remember: false, flash: false }); 1`);
  await sleep(80);
  const sourceAt = await view("pane-a");
  await ev(`__tilingDemo.host.maximize("pane-a"); 1`);
  await paint();
  const jumpChip = await ev(`(() => {
    const q = document.querySelector('[data-pane-id="pane-a"] .block[data-block="money/E1"] .ref[data-ref="money/C1:8-9"]').getBoundingClientRect();
    return { x: q.left + q.width / 2, y: q.top + q.height / 2 };
  })()`);
  await click(jumpChip.x, jumpChip.y);
  await sleep(40);
  await ev(`document.querySelector('[data-pane-id="pane-a"] [data-role="arrowmenu"] button[data-pane="code"]').focus(); 1`);
  await key("Enter");
  let jumpLanded = null;
  for (let i = 0; i < 40 && !jumpLanded; i++) {
    jumpLanded = await ev(`(() => {
      const pane = document.querySelector('[data-pane-id=${JSON.stringify(jumpSide)}]');
      const line = pane && pane.querySelector('.block[data-block="money/C1"] [data-line="8"]');
      if (!pane || !line) return null;
      const root = document.getElementById("tile-root").getBoundingClientRect();
      const box = pane.getBoundingClientRect();
      const lr = line.getBoundingClientRect();
      const vp = pane.querySelector('[data-role="viewport"]').getBoundingClientRect();
      const ae = document.activeElement;
      const visible = lr.bottom > vp.top + 1 && lr.top < vp.bottom - 1 && lr.right > vp.left + 1 && lr.left < vp.right - 1;
      return {
        inRoot: box.left >= root.left - 2 && box.right <= root.right + 2 && box.top >= root.top - 2 && box.bottom <= root.bottom + 2 && box.width > 100,
        active: pane.classList.contains("tile-active"),
        focused: __tilingDemo.host.getTiling().focusedPaneId,
        max: __tilingDemo.host.getTiling().maximizedPaneId,
        key: Boolean(ae && pane.contains(ae)),
        visible,
      };
    })()`);
    if (jumpLanded && jumpLanded.visible) break;
    jumpLanded = jumpLanded && jumpLanded.visible ? jumpLanded : null;
    await sleep(50);
  }
  R.check(
    "a keyboard jump to a covered neighbor reveals it and leaves the source camera",
    Boolean(jumpLanded) && jumpLanded.inRoot && jumpLanded.active && jumpLanded.focused === jumpSide &&
      jumpLanded.max === null && jumpLanded.key && jumpLanded.visible && near(await view("pane-a"), sourceAt),
    JSON.stringify({ jumpSide, jumpLanded, sourceAt, after: await view("pane-a") }),
  );

  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(100);
  const errorsBeforeStale = consoleErrors.length;
  await ev(`(() => {
    const poison = JSON.stringify({
      version: 1,
      focusedPaneId: "pane-a",
      root: { kind: "leaf", paneId: "pane-a", view: { projectId: "missing-project", canvasId: "gone" } },
    });
    window.addEventListener("pagehide", () => localStorage.setItem("tiling-demo:tree:shop", poison));
    location.reload();
    return 1;
  })()`);
  let stale = { text: "", panes: 0, demo: false };
  for (let i = 0; i < 40; i++) {
    await sleep(100);
    try {
      stale = await ev(`(() => ({
        text: document.querySelector(".tile-missing")?.textContent ?? "",
        panes: document.querySelectorAll(".tile-pane").length,
        demo: Boolean(window.__tilingDemo && window.__tilingDemo.host),
      }))()`);
      if (stale.demo && stale.text) break;
    } catch {
      /* the document is still navigating */
    }
  }
  R.check(
    "a stale saved canvas shows a placeholder instead of breaking the page",
    stale.text === "Canvas недоступний" && stale.panes === 1 && stale.demo && consoleErrors.length === errorsBeforeStale,
    JSON.stringify({ stale, errors: consoleErrors.slice(errorsBeforeStale) }),
  );
  await ev(`(() => {
    const sel = document.querySelector("[data-tile-canvas]");
    sel.value = "overview";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return 1;
  })()`);
  await sleep(250);
  const recovered = await ev(`({
    missing: document.querySelectorAll(".tile-missing").length,
    snap: Boolean(__tilingDemo.canvas("pane-a") && __tilingDemo.canvas("pane-a").getSnapshot()),
  })`);
  R.check("picking another canvas replaces the placeholder", recovered.missing === 0 && recovered.snap, JSON.stringify(recovered));

  R.check("no console errors", consoleErrors.length === 0, consoleErrors.join(" | "));
  if (!R.print()) process.exitCode = 1;
} catch (e) {
  R.error(e);
  R.print();
  process.exitCode = 1;
} finally {
  chrome.kill();
}
