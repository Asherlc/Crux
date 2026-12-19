import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { routeBookGroups } from './route-book.js';
import { inertRouteData } from './routes.js';

const connected = process.argv.includes('--catalogue');
const groups = routeBookGroups(await readFile('assets/round480/raw/openbeta.dat'));
const start = connected
  ? 'import { mountCatalogue } from "./.tools/catalogue-view.js"; mountCatalogue(document, mount());'
  : 'mount();';
const result = await build({
  stdin: { contents: 'import { mount } from "./.tools/routes.js"; ' + start, resolveDir: process.cwd() },
  bundle: true, minify: true, write: false, platform: 'browser', format: 'iife', target: 'es2020', legalComments: 'inline'
});
let template = await readFile('.tools/routes.html', 'utf8');
if (connected) {
  const panel = await readFile('.tools/catalogue-panel.html', 'utf8');
  template = template.replace("connect-src 'none'", "connect-src 'self'")
    .replace('<!--CATALOGUE-->', () => panel)
    .replace('Everything runs locally in this file.', 'Online requests run through this computer. The bundled book remains offline.');
}
const html = template.replace('<!--DATA-->', () => inertRouteData(groups))
  .replace('<!--SCRIPT-->', () => result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
if (connected) {
  const { catalogueServer } = await import('./catalogue.js');
  const server = catalogueServer(html);
  server.listen(0, '127.0.0.1', () => console.log('Open http://127.0.0.1:' + server.address().port + '/ · Ctrl+C to stop'));
} else {
  await mkdir('dist', { recursive: true });
  await writeFile('dist/Crux-Routes.html', html);
  console.log('Built dist/Crux-Routes.html (standalone, offline)');
}
