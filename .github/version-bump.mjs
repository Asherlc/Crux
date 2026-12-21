import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const semver = value => {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  return match ? match.slice(1).map(Number) : null;
};
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const json = path => JSON.parse(readFileSync(path, 'utf8'));

const event = process.env.EVENT_SHA;
if (!event) throw new Error('EVENT_SHA is required');
const tags = git('tag', '--list', '--sort=-version:refname', '--format=%(refname:short)%09%(parent)%09%(subject)', 'v*')
  .split('\n').flatMap(line => {
    const match = /^(v\d+\.\d+\.\d+)\t([0-9a-f ]*)\t(.*)$/.exec(line);
    const version = match && semver(match[1].slice(1));
    return version ? [{ tag: match[1], parents: match[2].split(' '), subject: match[3], version }] : [];
  });

const reused = tags.find(({ tag, parents, subject }) => parents.includes(event) && subject === `Release ${tag.slice(1)}`);
if (reused) {
  git('checkout', '--detach', reused.tag);
  console.log(`Reusing ${reused.tag} at ${git('rev-parse', 'HEAD')}`);
  process.exit(0);
}

const source = semver(json('package.json').version);
if (!source) throw new Error('Invalid source package version');
const latest = tags[0];
const version = latest && compare(latest.version, source) > 0 ? latest.version : source;
version[2] += 1;
const versionName = version.join('.');
const currentCode = Number(json('app.json').app.version.code) || 0;
const latestCode = latest ? Number(JSON.parse(git('show', `${latest.tag}:app.json`)).app.version.code) || 0 : 0;
const code = Math.max(currentCode, latestCode) + 1;

execFileSync('npm', ['version', versionName, '--no-git-tag-version', '--ignore-scripts'], { stdio: 'inherit' });
const optionalFiles = existsSync('.workout/package.json') ? ['.workout/package.json', '.workout/app.json'] : [];
if (optionalFiles.length) {
  const workout = json('.workout/package.json');
  workout.version = versionName;
  writeFileSync('.workout/package.json', `${JSON.stringify(workout, null, 2)}\n`);
}
for (const path of ['app.json', ...optionalFiles.filter(path => path.endsWith('app.json'))]) {
  const sourceText = readFileSync(path, 'utf8');
  const next = sourceText.replace(/("version"\s*:\s*\{)([^}]*)(\})/, (match, start, body, end) => {
    const updated = body
      .replace(/("code"\s*:\s*)\d+/, `$1${code}`)
      .replace(/("name"\s*:\s*)"[^"]*"/, `$1"${versionName}"`);
    if (updated === body) return match;
    return `${start}${updated}${end}`;
  });
  if (next === sourceText) throw new Error(`Could not update app version in ${path}`);
  writeFileSync(path, next);
}
execFileSync('git', ['add', 'package.json', 'package-lock.json', 'app.json', ...optionalFiles]);
execFileSync('git', ['commit', '-m', `Release ${versionName}`], { stdio: 'inherit' });
git('tag', `v${versionName}`);
console.log(`Created v${versionName} at ${git('rev-parse', 'HEAD')}`);
