// マイクなしで試すための「デモの鼻歌」を合成する。
// わざと人の鼻歌らしい崩れを入れてある: 調が違う・全体に少し高い・音ごとに音程がぶれる・
// 拍から少し遅れる・歌い出しがずり上がる（なめらかに上がる音と、2 つに割れる音の両方）。
// 録音と同じ形（波形と、1 小節目の頭の位置）で返すので、以降の処理は録音と同じ道を通る。

import { degToMidi, mtof } from './theory.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// style.demo（[度数, 長さ] の並び）を、パートの中のステップ位置つきの音符にする。
export function demoMelody(style, scale) {
  const out = [];
  let s = 0;
  for (const [deg, d] of style.demo) {
    if (deg !== '-') out.push({ s, d, deg, p: degToMidi(scale, deg) });
    s += d;
  }
  return out;
}

export function synthHum({ style, scale, bpm, sampleRate = 44100, seed = 7 }) {
  const sr = sampleRate;
  const rand = rng(seed);
  const stepSec = 60 / (bpm * style.meter.stepsPerBeat);
  const pre = 0.25, tail = 0.4;
  const total = style.meter.stepsPerBar * 8;
  const out = new Float32Array(Math.ceil((pre + total * stepSec + tail) * sr));

  // 主音が男声の鼻歌の高さ（MIDI 52〜63 あたり）に来るようにし、さらに調を 2 半音と 30 セント外す
  const notes = demoMelody(style, scale);
  const tonic = degToMidi(scale, 0);
  let base = tonic;
  while (base > 58) base -= 12;
  while (base < 47) base += 12;
  const offset = base - tonic - 2 + 0.3;

  notes.forEach((n, i) => {
    const target = n.p + offset + (rand() - 0.5) * 0.4; // 音ごとに ±20 セントぶれる
    const late = 0.15 + (rand() - 0.5) * 0.24;          // 全体に少し遅れ、音ごとにもばらつく
    const t0 = pre + (n.s + late) * stepSec;
    const dur = Math.max(0.07, n.d * stepSec - 0.045);  // 音の間に短いすき間
    const mode = i % 5 === 0 ? 'split' : i % 3 === 0 ? 'glide' : 'plain';
    const a0 = Math.floor(t0 * sr), len = Math.floor(dur * sr);
    let phase = rand() * Math.PI * 2;
    for (let k = 0; k < len && a0 + k < out.length; k++) {
      const t = k / sr;
      let m = target;
      if (mode === 'split' && dur > 0.2) { if (t < 0.075) m = target - 2; }      // 2 半音下で始まり、跳ね上がる
      else if (mode === 'glide') { if (t < 0.07) m = target - 1.6 * (1 - t / 0.07); } // 下からなめらかに上がる
      if (t > 0.15) m += 0.15 * Math.sin(2 * Math.PI * 5 * (t - 0.15));          // 軽いビブラート
      phase += (2 * Math.PI * mtof(m)) / sr;
      let v = 0;
      for (let h = 1; h <= 6; h++) v += Math.sin(phase * h) / Math.pow(h, 1.4);
      const env = Math.min(1, t / 0.025) * Math.min(1, (dur - t) / 0.04);
      out[a0 + k] += 0.22 * env * v;
    }
  });
  for (let i = 0; i < out.length; i++) out[i] += (rand() - 0.5) * 0.004; // 部屋の雑音
  return { samples: out, sampleRate: sr, offsetSec: pre };
}
