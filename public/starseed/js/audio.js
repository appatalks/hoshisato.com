// Procedural WebAudio: ambient winds/water, birds, and UI sounds. No assets.
export class AudioSys {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.master = null;
    this.ambientGain = null;
    this._birdTimer = null;
    this._started = false;
  }

  _ensure() {
    if (this.ctx) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      return true;
    } catch (e) { return false; }
  }

  // call from a user gesture
  unlock() {
    if (!this._ensure()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.value = this.enabled ? 0.5 : 0;
    if (!this._started) { this._startAmbient(); this._started = true; }
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.linearRampToValueAtTime(on ? 0.5 : 0, (this.ctx?.currentTime || 0) + 0.2);
  }

  _noiseBuffer(seconds = 2) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02; // brownish
      d[i] = last * 3.5;
    }
    return buf;
  }

  _startAmbient() {
    const c = this.ctx;
    this.ambientGain = c.createGain();
    this.ambientGain.gain.value = 0.16;
    this.ambientGain.connect(this.master);

    // wind: filtered noise with slow LFO
    const src = c.createBufferSource();
    src.buffer = this._noiseBuffer(4);
    src.loop = true;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 380; lp.Q.value = 0.4;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = c.createGain();
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain); lfoGain.connect(lp.frequency);
    lfo.start();
    src.connect(lp); lp.connect(this.ambientGain);
    src.start();

    // water wash: bandpassed noise, gentler
    const src2 = c.createBufferSource();
    src2.buffer = this._noiseBuffer(4);
    src2.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.7;
    const g2 = c.createGain(); g2.gain.value = 0.35;
    const lfo2 = c.createOscillator(); lfo2.frequency.value = 0.11;
    const lfo2g = c.createGain(); lfo2g.gain.value = 0.18;
    lfo2.connect(lfo2g); lfo2g.connect(g2.gain);
    lfo2.start();
    src2.connect(bp); bp.connect(g2); g2.connect(this.ambientGain);
    src2.start();

    // occasional birds
    const bird = () => {
      if (!this._started) return;
      if (this.enabled && Math.random() < 0.8) this._birdChirp();
      this._birdTimer = setTimeout(bird, 2500 + Math.random() * 7000);
    };
    this._birdTimer = setTimeout(bird, 3000);
  }

  _birdChirp() {
    const c = this.ctx;
    const t = c.currentTime;
    const notes = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < notes; i++) {
      const o = c.createOscillator();
      const g = c.createGain();
      const f = 2200 + Math.random() * 1400;
      o.frequency.setValueAtTime(f, t + i * 0.09);
      o.frequency.exponentialRampToValueAtTime(f * 0.8, t + i * 0.09 + 0.08);
      g.gain.setValueAtTime(0, t + i * 0.09);
      g.gain.linearRampToValueAtTime(0.035, t + i * 0.09 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.1);
      o.connect(g); g.connect(this.master);
      o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.14);
    }
  }

  _blip(freq, dur, type = 'sine', gain = 0.08, when = 0, slide = 0) {
    if (!this._ensure() || !this.enabled) return;
    const c = this.ctx;
    const t = c.currentTime + when;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type; o.frequency.value = freq;
    if (slide) {
      o.frequency.setValueAtTime(freq, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
    }
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  uiClick() { this._blip(720, 0.07, 'sine', 0.05); }
  uiSelect() { this._blip(880, 0.09, 'sine', 0.06); this._blip(1320, 0.1, 'sine', 0.035, 0.05); }
  uiError() { this._blip(220, 0.16, 'triangle', 0.07); }
  uiChat() { this._blip(980, 0.06, 'sine', 0.045); this._blip(1240, 0.07, 'sine', 0.03, 0.06); }
  build() { this._blip(160, 0.1, 'square', 0.04); this._blip(240, 0.12, 'square', 0.03, 0.08); }
  eventStinger() {
    this._blip(110, 0.5, 'triangle', 0.09);
    this._blip(165, 0.45, 'sine', 0.05, 0.1);
    this._blip(220, 0.5, 'sine', 0.04, 0.2);
  }
  blessChime() {
    const notes = [660, 830, 990, 1320];
    notes.forEach((f, i) => this._blip(f, 0.4, 'sine', 0.05, i * 0.09));
  }
  phaser() {
    // loud, punchy set-pulse phaser: bright zap with pitch slide + body thump
    this._blip(2100, 0.13, 'sawtooth', 0.17, 0, 320);
    this._blip(950, 0.15, 'square', 0.09, 0.012, 240);
    this._blip(130, 0.11, 'triangle', 0.11, 0);
  }
  transporterOut() {
    this._blip(280, 0.26, 'sine', 0.12, 0, 1500);
    this._blip(880, 0.18, 'sine', 0.05, 0.05, 1760);
  }
  transporterIn() {
    this._blip(1500, 0.22, 'sine', 0.1, 0, 320);
    this._blip(1046, 0.14, 'sine', 0.06, 0.1);
    this._blip(1318, 0.14, 'sine', 0.05, 0.18);
  }
  boom() {
    this._blip(90, 0.35, 'triangle', 0.09);
    this._blip(55, 0.4, 'sine', 0.07, 0.03);
  }
  creditsSting() {
    const notes = [523, 659, 784, 1046, 1318];
    notes.forEach((f, i) => this._blip(f, 0.9, 'sine', 0.05, i * 0.22));
  }
}