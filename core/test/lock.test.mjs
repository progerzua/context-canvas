// Unit / stand-in DOM tests for Static Canvas block-drag lock (core/frontend/gestures.ts).
// Verifies default locked state, locked pan-by-header, no lease/write while locked in any mode,
// unlock -> drag in pan only -> relock preserves coordinates, mid-drag relock cancels preview
// without writing, Esc never unlocks, uk/en labels & aria-pressed, and Workspace unaffected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

class StandInEl {
  constructor(tag = "div", cls = "", attrs = {}, children = []) {
    this.tagName = tag.toUpperCase();
    this._cls = new Set(cls.split(/\s+/).filter(Boolean));
    this.dataset = {};
    this.attrs = {};
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
      this.attrs[k] = String(v);
    }
    this.children = [];
    this.parent = null;
    this.hidden = false;
    this.textContent = "";
    this.title = "";
    this.value = "";
    this.id = "";
    this.options = [];
    this.style = {};
    this.clientHeight = 600;
    this._listeners = new Map();
    this.classList = {
      add: (...xs) => xs.forEach(x => this._cls.add(x)),
      remove: (...xs) => xs.forEach(x => this._cls.delete(x)),
      contains: x => this._cls.has(x),
      toggle: (x, f) => { const on = f === undefined ? !this._cls.has(x) : !!f; on ? this._cls.add(x) : this._cls.delete(x); return on; },
    };
    for (const c of children) this.append(c);
  }
  append(...nodes) { for (const c of nodes) { c.parent = this; this.children.push(c); } return nodes[0]; }
  after(...nodes) {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    for (const n of nodes) n.parent = this.parent;
    this.parent.children.splice(i + 1, 0, ...nodes);
  }
  add(opt) { this.options.push(opt); }
  remove() {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
    this.parent = null;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(type, fn, opts) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
    if (opts && opts.signal) {
      opts.signal.addEventListener("abort", () => {
        const list = this._listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }, { once: true });
    }
  }
  dispatch(type, ev = {}) {
    const list = [...(this._listeners.get(type) || [])];
    for (const fn of list) fn(ev);
  }
  click() { this.dispatch("click", { target: this, preventDefault() {} }); }
  focus() { globalThis.document.activeElement = this; }
  setPointerCapture() {}
  contains(el) { let cur = el; while (cur) { if (cur === this) return true; cur = cur.parent; } return false; }
  matches(sel) {
    for (const part of sel.split(",").map(s => s.trim())) {
      if (this._matchesOne(part)) return true;
    }
    return false;
  }
  _matchesOne(sel) {
    const m = sel.match(/^(?:([\w-]+))?(?:\.([\w-]+))?(?:\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\])?$/);
    if (!m) return false;
    const [, tag, cls, attr, val] = m;
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    if (cls && !this._cls.has(cls)) return false;
    if (attr) {
      const got = this.attrs[attr];
      if (got === undefined) return false;
      if (val !== undefined && got !== val) return false;
    }
    return true;
  }
  closest(sel) { let cur = this; while (cur) { if (cur.matches(sel)) return cur; cur = cur.parent; } return null; }
  *all() { for (const c of this.children) { yield c; yield* c.all(); } }
  querySelectorAll(sel) { return [...this.all()].filter(e => e.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

function installGlobals(english) {
  const winListeners = new Map();
  const docListeners = new Map();
  const add = (map, type, fn, opts) => {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push(fn);
    if (opts && opts.signal) {
      opts.signal.addEventListener("abort", () => {
        const list = map.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }, { once: true });
    }
  };
  globalThis.Element = StandInEl;
  globalThis.Option = class Option { constructor(text, value) { this.text = text; this.value = value; } };
  globalThis.CustomEvent = class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } };
  globalThis.requestAnimationFrame = fn => { fn(); return 1; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  globalThis.window = {
    addEventListener: (t, f, o) => add(winListeners, t, f, o),
    dispatchEvent: ev => { for (const f of [...(winListeners.get(ev.type) || [])]) f(ev); },
    focus() {},
    getSelection: () => ({ rangeCount: 0, removeAllRanges() {} }),
  };
  globalThis.document = {
    activeElement: null,
    body: null,
    documentElement: {
      lang: english ? "en" : "uk",
      hasAttribute: name => name === "data-static-review",
    },
    createElement: tag => new StandInEl(tag),
    addEventListener: (t, f, o) => add(docListeners, t, f, o),
  };
  return {
    fireKey: (code, target) => {
      for (const f of [...(winListeners.get("keydown") || [])]) {
        f({ code, target, metaKey: false, ctrlKey: false, altKey: false, preventDefault() {} });
      }
    },
  };
}

async function loadGestures(english) {
  const env = installGlobals(english);
  const bundle = buildSync({
    absWorkingDir: ROOT, bundle: true, format: "esm", platform: "neutral", write: false,
    stdin: { resolveDir: join(ROOT, "core/frontend"), contents: 'export { createGestures } from "./gestures.ts";' },
  });
  const mod = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64") + `#${english ? "en" : "uk"}-${Math.random()}`);
  return { createGestures: mod.createGestures, ...env };
}

function makeHarness(createGestures, { blockDragLock = true } = {}) {
  const root = new StandInEl("div", "canvas-root");
  const viewport = root.append(new StandInEl("div", "", { "data-role": "viewport" }));
  const world = viewport.append(new StandInEl("div", "", { "data-role": "world" }));
  const header = new StandInEl("div", "bh");
  const blockA = world.append(new StandInEl("div", "block", { "data-block": "A" }, [header]));
  blockA.id = "b-A";
  const toolbar = root.append(new StandInEl("div", "", { "data-role": "toolbar" }));
  const btnPan = toolbar.append(new StandInEl("button", "", { "data-mode": "pan", "aria-pressed": "true" }));
  const btnCopy = toolbar.append(new StandInEl("button", "", { "data-mode": "copy", "aria-pressed": "false" }));
  const btnPin = toolbar.append(new StandInEl("button", "", { "data-mode": "pin", "aria-pressed": "false" }));
  const lockBtn = toolbar.append(new StandInEl("button", "", { "data-role": "lock", "aria-pressed": "true" }));
  lockBtn.hidden = true;
  toolbar.append(new StandInEl("span", "", { "data-role": "zoom" }));
  const banner = root.append(new StandInEl("div", "", { "data-role": "banner" }));
  globalThis.document.body = root;

  const pos = { A: { x: 100, y: 200 } };
  const view = { x: 0, y: 0, s: 1 };
  const log = { starts: [], ends: [], commits: [], interims: 0, pans: [] };

  const ctrl = createGestures({
    root, viewport, world,
    modeButtons: [btnPan, btnCopy, btnPin],
    lockButton: lockBtn,
    blockDragLock,
    banner,
    els: { A: blockA },
    pos, view, isProject: false,
    getDragExpect: () => null,
    onDragInterimSave: () => { log.interims++; },
    onDragCommit: (id, to) => { log.commits.push({ id, to }); },
    onDragStart: id => { log.starts.push(id); },
    onDragEnd: (id, dropped) => { log.ends.push({ id, dropped }); },
    onDrawWires: () => {},
    onApplyPositions: () => { blockA.style.left = pos.A.x + "px"; blockA.style.top = pos.A.y + "px"; },
    onUpdateOverlaps: () => {},
    onTouched: () => {},
    onStopAnim: () => {},
    onZoomAt: () => {},
    onPanBy: (dx, dy) => { view.x += dx; view.y += dy; log.pans.push({ dx, dy }); },
    onToWorld: (x, y) => ({ x, y }),
    onFit: () => {},
    onGoBack: () => {},
    onToggleSplit: () => {},
    isMenuOpen: () => false,
    onCloseMenu: () => {},
    onArrowClick: () => {},
    onPinClick: () => {},
    isTourActive: () => false,
    onTourNext: () => {},
    onTourPrev: () => {},
    onTourExit: () => {},
  });

  const dragHeader = (dx, dy, { drop = true } = {}) => {
    viewport.dispatch("pointerdown", { button: 0, pointerType: "mouse", pointerId: 1, clientX: 50, clientY: 50, target: header, preventDefault() {} });
    viewport.dispatch("pointermove", { pointerId: 1, clientX: 50 + dx, clientY: 50 + dy });
    if (drop) viewport.dispatch("pointerup", { type: "pointerup", pointerId: 1, clientX: 50 + dx, clientY: 50 + dy });
  };

  return { root, viewport, header, blockA, lockBtn, pos, view, log, ctrl, dragHeader };
}

test("Static Canvas lock: default locked, header drag pans camera, no lease or write in any mode", async () => {
  const { createGestures, fireKey } = await loadGestures(false);
  const h = makeHarness(createGestures, { blockDragLock: true });

  assert.equal(h.ctrl.isLocked(), true);
  assert.equal(h.root.classList.contains("drag-locked"), true);
  assert.equal(h.lockBtn.hidden, false);
  assert.equal(h.lockBtn.getAttribute("aria-pressed"), "true");
  assert.match(h.lockBtn.textContent, /Закріплено/);
  assert.match(h.lockBtn.title, /початкові файли не змінюються/);

  // Locked in Pan: dragging .bh pans camera, leaves block pos untouched, no drag start/commit/interim.
  h.dragHeader(80, 40);
  assert.deepEqual(h.pos.A, { x: 100, y: 200 });
  assert.deepEqual(h.view, { x: 80, y: 40, s: 1 });
  assert.deepEqual(h.log.starts, []);
  assert.deepEqual(h.log.commits, []);
  assert.equal(h.log.interims, 0);

  // Locked in Copy and Pin: .bh never starts drag or writes.
  h.ctrl.setMode("copy");
  h.dragHeader(60, 30);
  assert.deepEqual(h.pos.A, { x: 100, y: 200 });
  assert.deepEqual(h.log.starts, []);
  assert.deepEqual(h.log.commits, []);

  // Escape exits Copy -> Pan, does NOT unlock.
  fireKey("Escape", h.root);
  assert.equal(h.ctrl.getMode(), "pan");
  assert.equal(h.ctrl.isLocked(), true);
  assert.equal(h.lockBtn.getAttribute("aria-pressed"), "true");

  h.ctrl.setMode("pin");
  h.dragHeader(30, 20);
  assert.deepEqual(h.pos.A, { x: 100, y: 200 });
  assert.deepEqual(h.log.starts, []);
  fireKey("Escape", h.root);
  assert.equal(h.ctrl.getMode(), "pan");
  assert.equal(h.ctrl.isLocked(), true);

  h.ctrl.dispose();
  assert.equal(h.root.classList.contains("drag-locked"), false);
});

test("Static Canvas lock: unlock -> drag in Pan -> relock keeps position; mid-drag relock cancels without preview save", async () => {
  const { createGestures } = await loadGestures(true);
  const h = makeHarness(createGestures, { blockDragLock: true });
  assert.match(h.lockBtn.textContent, /Locked/);
  assert.match(h.lockBtn.title, /source files are not modified/);

  // Unlock via button click.
  h.lockBtn.click();
  assert.equal(h.ctrl.isLocked(), false);
  assert.equal(h.lockBtn.getAttribute("aria-pressed"), "false");
  assert.match(h.lockBtn.textContent, /Unlocked/);
  assert.equal(h.root.classList.contains("drag-locked"), false);

  // Unlocked in Copy mode: .bh does NOT drag block.
  h.ctrl.setMode("copy");
  h.dragHeader(90, 50);
  assert.deepEqual(h.pos.A, { x: 100, y: 200 });
  assert.deepEqual(h.log.commits, []);

  // Unlocked in Pan mode: .bh drags block and commits once, zero interim preview writes.
  h.ctrl.setMode("pan");
  h.dragHeader(120, 60);
  assert.deepEqual(h.pos.A, { x: 220, y: 260 });
  assert.deepEqual(h.log.starts, ["A"]);
  assert.deepEqual(h.log.commits, [{ id: "A", to: { x: 220, y: 260 } }]);
  assert.equal(h.log.interims, 0);

  // Relock keeps committed coordinates; subsequent .bh drag pans camera.
  h.lockBtn.click();
  assert.equal(h.ctrl.isLocked(), true);
  assert.deepEqual(h.pos.A, { x: 220, y: 260 });
  h.dragHeader(50, 25);
  assert.deepEqual(h.pos.A, { x: 220, y: 260 });
  assert.deepEqual(h.view, { x: 50, y: 25, s: 1 });

  // Unlock again, start drag WITHOUT dropping, then relock mid-drag -> cancels and snaps back, no commit/preview!
  h.lockBtn.click();
  h.dragHeader(200, 150, { drop: false });
  assert.deepEqual(h.pos.A, { x: 420, y: 410 }, "preview moved during active drag");
  assert.equal(h.blockA.classList.contains("lifted"), true);
  h.lockBtn.click(); // relock mid-drag
  assert.equal(h.ctrl.isLocked(), true);
  assert.equal(h.ctrl.getDrag(), null);
  assert.deepEqual(h.pos.A, { x: 220, y: 260 }, "unfinished drag reverted to start");
  assert.equal(h.blockA.classList.contains("lifted"), false);
  assert.equal(h.log.commits.length, 1, "no commit for cancelled drag");
  assert.equal(h.log.interims, 0, "no preview written during unfinished drag");
  assert.deepEqual(h.log.ends.at(-1), { id: "A", dropped: false });

  h.ctrl.dispose();
});

test("Workspace (blockDragLock: false): lock toggle stays hidden and dragging works immediately", async () => {
  const { createGestures } = await loadGestures(false);
  const h = makeHarness(createGestures, { blockDragLock: false });
  assert.equal(h.ctrl.isLocked(), false);
  assert.equal(h.lockBtn.hidden, true);
  assert.equal(h.root.classList.contains("drag-locked"), false);
  h.dragHeader(75, 45);
  assert.deepEqual(h.pos.A, { x: 175, y: 245 });
  assert.equal(h.log.commits.length, 1);
  h.ctrl.dispose();
});
