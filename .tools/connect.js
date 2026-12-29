import { dofek } from './dofek.js';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { relay } from './relay.js';
import { uploadFit } from './partners.js';

const bundle = await build({ entryPoints: ['.tools/room.js'], bundle: true, minify: true, write: false, platform: 'browser' });
const assets = {
  '/': ['text/html; charset=utf-8', await readFile('.tools/room.html')],
  '/room.js': ['text/javascript', bundle.outputFiles[0].contents],
  '/map.css': ['text/css', (await readFile('node_modules/leaflet/dist/leaflet.css','utf8')).replace(/url\([^)]*\)/gi, 'none')],
  '/leaflet-license': ['text/plain', await readFile('node_modules/leaflet/LICENSE')],
};
const { server, owner } = relay({ assets, dofek: await dofek(process.env), upload: uploadFit, stravaToken: process.env.CRUX_STRAVA_UPLOAD_TOKEN });
const port = Number(process.env.PORT || 8787);
server.listen(port, '127.0.0.1', () => {
  console.log('Open privately on this computer. Keep the owner key out of logs and shared messages.');
  console.log('http://127.0.0.1:' + server.address().port + '/#' + owner);
});
