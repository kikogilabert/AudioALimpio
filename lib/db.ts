import type { Doc } from './types.ts';
import { RATE } from './resample.ts';

/** Todo vive en IndexedDB: una tabla de transcripciones y otra con el audio en trozos de 5 s (PCM de 16 bits). */
export const CHUNK = RATE * 5;
let conn: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  return (conn ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('a-limpio', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('docs', { keyPath: 'id' });
      r.result.createObjectStore('audio');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { conn = null; reject(r.error); };
  }));
}
async function run<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = f(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () =>
      reject(tx.error?.name === 'QuotaExceededError'
        ? new Error('No queda espacio en el navegador. Borra el audio de alguna transcripción antigua.')
        : tx.error);
  });
}
const range = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity]);

export const listDocs = async () => (await run<Doc[]>('docs', 'readonly', (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);
export const getDoc = (id: string) => run<Doc | undefined>('docs', 'readonly', (s) => s.get(id));
export const putDoc = (d: Doc) => run('docs', 'readwrite', (s) => s.put(d));
/** Cambia el nombre de una asignatura en todas sus clases; sin `to`, las deja sin asignatura. */
export async function renameSubject(from: string, to?: string) {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('docs', 'readwrite');
    const cur = tx.objectStore('docs').openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) return;
      if ((c.value as Doc).subject === from) c.update({ ...c.value, subject: to });
      c.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
export const deleteAudio = (id: string) => run('audio', 'readwrite', (s) => s.delete(range(id)));
export async function deleteDoc(id: string) {
  await deleteAudio(id);
  await run('docs', 'readwrite', (s) => s.delete(id));
}
export const audioChunks = (id: string) => run<Blob[]>('audio', 'readonly', (s) => s.getAll(range(id)));

/** Guarda el audio a medida que llega; si se cierra la pestaña se pierden como mucho 5 s. */
export class AudioWriter {
  private buf = new Int16Array(CHUNK);
  private n = 0;
  private i = 0;
  private id: string;
  constructor(id: string) { this.id = id; }
  async push(pcm: Float32Array) {
    for (let o = 0; o < pcm.length; ) {
      const take = Math.min(pcm.length - o, CHUNK - this.n);
      for (let k = 0; k < take; k++) this.buf[this.n + k] = Math.max(-1, Math.min(1, pcm[o + k])) * 32767;
      this.n += take;
      o += take;
      if (this.n === CHUNK) await this.flush();
    }
  }
  async flush() {
    if (!this.n) return;
    const blob = new Blob([this.buf.slice(0, this.n)]);
    this.n = 0;
    const key = [this.id, this.i++];
    await run('audio', 'readwrite', (s) => s.put(blob, key));
  }
}

export async function wavOf(id: string): Promise<Blob | null> {
  const parts = await audioChunks(id);
  if (!parts.length) return null;
  const bytes = parts.reduce((a, b) => a + b.size, 0);
  const h = new DataView(new ArrayBuffer(44));
  const s = (o: number, t: string) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); h.setUint32(4, 36 + bytes, true); s(8, 'WAVEfmt ');
  h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, RATE, true); h.setUint32(28, RATE * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  s(36, 'data'); h.setUint32(40, bytes, true);
  return new Blob([h.buffer, ...parts], { type: 'audio/wav' });
}
export async function* pcmOf(parts: Blob[]): AsyncGenerator<Float32Array<ArrayBuffer>> {
  for (const p of parts) {
    const i16 = new Int16Array(await p.arrayBuffer());
    const f = new Float32Array(i16.length);
    for (let i = 0; i < f.length; i++) f[i] = i16[i] / 32768;
    yield f;
  }
}
