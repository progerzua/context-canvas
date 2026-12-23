// The standalone document can be opened as a split host or as either of its panes.
// Each pane loads the same file with a pane hash and without the split query.
export function standaloneUrl(href: string, mode: "split" | "single" | "a" | "b"): string {
  const url = new URL(href);
  const theme = new URLSearchParams(url.hash.slice(1)).get("theme");
  const hash = new URLSearchParams();
  if (mode === "split") url.searchParams.set("split", "1");
  else url.searchParams.delete("split");
  if (mode === "a" || mode === "b") hash.set("pane", mode);
  if (theme === "dark" || theme === "light") hash.set("theme", theme);
  url.hash = hash.toString();
  return url.href;
}
