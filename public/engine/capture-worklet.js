// Junta el audio de entrada en mono y lo envía a la página en bloques de ~85 ms.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(4096);
    this.n = 0;
    this.on = true;
    this.port.onmessage = () => {
      this.on = false;
      const rest = this.buf.slice(0, this.n);
      this.port.postMessage({ pcm: rest, last: true }, [rest.buffer]);
    };
  }
  process(inputs) {
    if (!this.on) return false;
    const chans = inputs[0];
    if (chans && chans.length) {
      const len = chans[0].length;
      for (let i = 0; i < len; i++) {
        let s = 0;
        for (let c = 0; c < chans.length; c++) s += chans[c][i];
        this.buf[this.n++] = s / chans.length;
        if (this.n === this.buf.length) {
          const out = this.buf.slice();
          this.port.postMessage({ pcm: out }, [out.buffer]);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('capture', Capture);
