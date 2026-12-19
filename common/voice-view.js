import { storage } from './store.js';
import { voiceLanguages, playVoice, stopCue } from './cues.js';

const key = 'climb-voice';
const enabled = language => typeof language === 'string' && Object.prototype.hasOwnProperty.call(voiceLanguages, language);
const foreground = page => page.alive && page.foreground();
const priority = ['off-course', 'hang', 'rest', 'complete', 'lap'];

export const voiceViews = {
  loadVoice() {
    this.voiceLanguage = ''; this.voiceNotice = ''; this.stopVoice();
    try {
      const value = storage.getItem(key);
      if (enabled(value)) this.voiceLanguage = value;
      else if (value != null && value !== '') this.voiceNotice = 'Invalid setting · voice off';
    } catch (_) { this.voiceNotice = 'Voice setting unavailable'; }
  },
  stopVoice() {
    this.voiceAt = null;
    try { stopCue(); } catch (_) {}
  },
  speakAlert(cue) {
    try {
      const s = this.session;
      if (!foreground(this) || !enabled(this.voiceLanguage) || !s || ['paused', 'finished'].includes(s.phase)
          || this.backgroundRequest || this.backgroundLeaving || Number.isFinite(s.backgroundAt)
          || this.view === 'voice' || String(this.view).startsWith('note')) return false;
      const now = Date.now();
      const gap = now - this.voiceAt;
      if (Number.isFinite(this.voiceAt) && gap >= 0 && gap < 2000 && !priority.includes(cue)) return false;
      this.voiceAt = now;
      return playVoice(this.voiceLanguage, cue) !== false;
    } catch (_) { return false; }
  },
  voiceView() {
    const session = this.session, setup = this.setup, owner = session || setup;
    if (!owner) return;
    const mode = owner.mode;
    const active = () => foreground(this) && this.view === 'voice' && this.session === session && this.setup === setup
      && (this.session || this.setup) === owner && owner.mode === mode;
    const button = (label, y, action, primary = false, x = 80, w = 155, size = 20) =>
      this.button(label, y, () => { if (active()) action(); }, primary, x, w, size);
    const language = enabled(this.voiceLanguage) ? this.voiceLanguage : '';
    const save = next => {
      this.stopVoice();
      try {
        storage.setItem(key, next);
        if (storage.getItem(key) !== next) throw Error('Voice save failed');
        this.voiceLanguage = next; this.voiceNotice = '';
      } catch (_) { this.voiceLanguage = ''; this.voiceNotice = 'Check setting · muted now'; }
      this.render();
    };
    this.text('VOICE ALERTS', 32, 24);
    this.text(this.voiceNotice || `Voice: ${language ? voiceLanguages[language] : 'Off'}`, 76, 17);
    Object.keys(voiceLanguages).forEach((code, index) => button(`${language === code ? '✓ ' : ''}${voiceLanguages[code]}`,
      116 + Math.floor(index / 2) * 58, () => save(code), language === code, index % 2 ? 245 : 80));
    button(language ? 'Off' : '✓ Off', 290, () => save(''), !language, language ? 80 : 140, language ? 155 : 200);
    if (language) button('Try voice', 290, () => {
      if (this.voiceLanguage !== language) return;
      try { this.voiceNotice = playVoice(language, 'preview') === false ? 'Audio busy or unavailable' : 'Preview requested · check volume'; }
      catch (_) { this.voiceNotice = 'Voice unavailable · try again'; }
      this.render();
    }, false, 245);
    this.text('Uses system media volume', 350, 16);
    button('Back', 395, () => this.back(), false, 160, 160);
  },
};
