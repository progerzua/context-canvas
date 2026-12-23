// Shared helpers for the headless-Chrome checks: start Chrome, connect over the DevTools protocol,
// evaluate, click, press keys, and wait for the page to settle. Nothing here knows any block id.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

export { sleep };
export const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
// Chrome profiles go here, never beside the scripts. Each run gets a fresh folder; nothing is deleted.
export const WORK = process.env.CANVAS_TEST_DIR || mkdtempSync(tmpdir() + "/canvas-test.");
mkdirSync(WORK, { recursive: true });

export function results() {
  const out = [];
  return {
    check: (name, ok, info = "") => out.push(`${ok ? "PASS" : "FAIL"} ${name}${info && !ok ? " — " + info : ""}`),
    error: e => out.push("ERROR " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e)),
    print: () => { console.log(out.join("\n")); return out.every(l => l.startsWith("PASS")); },
  };
}

export async function launch(_port, name, size = "1680,1050") {
  // Port 0: Chrome picks a free port and writes it to <profile>/DevToolsActivePort, so several runs
  // (another agent's included) never connect to each other's browser. The first argument is ignored.
  const prof = mkdtempSync(`${WORK}/${name}-prof.`);
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${prof}`, `--window-size=${size}`, "about:blank"], { stdio: "ignore" });
  let port = null, list;
  for (let i = 0; i < 100 && !list; i++) {
    if (!port) { try { port = +readFileSync(`${prof}/DevToolsActivePort`, "utf8").split("\n")[0]; } catch {} }
    if (port) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch {} }
    if (!list) await sleep(100);
  }
  if (!list) { chrome.kill(); throw new Error("Chrome did not start"); }
  return { chrome, port, first: list.find(t => t.type === "page").webSocketDebuggerUrl };
}

export async function connect(wsUrl, onEvent = () => {}) {
  const ws = new WebSocket(wsUrl); let id = 0; const pending = new Map();
  await new Promise(r => ws.addEventListener("open", r));
  const exceptions = [];
  ws.addEventListener("message", ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    onEvent(m);
  });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evIn = async (ctx, expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true, ...(ctx ? { contextId: ctx } : {}) });
    if (r.error) throw new Error(expr.slice(0, 60) + ": " + r.error.message);
    if (r.result.exceptionDetails) throw new Error(expr.slice(0, 60) + ": " + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
    return r.result.result.value;
  };
  const ev = expr => evIn(null, expr);
  const click = async (x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  };
  const key = code => send("Input.dispatchKeyEvent", { type: "keyDown", code, key: code }).then(() => send("Input.dispatchKeyEvent", { type: "keyUp", code, key: code }));
  return { ws, send, ev, evIn, click, key, exceptions };
}

/** Wait until the page says it has stopped moving (layout done after fonts). Never a guessed sleep. */
export async function settled(ev, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await ev("!!window.__settled")) return true; } catch {} await sleep(100); }
  return false;
}

/** Open a page with a clean storage and the tour hint dismissed; returns when it has settled. */
export async function openClean(P, url) {
  await P.send("Page.enable"); await P.send("Runtime.enable");
  await P.send("Page.navigate", { url });
  await settled(P.ev);
  await P.ev("localStorage.clear(), localStorage.setItem(KEY_TOURED, 'true'), location.reload(), 1");
  await sleep(200);
  return settled(P.ev);
}

/** A link from a comment to code lines, chosen from the page itself: { from, ref, block, a, b }. */
export const SAMPLE_LINK = "(() => { const t = targets.find(t => !t.whole && byId[t.from].kind === 'comment') || targets.find(t => !t.whole); return t ? { from: t.from, ref: t.ref, block: t.block, a: t.a, b: t.b } : null; })()";

export const centerOf = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`;
