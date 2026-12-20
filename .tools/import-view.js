import { readFiles } from './import-files.js';
import { readImports } from '../common/import.js';
import { modes, styles } from '../common/session.js';
import { grades, boulderGrades, outdoorGrades, systemsByDiscipline } from '../common/grades.js';

const clock = ms => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m ${seconds % 60}s`;
};
const activeLap = (record, lap) => lap.finishedAt - lap.startedAt - (record.pauses || []).reduce((total, pause) =>
  total + Math.max(0, Math.min(lap.finishedAt, pause[1]) - Math.max(lap.startedAt, pause[0])), 0);
const measured = row => row.slice(1).some(value => value !== null);
const shortTime = at => new Date(at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

export function mountImport(document) {
  const files = document.querySelector('#import-files');
  if (!files) return () => {};
  const body = document.querySelector('#import-body');
  const status = document.querySelector('#import-status');
  const feedback = document.querySelector('#import-feedback');
  const errors = document.querySelector('#import-errors');
  const output = document.querySelector('#import-output');
  const outputLabel = document.querySelector('#import-output-label');
  const copy = document.querySelector('#import-copy');
  const selectOutput = document.querySelector('#import-select');
  const read = document.querySelector('#import-read');
  const prepare = document.querySelector('#import-prepare');
  const clear = document.querySelector('#import-clear');
  let rows = [], index = 0, lapPage = 0, reading = false, disposed = false;
  let modeReview = null;
  let token = 0, operation = 0, revision = 0;
  const listeners = [];
  const listen = (node, event, callback) => {
    node.addEventListener(event, callback);
    listeners.push(() => node.removeEventListener(event, callback));
  };
  const el = (tag, text, parent, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    if (parent) parent.appendChild(node);
    return node;
  };
  const invalidate = () => {
    operation++;
    feedback.textContent = '';
    output.value = '';
    output.hidden = outputLabel.hidden = copy.hidden = selectOutput.hidden = true;
  };
  const change = message => {
    modeReview = null;
    invalidate();
    status.textContent = message || 'Changes kept here. Prepare JSON when ready.';
  };
  const resetMode = (item, mode) => {
    if (item.mode === mode) return;
    item.mode = mode;
    item.gps = false;
    item.attempts.clear();
  };
  const announce = message => {
    status.textContent = feedback.textContent = message;
    feedback.focus();
    feedback.scrollIntoView({ block: 'nearest' });
  };
  const chooseMode = (items, mode) => {
    const affected = items.filter(item => item.mode !== mode);
    if (!affected.length) { status.textContent = 'Mode unchanged. Existing mappings and GPS choices kept.'; return; }
    if (affected.some(item => item.gps || item.attempts.size)) {
      modeReview = { items: affected, mode, focus: document.activeElement && document.activeElement.dataset.importFocus };
      render();
      return;
    }
    affected.forEach(item => resetMode(item, mode));
    change('Mode applied. Choose any recorded laps to map.'); render();
  };
  function render(restoreFocus) {
    const focusKey = restoreFocus || document.activeElement && document.activeElement.dataset && document.activeElement.dataset.importFocus;
    const version = ++revision;
    body.replaceChildren();
    read.disabled = reading || !files.files || !files.files.length;
    prepare.disabled = reading || !rows.length || Boolean(modeReview);
    if (!rows.length) return;
    const active = callback => (...args) => { if (!disposed && version === revision) callback(...args); };
    let scope = 'activity';
    const identify = (node, label) => { node.dataset.importFocus = scope + '-' + label; };
    const button = (label, parent, callback, disabled = false) => {
      const node = el('button', label, parent);
      identify(node, label);
      node.type = 'button';
      node.disabled = disabled;
      node.addEventListener('click', active(callback));
      return node;
    };
    const field = (label, parent, values, value, onChange) => {
      const wrapper = el('label', label, parent);
      const node = el('select', undefined, wrapper);
      identify(node, label);
      for (const [key, text] of values) {
        const option = el('option', text, node);
        option.value = key;
      }
      node.value = value;
      node.addEventListener('change', active(() => { change(); onChange(node.value); }));
      return node;
    };
    const checkbox = (label, parent, checked, onChange) => {
      const wrapper = el('label', undefined, parent, 'import-check');
      const node = el('input', undefined, wrapper);
      identify(node, label);
      node.type = 'checkbox';
      node.checked = checked;
      el('span', label, wrapper);
      node.addEventListener('change', active(() => { change(); onChange(node.checked); }));
      return node;
    };
    if (modeReview) {
      scope = 'mode-review';
      const review = modeReview;
      el('p', `Change to ${review.mode || 'no mode'}? This clears lap mappings and included GPS for ${review.items.length} ${review.items.length === 1 ? 'activity' : 'activities'}.`, body, 'import-warnings');
      button('Confirm mode change', body, () => {
        if (modeReview !== review) return;
        review.items.forEach(item => resetMode(item, review.mode));
        change('Mode changed. Lap mappings cleared and GPS excluded.'); render(review.focus);
      });
      const keep = button('Keep current modes', body, () => {
        if (modeReview !== review) return;
        change('Current modes and mappings kept.'); render(review.focus);
      });
      keep.focus();
      keep.scrollIntoView({ block: 'nearest' });
      return;
    }
    const selected = rows.filter(item => item.selected).length;
    el('p', `${selected} selected · ${rows.length - selected} excluded · ${rows.length} decoded`, body, 'import-muted');
    if (rows.length > 1) {
      scope = 'bulk';
      const bulk = el('div', undefined, body, 'import-actions');
      button('Select all activities', bulk, () => { rows.forEach(item => { item.selected = true; }); change(); render(); });
      button('Select none', bulk, () => { rows.forEach(item => { item.selected = false; }); change(); render(); });
      const bulkMode = field('Mode for selected activities', body,
        [['', 'Choose a mode'], ...['Outdoor', 'Indoor', 'Boulder'].map(mode => [mode, mode])], '', () => {});
      button('Apply mode to selected', body, () => {
        if (!bulkMode.value || !selected) { announce('Choose a mode and select at least one activity.'); return; }
        chooseMode(rows.filter(item => item.selected), bulkMode.value);
      });
      scope = 'navigation';
      const navigation = el('div', undefined, body, 'import-actions');
      button('Previous activity', navigation, () => { index--; lapPage = 0; change(); render(); }, index === 0);
      el('span', `${index + 1} / ${rows.length}`, navigation);
      button('Next activity', navigation, () => { index++; lapPage = 0; change(); render(); }, index + 1 === rows.length);
    }
    scope = 'activity';
    const item = rows[index], record = item.record;
    el('h3', item.name, body);
    checkbox('Include this activity', body, item.selected, checked => { item.selected = checked; render(); });
    el('p', `${record.format} · ${record.sport || 'Sport unspecified'} · ${shortTime(record.startedAt)}`, body, 'import-muted');
    el('p', `${clock(record.finishedAt - record.startedAt)} elapsed · ${clock(record.finishedAt - record.startedAt - record.pausedMs)} active`, body);
    const metrics = [['distanceM', 'Distance', 'm'], ['gainM', 'Overall gain', 'm'], ['calories', 'Energy', 'kcal'],
      ['avgHeartRate', 'Average HR', 'bpm'], ['maxHeartRate', 'Maximum HR', 'bpm']];
    el('p', metrics.map(([key, label, unit]) => record[key] === undefined ? `${label} unrecorded` : `${label} ${Math.round(record[key] * 10) / 10} ${unit}`).join(' · '), body, 'import-muted');
    const retained = record.trace.filter(measured).length;
    const positions = record.trace.filter(row => row[3] !== null && row[4] !== null).length;
    el('p', `${record.sourceSamples} source observations · ${retained} retained · ${positions} recorded positions`, body, 'import-muted');
    if (record.warnings.length) {
      const warnings = el('ul', undefined, body, 'import-warnings');
      record.warnings.forEach(warning => el('li', warning, warnings));
    }
    field('Activity mode required', body, [['', 'Choose a mode'], ...['Outdoor', 'Indoor', 'Boulder'].map(mode => [mode, mode])], item.mode, mode => {
      chooseMode([item], mode);
    });
    if (item.mode && item.mode !== 'Indoor') checkbox('Include recorded GPS in the phone import', body, item.gps, checked => { item.gps = checked; render(); });
    el('p', item.mode === 'Indoor' ? 'Indoor removes all GPS coordinates.' : item.gps ? 'Recorded GPS will be included.' : 'GPS excluded unless you choose to include it.', body, 'import-muted');
    el('h3', 'Optional recorded laps', body);
    el('p', 'No climbs are created by default. A source lap may be travel or recovery. Map only efforts you intend to log as climbs. Overall gain stays separate from climb ascent.', body, 'import-muted');
    if (!record.laps.length) el('p', record.pausedMs > 0 && record.pauses === undefined ? 'No lap mapping available because pause locations are unknown.' : 'No recorded lap times available.', body);
    else if (!item.mode) el('p', 'Choose an activity mode before mapping laps.', body);
    else {
      const pages = Math.ceil(record.laps.length / 5);
      lapPage = Math.min(lapPage, pages - 1);
      if (pages > 1) {
        scope = 'lap-navigation';
        const controls = el('div', undefined, body, 'import-actions');
        button('Previous laps', controls, () => { lapPage--; change(); render(); }, lapPage === 0);
        el('span', `${lapPage + 1} / ${pages} · ${item.attempts.size} mapped`, controls);
        button('Next laps', controls, () => { lapPage++; change(); render(); }, lapPage + 1 === pages);
      }
      record.laps.slice(lapPage * 5, lapPage * 5 + 5).forEach((lap, slot) => {
        const lapIndex = lapPage * 5 + slot;
        scope = 'lap-' + lapIndex;
        const card = el('div', undefined, body, 'import-lap');
        el('h4', `Lap ${lapIndex + 1} · ${lap.category}`, card);
        const activeMs = activeLap(record, lap);
        el('p', `${shortTime(lap.startedAt)} to ${shortTime(lap.finishedAt)} · ${clock(lap.finishedAt - lap.startedAt)} elapsed · ${clock(activeMs)} active`, card, 'import-muted');
        const include = checkbox('Log lap ' + (lapIndex + 1) + ' as an attempt', card, item.attempts.has(lapIndex), checked => {
          if (activeMs <= 0) return;
          if (!checked) item.attempts.delete(lapIndex);
          else {
            const discipline = item.mode === 'Outdoor' ? 'rock' : modes[item.mode][0];
            item.attempts.set(lapIndex, { discipline, system: systemsByDiscipline[discipline][0], grade: null, style: 'Attempt', routeName: '' });
          }
          render();
        });
        include.disabled = activeMs <= 0;
        if (activeMs <= 0) el('p', 'Entire lap paused. It cannot be logged as a climb.', card);
        const mapping = item.attempts.get(lapIndex);
        if (!mapping) return;
        const grid = el('div', undefined, card, 'import-grid');
        if (item.mode !== 'Outdoor') field('Discipline', grid, modes[item.mode].map(value => [value, value]), mapping.discipline, value => {
          mapping.discipline = value; mapping.system = systemsByDiscipline[value][0]; mapping.grade = null; render();
        });
        field('Grade system', grid, systemsByDiscipline[mapping.discipline].map(value => [value, value]), mapping.system, value => {
          mapping.system = value; mapping.grade = null; render();
        });
        const ladder = (mapping.discipline === 'boulder' ? boulderGrades : item.mode === 'Outdoor' ? outdoorGrades : grades)[mapping.system];
        field('Grade', grid, [['', 'Ungraded'], ...ladder.map(value => [value, value])], mapping.grade || '', value => { mapping.grade = value || null; });
        field('Style', grid, styles.map(value => [value, value]), mapping.style, value => { mapping.style = value; });
        const nameLabel = el('label', 'Route name optional', card);
        const name = el('input', undefined, nameLabel);
        identify(name, 'Route name optional');
        name.type = 'text'; name.value = mapping.routeName; name.maxLength = 120;
        name.addEventListener('input', active(() => { mapping.routeName = name.value; change(); }));
        el('p', lap.ascentM === undefined ? 'Climb ascent unrecorded.' : `Recorded lap ascent ${lap.ascentM} m.`, card, 'import-muted');
      });
    }
    if (focusKey) {
      const next = Array.from(body.querySelectorAll('[data-import-focus]')).find(node => node.dataset.importFocus === focusKey);
      if (next) next.focus();
    }
  }
  listen(files, 'change', () => {
    token++; reading = false; rows = []; index = lapPage = 0;
    change('Files selected. Read files to review them.'); errors.replaceChildren(); render();
  });
  listen(read, 'click', async () => {
    const id = ++token;
    reading = true; rows = []; index = lapPage = 0;
    change('Reading local files…'); errors.replaceChildren(); render();
    try {
      const result = await readFiles(files.files, () => !disposed && token === id);
      if (disposed || token !== id) return;
      rows = result.records.map(value => ({ ...value, selected: true, mode: '', gps: false, attempts: new Map() }));
      result.errors.forEach(error => el('li', error, errors));
      status.textContent = `${rows.length} ${rows.length === 1 ? 'activity' : 'activities'} decoded · ${result.errors.length} ${result.errors.length === 1 ? 'report' : 'reports'}. Choose modes and review before preparing.`;
    } catch (error) { if (!disposed && token === id) status.textContent = error.message; }
    finally { if (!disposed && token === id) { reading = false; render(); } }
  });
  listen(clear, 'click', () => {
    token++; reading = false; rows = []; files.value = ''; index = lapPage = 0;
    change('Import cleared. No files were saved.'); errors.replaceChildren(); render();
  });
  listen(prepare, 'click', () => {
    if (disposed || reading || modeReview) return;
    invalidate();
    try {
      const chosen = rows.filter(item => item.selected);
      if (!chosen.length) throw Error('Select at least one activity.');
      const activities = chosen.map(item => {
        if (!item.mode) throw Error('Choose a mode for ' + item.name);
        const { sport, laps, warnings, ...row } = item.record;
        row.mode = item.mode;
        row.trace = row.trace.map(sample => item.mode === 'Indoor' || !item.gps ? [sample[0], sample[1], sample[2], null, null] : sample.slice());
        row.attempts = Array.from(item.attempts.entries()).sort((a, b) => a[0] - b[0]).map(([index, mapping]) => {
          const lap = laps[index];
          const attempt = { startedAt: lap.startedAt, finishedAt: lap.finishedAt,
            discipline: mapping.discipline, system: mapping.system, grade: mapping.grade, style: mapping.style };
          for (const key of ['ascentM', 'avgHeartRate', 'maxHeartRate']) if (lap[key] !== undefined) attempt[key] = lap[key];
          if (mapping.routeName.trim()) attempt.routeName = mapping.routeName;
          return attempt;
        });
        return row;
      });
      const json = JSON.stringify({ activities });
      readImports(json);
      output.value = json;
      output.hidden = outputLabel.hidden = copy.hidden = selectOutput.hidden = false;
      announce('Validated JSON ready. In Zepp open Logbook → Import activities. Review before saving. Sharing may reveal recorded GPS and heart rate.');
    } catch (error) { announce(error.message); }
  });
  listen(copy, 'click', async () => {
    if (!output.value) return;
    const id = ++operation, json = output.value;
    try {
      const clipboard = document.defaultView && document.defaultView.navigator && document.defaultView.navigator.clipboard;
      if (!clipboard) throw Error('Clipboard unavailable');
      await clipboard.writeText(json);
      if (!disposed && operation === id && output.value === json) announce('Copied. In Zepp open Logbook → Import activities.');
    } catch (_) {
      if (!disposed && operation === id && output.value === json) {
        output.focus(); output.select();
        status.textContent = feedback.textContent = 'Select and copy the JSON into Zepp Logbook → Import activities.';
        output.scrollIntoView({ block: 'nearest' });
      }
    }
  });
  listen(selectOutput, 'click', () => { if (output.value) { output.focus(); output.select(); } });
  const cleanup = () => {
    disposed = true; token++; revision++; invalidate(); rows = [];
    listeners.forEach(remove => remove());
    body.replaceChildren();
  };
  if (document.defaultView) listen(document.defaultView, 'pagehide', cleanup);
  invalidate(); render();
  return cleanup;
}
