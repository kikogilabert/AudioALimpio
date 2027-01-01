import { RATE, Resampler } from './resample.ts';

export interface Decoded { duration: number; chunks: AsyncGenerator<Float32Array<ArrayBuffer>> }

const mono = (b: AudioBuffer) => {
  const out = new Float32Array(b.length);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[i] += d[i] / b.numberOfChannels;
  }
  return out;
};
const own = (a: Float32Array) => a as Float32Array<ArrayBuffer>;

/** Saca el audio de un archivo de audio o vídeo, por trozos, para no cargar en memoria una clase entera. */
export async function decodeFile(file: File): Promise<Decoded> {
  const { ALL_FORMATS, AudioBufferSink, BlobSource, Input } = await import('mediabunny');
  let track;
  try {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    track = await input.getPrimaryAudioTrack();
  } catch {
    return decodeWhole(file);
  }
  if (!track) throw new Error('Este archivo no tiene pista de audio.');
  if (!(await track.canDecode().catch(() => false))) return decodeWhole(file);
  const sink = new AudioBufferSink(track);
  return {
    duration: await track.computeDuration(),
    chunks: (async function* () {
      let rs: Resampler | null = null;
      let pend: Float32Array[] = [], n = 0;
      const join = () => {
        const a = new Float32Array(n);
        let o = 0;
        for (const p of pend) { a.set(p, o); o += p.length; }
        pend = []; n = 0;
        return a;
      };
      for await (const { buffer } of sink.buffers()) {
        rs ??= new Resampler(buffer.sampleRate);
        const r = rs.push(mono(buffer));
        pend.push(r);
        n += r.length;
        if (n >= RATE * 5) yield join();
      }
      if (rs) { const r = rs.flush(); pend.push(r); n += r.length; }
      if (n) yield join();
    })(),
  };
}

/** Plan B para navegadores sin WebCodecs: decodifica el archivo entero de una vez. */
async function decodeWhole(file: File): Promise<Decoded> {
  let buf: AudioBuffer;
  try {
    buf = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error('Este navegador no puede leer ese formato. Prueba con MP3, WAV, M4A o MP4, o abre la web en Chrome o Edge.');
  }
  const all = mono(buf);
  return {
    duration: buf.duration,
    chunks: (async function* () {
      for (let o = 0; o < all.length; o += RATE * 5) yield all.slice(o, o + RATE * 5);
    })(),
  };
}
