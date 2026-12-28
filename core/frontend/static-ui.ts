// Only a standalone build opts in. An English host document embedding a Ukrainian
// workspace and code samples containing Ukrainian text must both stay untouched.
import type { CanvasDomRefs } from "./render-dom.js";

export const english = typeof document !== "undefined" &&
  document.documentElement?.hasAttribute("data-static-review") && document.documentElement.lang === "en";

/** Install English chrome in the original page and in each in-document Split pane.
 * Called before authored blocks are mounted. Preserve shortcut nodes and listeners. */
export function initEnglishControls(dom: CanvasDomRefs): void {
  const label = (button: HTMLElement, text: string) => {
    const keys = button.querySelector("kbd");
    button.textContent = text;
    if (keys) button.append(" ", keys);
  };
  dom.tours.setAttribute("aria-label", "Tours");
  dom.toolbar.querySelector(".seg")?.setAttribute("aria-label", "Mode");
  const modes: Record<string, string> = { pan: "Pan", copy: "Copy", pin: "Pins" };
  for (const button of dom.modeButtons) label(button, modes[button.dataset.mode!]!);
  const compact = dom.toolbar.querySelector<HTMLElement>('[data-role="mode-compact"]');
  if (compact) {
    compact.textContent = "Pan";
    compact.title = "Pan, copy, pins";
  }
  if (dom.lockBtn) {
    dom.lockBtn.textContent = "🔒 Locked";
  }
  const more = dom.toolbar.querySelector<HTMLElement>('[data-role="more"]');
  if (more) more.textContent = "More";
  label(dom.backBtn, "↩ Back");
  dom.backBtn.title = "Return to the previous location";
  label(dom.fitBtn, "Fit all");
  dom.blocksBtn.title = "Project blocks outside this canvas";
  dom.blocksBtn.textContent = "+ Block";
  dom.splitBtn.title = "Two independent views of the same canvas";
  dom.exportBtn.title = "Download layout.json for the builder";
  dom.exportBtn.textContent = "Export layout";
  dom.resetBtn.textContent = "Reset layout";
  dom.blockpanel.setAttribute("aria-label", "Project blocks");
  dom.blockfilter.placeholder = "Find a block…";
  dom.tlist.textContent = "Steps ▾";
  label(dom.texit, "Exit");
  dom.tprev.textContent = "‹ Back";
  dom.tnext.textContent = "Next ›";
  const hint = dom.tour.querySelector(".tnav .hint");
  if (hint) hint.textContent = "← → or Space";
  const heading = dom.pinpanel.querySelector("h2 span");
  if (heading) heading.textContent = "Pins";
  dom.copypins.textContent = "Copy pins";
  dom.clearpins.textContent = "Clear";
  dom.pinempty.textContent = "Click on the canvas to place a pin.";
}
