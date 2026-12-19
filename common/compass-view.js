import { Compass } from '@zos/sensor';
import * as ui from '@zos/ui';
import { validFix, rangeTo } from './outdoor.js';
import { formatDistance } from './navigation.js';

const C = { white: 0xf4f7fa, lime: 0xc5fa45, coral: 0xff887a, muted: 0x9aaaba, slate: 0x354755 };
const DIRECTIONS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const active = page => page.alive === true && page.view === 'compass' && !page.focusLost && page.session
  && page.session.finishedAt == null && ['approach', 'prep', 'rest', 'climb', 'descent'].includes(page.session.phase);

function stopSensor(page) {
  const sensor = page.compassSensor;
  page.compassSensor = null;
  if (sensor) { try { sensor.stop(); } catch (_) {} }
}
function startSensor(page) {
  if (page.compassAttempted) return;
  page.compassAttempted = true;
  page.compassStatus = 'Waiting for compass';
  try {
    page.compassSensor = new Compass();
    page.compassSensor.start();
  } catch (_) { stopSensor(page); page.compassStatus = 'Compass unavailable'; }
}
function setText(page, key, value) {
  if (!page.dynamic[key] || page.compassLabels[key] === value) return;
  page.dynamic[key].setProperty(ui.prop.TEXT, value);
  page.compassLabels[key] = value;
}
function targets(page) {
  const gps = page.session && page.session.gps || {};
  const pins = Array.isArray(gps.pins) ? gps.pins.slice(0, 12) : [];
  const target = page.mapTarget && validFix(page.mapTarget.point) ? page.mapTarget : null;
  const name = target && Array.from(target.name);
  const temporary = target ? [{ name: name.length > 14 ? name.slice(0, 13).join('') + '…' : target.name, point: target.point }] : [];
  return temporary.concat([{ name: 'Trailhead', point: validFix(gps.start) ? gps.start : null }],
    pins.map((p, i) => ({ name: `Pin ${i + 1}`, point: p })).filter(item => validFix(item.point)));
}
function targetText(page) {
  if (page.session.mode === 'Indoor') return 'Watch heading';
  if (page.compassSessionId !== page.session.startedAt) {
    page.compassSessionId = page.session.startedAt;
    page.compassTargetIndex = 0;
  }
  const temporary = page.mapTarget && validFix(page.mapTarget.point) ? page.mapTarget : null;
  if (page.compassMapTarget !== temporary) { page.compassMapTarget = temporary; page.compassTargetIndex = 0; }
  const items = targets(page);
  const index = Number.isInteger(page.compassTargetIndex) && page.compassTargetIndex >= 0 && page.compassTargetIndex < items.length ? page.compassTargetIndex : 0;
  page.compassTargetIndex = index;
  const target = items[index];
  if (!target.point) return page.gpsEnabled === false ? 'GPS off · no saved trailhead' : 'Trailhead not saved';
  if (page.gpsEnabled === false) return `${target.name} · GPS off`;
  let fix = null;
  try { fix = page.liveFix(); } catch (_) {}
  const range = rangeTo(fix, target.point);
  if (!range || !Number.isFinite(range.metres) || !Number.isFinite(range.bearing)) return `${target.name} · ${page.gpsEnabled === false ? 'GPS off' : 'no fresh GPS'}`;
  if (range.metres <= 5) return `At ${target.name} · ${formatDistance(range.metres)}`;
  return `${target.name} · ${formatDistance(range.metres)} · ${Math.round(range.bearing) % 360}° true`;
}
function drawDial(page) {
  const canvas = page.dynamic.compassCanvas;
  if (!canvas) return;
  const heading = page.compassHeading;
  const key = String(heading);
  if (page.compassDialKey === key) return;
  page.compassDialKey = key;
  try {
    canvas.clear({ x: 0, y: 0, w: 240, h: 188 });
    const at = (degrees, radius) => {
      const a = degrees * Math.PI / 180;
      return [120 + Math.sin(a) * radius, 94 - Math.cos(a) * radius];
    };
    const line = (a, b, color, width = 2) => {
      canvas.setPaint({ color, line_width: width });
      canvas.drawLine({ x1: Math.round(a[0]), y1: Math.round(a[1]), x2: Math.round(b[0]), y2: Math.round(b[1]) });
    };
    for (let i = 0; i < 36; i++) line(at(i * 10, 70), at((i + 1) * 10, 70), C.slate, 1);
    for (let i = 0; i < 24; i++) line(at(i * 15, i % 6 === 0 ? 57 : 64), at(i * 15, 70), i === 0 ? C.coral : i % 6 === 0 ? C.white : C.muted);
    [['N', 113, 0], ['E', 212, 83], ['S', 113, 168], ['W', 11, 83]].forEach(([text, x, y]) => {
      canvas.drawText({ x, y, text, text_size: 18, color: text === 'N' ? C.coral : C.white });
    });
    if (heading !== null) {
      const tip = at(heading, 52), left = at(heading - 135, 10), right = at(heading + 135, 10);
      line(at(heading + 180, 38), [120, 94], C.muted, 3);
      line([120, 94], tip, C.lime, 4);
      line(tip, left, C.lime); line(left, right, C.lime); line(right, tip, C.lime);
      line([116, 94], [124, 94], C.white); line([120, 90], [120, 98], C.white);
    }
  } catch (_) {
    try { canvas.setProperty(ui.prop.VISIBLE, false); } catch (_) {}
    page.dynamic.compassCanvas = null; page.compassDialKey = null;
  }
}
function refresh(page, target) {
  const heading = page.compassHeading;
  setText(page, 'compassHeading', heading === null ? page.compassStatus : `${heading}° ${DIRECTIONS[Math.round(heading / 45) % 8]}`);
  setText(page, 'compassRange', target);
  drawDial(page);
}

export const compassViews = {
  compassView() {
    this.compassLabels = {};
    this.compassDialKey = null;
    this.compassHeading = null;
    this.text('COMPASS', 35, 22, C.white);
    this.text('', 74, 24, C.lime, 'compassHeading');
    this.dynamic.compassCanvas = null;
    try {
      if (ui.widget.CANVAS !== undefined) this.dynamic.compassCanvas = this.add(ui.widget.CANVAS, { x: 120, y: 114, w: 240, h: 188 });
    } catch (_) { /* Text and Back remain usable without CANVAS support. */ }
    this.text('', 308, 17, C.white, 'compassRange');
    const canCycle = this.session && this.session.mode !== 'Indoor' && targets(this).length > 1;
    if (canCycle) this.button('Next target', 346, () => {
      if (!active(this)) return;
      this.compassTargetIndex = ((this.compassTargetIndex || 0) + 1) % targets(this).length;
      setText(this, 'compassRange', targetText(this));
    });
    this.button('Back', canCycle ? 402 : 360, () => { this.closeCompass(); this.show('menu'); }, false, 140, 200);
    if (!active(this)) { this.closeCompass(); return; }
    if (this.compassSensor) this.compassStatus = 'Waiting for compass';
    startSensor(this);
    // Sensor reads belong to foreground ticks. The initial dial has no cached needle.
    refresh(this, targetText(this));
  },
  updateCompass() {
    if (!active(this)) { this.closeCompass(); return; }
    startSensor(this);
    this.compassHeading = null;
    if (this.compassSensor) {
      try {
        if (this.compassSensor.getStatus() !== true) this.compassStatus = 'Calibrate compass';
        else {
          const angle = this.compassSensor.getDirectionAngle();
          if (Number.isFinite(angle) && angle >= 0 && angle <= 360) this.compassHeading = Math.round(angle) % 360;
          else this.compassStatus = angle === 'INVALID' ? 'Calibrate compass' : 'Heading unavailable';
        }
      } catch (_) { stopSensor(this); this.compassStatus = 'Compass unavailable'; }
    }
    refresh(this, targetText(this));
  },
  closeCompass() {
    stopSensor(this);
    this.compassAttempted = false;
    this.compassHeading = null;
    this.compassStatus = !this.session ? 'Start a session' : this.session.phase === 'paused' ? 'Session paused'
      : this.session.phase === 'finished' || this.session.finishedAt != null ? 'Session finished' : 'Compass closed';
    if (this.alive && this.view === 'compass' && this.compassLabels) refresh(this, '');
  }
};
