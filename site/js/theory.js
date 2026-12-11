// 音楽理論の小道具。音階・度数・和音を、MIDI 番号（60 = 中央のド）で扱う。

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const PC = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

// 旋法ごとの、主音からの半音数。新しい旋法はここに 1 行足す。
export const MODES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  minor: [0, 2, 3, 5, 7, 8, 10],
};

export const mod = (n, m) => ((n % m) + m) % m;
export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const ftom = (f) => 69 + 12 * Math.log2(f / 440);
export const midiName = (m) => NOTE_NAMES[mod(Math.round(m), 12)] + (Math.floor(Math.round(m) / 12) - 1);
export const pcOf = (name) => PC[name];

export function makeScale(tonic, mode) {
  const tonicPc = PC[tonic];
  const intervals = MODES[mode];
  if (tonicPc === undefined || !intervals) throw new Error(`unknown key: ${tonic} ${mode}`);
  const degOfPc = new Array(12).fill(-1);
  intervals.forEach((x, i) => { degOfPc[(tonicPc + x) % 12] = i; });
  return { tonic, tonicPc, mode, intervals, degOfPc };
}

export const inScale = (scale, midi) => scale.degOfPc[mod(Math.round(midi), 12)] >= 0;

// p（小数可）の近くにある音階の音を、低い順に返す。
export function scaleTonesNear(scale, p, span = 2.6) {
  const out = [];
  for (let m = Math.ceil(p - span); m <= Math.floor(p + span); m++) {
    if (inScale(scale, m)) out.push(m);
  }
  return out;
}

// MIDI → 音階の通し度数。abs = オクターブ×7 + 度数、off = 音階の音からの半音のはみ出し。
export function midiToDeg(scale, midi) {
  const rel = Math.round(midi) - scale.tonicPc;
  const oct = Math.floor(rel / 12);
  const r = rel - 12 * oct;
  let deg = 0;
  for (let i = 0; i < 7; i++) if (scale.intervals[i] <= r) deg = i;
  return { abs: oct * 7 + deg, off: r - scale.intervals[deg] };
}

export function degToMidi(scale, abs, off = 0) {
  const oct = Math.floor(abs / 7);
  return scale.tonicPc + 12 * oct + scale.intervals[mod(abs, 7)] + off;
}

// 音階の中で n 度ぶん上下に移す（音階外の音は、はみ出しを保ったまま移す）。
export function shiftDiatonic(scale, midi, n) {
  const { abs, off } = midiToDeg(scale, midi);
  return degToMidi(scale, abs + n, off);
}

// 音階の deg 番目（0 始まり）の音を根音にした三和音。
export function chordOf(scale, deg) {
  const iv = scale.intervals;
  const rootPc = (scale.tonicPc + iv[deg]) % 12;
  const thirdPc = (scale.tonicPc + iv[(deg + 2) % 7]) % 12;
  const fifthPc = (scale.tonicPc + iv[(deg + 4) % 7]) % 12;
  const third = mod(thirdPc - rootPc, 12);
  const fifth = mod(fifthPc - rootPc, 12);
  const quality = fifth === 6 ? 'dim' : third === 3 ? 'm' : '';
  return { deg, rootPc, pcs: [rootPc, thirdPc, fifthPc], name: NOTE_NAMES[rootPc] + quality };
}

// low 以上で、音名が pc になる最も低い MIDI 番号。
export function lowestAtOrAbove(low, pc) {
  return low + mod(pc - low, 12);
}

export function median(arr) {
  if (!arr.length) return NaN;
  const a = Array.from(arr).sort((x, y) => x - y);
  const h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
}
