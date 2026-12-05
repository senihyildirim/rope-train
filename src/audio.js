// Tiny synthesized sound effects (WebAudio). No audio files.

const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export class Sfx {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.master = null;
    this.noise = null;
    this.lastChug = 0;
    this.lastCouple = 0;
    this.streak = 0;
  }

  // Browsers only allow audio after a user gesture; call this from one.
  unlock() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  live() {
    return this.enabled && this.ctx && this.ctx.state === 'running';
  }

  tone({ freq, to = freq, dur = 0.12, type = 'sine', gain = 0.2, delay = 0 }) {
    if (!this.live()) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to !== freq) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(amp).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  noiseBuffer() {
    if (!this.noise) {
      const length = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    return this.noise;
  }

  // A band of noise that sweeps from one pitch to another. `rasp` chops it
  // up that many times a second.
  hiss({ from, to, dur, gain, q = 1.2, delay = 0, rasp = 0 }) {
    if (!this.live()) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer();
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + dur);
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.06, dur * 0.3));
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = src.connect(filter).connect(amp);
    if (rasp) {
      const chop = this.ctx.createGain();
      chop.gain.value = 0.55;
      const lfo = this.ctx.createOscillator();
      lfo.type = 'sawtooth';
      lfo.frequency.setValueAtTime(rasp, t);
      lfo.frequency.linearRampToValueAtTime(rasp * 1.8, t + dur);
      const depth = this.ctx.createGain();
      depth.gain.value = 0.45;
      lfo.connect(depth).connect(chop.gain);
      lfo.start(t);
      lfo.stop(t + dur + 0.03);
      out = out.connect(chop);
    }
    out.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.03);
  }

  // A train drives one cell.
  chug() {
    if (!this.ready() || this.ctx.currentTime - this.lastChug < 0.075) return;
    this.lastChug = this.ctx.currentTime;
    this.hiss({ from: 620, to: 300, dur: 0.07, gain: 0.07, q: 1.4 });
    this.tone({ freq: 110, to: 80, dur: 0.05, type: 'sine', gain: 0.05 });
  }

  // A wagon hooks on. Wagons in quick succession climb a scale.
  couple() {
    if (!this.live()) return;
    const now = this.ctx.currentTime;
    this.streak = now - this.lastCouple < 6 ? this.streak + 1 : 0;
    this.lastCouple = now;
    const semis = SCALE[Math.min(this.streak, SCALE.length - 1)];
    const freq = 523.25 * 2 ** (semis / 12);
    this.tone({ freq: 190, to: 120, dur: 0.07, type: 'square', gain: 0.07 });
    this.tone({ freq, to: freq * 1.5, dur: 0.12, type: 'triangle', gain: 0.2, delay: 0.04 });
    this.tone({ freq: freq * 2, dur: 0.16, type: 'sine', gain: 0.07, delay: 0.1 });
  }

  // The train has all its wagons: its tunnel opens.
  ready() {
    this.tone({ freq: 1046.5, dur: 0.3, type: 'sine', gain: 0.16, delay: 0.2 });
    this.tone({ freq: 1318.5, dur: 0.45, type: 'sine', gain: 0.16, delay: 0.32 });
  }

  // A train drives into its tunnel.
  whistle() {
    for (const freq of [740, 932]) {
      this.tone({ freq, to: freq * 1.03, dur: 0.16, type: 'triangle', gain: 0.13 });
      this.tone({ freq, to: freq * 0.98, dur: 0.42, type: 'triangle', gain: 0.13, delay: 0.2 });
    }
    this.hiss({ from: 1800, to: 3200, dur: 0.6, gain: 0.05, q: 0.7 });
  }

  // The last seconds on the clock.
  tick() {
    this.tone({ freq: 1400, dur: 0.04, type: 'square', gain: 0.07 });
    this.tone({ freq: 700, dur: 0.05, type: 'sine', gain: 0.1 });
  }

  thud() {
    this.tone({ freq: 150, to: 85, dur: 0.12, type: 'sine', gain: 0.24 });
  }

  click() {
    this.tone({ freq: 660, to: 880, dur: 0.07, type: 'triangle', gain: 0.18 });
  }

  win() {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((freq, i) => {
      this.tone({ freq, dur: 0.28, type: 'triangle', gain: 0.24, delay: i * 0.09 });
    });
  }

  lose() {
    [392, 330, 262, 196].forEach((freq, i) => {
      this.tone({ freq, to: freq * 0.94, dur: 0.3, type: 'sine', gain: 0.24, delay: i * 0.14 });
    });
  }
}
