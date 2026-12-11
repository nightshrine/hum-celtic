// 音を鳴らす係。Tone.js の Sampler をトラックごとに持ち、並べた音を Transport で再生する。
// Tone は index.html で先に読み込んだグローバルを使う。

import { INSTRUMENTS, TRACK_ORDER } from './styles.js';
import { mtof } from './theory.js';

const T = () => window.Tone;
const PPQ = 192;
const TICKS_PER_STEP = PPQ / 2; // 1 ステップ = 8 分音符

// 1 拍の中のステップの長さを lilt の比でゆがめる関数を作る（ステップ → ゆがめた後のステップ）。
export function makeWarp(style) {
  const n = style.meter.stepsPerBeat;
  const l = style.lilt && style.lilt.length === n ? style.lilt : new Array(n).fill(1);
  const sum = l.reduce((a, b) => a + b, 0);
  const cum = [0];
  l.forEach((x) => cum.push(cum[cum.length - 1] + (x * n) / sum));
  return (step) => {
    const s = Math.max(0, step);
    const beat = Math.floor(s / n);
    const r = s - beat * n;
    const i = Math.min(n - 1, Math.floor(r));
    return beat * n + cum[i] + (r - i) * (cum[i + 1] - cum[i]);
  };
}

export class Engine {
  constructor() {
    this.ready = false;
    this.loading = null;
    this.channels = {};
    this.samplers = {};   // `${track}:${instrument}` → Sampler
    this.parts = [];
    this.style = null;
    this.warp = (s) => s;
    this.arr = null;
    this.loopRange = [0, 0];
    this.clickOn = false;
  }

  // 最初の操作（クリック）の中で呼ぶ。音の出口を作る。楽器は load() のときに必要な分だけ読む。
  async init() {
    if (this.ready) return;
    if (!this.loading) {
      this.loading = (async () => {
        const Tone = T();
        await Tone.start();
        Tone.Transport.PPQ = PPQ;
        this.limiter = new Tone.Limiter(-1).toDestination();
        this.master = new Tone.Gain(0.8).connect(this.limiter);
        this.reverb = new Tone.Reverb({ decay: 2.2, preDelay: 0.01, wet: 1 });
        this.send = new Tone.Gain(0.14);
        this.master.connect(this.send);
        this.send.connect(this.reverb);
        this.reverb.connect(this.limiter);
        for (const tr of TRACK_ORDER) this.channels[tr] = new Tone.Channel({ volume: 0 }).connect(this.master);
        this.clickSynth = new Tone.Synth({
          oscillator: { type: 'sine' },
          envelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.01 },
          volume: -10,
        }).connect(this.limiter);
        await this.reverb.ready;
        this.ready = true;
      })();
    }
    await this.loading;
  }

  sampler(track, instId) {
    const key = `${track}:${instId}`;
    if (!this.samplers[key]) {
      const Tone = T();
      const def = INSTRUMENTS[instId];
      this.samplers[key] = new Tone.Sampler({
        urls: def.urls, baseUrl: def.baseUrl, release: def.release ?? 0.3,
        attack: def.attack ?? 0, volume: def.gain ?? 0,
      }).connect(this.channels[track]);
    }
    return this.samplers[key];
  }

  // 曲調を切り替える。その曲調で使う楽器を読み込む（読み込み済みならすぐ終わる）。
  async setStyle(style) {
    this.style = style;
    this.warp = makeWarp(style);
    for (const tr of TRACK_ORDER) this.sampler(tr, style.tracks[tr].instrument);
    await T().loaded();
  }

  setTempo(beatsPerMinute) {
    // Transport のテンポは 4 分音符で数えるので、拍（付点 4 分など）から換算する
    T().Transport.bpm.value = (beatsPerMinute * this.style.meter.stepsPerBeat) / 2;
  }

  setTrack(track, { vol, mute }) {
    const ch = this.channels[track];
    if (!ch) return;
    if (vol !== undefined) ch.volume.value = vol;
    if (mute !== undefined) ch.mute = mute;
  }

  ticks(step) { return Math.round(this.warp(step) * TICKS_PER_STEP); }

  // 並べた音（buildArrangement の結果）を Transport に載せる。再生中に呼んでもよい。
  load(arr) {
    const Tone = T();
    this.arr = arr;
    this.parts.forEach((p) => p.dispose());
    this.parts = [];
    for (const tr of TRACK_ORDER) {
      const def = INSTRUMENTS[this.style.tracks[tr].instrument];
      const s = this.sampler(tr, this.style.tracks[tr].instrument);
      const events = arr.tracks[tr].map((e) => {
        const a = this.ticks(e.s), b = this.ticks(e.s + e.d);
        return { time: `${a}i`, len: Math.max(12, b - a), e };
      });
      const part = new Tone.Part((time, ev) => {
        const e = ev.e;
        if (e.hit) {
          s.triggerAttackRelease(def.hits[e.hit], 2, time, e.v);
          return;
        }
        const dur = Tone.Ticks(ev.len).toSeconds() * (e.grace ? 1 : 0.96);
        const strum = e.strum || 0;
        const order = strum < 0 ? [...e.notes].reverse() : e.notes;
        order.forEach((m, i) => s.triggerAttackRelease(mtof(m), dur, time + i * Math.abs(strum), e.v));
      }, events);
      part.start(0);
      this.parts.push(part);
    }
    // メトロノーム（再生中のクリック）
    const beats = [];
    const { stepsPerBeat, stepsPerBar } = this.style.meter;
    for (let s = 0; s < arr.totalSteps; s += stepsPerBeat) beats.push({ time: `${this.ticks(s)}i`, accent: s % stepsPerBar === 0 });
    const click = new Tone.Part((time, ev) => {
      if (this.clickOn) this.clickSynth.triggerAttackRelease(ev.accent ? 3200 : 2400, 0.03, time, ev.accent ? 0.9 : 0.5);
    }, beats);
    click.start(0);
    this.parts.push(click);
    this.applyLoop();
  }

  setLoop(startStep, endStep) {
    this.loopRange = [startStep, endStep];
    this.applyLoop();
  }

  applyLoop() {
    if (!this.arr) return;
    const Tone = T();
    let [a, b] = this.loopRange;
    if (!(b > a)) { a = 0; b = this.arr.totalSteps; }
    Tone.Transport.setLoopPoints(`${this.ticks(a)}i`, `${this.ticks(b)}i`);
    Tone.Transport.loop = true;
  }

  get playing() { return this.ready && T().Transport.state === 'started'; }

  play(fromStep) {
    const Tone = T();
    let [a, b] = this.loopRange;
    if (!(b > a)) { a = 0; b = this.arr ? this.arr.totalSteps : 0; }
    const start = fromStep !== undefined && fromStep >= a && fromStep < b ? fromStep : a;
    Tone.Transport.stop();
    Tone.Transport.start('+0.05', `${this.ticks(start)}i`);
  }

  stop() {
    if (!this.ready) return;
    T().Transport.stop();
    Object.values(this.samplers).forEach((s) => s.releaseAll());
  }

  // 今の再生位置（ステップ）。lilt のゆがみは 1 ステップ未満なので無視する。
  position() {
    return T().Transport.ticks / TICKS_PER_STEP;
  }

  // ピアノロールで音を置いたときなどの試し鳴らし
  preview(track, midi, sec = 0.25) {
    if (!this.ready || !this.style) return;
    const s = this.sampler(track, this.style.tracks[track].instrument);
    if (s.loaded) s.triggerAttackRelease(mtof(midi), sec, undefined, 0.8);
  }

  // 録音の予備拍で鳴らす主音
  refTone(midi, time, sec) {
    if (!this.ready || !this.style) return;
    const s = this.sampler('melody', this.style.tracks.melody.instrument);
    if (s.loaded) s.triggerAttackRelease(mtof(midi), sec, time, 0.7);
  }
}
