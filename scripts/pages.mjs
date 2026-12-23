// Publish only the Agent Hub review and its preview. Never upload a project root.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
execFileSync(process.execPath, ['core/build.mjs', 'examples/agent-hub','--lang','en'], {stdio:'inherit'});
mkdirSync('_site',{recursive:true});
const files = ['index.html','review.html','preview.png'];
if (readdirSync('_site').some(name=>!files.includes(name))) throw Error('Use an empty _site folder');
const page = readFileSync('examples/agent-hub/out/index.html','utf8');
if (page.includes(process.cwd()) || !page.includes('data:image/svg+xml')) throw Error('Unexpected demo output');
writeFileSync('_site/review.html',page);
copyFileSync('docs/media/canvas-overview.png','_site/preview.png');
copyFileSync('scripts/landing.html','_site/index.html');
