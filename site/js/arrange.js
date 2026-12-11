// 伴奏を規則で組む（LLM は使わない）。
//   fitChords        : メロディから小節ごとの和音を選ぶ
//   makeBPart        : A パートから B パートを作る
//   buildArrangement : 曲の形（AABB）に沿って、全トラックの音を並べる

import { mod, chordOf, lowestAtOrAbove, shiftDiatonic, midiToDeg, degToMidi } from './theory.js';

export const BARS = 8; // 1 パートの小節数

export function chordTable(scale, rules) {
  const t = {};
  for (const c of rules.chords) t[c.roman] = { roman: c.roman, ...chordOf(scale, c.deg) };
  return t;
}

// メロディに合う和音を小節ごとに選ぶ（ビタビ法）。
// notes はそのパートの中のステップ位置（0 始まり）で渡す。overrides[bar] に和音名があればそれを使う。
export function fitChords(notes, scale, rules, meter, part = 'A', overrides = []) {
  const { stepsPerBar: spb, stepsPerBeat } = meter;
  const table = chordTable(scale, rules);
  const romans = rules.chords.map((c) => c.roman);
  const template = (rules.template && (rules.template[part] || rules.template.A)) || [];

  const emit = (bar, roman) => {
    if (overrides[bar]) return overrides[bar] === roman ? 0 : -1e6;
    const ch = table[roman];
    const b0 = bar * spb, b1 = b0 + spb;
    let score = 0;
    for (const n of notes) {
      const ov = Math.min(n.s + n.d, b1) - Math.max(n.s, b0);
      if (ov <= 0) continue;
      const onBar = n.s === b0, onBeat = mod(n.s, stepsPerBeat) === 0;
      const w = ov * (onBar ? 2 : onBeat ? 1.4 : 1);
      const idx = ch.pcs.indexOf(mod(n.p, 12));
      score += w * (idx === 0 ? 1 : idx === 2 ? 0.9 : idx === 1 ? 0.8 : -0.5);
    }
    score /= spb;
    if (template[bar] === roman) score += 0.25;
    if (bar === 0 && roman === romans[0]) score += 0.3;
    if (bar === BARS - 2 && roman === rules.penult) score += 0.35;
    if (bar === BARS - 1 && roman === rules.final) score += 1.2;
    return score;
  };

  const cost = [], back = [];
  for (let b = 0; b < BARS; b++) {
    cost.push([]); back.push([]);
    romans.forEach((r, j) => {
      const e = emit(b, r);
      if (b === 0) { cost[b][j] = e; back[b][j] = -1; return; }
      let bestV = -Infinity, bestK = 0;
      romans.forEach((_, k) => {
        const v = cost[b - 1][k] + (k === j ? 0 : -0.05); // 変える理由が弱いときは同じ和音を続ける
        if (v > bestV) { bestV = v; bestK = k; }
      });
      cost[b][j] = bestV + e; back[b][j] = bestK;
    });
  }
  const out = new Array(BARS);
  let j = cost[BARS - 1].indexOf(Math.max(...cost[BARS - 1]));
  for (let b = BARS - 1; b >= 0; b--) { out[b] = romans[j]; j = back[b][j]; }
  return out;
}

// A パートから B パートを作る。
// ケルトの曲の多くは、B で音域が上がり、終わりの 2 小節は A と同じ形に戻る。
// それにならって、終わり以外を音階の中で上へ移す（リズムと上がり下がりの形は A のまま）。
export function makeBPart(aNotes, scale, range, meter, cfg = {}) {
  const spb = meter.stepsPerBar;
  const keepFrom = (BARS - (cfg.keepEndBars ?? 2)) * spb;
  const shifts = cfg.shifts || [7, 4, 2];
  const build = (n) => aNotes.map((x) => ({
    s: x.s, d: x.d, p: x.s >= keepFrom ? x.p : shiftDiatonic(scale, x.p, n),
  }));
  for (const n of shifts) {
    const cand = build(n);
    if (cand.every((x) => x.p <= range[1] + 1)) return cand;
  }
  return build(shifts[shifts.length - 1]);
}

// 旋法が同じ度数構成になるよう、メロディを別の調へ移す（調を切り替えたとき用）。
export function transposeToScale(notes, from, to, range) {
  const moved = notes.map((n) => {
    const { abs, off } = midiToDeg(from, n.p);
    return { ...n, p: degToMidi(to, abs, off) };
  });
  if (!moved.length) return moved;
  const center = (range[0] + range[1]) / 2;
  const mean = moved.reduce((a, n) => a + n.p, 0) / moved.length;
  const k = Math.round((center - mean) / 12);
  return moved.map((n) => ({ ...n, p: n.p + 12 * k }));
}

// 乱数（種つき）。強さのゆらぎに使う。毎回同じ結果になるようにしておく。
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

// 全トラックの音を並べる。
// song: { melody: {A: [...], B: [...]}, raw: {A, B}, chords: {A: [...], B: [...]} }
// opts: { compare: 'refined' | 'raw', ornaments: bool }
// 返り値: { totalSteps, partSteps, sections: [{part, start}], tracks: { melody: [ev], ... } }
//   ev = { s, d, notes: [MIDI], v, strum } か、ドラムなら { s, d, hit, v }
export function buildArrangement(style, scale, rules, song, opts = {}) {
  const { stepsPerBar: spb, stepsPerBeat } = style.meter;
  const partSteps = spb * BARS;
  const table = chordTable(scale, rules);
  const rand = rng(20261211);
  const tracks = { melody: [], harp: [], guitar: [], bass: [], drum: [] };
  const sections = [];

  style.form.forEach((sec, si) => {
    const base = si * partSteps;
    const isLast = si === style.form.length - 1;
    const rest = new Set(sec.rest || []);
    sections.push({ part: sec.part, start: base, rest: [...rest] });

    // --- メロディ ---
    const rawPart = opts.compare === 'raw' ? song.raw[sec.part] : null;
    if (rawPart && rawPart.length) {
      for (const n of rawPart) {
        const s = Math.max(0, n.s);
        tracks.melody.push({ s: base + s, d: Math.max(0.2, n.d - (s - n.s)), notes: [n.p], v: 0.8 });
      }
    } else {
      const notes = song.melody[sec.part] || [];
      const ornament = opts.ornaments && sec.ornament && style.ornament;
      notes.forEach((n, i) => {
        const onBar = mod(n.s, spb) === 0, onBeat = mod(n.s, stepsPerBeat) === 0;
        const v = (onBar ? 0.95 : onBeat ? 0.85 : 0.72) + (rand() - 0.5) * 0.08;
        const prev = notes[i - 1];
        const repeated = prev && prev.p === n.p && prev.s + prev.d >= n.s;
        // 装飾音（カット）: 繰り返しのとき、同じ音が続く所と小節の頭の長い音に、上の音を一瞬はさむ
        if (ornament && onBeat && (repeated || (onBar && n.d >= 2))) {
          const g = 0.22;
          tracks.melody.push({ s: base + n.s, d: g, notes: [shiftDiatonic(scale, n.p, 2)], v: 0.5, grace: true });
          tracks.melody.push({ s: base + n.s + g, d: n.d - g, notes: [n.p], v });
        } else {
          tracks.melody.push({ s: base + n.s, d: n.d, notes: [n.p], v });
        }
      });
    }

    // --- 伴奏 ---
    for (const tr of ['harp', 'guitar', 'bass', 'drum']) {
      if (rest.has(tr)) continue;
      const def = style.tracks[tr];
      if (!def || !def.patterns) continue;
      for (let b = 0; b < BARS; b++) {
        const chord = table[song.chords[sec.part][b]] || table[rules.chords[0].roman];
        let name = (def.sequence && def.sequence[b]) || 'main';
        if (isLast && b === BARS - 1 && def.patterns.end) name = 'end';
        const pat = def.patterns[name] || def.patterns.main;
        const root = def.low !== undefined ? lowestAtOrAbove(def.low, chord.rootPc) : 0;
        for (const ev of pat) {
          const s = base + b * spb + ev.t;
          const v = Math.max(0.05, Math.min(1, ev.v + (rand() - 0.5) * 0.08));
          if (ev.hit) {
            tracks.drum.push({ s, d: 1, hit: ev.hit, v });
          } else {
            // 根音と 5 度だけを積む（3 度は入れない）
            const notes = ev.n.map((i) => root + (i % 2 ? 7 : 0) + 12 * Math.floor(i / 2));
            tracks[tr].push({ s, d: ev.d, notes, v, strum: ev.strum || 0 });
          }
        }
      }
    }
  });

  return { totalSteps: partSteps * style.form.length, partSteps, sections, tracks };
}
