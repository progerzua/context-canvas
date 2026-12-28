// Scoped DOM shell and visual rendering helpers: zero document.getElementById / global selectors.
// Every element lookup is scoped to the CanvasInstance's own root container via CanvasDomRefs.
import { english, initEnglishControls } from "./static-ui.js";
import { escHtml, highlight, renderTokensHtml, stripTrailingCr } from "./pure/highlight.js";
import { scopeSvgIds } from "./pure/svg.js";
import { linesIn, refChips, tagsFor } from "./line-locator.js";
import { tagMarkup } from "./pure/targets.js";
import type { BlockData, DiffBlockData, DiffRowData, PageData, PinData, Pos, TargetRef } from "./pure/types.js";

export interface CanvasDomRefs {
  root: HTMLElement;
  viewport: HTMLElement;
  world: HTMLElement;
  wires: SVGSVGElement;
  pinsLayer: HTMLElement;
  toolbar: HTMLElement;
  title: HTMLElement;
  tours: HTMLElement;
  modeButtons: HTMLButtonElement[];
  lockBtn: HTMLButtonElement | null;
  backBtn: HTMLButtonElement;
  fitBtn: HTMLButtonElement;
  blocksBtn: HTMLButtonElement;
  splitBtn: HTMLButtonElement;
  zoomLabel: HTMLElement;
  exportBtn: HTMLButtonElement;
  resetBtn: HTMLButtonElement;
  ovBtn: HTMLButtonElement;
  legend: HTMLElement;
  commit: HTMLElement;
  banner: HTMLElement;
  starthint: HTMLElement;
  arrowmenu: HTMLElement;
  notice: HTMLElement;
  blockpanel: HTMLElement;
  blockfilter: HTMLInputElement;
  blocklist: HTMLElement;
  blockempty: HTMLElement;
  tour: HTMLElement;
  tname: HTMLElement;
  tcount: HTMLElement;
  tlist: HTMLButtonElement;
  texit: HTMLButtonElement;
  ttitle: HTMLElement;
  tcap: HTMLElement;
  toursNote: HTMLElement;
  tprev: HTMLButtonElement;
  tnext: HTMLButtonElement;
  steps: HTMLElement;
  pinpanel: HTMLElement;
  copypins: HTMLButtonElement;
  clearpins: HTMLButtonElement;
  pinlist: HTMLElement;
  pinempty: HTMLElement;
}

const SHELL_HTML = `<div data-role="viewport"><div data-role="world"><svg data-role="wires" width="1" height="1"></svg><div data-role="pins"></div></div></div>
<div data-role="toolbar">
  <h1 data-role="title"></h1>
  <span class="tours" role="group" aria-label="Тури" data-role="tours"><span>Тур:</span></span>
  <span class="seg" role="group" aria-label="Режим">
    <button type="button" data-mode="pan" aria-pressed="true">Рух <kbd>Esc</kbd></button>
    <button type="button" data-mode="copy" aria-pressed="false">Копіювання <kbd>C</kbd></button>
    <button type="button" data-mode="pin" aria-pressed="false">Мітки <kbd>P</kbd></button>
  </span>
  <button type="button" data-role="mode-compact" title="Рух, копіювання, мітки">Рух</button>
  <button data-role="lock" type="button" aria-pressed="true" hidden>🔒 Закріплено</button>
  <button data-role="back" type="button" hidden title="Повернутись туди, звідки перейшов по стрілці">↩ Назад <kbd>⌫</kbd></button>
  <button data-role="fit" type="button">Вмістити все <kbd>F</kbd></button>
  <button data-role="blocksbtn" type="button" hidden title="Блоки проєкту, яких немає на цьому канвасі">+ Блок</button>
  <button data-role="split" type="button" title="Дві незалежні панелі тієї самої дошки">⧉ Split <kbd>S</kbd></button>
  <span data-role="zoom">100%</span>
  <span data-role="more-wrap" hidden>
    <button type="button" data-role="more" aria-expanded="false" aria-haspopup="menu">Ще</button>
    <span data-role="more-menu" role="menu"></span>
  </span>
  <button data-role="export" type="button" title="Завантажити layout.json для build.mjs">Експорт розкладки</button>
  <button data-role="reset" type="button">Скинути розкладку</button>
  <button data-role="overlaps" type="button" hidden></button>
  <span class="legend" data-role="legend"></span>
  <span class="hint" data-role="commit"></span>
</div>
<div data-role="banner"></div>
<div data-role="starthint"></div>
<div data-role="arrowmenu" role="menu"></div>
<div data-role="notice" role="status" hidden></div>
<div data-role="blockpanel" hidden role="dialog" aria-label="Блоки проєкту">
  <input data-role="blockfilter" type="search" placeholder="Знайти блок…" autocomplete="off">
  <ul data-role="blocklist"></ul>
  <p data-role="blockempty" hidden></p>
</div>
<div data-role="tour" aria-live="polite">
  <div class="th"><b data-role="tname"></b><span data-role="tcount"></span><span class="sp"></span><button data-role="tlist" type="button">Кроки ▾</button><button data-role="texit" type="button">Вийти <kbd>Esc</kbd></button></div>
  <h3 data-role="ttitle"></h3>
  <p class="cap" data-role="tcap"></p>
  <p class="ours" data-role="tours-note" hidden></p>
  <div class="tnav"><button data-role="tprev" type="button">‹ Назад</button><button data-role="tnext" class="next" type="button">Далі ›</button><span class="hint">← → або пробіл</span></div>
  <ol data-role="steps" hidden></ol>
</div>
<div data-role="pinpanel">
  <h2><span>Мітки</span><button data-role="copypins" type="button">Скопіювати мітки</button><button data-role="clearpins" type="button">Очистити</button></h2>
  <ul data-role="pinlist"></ul>
  <p class="empty" data-role="pinempty">Клікни на полотні, щоб поставити мітку.</p>
</div>`;

function roleEl<T extends Element = HTMLElement>(root: HTMLElement, role: string): T {
  const el = root.querySelector<T>(`[data-role="${role}"]`);
  if (!el) throw new Error(`canvas root is missing [data-role="${role}"]`);
  return el;
}

/**
 * Bind or render the scoped canvas shell inside `root`.
 * - In legacy single-page mode (`legacyDom: true`), binds to the pre-rendered template.html elements.
 * - In embedded/multi-pane mode (`legacyDom: false`), renders fresh DOM with zero global `id` attributes.
 */
export function ensureCanvasDom(root: HTMLElement, paneId: string, legacyDom: boolean): CanvasDomRefs {
  root.classList.add("canvas-root");
  root.dataset.pane = paneId;
  if (!root.hasAttribute("tabindex")) root.tabIndex = -1;
  if (!legacyDom || !root.querySelector('[data-role="viewport"]')) {
    root.innerHTML = SHELL_HTML;
  }
  const toolbar = roleEl(root, "toolbar");
  return {
    root,
    viewport: roleEl(root, "viewport"),
    world: roleEl(root, "world"),
    wires: roleEl<SVGSVGElement>(root, "wires"),
    pinsLayer: roleEl(root, "pins"),
    toolbar,
    title: roleEl(root, "title"),
    tours: roleEl(root, "tours"),
    modeButtons: [...toolbar.querySelectorAll<HTMLButtonElement>(".seg button")],
    lockBtn: toolbar.querySelector<HTMLButtonElement>('[data-role="lock"]'),
    backBtn: roleEl<HTMLButtonElement>(root, "back"),
    fitBtn: roleEl<HTMLButtonElement>(root, "fit"),
    blocksBtn: roleEl<HTMLButtonElement>(root, "blocksbtn"),
    splitBtn: roleEl<HTMLButtonElement>(root, "split"),
    zoomLabel: roleEl(root, "zoom"),
    exportBtn: roleEl<HTMLButtonElement>(root, "export"),
    resetBtn: roleEl<HTMLButtonElement>(root, "reset"),
    ovBtn: roleEl<HTMLButtonElement>(root, "overlaps"),
    legend: roleEl(root, "legend"),
    commit: roleEl(root, "commit"),
    banner: roleEl(root, "banner"),
    starthint: roleEl(root, "starthint"),
    arrowmenu: roleEl(root, "arrowmenu"),
    notice: roleEl(root, "notice"),
    blockpanel: roleEl(root, "blockpanel"),
    blockfilter: roleEl<HTMLInputElement>(root, "blockfilter"),
    blocklist: roleEl(root, "blocklist"),
    blockempty: roleEl(root, "blockempty"),
    tour: roleEl(root, "tour"),
    tname: roleEl(root, "tname"),
    tcount: roleEl(root, "tcount"),
    tlist: roleEl<HTMLButtonElement>(root, "tlist"),
    texit: roleEl<HTMLButtonElement>(root, "texit"),
    ttitle: roleEl(root, "ttitle"),
    tcap: roleEl(root, "tcap"),
    toursNote: roleEl(root, "tours-note"),
    tprev: roleEl<HTMLButtonElement>(root, "tprev"),
    tnext: roleEl<HTMLButtonElement>(root, "tnext"),
    steps: roleEl(root, "steps"),
    pinpanel: roleEl(root, "pinpanel"),
    copypins: roleEl<HTMLButtonElement>(root, "copypins"),
    clearpins: roleEl<HTMLButtonElement>(root, "clearpins"),
    pinlist: roleEl(root, "pinlist"),
    pinempty: roleEl(root, "pinempty"),
  };
}

export function cleanupCanvasDom(root: HTMLElement, legacyDom: boolean): void {
  root.classList.remove("mode-copy", "mode-pin", "far", "touring", "show-hint", "has-pins", "pane");
  if (!legacyDom) {
    root.classList.remove("canvas-root");
    delete root.dataset.pane;
    root.innerHTML = "";
  }
}

export function initToolbar(dom: CanvasDomRefs, data: PageData, updateDocumentTitle = false): void {
  if (english) initEnglishControls(dom);
  if (updateDocumentTitle) document.title = data.review.title;
  dom.title.textContent = data.review.title;
  const tours = data.tours || [];
  dom.tours.innerHTML = english ? "<span>Tour</span>" : "<span>Тур:</span>";
  tours.forEach((t, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.tour = t.id;
    b.textContent = `${i + 1} · ${t.title}`;
    dom.tours.appendChild(b);
  });
  dom.tours.hidden = !tours.length;
  const first = tours[0];
  dom.starthint.textContent = first ? (english ? `Start here · ${first.title}` : `Почни звідси: тур «${first.title}»`) : "";

  const sw = (color: string, text: string): HTMLSpanElement => {
    const s = document.createElement("span");
    s.innerHTML = `<i class="sw" style="background:${color}"></i>`;
    s.append(text);
    return s;
  };
  dom.legend.innerHTML = "";
  const kinds = new Set(data.blocks.map(b => b.kind));
  const hasAdded = data.blocks.some(
    b => (b.kind === "code" && b.segments.some(s => s.lines.some(l => l.added)))
      || (b.kind === "diff" && b.hunks.some(h => h.rows.some(r => r.change === "add"))),
  );
  const hasRemoved = data.blocks.some(
    b => b.kind === "diff" && b.hunks.some(h => h.rows.some(r => r.change === "del")),
  );
  if (hasAdded) dom.legend.append(sw("var(--added-bar)", english ? "added" : "додано"));
  if (hasRemoved) dom.legend.append(sw("var(--removed-bar)", english ? "removed" : "видалено"));
  if (kinds.has("explain")) dom.legend.append(sw("var(--explain)", english ? "explanation" : "пояснення"));
  if (kinds.has("code")) dom.legend.append(sw("var(--code)", english ? "code" : "код"));
  if (kinds.has("diff")) dom.legend.append(sw("var(--code)", english ? "diff" : "зміни"));
  for (const a of data.authors) {
    if (data.blocks.some(b => b.kind === "comment" && b.author === a.key)) {
      dom.legend.append(sw(`var(--au-${a.key})`, a.legend || a.name));
    }
  }
  dom.commit.textContent = data.commitLine;
}

export interface MountBlocksOptions {
  legacyIds?: boolean;
  svgScope?: string;
}

export function mountBlocks(
  blocks: readonly BlockData[],
  targets: readonly TargetRef[],
  world: HTMLElement,
  pinsLayer: HTMLElement,
  isProject: boolean,
  opts: MountBlocksOptions = {},
): Record<string, HTMLElement> {
  const legacyIds = opts.legacyIds ?? false;
  const scopeHtml = (html: string): string => (opts.svgScope ? scopeSvgIds(html, opts.svgScope) : html);
  const els: Record<string, HTMLElement> = {};
  for (const b of blocks) {
    const el = document.createElement("div");
    el.dataset.block = b.id;
    if (legacyIds) el.id = `b-${b.id}`;
    if (b.kind === "code") {
      el.className = "block code" + (b.variant === "text" ? " text" : "");
      const all = b.segments.flatMap(s => s.lines);
      const maxLen = all.length ? Math.max(...all.map(l => stripTrailingCr(l.text).length)) : 0;
      const firstSeg = b.segments[0];
      const lastSeg = b.segments[b.segments.length - 1];
      const first = firstSeg ? firstSeg.start : 1;
      const last = lastSeg?.lines[lastSeg.lines.length - 1]?.n ?? first;
      let body = "";
      b.segments.forEach((seg, si) => {
        if (si > 0 || seg.label) {
          const prevSeg = b.segments[si - 1];
          const prevEnd = prevSeg?.lines[prevSeg.lines.length - 1]?.n ?? 0;
          const skipped = si > 0 ? (english ? `⋯ lines ${prevEnd + 1}–${seg.start - 1} omitted` : `⋯ рядки ${prevEnd + 1}–${seg.start - 1} пропущено`) : "";
          const t = [skipped, seg.label].filter(Boolean).join(" · ");
          body += `<div class="seglabel${si > 0 ? " gap" : ""}" data-t="${escHtml(t)}"></div>`;
        }
        const useTokens = Boolean(b.highlighted) || seg.lines.some(l => l.tokens !== undefined);
        const hl = useTokens ? null : highlight(seg.lines.map(l => stripTrailingCr(l.text)).join("\n"), b.lang);
        seg.lines.forEach((l, i) => {
          const hits = targets.filter(t => !t.whole && !t.side && t.block === b.id && l.n >= t.a && l.n <= t.b);
          const cls = ["ln", l.added && "add", hits.length && "hl"].filter(Boolean).join(" ");
          const style = hits.length && hits[0] ? ` style="--hlc:var(--au-${hits[0].author})"` : "";
          const tags = hits
            .filter(t => !t.whole && t.a === l.n)
            .map(tagMarkup)
            .join("");
          const codeHtml = useTokens ? renderTokensHtml(l.tokens, l.text) : (hl?.[i] || "");
          body += `<div class="${cls}"${style} data-line="${l.n}"><span class="no" data-n="${l.n}"></span><span class="mk" data-m="${l.added ? "+" : ""}"></span><span class="code">${codeHtml}</span><span class="tags">${tags}</span></div>`;
        });
      });
      const headTitle = b.title || b.path.split("/").pop() || (english ? "text" : "текст");
      el.innerHTML = `<div class="bh"><span class="bid">${b.id}</span><span class="bt${b.title ? "" : " mono"}">${escHtml(headTitle)}</span><span class="bm">L${first}–${last}${b.stamp ? " · " + escHtml(b.stamp) : ""}</span></div>
      ${b.path || b.note ? `<div class="cnote">${b.path ? `<span class="mono">${escHtml(b.path)}</span>` : ""}${b.path && b.note ? "<br>" : ""}${b.note ? escHtml(b.note) : ""}</div>` : ""}
      <div class="bb"><div class="src" style="--srcw:${maxLen}ch">${body}</div></div>${b.html ? `<div class="crefs">${scopeHtml(b.html)}</div>` : ""}`;
    } else if (b.kind === "diff") {
      el.className = "block diff";
      el.innerHTML = renderDiffBlockHtml(b, targets, scopeHtml);
    } else if (b.kind === "comment") {
      el.className = `block comment a-${b.author}`;
      el.style.setProperty("--c", `var(--au-${b.author})`);
      el.innerHTML = `<div class="bh"><span class="bid">${b.id}</span><span class="bt">${escHtml(b.label || "")}</span>${b.badge ? `<span class="badge">${escHtml(b.badge)}</span>` : ""}</div><div class="bb">${scopeHtml(b.html)}</div>`;
    } else {
      el.className = "block explain";
      el.innerHTML = `<div class="bh"><span class="bid">${b.id}</span><span class="bt">${escHtml(b.title || "")}</span>${b.meta ? `<span class="bm">${escHtml(b.meta)}</span>` : ""}</div><div class="bb">${scopeHtml(b.html)}</div>`;
    }
    if (b.group) el.classList.add("g-" + b.group);
    if (b.width !== undefined) el.style.width = (b.width === "wide" ? 900 : b.width) + "px";
    if (isProject) {
      el.querySelector(".bh")?.insertAdjacentHTML(
        "beforeend",
        `<button type="button" class="unplace" data-block="${escHtml(b.id)}" title="${english ? "Remove from canvas and keep in project" : "Прибрати з канваса (блок лишається в проєкті)"}">×</button>`,
      );
    }
    el.insertAdjacentHTML("beforeend", `<div class="farid">${b.id}</div>`);
    world.insertBefore(el, pinsLayer);
    els[b.id] = el;
  }
  return els;
}

export function blockLabel(b: BlockData): string {
  if (b.kind === "code") return b.title || (b.path ? b.path.split("/").pop() || "" : "") || b.kind;
  if (b.kind === "diff") {
    if (b.title) return b.title;
    const p = b.head?.path || b.base?.path || "";
    return (p ? p.split("/").pop() || p : "") || "diff";
  }
  if (b.kind === "comment") return b.label || b.kind;
  return b.title || b.kind;
}

function diffStatusLabel(status: DiffBlockData["status"]): string {
  const map: Record<DiffBlockData["status"], [string, string]> = {
    add: ["новий файл", "added file"],
    delete: ["видалений файл", "deleted file"],
    modify: ["змінено", "modified"],
    rename: ["перейменовано", "renamed"],
    mode: ["зміна прав", "mode changed"],
  };
  return english ? map[status][1] : map[status][0];
}

function diffRowHit(t: TargetRef, blockId: string, row: DiffRowData): boolean {
  if (t.whole || t.block !== blockId) return false;
  const n = t.side === "base" ? row.base : t.side === "head" ? row.head : null;
  return n !== null && n >= t.a && n <= t.b;
}

function diffRowStartsTag(t: TargetRef, blockId: string, row: DiffRowData): boolean {
  if (t.whole || t.block !== blockId) return false;
  const n = t.side === "base" ? row.base : t.side === "head" ? row.head : null;
  return n !== null && n === t.a;
}

function renderDiffBlockHtml(
  b: DiffBlockData,
  targets: readonly TargetRef[],
  scopeHtml: (html: string) => string,
): string {
  const basePath = b.base?.path || "";
  const headPath = b.head?.path || "";
  const pathText = b.status === "rename" && basePath && headPath && basePath !== headPath
    ? `${basePath} → ${headPath}`
    : headPath || basePath;
  const shortName = pathText ? (b.status === "rename" ? pathText : pathText.split("/").pop() || pathText) : "diff";
  const headTitle = b.title || shortName;

  const baseSha = b.base?.sha ? b.base.sha.slice(0, 7) : "";
  const headSha = b.head?.sha ? b.head.sha.slice(0, 7) : "";
  const shaSpan = baseSha && headSha ? `${baseSha}..${headSha}` : headSha || baseSha;
  const originShort = b.origin === "frozen"
    ? (english ? "frozen · as given" : "frozen · надано автором")
    : (shaSpan || "git");
  const headMeta = `${diffStatusLabel(b.status)} · ${originShort}`;

  const modeInfo = b.base?.mode && b.head?.mode && b.base.mode !== b.head.mode
    ? `${b.base.mode} → ${b.head.mode}`
    : (b.head?.mode || b.base?.mode || "");

  const metaParts: string[] = [];
  if (pathText) metaParts.push(`<span class="mono">${escHtml(pathText)}</span>`);
  if (modeInfo) metaParts.push(`<span class="mono">${english ? "mode" : "права"} ${escHtml(modeInfo)}</span>`);
  metaParts.push(
    `<span class="diff-origin ${b.origin}">${b.origin === "frozen"
      ? (english ? "frozen (unverified)" : "frozen (не перевірено Git)")
      : (english ? `git ${escHtml(shaSpan)}` : `git ${escHtml(shaSpan)}`).trim()}</span>`,
  );
  const noteBlock = `<div class="cnote"><div class="diff-meta">${metaParts.join("")}</div>${b.note ? `<div>${escHtml(b.note)}</div>` : ""}</div>`;

  let body = "";
  const allRows = b.hunks.flatMap(h => h.rows);
  const maxLen = allRows.length ? Math.max(...allRows.map(r => stripTrailingCr(r.text).length)) : 0;

  if (!b.hunks.length) {
    const emptyMsg = b.status === "rename"
      ? (english ? "File renamed with no textual changes." : "Файл перейменовано без текстових змін.")
      : b.status === "mode"
        ? (english ? `File mode changed only${modeInfo ? `: ${modeInfo}` : ""}.` : `Змінено лише права доступу${modeInfo ? `: ${modeInfo}` : ""}.`)
        : (english ? "No textual diff rows." : "Немає текстових рядків змін.");
    body = `<div class="diff-empty">${escHtml(emptyMsg)}</div>`;
  } else {
    let src = "";
    b.hunks.forEach((h, hi) => {
      if (hi === 0 && (h.baseStart > 1 || h.headStart > 1)) {
        const label = english
          ? `⋯ before base ${h.baseStart} / head ${h.headStart}`
          : `⋯ пропущено до base ${h.baseStart} / head ${h.headStart}`;
        src += `<div class="seglabel" data-t="${escHtml(label)}"></div>`;
      } else if (hi > 0) {
        const prev = b.hunks[hi - 1]!;
        const prevBEnd = prev.baseStart + prev.baseLines;
        const prevHEnd = prev.headStart + prev.headLines;
        const bSkip = Math.max(0, h.baseStart - prevBEnd);
        const hSkip = Math.max(0, h.headStart - prevHEnd);
        const label = english
          ? `⋯ omitted (base +${bSkip}, head +${hSkip} → base ${h.baseStart}, head ${h.headStart})`
          : `⋯ пропущено (base +${bSkip}, head +${hSkip} → base ${h.baseStart}, head ${h.headStart})`;
        src += `<div class="seglabel gap" data-t="${escHtml(label)}"></div>`;
      }
      for (const row of h.rows) {
        const hits = targets.filter(t => diffRowHit(t, b.id, row));
        const cls = ["ln", "diff-ln", row.change === "add" ? "add" : row.change === "del" ? "del" : "ctx", hits.length && "hl"]
          .filter(Boolean)
          .join(" ");
        const style = hits.length && hits[0] ? ` style="--hlc:var(--au-${hits[0].author})"` : "";
        const tags = hits.filter(t => diffRowStartsTag(t, b.id, row)).map(tagMarkup).join("");
        const mk = row.change === "add" ? "+" : row.change === "del" ? "−" : "";
        const codeHtml = renderTokensHtml(row.tokens, row.text);
        src += `<div class="${cls}"${style} data-row="${escHtml(row.rowId)}"><span class="no-b" data-nb="${row.base ?? ""}"></span><span class="no-h" data-nh="${row.head ?? ""}"></span><span class="mk" data-m="${mk}"></span><span class="code">${codeHtml}</span><span class="tags">${tags}</span></div>`;
      }
    });
    const baseNoEol = Boolean(b.base?.noNewlineAtEnd);
    const headNoEol = Boolean(b.head?.noNewlineAtEnd);
    if (baseNoEol || headNoEol) {
      const which = baseNoEol && headNoEol ? "base & head" : baseNoEol ? "base" : "head";
      const eofLabel = english ? `No newline at end of file (${which})` : `Без переносу в кінці файла (${which})`;
      src += `<div class="seglabel eof" data-t="${escHtml(eofLabel)}"></div>`;
    }
    body = `<div class="src" style="--srcw:${maxLen}ch">${src}</div>`;
  }

  return `<div class="bh"><span class="bid">${b.id}</span><span class="bt${b.title ? "" : " mono"}">${escHtml(headTitle)}</span><span class="bm">${escHtml(headMeta)}</span></div>${noteBlock}<div class="bb">${body}</div>${b.html ? `<div class="crefs">${scopeHtml(b.html)}</div>` : ""}`;
}

export function renderBlockPanel(
  dom: CanvasDomRefs,
  blocks: readonly BlockData[],
  placed: ReadonlySet<string>,
  isProject: boolean,
): void {
  if (!isProject) return;
  const q = (dom.blockfilter.value || "").toLowerCase();
  const off = blocks.filter(b => !placed.has(b.id));
  const shown = off.filter(b => !q || (b.id + " " + blockLabel(b)).toLowerCase().includes(q));
  const names = english ? { text: "text", code: "code", diff: "diff", comment: "comment", explain: "document" }
    : { text: "текст", code: "код", diff: "зміни", comment: "коментар", explain: "документ" };
  dom.blocklist.innerHTML = shown
    .map(
      b =>
        `<li><button type="button" data-place="${escHtml(b.id)}"><b>${escHtml(b.id)}</b> ${escHtml(blockLabel(b))}<small>${escHtml(names[b.kind === "code" && b.variant === "text" ? "text" : b.kind])}</small></button></li>`,
    )
    .join("");
  dom.blockempty.hidden = shown.length > 0;
  dom.blockempty.textContent = english
    ? off.length ? "No matches." : "Every block is already on this canvas."
    : off.length ? "Нічого не знайдено." : "Усі блоки проєкту вже на цьому канвасі.";
  dom.blocksBtn.textContent = `+ ${english ? "Block" : "Блок"} (${off.length})`;
}

export function refreshMarks(
  dom: CanvasDomRefs,
  blocks: readonly BlockData[],
  targets: readonly TargetRef[],
  els: Readonly<Record<string, HTMLElement>>,
  placed: ReadonlySet<string>,
  isProject: boolean,
  rowIndex?: ReadonlyMap<string, string>,
): void {
  const live = (id: string): boolean => Boolean(els[id] && placed.has(id));
  for (const b of blocks) {
    const el = els[b.id];
    if (el) el.hidden = !placed.has(b.id);
  }
  for (const ln of dom.world.querySelectorAll<HTMLElement>(".ln.hl")) {
    ln.classList.remove("hl");
    ln.style.removeProperty("--hlc");
  }
  for (const t of targets) {
    const on = live(t.from) && live(t.block);
    const targetEl = els[t.block];
    if (targetEl) {
      for (const tag of tagsFor(targetEl, t.from, t.key)) tag.hidden = !on;
      if (on && !t.whole) {
        for (const ln of linesIn(targetEl, t.a, t.b, t.side, rowIndex, t.block)) {
          if (!ln.classList.contains("hl")) {
            ln.classList.add("hl");
            ln.style.setProperty("--hlc", `var(--au-${t.author})`);
          }
        }
      }
    }
    const fromEl = els[t.from];
    if (!fromEl) continue;
    const missing = live(t.from) && !live(t.block);
    // Every chip naming this address: the same link written twice (or as C3:10 and C3:10-10) is marked on each.
    for (const chip of refChips(fromEl, t.key)) {
      chip.classList.toggle("missing", missing);
      chip.title = missing ? (english ? `${t.block} is outside this canvas` : `${t.block} немає на цьому канвасі`) : "";
      const next = chip.nextElementSibling;
      const add = next && next.classList.contains("addtarget") ? next : null;
      if (missing && isProject && !add) {
        chip.insertAdjacentHTML(
          "afterend",
          `<button type="button" class="addtarget" data-block="${escHtml(t.block)}" title="${english ? `Place ${escHtml(t.block)} on this canvas` : `Розмістити ${escHtml(t.block)} на цьому канвасі`}">+ ${english ? "add to canvas" : "на полотно"}</button>`,
        );
      }
      if (!missing && add) add.remove();
    }
  }
  renderBlockPanel(dom, blocks, placed, isProject);
}

export function applyBlockPositions(
  pos: Readonly<Record<string, Pos>>,
  els: Readonly<Record<string, HTMLElement>>,
): void {
  for (const [id, p] of Object.entries(pos)) {
    const el = els[id];
    if (el) {
      el.style.left = p.x + "px";
      el.style.top = p.y + "px";
    }
  }
}

export function renderPinsDom(
  dom: CanvasDomRefs,
  pins: readonly PinData[],
  formatPinLine: (pin: PinData) => string,
  draftNotes?: ReadonlyMap<string, string>,
): void {
  dom.pinsLayer.innerHTML = pins
    .map(p => `<div class="pin" style="left:${p.x}px;top:${p.y}px"><b>P${p.n}</b></div>`)
    .join("");
  const list = dom.pinlist;
  const active =
    document.activeElement instanceof HTMLInputElement && list.contains(document.activeElement)
      ? {
          pin: document.activeElement.dataset.pin || "",
          idx: document.activeElement.dataset.i || "",
          start: document.activeElement.selectionStart,
          end: document.activeElement.selectionEnd,
        }
      : null;
  list.innerHTML = pins
    .map((p, i) => {
      const pinAttr = p.id ? ` data-pin="${escHtml(p.id)}"` : "";
      const val = p.id && draftNotes?.has(p.id) ? draftNotes.get(p.id)! : p.note || "";
      return `<li><span class="pl">${escHtml(formatPinLine({ ...p, note: "" }))}</span><input data-i="${i}"${pinAttr} placeholder="${english ? "Note (optional)" : "нотатка (необов'язково)"}" value="${escHtml(val)}"><button data-del="${i}"${pinAttr} title="${english ? "Remove" : "Прибрати"}">×</button></li>`;
    })
    .join("");
  if (active) {
    const sel = active.pin ? `input[data-pin="${active.pin}"]` : `input[data-i="${active.idx}"]`;
    const restored = list.querySelector<HTMLInputElement>(sel);
    if (restored) {
      restored.focus({ preventScroll: true });
      if (active.start !== null && active.end !== null) {
        try {
          restored.setSelectionRange(active.start, active.end);
        } catch {}
      }
    }
  }
  dom.pinempty.style.display = pins.length ? "none" : "block";
  dom.root.classList.toggle("has-pins", pins.length > 0);
}

export function showNotice(noticeEl: HTMLElement, text: string, onRetry?: () => void): void {
  noticeEl.hidden = false;
  noticeEl.innerHTML = `<span></span>${onRetry ? '<button type="button">Повторити</button>' : ""}<button type="button" aria-label="Закрити">×</button>`;
  if (noticeEl.firstChild) noticeEl.firstChild.textContent = text;
  const btns = noticeEl.querySelectorAll("button");
  const retry = onRetry ? btns[0] : null;
  const close = onRetry ? btns[1] : btns[0];
  if (english && close) close.setAttribute("aria-label", "Close");
  if (retry && onRetry) {
    if (english) retry.textContent = "Retry";
    retry.onclick = () => {
      noticeEl.hidden = true;
      onRetry();
    };
  }
  if (close) close.onclick = () => (noticeEl.hidden = true);
}

export function createOverlapsWidget(
  ovBtn: HTMLButtonElement,
  computeOverlaps: () => [string, string][],
  onShowPair: (pair: [string, string]) => void,
  onAfterClick?: () => void,
): { update(): void; dispose(): void } {
  let ovList: [string, string][] = [];
  let ovNext = 0;
  const ac = new AbortController();
  ovBtn.addEventListener(
    "click",
    e => {
      (e.currentTarget as HTMLButtonElement).blur();
      onAfterClick?.();
      const pair = ovList[ovNext++ % ovList.length];
      if (pair) onShowPair(pair);
    },
    { signal: ac.signal },
  );
  return {
    update(): void {
      ovList = computeOverlaps();
      ovNext = 0;
      ovBtn.hidden = !ovList.length;
      if (!ovList.length) return;
      ovBtn.textContent = english ? `⚠ Overlap · ${ovList.length === 1 ? ovList[0]!.join(" ↔ ") : ovList.length + " pairs"}` : `⚠ Накладаються: ${ovList.length === 1 ? ovList[0]!.join(" ↔ ") : ovList.length + " пари"}`;
      ovBtn.title = english ? `${ovList.map(p => p.join(" ↔ ")).join(", ")}. Click for the next pair. Drag a block by its header.` : `${ovList.map(p => p.join(" ↔ ")).join(", ")}. Клік показує наступну пару; блок перетягується за заголовок.`;
    },
    dispose(): void {
      ac.abort();
    },
  };
}
