import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';

const result = await build({
  stdin: { contents: 'import { mount } from "./.tools/journal.js"; mount();', resolveDir: process.cwd() },
  bundle: true, minify: true, write: false, platform: 'browser', format: 'iife', target: 'es2020', legalComments: 'inline'
});
const license = await readFile('node_modules/exifr/LICENSE', 'utf8');
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const template = await readFile('.tools/journal.html', 'utf8');
const html = template.replace('<!--LICENSE-->', () => escape(license))
  .replace('<!--SCRIPT-->', () => result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
await mkdir('dist', { recursive: true });
await writeFile('dist/Crux-Journal.html', html);
console.log('Built dist/Crux-Journal.html (standalone, offline)');
