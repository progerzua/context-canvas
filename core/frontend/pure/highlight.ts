// Pure syntax highlighting (Python, Markdown, literal text), HTML escaping, and link extraction from
// block HTML. No DOM, no globals; tested directly in Node.
import type { BlockData, TargetRef } from "./types.js";
import { formatWritten, markupRefs, readExactReference } from "../../state/dist/address.js";
import { tokensFit, type TokenLine } from "../../state/dist/diff.js";

const KW = new Set(
  "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(
    " ",
  ),
);
const BI = new Set(
  "len list tuple int str bool dict set isinstance getattr next iter super range min max print type object field dataclass auto".split(
    " ",
  ),
);

export type Token = [cls: string, text: string];

export function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Strip a single trailing CR from a CRLF line for display/copy, leaving any internal lone CR intact. */
export function stripTrailingCr(s: string): string {
  return s.endsWith("\r") ? s.slice(0, -1) : s;
}

/** Escape text for display inside <span class="code">, preserving internal lone CR distinct from LF. */
function escCodeHtml(s: string): string {
  return escHtml(s).replace(/\r/g, "&#13;");
}

/**
 * Render pre-tokenized Node data (TokenLine) into escaped HTML spans.
 * Verifies tokensFit(tokens, rawText) against the full model text (including trailing CR of CRLF),
 * strips one trailing CRLF CR for display, and falls back to plain escaped text if absent or invalid.
 */
export function renderTokensHtml(tokens: TokenLine | undefined, rawText: string): string {
  const dropTrailingCr = rawText.endsWith("\r");
  if (!tokens || !tokensFit(tokens, rawText)) {
    return escCodeHtml(dropTrailingCr ? rawText.slice(0, -1) : rawText);
  }
  let trimLeft = dropTrailingCr ? 1 : 0;
  let lastIdx = -1;
  if (trimLeft) {
    for (let i = tokens.length - 1; i >= 0; i--) {
      if (tokens[i]![1].length > 0) { lastIdx = i; break; }
    }
  }
  let html = "";
  for (let i = 0; i < tokens.length; i++) {
    const [cls, rawPiece] = tokens[i]!;
    const piece = i === lastIdx && trimLeft ? rawPiece.slice(0, -1) : rawPiece;
    if (!piece.length) continue;
    const safe = escCodeHtml(piece);
    html += cls ? `<span class="t-${cls}">${safe}</span>` : safe;
  }
  return html;
}

export function tokensPy(src: string): Token[] {
  const re =
    /(#[^\n]*)|((?:\b[rRbBuUfF]{1,2})?(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|(@[A-Za-z_][\w.]*)|(\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_]\w*)|([^\S\n]+|\n|.)/g;
  const out: Token[] = [];
  let prev = "";
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let c = "";
    if (m[1]) c = "com";
    else if (m[2]) c = "str";
    else if (m[3]) c = "dec";
    else if (m[4]) c = "num";
    else if (m[5]) {
      const w = m[5];
      c = KW.has(w)
        ? "kw"
        : prev === "def" || prev === "class"
          ? "fn"
          : w === "self"
            ? "self"
            : BI.has(w)
              ? "bi"
              : /^[A-Z]/.test(w)
                ? "cls"
                : "";
      prev = w;
    }
    out.push([c, m[0]]);
  }
  return out;
}

export function tokensMd(src: string): Token[] {
  const out: Token[] = [];
  for (const line of src.split("\n")) {
    if (/^#/.test(line)) out.push(["h", line]);
    else {
      for (const part of line.split(/(`[^`]*`)/)) {
        if (part) out.push([part.startsWith("`") ? "tick" : "", part]);
      }
    }
    out.push(["", "\n"]);
  }
  out.pop();
  return out;
}

/** Highlight `src` into one HTML string per source line; literal text stays escaped without spans. */
export function highlight(src: string, lang: string): string[] {
  const lines: string[][] = [[]];
  const toks: Token[] = lang === "py" ? tokensPy(src) : lang === "md" ? tokensMd(src) : [["", src]];
  for (const [c, text] of toks) {
    text.split("\n").forEach((p, i) => {
      if (i > 0) lines.push([]);
      const cur = lines[lines.length - 1];
      if (p && cur) cur.push(c ? `<span class="t-${c}">${escHtml(p)}</span>` : escHtml(p));
    });
  }
  return lines.map(l => l.join(""));
}

/**
 * The arrows of page data without links (the legacy reading): every data-ref of a block's markup that is exactly an
 * address (core/state/address.ts), in the order the page always drew them: the line targets of a block, then its
 * whole-block targets, each in the order of the markup. ref: the data-ref as written; key: the canonical address.
 */
export function parseTargets(
  blocks: readonly Pick<BlockData, "id" | "kind" | "html">[],
): TargetRef[] {
  const targets: TargetRef[] = [];
  for (const b of blocks) {
    if (!b.html) continue;
    const author =
      "author" in b && typeof (b as { author?: unknown }).author === "string"
        ? (b as { author: string }).author
        : b.kind === "code" || b.kind === "diff"
          ? "code"
          : "explain";
    const wholes: TargetRef[] = [];
    for (const { text } of markupRefs(b.html)) {
      const w = readExactReference(text);
      if (!w) continue;
      const key = formatWritten(w);
      if (w.a !== undefined && w.b !== undefined) {
        targets.push({ from: b.id, author, ref: text, key, block: w.block, ...(w.side ? { side: w.side } : {}), a: w.a, b: w.b });
      } else {
        wholes.push({ from: b.id, author, ref: text, key, block: w.block, whole: true });
      }
    }
    targets.push(...wholes);
  }
  return targets;
}
