// Pure inline SVG ID scoping so mounting the same block HTML into multiple panes in one DOM
// never creates duplicate <marker>, <clipPath>, <linearGradient>, or <filter> IDs.

/** Sanitize an arbitrary pane identifier into a safe XML/CSS ID prefix. */
export function sanitizeSvgScope(scope: string): string {
  const cleaned = scope.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned && /^[A-Za-z_]/.test(cleaned) ? cleaned : `p-${cleaned || "0"}`;
}

/**
 * Scope every `id="..."` declared inside `<svg>...</svg>` elements in `html` and rewrite matching
 * `url(#id)`, `href="#id"`, and `xlink:href="#id"` references within that SVG.
 * Non-SVG markup and external/undeclared fragment references are left untouched.
 */
export function scopeSvgIds(html: string, scope: string): string {
  if (!scope || !/<svg\b/i.test(html)) return html;
  const prefix = sanitizeSvgScope(scope);
  return html.replace(/<svg\b[\s\S]*?<\/svg>/gi, svg => {
    const ids = new Set<string>();
    svg.replace(/\bid=(["'])([^"']+)\1/gi, (_m, _q, id: string) => {
      if (id) ids.add(id);
      return _m;
    });
    if (!ids.size) return svg;

    let out = svg.replace(/\bid=(["'])([^"']+)\1/gi, (m, q: string, id: string) =>
      ids.has(id) ? `id=${q}${prefix}-${id}${q}` : m,
    );
    out = out.replace(/url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/gi, (m, q: string, id: string) =>
      ids.has(id) ? `url(${q}#${prefix}-${id}${q})` : m,
    );
    out = out.replace(/\b((?:xlink:)?href)=(["'])#([^"']+)\2/gi, (m, attr: string, q: string, id: string) =>
      ids.has(id) ? `${attr}=${q}#${prefix}-${id}${q}` : m,
    );
    return out;
  });
}
