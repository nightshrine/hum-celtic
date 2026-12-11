// 採譜 → 微調整 → 伴奏 の通し確認。ブラウザなしで動く。
//   node tools/test_pipeline.mjs
// デモの鼻歌（調が違い、遅れ、ずり上がりのある合成音）を入れて、
// 元にした旋律へ戻るか、伴奏の音がおかしくないかを確かめる。

import { STYLES, HARMONY } from '../site/js/styles.js';
import { makeScale, midiName, inScale } from '../site/js/theory.js';
import { transcribe } from '../site/js/transcribe.js';
import { refine } from '../site/js/refine.js';
import { fitChords, makeBPart, buildArrangement, BARS } from '../site/js/arrange.js';
import { synthHum, demoMelody } from '../site/js/demo.js';

let failed = 0;
const check = (ok, msg) => { if (!ok) failed++; console.log(`${ok ? '  ok ' : '  NG '} ${msg}`); };

function run(style, key, bpm, seed) {
  const scale = makeScale(key.tonic, key.mode);
  const rules = HARMONY[key.mode];
  const { stepsPerBar, stepsPerBeat } = style.meter;
  const stepSec = 60 / (bpm * stepsPerBeat);
  const partSteps = stepsPerBar * BARS;
  const hum = synthHum({ style, scale, bpm, seed });
  const tr = transcribe(hum.samples, hum.sampleRate);
  const raw = tr.notes.map((n) => ({ s: (n.t - hum.offsetSec) / stepSec, d: n.d / stepSec, p: n.p, pc: n.pc, kind: n.kind }));
  const res = refine(raw, { scale, range: style.melodyRange, totalSteps: partSteps, stepsPerBeat, stepsPerBar, stepSec });
  return { scale, rules, partSteps, raw, res, want: demoMelody(style, scale) };
}

for (const style of STYLES) {
  for (const key of style.keys) {
    for (const bpm of [style.tempo.default, Math.round(style.tempo.default * 0.75)]) {
      console.log(`\n== ${style.label} / ${key.label} / ${bpm} bpm ==`);
      const { scale, rules, partSteps, raw, res, want } = run(style, key, bpm, 7);
      const got = res.notes;
      const r = res.report;
      console.log(`  採譜 ${raw.length} 音 → 整えた後 ${got.length} 音（元の旋律 ${want.length} 音）`,
        `移調 ${r.shift}、音程 ${r.tuneCents} セント、まとめ ${r.merged}、寄せ ${r.snapped}、時間 ${r.timeShiftSteps}、移動 ${r.moved}、省き ${r.dropped}、つなぎ ${r.joined}、オクターブ ${r.octave}`);
      // 元の旋律と比べる（オクターブの違いは音域合わせの結果なので、音名で比べる）
      const key2 = (n) => `${n.s}:${((n.p % 12) + 12) % 12}`;
      const wantSet = new Set(want.map(key2));
      const hit = got.filter((n) => wantSet.has(key2(n))).length;
      check(hit >= want.length - 1 && got.length <= want.length + 1, `頭の位置と音名が合った音 ${hit}/${want.length}（余分 ${got.length - hit}）`);
      if (hit < want.length) {
        console.log('   元:', want.map((n) => `${n.s}:${midiName(n.p)}`).join(' '));
        console.log('   後:', got.map((n) => `${n.s}:${midiName(n.p)}`).join(' '));
      }
      check(got.every((n) => inScale(scale, n.p)), '全部の音が音階の中');
      check(got.every((n) => n.p >= style.melodyRange[0] - 2 && n.p <= style.melodyRange[1] + 2), '音域の中');
      check(got.every((n, i) => Number.isInteger(n.s) && n.d >= 1 && (i === 0 || n.s >= got[i - 1].s + got[i - 1].d)), '格子に乗り、重なりなし');

      const b = makeBPart(got, scale, style.melodyRange, style.meter, style.bPart);
      const chords = {
        A: fitChords(got, scale, rules, style.meter, 'A'),
        B: fitChords(b, scale, rules, style.meter, 'B'),
      };
      console.log(`  和音 A: ${chords.A.join(' ')} / B: ${chords.B.join(' ')}`);
      check(chords.A[BARS - 1] === rules.final && chords.B[BARS - 1] === rules.final, '終わりは主和音');
      const arr = buildArrangement(style, scale, rules, { melody: { A: got, B: b }, raw: { A: res.rawAligned, B: null }, chords }, { compare: 'refined', ornaments: true });
      const all = Object.values(arr.tracks).flat();
      check(all.every((e) => Number.isFinite(e.s) && e.s >= 0 && e.s < arr.totalSteps && e.d > 0 && (e.hit || e.notes.every(Number.isFinite))), `伴奏の音 ${all.length} 個に異常なし`);
      // 伴奏は根音と 5 度だけ（3 度が入っていない）
      const third = ['harp', 'guitar', 'bass'].some((t) => arr.tracks[t].some((e) => {
        const pcs = [...new Set(e.notes.map((m) => ((m % 12) + 12) % 12))];
        return pcs.length > 2 || (pcs.length === 2 && ![5, 7].includes((pcs[1] - pcs[0] + 12) % 12));
      }));
      check(!third, '伴奏に 3 度が入っていない');
    }
  }
}

// --- 規則ごとの単体確認 ---
console.log('\n== 規則の単体確認 ==');
{
  const style = STYLES[0];
  const scale = makeScale('D', 'major');
  const ctx = { scale, range: style.melodyRange, totalSteps: 48, stepsPerBeat: 3, stepsPerBar: 6, stepSec: 0.19 };
  const mk = (arr) => arr.map(([s, d, p, kind]) => ({ s, d, p, pc: p, kind: kind || 'onset' }));

  // オクターブ: 1 音だけ 12 半音上に飛んだ音が戻る
  const oct = refine(mk([[0, 2, 62], [2, 1, 66], [3, 2, 69 + 12], [5, 1, 66], [6, 6, 62]]), ctx);
  check(oct.report.octave === 1 && oct.notes[2].p - oct.notes[1].p === 3, `オクターブ飛びを戻す（${oct.notes.map((n) => midiName(n.p)).join(' ')}）`);

  // ずり上がり: 短い低い音 + 続く音 → 1 音
  const sc = refine(mk([[0, 0.4, 60.2], [0.4, 1.6, 62, 'pitch'], [2, 1, 66], [3, 3, 69], [6, 6, 62]]), ctx);
  check(sc.report.merged === 1 && sc.notes.length === 4 && sc.notes[0].s === 0 && sc.notes[0].d === 2, `ずり上がりを 1 音にまとめる（${sc.notes.length} 音）`);

  // 音から音へ下がる途中のかけら → 前の音に吸収され、次の音の頭は動かない
  const gl = refine(mk([[0, 2, 69], [2, 0.3, 67.6, 'pitch'], [2.3, 1.7, 66, 'pitch'], [4, 2, 62], [6, 6, 62]]), ctx);
  check(gl.report.merged === 1 && gl.notes.map((n) => n.s).join() === '0,2,4,6', `移る途中のかけらを吸収する（頭 ${gl.notes.map((n) => n.s).join()}）`);

  // 速い曲の本物の短い音（1 ステップ近い長さ）は消さない
  const fast = refine(mk([[0, 0.8, 62], [1, 0.8, 64], [2, 0.8, 66], [3, 2.8, 69], [6, 6, 62]]), { ...ctx, stepSec: 0.14 });
  check(fast.notes.length === 5 && fast.report.merged === 0, `本物の短い音は残す（${fast.notes.length} 音）`);

  // 上がり下がりの形:半音ずつ上がる 3 音（音階外を含む）が、寄せた後も上がり続ける
  const up = refine(mk([[0, 2, 62], [2, 2, 62.9], [4, 2, 64.1], [6, 6, 62]]), ctx);
  check(up.notes[0].p < up.notes[1].p && up.notes[1].p < up.notes[2].p, `上がる形を保つ（${up.notes.map((n) => midiName(n.p)).join(' ')}）`);

  // 拍: 全体に 0.3 ステップ遅れた音が格子に戻る
  const late = refine(mk([[0.3, 2, 62], [2.35, 1, 66], [3.25, 3, 69], [6.3, 5, 62]]), ctx);
  check(late.notes.map((n) => n.s).join() === '0,2,3,6', `全体の遅れを取って拍に揃える（${late.notes.map((n) => n.s).join()}）`);

  // 調: ハ長調で歌った旋律が、ニ長調に移る（主音で終わる）
  const cmaj = refine(mk([[0, 2, 48], [2, 1, 52], [3, 3, 55], [6, 2, 53], [8, 1, 52], [9, 3, 50], [12, 6, 48]]), ctx);
  check(cmaj.notes[cmaj.notes.length - 1].p % 12 === 2 && cmaj.notes[0].p % 12 === 2, `別の調で歌っても選んだ調へ移る（${cmaj.notes.map((n) => midiName(n.p)).join(' ')}）`);
}

console.log(failed ? `\n${failed} 件 NG` : '\n全部 ok');
process.exit(failed ? 1 : 0);
