// Collects mic (input 0) and tab (input 1) frames; posts a 2048-sample window every ~25 ms.
class Framer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mic = new Float32Array(2048); this.tab = new Float32Array(2048); this.n = 0;
    this.hop = Math.round(sampleRate * 0.025);
  }
  process(inputs) {
    const push = (buf, ch) => { buf.copyWithin(0, 128); ch ? buf.set(ch, 1920) : buf.fill(0, 1920); };
    push(this.mic, inputs[0][0]); push(this.tab, inputs[1][0]);
    if ((this.n += 128) >= this.hop) {
      this.n -= this.hop;
      this.port.postMessage({ mic: this.mic.slice(), tab: this.tab.slice() });
    }
    return true;
  }
}
registerProcessor('framer', Framer);
