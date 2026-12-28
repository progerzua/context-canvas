// Release tooling only. Package an explicit allowlist, never a project directory.
// The ZIP: canvas-build.mjs (Node 20+, no npm; Git only for Git sources), both review schemas, the project LICENSE,
// the license of every bundled npm package (LICENSE-<package>.txt) and INTEGRATION.md. The schemas also go next to
// the ZIP as separate files.
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync} from "node:fs";
import {createHash} from "node:crypto";
import {join, resolve} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const out = resolve(process.argv[2] || "release");
mkdirSync(out, {recursive: true});
const dir = mkdtempSync(join(tmpdir(), "canvas-release-"));
const schemas = ["canvas-review-1.schema.json", "canvas-review-1.1.schema.json"];
const name = `context-canvas-renderer-${version}.zip`;
try {
  execFileSync(process.execPath, [join(root,"scripts/build-renderer.mjs"), dir, "--licenses"]);
  for (const schema of schemas) copyFileSync(join(root,"schemas",schema), join(dir,schema));
  copyFileSync(join(root,"LICENSE"), join(dir,"LICENSE"));
  copyFileSync(join(root,"docs/INTEGRATION.md"), join(dir,"INTEGRATION.md"));
  const files = readdirSync(dir).sort();
  execFileSync("zip", ["-Xq",name,...files], {cwd:dir});
  for (const file of [...schemas,name]) copyFileSync(join(dir,file), join(out,file));
  const sha = createHash("sha256").update(readFileSync(join(out,name))).digest("hex");
  console.log(join(out,name));
  console.log(`files: ${files.join(", ")}`);
  console.log(`sha256: ${sha}`);
} finally { rmSync(dir,{recursive:true,force:true}); }
