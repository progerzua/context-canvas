#!/usr/bin/env node
// End-to-end replay of the 1.4 definition of done with the real processes (node core/serve.mjs, node core/cli.mjs):
//   node core/tools/persist_demo.mjs <empty or new folder>
// Two projects; in one, two canvases sharing an imported block; a move, a pin, a change of a closed canvas by the
// CLI; the agent's original folder removed; a tour of the first canvas made by the CLI from a file, its block taken
// off (the tour reads off-collection) and placed back; the server restarted; the data checked again; the files shown.
// The browser side (two pages, manual priority, failed write, reconnect, reload) is core/tools/cdp_persist.mjs.
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CORE = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = promisify(execFile);
const out = resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: node core/tools/persist_demo.mjs <folder>"); process.exit(2); }
if (existsSync(out) && readdirSync(out).length) { console.error(`${out} is not empty`); process.exit(2); }
const root = join(out, "projects");
const work = join(out, "agent-work", "chart");
mkdirSync(root, { recursive: true });

const checks = [];
const check = (name, ok, info = "") => { checks.push(ok); console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && info ? " — " + info : ""}`); };

async function startServer() {
  const p = spawn(process.execPath, [join(CORE, "serve.mjs"), root], { stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  p.stdout.on("data", c => { text += c; });
  p.stderr.on("data", c => { text += c; });
  for (let i = 0; i < 100 && !text.includes("serving"); i++) await new Promise(r => setTimeout(r, 50));
  if (!text.includes("serving")) throw new Error(`server did not start: ${text}`);
  return { p, text };
}
const stop = p => new Promise(r => { p.on("exit", r); p.kill("SIGTERM"); });
const cli = async (...a) => {
  try { const r = await run(process.execPath, [join(CORE, "cli.mjs"), ...a]); return JSON.parse(r.stdout); }
  catch (e) { try { return JSON.parse(e.stdout); } catch { return { failed: true, stdout: e.stdout, stderr: e.stderr }; } }   // a refusal exits 1
};
const cmd = c => cli("cmd", root, JSON.stringify(c));
const canvas = (p, c) => JSON.parse(readFileSync(join(root, p, "canvases", `${c}.json`), "utf8"));

let server = await startServer();
console.log(`$ node core/serve.mjs ${relative(process.cwd(), root) || root}\n${server.text.replace(/\(the token stays in .*\)/, "(the token stays in <folder>\/.server-token)")}`);

// Two projects, and two canvases in the first.
const pa = await cmd({ kind: "project.create", id: "demo-p1", title: "Дослідження кешу", set: "new" });
const pb = await cmd({ kind: "project.create", id: "demo-p2", title: "Міграція схеми", set: "new" });
check("two projects created", pa.ok && pb.ok && pa.project !== pb.project, JSON.stringify([pa, pb]));
const P = pa.project;
const c1 = await cmd({ kind: "canvas.create", id: "demo-c1", project: P, title: "Огляд" });
const c2 = await cmd({ kind: "canvas.create", id: "demo-c2", project: P, title: "Деталі" });
check("two canvases in the first project", c1.ok && c2.ok, JSON.stringify([c1, c2]));

// The agent's material: an HTML page with an image, in the agent's own folder.
mkdirSync(join(work, "img"), { recursive: true });
writeFileSync(join(work, "index.html"), '<!doctype html><meta charset="utf-8"><h1>Час відповіді кешу</h1><img src="img/latency.svg" alt="графік"><p>p95 до і після.</p>');
writeFileSync(join(work, "img", "latency.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="60" height="40" fill="#cf222e"/><rect x="60" width="30" height="40" fill="#1a7f37"/></svg>');
const im = await cli("import", root, P, work, "--title", "Графік затримок", "--canvas", c1.canvas, "--x", "0", "--y", "0", "--op", "demo-import-1");
check("the CLI imports the material and places it on the first canvas", im.ok && im.place?.ok, JSON.stringify(im));
const B = im.block;
const shared = await cmd({ kind: "place", id: "demo-place-2", project: P, canvas: c2.canvas, block: B, to: { x: 400, y: 120 } });
check("the same block is placed on the second canvas", shared.ok, JSON.stringify(shared));

// A move and a pin on the first canvas; a change of the second (closed) canvas by the CLI.
const mv = await cmd({ kind: "move", id: "demo-move-1", project: P, canvas: c1.canvas, block: B, expect: { x: 0, y: 0 }, to: { x: 250, y: 80 } });
const pin = await cmd({ kind: "pin.add", id: "demo-pin-1", project: P, canvas: c1.canvas, pin: { id: "p1", x: 260, y: 60, note: "звідки стрибок?" } });
const closed = await cmd({ kind: "pin.add", id: "demo-pin-2", project: P, canvas: c2.canvas, pin: { id: "p1", x: 410, y: 100, note: "агент: перевірити TTL" } });
check("move, pin, and a change of a closed canvas", mv.ok && pin.ok && closed.ok, JSON.stringify([mv, pin, closed]));
const retry = await cmd({ kind: "move", id: "demo-move-1", project: P, canvas: c1.canvas, block: B, expect: { x: 0, y: 0 }, to: { x: 250, y: 80 } });
const stale = await cmd({ kind: "move", id: "demo-move-2", project: P, canvas: c1.canvas, block: B, expect: { x: 0, y: 0 }, to: { x: 999, y: 999 } });
check("a retry is answered the same, a stale command is refused", retry.ok && retry.rev === mv.rev && stale.reason === "stale", JSON.stringify([retry, stale]));

// The agent's folder goes; the copy stays.
rmSync(join(out, "agent-work"), { recursive: true });
check("the copy outlives the original", existsSync(join(root, P, "blocks", B, "img", "latency.svg")));

// A tour of the first canvas, from a file, by the CLI: the same block twice, each with its own comment.
const tourFile = join(out, "tour.json");
writeFileSync(tourFile, JSON.stringify({ id: "latency", title: "Звідки стрибок", steps: [
  { occurrence: "chart", block: B, caption: "Спершу графік: p95 до і після." },
  { occurrence: "chart-again", block: B, caption: "Повернімося до нього після пінів." } ] }));
const read = async c => (await cli("read", root, P, c)).collection;
const tour = await cli("tour", root, P, c1.canvas, tourFile);
check("the CLI makes a tour of the first canvas from a file", tour.ok && tour.tour?.steps.length === 2, JSON.stringify(tour));
const statuses = col => col.tours[0]?.steps.map(x => `${x.address.occurrence}:${x.target.status}`).join(" ");
await cmd({ kind: "unplace", id: "demo-unplace-1", project: P, canvas: c1.canvas, block: B });
const off = await read(c1.canvas);
check("a block taken off: its steps stay, with their comments, off-collection", statuses(off) === "chart:off-collection chart-again:off-collection" && off.tours[0].steps[1].caption.startsWith("Повернімося"), statuses(off));
console.log(`  read ${P}/${c1.canvas}: members [${off.members.map(m => m.block)}], tour ${statuses(off)}`);
await cmd({ kind: "place", id: "demo-place-3", project: P, canvas: c1.canvas, block: B });
const on = await read(c1.canvas);
check("placed back: the steps read on, the block at its remembered position", statuses(on) === "chart:on chart-again:on" && on.members[0].manual?.x === 250, statuses(on));
console.log(`  read ${P}/${c1.canvas}: members [${on.members.map(m => `${m.block}@${m.manual?.x},${m.manual?.y}`)}], tour ${statuses(on)}`);
const second = await cli("tour", root, P, c1.canvas, tourFile);
check("the same file again: the tour is already there, nothing sent", second.ok && second.already === true, JSON.stringify(second));

// Restart and compare.
const before = { c1: canvas(P, c1.canvas), c2: canvas(P, c2.canvas), pj: readFileSync(join(root, P, "project.json"), "utf8") };
await stop(server.p);
check("the lock is removed when the server stops", !existsSync(join(root, ".server.json")));
server = await startServer();
const again = await cmd({ kind: "pin.add", id: "demo-pin-1", project: P, canvas: c1.canvas, pin: { id: "p1", x: 260, y: 60, note: "звідки стрибок?" } });
check("after the restart a retry is still recognised", again.ok && again.rev === pin.rev, JSON.stringify(again));
const after = { c1: canvas(P, c1.canvas), c2: canvas(P, c2.canvas), pj: readFileSync(join(root, P, "project.json"), "utf8") };
check("data, positions and pins are the same after the restart", JSON.stringify(after) === JSON.stringify(before));
check("the canvases differ where they should", after.c1.placements[0].x === 250 && after.c2.placements[0].x === 400 && after.c1.pins[0].note !== after.c2.pins[0].note);
check("the tour reads the same after the restart", JSON.stringify(await read(c1.canvas)) === JSON.stringify(on));
check("the second project is not mixed in", readdirSync(join(root, pb.project)).sort().join(",") === ".store.json,project.json");
await stop(server.p);

// The files.
console.log("\nfiles:");
const walk = (d, pre = "") => {
  for (const e of readdirSync(d).sort()) {
    if (e === ".server-token") { console.log(`${pre}${e}  (the token, 0600, not shown)`); continue; }
    const p = join(d, e);
    if (statSync(p).isDirectory()) { console.log(`${pre}${e}/`); walk(p, pre + "  "); } else console.log(`${pre}${e}  ${statSync(p).size} B`);
  }
};
walk(root);
console.log(`\n${relative(out, join(root, P, "canvases", `${c1.canvas}.json`))}:\n${readFileSync(join(root, P, "canvases", `${c1.canvas}.json`), "utf8").split("\n").slice(0, 24).join("\n")}\n…`);
console.log(`\n${checks.filter(Boolean).length}/${checks.length} checks passed · ${out}`);
process.exit(checks.every(Boolean) ? 0 : 1);
