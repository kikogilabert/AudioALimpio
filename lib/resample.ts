export const RATE = 16000;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Remuestreo por bloques a 16 kHz con un filtro sinc enventanado (evita el aliasing al bajar de 44,1/48 kHz). */
export class Resampler {
  private step: number;
  private phases: number;
  private half: number;
  private kernels: Float32Array[] = [];
  private buf: Float32Array;
  private base = 0; // muestra de entrada que corresponde a buf[0]
  private out = 0; // índice de la siguiente muestra de salida
  private pass: boolean;

  constructor(inRate: number) {
    inRate = Math.round(inRate);
    const g = gcd(inRate, RATE);
    this.step = inRate / g;
    this.phases = RATE / g;
    this.pass = inRate === RATE;
    const scale = Math.max(1, inRate / RATE);
    this.half = Math.ceil(16 * scale);
    const fc = 0.94 / scale; // respecto a Nyquist de entrada
    for (let p = 0; p < this.phases && !this.pass; p++) {
      const k = new Float32Array(2 * this.half);
      let sum = 0;
      for (let i = 0; i < k.length; i++) {
        const d = i - this.half + 1 - p / this.phases;
        const s = d === 0 ? fc : Math.sin(Math.PI * fc * d) / (Math.PI * d);
        const w = Math.abs(d) < this.half ? 0.5 + 0.5 * Math.cos((Math.PI * d) / this.half) : 0;
        sum += k[i] = s * w;
      }
      for (let i = 0; i < k.length; i++) k[i] /= sum;
      this.kernels.push(k);
    }
    this.buf = new Float32Array(this.half - 1); // silencio antes de la primera muestra
    this.base = -(this.half - 1);
  }

  push(x: Float32Array): Float32Array {
    if (this.pass) return x;
    const b = new Float32Array(this.buf.length + x.length);
    b.set(this.buf);
    b.set(x, this.buf.length);
    const out: number[] = [];
    let first = 0;
    for (;;) {
      const pos = this.out * this.step;
      const i0 = Math.floor(pos / this.phases);
      first = i0 - this.half + 1 - this.base;
      if (first + 2 * this.half > b.length) break;
      const k = this.kernels[pos % this.phases];
      let s = 0;
      for (let i = 0; i < k.length; i++) s += b[first + i] * k[i];
      out.push(s);
      this.out++;
    }
    const keep = Math.min(first, b.length);
    this.buf = b.slice(keep);
    this.base += keep;
    return Float32Array.from(out);
  }

  flush(): Float32Array {
    return this.pass ? new Float32Array(0) : this.push(new Float32Array(this.half));
  }
}
