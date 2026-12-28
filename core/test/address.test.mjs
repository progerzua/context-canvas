// The block address model (core/state/address.ts): one grammar for refs, [[…]] marks, markup, tour focus and the
// page's arrows, and the internal side-aware contract a diff block will use.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readReference, readExactReference, parseReference, fromWritten, formatReference, formatWritten, splitGid, qualify,
  rangeKey, rangeLabel, readFocus, toFocusEntry, fromFocusEntry, scanMarks, replaceInlineMarks, markupRefs, qualifyMarkup,
  checkFor, fitFor, lineKey,
} from "../state/dist/address.js";

test("readReference reads every written form into the old { block, ns?, a?, b? } shape", () => {
  assert.deepEqual(readReference("C3"), { block: "C3" });
  assert.deepEqual(readReference("C3:10"), { block: "C3", a: 10, b: 10 });
  assert.deepEqual(readReference("C3:10-12"), { block: "C3", a: 10, b: 12 });
  assert.deepEqual(readReference("shop-money/C3:10-12"), { block: "shop-money/C3", ns: "shop-money", a: 10, b: 12 });
  assert.deepEqual(readReference("ns/C3"), { block: "ns/C3", ns: "ns" });
  // as written: trimmed, leading zeros read as numbers, a reversed range still reads (the caller reports it)
  assert.deepEqual(readReference("  C3:10 "), { block: "C3", a: 10, b: 10 });
  assert.deepEqual(readReference("C3:010"), { block: "C3", a: 10, b: 10 });
  assert.deepEqual(readReference("C3:12-10"), { block: "C3", a: 12, b: 10 });
  assert.deepEqual(readReference("C3:0"), { block: "C3", a: 0, b: 0 });
});

test("readReference refuses what is no address", () => {
  for (const s of ["", "c3", "C", "3", "C3:", "C3:a", "C3:1-", "C3:1-2-3", "C3 :1", "Ns/C3", "/C3", "ns/", "ns//C3", "C3:1|x", "see:C3", "C3:-1"]) {
    assert.equal(readReference(s), null, s);
  }
  for (const v of [undefined, null, 3, ["C3"], { block: "C3" }]) assert.equal(readReference(v), null);
});

test("readExactReference: a markup value must be the address with nothing around it", () => {
  assert.deepEqual(readExactReference("C3:10"), { block: "C3", a: 10, b: 10 });
  assert.equal(readExactReference(" C3:10"), null);
  assert.equal(readExactReference("C3:10 "), null);
});

test("parseReference gives the model with a ≤ b, or why not", () => {
  assert.deepEqual(parseReference("C3"), { ok: true, ref: { kind: "whole", block: "C3" } });
  assert.deepEqual(parseReference("ns/C3:4-9"), { ok: true, ref: { kind: "lines", block: "ns/C3", a: 4, b: 9 } });
  assert.deepEqual(parseReference("C3:7"), { ok: true, ref: { kind: "lines", block: "C3", a: 7, b: 7 } });
  assert.deepEqual(parseReference("C3:9-4"), { ok: false, error: "reversed" });
  assert.deepEqual(parseReference("nope"), { ok: false, error: "syntax" });
  assert.deepEqual(fromWritten({ block: "C3", a: 2, b: 1 }), { ok: false, error: "reversed" });
});

test("formatReference is canonical: equal addresses, equal text; it round-trips canonical forms", () => {
  for (const s of ["C3", "C3:10", "C3:10-12", "ns/C3", "ns/C3:1-2"]) {
    const p = parseReference(s);
    assert.ok(p.ok);
    assert.equal(formatReference(p.ref), s);
  }
  // non-canonical writings of the same address format the same
  for (const s of ["C3:10-10", "C3:010", " C3:10 "]) {
    const p = parseReference(s);
    assert.ok(p.ok);
    assert.equal(formatReference(p.ref), "C3:10", s);
  }
  assert.equal(formatWritten({ block: "C3", a: 4, b: 4 }), "C3:4");
  assert.equal(formatWritten({ block: "C3" }), "C3");
});

test("splitGid and qualify: the namespace of a gid, and a local address seen from the project", () => {
  assert.deepEqual(splitGid("C1"), { ns: "", id: "C1" });
  assert.deepEqual(splitGid("money/C1"), { ns: "money", id: "C1" });
  assert.deepEqual(qualify({ kind: "lines", block: "C1", a: 8, b: 8 }, "money"), { kind: "lines", block: "money/C1", a: 8, b: 8 });
  assert.deepEqual(qualify({ kind: "whole", block: "shop/C1" }, "money"), { kind: "whole", block: "shop/C1" });
  assert.deepEqual(qualify({ kind: "whole", block: "C1" }, ""), { kind: "whole", block: "C1" });
});

test("rangeKey is the edge-id form (13-13); rangeLabel is the reader's form (8, 8–9)", () => {
  assert.equal(rangeKey({ a: 13, b: 13 }), "13-13");
  assert.equal(rangeKey({ a: 2, b: 5 }), "2-5");
  assert.equal(rangeLabel({ a: 8, b: 8 }), "8");
  assert.equal(rangeLabel({ a: 8, b: 9 }), "8–9");
});

test("tour focus: an address string or the prototype's tuple in; the page data's gid or [gid, a, b] out", () => {
  assert.deepEqual(readFocus("C3:10-20"), { block: "C3", a: 10, b: 20 });
  assert.deepEqual(readFocus("E1"), { block: "E1" });
  assert.deepEqual(readFocus(["C3", 10, 20]), { block: "C3", a: 10, b: 20 });
  // the tuple is taken as it is (the block is checked against the description later, the order by the caller)
  assert.deepEqual(readFocus(["anything", 3, 1]), { block: "anything", a: 3, b: 1 });
  for (const f of [["C3", 10], ["C3", "10", 20], ["C3", 1.5, 2], [3, 1, 2], ["C3", 1, 2, 3], {}, 7, "c3"]) assert.equal(readFocus(f), null, JSON.stringify(f));
  assert.equal(toFocusEntry({ block: "E1" }), "E1");
  assert.deepEqual(toFocusEntry({ block: "C3", a: 10, b: 20 }), ["C3", 10, 20]);
  assert.deepEqual(fromFocusEntry("E1"), { kind: "whole", block: "E1" });
  assert.deepEqual(fromFocusEntry(["C3", 10, 20]), { kind: "lines", block: "C3", a: 10, b: 20 });
});

test("scanMarks finds [[…]], [[see:…]], data-ref markup and bid chips in the order of the text, as written", () => {
  const body = 'a <i class="bid">C2</i> [[C1:2-3|range]] <span class="ref" data-ref="C2:1">x</span> [[see:C2]] [[ C2:4 |pad]] [[C1]]';
  assert.deepEqual(scanMarks(body).map(({ at, ...m }) => m), [
    { form: "bid", text: "C2" },
    { form: "inline", text: "C1:2-3", label: "range" },
    { form: "markup", text: "C2:1" },
    { form: "see", text: "C2" },
    { form: "inline", text: " C2:4 ", label: "pad" },
    { form: "inline", text: "C1" },
  ]);
  const ats = scanMarks(body).map(m => m.at);
  assert.deepEqual(ats, [...ats].sort((x, y) => x - y));
  assert.equal(scanMarks(body)[1].at, body.indexOf("[[C1:2-3"));
});

test("replaceInlineMarks rewrites [[…]] only, telling see and label apart", () => {
  const out = replaceInlineMarks("[[C1]] [[see:C2]] [[C3:4|t]] [[C4:5|]] data-ref=\"C5\"", (t, see, label) => `<${t}|${see}|${label}>`);
  assert.equal(out, '<C1|false|undefined> <C2|true|undefined> <C3:4|false|t> <C4:5|false|> data-ref="C5"');
});

test("markupRefs lists data-ref values as written, in order", () => {
  const html = '<span data-ref="C1:2">a</span><b data-ref=" C2">';
  assert.deepEqual(markupRefs(html), [{ at: html.indexOf('data-ref="C1'), text: "C1:2" }, { at: html.indexOf('data-ref=" C2'), text: " C2" }]);
});

test("qualifyMarkup gives a namespace to local markup addresses and chip labels only", () => {
  const html = '<span class="ref" data-ref="C1:8">C1 · 8</span> x <span class="ref" data-ref="C2">C2</span> <i class="bid">C3</i> <b data-ref="shop/C1:2"></b> <b data-ref=" C4"></b> <b data-ref="C5:01-2"></b>';
  assert.equal(qualifyMarkup(html, "money"),
    '<span class="ref" data-ref="money/C1:8">money/C1 · 8</span> x <span class="ref" data-ref="money/C2">money/C2</span> <i class="bid">money/C3</i> <b data-ref="shop/C1:2"></b> <b data-ref=" C4"></b> <b data-ref="money/C5:01-2"></b>');
  assert.equal(qualifyMarkup(html, ""), html);
  assert.equal(qualifyMarkup("", "money"), "");
});

test("checkFor: an address against the line model of the block it names", () => {
  const whole = { kind: "whole", block: "D1" };
  const lines = { kind: "lines", block: "D1", a: 121, b: 121 };
  const base = { kind: "side-lines", block: "D1", side: "base", a: 121, b: 121 };
  // code and text: one numbering, C1:121 keeps working
  assert.equal(checkFor(lines, "lines"), null);
  assert.equal(checkFor(whole, "lines"), null);
  assert.equal(checkFor(base, "lines"), "unexpected-side");
  // a side-aware block: a line without its side is refused, the whole block is fine
  assert.equal(checkFor(lines, "sides"), "needs-side");
  assert.equal(checkFor(whole, "sides"), null);
  assert.equal(checkFor(base, "sides"), null);
  assert.equal(checkFor({ ...base, side: "head" }, "sides"), null);
  // explain, comment: no lines at all
  assert.equal(checkFor(lines, "none"), "no-lines");
  assert.equal(checkFor(base, "none"), "no-lines");
  assert.equal(checkFor(whole, "none"), null);
  assert.equal(fitFor(lines, "sides"), null);
  assert.equal(fitFor(base, "sides"), base);
});

test("lineKey: base 121 and head 121 of one block are different rows; side null is one numbering", () => {
  assert.notEqual(lineKey("D1", "base", 121), lineKey("D1", "head", 121));
  assert.notEqual(lineKey("D1", null, 121), lineKey("D1", "head", 121));
  assert.notEqual(lineKey("D1", null, 12), lineKey("D11", null, 2));
  assert.notEqual(lineKey("ns/D1", null, 1), lineKey("ns", null, 1));
  assert.equal(lineKey("D1", "head", 121), lineKey("D1", "head", 121));
});

test("no written syntax produces a side-aware address", () => {
  for (const s of ["D1:base:121", "D1:head:121", "D1:base:1-2"]) {
    assert.equal(readReference(s), null, s);
    assert.deepEqual(parseReference(s), { ok: false, error: "syntax" });
  }
});
