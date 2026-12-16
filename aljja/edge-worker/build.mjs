import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve, dirname} from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const files = ['index.html','styles.css','app.js','jobs.js','research.js','compare.js','fuel-prices.json',
  'public-notices.json','vnet-jobs.json','sw.js','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png','icon-maskable-512.png','work24-source.png'];
const assets = {};
for (const file of files) assets[file] = (await readFile(resolve(root, file))).toString('base64');
const source = await readFile(resolve(here, 'index.js'), 'utf8');
if (!source.includes('__ALJJA_ASSET_MAP__')) throw new Error('Asset marker missing');
await mkdir(resolve(here, 'dist'), {recursive:true});
await writeFile(resolve(here, 'dist/index.js'), source.replace('__ALJJA_ASSET_MAP__', JSON.stringify(assets)));
