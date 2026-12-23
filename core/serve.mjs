#!/usr/bin/env node
// The local server of a folder of projects (1.4): node core/serve.mjs <projects folder> [--port N]
// Loopback only. The token for the API is in <folder>/.server.json (readable by this user only).
import { startServer, LOCK_FILE } from "./persist/server.mjs";
import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";

const argv = process.argv.slice(2);
const root = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--port");
const pi = argv.indexOf("--port");
if (!root) {
  console.error("usage: node core/serve.mjs <projects folder> [--port N]");
  process.exit(2);
}
try {
  mkdirSync(resolve(root), { recursive: true });           // a new folder of projects starts empty
  const s = await startServer(root, { port: pi >= 0 ? Number(argv[pi + 1]) : 0 });
  console.log(`serving ${resolve(root)} at ${s.url}`);
  console.log(`open it: node core/cli.mjs open ${root}   (the token stays in ${join(resolve(root), ".server-token")})`);
  if (s.store.problems.length) console.log(`not opened:\n  ${s.store.problems.join("\n  ")}`);
  const stop = () => s.close().then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
