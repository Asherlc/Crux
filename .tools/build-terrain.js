import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';

const result = await build({
  stdin: { contents: 'import * as L from "leaflet"; import { mount } from "./.tools/terrain.js"; import { mountPlanner } from "./.tools/planner.js"; mount((container, area, apply) => mountPlanner(container, area, apply, L));', resolveDir: process.cwd() },
  bundle: true, minify: true, write: false, platform: 'browser', format: 'iife', target: 'es2020', legalComments: 'inline'
});
const licenses = await Promise.all(['d3-contour', 'd3-array', 'internmap', 'simplify-js', 'leaflet'].map(async name =>
  name + '\n' + await readFile('node_modules/' + name + '/LICENSE', 'utf8')));
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const template = await readFile('.tools/terrain.html', 'utf8');
// No Leaflet image assets: circles and CSS zoom buttons work fully offline.
const leafletCSS = (await readFile('node_modules/leaflet/dist/leaflet.css', 'utf8')).replace(/url\([^)]*\)/gi, 'none');
const html = template.replace(/<\/head>/i, () => '<style>' + leafletCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>').replace('<!--LICENSE-->', () => escape(licenses.join('\n\n')))
  .replace('<!--SCRIPT-->', () => result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
await mkdir('dist', { recursive: true });
await writeFile('dist/Crux-Terrain.html', html);
console.log('Built dist/Crux-Terrain.html with all assets bundled. Network is used only for explicit terrain downloads or opt-in USGS Topo tiles.');
