#!/usr/bin/env node
// The agent's way into a folder of projects, through the running local server (no page needs to be open):
//
//   node core/cli.mjs import <projects folder> <project> <material folder | file.html>
//                    [--title T] [--entry index.html] [--id E7] [--op ID] [--canvas C [--x N --y N]]
//   node core/cli.mjs cmd <projects folder> '<command JSON>'
//   node core/cli.mjs open <projects folder> [project [canvas]]
//   node core/cli.mjs read <projects folder> <project> <collection>
//   node core/cli.mjs tour <projects folder> <project> <collection> <tour.json> [--op ID]
//   node core/cli.mjs list <projects folder>
//   node core/cli.mjs pins <projects folder> <project> <collection>
//
// list prints the projects and their collections with their ids ({ projects: [{ id, title, canvases: [{ id, title }] }],
// problems }, as GET /api/projects): how an agent finds the ids. problems names the projects that could not be opened.
// pins prints the pins of a collection and its revision ({ project, collection, rev, pins }, from GET /api/canvas).
// Both only read: nothing is sent to the queue, no revision changes.
//
// read prints the read model of a Collection (a canvas): { rev, collection: { members, tours, routes } }, the same
// as GET /api/collection. tour creates a tour of the Collection from a JSON file ({ id, title, steps }). Without
// --op the operation id is made from the project, the collection, the file's content and the canvas revision seen
// just before: a retry after a lost answer finds the tour already there and says so; the same file after the tour
// was removed creates it again. Never a silent "created" without a tour.
//
// open starts the browser on the GUI and hands it the token in the URL fragment (never sent to the server, removed
// from the history by the page, which trades it for a cookie); nothing secret is printed.
//
// import copies the material into <project>/blocks/<id>/ on the server and adds the block. Given a folder, the
// whole folder (index.html or --entry); given one .html file, only that file and the local files its src, href, poster
// and srcset name inside its folder (resources named from CSS or scripts need the folder form); with --canvas it is placed there too (--x/--y, or the page
// places it). --id updates a block an earlier import made. Hidden files are left out; a symbolic link, or a path
// outside the material's folder, is refused. A retry after a lost answer uses the same --op and is applied once; if
// the place failed (a wrong --canvas), the same --op with the right --canvas places the block that was imported.
// The server's address and token come from <projects folder>/.server.json; the token is never printed.
import fs from "node:fs";
import http from "node:http";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";

const USAGE = `usage:
  node core/cli.mjs import <projects folder> <project> <material folder | file.html> [--title T] [--entry F] [--id E7] [--op ID] [--canvas C [--x N --y N]]
  node core/cli.mjs cmd <projects folder> '<command JSON>'
  node core/cli.mjs open <projects folder> [project [canvas]]
  node core/cli.mjs read <projects folder> <project> <collection>
  node core/cli.mjs tour <projects folder> <project> <collection> <tour.json> [--op ID]
  node core/cli.mjs list <projects folder>
  node core/cli.mjs pins <projects folder> <project> <collection>`;

const die = (msg, code = 1) => { console.error(msg); process.exit(code); };

function args(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { opt[argv[i].slice(2)] = argv[i + 1]; i++; } else pos.push(argv[i]);
  }
  return { pos, opt };
}

function server(root) {
  const file = join(resolve(root), ".server.json");
  let s;
  try { s = JSON.parse(fs.readFileSync(file, "utf8")); } catch { die(`no server is running for ${resolve(root)} (start it: node core/serve.mjs ${root})`); }
  return s;
}

function post(s, path, body) {
  return new Promise((ok, fail) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port: s.port, method: "POST", path, headers: {
      host: `127.0.0.1:${s.port}`, authorization: `Bearer ${s.token}`, "content-type": "application/json", "content-length": Buffer.byteLength(data) } }, res => {
      let text = "";
      res.on("data", c => { text += c; });
      res.on("end", () => { try { ok({ status: res.statusCode, body: JSON.parse(text) }); } catch { ok({ status: res.statusCode, body: null }); } });
    });
    req.on("error", fail);
    req.end(data);
  });
}

function get(s, path) {
  return new Promise((ok, fail) => {
    const req = http.request({ host: "127.0.0.1", port: s.port, method: "GET", path, headers: { host: `127.0.0.1:${s.port}`, authorization: `Bearer ${s.token}` } }, res => {
      let text = "";
      res.on("data", c => { text += c; });
      res.on("end", () => { try { ok({ status: res.statusCode, body: JSON.parse(text) }); } catch { ok({ status: res.statusCode, body: null }); } });
    });
    req.on("error", fail);
    req.end();
  });
}

async function readCollection(s, project, collection) {
  let r;
  try { r = await get(s, `/api/collection?project=${encodeURIComponent(project)}&canvas=${encodeURIComponent(collection)}`); }
  catch (e) { die(`the server does not answer: ${e.message}`); }
  if (r.status !== 200 || !r.body) die(`cannot read ${project}/${collection}: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

/** A value with its keys sorted, as text: the same tour written in another key order is the same content. */
const canonical = v => (Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : v && typeof v === "object"
  ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}` : JSON.stringify(v));

/** Sent until answered (the same body, so the same id): a lost answer never applies anything twice. */
async function send(s, path, body) {
  for (let n = 1; ; n++) {
    try {
      const r = await post(s, path, body);
      if (r.status < 500) return r;
      if (n >= 5) return r;
    } catch (e) {
      if (n >= 5) die(`the server does not answer: ${e.message}`);
    }
    await new Promise(r => setTimeout(r, 300 * n));
  }
}

/** The material's files, relative to its folder. Hidden entries are left out; links are refused. */
function collect(dir) {
  const files = [], skipped = [];
  const walk = rel => {
    for (const e of fs.readdirSync(join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.name.startsWith(".")) { skipped.push(r); continue; }
      if (e.isSymbolicLink()) die(`refused: ${r} is a symbolic link (it may point outside the material's folder)`);
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) files.push({ path: r, base64: fs.readFileSync(join(dir, r)).toString("base64") });
    }
  };
  walk("");
  return { files, skipped };
}

/** One HTML file and the local files it names (src, href, poster, srcset), inside its folder. Nothing else of it. */
function collectFile(file) {
  const dir = dirname(file);
  const html = fs.readFileSync(file, "utf8");
  const refs = new Set();
  for (const m of html.matchAll(/\b(?:src|href|poster)\s*=\s*(["'])(.*?)\1/gis)) refs.add(m[2]);
  for (const m of html.matchAll(/\bsrcset\s*=\s*(["'])(.*?)\1/gis)) for (const part of m[2].split(",")) refs.add(part.trim().split(/\s+/)[0]);
  const files = [{ path: basename(file), base64: fs.readFileSync(file).toString("base64") }], skipped = [], missing = [];
  const seen = new Set([basename(file)]);
  for (const raw of refs) {
    const ref = raw.trim().replace(/[?#].*$/, "");
    if (!ref || /^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith("//") || ref.startsWith("/")) continue;   // remote, data:, absolute
    let rel;
    try { rel = relative(dir, resolve(dir, decodeURIComponent(ref))).split(sep).join("/"); } catch { continue; }
    if (!rel || rel.startsWith("..") || seen.has(rel)) continue;
    seen.add(rel);
    if (rel.split("/").some(x => x.startsWith("."))) { skipped.push(rel); continue; }
    let st;
    try { st = fs.lstatSync(join(dir, rel)); } catch { missing.push(rel); continue; }
    if (st.isSymbolicLink()) die(`refused: ${rel} is a symbolic link (it may point outside the material's folder)`);
    if (st.isFile()) files.push({ path: rel, base64: fs.readFileSync(join(dir, rel)).toString("base64") });
  }
  return { files, skipped, missing };
}

const sessionId = `cli-${process.pid}-${randomBytes(3).toString("hex")}`;
const { pos, opt } = args(process.argv.slice(2));
const [verb, root] = pos;
if (!verb || !root) die(USAGE, 2);
const s = server(root);

if (verb === "open") {
  const [, , project, canvas] = pos;
  const q = project ? `?project=${encodeURIComponent(project)}${canvas ? `&canvas=${encodeURIComponent(canvas)}` : ""}` : "";
  const base = `http://127.0.0.1:${s.port}/${q}`;
  // CANVAS_OPEN replaces the system opener (tests). The URL goes to the opener only, never to the output.
  const opener = process.env.CANVAS_OPEN || (process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open");
  const child = spawn(opener, [`${base}#token=${s.token}`], { stdio: "ignore", detached: true });
  child.on("error", e => die(`cannot start the browser (${opener}): ${e.message}`));
  child.unref();
  console.log(`opened ${base}`);
  process.exit(0);
}

if (verb === "cmd") {
  let cmd;
  try { cmd = JSON.parse(pos[2]); } catch { die(`the command must be JSON\n${USAGE}`, 2); }
  const r = await send(s, "/api/cmd", { cmd, role: "agent", session: sessionId });
  console.log(JSON.stringify(r.body?.result ?? r.body));
  process.exit(r.body?.result?.ok ? 0 : 1);
}

if (verb === "read") {
  const [, , project, collection] = pos;
  if (!project || !collection) die(USAGE, 2);
  console.log(JSON.stringify(await readCollection(s, project, collection), null, 2));
  process.exit(0);
}

if (verb === "list") {
  let r;
  try { r = await get(s, "/api/projects"); } catch (e) { die(`the server does not answer: ${e.message}`); }
  if (r.status !== 200 || !r.body) die(`cannot list the projects: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  console.log(JSON.stringify({ projects: r.body.projects ?? [], problems: r.body.problems ?? [] }, null, 2));
  process.exit(0);
}

if (verb === "pins") {
  const [, , project, collection] = pos;
  if (!project || !collection) die(USAGE, 2);
  let r;
  try { r = await get(s, `/api/canvas?project=${encodeURIComponent(project)}&canvas=${encodeURIComponent(collection)}`); }
  catch (e) { die(`the server does not answer: ${e.message}`); }
  if (r.status !== 200 || !r.body?.snapshot) die(`cannot read ${project}/${collection}: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  const snap = r.body.snapshot;
  console.log(JSON.stringify({ project, collection, rev: snap.rev, pins: snap.pins ?? [] }, null, 2));
  process.exit(0);
}

if (verb === "tour") {
  const [, , project, collection, file] = pos;
  if (!project || !collection || !file) die(USAGE, 2);
  let tour;
  try { tour = JSON.parse(fs.readFileSync(resolve(file), "utf8")); } catch (e) { die(`cannot read the tour ${file}: ${e.message}`, 2); }
  const now = await readCollection(s, project, collection);
  const have = now.collection.tours.find(t => tour && t.id === tour.id);
  if (have) {
    // Its content as stored (the read model's steps back in the file's shape).
    const stored = { id: have.id, title: have.title, steps: have.steps.map(x => ({ occurrence: x.address.occurrence, block: x.target.block,
      ...(x.target.range ? { range: [x.target.range.a, x.target.range.b] } : {}), caption: x.caption, ...(x.title ? { title: x.title } : {}) })) };
    const strip = t => ({ ...t, steps: (t.steps ?? []).map(x => Object.fromEntries(Object.entries(x).filter(([k, v]) => !(k === "title" && v === "")))) });
    if (canonical(strip(stored)) === canonical(strip(tour))) {
      console.log(JSON.stringify({ ok: true, kind: "tour.create", already: true, project, collection, tour: tour.id, rev: now.rev, message: `tour ${tour.id} is already on ${project}/${collection} with this content; nothing sent` }));
      process.exit(0);
    }
  }
  const op = opt.op ?? `tour-${createHash("sha256").update(canonical({ project, collection, tour, rev: now.rev })).digest("hex").slice(0, 24)}`;
  const r = await send(s, "/api/cmd", { role: "agent", session: sessionId, cmd: { kind: "tour.create", id: op, project, canvas: collection, tour } });
  const result = r.body?.result ?? r.body;
  console.log(JSON.stringify({ op, ...result }));
  process.exit(result?.ok ? 0 : 1);
}

if (verb === "import") {
  const [, , project, input] = pos;
  if (!project || !input) die(USAGE, 2);
  const src = resolve(input);
  let stat;
  try { stat = fs.lstatSync(src); } catch { die(`not found: ${src}`); }
  if (stat.isSymbolicLink()) die(`refused: ${src} is a symbolic link`);
  const dir = stat.isDirectory() ? src : dirname(src);
  let entry = opt.entry ?? (stat.isDirectory() ? "index.html" : basename(src));
  const rel = relative(dir, resolve(dir, entry));
  if (rel.startsWith("..") || rel.startsWith(sep)) die(`refused: the entry ${entry} is outside ${dir}`);
  entry = rel.split(sep).join("/");
  const { files, skipped, missing = [] } = stat.isDirectory() ? collect(dir) : collectFile(src);
  if (!files.some(f => f.path === entry)) die(`no ${entry} in ${dir}`);
  const op = opt.op ?? `import-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
  const title = opt.title ?? basename(dir);
  const r = await send(s, "/api/import", { session: sessionId, import: { id: op, project, title, entry, files, ...(opt.id ? { block: opt.id } : {}) } });
  const result = r.body?.result;
  if (!result) die(`import failed: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  const out = { op, ...result, files: files.length, ...(skipped.length ? { skipped } : {}), ...(missing.length ? { missing } : {}) };
  if (!result.ok) { console.log(JSON.stringify(out)); process.exit(1); }
  if (opt.canvas) {
    const to = opt.x !== undefined && opt.y !== undefined ? { to: { x: Math.round(Number(opt.x)), y: Math.round(Number(opt.y)) } } : {};
    // The place has its own id per canvas: a retry with the same --op and the same --canvas gets the same answer;
    // after a place that failed (a wrong --canvas), the retry with the right one is a new command and places it.
    const placeId = `${op}.place.${opt.canvas}`;
    const id = placeId.length <= 120 ? placeId : `${op.slice(0, 80)}.place.${createHash("sha256").update(placeId).digest("hex").slice(0, 16)}`;
    const p = await send(s, "/api/cmd", { role: "agent", session: sessionId, cmd: { kind: "place", id, project, canvas: opt.canvas, block: result.block, ...to } });
    out.place = p.body?.result ?? p.body;
  }
  console.log(JSON.stringify(out));
  process.exit(out.place && !out.place.ok && out.place.reason !== "already-placed" ? 1 : 0);
}

die(USAGE, 2);
