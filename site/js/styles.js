// 曲調の設定データ。
// プログラムはこのファイルの中身を読むだけなので、別のジャンルを足すときは
// STYLES に 1 つ書き足せばよい（必要なら HARMONY に旋法、INSTRUMENTS に楽器を足す）。
//
// 時間の単位は「ステップ」。どの曲調も 1 ステップ = 8 分音符。
//   meter.stepsPerBar  : 1 小節のステップ数（6/8 と 3/4 は 6、4/4 は 8）
//   meter.stepsPerBeat : 1 拍のステップ数（6/8 は 3、4/4 と 3/4 は 2）。テンポはこの「拍」で数える
//   lilt               : 1 拍の中の各ステップの長さの比（ジグの跳ねる感じ）。省くと均等
//
// 伴奏のパターンは 1 小節ぶんの音の並び。
//   t: 小節内のステップ位置、d: 長さ、v: 強さ（0〜1）
//   n: 鳴らす音。和音の「根音と 5 度だけ」を下から積んだはしごの番号
//      0 = 根音、1 = 5 度、2 = 1 オクターブ上の根音、3 = その上の 5 度、4 = 2 オクターブ上の根音
//      （3 度が入らないので、開いた響きになる）
//   strum: 弦をずらして鳴らす間隔（秒）。負の値は上から下へ
//   hit: ドラムの音（low / lowmute / lowtap / high / highmute / hightap）
//   patterns.main が基本。sequence で小節ごとに別のパターン名を選べる。
//   patterns.end は曲の最後の小節で使う。

export const TRACK_ORDER = ['melody', 'harp', 'guitar', 'bass', 'drum'];

export const TRACK_INFO = {
  melody: { label: 'メロディ', color: '#e2b04a' },
  harp: { label: 'ハープ', color: '#6cc5b0' },
  guitar: { label: 'ギター', color: '#e08a4f' },
  bass: { label: 'ベース', color: '#a393e0' },
  drum: { label: 'ドラム', color: '#d97a7a' },
};

// 楽器。各楽器は数音だけ読み込み、間の音は Tone.Sampler が近い音から作る。
// gain は楽器どうしの音量をそろえるための下駄（dB）。
export const INSTRUMENTS = {
  whistle: {
    label: 'ホイッスル', source: 'fluid', baseUrl: 'samples/whistle/', gain: 7, release: 0.12,
    urls: { C5: 'C5.mp3', F5: 'F5.mp3', Bb5: 'Bb5.mp3', Eb6: 'Eb6.mp3', Ab6: 'Ab6.mp3', Db7: 'Db7.mp3' },
  },
  fiddle: {
    label: 'フィドル', source: 'fluid', baseUrl: 'samples/fiddle/', gain: 8, release: 0.14, attack: 0.01,
    urls: { G3: 'G3.mp3', C4: 'C4.mp3', F4: 'F4.mp3', Bb4: 'Bb4.mp3', Eb5: 'Eb5.mp3', Ab5: 'Ab5.mp3', Db6: 'Db6.mp3' },
  },
  guitar: {
    label: 'ギター', source: 'fluid', baseUrl: 'samples/guitar/', gain: 8, release: 0.5,
    urls: { E2: 'E2.mp3', A2: 'A2.mp3', D3: 'D3.mp3', G3: 'G3.mp3', C4: 'C4.mp3', F4: 'F4.mp3', Bb4: 'Bb4.mp3' },
  },
  bass: {
    label: 'アコースティック・ベース', source: 'fluid', baseUrl: 'samples/bass/', gain: 10, release: 0.3,
    urls: { E1: 'E1.mp3', A1: 'A1.mp3', D2: 'D2.mp3', G2: 'G2.mp3', C3: 'C3.mp3' },
  },
  harp: {
    label: 'フォーク・ハープ', source: 'vcsl', baseUrl: 'samples/harp/', gain: -5, release: 1.2,
    urls: {
      D2: 'D2.mp3', 'G#2': 'Gs2.mp3', D3: 'D3.mp3', 'G#3': 'Gs3.mp3',
      D4: 'D4.mp3', 'G#4': 'Gs4.mp3', D5: 'D5.mp3', 'G#5': 'Gs5.mp3',
    },
  },
  framedrum: {
    label: 'フレーム・ドラム', source: 'vcsl', baseUrl: 'samples/drum/', gain: -4, release: 1.0, drum: true,
    // ドラムは音程を持たないので、打ち方ごとに適当な鍵盤へ割り当てる
    hits: { low: 'C2', lowmute: 'D2', lowtap: 'E2', high: 'C3', highmute: 'D3', hightap: 'E3' },
    urls: { C2: 'low.mp3', D2: 'lowmute.mp3', E2: 'lowtap.mp3', C3: 'high.mp3', D3: 'highmute.mp3', E3: 'hightap.mp3' },
  },
};

// 旋法ごとの和音の規則。
//   chords   : 使う和音（deg は音階の何番目の音を根音にするか。0 始まり）
//   template : メロディから決め手がない小節で頼る、定番の進行（8 小節）
//   penult / final : 7 小節目・8 小節目に置きたい和音
export const HARMONY = {
  major: {
    chords: [{ roman: 'I', deg: 0 }, { roman: 'IV', deg: 3 }, { roman: 'V', deg: 4 }],
    template: {
      A: ['I', 'I', 'IV', 'V', 'I', 'I', 'V', 'I'],
      B: ['IV', 'I', 'IV', 'V', 'IV', 'I', 'V', 'I'],
    },
    penult: 'V', final: 'I',
  },
  dorian: {
    chords: [{ roman: 'i', deg: 0 }, { roman: 'VII', deg: 6 }, { roman: 'IV', deg: 3 }],
    template: {
      A: ['i', 'i', 'VII', 'i', 'i', 'i', 'VII', 'i'],
      B: ['i', 'VII', 'i', 'VII', 'i', 'IV', 'VII', 'i'],
    },
    penult: 'VII', final: 'i',
  },
  mixolydian: {
    chords: [{ roman: 'I', deg: 0 }, { roman: 'VII', deg: 6 }, { roman: 'IV', deg: 3 }],
    template: {
      A: ['I', 'I', 'VII', 'I', 'I', 'IV', 'VII', 'I'],
      B: ['I', 'VII', 'I', 'VII', 'I', 'IV', 'VII', 'I'],
    },
    penult: 'VII', final: 'I',
  },
  minor: {
    chords: [{ roman: 'i', deg: 0 }, { roman: 'iv', deg: 3 }, { roman: 'v', deg: 4 }, { roman: 'VII', deg: 6 }],
    template: {
      A: ['i', 'i', 'iv', 'v', 'i', 'i', 'VII', 'i'],
      B: ['i', 'VII', 'iv', 'v', 'i', 'VII', 'v', 'i'],
    },
    penult: 'v', final: 'i',
  },
};

export const STYLES = [
  {
    id: 'tavern',
    label: '酒場',
    sub: 'ジグ',
    desc: '6/8 拍子で跳ねる踊りの曲。ホイッスルが旋律、ボーラン風の太鼓とギターが刻む。',
    meter: { label: '6/8', stepsPerBar: 6, stepsPerBeat: 3 },
    lilt: [1.14, 0.86, 1.0],
    tempo: { default: 104, min: 56, max: 140 },
    keys: [
      { tonic: 'D', mode: 'major', label: 'ニ長調' },
      { tonic: 'G', mode: 'major', label: 'ト長調' },
    ],
    melodyRange: [74, 95],
    ornament: true,
    bPart: { shifts: [7, 4, 2], keepEndBars: 2 },
    form: [
      { part: 'A', rest: ['drum'] },
      { part: 'A', ornament: true },
      { part: 'B' },
      { part: 'B', ornament: true },
    ],
    tracks: {
      melody: { instrument: 'whistle', vol: -2 },
      harp: {
        instrument: 'harp', vol: -12, low: 50,
        patterns: {
          main: [
            { t: 0, d: 3, n: [0], v: 0.6 }, { t: 1, d: 2, n: [1], v: 0.4 }, { t: 2, d: 2, n: [2], v: 0.45 },
            { t: 3, d: 3, n: [3], v: 0.5 }, { t: 4, d: 2, n: [2], v: 0.4 }, { t: 5, d: 1, n: [1], v: 0.4 },
          ],
          end: [{ t: 0, d: 6, n: [0, 1, 2, 3, 4], v: 0.7, strum: 0.035 }],
        },
      },
      guitar: {
        instrument: 'guitar', vol: -8, low: 40,
        patterns: {
          main: [
            { t: 0, d: 2, n: [0, 1, 2, 3], v: 0.85, strum: 0.012 },
            { t: 2, d: 1, n: [2, 3], v: 0.42, strum: -0.01 },
            { t: 3, d: 2, n: [0, 1, 2, 3], v: 0.7, strum: 0.012 },
            { t: 5, d: 1, n: [2, 3], v: 0.45, strum: -0.01 },
          ],
          end: [{ t: 0, d: 6, n: [0, 1, 2, 3], v: 0.85, strum: 0.03 }],
        },
      },
      bass: {
        instrument: 'bass', vol: -6, low: 31,
        patterns: {
          main: [{ t: 0, d: 3, n: [0], v: 0.9 }, { t: 3, d: 3, n: [1], v: 0.75 }],
          alt: [{ t: 0, d: 3, n: [0], v: 0.9 }, { t: 3, d: 2, n: [0], v: 0.7 }, { t: 5, d: 1, n: [1], v: 0.6 }],
          end: [{ t: 0, d: 6, n: [0], v: 0.9 }],
        },
        sequence: ['main', 'alt', 'main', 'alt', 'main', 'alt', 'main', 'alt'],
      },
      drum: {
        instrument: 'framedrum', vol: -7,
        patterns: {
          main: [
            { t: 0, hit: 'low', v: 1 }, { t: 1, hit: 'hightap', v: 0.35 }, { t: 2, hit: 'hightap', v: 0.55 },
            { t: 3, hit: 'lowmute', v: 0.8 }, { t: 4, hit: 'hightap', v: 0.35 }, { t: 5, hit: 'highmute', v: 0.55 },
          ],
          fill: [
            { t: 0, hit: 'low', v: 1 }, { t: 2, hit: 'highmute', v: 0.6 },
            { t: 3, hit: 'low', v: 0.9 }, { t: 4, hit: 'highmute', v: 0.6 }, { t: 5, hit: 'highmute', v: 0.75 },
          ],
          end: [{ t: 0, hit: 'low', v: 1 }],
        },
        sequence: ['main', 'main', 'main', 'fill', 'main', 'main', 'main', 'fill'],
      },
    },
    // デモの鼻歌（[度数, 長さ] の並び。度数 0 = 主音、7 = 1 オクターブ上、'-' は休み）
    demo: [
      [0, 2], [2, 1], [4, 2], [2, 1],
      [3, 2], [5, 1], [4, 3],
      [0, 2], [2, 1], [4, 2], [7, 1],
      [5, 1], [4, 1], [2, 1], [1, 3],
      [0, 2], [2, 1], [4, 2], [2, 1],
      [3, 2], [5, 1], [7, 3],
      [5, 1], [4, 1], [2, 1], [1, 2], [-1, 1],
      [0, 5], ['-', 1],
    ],
  },
  {
    id: 'adventure',
    label: '冒険',
    sub: 'リール',
    desc: '4/4 拍子で駆ける曲。ドリア旋法の少し陰のある響き。フィドルと太鼓が前に出る。',
    meter: { label: '4/4', stepsPerBar: 8, stepsPerBeat: 2 },
    lilt: [1.06, 0.94],
    tempo: { default: 148, min: 80, max: 200 },
    keys: [
      { tonic: 'E', mode: 'dorian', label: 'E ドリア' },
      { tonic: 'A', mode: 'dorian', label: 'A ドリア' },
    ],
    melodyRange: [62, 86],
    ornament: true,
    bPart: { shifts: [7, 4, 2], keepEndBars: 2 },
    form: [
      { part: 'A', rest: ['harp', 'bass'] },
      { part: 'A', ornament: true },
      { part: 'B' },
      { part: 'B', ornament: true },
    ],
    tracks: {
      melody: { instrument: 'fiddle', vol: 0 },
      harp: {
        instrument: 'harp', vol: -15, low: 52,
        patterns: {
          main: [{ t: 0, d: 8, n: [0, 1, 2], v: 0.55, strum: 0.03 }, { t: 4, d: 4, n: [3], v: 0.4 }],
          end: [{ t: 0, d: 8, n: [0, 1, 2, 3, 4], v: 0.7, strum: 0.035 }],
        },
      },
      guitar: {
        instrument: 'guitar', vol: -9, low: 40,
        patterns: {
          main: [
            { t: 0, d: 1, n: [0, 1, 2, 3], v: 0.85, strum: 0.01 }, { t: 1, d: 1, n: [2, 3], v: 0.3, strum: -0.008 },
            { t: 2, d: 1, n: [1, 2, 3], v: 0.6, strum: 0.01 }, { t: 3, d: 1, n: [2, 3], v: 0.4, strum: -0.008 },
            { t: 4, d: 1, n: [0, 1, 2, 3], v: 0.8, strum: 0.01 }, { t: 5, d: 1, n: [2, 3], v: 0.3, strum: -0.008 },
            { t: 6, d: 1, n: [1, 2, 3], v: 0.65, strum: 0.01 }, { t: 7, d: 1, n: [2, 3], v: 0.45, strum: -0.008 },
          ],
          end: [{ t: 0, d: 8, n: [0, 1, 2, 3], v: 0.9, strum: 0.03 }],
        },
      },
      bass: {
        instrument: 'bass', vol: -6, low: 28,
        patterns: {
          main: [
            { t: 0, d: 3, n: [0], v: 0.9 }, { t: 3, d: 1, n: [0], v: 0.5 },
            { t: 4, d: 2, n: [1], v: 0.8 }, { t: 6, d: 2, n: [0], v: 0.7 },
          ],
          end: [{ t: 0, d: 8, n: [0], v: 0.9 }],
        },
      },
      drum: {
        instrument: 'framedrum', vol: -3,
        patterns: {
          main: [
            { t: 0, hit: 'low', v: 1 }, { t: 1, hit: 'hightap', v: 0.3 }, { t: 2, hit: 'highmute', v: 0.6 },
            { t: 3, hit: 'hightap', v: 0.4 }, { t: 4, hit: 'lowmute', v: 0.85 }, { t: 5, hit: 'hightap', v: 0.3 },
            { t: 6, hit: 'highmute', v: 0.7 }, { t: 7, hit: 'hightap', v: 0.5 },
          ],
          fill: [
            { t: 0, hit: 'low', v: 1 }, { t: 2, hit: 'low', v: 0.7 }, { t: 3, hit: 'highmute', v: 0.6 },
            { t: 4, hit: 'lowmute', v: 0.9 }, { t: 5, hit: 'highmute', v: 0.6 },
            { t: 6, hit: 'highmute', v: 0.75 }, { t: 7, hit: 'high', v: 0.9 },
          ],
          end: [{ t: 0, hit: 'low', v: 1 }, { t: 0, hit: 'high', v: 0.7 }],
        },
        sequence: ['main', 'main', 'main', 'fill', 'main', 'main', 'main', 'fill'],
      },
    },
    demo: [
      [0, 2], [4, 2], [4, 1], [3, 1], [2, 1], [3, 1],
      [4, 2], [7, 2], [6, 2], [4, 2],
      [6, 2], [5, 1], [4, 1], [3, 2], [1, 2],
      [2, 1], [1, 1], [0, 2], [0, 3], ['-', 1],
      [0, 2], [4, 2], [4, 1], [3, 1], [2, 1], [3, 1],
      [4, 2], [7, 2], [8, 2], [7, 2],
      [6, 2], [4, 1], [3, 1], [2, 2], [1, 2],
      [0, 6], ['-', 2],
    ],
  },
  {
    id: 'calm',
    label: 'ゆったり',
    sub: 'エア',
    desc: '3/4 拍子のゆるやかな曲。高い音域のホイッスルを、ハープの分散和音が支える。',
    meter: { label: '3/4', stepsPerBar: 6, stepsPerBeat: 2 },
    tempo: { default: 84, min: 52, max: 120 },
    keys: [
      { tonic: 'G', mode: 'major', label: 'ト長調' },
      { tonic: 'D', mode: 'major', label: 'ニ長調' },
    ],
    melodyRange: [76, 98],
    ornament: false,
    bPart: { shifts: [4, 2], keepEndBars: 2 },
    form: [
      { part: 'A', rest: ['guitar', 'bass', 'drum'] },
      { part: 'A' },
      { part: 'B' },
      { part: 'B' },
    ],
    tracks: {
      melody: { instrument: 'whistle', vol: -4 },
      harp: {
        instrument: 'harp', vol: -5, low: 43,
        patterns: {
          main: [
            { t: 0, d: 6, n: [0], v: 0.75 }, { t: 1, d: 5, n: [1], v: 0.45 }, { t: 2, d: 4, n: [2], v: 0.5 },
            { t: 3, d: 3, n: [3], v: 0.5 }, { t: 4, d: 2, n: [2], v: 0.4 }, { t: 5, d: 1, n: [1], v: 0.4 },
          ],
          alt: [
            { t: 0, d: 6, n: [0], v: 0.75 }, { t: 1, d: 5, n: [2], v: 0.45 }, { t: 2, d: 4, n: [3], v: 0.5 },
            { t: 3, d: 3, n: [4], v: 0.5 }, { t: 4, d: 2, n: [3], v: 0.4 }, { t: 5, d: 1, n: [2], v: 0.4 },
          ],
          end: [{ t: 0, d: 6, n: [0, 1, 2, 3, 4], v: 0.75, strum: 0.06 }],
        },
        sequence: ['main', 'alt', 'main', 'alt', 'main', 'alt', 'main', 'alt'],
      },
      guitar: {
        instrument: 'guitar', vol: -14, low: 43,
        patterns: {
          main: [{ t: 0, d: 6, n: [0, 1, 2], v: 0.5, strum: 0.04 }],
        },
      },
      bass: {
        instrument: 'bass', vol: -8, low: 31,
        patterns: {
          main: [{ t: 0, d: 6, n: [0], v: 0.8 }],
        },
      },
      drum: {
        instrument: 'framedrum', vol: -14, mute: true,
        patterns: {
          main: [{ t: 0, hit: 'lowtap', v: 0.7 }, { t: 2, hit: 'hightap', v: 0.35 }, { t: 4, hit: 'hightap', v: 0.4 }],
          end: [{ t: 0, hit: 'lowtap', v: 0.7 }],
        },
      },
    },
    demo: [
      [0, 2], [2, 2], [4, 2],
      [5, 4], [4, 2],
      [3, 2], [2, 2], [1, 2],
      [4, 5], ['-', 1],
      [0, 2], [2, 2], [4, 2],
      [7, 4], [5, 2],
      [4, 2], [2, 2], [1, 2],
      [0, 5], ['-', 1],
    ],
  },
];

export const styleById = (id) => STYLES.find((s) => s.id === id) || STYLES[0];

// 画面に出すクレジット。
export const CREDITS = [
  {
    name: 'VCSL (Versilian Community Sample Library)',
    use: 'フォーク・ハープ、フレーム・ドラム',
    license: 'CC0 1.0',
    url: 'https://github.com/sgossner/VCSL',
  },
  {
    name: 'FluidR3_GM (Frank Wen) / gleitz/midi-js-soundfonts',
    use: 'whistle、fiddle、acoustic_guitar_nylon、acoustic_bass',
    license: 'CC BY 3.0',
    url: 'https://github.com/gleitz/midi-js-soundfonts',
  },
  { name: 'Tone.js', use: '音の再生', license: 'MIT', url: 'https://tonejs.github.io/' },
  { name: 'pitchy / fft.js', use: '鼻歌の音程の検出', license: 'MIT', url: 'https://github.com/ianprime0509/pitchy' },
];
