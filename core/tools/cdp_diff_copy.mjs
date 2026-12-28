// Browser CDP verification of unified Diff display, side-aware navigation (A11/A12), real clipboard copy
// (CRLF -> single LF, tabs, spaces, empty lines, partial selection across nested token <span>s, zero gutter/markers),
// and optional visual screenshots (light, dark, narrow, split).
//   node core/tools/cdp_diff_copy.mjs [--shots <dir>]
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pageData, renderPage, renderSplit } from "../lib/render.mjs";
import { WORK, launch, connect, openClean, results, sleep } from "./cdp.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const expectedFixture = JSON.parse(readFileSync(join(ROOT, "core/test/fixtures/diff-pair/expected-models.json"), "utf8"));
const template = readFileSync(join(ROOT, "core/template.html"), "utf8");
const splitTemplate = readFileSync(join(ROOT, "core/split.html"), "utf8");

const shotsIdx = process.argv.indexOf("--shots");
const shotsDir = shotsIdx >= 0 && process.argv[shotsIdx + 1] ? resolve(process.argv[shotsIdx + 1]) : null;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

// Build synthetic PageData combining D1 (Git), D2 (frozen), D6 (EOF), D7 (CRLF), D9 (rename), D10 (pure rename),
// D11 (mode-only), a TSX code block with empty lines + tabs + CRLF, and comment Q1 with A11/A12 Diff links.
function buildSyntheticDiffPage(lang = "en") {
  const mkDiff = (id, title) => ({ id, kind: "diff", ...(title ? { title } : {}), refs: [], ...expectedFixture.models[id] });
  const model = {
    review: { id: "diff-copy-demo", title: "Diff, Prism & Copy Demo", storageKey: "diff-copy-demo" },
    sources: {},
    authors: { reviewer: { key: "reviewer", name: "Reviewer" } },
    groups: {},
    blocks: [
      mkDiff("D1", "svc/jobs.py (Git)"),
      mkDiff("D2", "svc/jobs.py (Frozen)"),
      mkDiff("D6"),
      mkDiff("D7"),
      mkDiff("D9"),
      mkDiff("D10"),
      mkDiff("D11"),
      {
        id: "C1", kind: "code", title: "List.tsx", path: "src/List.tsx", lang: "tsx", refs: [],
        segments: [{
          start: 1,
          lines: [
            { n: 1, text: "export function List({ items, ready }: Props) {\r" },
            { n: 2, text: "" },
            { n: 3, text: "\tconst ok = items.length < 1000;  \r" },
            { n: 4, text: '  return <ul className="list" aria-busy={!ready}><Badge<string> text="hi" /></ul>;' },
            { n: 5, text: "}" },
          ],
        }],
      },
      {
        id: "Q1", kind: "comment", author: "reviewer", label: "Check removed", refs: [],
        body: {
          format: "html",
          inline:
            '<p>Removed check (range form): <span class="ref" data-ref="D1:base:121-121">D1 · base 121</span></p>' +
            '<p>Filler paragraph for two chip heights.</p>' +
            '<p>Removed check (single form): <span class="ref" data-ref="D1:base:121">D1 · base 121</span></p>' +
            '<p>New action: <span class="ref" data-ref="D1:head:121">D1 · head 121</span></p>',
        },
      },
    ],
    links: [
      { from: "Q1", to: "D1", side: "base", a: 121, b: 121, label: "b1", origin: "inline" },
      { from: "Q1", to: "D1", side: "base", a: 121, b: 121, label: "b2", origin: "inline" },
      { from: "Q1", to: "D1", side: "head", a: 121, b: 121, label: "h1", origin: "inline" },
    ],
    tours: [],
    layout: null,
    arrange: { rows: [["Q1", "D1", "C1"], ["D2", "D7", "D6"], ["D9", "D10", "D11"]], columns: [], near: [] },
  };
  const { data, errors } = pageData(model, { lang });
  if (errors.length) throw new Error(errors.join("\n"));
  const tpl = lang === "en" ? template.replace('<html lang="uk">', '<html lang="en" data-static-review>') : template;
  return { html: renderPage(tpl, data), splitHtml: renderSplit(splitTemplate, data) };
}

const dir = mkdtempSync(join(WORK, "diff-copy-"));
const { html, splitHtml } = buildSyntheticDiffPage("en");
const pageFile = join(dir, "index.html");
writeFileSync(pageFile, html);
writeFileSync(join(dir, "split.html"), splitHtml);

const R = results();
const { chrome, first } = await launch(0, "diff-copy");

async function saveShot(send, name) {
  if (!shotsDir) return;
  const res = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(shotsDir, name), Buffer.from(res.result.data, "base64"));
}

try {
  const P = await connect(first);
  const { ev, send, key, click } = P;
  R.check("diff demo opens clean", await openClean(P, pathToFileURL(pageFile).href));

  // 1. Unified Diff DOM invariants: data-row, no data-line on diff, legend has added + removed, pure rename & mode-only notices.
  const domCheck = await ev(`(() => {
    const d1 = document.getElementById('b-D1');
    const d10 = document.getElementById('b-D10');
    const d11 = document.getElementById('b-D11');
    const d6 = document.getElementById('b-D6');
    const legend = document.getElementById('legend').textContent;
    return {
      hasB121: Boolean(d1.querySelector('[data-row="b121"]')),
      hasH121: Boolean(d1.querySelector('[data-row="h121"]')),
      diffDataLines: d1.querySelectorAll('[data-line]').length,
      legendAdded: /added/i.test(legend),
      legendRemoved: /removed/i.test(legend),
      d10Empty: Boolean(d10.querySelector('.diff-empty')) && d10.querySelectorAll('[data-row]').length === 0,
      d11Empty: Boolean(d11.querySelector('.diff-empty')) && d11.querySelectorAll('[data-row]').length === 0,
      d6Eof: Boolean(d6.querySelector('.seglabel.eof')),
      tsxSpans: document.querySelectorAll('#b-C1 .code span').length,
    };
  })()`);
  R.check("unified Diff DOM, legend (added/removed), EOF, pure rename, mode-only, and TSX Prism tokens rendered",
    domCheck.hasB121 && domCheck.hasH121 && domCheck.diffDataLines === 0 &&
    domCheck.legendAdded && domCheck.legendRemoved && domCheck.d10Empty && domCheck.d11Empty && domCheck.d6Eof && domCheck.tsxSpans > 5,
    JSON.stringify(domCheck));

  // 2. A11 & A12 on Diff: 3 chips at 3 distinct heights; base:121-121 and base:121 land on b121, head:121 lands on h121;
  // clicking each of the 3 tags flashes its own chip!
  await ev("fit(['Q1', 'D1']); 1");
  await sleep(350);
  const geo = await ev(`(() => {
    const chips = [...document.querySelectorAll('#b-Q1 .ref')].map(e => { const r = e.getBoundingClientRect(); return { ref: e.dataset.ref, y: r.top + r.height / 2 }; });
    const starts = [...document.querySelectorAll('#wires .hitend[data-side="comment"]')].map(e => { const r = e.getBoundingClientRect(); return { ti: +e.dataset.ti, y: r.top + r.height / 2 }; });
    const ends = [...document.querySelectorAll('#wires .hitend[data-side="code"]')].map(e => { const r = e.getBoundingClientRect(); return { ti: +e.dataset.ti, y: r.top + r.height / 2 }; });
    return { chips, starts, ends };
  })()`);
  R.check("Diff A11: 3 arrows start beside their own 3 chips and base:121 vs head:121 end at 2 distinct rows",
    geo.starts.length === 3 &&
    Math.abs(geo.starts[0].y - geo.chips[0].y) < 12 &&
    Math.abs(geo.starts[1].y - geo.chips[1].y) < 12 &&
    Math.abs(geo.starts[2].y - geo.chips[2].y) < 12 &&
    Math.abs(geo.ends[0].y - geo.ends[1].y) < 2 &&
    Math.abs(geo.ends[2].y - geo.ends[0].y) > 8,
    JSON.stringify(geo));

  // A12: click each of the 3 tags on D1 -> "Go to comment Q1" -> flashes own chip 0, 1, 2!
  const tagCount = await ev("document.querySelectorAll('#b-D1 .tag[data-t=\"Q1\"]').length");
  R.check("D1 carries 3 tags for Q1 (2 on b121, 1 on h121)", tagCount === 3, String(tagCount));
  for (let k = 0; k < tagCount; k++) {
    await key("Escape");
    // Wait for any previous goTo animation to finish, then frame Q1 + D1 cleanly.
    for (let i = 0, last = ""; i < 40; i++) {
      await sleep(50);
      const v = await ev("`${view.x},${view.y},${view.s}`");
      if (v === last) break;
      last = v;
    }
    await ev("fit(['Q1', 'D1']); 1");
    await sleep(100);
    await ev("document.querySelectorAll('#b-Q1 .ref').forEach(c => c.classList.remove('flash')); 1");
    const pt = await ev(`(() => { const e = document.querySelectorAll('#b-D1 .tag[data-t="Q1"]')[${k}], r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, ref: e.dataset.ref }; })()`);
    await click(pt.x, pt.y);
    const btn = await ev("(() => { const m = document.getElementById('arrowmenu'); if (!m.classList.contains('open')) return null; const b = [...m.querySelectorAll('button')].find(b => /Q1/.test(b.textContent)); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    R.check(`Diff A12 tag ${k} (${pt.ref}): menu offers Q1`, Boolean(btn));
    if (btn) {
      await click(btn.x, btn.y);
      let lit = [];
      for (let t = 0; t < 80 && !lit.length; t++) {
        await sleep(50);
        lit = await ev("[...document.querySelectorAll('#b-Q1 .ref')].map((c, i) => c.classList.contains('flash') ? i : -1).filter(i => i >= 0)");
      }
      R.check(`Diff A12 tag ${k} (${pt.ref}): returns to and flashes own chip ${k}`, lit.length === 1 && lit[0] === k, JSON.stringify({ lit, k }));
    }
  }
  await key("Escape");

  // 3. Clean Copy in Copy mode:
  //    (a) C1 (TSX with CRLF, empty line 2, leading tab + trailing spaces on line 3, nested token <span>s on line 4)
  //    (b) Partial selection starting mid-token on line 1 and ending mid-token on line 4
  //    (c) D7 (Diff with CRLF + +/- markers + dual line numbers)
  await key("KeyC");
  const copyResults = await ev(`(() => {
    const runCopy = (startNode, startOff, endNode, endOff) => {
      const r = document.createRange();
      r.setStart(startNode, startOff);
      r.setEnd(endNode, endOff);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      const dt = new DataTransfer();
      document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
      return dt.getData('text/plain');
    };
    // (a) Full lines 1..5 of C1 (CRLF normalized, real empty line 2 preserved, tab + trailing spaces preserved)
    const c1Lines = [...document.querySelectorAll('#b-C1 .ln .code')];
    const fullC1 = runCopy(c1Lines[0], 0, c1Lines[4], c1Lines[4].childNodes.length);

    // (b) Partial selection between nested <span> text nodes on line 1 ("function") to line 4 ("Badge")
    const textNodes = el => { const out = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) out.push(n); return out; };
    const t1 = textNodes(c1Lines[0]).find(n => n.nodeValue.includes('function'));
    const t4 = textNodes(c1Lines[3]).find(n => n.nodeValue.includes('Badge'));
    const partialC1 = runCopy(t1, 2, t4, 3);

    // (c) D7 (CRLF diff): zero line numbers, zero +/- markers, single LF between rows!
    const d7Lines = [...document.querySelectorAll('#b-D7 .ln .code')];
    const fullD7 = runCopy(d7Lines[0], 0, d7Lines[3], d7Lines[3].childNodes.length);

    return { fullC1, partialC1, fullD7 };
  })()`);
  R.check("Copy C1 preserves empty line, tab, trailing spaces, and normalizes CRLF -> single LF without numbers/markers",
    copyResults.fullC1 === 'export function List({ items, ready }: Props) {\n\n\tconst ok = items.length < 1000;  \n  return <ul className="list" aria-busy={!ready}><Badge<string> text="hi" /></ul>;\n}',
    JSON.stringify(copyResults.fullC1));
  R.check("Copy C1 partial selection across nested <span> tokens and empty line is exact",
    copyResults.partialC1 === 'nction List({ items, ready }: Props) {\n\n\tconst ok = items.length < 1000;  \n  return <ul className="list" aria-busy={!ready}><Bad',
    JSON.stringify(copyResults.partialC1));
  R.check("Copy D7 (CRLF unified diff) drops dual numbers and +/- markers with single LF",
    copyResults.fullD7 === "a = 1\nb = 2\nb = 20\nc = 3",
    JSON.stringify(copyResults.fullD7));
  await key("Escape");

  // 4. Visual screenshots (light, dark, narrow) if --shots was provided
  await ev("fit(['Q1', 'D1', 'C1']); 1");
  await sleep(300);
  await ev("document.documentElement.dataset.theme = 'light'; 1");
  await sleep(150);
  await saveShot(send, "diff-light.png");
  await ev("document.documentElement.dataset.theme = 'dark'; 1");
  await sleep(150);
  await saveShot(send, "diff-dark.png");
  await send("Emulation.setDeviceMetricsOverride", { width: 480, height: 800, deviceScaleFactor: 1, mobile: false });
  await ev("document.documentElement.dataset.theme = 'light'; fit(['D1']); 1");
  await sleep(250);
  await saveShot(send, "diff-narrow.png");

  R.check("no page exceptions", P.exceptions.length === 0, P.exceptions.join(" | "));
  P.ws.close();
} catch (e) { R.error(e); }
finally {
  const ok = R.print();
  chrome.kill();
  process.exitCode = ok ? 0 : 1;
}
