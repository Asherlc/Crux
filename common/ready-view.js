import { Geolocation } from '@zos/sensor';
import { freshFix } from './watch-gps.js';
import { validFix } from './outdoor.js';

const recent = (at, now) => Number.isFinite(at) && now >= at && now - at <= 5000;
export const readyViews = {
  openReady() {
    if (this.session) return;
    this.show('ready');
  },
  readyCurrent(token) {
    return this.alive && this.foreground() && !this.session && this.view === 'ready' &&
      this.readyToken === token && this.setup === token.setup;
  },
  startReady() {
    if (this.readyToken || !this.alive || !this.foreground() || this.session || this.view !== 'ready') return;
    const token = { setup: this.setup, heartRate: null, hrAt: null, altitude: null, altAt: null, point: null, fixAt: null };
    this.readyToken = token;
    token.hrListener = () => {
      if (!this.readyCurrent(token)) return;
      try {
        const hr = this.heart.getCurrent();
        token.heartRate = Number.isFinite(hr) && hr > 0 && hr <= 254 ? hr : null;
        token.hrAt = token.heartRate === null ? null : Date.now();
        token.hrSource = token.heartRate === null ? null : this.heart.source;
      } catch (_) { token.heartRate = null; token.hrAt = null; token.hrSource = null; }
      this.updateReady();
    };
    try { this.heart.onCurrentChange(token.hrListener); } catch (_) {}
    token.altListener = () => { if (this.readyCurrent(token)) { this.readReadyAltitude(token); this.updateReady(); } };
    try { this.barometer.onChange(token.altListener); } catch (_) {}
    if (this.setup.gpsEnabled && ['Outdoor', 'Boulder'].includes(this.setup.mode)) {
      try {
        token.geo = new Geolocation();
        token.geoListener = () => {
          if (!this.readyCurrent(token)) return;
          try {
            if (token.geo.getStatus() !== 'A') throw Error('No fix');
            const point = { lat: token.geo.getLatitude({ format: 'DD' }), lon: token.geo.getLongitude({ format: 'DD' }) };
            if (!validFix(point)) throw Error('Invalid fix');
            token.point = point; token.fixAt = Date.now();
          } catch (_) { token.point = null; token.fixAt = null; }
          this.updateReady();
        };
        token.geo.onChange(token.geoListener); token.geo.start();
      } catch (_) {
        try { if (token.geo) token.geo.offChange(token.geoListener); } catch (_) {}
        try { if (token.geo) token.geo.stop(); } catch (_) {}
        token.geo = null;
      }
    }
    this.pollReady();
  },
  readReadyAltitude(token) {
    if (!this.readyCurrent(token)) return;
    try {
      const altitude = this.barometer.getAltitude();
      token.altitude = Number.isFinite(altitude) && altitude >= -500 && altitude <= 9000 ? altitude : null;
      token.altAt = token.altitude === null ? null : Date.now();
    } catch (_) { token.altitude = null; token.altAt = null; }
  },
  pollReady() {
    const token = this.readyToken;
    if (!token || !this.readyCurrent(token)) return;
    this.readReadyAltitude(token);
    if (token.geo) {
      try { if (token.geo.getStatus() !== 'A') { token.point = null; token.fixAt = null; } }
      catch (_) { token.point = null; token.fixAt = null; }
    }
    this.updateReady();
  },
  stopReady(transfer = false) {
    const token = this.readyToken;
    this.readyToken = null;
    if (!token) return;
    try { this.heart.offCurrentChange(token.hrListener); } catch (_) {}
    if (!transfer) this.stopHeart();
    try { this.barometer.offChange(token.altListener); } catch (_) {}
    try { if (token.geo) token.geo.offChange(token.geoListener); } catch (_) {}
    try { if (token.geo) token.geo.stop(); } catch (_) {}
  },
  startFromReady() {
    const token = this.readyToken;
    if (!token || !this.readyCurrent(token)) return;
    const now = Date.now();
    try { if (!token.geo || token.geo.getStatus() !== 'A') token.point = null; }
    catch (_) { token.point = null; }
    const seed = { point: freshFix(token.point, token.fixAt, now) ? { ...token.point } : null,
      fixAt: token.fixAt, altitude: recent(token.altAt, now) ? token.altitude : null, altAt: token.altAt };
    this.stopReady(true);
    this.saveSetup(seed);
  },
  readyView() {
    this.startReady();
    this.text('SIGNALS', 48, 27);
    this.text('', 112, 28, undefined, 'readyHR');
    this.text('', 169, 28, undefined, 'readyAltitude');
    this.text('', 226, 23, undefined, 'readyGPS');
    this.text('Start without waiting if needed', 269, 18);
    this.button('Start now', 310, () => this.startFromReady(), true);
    this.button('Back', 374, () => this.show('setup'), false, 140, 200);
    this.updateReady();
  },
  updateReady() {
    const token = this.readyToken;
    if (!token || !this.readyCurrent(token)) return;
    const now = Date.now();
    const gps = !['Outdoor', 'Boulder'].includes(this.setup.mode) ? 'GPS not used' :
      !this.setup.gpsEnabled ? 'GPS off' : !token.geo ? 'GPS unavailable' : freshFix(token.point, token.fixAt, now) ? 'GPS ready' : 'GPS finding';
    const labels = { readyHR: this.selectedStrap() ? `HR · ${this.heartText(now, token.heartRate, token.hrAt, token.hrSource)}` : recent(token.hrAt, now) ? `HR · ${token.heartRate} bpm` : 'HR · Waiting',
      readyAltitude: recent(token.altAt, now) ? `Altitude · ${Math.round(token.altitude)} m` : 'Altitude · Waiting', readyGPS: gps };
    Object.keys(labels).forEach(key => { if (this.dynamic[key]) this.dynamic[key].setProperty(this.dataTextProperty, labels[key]); });
  }
};
