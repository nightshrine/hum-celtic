// 画面と各部品をつなぐ。
//   録音 / デモ → transcribe（音符にする）→ refine（整える）→ fitChords / buildArrangement（伴奏）→ Engine（鳴らす）

import { STYLES, HARMONY, TRACK_ORDER, TRACK_INFO, INSTRUMENTS, CREDITS, styleById } from './styles.js';
import { makeScale, lowestAtOrAbove } from './theory.js';
import { transcribe } from './transcribe.js';
import { refine } from './refine.js';
import { fitChords, makeBPart, buildArrangement, transposeToScale, chordTable, BARS } from './arrange.js';
import { Engine } from './engine.js';
import { Recorder } from './recorder.js';
import { PianoRoll } from './pianoroll.js';
import { synthHum } from './demo.js';

const $ = (id) => document.getElementById(id);
const LS_KEY = 'humcelt:v1';
const COUNT_IN_BARS = 2;

const engine = new Engine();
const recorder = new Recorder();
const recs = {};      // 録った波形（曲調ごと・パートごと）。保存はしない
const derived = { chords: null, arr: null };
let recPlayer = null;

// ---------- 状態 ----------

function newSong(style) {
  return {
    keyIdx: 0,
    bpm: style.tempo.default,
    notes: [],                       // メロディ。A と B を通しのステップ位置で持つ
    raw: { A: null, B: null },       // 整える前の音符（聞き比べ用）
    reports: { A: null, B: null },   // 何を整えたかの記録
    bAuto: true,                     // B を A から自動で作っているか
    chordOv: new Array(BARS * 2).fill(null), // 手で決めた和音
    ornaments: !!style.ornament,
    tracks: Object.fromEntries(TRACK_ORDER.map((t) => [t, { vol: style.tracks[t].vol ?? 0, mute: !!style.tracks[t].mute }])),
  };
}

const state = { styleId: STYLES[0].id, songs: {}, part: 'A', compare: 'refined', loop: 'all', click: false };

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (saved && saved.songs) {
      if (STYLES.some((s) => s.id === saved.styleId)) state.styleId = saved.styleId;
      for (const s of STYLES) {
        const sv = saved.songs[s.id];
        if (sv && Array.isArray(sv.notes)) state.songs[s.id] = { ...newSong(s), ...sv, tracks: { ...newSong(s).tracks, ...sv.tracks } };
      }
    }
  } catch (_) { /* 保存が壊れていたら最初から */ }
  for (const s of STYLES) {
    if (!state.songs[s.id]) state.songs[s.id] = newSong(s);
    recs[s.id] = { A: null, B: null };
  }
}

function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ styleId: state.styleId, songs: state.songs })); } catch (_) { /* 保存できなくても動く */ }
}

function cur() {
  const style = styleById(state.styleId);
  const song = state.songs[style.id];
  const key = style.keys[song.keyIdx] || style.keys[0];
  const scale = makeScale(key.tonic, key.mode);
  const rules = HARMONY[key.mode];
  const partSteps = style.meter.stepsPerBar * BARS;
  return { style, song, key, scale, rules, partSteps };
}

const partOffset = (part, partSteps) => (part === 'A' ? 0 : partSteps);

function partNotes(song, part, partSteps) {
  const off = partOffset(part, partSteps);
  return song.notes.filter((n) => n.s >= off && n.s < off + partSteps).map((n) => ({ s: n.s - off, d: n.d, p: n.p }));
}

function setPartNotes(song, part, partSteps, notes) {
  const off = partOffset(part, partSteps);
  song.notes = song.notes
    .filter((n) => !(n.s >= off && n.s < off + partSteps))
    .concat(notes.map((n) => ({ s: n.s + off, d: n.d, p: n.p })))
    .sort((a, b) => a.s - b.s || a.p - b.p);
}

// ---------- 伴奏を組み直して、画面と音に反映する ----------

let lastB = '';

function rebuild() {
  const { style, song, scale, rules, partSteps } = cur();
  const melody = { A: partNotes(song, 'A', partSteps), B: partNotes(song, 'B', partSteps) };
  const chords = {
    A: fitChords(melody.A, scale, rules, style.meter, 'A', song.chordOv.slice(0, BARS)),
    B: fitChords(melody.B, scale, rules, style.meter, 'B', song.chordOv.slice(BARS)),
  };
  derived.chords = chords;
  derived.arr = buildArrangement(style, scale, rules, { melody, raw: song.raw, chords }, { compare: state.compare, ornaments: song.ornaments });
  if (engine.ready && engine.style === style) engine.load(derived.arr);

  const table = chordTable(scale, rules);
  roll.setChords([...chords.A, ...chords.B].map((r, i) => ({ name: table[r].name, forced: !!song.chordOv[i] })));
  roll.setNotes(song.notes);
  const ghost = [];
  for (const part of ['A', 'B']) {
    const off = partOffset(part, partSteps);
    for (const n of song.raw[part] || []) ghost.push({ s: n.s + off, d: n.d, p: n.p });
  }
  roll.setGhost(ghost);
  lastB = JSON.stringify(melody.B);
  drawLanes();
  renderReport();
  renderControls();
  save();
}

function regenB() {
  const { style, song, scale, partSteps } = cur();
  const a = partNotes(song, 'A', partSteps);
  setPartNotes(song, 'B', partSteps, a.length ? makeBPart(a, scale, style.melodyRange, style.meter, style.bPart) : []);
  song.raw.B = null; song.reports.B = null; song.bAuto = true;
  for (let i = BARS; i < BARS * 2; i++) song.chordOv[i] = null;
}

// 録音（かデモ）の波形を音符にして、整えて、曲に入れる
function ingest(part, rec) {
  const { style, song, scale, partSteps } = cur();
  const stepSec = 60 / (song.bpm * style.meter.stepsPerBeat);
  const tr = transcribe(rec.samples, rec.sampleRate);
  if (!tr.notes.length) {
    setStatus('音程を聞き取れませんでした。マイクに近づいて、もう少し大きめに歌ってみてください。', true);
    return false;
  }
  const raw = tr.notes.map((n) => ({ s: (n.t - rec.offsetSec) / stepSec, d: n.d / stepSec, p: n.p, pc: n.pc, kind: n.kind }));
  const res = refine(raw, {
    scale, range: style.melodyRange, totalSteps: partSteps,
    stepsPerBeat: style.meter.stepsPerBeat, stepsPerBar: style.meter.stepsPerBar, stepSec,
  });
  setPartNotes(song, part, partSteps, res.notes);
  song.raw[part] = res.rawAligned;
  song.reports[part] = res.report;
  const base = part === 'A' ? 0 : BARS;
  for (let i = 0; i < BARS; i++) song.chordOv[base + i] = null;
  if (part === 'B') song.bAuto = false;
  else if (song.bAuto) regenB();
  rebuild();
  setStatus(`${part} パートを ${res.notes.length} 個の音符にしました。下で再生して確かめられます。`);
  return true;
}

// ---------- 音の準備 ----------

async function ensureAudio() {
  const { style, song } = cur();
  if (!engine.ready || engine.style !== style) {
    setStatus('音源を読み込んでいます…');
    await engine.init();
    engine.stop();
    await engine.setStyle(style);
    setStatus('');
  }
  engine.setTempo(song.bpm);
  for (const t of TRACK_ORDER) engine.setTrack(t, song.tracks[t]);
  engine.clickOn = state.click;
  if (engine.arr !== derived.arr) engine.load(derived.arr);
  applyLoop();
}

function applyLoop() {
  const { style, partSteps } = cur();
  if (state.loop === 'all') { engine.setLoop(0, 0); return; }
  const si = style.form.findIndex((s) => s.part === state.loop);
  engine.setLoop(si * partSteps, (si + 1) * partSteps);
}

async function play(fromStep) {
  await ensureAudio();
  engine.play(fromStep);
  renderControls();
}

function stop() {
  engine.stop();
  renderControls();
  roll.setPlayhead(null);
  $('lanesHead').style.display = 'none';
  $('pos').textContent = '';
}

// ---------- 画面: 曲調と調 ----------

function renderStyle() {
  const { style, song } = cur();
  const cards = $('styleCards');
  cards.innerHTML = '';
  for (const s of STYLES) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'card';
    b.setAttribute('aria-pressed', String(s.id === style.id));
    b.innerHTML = `<span class="name"></span><span class="sub"></span><span class="desc"></span>`;
    b.querySelector('.name').textContent = s.label;
    b.querySelector('.sub').textContent = `${s.sub}・${s.meter.label}`;
    b.querySelector('.desc').textContent = s.desc;
    b.addEventListener('click', () => selectStyle(s.id));
    cards.append(b);
  }
  const seg = $('keySeg');
  seg.innerHTML = '';
  style.keys.forEach((k, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = k.label;
    b.setAttribute('aria-pressed', String(i === song.keyIdx));
    b.addEventListener('click', () => selectKey(i));
    seg.append(b);
  });
  const insts = TRACK_ORDER.map((t) => INSTRUMENTS[style.tracks[t].instrument].label).join('・');
  $('styleInfo').textContent = `${style.meter.label} 拍子 ／ ${insts}`;

  for (const id of ['tempo', 'tempo2']) {
    const el = $(id);
    el.min = style.tempo.min; el.max = style.tempo.max; el.step = 1; el.value = song.bpm;
  }
  renderTempo();
  renderTrackHeads();
  renderBeatBoard();
  $('ornaments').checked = song.ornaments;
  $('ornaments').disabled = !style.ornament;
}

function renderTempo() {
  const { song } = cur();
  const text = `${song.bpm} 拍/分`;
  $('tempoOut').textContent = text; $('tempo2Out').textContent = text;
  $('tempo').value = song.bpm; $('tempo2').value = song.bpm;
}

async function selectStyle(id) {
  if (id === state.styleId || recorder.active) return;
  const wasReady = engine.ready;
  if (wasReady) stop();
  state.styleId = id;
  const { style, scale, partSteps } = cur();
  roll.selected = null;
  roll.setContext({ stepsPerBar: style.meter.stepsPerBar, stepsPerBeat: style.meter.stepsPerBeat, bars: BARS * 2, partSteps, scale, range: style.melodyRange, partLabels: ['A', 'B'] });
  renderStyle();
  rebuild();
  setStatus('');
  if (wasReady) await ensureAudio();
}

function selectKey(i) {
  const { style, song, scale: from } = cur();
  if (i === song.keyIdx) return;
  const old = song.notes;
  song.keyIdx = i;
  const { scale: to, partSteps } = cur();
  song.notes = transposeToScale(old, from, to, style.melodyRange);
  // 元の鼻歌（聞き比べ用）も同じ幅だけ移す
  const delta = old.length ? song.notes[0].p - old[0].p : 0;
  for (const part of ['A', 'B']) if (song.raw[part]) song.raw[part] = song.raw[part].map((n) => ({ ...n, p: n.p + delta }));
  song.chordOv.fill(null);
  roll.setContext({ stepsPerBar: style.meter.stepsPerBar, stepsPerBeat: style.meter.stepsPerBeat, bars: BARS * 2, partSteps, scale: to, range: style.melodyRange, partLabels: ['A', 'B'] });
  renderStyle();
  rebuild();
}

// ---------- 画面: 録音 ----------

function setStatus(text, err = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('err', !!err);
}

function renderBeatBoard(beat = -1) {
  const { style } = cur();
  const beatsPerBar = style.meter.stepsPerBar / style.meter.stepsPerBeat;
  const board = $('beatBoard');
  const nowBar = beat < 0 ? -1 : Math.floor(beat / beatsPerBar);
  const nowBeat = beat < 0 ? -1 : beat % beatsPerBar;
  board.innerHTML = '';
  for (let b = 0; b < COUNT_IN_BARS + BARS; b++) {
    const pre = b < COUNT_IN_BARS;
    const cell = document.createElement('div');
    cell.className = `cell ${pre ? 'pre' : 'rec'}${b === nowBar ? ' now' : ''}${nowBar > b ? ' done' : ''}`;
    cell.textContent = pre ? '予備' : `${b - COUNT_IN_BARS + 1}`;
    const dots = document.createElement('div');
    dots.className = 'dots';
    for (let k = 0; k < beatsPerBar; k++) {
      const d = document.createElement('span');
      d.className = `dot${b === nowBar && k <= nowBeat ? ' on' : ''}`;
      dots.append(d);
    }
    cell.append(dots);
    board.append(cell);
  }
}

async function toggleRecord() {
  if (recorder.active) { recorder.cancel(); return; }
  const btn = $('btnRec');
  try {
    await ensureAudio();
    stop();
    setStatus('マイクの許可を待っています…');
    await recorder.open();
  } catch (e) {
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    setStatus(denied ? 'マイクが許可されていません。ブラウザのアドレス欄からマイクを許可してください。' : `録音を始められませんでした: ${e.message || e}`, true);
    return;
  }
  const { style, song, scale } = cur();
  const part = state.part;
  const beatsPerBar = style.meter.stepsPerBar / style.meter.stepsPerBeat;
  const beatSec = 60 / song.bpm;
  recorder.onLevel = (rms) => { $('level').style.width = `${Math.min(100, Math.sqrt(rms) * 180)}%`; };
  btn.textContent = '■ 中止'; btn.classList.add('on');
  setControlsDisabled(true);
  setStatus(`予備の ${COUNT_IN_BARS} 小節のあと、8 小節ぶん歌ってください。`);
  let res = null;
  try {
    res = await recorder.record({
      beatSec, beatsPerBar, countInBars: COUNT_IN_BARS, bars: BARS,
      onBeat: (b) => {
        renderBeatBoard(b);
        if (b === COUNT_IN_BARS * beatsPerBar) setStatus('録音中…');
      },
      onStart: (t) => {
        if ($('refTone').checked) engine.refTone(lowestAtOrAbove(style.melodyRange[0], scale.tonicPc), t, beatSec * beatsPerBar * 0.9);
      },
    });
  } catch (e) {
    setStatus(`録音に失敗しました: ${e.message || e}`, true);
  }
  btn.textContent = '● 録音する'; btn.classList.remove('on');
  setControlsDisabled(false);
  $('level').style.width = '0';
  renderBeatBoard();
  if (!res) { if (recorder.cancelled) setStatus('録音を中止しました。'); return; }
  recs[style.id][part] = res;
  ingest(part, res);
}

async function runDemo() {
  await ensureAudio();
  stop();
  const { style, song, scale } = cur();
  const hum = synthHum({ style, scale, bpm: song.bpm, sampleRate: window.Tone.getContext().sampleRate });
  recs[style.id][state.part] = hum;
  if (ingest(state.part, hum)) setStatus('デモの鼻歌を入れました（調が違い、拍から少し遅れ、歌い出しがずり上がる鼻歌です）。「元の鼻歌」と「整えた後」を聞き比べてみてください。');
}

async function playRecording() {
  const { style } = cur();
  const rec = recs[style.id][state.part];
  if (!rec) return;
  await ensureAudio();
  stop();
  const Tone = window.Tone;
  if (recPlayer) { recPlayer.stop(); recPlayer.dispose(); recPlayer = null; }
  const buf = Tone.getContext().createBuffer(1, rec.samples.length, rec.sampleRate);
  buf.getChannelData(0).set(rec.samples);
  recPlayer = new Tone.Player(buf).toDestination();
  recPlayer.start();
}

function setControlsDisabled(on) {
  for (const id of ['btnDemo', 'btnPlayRec', 'btnPlay', 'btnStop', 'tempo', 'tempo2']) $(id).disabled = on;
  document.querySelectorAll('#styleCards button, #keySeg button, #partSeg button').forEach((b) => { b.disabled = on; });
  if (!on) renderControls();
}

// ---------- 画面: 整えた内容 ----------

function renderReport() {
  const { style, song, key } = cur();
  const box = $('report');
  box.innerHTML = '';
  let any = false;
  for (const part of ['A', 'B']) {
    const r = song.reports[part];
    if (!r) continue;
    any = true;
    const div = document.createElement('div');
    div.className = 'box';
    const h = document.createElement('h3');
    h.textContent = `${part} パート: ${r.input} 個の音 → ${r.output} 個の音符`;
    const ul = document.createElement('ul');
    const add = (t) => { const li = document.createElement('li'); li.textContent = t; ul.append(li); };
    const sign = (v) => (v > 0 ? `+${v}` : `${v}`);
    const oct = Math.round(r.shift / 12), semi = r.shift - oct * 12;
    const inst = INSTRUMENTS[style.tracks.melody.instrument].label;
    add(`全体の高さを ${sign(r.shift)} 半音移して、${key.label}・${inst}の音域に合わせた` + (oct ? `（うち ${Math.abs(oct)} オクターブ${oct > 0 ? '上' : '下'}${semi ? `と ${sign(semi)} 半音` : ''}）` : ''));
    if (Math.abs(r.tuneCents) >= 5) add(`全体に ${Math.abs(r.tuneCents)} セント${r.tuneCents > 0 ? '高かった' : '低かった'}のを直した`);
    add(r.snapped ? `音階から外れた ${r.snapped} 音を、上がり下がりの形を保ったまま音階の音に寄せた` : '音階から外れた音はなかった');
    if (r.merged) add(`歌い出しのずり上がり・語尾の下がりで割れた音を ${r.merged} か所まとめた`);
    if (r.octave) add(`1 音だけオクターブ飛んだ音を ${r.octave} か所戻した`);
    add(`全体が拍から 8 分音符の ${Math.abs(r.timeShiftSteps).toFixed(2)} 個ぶん${r.timeShiftSteps >= 0 ? '遅れて' : '早く'}いたのを取り、${r.moved ? `${r.moved} 音を大きめに動かして` : ''}8 分音符の格子に揃えた`);
    if (r.joined) add(`音程のゆれで割れた同じ高さの音を ${r.joined} か所つないだ`);
    if (r.dropped) add(`格子に入りきらない短い音を ${r.dropped} 個省いた`);
    div.append(h, ul);
    box.append(div);
  }
  if (!any) {
    const p = document.createElement('p');
    p.className = 'none';
    p.textContent = '録音すると、ここに「何をどう整えたか」が出ます。';
    box.append(p);
  } else if (song.bAuto && !song.reports.B) {
    const div = document.createElement('div');
    div.className = 'box';
    const h = document.createElement('h3'); h.textContent = 'B パート: A から自動で作成';
    const p = document.createElement('p'); p.className = 'none';
    p.textContent = 'リズムと上がり下がりの形は A のまま、終わりの 2 小節以外を高い音域へ移しています。自分で歌いたいときは、録るパートを B にして録音してください。';
    div.append(h, p); box.append(div);
  }
}

// ---------- 画面: トラック ----------

function renderTrackHeads() {
  const { style, song } = cur();
  const box = $('trackHeads');
  box.innerHTML = '';
  for (const t of TRACK_ORDER) {
    const info = TRACK_INFO[t], tr = song.tracks[t];
    const row = document.createElement('div');
    row.className = 'track-head';
    const chip = document.createElement('span'); chip.className = 'chip'; chip.style.background = info.color;
    const names = document.createElement('span'); names.className = 'names';
    const name = document.createElement('span'); name.className = 'tname'; name.textContent = info.label;
    const inst = document.createElement('span'); inst.className = 'inst'; inst.textContent = INSTRUMENTS[style.tracks[t].instrument].label;
    names.append(name, inst);
    const mute = document.createElement('button');
    mute.type = 'button'; mute.className = 'mute'; mute.textContent = 'M';
    mute.title = 'ミュート'; mute.setAttribute('aria-label', `${info.label}をミュート`);
    mute.setAttribute('aria-pressed', String(tr.mute));
    mute.addEventListener('click', () => {
      tr.mute = !tr.mute;
      mute.setAttribute('aria-pressed', String(tr.mute));
      engine.setTrack(t, { mute: tr.mute });
      drawLanes(); save();
    });
    const vol = document.createElement('input');
    vol.type = 'range'; vol.min = -30; vol.max = 6; vol.step = 1; vol.value = tr.vol;
    vol.title = '音量'; vol.setAttribute('aria-label', `${info.label}の音量`);
    vol.addEventListener('input', () => {
      tr.vol = Number(vol.value);
      engine.setTrack(t, { vol: tr.vol });
      save();
    });
    row.append(chip, names, mute, vol);
    box.append(row);
  }
}

function drawLanes() {
  const arr = derived.arr;
  const cv = $('lanes');
  if (!arr) return;
  const { style, song } = cur();
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  const top = parseFloat(v('--lane-top')), laneH = parseFloat(v('--lane-h'));
  const W = cv.parentElement.clientWidth, H = top + laneH * TRACK_ORDER.length;
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  cv.style.height = `${H}px`;
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = v('--roll-bg'); g.fillRect(0, 0, W, H);
  const x = (s) => (s / arr.totalSteps) * W;
  const spb = style.meter.stepsPerBar;

  // 上の帯（曲の形）
  g.fillStyle = v('--panel-2'); g.fillRect(0, 0, W, top);
  g.font = '11px ui-sans-serif, system-ui, sans-serif'; g.textBaseline = 'middle';
  const seen = {};
  arr.sections.forEach((sec) => {
    seen[sec.part] = (seen[sec.part] || 0) + 1;
    g.fillStyle = v('--accent');
    const wide = x(arr.partSteps) > 80;
    g.fillText(wide ? `${sec.part}  ${seen[sec.part]} 回目` : sec.part, x(sec.start) + 6, top / 2 + 1);
  });
  // 小節線
  for (let s = 0; s <= arr.totalSteps; s += spb) {
    const isSec = s % arr.partSteps === 0;
    g.fillStyle = isSec ? v('--accent') : v('--line');
    g.globalAlpha = isSec ? 0.8 : 0.7;
    g.fillRect(Math.round(x(s)), isSec ? 0 : top, 1, H);
  }
  g.globalAlpha = 1;

  TRACK_ORDER.forEach((t, i) => {
    const y0 = top + i * laneH;
    g.fillStyle = v('--line'); g.fillRect(0, y0, W, 1);
    const evs = arr.tracks[t];
    if (!evs.length) return;
    g.fillStyle = TRACK_INFO[t].color;
    g.globalAlpha = song.tracks[t].mute ? 0.25 : 0.9;
    if (t === 'drum') {
      const rowOf = { low: 0.78, lowmute: 0.78, lowtap: 0.78, high: 0.3, highmute: 0.3, hightap: 0.3 };
      for (const e of evs) g.fillRect(x(e.s), y0 + laneH * rowOf[e.hit] - 3, Math.max(1.5, 3 * e.v), 6 * (0.4 + e.v * 0.6));
    } else {
      let lo = Infinity, hi = -Infinity;
      for (const e of evs) for (const m of e.notes) { lo = Math.min(lo, m); hi = Math.max(hi, m); }
      const span = Math.max(7, hi - lo);
      for (const e of evs) {
        for (const m of e.notes) {
          const yy = y0 + 6 + (1 - (m - lo) / span) * (laneH - 14);
          g.fillRect(x(e.s), yy, Math.max(1.5, x(e.d) - 0.8), 2.5);
        }
      }
    }
    g.globalAlpha = 1;
  });
}

function renderControls() {
  const { style, song } = cur();
  const playing = engine.playing;
  $('btnPlay').textContent = playing ? '▶ 再生中' : '▶ 再生';
  document.querySelectorAll('#partSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.part === state.part)));
  document.querySelectorAll('#cmpSeg button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.cmp === state.compare));
    if (b.dataset.cmp === 'raw') b.disabled = !(song.raw.A || song.raw.B);
  });
  document.querySelectorAll('#loopSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.loop === state.loop)));
  $('btnPlayRec').disabled = !recs[style.id][state.part] || recorder.active;
  $('nudgeInfo').textContent = `${state.part} パートの全部の音を、8 分音符 1 つぶんずらします。`;
  $('click').checked = state.click;
}

// ---------- 再生位置の表示 ----------

let shownPlaying = false;

function frame() {
  if (engine.playing !== shownPlaying) { shownPlaying = engine.playing; renderControls(); }
  if (engine.playing && derived.arr) {
    const { style, partSteps } = cur();
    const arr = derived.arr;
    const pos = Math.max(0, Math.min(arr.totalSteps - 0.001, engine.position()));
    const si = Math.floor(pos / partSteps);
    const sec = arr.sections[si];
    const inPart = pos - si * partSteps;
    roll.setPlayhead(partOffset(sec.part, partSteps) + inPart);
    const head = $('lanesHead');
    head.style.display = 'block';
    head.style.transform = `translateX(${(pos / arr.totalSteps) * $('lanes').clientWidth}px)`;
    const bar = Math.floor(inPart / style.meter.stepsPerBar) + 1;
    const nth = arr.sections.slice(0, si + 1).filter((s) => s.part === sec.part).length;
    $('pos').textContent = `${sec.part} ${nth} 回目 ・ ${bar} 小節目`;
  }
  requestAnimationFrame(frame);
}

// ---------- ピアノロール ----------

const roll = new PianoRoll($('roll'), {
  onChange: () => {
    const { song, partSteps } = cur();
    // B を手で直したら、以後は A を録り直しても B を上書きしない
    if (JSON.stringify(partNotes(song, 'B', partSteps)) !== lastB) song.bAuto = false;
    rebuild();
  },
  onPreview: (midi) => {
    if (engine.ready) engine.preview('melody', midi);
    else ensureAudio().then(() => engine.preview('melody', midi)).catch(() => {});
  },
  onChordClick: (bar) => {
    const { style, song, scale, rules, partSteps } = cur();
    // 押すたびに次の和音へ。自動で選ばれる和音に戻ってきたら、手の指定を外す
    const part = bar < BARS ? 'A' : 'B';
    const base = part === 'A' ? 0 : BARS;
    const ov = song.chordOv.slice(base, base + BARS);
    ov[bar - base] = null;
    const auto = fitChords(partNotes(song, part, partSteps), scale, rules, style.meter, part, ov)[bar - base];
    const romans = rules.chords.map((c) => c.roman);
    const next = romans[(romans.indexOf(derived.chords[part][bar - base]) + 1) % romans.length];
    song.chordOv[bar] = next === auto ? null : next;
    rebuild();
  },
  onSeek: (step) => {
    const { style, partSteps } = cur();
    const part = step < partSteps ? 'A' : 'B';
    const si = style.form.findIndex((s) => s.part === part);
    if (state.loop !== 'all' && state.loop !== part) { state.loop = 'all'; }
    play(si * partSteps + (step % partSteps));
  },
});

function nudge(k) {
  const { song, partSteps } = cur();
  const notes = partNotes(song, state.part, partSteps);
  if (!notes.length) return;
  if (notes.some((n) => n.s + k < 0 || n.s + k >= partSteps)) { setStatus('これ以上はずらせません。'); return; }
  setPartNotes(song, state.part, partSteps, notes.map((n) => ({ s: n.s + k, d: Math.min(n.d, partSteps - (n.s + k)), p: n.p })));
  if (song.raw[state.part]) song.raw[state.part] = song.raw[state.part].map((n) => ({ ...n, s: n.s + k }));
  roll.selected = null;
  if (state.part === 'B') song.bAuto = false;
  rebuild();
}

// ---------- 起動 ----------

function bind() {
  document.querySelectorAll('#partSeg button').forEach((b) => b.addEventListener('click', () => { state.part = b.dataset.part; renderControls(); }));
  document.querySelectorAll('#cmpSeg button').forEach((b) => b.addEventListener('click', () => { state.compare = b.dataset.cmp; rebuild(); }));
  document.querySelectorAll('#loopSeg button').forEach((b) => b.addEventListener('click', () => {
    state.loop = b.dataset.loop;
    renderControls();
    if (engine.ready) { const was = engine.playing; applyLoop(); if (was) engine.play(); }
  }));
  for (const id of ['tempo', 'tempo2']) {
    $(id).addEventListener('input', (e) => {
      const { song } = cur();
      song.bpm = Number(e.target.value);
      renderTempo();
      if (engine.ready && engine.style) engine.setTempo(song.bpm);
      save();
    });
  }
  $('btnRec').addEventListener('click', toggleRecord);
  $('btnDemo').addEventListener('click', () => runDemo().catch((e) => setStatus(`デモを作れませんでした: ${e.message || e}`, true)));
  $('btnPlayRec').addEventListener('click', playRecording);
  $('btnPlay').addEventListener('click', () => play().catch((e) => setStatus(`再生できませんでした: ${e.message || e}`, true)));
  $('btnStop').addEventListener('click', stop);
  $('click').addEventListener('change', (e) => { state.click = e.target.checked; engine.clickOn = state.click; });
  $('ornaments').addEventListener('change', (e) => { cur().song.ornaments = e.target.checked; rebuild(); });
  $('btnNudgeL').addEventListener('click', () => nudge(-1));
  $('btnNudgeR').addEventListener('click', () => nudge(1));
  $('btnRegenB').addEventListener('click', () => { regenB(); rebuild(); setStatus('B パートを A から作り直しました。'); });
  $('btnAutoChords').addEventListener('click', () => { cur().song.chordOv.fill(null); rebuild(); });

  // 「メロディを消す」は 2 回押しで実行（押し間違い防止）
  let armed = null;
  $('btnClear').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    if (!armed) {
      btn.textContent = 'もう一度押すと消えます'; btn.classList.add('armed');
      armed = setTimeout(() => { armed = null; btn.textContent = 'メロディを消す'; btn.classList.remove('armed'); }, 3000);
      return;
    }
    clearTimeout(armed); armed = null;
    btn.textContent = 'メロディを消す'; btn.classList.remove('armed');
    const { style } = cur();
    const keep = state.songs[style.id];
    state.songs[style.id] = { ...newSong(style), keyIdx: keep.keyIdx, bpm: keep.bpm, tracks: keep.tracks };
    recs[style.id] = { A: null, B: null };
    state.compare = 'refined';
    roll.selected = null;
    rebuild();
    setStatus('メロディを消しました。');
  });

  $('lanes').addEventListener('click', (e) => {
    const arr = derived.arr;
    if (!arr) return;
    const { style } = cur();
    const r = e.currentTarget.getBoundingClientRect();
    const bars = arr.totalSteps / style.meter.stepsPerBar;
    const bar = Math.max(0, Math.min(bars - 1, Math.floor(((e.clientX - r.left) / r.width) * bars)));
    if (state.loop !== 'all') state.loop = 'all';
    play(bar * style.meter.stepsPerBar);
  });

  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea') return;
    e.preventDefault();
    if (recorder.active) return;
    if (engine.playing) stop(); else play();
  });
  window.addEventListener('resize', () => drawLanes());

  const ul = $('credits');
  for (const c of CREDITS) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = c.url; a.textContent = c.name; a.target = '_blank'; a.rel = 'noopener';
    li.append(a, document.createTextNode(` — ${c.use}（${c.license}）`));
    ul.append(li);
  }
}

load();
{
  const { style, scale, partSteps } = cur();
  roll.setContext({ stepsPerBar: style.meter.stepsPerBar, stepsPerBeat: style.meter.stepsPerBeat, bars: BARS * 2, partSteps, scale, range: style.melodyRange, partLabels: ['A', 'B'] });
}
bind();
renderStyle();
rebuild();
requestAnimationFrame(frame);

// 確認用（コンソールから状態を見られるように）
window.__hum = { state, engine, recorder, derived, cur, ingest, recs };
