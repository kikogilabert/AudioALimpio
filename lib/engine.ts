import type { Lang, Word } from './types.ts';

export type LiveEvent =
  | { type: 'commit' | 'replace'; words: Word[] }
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'eou'; at: number; p: number };

// Sube este número si cambias los archivos de public/models, para que los navegadores los descarguen otra vez.
const MODELS_VERSION = 10;
const MODELS: Record<Lang, string> = { es: 'en-es-it-pt.tzf', en: 'en-ru-uk.tzf' };
const CACHE = 'a-limpio-modelos';

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf; // el servidor ya lo ha descomprimido
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function fetchModel(name: string, onProgress?: (p: number) => void): Promise<ArrayBuffer> {
  const url = `/models/${name}.gz?v=${MODELS_VERSION}`;
  const cache = await caches.open(CACHE).catch(() => null);
  const hit = await cache?.match(url);
  if (hit) return gunzip(await hit.arrayBuffer());
  let r: Response;
  try { r = await fetch(url); } catch { throw new Error('No se ha podido descargar el modelo. Comprueba la conexión y vuelve a intentarlo.'); }
  if (!r.ok || !r.body) throw new Error(`No se ha podido descargar el modelo (error ${r.status}).`);
  const total = Number(r.headers.get('content-length')) || 0;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value as Uint8Array<ArrayBuffer>);
    got += value.length;
    if (total) onProgress?.(Math.min(1, got / total));
  }
  const blob = new Blob(parts);
  if (cache) {
    for (const k of await cache.keys()) if (!k.url.endsWith(`?v=${MODELS_VERSION}`)) await cache.delete(k);
    await cache.put(url, new Response(blob)).catch(() => {});
  }
  return gunzip(await blob.arrayBuffer());
}

class Engine {
  private worker: Worker | null = null;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private next = 1;
  private ready: Promise<void> | null = null;

  private call<T = any>(type: string, data: object = {}, transfer: Transferable[] = []): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = this.next++;
      this.waiting.set(id, { resolve, reject });
      this.worker!.postMessage({ id, type, ...data }, transfer);
    });
  }
  private reset(msg: string) {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    for (const w of this.waiting.values()) w.reject(new Error(msg));
    this.waiting.clear();
  }
  private init(): Promise<void> {
    return (this.ready ??= (async () => {
      const [vad, para] = await Promise.all([fetchModel('silero_vad.onnx'), fetchModel('tinypar.tpar').catch(() => null)]);
      this.worker = new Worker('/engine/worker.js');
      this.worker.onmessage = (ev) => {
        const w = this.waiting.get(ev.data.id);
        this.waiting.delete(ev.data.id);
        if (ev.data.ok) w?.resolve(ev.data);
        else w?.reject(new Error(ev.data.error));
      };
      this.worker.onerror = (e) => {
        e.preventDefault();
        this.reset('El motor de transcripción se ha detenido. Lo grabado hasta ahora está guardado.');
      };
      await this.call('init', { vad, para });
    })().catch((e) => { this.ready = null; throw e; }));
  }
  /** Deja el modelo del idioma listo; solo se descarga la primera vez. */
  async prepare(lang: Lang, onProgress?: (p: number) => void): Promise<string> {
    await this.init();
    const name = MODELS[lang];
    if (!(await this.call('has', { name })).loaded) {
      const buf = await fetchModel(name, onProgress);
      await this.call('model', { name, buf }, [buf]);
    }
    return name;
  }
  liveStart = (name: string, lang: Lang, terms: string) => this.call('liveStart', { name, lang, terms });
  livePush = (pcm: Float32Array<ArrayBuffer>) => this.call<{ events: LiveEvent[] }>('livePush', { pcm }, [pcm.buffer]);
  liveFinish = () => this.call<{ events: LiveEvent[] }>('liveFinish');
  fileStart = (name: string, lang: Lang, terms: string) => this.call('fileStart', { name, lang, terms });
  filePush = (pcm: Float32Array<ArrayBuffer>) => this.call<{ words: Word[]; position: number }>('filePush', { pcm }, [pcm.buffer]);
  fileFinish = () => this.call<{ words: Word[] }>('fileFinish');
  cancel = () => (this.worker ? this.call('cancel') : Promise.resolve());
}
export const engine = new Engine();
