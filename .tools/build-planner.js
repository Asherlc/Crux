import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';

const result = await build({
  stdin: { contents: 'import { mount } from "./.tools/planner-calendar.js"; mount();', resolveDir: process.cwd() },
  bundle: true, minify: true, write: false, platform: 'browser', format: 'iife', target: 'es2020', legalComments: 'inline'
});
const template = await readFile('.tools/planner-calendar.html', 'utf8');
const html = template.replace('<!--SCRIPT-->', () => result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
await mkdir('dist', { recursive: true });
await writeFile('dist/Crux-Planner.html', html);
console.log('Built dist/Crux-Planner.html (standalone, offline)');
