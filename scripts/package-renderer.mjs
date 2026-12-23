// Release tooling only. Package an explicit allowlist, never a project directory.
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {join, resolve} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const out = resolve(process.argv[2] || "release");
mkdirSync(out, {recursive: true});
const dir = mkdtempSync(join(tmpdir(), "canvas-release-"));
const schema = "canvas-review-1.schema.json";
const name = `context-canvas-renderer-${version}.zip`;
try {
  execFileSync(process.execPath, [join(root,"scripts/build-renderer.mjs"), dir]);
  copyFileSync(join(root,"schemas",schema), join(dir,schema));
  copyFileSync(join(root,"LICENSE"), join(dir,"LICENSE"));
  copyFileSync(join(root,"docs/INTEGRATION.md"), join(dir,"INTEGRATION.md"));
  execFileSync("zip", ["-Xq",name,"canvas-build.mjs",schema,"LICENSE","INTEGRATION.md"], {cwd:dir});
  for (const file of [schema,name]) copyFileSync(join(dir,file), join(out,file));
  console.log(join(out,name));
} finally { rmSync(dir,{recursive:true,force:true}); }
