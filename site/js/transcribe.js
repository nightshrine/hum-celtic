// 鼻歌（モノラルの波形）を音符の並びにする。
// ここでは「聞こえたまま」を書き出すだけで、整えるのは refine.js の役目。
//
// 流れ: 帯域を絞る → 10 ms ごとに音程を測る（pitchy）→ 声が出ている区間を切り出す
//       → 音程が変わった所と、音量が落ちて歌い直した所で区切る

import { PitchDetector } from '../vendor/pitchy.js';
import { median, ftom } from './theory.js';

// 2 次の IIR フィルタ（RBJ の式）。type は 'lp'（低域を通す）か 'hp'（高域を通す）。
function biquad(x, sr, type, fc, q = 0.7071) {
  const w0 = (2 * Math.PI * fc) / sr;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2;
  if (type === 'lp') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; }
  else { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; }
  const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

const DEFAULTS = {
  fmin: 70,        // これより低い音程は声として扱わない（Hz）
  fmax: 1000,      // これより高い音程は声として扱わない（メトロノームの音はこの上に置く）
  clarity: 0.8,    // pitchy の「音程のはっきりさ」のしきい値
  minNoteSec: 0.05,
  splitSemitones: 0.8, // 今の音からこれだけ離れた状態が続いたら、別の音とみなす
  splitFrames: 4,
  dipRatio: 0.5,   // 音量が前後の山のこの割合を下回ったら、歌い直しとみなす
};

export function transcribe(samples, sampleRate, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const sr = sampleRate;

  // 低い雑音と、1.2 kHz より上（メトロノームの回り込みなど）を落としてから測る
  let x = biquad(samples, sr, 'hp', 60);
  x = biquad(x, sr, 'lp', 1200);
  x = biquad(x, sr, 'lp', 1200);

  const win = sr > 60000 ? 4096 : 2048;
  const hop = Math.round(sr * 0.01);
  const n = x.length >= win ? Math.floor((x.length - win) / hop) + 1 : 0;
  const hopSec = hop / sr;
  const frameTime = (i) => (i * hop + win / 2) / sr; // フレームの中心の時刻
  if (!n) return { notes: [], frames: { hopSec, midi: [], rms: [] } };

  const det = PitchDetector.forFloat32Array(win);
  const f0 = new Float32Array(n);
  const cl = new Float32Array(n);
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = i * hop;
    const [p, c] = det.findPitch(x.subarray(a, a + win), sr);
    f0[i] = p; cl[i] = c;
    // 音量は窓の中央 20 ms だけで測る（歌い直しの谷がつぶれないように）
    const c0 = a + (win >> 1) - hop, c1 = a + (win >> 1) + hop;
    let s = 0;
    for (let k = c0; k < c1; k++) s += x[k] * x[k];
    rms[i] = Math.sqrt(s / (c1 - c0));
  }

  // 声が出ているフレームを決める。音量のしきい値は、録音全体の大きい所を基準にする
  const sorted = Float32Array.from(rms).sort();
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
  const gate = Math.max(0.003, p95 * 0.1);
  const midi = new Float32Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (cl[i] >= o.clarity && rms[i] >= gate && f0[i] >= o.fmin && f0[i] <= o.fmax) midi[i] = ftom(f0[i]);
  }

  // 1〜2 フレームだけ飛び出した値（倍音への取り違えなど）を、前後の中央値でならす
  const sm = new Float32Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(midi[i])) continue;
    const buf = [];
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < n && !Number.isNaN(midi[k])) buf.push(midi[k]);
    sm[i] = buf.length >= 3 ? median(buf) : midi[i];
  }
  // 音量の変化をなだらかにしたもの（谷を探す用）
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    env[i] = (rms[Math.max(0, i - 1)] + rms[i] + rms[Math.min(n - 1, i + 1)]) / 3;
  }

  // 短い途切れは、前後の音程が近ければつなぐ。
  //   1〜2 フレーム: そのままつなぐ
  //   3〜5 フレーム: 途切れの間も音量が保たれているときだけ（録音の音飛びなど。歌い直しは音量が落ちる）
  for (let i = 1; i < n - 1; i++) {
    if (!Number.isNaN(sm[i]) || Number.isNaN(sm[i - 1])) continue;
    let j = i;
    while (j < n && Number.isNaN(sm[j])) j++;
    if (j < n && j - i <= 5 && Math.abs(sm[j] - sm[i - 1]) < (j - i <= 2 ? 1 : 0.7)) {
      let ok = true;
      if (j - i > 2) {
        let min = Infinity;
        for (let k = i; k < j; k++) min = Math.min(min, env[k]);
        ok = min > 0.6 * Math.min(env[i - 1], env[j]);
      }
      if (ok) for (let k = i; k < j; k++) sm[k] = sm[i - 1] + ((sm[j] - sm[i - 1]) * (k - i + 1)) / (j - i + 1);
    }
    i = j;
  }

  // 声が続いている区間 [a, b) を集める
  const runs = [];
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(sm[i])) continue;
    let j = i;
    while (j < n && !Number.isNaN(sm[j])) j++;
    runs.push([i, j]);
    i = j;
  }

  // 音程で区切る。今の音の中央値から離れた状態が続き、かつ離れた先で落ち着いていたら新しい音。
  function splitByPitch(a, b) {
    const out = [];
    let s = a;
    let dev = 0;
    for (let i = a + 1; i < b; i++) {
      const center = median(sm.subarray(s, i));
      if (Math.abs(sm[i] - center) > o.splitSemitones) dev++;
      else dev = 0;
      if (dev >= o.splitFrames) {
        const k = i - o.splitFrames + 1;
        let lo = Infinity, hi = -Infinity;
        for (let m = k; m <= i; m++) { lo = Math.min(lo, sm[m]); hi = Math.max(hi, sm[m]); }
        if (hi - lo < 1.2 && k > s) {
          out.push([s, k, s === a ? 'onset' : 'pitch']);
          s = k; dev = 0;
        }
      }
    }
    out.push([s, b, s === a ? 'onset' : 'pitch']);
    return out;
  }

  // 音量の谷で区切る（同じ高さを「ん・ん・ん」と歌い直した所）
  function splitByDip(a, b, kind, out) {
    const margin = 4;
    let k = -1, min = Infinity;
    for (let i = a + margin; i < b - margin; i++) if (env[i] < min) { min = env[i]; k = i; }
    if (k >= 0) {
      let left = 0, right = 0;
      for (let i = a; i < k; i++) left = Math.max(left, env[i]);
      for (let i = k + 1; i < b; i++) right = Math.max(right, env[i]);
      if (min < o.dipRatio * Math.min(left, right)) {
        splitByDip(a, k, kind, out);
        splitByDip(k, b, 'dip', out);
        return;
      }
    }
    out.push([a, b, kind]);
  }

  const notes = [];
  const minFrames = Math.max(3, Math.round(o.minNoteSec / hopSec));
  for (const [ra, rb] of runs) {
    for (const [pa, pb, pk] of splitByPitch(ra, rb)) {
      const parts = [];
      splitByDip(pa, pb, pk, parts);
      for (const [a, b, kind] of parts) {
        if (b - a < minFrames) continue;
        const all = sm.subarray(a, b);
        const coreFrom = a + Math.floor((b - a) * 0.4);
        notes.push({
          t: frameTime(a) - hopSec / 2,
          d: (b - a) * hopSec,
          p: median(all),                       // 音全体の高さ（聞こえたまま）
          pc: median(sm.subarray(coreFrom, b)), // 落ち着いた後半の高さ（狙った音の推定）
          kind,                                 // 'onset' 歌い出し / 'pitch' 音程の変化 / 'dip' 歌い直し
        });
      }
    }
  }

  return { notes, frames: { hopSec, midi: sm, rms } };
}
