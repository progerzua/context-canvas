// Minimal mount of the shared material view (core/frontend/pure/material-view.ts).
// The article and the Block View both call mountMaterial. This stands in for a browser node:
// no jsdom, no global ids, listeners counted on the elements themselves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mountMaterial } from "../frontend/dist/pure/material-view.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";

class HostDoc {
  constructor() { this.elements = []; }
  createElement(tag) {
    const el = new HostEl(tag, this);
    this.elements.push(el);
    return el;
  }
}

class HostEl extends EventTarget {
  constructor(tag, doc) {
    super();
    this.tag = tag;
    this.doc = doc;
    this.attrs = new Map();
    this.children = [];
    this.className = "";
    this.textContent = "";
    this.added = 0;
    this.removed = 0;
    this.innerHTML = "";
  }
  get ownerDocument() { return this.doc; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  append(child) { child.parentElement = this; this.children.push(child); }
  replaceChildren(...nodes) { this.children = nodes; for (const node of nodes) node.parentElement = this; }
  addEventListener(type, fn, opts) {
    this.added += 1;
    super.addEventListener(type, fn, opts);
  }
  removeEventListener(type, fn, opts) {
    this.removed += 1;
    super.removeEventListener(type, fn, opts);
  }
}

const host = () => new HostEl("div", new HostDoc());
const classes = (el) => el.className.split(/\s+/).filter(Boolean);
const has = (el, cls) => classes(el).includes(cls);
const walk = (node, out = []) => {
  out.push(node);
  for (const child of node.children) walk(child, out);
  return out;
};
const only = (node, pred) => {
  const found = walk(node).filter(pred);
  assert.equal(found.length, 1, `expected one match, got ${found.length}`);
  return found[0];
};

const address = (over = {}) => ({
  project: "p",
  collection: "a",
  block: "C1",
  range: { a: 135, b: 136 },
  expected: { namespace: "", sourceId: "main", path: "shop/pricing.py", sha: SHA },
  ...over,
});

const lines = (over = {}) => ({
  status: "ready",
  kind: "lines",
  path: "shop/pricing.py",
  revision: SHA,
  range: { a: 135, b: 136 },
  segments: [
    { start: 135, lines: [{ n: 135, text: "alpha" }, { n: 136, text: "beta" }] },
    { start: 140, lines: [{ n: 140, text: "omega" }] },
  ],
  ...over,
});

const copyFrom = (container) => {
  const clip = { value: null, setData(_type, data) { this.value = data; } };
  const event = new Event("copy", { cancelable: true });
  event.clipboardData = clip;
  container.dispatchEvent(event);
  return { value: clip.value, prevented: event.defaultPrevented };
};
const codesOf = (container) => walk(container).filter((el) => has(el, "material-code"));
const select = (container, start, startOff, end = start, endOff = end.textContent.length) => {
  container.doc.getSelection = () => ({
    isCollapsed: start === end && startOff === endOff,
    rangeCount: 1,
    getRangeAt: () => ({ startContainer: start, startOffset: startOff, endContainer: end, endOffset: endOff }),
  });
};

test("lines show the path, a short revision with the full SHA on it, original numbers and the highlighted range; copy drops numbers, gaps and controls", () => {
  const container = host();
  mountMaterial(container, address(), lines(), "full", () => {});
  assert.equal(only(container, (el) => has(el, "material-path")).textContent, "shop/pricing.py");
  const revision = only(container, (el) => has(el, "material-revision"));
  assert.equal(revision.textContent, SHA.slice(0, 7));
  assert.equal(revision.getAttribute("title"), SHA);
  assert.equal(revision.getAttribute("data-revision"), SHA);
  assert.equal(only(container, (el) => has(el, "material-gap")).textContent, "⋯ рядки 137–139 пропущено");
  const rows = walk(container).filter((el) => el.getAttribute("data-line") !== null);
  assert.deepEqual(rows.map((el) => [el.getAttribute("data-line"), el.getAttribute("data-on")]), [
    ["135", "1"],
    ["136", "1"],
    ["140", null],
  ]);
  assert.deepEqual(rows.map((el) => only(el, (child) => has(child, "material-no")).textContent), ["135", "136", "140"]);
  assert.deepEqual(rows.map((el) => only(el, (child) => has(child, "material-code")).textContent), ["alpha", "beta", "omega"]);
  const untouched = copyFrom(container);
  assert.equal(untouched.prevented, false);
  assert.equal(untouched.value, null);
  const codes = codesOf(container);
  select(container, codes[0], 0, codes[2], codes[2].textContent.length);
  const copied = copyFrom(container);
  assert.equal(copied.prevented, true);
  assert.equal(copied.value, "alpha\nbeta\nomega");
  assert.equal(walk(container).every((el) => el.getAttribute("id") === null), true);
});

test("text without git shows that there is no revision and still copies the lines", () => {
  const container = host();
  mountMaterial(container, address({ range: null, expected: { namespace: "", sourceId: null, path: "", sha: null } }), lines({
    revision: null,
    range: null,
    path: "",
    segments: [{ start: 1, lines: [{ n: 1, text: "plain" }] }],
  }), "full", () => {});
  const revision = only(container, (el) => has(el, "material-revision"));
  assert.equal(revision.textContent, "немає ревізії");
  assert.equal(revision.getAttribute("data-revision"), "");
  assert.equal(walk(container).some((el) => el.getAttribute("data-on") === "1"), false);
  const plain = codesOf(container)[0];
  select(container, plain, 0);
  assert.equal(copyFrom(container).value, "plain");
});

test("an unavailable address shows the reason and does not invent lines or a path", () => {
  for (const reason of ["revision-changed", "incomplete-range", "unavailable-address", "no-git"]) {
    const container = host();
    mountMaterial(container, address(), { status: "unavailable", reason, message: `cause:${reason}` }, "full", () => {});
    const status = only(container, (el) => has(el, "material-status"));
    assert.equal(status.getAttribute("data-reason"), reason);
    assert.equal(status.textContent, `cause:${reason}`);
    assert.equal(walk(container).some((el) => has(el, "material-code") || has(el, "material-path")), false);
    assert.equal(copyFrom(container).value, null);
    assert.equal(copyFrom(container).prevented, false);
  }
});

test("loading is a stable empty placeholder, and update replaces it with the lines", () => {
  const boxOf = (block) => {
    const container = host();
    mountMaterial(container, address({ block }), { status: "loading" }, "full", () => {});
    const box = only(container, (el) => has(el, "material-loading"));
    return { rows: box.getAttribute("data-rows"), style: box.getAttribute("style"), text: box.textContent };
  };
  const first = boxOf("C1");
  assert.deepEqual(first, boxOf("E1"));
  assert.equal(first.rows, "8");
  assert.match(first.style, /min-height/);
  assert.equal(first.text, "");

  const container = host();
  const handle = mountMaterial(container, address(), { status: "loading" }, "full", () => {});
  assert.equal(container.added, container.removed);
  handle.update(address(), lines(), "full", () => {});
  assert.equal(walk(container).some((el) => has(el, "material-loading")), false);
  const ready = codesOf(container);
  select(container, ready[0], 0, ready[2], ready[2].textContent.length);
  assert.equal(copyFrom(container).value, "alpha\nbeta\nomega");
  assert.equal(container.added, 1);
  assert.equal(container.removed, 0);
});

test("selectedCode preserves real empty lines, tabs, spaces, and normalizes CRLF in both compact and full modes", () => {
  const payload = lines({
    range: { a: 1, b: 5 },
    segments: [{
      start: 1,
      lines: [
        { n: 1, text: "alpha\r" },
        { n: 2, text: "" },
        { n: 3, text: "\t  indented  \r" },
        { n: 4, text: "" },
        { n: 5, text: "omega" },
      ],
    }],
  });
  for (const mode of ["compact", "full"]) {
    const container = host();
    mountMaterial(container, address({ range: { a: 1, b: 5 } }), payload, mode, () => {});
    const cs = codesOf(container);
    select(container, cs[0], 0, cs[4], cs[4].textContent.length);
    assert.equal(copyFrom(container).value, "alpha\n\n\t  indented  \n\nomega", `mode=${mode}`);
    // Minimal repro: ["alpha", "", "omega"] -> "alpha\n\nomega"
    const three = host();
    mountMaterial(three, address({ range: { a: 1, b: 3 } }), lines({
      range: { a: 1, b: 3 },
      segments: [{ start: 1, lines: [{ n: 1, text: "alpha" }, { n: 2, text: "" }, { n: 3, text: "omega" }] }],
    }), mode, () => {});
    const tcs = codesOf(three);
    select(three, tcs[0], 0, tcs[2], tcs[2].textContent.length);
    assert.equal(copyFrom(three).value, "alpha\n\nomega", `3-line empty middle mode=${mode}`);
  }
});

test("explanation html is inline, so the page theme reaches it, and no srcdoc frame is created", () => {
  const html = '<p>Пояснення</p><img src="img/chart.png">';
  const container = host();
  mountMaterial(container, address({ block: "E1", range: null, expected: { namespace: "", sourceId: null, path: "", sha: null } }), {
    status: "ready",
    kind: "html",
    title: "Ризик",
    html,
  }, "full", () => {});
  const slot = only(container, (el) => has(el, "material-html"));
  assert.equal(slot.tag, "div");
  assert.equal(slot.innerHTML, html);
  assert.equal(walk(container).some((el) => el.tag === "iframe"), false);
  assert.equal(walk(container).some((el) => el.getAttribute("srcdoc") !== null), false);
  assert.match(only(container, (el) => has(el, "material-title")).textContent, /Ризик/);
});

test("active html keeps the server iframe and is not wrapped in a second frame", () => {
  const html = '<iframe class="imported-block" sandbox="allow-scripts allow-popups" referrerpolicy="no-referrer" src="/blocks/cap/p/E1/index.html"></iframe>';
  const container = host();
  mountMaterial(container, address({ block: "E1", range: null, expected: { namespace: "", sourceId: null, path: "", sha: null } }), {
    status: "ready",
    kind: "html",
    title: null,
    html,
  }, "full", () => {});
  const slot = only(container, (el) => has(el, "material-html"));
  assert.equal(slot.innerHTML, html);
  assert.equal((slot.innerHTML.match(/<iframe\b/g) || []).length, 1);
  assert.equal(walk(container).filter((el) => el.tag === "iframe").length, 0);
  assert.equal(walk(container).some((el) => el.getAttribute("srcdoc") !== null), false);
});

test("a copy of a selection is that text, and a copy with no selection is left alone", () => {
  const container = host();
  mountMaterial(container, address(), lines({
    segments: [{ start: 1, lines: [{ n: 1, text: "alpha beta" }, { n: 2, text: "omega" }] }],
  }), "full", () => {});
  const [first, last] = codesOf(container);
  select(container, first, 0, first, 5);
  assert.equal(copyFrom(container).value, "alpha");
  select(container, first, 0, last, last.textContent.length);
  const several = copyFrom(container);
  assert.equal(several.prevented, true);
  assert.equal(several.value, "alpha beta\nomega");
  container.doc.getSelection = () => ({ isCollapsed: true, rangeCount: 0, getRangeAt: () => null });
  assert.equal(copyFrom(container).prevented, false);
  const outside = host();
  select(container, outside, 0, outside, 1);
  assert.equal(copyFrom(container).prevented, false);

  const compact = host();
  mountMaterial(compact, address({ range: { a: 8, b: 9 } }), lines({
    range: { a: 8, b: 9 },
    segments: [{ start: 1, lines: Array.from({ length: 13 }, (_, i) => ({ n: i + 1, text: `L${i + 1}` })) }],
  }), "compact", () => {});
  const line8 = codesOf(compact).find((el) => el.textContent === "L8");
  assert.ok(line8);
  select(compact, line8, 0, line8, line8.textContent.length);
  assert.equal(copyFrom(compact).value, "L8");
});

test("compact keeps three lines around the range and opens the rest of the block on request", () => {
  const container = host();
  const payload = lines({
    range: { a: 8, b: 9 },
    segments: [{ start: 1, lines: Array.from({ length: 13 }, (_, i) => ({ n: i + 1, text: i === 8 ? "    return" : `L${i + 1}` })) }],
  });
  const addr = address({ range: { a: 8, b: 9 } });
  mountMaterial(container, addr, payload, "compact", () => {});
  const nums = () => walk(container).filter((el) => el.getAttribute("data-line") !== null).map((el) => el.getAttribute("data-line"));
  assert.deepEqual(nums(), ["5", "6", "7", "8", "9", "10", "11", "12"]);
  assert.equal(only(container, (el) => has(el, "material-code") && el.textContent.startsWith("    ")).textContent, "    return");
  const gaps = walk(container).filter((el) => has(el, "material-gap")).map((el) => el.textContent);
  assert.deepEqual(gaps, ["⋯ рядки 1–4 пропущено", "⋯ рядок 13 пропущено"]);
  const button = only(container, (el) => el.getAttribute("data-action") === "expand");
  assert.equal(button.textContent, "показати весь блок");
  button.dispatchEvent(new Event("click"));
  assert.deepEqual(nums(), Array.from({ length: 13 }, (_, i) => String(i + 1)));
  assert.equal(walk(container).some((el) => el.getAttribute("data-action") === "expand"), false);

  const full = host();
  mountMaterial(full, addr, payload, "full", () => {});
  assert.deepEqual(walk(full).filter((el) => el.getAttribute("data-line") !== null).map((el) => el.getAttribute("data-line")), Array.from({ length: 13 }, (_, i) => String(i + 1)));
  assert.equal(walk(full).some((el) => el.getAttribute("data-action") === "expand"), false);
  assert.equal(walk(full).some((el) => el.getAttribute("data-action") === "open"), false);
});

test("compact mode has no open control; dispose is repeatable and drops listeners", () => {
  const container = host();
  const doc = container.doc;
  const seen = [];
  const addr = address();
  const handle = mountMaterial(container, addr, lines(), "compact", (next) => seen.push(next));
  assert.equal(walk(container).some((el) => el.getAttribute("data-action") === "open"), false);
  assert.equal(seen.length, 0);

  handle.update(address({ block: "E1", range: null }), { status: "loading" }, "compact", () => seen.push("update"));
  assert.equal(walk(container).some((el) => el.getAttribute("data-action") === "open"), false);
  const retired = doc.elements.filter((el) => !walk(container).includes(el));
  for (const el of retired) assert.equal(el.added, el.removed, el.tag);

  handle.update(addr, lines(), "full", () => {});
  assert.equal(walk(container).some((el) => el.getAttribute("data-action") === "open"), false);

  const full = host();
  mountMaterial(full, addr, lines(), "full", () => { throw new Error("full mode has no open control"); });
  assert.equal(walk(full).some((el) => el.getAttribute("data-action") === "open"), false);

  handle.dispose();
  handle.dispose();
  assert.equal(container.children.length, 0);
  assert.equal(copyFrom(container).value, null);
  handle.update(addr, lines(), "compact", () => seen.push("resurrected"));
  assert.equal(container.children.length, 0);
  assert.equal(seen.includes("resurrected"), false);
  assert.equal(container.added, container.removed);
  for (const el of doc.elements) assert.equal(el.added, el.removed, el.tag);
});

test("two mounts show different lines and do not share a listener", () => {
  const left = host();
  const right = host();
  mountMaterial(left, address(), lines(), "full", () => {});
  mountMaterial(right, address({ block: "ns/C1", range: { a: 10, b: 10 } }), lines({
    path: "shop/other.py",
    range: { a: 10, b: 10 },
    segments: [{ start: 10, lines: [{ n: 10, text: "other-line" }] }],
  }), "full", () => {});
  const leftCodes = codesOf(left);
  select(left, leftCodes[0], 0, leftCodes[leftCodes.length - 1], leftCodes[leftCodes.length - 1].textContent.length);
  const rightCode = codesOf(right)[0];
  select(right, rightCode, 0, rightCode, rightCode.textContent.length);
  assert.equal(copyFrom(left).value, "alpha\nbeta\nomega");
  assert.equal(copyFrom(right).value, "other-line");
  assert.equal(only(right, (el) => has(el, "material-path")).textContent, "shop/other.py");
  assert.notEqual(left.doc, right.doc);
});

test("folded lists show the rows they were given and stay closed", () => {
  const link = (id, labels) => ({
    id, from: "Q1", to: id.split("→")[1].split(":")[0], range: null, labels, origins: ["refs"], navOnly: false,
  });
  const item = (id, dir, other, lines, status, labels) => ({
    link: { ...link(id, labels), range: lines },
    dir, other, lines, status,
  });
  const lists = {
    outgoing: [
      item("Q1→C1:20-22", "out", "C1", { a: 20, b: 22 }, "in-article", ["межа знижки"]),
      item("Q1→T1:14-15", "out", "T1", { a: 14, b: 15 }, "in-collection", ["тест на суму кошика"]),
    ],
    incoming: [
      item("E1→Q1", "in", "E1", null, "in-article", ["питання"]),
    ],
  };
  const container = host();
  const handle = mountMaterial(container, address({ block: "Q1", range: null }), lines(), "full", () => {}, lists);
  const details = only(container, (el) => el.tag === "details");
  assert.equal(details.getAttribute("open"), null);
  assert.equal(only(container, (el) => el.tag === "summary").textContent, "Вхідні 1 · Вихідні 2");
  const buttons = walk(container).filter((el) => has(el, "material-link")).map((el) => el.textContent);
  assert.deepEqual(buttons, [
    "питання · у статті",
    "межа знижки · 20–22 · у статті",
    "тест на суму кошика · 14–15 · у колекції",
  ]);
  const codes = codesOf(container);
  select(container, codes[0], 0, codes[0], 5);
  assert.equal(copyFrom(container).value, "alpha");
  handle.update(address({ block: "Q1", range: null }), lines(), "full", () => {});
  assert.equal(only(container, (el) => el.tag === "summary").textContent, "Вхідні 1 · Вихідні 2");
  handle.update(address({ block: "Q1", range: null }), lines(), "full", () => {}, null);
  assert.equal(walk(container).some((el) => el.tag === "details"), false);
});

test("a membership update leaves the open list, focus target and code in place", () => {
  const container = host(), addr = address(), payload = lines();
  const lists = status => ({ incoming: [], outgoing: [{
    link: { id: "C1→E1", from: "C1", to: "E1", range: null, labels: ["order"], origins: ["refs"], navOnly: false },
    dir: "out", other: "E1", lines: null, status,
  }] });
  const h = mountMaterial(container, addr, payload, "full", () => {}, lists("in-collection"));
  const details = only(container, el => el.tag === "details");
  details.setAttribute("open", "");
  const button = only(container, el => has(el, "material-link"));
  const code = codesOf(container)[0];
  h.update(addr, payload, "full", () => {}, lists("off-collection"));
  assert.ok(only(container, el => el.tag === "details") === details, "list was remounted");
  assert.ok(codesOf(container)[0] === code);
  assert.ok(only(container, el => has(el, "material-link")) === button);
  assert.equal(button.getAttribute("data-status"), "off-collection");
  assert.match(button.textContent, /поза колекцією/);
});

// A host that can find the html slot and the chips in it, as the browser does: enough for armTextLinks.
class LinkDoc extends HostDoc {
  createElement(tag) { const el = new LinkEl(tag, this); this.elements.push(el); return el; }
}
class LinkEl extends HostEl {
  querySelector(sel) { return sel === ".material-html" ? walk(this).find((el) => has(el, "material-html")) ?? null : null; }
  querySelectorAll(sel) {
    if (sel !== "span.ref[data-ref], i.bid") return [];
    this.chips ??= Array.from(this.innerHTML.matchAll(/<span class="ref" data-ref="([^"]*)">[^<]*<\/span>|<i class="bid">([^<]*)<\/i>/g), (m) => {
      const chip = new LinkEl(m[1] !== undefined ? "span" : "i", this.doc);
      if (m[1] !== undefined) chip.setAttribute("data-ref", m[1]);
      else chip.textContent = m[2];
      return chip;
    });
    return this.chips;
  }
}

test("text links and see chips get the edge id of the link model, read by the one address grammar", () => {
  const html = '<span class="ref" data-ref="C1:20-22">C1 · 20–22</span> <span class="ref" data-ref="C1:7">C1 · 7</span>' +
    ' <span class="ref" data-ref="ns/C3">ns/C3</span> <i class="bid">ns/C1</i> <span class="ref" data-ref="C1:0">x</span>' +
    ' <span class="ref" data-ref="C1:9-3">x</span> <span class="ref" data-ref="nope">x</span>' +
    ` <span class="ref" data-ref="C1:${"9".repeat(400)}">x</span>`;
  const container = new LinkEl("div", new LinkDoc());
  mountMaterial(container, address({ block: "Q1", range: null, expected: { namespace: "", sourceId: null, path: "", sha: null } }), {
    status: "ready", kind: "html", title: null, html,
  }, "full", () => {});
  const slot = only(container, (el) => has(el, "material-html"));
  assert.deepEqual(slot.chips.map((c) => c.getAttribute("data-link")), ["Q1→C1:20-22", "Q1→C1:7-7", "Q1→ns/C3", "Q1→ns/C1", null, null, null, null]);
  for (const c of slot.chips.slice(0, 4)) {
    assert.equal(c.getAttribute("role"), "button");
    assert.equal(c.getAttribute("tabindex"), "0");
    assert.equal(c.getAttribute("data-dir"), "out");
  }
});
