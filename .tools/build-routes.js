import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { routeBookGroups } from './route-book.js';
import { inertRouteData } from './routes.js';

const groups = routeBookGroups(await readFile('assets/round480/raw/openbeta.dat'));
const result = await build({
  stdin: { contents: 'import { mount } from "./.tools/routes.js"; mount();', resolveDir: process.cwd() },
  bundle: true, minify: true, write: false, platform: 'browser', format: 'iife', target: 'es2020', legalComments: 'inline'
});
const template = await readFile('.tools/routes.html', 'utf8');
const html = template.replace('<!--DATA-->', () => inertRouteData(groups))
  .replace('<!--SCRIPT-->', () => result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
await mkdir('dist', { recursive: true });
await writeFile('dist/Crux-Routes.html', html);
console.log('Built dist/Crux-Routes.html (standalone, offline)');
