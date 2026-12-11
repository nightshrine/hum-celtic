// マイクの波形を、その時刻と一緒にメイン側へ送るだけの AudioWorklet。
// currentTime は AudioContext の時計なので、メトロノームを鳴らした時刻と突き合わせられる。

class HumRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.port.onmessage = (e) => { this.on = !!e.data.on; };
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (this.on && ch) {
      const data = ch.slice();
      this.port.postMessage({ t: currentTime, data }, [data.buffer]);
    }
    return true;
  }
}

registerProcessor('hum-recorder', HumRecorder);
