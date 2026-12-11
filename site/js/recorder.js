// メトロノームを鳴らしながら、マイクから決まった小節数だけ録る。
// 波形とメトロノームは同じ AudioContext の時計で測るので、
// 「1 小節目の頭が波形のどこか」を正確に切り出せる。

const T = () => window.Tone;

export class Recorder {
  constructor() {
    this.stream = null;
    this.node = null;
    this.chunks = [];
    this.active = false;
    this.cancelled = false;
    this.onLevel = null;
  }

  async open() {
    if (this.node) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('このブラウザではマイクが使えません（https か localhost で開いてください）');
    }
    // 音楽用なので、通話向けの加工（エコー除去・雑音抑制・自動音量）は切る
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    const ctx = T().getContext();
    await ctx.addAudioWorkletModule(new URL('./recorder-worklet.js', import.meta.url).href, 'hum-recorder');
    this.node = ctx.createAudioWorkletNode('hum-recorder', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    this.src = ctx.createMediaStreamSource(this.stream);
    this.src.connect(this.node);
    // 処理が止まらないよう、無音にして出口へつないでおく
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.node.connect(this.sink);
    this.sink.connect(ctx.rawContext.destination);
    this.node.port.onmessage = (e) => {
      this.chunks.push(e.data);
      if (this.onLevel) {
        const d = e.data.data;
        let s = 0;
        for (let i = 0; i < d.length; i++) s += d[i] * d[i];
        this.onLevel(Math.sqrt(s / d.length));
      }
    };
    this.click = new (T().Synth)({
      oscillator: { type: 'sine' },
      envelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.01 },
      volume: -8,
    }).toDestination();
  }

  // 出力と入力の遅れの合計（秒）。ブラウザが教えてくれる範囲だけ。残りは refine が見積もる。
  latency() {
    const raw = T().getContext().rawContext;
    const native = raw._nativeAudioContext || raw._nativeContext || raw;
    const out = (native.outputLatency || 0) + (native.baseLatency || 0);
    const track = this.stream && this.stream.getAudioTracks()[0];
    const inp = (track && track.getSettings && track.getSettings().latency) || 0;
    return Math.min(0.5, out + inp);
  }

  cancel() { this.cancelled = true; }

  // 予備拍 → 本番を録る。
  //   beatSec: 1 拍の秒数、beatsPerBar: 1 小節の拍数、countInBars: 予備拍の小節数、bars: 録る小節数
  //   onBeat(beatIndex): 拍ごとに呼ぶ（0 が予備拍の最初。予備拍ぶんを過ぎると本番）
  //   onStart(t): クリックの最初の時刻が決まったら呼ぶ（主音を鳴らす用）
  // 返り値: { samples, sampleRate, offsetSec }（offsetSec が 1 小節目の頭）。中止したら null
  async record({ beatSec, beatsPerBar, countInBars, bars, onBeat, onStart }) {
    const ctx = T().getContext();
    const sr = ctx.sampleRate;
    const pre = 0.25, tail = 0.35;
    const countBeats = countInBars * beatsPerBar;
    const totalBeats = countBeats + bars * beatsPerBar;
    const tFirst = ctx.currentTime + 0.3;
    const t0 = tFirst + countBeats * beatSec;
    const lat = this.latency();
    const tEnd = t0 + bars * beatsPerBar * beatSec + tail + lat + 0.1;

    this.cancelled = false;
    this.active = true;
    this.chunks = [];
    this.node.port.postMessage({ on: true });
    if (onStart) onStart(tFirst);

    // クリックは少し先の分だけ予約していく（途中で中止できるように）
    let scheduled = 0, shown = -1;
    await new Promise((resolve) => {
      const tick = () => {
        const now = ctx.currentTime;
        while (scheduled < totalBeats && tFirst + scheduled * beatSec < now + 0.3) {
          const accent = scheduled % beatsPerBar === 0;
          // 声の音程（1 kHz 以下）と混ざらないよう、クリックは高い音にする
          this.click.triggerAttackRelease(accent ? 3200 : 2400, 0.03, tFirst + scheduled * beatSec, accent ? 0.9 : 0.5);
          scheduled++;
        }
        const beat = Math.floor((now - tFirst) / beatSec);
        if (beat !== shown && beat >= 0 && beat < totalBeats) { shown = beat; if (onBeat) onBeat(beat); }
        if (this.cancelled || now >= tEnd) resolve();
        else setTimeout(tick, 25);
      };
      tick();
    });

    this.node.port.postMessage({ on: false });
    this.active = false;
    if (this.cancelled) { this.chunks = []; return null; }

    // 1 小節目の頭（遅れぶんを足した時刻）の少し前から切り出す
    const start = t0 + lat - pre;
    const n = Math.ceil((bars * beatsPerBar * beatSec + pre + tail) * sr);
    const out = new Float32Array(n);
    for (const c of this.chunks) {
      const idx = Math.round((c.t - start) * sr);
      for (let i = 0; i < c.data.length; i++) {
        const k = idx + i;
        if (k >= 0 && k < n) out[k] = c.data[i];
      }
    }
    this.chunks = [];
    return { samples: out, sampleRate: sr, offsetSec: pre };
  }

  close() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}
