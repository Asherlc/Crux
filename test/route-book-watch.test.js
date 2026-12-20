import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validFix, rangeTo } from '../common/outdoor.js';
import { gradeRank } from '../common/grades.js';
import { routeMatches } from '../common/watch-gps.js';

const source = readFileSync(new URL('../common/route-book.js', import.meta.url), 'utf8');
function lookup(sectors) {
  let reads = 0;
  const nearbySectors = point => { reads++; return sectors.map(route => ({ ...route, point: { ...point }, location: 'Saved sector' })); };
  const nearbyBook = new Function('nearbySectors','validFix','rangeTo','gradeRank','routeMatches',
    source.replace(/^import .*;\n/gm,'').replace('export function nearbyBook','function nearbyBook')+'\nreturn nearbyBook;')(
    nearbySectors,validFix,rangeTo,gradeRank,routeMatches);
  return { nearbyBook, reads: () => reads };
}
const point = { lat: 40, lon: -120 };
const route = (name, grade, pitches = [{ discipline:'rock', system:'YDS', grade }]) => ({ name, point, location:'Saved sector', pitches });

test('manual route book reads saved sectors, uses hardest YDS pitch, distance and grade sorting', () => {
  const d = lookup([route('Easy','5.8'), route('Hard','5.11b'), route('Mixed','5.9',[{discipline:'rock',system:'YDS',grade:'5.9'},{discipline:'rock',system:'YDS',grade:'5.12a'}])]);
  const rows = d.nearbyBook(point);
  assert.deepEqual(rows.map(row => [row.name,row.grade,row.location,row.metres]), [['Mixed','5.12a','Saved sector',0],['Hard','5.11b','Saved sector',0],['Easy','5.8','Saved sector',0]]);
  assert.equal(d.reads(),1);
});

test('automatic route book uses supplied matches without sector reads and keeps only located single rock YDS pitches', () => {
  const d = lookup([]), rows = d.nearbyBook(point,[route('Good','5.10a'), route('Multi','5.12a',[{discipline:'rock',system:'YDS',grade:'5.9'},{discipline:'rock',system:'YDS',grade:'5.12a'}]), route('Sport','6a',[{discipline:'rock',system:'French',grade:'6a'}]), { ...route('No location','5.9'), location:'' }]);
  assert.deepEqual(rows.map(row => row.name),['Good']);
  assert.equal(d.reads(),0);
});
