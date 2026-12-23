// Check the static review in both languages, including denied clipboard writes.
// Run after fixture setup. Deliberately inspects tour controls without playing a tour.
import { mkdtempSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildReview, writeOut } from "../lib/build.mjs";
import { WORK, launch, connect, openClean, results } from "./cdp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const dir = mkdtempSync(join(WORK, "language-"));
const R = results();
const { chrome, first } = await launch(0, "language");
try {
  const p = await connect(first);
  const { ev } = p;
  for (const lang of ["uk", "en"]) {
    const en = lang === "en";
    const r = buildReview(join(root, "examples/demo-a/review.json"), { lang });
    if (r.errors.length) throw new Error(r.errors.join("\n"));
    const file = writeOut(r, join(dir, lang));
    R.check(lang + " page opens", await openClean(p, pathToFileURL(file).href));
    const labels = await ev(`(() => {
      const get = id => document.getElementById(id).textContent.trim();
      return { lang: document.documentElement.lang, fit: get("fit"), steps: get("tlist"),
        caption: get("title"), legend: get("legend"), commit: get("commit") };
    })()`);
    R.check(lang + " controls", labels.lang === lang && labels.fit.startsWith(en ? "Fit all" : "Вмістити все") &&
      labels.steps.startsWith(en ? "Steps" : "Кроки") && labels.legend.includes(en ? "added" : "додано") &&
      labels.commit.startsWith(en ? "code at" : "код на"), JSON.stringify(labels));
    R.check(lang + " preserves authored title", labels.caption === r.model.review.title);
    for (const failure of ["false", "throw"]) {
      const fallback = await ev(`(async () => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
        document.execCommand = () => { if (${failure === "throw"}) throw Error("denied"); return false; };
        if (pins.length === 0) addPin({x: 10, y: 15});
        const button = document.getElementById("copypins");
        button.click();
        await Promise.resolve();
        const area = document.querySelector(".pin-copy-fallback textarea");
        return Boolean(area && area.offsetWidth && area.readOnly && area === document.activeElement &&
          area.selectionStart === 0 && area.selectionEnd === area.value.length && area.value.includes("P1") &&
          button.textContent === ${JSON.stringify(en ? "Copy pins" : "Скопіювати мітки")});
      })()`);
      R.check(lang + " denied copy (" + failure + ") selects the pins without claiming success", fallback);
    }
  }
  R.check("no uncaught errors", p.exceptions.length === 0, JSON.stringify(p.exceptions));
  p.ws.close();
} catch (e) { R.error(e); }
finally { const ok = R.print(); chrome.kill(); process.exitCode = ok ? 0 : 1; }
