// 鼻歌から起こした音符を、意図を推して「少しだけ」整える。
//
// 守ること: メロディの上がり下がりの形と、リズムの骨組み（音の順番と数）は変えない。
// やること:
//   1. 歌い出しのずり上がりで 2 つに割れた音を 1 つにまとめる（語尾の下がりも同じ）
//   2. 全体の音程のずれ（少し高い・低い）を取る
//   3. 1 音だけオクターブ飛んだ音を戻す
//   4. 全体を移調して、選んだ調・旋法と楽器の音域に合わせる
//   5. 各音を音階の音に寄せる（隣の音との上下関係が変わらない組み合わせを選ぶ）
//   6. 全体の遅れ・走りを取ってから、音の頭を拍の格子（8 分音符）に揃える
//
// 入力 raw: [{ s, d, p, pc, kind }]（s・d はステップ単位の小数、p・pc は MIDI の小数）
// ctx: { scale, range: [lo, hi], totalSteps, stepsPerBeat, stepsPerBar, stepSec }

import { mod, scaleTonesNear, median } from './theory.js';

// 調を当てるときの、音階の各度数の「らしさ」。主音・5 度・3 度に重みを置く。
const DEGREE_WEIGHT = [1.0, 0.55, 0.8, 0.6, 0.9, 0.6, 0.55];
const OUT_OF_SCALE = -0.6;

export function refine(raw, ctx) {
  const { scale, range, totalSteps, stepsPerBeat, stepsPerBar, stepSec } = ctx;
  const report = {
    input: raw.length, output: 0, merged: 0, octave: 0, tuneCents: 0,
    shift: 0, snapped: 0, timeShiftSteps: 0, moved: 0, dropped: 0, joined: 0,
  };
  if (!raw.length) return { notes: [], rawAligned: [], report };

  // q が「狙った高さ」の作業用の値
  let ns = raw.map((n) => ({ s: n.s, d: n.d, p: n.p, q: n.pc ?? n.p, kind: n.kind || 'onset' }))
    .sort((a, b) => a.s - b.s);

  // --- 1. ずり上がり・語尾の下がりをまとめる ---
  const sec = (steps) => steps * stepSec;
  // 対象は「音のかけら」= 0.14 秒未満で、格子の 1 ステップにも満たない短い音。
  // 隣の音とつながっていて高さが少しだけ違うなら、狙った音へ移る途中の音とみなして隣に吸収する。
  // （速い曲の本物の短い音は 1 ステップ近くあるので残る）
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < ns.length; i++) {
      const f = ns[i];
      if (!(sec(f.d) < 0.14 && f.d < 0.55)) continue;
      const prev = ns[i - 1], next = ns[i + 1];
      const gapP = prev ? sec(f.s - (prev.s + prev.d)) : Infinity;
      const gapN = next ? sec(next.s - (f.s + f.d)) : Infinity;
      const diffN = next ? Math.abs(next.q - f.p) : 0;
      const diffP = prev ? Math.abs(prev.q - f.p) : 0;
      const nearN = gapN <= 0.04 && diffN > 0.4 && diffN < 3.6 && f.d < next.d * 0.6;
      const nearP = gapP <= 0.04 && diffP > 0.4 && diffP < 4 && f.d < prev.d * 0.6;
      if (gapP <= 0.02 && gapN <= 0.02 && (nearN || nearP)) {
        // 前後の音と切れ目なくつながっている → 音から音へ移る途中。前の音に吸収する（次の音の頭は動かさない）
        prev.d = f.s + f.d - prev.s;
      } else if (nearN) {
        // 歌い出しのずり上がり: 後ろの音に吸収し、音の頭はかけらの頭にする
        next.d = next.s + next.d - f.s; next.s = f.s; next.kind = f.kind;
      } else if (nearP && gapN > 0.06) {
        // 語尾の下がり: 前の音に吸収する
        prev.d = f.s + f.d - prev.s;
      } else {
        continue;
      }
      ns.splice(i, 1); report.merged++; changed = true; break;
    }
  }

  // --- 2. 全体の音程のずれを取る（半音の端数の、長さで重みを付けた円周平均） ---
  {
    let sx = 0, sy = 0;
    for (const n of ns) {
      const a = 2 * Math.PI * n.q;
      sx += n.d * Math.cos(a); sy += n.d * Math.sin(a);
    }
    const theta = Math.atan2(sy, sx) / (2 * Math.PI);
    for (const n of ns) n.q -= theta;
    report.tuneCents = Math.round(theta * 100);
  }

  // --- 3. 1 音だけオクターブ飛んだ音を戻す ---
  for (let i = 0; i < ns.length; i++) {
    const prev = ns[i - 1], next = ns[i + 1], n = ns[i];
    const dp = prev ? n.q - prev.q : null;
    const dn = next ? n.q - next.q : null;
    let fold = 0;
    if (dp !== null && dn !== null) {
      if (Math.abs(dp) >= 9.5 && Math.abs(dn) >= 9.5 && Math.sign(dp) === Math.sign(dn)) fold = -12 * Math.sign(dp);
    } else if (ns.length > 2 && n.d < stepsPerBeat) {
      const d1 = dp !== null ? dp : dn;
      if (Math.abs(d1) >= 10.5) fold = -12 * Math.sign(d1);
    }
    if (fold) {
      const near = (o) => (o ? Math.abs(n.q + fold - o.q) : 0);
      if (near(prev) <= 6 && near(next) <= 6) { n.q += fold; n.fold = fold; report.octave++; }
    }
  }

  // --- 4. 移調（調に合う半音数を探し、そのあとオクターブ単位で音域に合わせる） ---
  const total = ns.reduce((a, n) => a + n.d, 0);
  let best = { score: -Infinity, shift: 0 };
  for (let shift = -6; shift <= 5; shift++) {
    let score = 0;
    for (const n of ns) {
      const deg = scale.degOfPc[mod(Math.round(n.q + shift), 12)];
      score += n.d * (deg >= 0 ? DEGREE_WEIGHT[deg] : OUT_OF_SCALE);
    }
    const lastDeg = scale.degOfPc[mod(Math.round(ns[ns.length - 1].q + shift), 12)];
    if (lastDeg === 0) score += 0.12 * total;
    else if (lastDeg === 4 || lastDeg === 2) score += 0.04 * total;
    score -= 0.01 * Math.abs(shift) * total; // 迷ったら、動かす量が小さいほうを選ぶ
    if (score > best.score + 1e-9) best = { score, shift };
  }
  {
    const [lo, hi] = range;
    const center = (lo + hi) / 2;
    const med = median(ns.map((n) => n.q + best.shift));
    let bestK = 0, bestCost = Infinity;
    for (let k = -4; k <= 5; k++) {
      let out = 0;
      for (const n of ns) {
        const v = n.q + best.shift + 12 * k;
        if (v < lo - 0.5) out += n.d * (lo - v);
        else if (v > hi + 0.5) out += n.d * (v - hi);
      }
      const cost = out * 10 + Math.abs(med + 12 * k - center);
      if (cost < bestCost) { bestCost = cost; bestK = k; }
    }
    report.shift = best.shift + 12 * bestK;
  }
  for (const n of ns) n.q += report.shift;

  // --- 5. 音階の音に寄せる（上下関係を保つ組み合わせを動的計画法で選ぶ） ---
  {
    const cands = ns.map((n) => {
      const c = scaleTonesNear(scale, n.q, 2.6);
      return c.length ? c : [Math.round(n.q)];
    });
    const cost = cands.map((c) => new Array(c.length).fill(Infinity));
    const back = cands.map((c) => new Array(c.length).fill(-1));
    cands[0].forEach((c, j) => { cost[0][j] = (c - ns[0].q) ** 2; });
    for (let i = 1; i < ns.length; i++) {
      const rawDelta = ns[i].q - ns[i - 1].q;
      for (let j = 0; j < cands[i].length; j++) {
        const emit = (cands[i][j] - ns[i].q) ** 2;
        for (let k = 0; k < cands[i - 1].length; k++) {
          const d = cands[i][j] - cands[i - 1][k];
          let trans = 0.15 * (d - rawDelta) ** 2;
          if (Math.abs(rawDelta) >= 0.5) {
            if (d === 0) trans += 4;                               // 動いていたのに同じ音になる
            else if (Math.sign(d) !== Math.sign(rawDelta)) trans += 8; // 上下が逆になる
          } else if (d !== 0) {
            trans += 1.5 * Math.abs(d);                            // 同じ高さだったのに動く
          }
          const c = cost[i - 1][k] + trans + emit;
          if (c < cost[i][j]) { cost[i][j] = c; back[i][j] = k; }
        }
      }
    }
    let j = cost[ns.length - 1].indexOf(Math.min(...cost[ns.length - 1]));
    for (let i = ns.length - 1; i >= 0; i--) {
      ns[i].pitch = cands[i][j];
      if (ns[i].pitch !== Math.round(ns[i].q)) report.snapped++;
      j = back[i][j];
    }
  }

  // --- 6. 拍に揃える ---
  // 全体の遅れ・走り（機材の遅延を含む）を、音の頭の端数の円周平均で見積もる
  let theta;
  {
    let sx = 0, sy = 0;
    for (const n of ns) {
      const w = n.kind === 'onset' ? 1.5 : 1;
      const a = 2 * Math.PI * n.s;
      sx += w * Math.cos(a); sy += w * Math.sin(a);
    }
    theta = Math.atan2(sy, sx) / (2 * Math.PI);
  }
  // 1 ステップ丸ごとずれていないかを、拍の頭に乗る音の量で確かめる（はっきり良いときだけ動かす）
  {
    const fit = (k) => {
      let sc = 0;
      for (const n of ns) {
        const q = Math.round(n.s - theta) + k;
        const w = mod(q, stepsPerBar) === 0 ? 2 : mod(q, stepsPerBeat) === 0 ? 1.4 : 0.5;
        sc += w * Math.min(n.d, stepsPerBeat * 2);
      }
      return sc;
    };
    const base = fit(0);
    let bestK = 0, bestFit = base;
    for (const k of [-1, 1]) {
      const f = fit(k);
      if (f > base * 1.25 && f > bestFit) { bestFit = f; bestK = k; }
    }
    theta -= bestK;
  }
  report.timeShiftSteps = Math.round(theta * 100) / 100;

  const rawAligned = raw
    .map((n) => ({ s: n.s - theta, d: n.d, p: n.p + report.shift }))
    .filter((n) => n.s + n.d > 0 && n.s < totalSteps);

  // 音の頭を格子に寄せる
  for (const n of ns) {
    n.sa = n.s - theta;
    n.qs = Math.round(n.sa);
    n.qe = Math.round(n.sa + n.d);
  }
  ns = ns.filter((n) => {
    if (n.sa < -0.75 || n.qs >= totalSteps) { report.dropped++; return false; }
    if (n.qs < 0) n.qs = 0;
    return true;
  });
  // 同じ格子に 2 つ入ったときは、空いていれば後ろの音を 1 つ送る。無理なら短いほうを吸収する
  for (let i = 1; i < ns.length; i++) {
    const a = ns[i - 1], b = ns[i];
    if (b.qs > a.qs) continue;
    const next = ns[i + 1];
    const free = a.qs + 1 < totalSteps && (!next || Math.round(next.sa) > a.qs + 1);
    if (b.pitch !== a.pitch && free) {
      b.qs = a.qs + 1;
    } else {
      const same = b.pitch === a.pitch;
      if (b.d > a.d) { a.pitch = b.pitch; }
      a.qe = Math.max(a.qe, b.qe);
      a.d = b.sa + b.d - a.sa;
      ns.splice(i, 1); i--;
      if (same) report.joined++; else report.dropped++;
    }
  }
  // 長さを決める（次の音に重ねない。短い息継ぎはつなぐ）
  const out = [];
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i], next = ns[i + 1];
    let d = Math.max(1, n.qe - n.qs);
    if (next) {
      const room = next.qs - n.qs;
      const rawGap = next.sa - (n.sa + n.d);
      if (d > room || rawGap < 0.5) d = room;
    }
    d = Math.max(1, Math.min(d, totalSteps - n.qs));
    if (Math.abs(n.sa - n.qs) > 0.25) report.moved++;
    out.push({ s: n.qs, d, p: n.pitch, kind: n.kind });
  }
  // 音程のゆれで割れただけの、同じ高さの隣り合う音は 1 つにする
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1], b = out[i];
    if (b.p === a.p && b.kind === 'pitch' && b.s <= a.s + a.d) {
      a.d = b.s + b.d - a.s;
      out.splice(i, 1); i--; report.joined++;
    }
  }

  report.output = out.length;
  return { notes: out.map(({ s, d, p }) => ({ s, d, p })), rawAligned, report };
}
