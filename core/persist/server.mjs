// The local server of a folder of projects: loopback only, one queue of changes (hub), commands over POST,
// confirmed state over SSE. Thin transport: the rules live in core/state, the disk adapter and the hub.
//
//   GET  /api/projects                          → { projects: [{ id, title, canvases: [{ id, title }] }], problems }
//   GET  /api/canvas?project=&canvas=           → { snapshot }
//   POST /api/cmd      { cmd, role, session }   → { result, snapshot }   (answered after the write)
//   POST /api/hold     { project, canvas, block, session } → { ok, lease, expiresAt }
//   POST /api/release  { lease, session }       → { ok }
//   POST /api/close    { session }              → { ok }   (the page is gone: its leases end)
//   GET  /api/events?session=&canvas=p~c[&canvas=…]  SSE: "snapshot" { canvas, snapshot }, "projects", "hold"
//   GET  /api/page?project=                     → { data: PageData, catalogRev } (blocks, links, code of a project)
//   POST /api/login                             → sets the HttpOnly, SameSite=Strict cookie for the browser
//   GET  /                                   gui.html, the one-pane GUI
//   GET  /workspace                          workspace-host.html, several panes of one project
//   GET  /app/client.js → dist/client.js
//   GET  /app/host.js → dist/host.js
//   GET  /app/workspace.js → dist/workspace-host.js
//                                            code only, no data. The URL name is not the file name.
//                                            No other /app name is served.
//   POST /api/import   { import: { id, project, block?, title, entry, files: [{ path, base64 }] }, session }
//   GET  /api/collection?project=&canvas=       → { rev, collection } (members, order, layout, tours, imported routes)
//   GET  /blocks/<key>/<project>/<id>/<path>    an imported copy, sandboxed (CSP), key = HMAC of the token
//
// The browser gets the token in the fragment (#token=…), which is never sent to a server and is removed from the
// history at once; the page trades it for the cookie. So the token is in no URL the server sees and in no log.
//
// Every /api request carries the token (header "Authorization: Bearer <t>", or ?token= for EventSource). The Host
// must be this loopback address and port, and an Origin, if sent, the same: a web page elsewhere cannot reach the
// data even through DNS rebinding. <root>/.server.json (mode 0600) holds { pid, port, token } for the CLI and keeps
// a second server off the same folder.
import http from "node:http";
import fs from "node:fs";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createProvenanceReader, openProjects } from "./node.mjs";
import { createHub } from "./dist/hub.js";
import { loadProject, projectPageData } from "../lib/project.mjs";
import { projectInput, readCollection } from "../state/dist/collection.js";
import { frontendScript, frontendStyles } from "../lib/render.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
// Cookies are not per port: every server on 127.0.0.1 sees the same jar. The name is per folder of projects, so two
// servers (two folders) never overwrite each other's login; it stays the same across restarts on new ports.
export const cookieName = root => `canvas_${createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16)}`;

export const LOCK_FILE = ".server.json";
const BODY_LIMIT = 1 << 20;
const IMPORT_BODY_LIMIT = 36 << 20;                         // 25 MiB of material in base64, with room
const TYPES = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  gif: "image/gif", webp: "image/webp", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/plain; charset=utf-8", woff2: "font/woff2" };
// An imported block runs in an opaque origin: no cookie, no access to the page or the API, even opened on its own.
// Its own files load by relative path; it cannot fetch, post forms or change its base.
const BLOCK_CSP = "sandbox allow-scripts allow-popups; connect-src 'none'; form-action 'none'; base-uri 'none'";
const SESSION_RE = /^[\w.:-]{1,80}$/;

const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

export const TOKEN_FILE = ".server-token";

/** The folder's token: made once (0600) and kept, so a browser stays logged in across server restarts. */
function tokenOf(root) {
  const file = join(root, TOKEN_FILE);
  try {
    const t = fs.readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{48}$/.test(t)) return t;
  } catch (e) { if (e.code !== "ENOENT") throw e; }
  const t = randomBytes(24).toString("hex");
  fs.writeFileSync(file, t + "\n", { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return t;
}

function takeLock(root) {
  const file = join(root, LOCK_FILE);
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return file; throw e; }
  let was = null;
  try { was = JSON.parse(text); } catch { /* unreadable */ }
  if (was && Number.isInteger(was.pid) && alive(was.pid)) {
    throw Object.assign(new Error(`another server (pid ${was.pid}, port ${was.port}) already serves ${root}`), { code: "LOCKED" });
  }
  // A lock with no live server behind it is left over: by a server that died, or damaged (empty, cut short). A
  // damaged one only seconds old may be another server writing it right now, so it is left to that server.
  if (!was && Date.now() - fs.statSync(file).mtimeMs < 2000) {
    throw Object.assign(new Error(`${file} is being written by another server; try again`), { code: "LOCKED" });
  }
  fs.rmSync(file, { force: true });
  return file;
}

/**
 * Start the server. opts: { port = 0, token?, fs? (FsOps for the store; tests inject failures), holdTtlMs?, holdMaxMs?, sessionGraceMs? }
 * @returns {Promise<{ url, port, token, store, hub, close(): Promise<void> }>}
 */
export async function startServer(rootArg, opts = {}) {
  const root = resolve(rootArg);
  if (!fs.statSync(root).isDirectory()) throw new Error(`${root} is not a folder`);
  const lockFile = takeLock(root);
  const store = openProjects(root, opts.fs ? { fs: opts.fs } : {});
  const hub = createHub(store, { now: () => Date.now(), after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } },
    { ...(opts.holdTtlMs ? { holdTtlMs: opts.holdTtlMs } : {}), ...(opts.holdMaxMs ? { holdMaxMs: opts.holdMaxMs } : {}) });
  const token = opts.token ?? tokenOf(root);
  const cookie = cookieName(root);
  // If the folder is (or becomes) a git repository, the token and the lock must not end up in a commit. A
  // .gitignore the user already has is left as it is.
  const ignore = join(root, ".gitignore");
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, `${TOKEN_FILE}\n${LOCK_FILE}\n`);
  const streams = new Set();
  const graces = new Set();                                // { res, session, canvases: Set }

  hub.subscribe(e => {
    for (const s of streams) {
      if (e.type === "projects") send(s.res, "projects", {});
      else if (e.type === "catalog") send(s.res, "catalog", { project: e.project, block: e.block });
      else if (s.canvases.has(e.canvas)) send(s.res, e.type, e.type === "snapshot" ? { canvas: e.canvas, snapshot: e.snapshot } : { canvas: e.canvas, held: e.held });
    }
  });

  const projectsView = () => {
    const st = store.getState();
    return {
      projects: st.projects.map(p => ({ id: p.id, title: p.title, canvases: p.canvases.map(c => ({ id: c, title: st.canvases[`${p.id}~${c}`]?.title ?? c })) })),
      problems: store.problems,
    };
  };

  // The data of a project page, from the project's folder (code read from its sources), plus canvases made later.
  const pageData = async id => {
    const info = store.getState().projects.find(p => p.id === id);
    if (!info) return { status: 404, body: { error: `no project ${id}` } };
    const file = join(root, id, "project.json");
    const text = fs.readFileSync(file, "utf8");
    // "partial": a source that does not resolve (a deleted branch, a moved repository) does not close the project;
    // its blocks come with the reason and no lines (core/lib/project.mjs). The static build stays strict.
    const loaded = loadProject(file, { resolve: "partial" });
    if (!loaded.model) return { status: 500, body: { error: "the project cannot be read", details: loaded.errors } };
    // A block an import made is shown in a sandboxed frame from its capability URL, never inline in this page. So it
    // never goes through the inline rendering either: nothing its HTML names (images, absolute paths) is read here,
    // and a broken reference in it cannot break the page of the whole project.
    const imported = new Map((loaded.model.own?.blocks ?? []).filter(b => b.kind === "explain" && typeof b.body?.file === "string")
      .map(b => [b.id, b.body.file]).filter(([bid, f]) => f.startsWith(join(root, id, "blocks", bid) + "/")));
    const model = !imported.size ? loaded.model : { ...loaded.model, own: { ...loaded.model.own,
      blocks: loaded.model.own.blocks.map(b => (imported.has(b.id) ? { ...b, body: { inline: "", format: "html" } } : b)) } };
    const built = await projectPageData(model);
    if (built.errors.length) return { status: 500, body: { error: "the project page cannot be built", details: built.errors } };
    for (const b of built.data.blocks) {
      const f = imported.get(b.id);
      if (!f) continue;
      const rel = f.slice(join(root, id, "blocks", b.id).length + 1).split("/").map(encodeURIComponent).join("/");
      b.html = `<iframe class="imported-block" sandbox="allow-scripts allow-popups" referrerpolicy="no-referrer" loading="lazy" style="width:100%;height:480px;border:0;display:block" src="/blocks/${blockKey(id, b.id)}/${id}/${b.id}/${rel}"></iframe>`;
    }
    const inline = new Set(built.data.project.canvases.map(c => c.id));
    const st = store.getState();
    for (const c of info.canvases) {
      if (!inline.has(c)) built.data.project.canvases.push({ id: c, title: st.canvases[`${id}~${c}`]?.title ?? c, placements: [] });
    }
    return { status: 200, body: { data: built.data, catalogRev: createHash("sha256").update(text).digest("hex").slice(0, 16) } };
  };

  // The read model of one Collection (core/state/collection.ts) at the store's current state: the project's blocks
  // and imported tours from its description (no code is read), the canvas and its tours from the store. rev and
  // collection are read in one synchronous step, so they always belong together. provenance: the origin of every
  // block of the project (core/state/reading.ts), read first and asynchronously (node.mjs createProvenanceReader:
  // git rev-parse only, kept while the refs' files and the descriptions are the same), so git never holds the hub.
  const readProvenance = opts.provenanceReader ?? createProvenanceReader();
  const exists = (st, project, canvas) => {
    const info = st.projects.find(p => p.id === project);
    return info && info.canvases.includes(canvas) && st.canvases[`${project}~${canvas}`] ? info : null;
  };
  const collectionView = async (project, canvas) => {
    if (!exists(store.getState(), project, canvas)) return { status: 404, body: { error: "no such collection" } };
    // An import can change project.json while git runs: then the store holds a block the model read before it does
    // not. One more read catches it up; a second miss is a real error.
    for (let attempt = 0; ; attempt++) {
      let pv;
      try { pv = await readProvenance(join(root, project, "project.json")); }
      catch (e) { return { status: 500, body: { error: "the project cannot be read", details: [String(e && e.message)] } }; }
      if (!pv.model) return { status: 500, body: { error: "the project cannot be read", details: pv.errors } };
      // From here on, one synchronous step.
      const st = store.getState();
      const info = exists(st, project, canvas);
      if (!info) return { status: 404, body: { error: "no such collection" } };
      const c = st.canvases[`${project}~${canvas}`];
      const snap = store.getSnapshot(project, canvas);
      const known = new Set(pv.model.blocks.map(b => b.gid));
      const behind = Object.keys(c.placements).some(b => !known.has(b)) || snap.tours.some(t => t.steps.some(x => !known.has(x.block)));
      if (behind && attempt === 0) continue;
      const input = projectInput(pv.model);
      if (!input.ok) return { status: 500, body: { error: "the project cannot be read", details: input.errors } };
      // Canvases made by canvas.create are not in project.json: the store's list is the one that counts.
      const p = { ...input.value, canvases: info.canvases.map(id => ({ id, title: st.canvases[`${project}~${id}`]?.title ?? id, placements: [] })) };
      const r = readCollection(p, canvas, c, snap.tours);
      if (!r.ok) return { status: 500, body: { error: "the collection cannot be read", details: r.errors } };
      return { status: 200, body: { rev: snap.rev, collection: r.value, provenance: Object.fromEntries(pv.provenance) } };
    }
  };

  const blockKey = (project, block) => createHmac("sha256", token).update(`${project}/${block}`).digest("hex").slice(0, 32);

  // GET /blocks/<key>/<project>/<id>/<path>: a file of an imported copy, inside blocks/<id>/ only.
  const blockFileReply = (res, pathname) => {
    const parts = pathname.split("/").slice(2).map(decodeURIComponent);
    const [key, project, block, ...rest] = parts;
    const notFound = () => page(res, 404, "text/plain; charset=utf-8", "not found");
    if (!key || !project || !block || !rest.length || !/^[a-z][a-z0-9_-]{0,63}$/.test(project) || !/^[A-Z]\d{1,6}$/.test(block)) return notFound();
    if (!same(key, blockKey(project, block))) return notFound();
    if (rest.some(s => !s || s.startsWith(".") || s.includes("\\") || s.includes("\0"))) return notFound();
    const base = join(root, project, "blocks", block);
    const file = resolve(base, ...rest);
    if (!file.startsWith(base + "/")) return notFound();
    let real;
    try { real = fs.realpathSync(file); } catch { return notFound(); }
    if (!real.startsWith(fs.realpathSync(base) + "/") || !fs.statSync(real).isFile()) return notFound();
    const ext = (real.split(".").pop() || "").toLowerCase();
    res.writeHead(200, { "content-type": TYPES[ext] || "application/octet-stream", "content-security-policy": BLOCK_CSP, "cache-control": "no-store",
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
    res.end(fs.readFileSync(real));
  };

  // One rendered document per HTML file. The two shells share the substitution, never the cached string:
  // whichever URL is opened first must not become the answer for the other.
  const SHELLS = { "/": "gui.html", "/workspace": "workspace-host.html" };
  // Public script name → file in dist/. /app/workspace.js is this host, not a file called workspace.js.
  const APP_JS = { client: "client.js", host: "host.js", workspace: "workspace-host.js" };
  const shellCache = new Map();
  const shell = file => {
    const hit = shellCache.get(file);
    if (hit !== undefined) return hit;
    const articleCss = file === "workspace-host.html"
      ? fs.readFileSync(join(HERE, "../frontend/article.css"), "utf8")
      : "";
    const html = fs.readFileSync(join(HERE, file), "utf8")
      .replace("/*__STYLES__*/", () => frontendStyles())
      .replace("/*__ARTICLE_CSS__*/", () => articleCss)
      .replace("/*__FRONTEND__*/", () => frontendScript());
    shellCache.set(file, html);
    return html;
  };

  let port = 0;
  const hosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if (!hosts().has(req.headers.host ?? "")) return reply(res, 403, { error: "wrong host" });
      const origin = req.headers.origin;
      if (origin !== undefined && ![...hosts()].some(h => origin === `http://${h}`)) return reply(res, 403, { error: "wrong origin" });
      if (req.method === "GET" && Object.hasOwn(SHELLS, url.pathname)) return page(res, 200, "text/html; charset=utf-8", shell(SHELLS[url.pathname]));
      if (req.method === "GET" && url.pathname.startsWith("/blocks/")) return blockFileReply(res, url.pathname);
      const app = /^\/app\/([A-Za-z0-9_-]+)\.js$/.exec(url.pathname);
      if (req.method === "GET" && app) {
        if (!Object.hasOwn(APP_JS, app[1])) return reply(res, 404, { error: "not found" });
        return page(res, 200, "text/javascript; charset=utf-8", fs.readFileSync(join(HERE, "dist", APP_JS[app[1]]), "utf8"));
      }
      if (!url.pathname.startsWith("/api/")) return reply(res, 404, { error: "not found" });
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
      const auth = same(bearer, token) || same(url.searchParams.get("token"), token) || same(cookieOf(req, cookie), token);
      if (!auth) return reply(res, 401, { error: "token required" });
      // Fetch metadata: a request made by another site (or by a sandboxed block) never reaches the API.
      const site = req.headers["sec-fetch-site"];
      if (site !== undefined && site !== "same-origin" && site !== "none") return reply(res, 403, { error: "cross-site request" });

      if (req.method === "POST" && url.pathname === "/api/login") {
        if (!same(bearer, token)) return reply(res, 401, { error: "log in with the token in the Authorization header" });
        res.setHeader("set-cookie", `${cookie}=${token}; HttpOnly; SameSite=Strict; Path=/`);
        return reply(res, 200, { ok: true });
      }
      if (req.method === "GET" && url.pathname === "/api/page") {
        const r = await pageData(url.searchParams.get("project") ?? "");
        return reply(res, r.status, r.body);
      }

      if (req.method === "GET" && url.pathname === "/api/projects") return reply(res, 200, projectsView());
      if (req.method === "GET" && url.pathname === "/api/canvas") {
        const snap = store.getSnapshot(url.searchParams.get("project") ?? "", url.searchParams.get("canvas") ?? "");
        return snap ? reply(res, 200, { snapshot: snap }) : reply(res, 404, { error: "no such canvas" });
      }
      if (req.method === "GET" && url.pathname === "/api/events") return events(req, res, url);
      if (req.method === "GET" && url.pathname === "/api/collection") {
        const r = await collectionView(url.searchParams.get("project") ?? "", url.searchParams.get("canvas") ?? "");
        return reply(res, r.status, r.body);
      }
      if (req.method !== "POST") return reply(res, 404, { error: "not found" });
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return reply(res, 415, { error: "send application/json" });
      const body = await readJson(req, url.pathname === "/api/import" ? IMPORT_BODY_LIMIT : BODY_LIMIT);
      if (body === undefined) return reply(res, 400, { error: "the body must be a JSON object of at most 1 MiB" });
      const session = typeof body.session === "string" && SESSION_RE.test(body.session) ? body.session : null;
      if (!session) return reply(res, 400, { error: "a session id is required" });

      if (url.pathname === "/api/cmd") {
        const role = body.role === "gui" ? "gui" : body.role === "agent" ? "agent" : null;
        if (!role) return reply(res, 400, { error: `"role" must be "gui" or "agent"` });
        const out = await hub.submit(body.cmd, { role, session });
        return reply(res, 200, out);
      }
      if (url.pathname === "/api/import") {
        const im = body.import;
        if (im === null || typeof im !== "object" || !Array.isArray(im.files)) return reply(res, 400, { error: `"import" must be { id, project, title, entry, files }` });
        const files = [];
        for (const f of im.files) {
          if (f === null || typeof f !== "object" || typeof f.path !== "string" || typeof f.base64 !== "string") return reply(res, 400, { error: "each file is { path, base64 }" });
          files.push({ path: f.path, bytes: new Uint8Array(Buffer.from(f.base64, "base64")) });
        }
        return reply(res, 200, { result: hub.importBlock({ ...im, files }) });
      }
      if (url.pathname === "/api/hold") return reply(res, 200, hub.hold(String(body.project ?? ""), String(body.canvas ?? ""), String(body.block ?? ""), session));
      if (url.pathname === "/api/release") return reply(res, 200, { ok: hub.release(String(body.lease ?? ""), session) });
      if (url.pathname === "/api/close") { hub.closeSession(session); return reply(res, 200, { ok: true }); }
      return reply(res, 404, { error: "not found" });
    } catch (e) {
      return reply(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  });

  function events(req, res, url) {
    const session = url.searchParams.get("session") ?? "";
    if (!SESSION_RE.test(session)) return reply(res, 400, { error: "a session id is required" });
    const canvases = new Set(url.searchParams.getAll("canvas"));
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    const s = { res, session, canvases };
    streams.add(s);
    // The current confirmed state first, so a reconnect never misses a change made while it was away.
    for (const key of canvases) {
      const i = key.indexOf("~");
      const snap = i > 0 ? store.getSnapshot(key.slice(0, i), key.slice(i + 1)) : null;
      if (snap) send(res, "snapshot", { canvas: key, snapshot: snap });
    }
    const beat = setInterval(() => res.write(": beat\n\n"), 15_000);
    req.on("close", () => {
      clearInterval(beat);
      streams.delete(s);
      // The page is gone (closed, reloaded, lost the connection): its drags are over. A page that reopens its stream
      // (it now shows another set of canvases) comes back within the grace, and its drag goes on.
      const grace = setTimeout(() => {
        graces.delete(grace);
        if (![...streams].some(o => o.session === session)) hub.closeSession(session);
      }, opts.sessionGraceMs ?? 1500);
      graces.add(grace);
    });
  }

  await new Promise((ok, fail) => { server.once("error", fail); server.listen(opts.port ?? 0, "127.0.0.1", ok); });
  port = server.address().port;
  try {
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, port, token, root }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  } catch (e) {
    await new Promise(done => server.close(done));          // another server took the folder meanwhile
    throw e.code === "EEXIST" ? Object.assign(new Error(`another server already serves ${root}`), { code: "LOCKED" }) : e;
  }

  const close = () => new Promise(done => {
    for (const s of streams) s.res.end();
    streams.clear();
    for (const g of graces) clearTimeout(g);
    graces.clear();
    server.close(() => {
      try {
        const now = JSON.parse(fs.readFileSync(lockFile, "utf8"));
        if (now.pid === process.pid && now.port === port) fs.rmSync(lockFile, { force: true });
      } catch { /* already gone */ }
      done();
    });
    server.closeAllConnections?.();
  });
  return { url: `http://127.0.0.1:${port}`, port, token, store, hub, close };
}

function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function cookieOf(req, name) {
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function page(res, status, type, text) {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" });
  res.end(text);
}

function reply(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function send(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function readJson(req, limit = BODY_LIMIT) {
  return new Promise(done => {
    let size = 0;
    const parts = [];
    req.on("data", c => { size += c.length; if (size > limit) { done(undefined); req.destroy(); } else parts.push(c); });
    req.on("end", () => {
      try {
        const v = JSON.parse(Buffer.concat(parts).toString("utf8"));
        done(v !== null && typeof v === "object" && !Array.isArray(v) ? v : undefined);
      } catch { done(undefined); }
    });
    req.on("error", () => done(undefined));
  });
}
