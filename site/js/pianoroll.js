// メロディを手直しするピアノロール。A パートと B パート（各 8 小節）を横に並べて表示する。
//   何もない所を押す      : 音を置く（そのまま右へ引くと伸びる）
//   音をつかんで動かす    : 高さと位置を変える
//   音の右端をつかむ      : 長さを変える
//   ダブルクリック / 右クリック / Delete : 消す
//   上の和音の欄を押す    : その小節の和音を切り替える
//   上の小節番号を押す    : そこから再生

import { inScale, midiName, mod } from './theory.js';

const HEAD_BAR = 20;   // 小節番号の帯
const HEAD_CHORD = 22; // 和音の帯
const HEAD = HEAD_BAR + HEAD_CHORD;
const ROW = 13;
const KEYS_W = 46;

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class PianoRoll {
  constructor(root, handlers) {
    this.h = handlers; // { onChange(), onPreview(midi), onChordClick(bar), onSeek(step) }
    this.notes = [];
    this.ghost = [];
    this.chords = [];
    this.selected = null;
    this.drag = null;
    this.lastLen = 1;
    this.playStep = null;
    this.ctx = null;
    this.lo = 60; this.hi = 84;

    root.innerHTML = '';
    root.classList.add('roll');
    this.keys = document.createElement('canvas');
    this.keys.className = 'roll-keys';
    this.scroll = document.createElement('div');
    this.scroll.className = 'roll-scroll';
    this.canvas = document.createElement('canvas');
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', 'ピアノロール');
    this.head = document.createElement('div');
    this.head.className = 'roll-playhead';
    this.scroll.append(this.canvas, this.head);
    root.append(this.keys, this.scroll);

    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', (e) => this.up(e));
    c.addEventListener('dblclick', (e) => {
      const { x, y } = this.pos(e);
      const n = this.noteAt(x, y);
      if (n) this.remove(n);
    });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('keydown', (e) => this.key(e));
  }

  // ctx: { stepsPerBar, stepsPerBeat, bars, partSteps, scale, range, partLabels }
  setContext(ctx) {
    this.ctx = ctx;
    this.colW = ctx.stepsPerBar === 8 ? 13 : 17;
    this.fitRange();
    this.resize();
  }

  setNotes(notes) { this.notes = notes; if (!this.drag) { this.fitRange(); this.resize(); } this.draw(); }
  setGhost(ghost) { this.ghost = ghost || []; this.draw(); }
  setChords(chords) { this.chords = chords; this.draw(); } // [{ name, forced }]

  fitRange() {
    if (!this.ctx) return;
    let lo = this.ctx.range[0], hi = this.ctx.range[1];
    for (const n of this.notes) { lo = Math.min(lo, n.p); hi = Math.max(hi, n.p); }
    this.lo = lo - 2; this.hi = hi + 2;
  }

  get steps() { return this.ctx.stepsPerBar * this.ctx.bars; }
  get rows() { return this.hi - this.lo + 1; }

  resize() {
    if (!this.ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = this.steps * this.colW, h = HEAD + this.rows * ROW;
    for (const [cv, cw] of [[this.canvas, w], [this.keys, KEYS_W]]) {
      cv.width = Math.round(cw * dpr); cv.height = Math.round(h * dpr);
      cv.style.width = `${cw}px`; cv.style.height = `${h}px`;
    }
    this.head.style.height = `${h}px`;
  }

  y(p) { return HEAD + (this.hi - p) * ROW; }

  draw() {
    if (!this.ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const { stepsPerBar: spb, stepsPerBeat, scale, partSteps, partLabels } = this.ctx;
    const W = this.steps * this.colW, H = HEAD + this.rows * ROW;
    const col = {
      bg: css('--roll-bg'), row: css('--roll-row'), tonic: css('--roll-tonic'), out: css('--roll-out'),
      line: css('--line'), bar: css('--roll-bar'), text: css('--muted'), ink: css('--text'),
      note: css('--melody'), sel: css('--text'), ghost: css('--ghost'), accent: css('--accent'), panel: css('--panel-2'),
    };

    const g = this.canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = col.bg; g.fillRect(0, 0, W, H);

    // 行（音階の音は明るく、主音は色を付け、音階外は暗く）
    for (let p = this.lo; p <= this.hi; p++) {
      const yy = this.y(p);
      g.fillStyle = mod(p, 12) === scale.tonicPc ? col.tonic : inScale(scale, p) ? col.row : col.out;
      g.fillRect(0, yy, W, ROW - 1);
    }
    // 縦線（ステップ・拍・小節・パートの境）
    for (let s = 0; s <= this.steps; s++) {
      const x = s * this.colW;
      const isPart = s % partSteps === 0, isBar = s % spb === 0, isBeat = s % stepsPerBeat === 0;
      g.fillStyle = isPart ? col.accent : isBar ? col.bar : col.line;
      g.globalAlpha = isPart ? 0.9 : isBar ? 1 : isBeat ? 0.9 : 0.35;
      g.fillRect(x - (isPart ? 1 : 0), HEAD, isPart ? 2 : 1, H - HEAD);
    }
    g.globalAlpha = 1;

    // 上の帯（小節番号と和音）
    g.fillStyle = col.panel; g.fillRect(0, 0, W, HEAD);
    g.font = '11px ui-sans-serif, system-ui, sans-serif';
    g.textBaseline = 'middle';
    for (let b = 0; b < this.ctx.bars; b++) {
      const x = b * spb * this.colW;
      const inPart = b % 8;
      g.fillStyle = col.line; g.fillRect(x, 0, 1, HEAD);
      g.fillStyle = inPart === 0 ? col.accent : col.text;
      const label = inPart === 0 ? `${partLabels[Math.floor(b / 8)]}  1` : `${inPart + 1}`;
      g.fillText(label, x + 6, HEAD_BAR / 2 + 1);
      const ch = this.chords[b];
      if (ch) {
        g.fillStyle = ch.forced ? col.accent : col.ink;
        g.font = '600 12px ui-sans-serif, system-ui, sans-serif';
        g.fillText(ch.name + (ch.forced ? ' ●' : ''), x + 6, HEAD_BAR + HEAD_CHORD / 2);
        g.font = '11px ui-sans-serif, system-ui, sans-serif';
      }
    }
    g.fillStyle = col.line; g.fillRect(0, HEAD_BAR, W, 1); g.fillRect(0, HEAD - 1, W, 1);

    // 元の鼻歌（整える前）を枠だけで重ねる
    g.strokeStyle = col.ghost; g.lineWidth = 1.2;
    for (const n of this.ghost) {
      if (n.p < this.lo - 0.5 || n.p > this.hi + 0.5) continue;
      const x = Math.max(0, n.s) * this.colW, w = Math.max(3, n.d * this.colW - 1);
      g.strokeRect(x + 0.5, HEAD + (this.hi - n.p) * ROW + 2.5, w, ROW - 6);
    }

    // 音符
    for (const n of this.notes) {
      const x = n.s * this.colW + 1, w = Math.max(4, n.d * this.colW - 2), yy = this.y(n.p);
      g.fillStyle = col.note;
      g.globalAlpha = inScale(scale, n.p) ? 1 : 0.7;
      g.beginPath(); g.roundRect(x, yy + 0.5, w, ROW - 2, 3); g.fill();
      g.globalAlpha = 1;
      if (n === this.selected) {
        g.strokeStyle = col.sel; g.lineWidth = 1.5;
        g.beginPath(); g.roundRect(x, yy + 0.5, w, ROW - 2, 3); g.stroke();
      }
    }

    // 左の鍵盤（音名）
    const k = this.keys.getContext('2d');
    k.setTransform(dpr, 0, 0, dpr, 0, 0);
    k.fillStyle = col.panel; k.fillRect(0, 0, KEYS_W, H);
    k.font = '10px ui-sans-serif, system-ui, sans-serif'; k.textBaseline = 'middle';
    for (let p = this.lo; p <= this.hi; p++) {
      const yy = this.y(p);
      const tonic = mod(p, 12) === scale.tonicPc, ins = inScale(scale, p);
      k.fillStyle = tonic ? col.tonic : ins ? col.row : col.out;
      k.fillRect(0, yy, KEYS_W - 1, ROW - 1);
      if (ins) { k.fillStyle = tonic ? col.accent : col.text; k.fillText(midiName(p), 8, yy + ROW / 2); }
    }
  }

  setPlayhead(step) {
    if (step === null || step === undefined) { this.head.style.display = 'none'; this.playStep = null; return; }
    this.head.style.display = 'block';
    this.head.style.transform = `translateX(${step * this.colW}px)`;
    // 再生位置が見える所までスクロールする
    const x = step * this.colW, sc = this.scroll;
    if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = Math.max(0, x - 40);
    this.playStep = step;
  }

  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  cell(x, y) {
    return {
      step: Math.max(0, Math.min(this.steps - 1, Math.floor(x / this.colW))),
      pitch: Math.max(this.lo, Math.min(this.hi, this.hi - Math.floor((y - HEAD) / ROW))),
    };
  }

  noteAt(x, y) {
    if (y < HEAD) return null;
    const { pitch } = this.cell(x, y);
    const s = x / this.colW;
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const n = this.notes[i];
      if (n.p === pitch && s >= n.s && s < n.s + n.d) return n;
    }
    return null;
  }

  partEnd(step) {
    const ps = this.ctx.partSteps;
    return (Math.floor(step / ps) + 1) * ps;
  }

  down(e) {
    if (!this.ctx) return;
    const { x, y } = this.pos(e);
    if (y < HEAD) {
      const bar = Math.floor(x / (this.ctx.stepsPerBar * this.colW));
      if (y >= HEAD_BAR) this.h.onChordClick && this.h.onChordClick(bar);
      else this.h.onSeek && this.h.onSeek(bar * this.ctx.stepsPerBar);
      return;
    }
    e.preventDefault();
    this.canvas.focus({ preventScroll: true });
    const hit = this.noteAt(x, y);
    if (e.button === 2) { if (hit) this.remove(hit); return; }
    const { step, pitch } = this.cell(x, y);
    if (hit) {
      this.selected = hit;
      const right = (hit.s + hit.d) * this.colW;
      const mode = right - x <= 6 && hit.d * this.colW > 10 ? 'resize' : 'move';
      this.drag = { mode, x, y, s: hit.s, d: hit.d, p: hit.p, changed: false };
      this.h.onPreview && this.h.onPreview(hit.p);
    } else {
      const d = Math.max(1, Math.min(this.lastLen, this.partEnd(step) - step));
      const n = { s: step, d, p: pitch };
      this.notes.push(n);
      this.selected = n;
      this.drag = { mode: 'resize', x, y, s: n.s, d: n.d, p: n.p, changed: true, fresh: true };
      this.h.onPreview && this.h.onPreview(pitch);
    }
    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* 合成イベントでは捕まえられない */ }
    this.draw();
  }

  move(e) {
    const { x, y } = this.pos(e);
    const d = this.drag, n = this.selected;
    if (!d || !n) {
      const hit = this.noteAt(x, y);
      this.canvas.style.cursor = y < HEAD ? 'pointer'
        : hit ? ((hit.s + hit.d) * this.colW - x <= 6 && hit.d * this.colW > 10 ? 'ew-resize' : 'grab') : 'crosshair';
      return;
    }
    if (d.mode === 'move') {
      const ds = Math.round((x - d.x) / this.colW), dp = -Math.round((y - d.y) / ROW);
      const s = Math.max(0, Math.min(this.steps - 1, d.s + ds));
      const len = Math.min(d.d, this.partEnd(s) - s);
      const p = Math.max(this.lo, Math.min(this.hi, d.p + dp));
      if (p !== n.p) this.h.onPreview && this.h.onPreview(p);
      if (s !== n.s || p !== n.p || len !== n.d) { n.s = s; n.p = p; n.d = len; d.changed = true; this.draw(); }
    } else {
      const want = Math.round(x / this.colW - n.s + (d.fresh ? 0.5 : 0));
      const len = Math.max(1, Math.min(want, this.partEnd(n.s) - n.s));
      if (len !== n.d) { n.d = len; d.changed = true; this.draw(); }
    }
  }

  up() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (this.selected) this.lastLen = this.selected.d;
    if (d.changed) this.commit();
  }

  key(e) {
    const n = this.selected;
    if (!n) return;
    const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.remove(n); }
    else if (moves[e.key]) {
      e.preventDefault();
      const [ds, dp] = moves[e.key];
      const s = Math.max(0, Math.min(this.steps - 1, n.s + ds));
      if (this.partEnd(s) - s >= n.d) n.s = s;
      n.p = Math.max(this.lo, Math.min(this.hi, n.p + dp));
      if (dp) this.h.onPreview && this.h.onPreview(n.p);
      this.commit();
    }
  }

  remove(n) {
    const i = this.notes.indexOf(n);
    if (i >= 0) this.notes.splice(i, 1);
    if (this.selected === n) this.selected = null;
    this.commit();
  }

  commit() {
    this.notes.sort((a, b) => a.s - b.s || a.p - b.p);
    this.draw();
    this.h.onChange && this.h.onChange();
  }
}
