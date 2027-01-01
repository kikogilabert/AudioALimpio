import { engine, type LiveEvent } from './engine.ts';
import { AudioWriter, audioChunks, deleteDoc, getDoc, pcmOf, putDoc } from './db.ts';
import { getStream, startCapture, type Capture } from './capture.ts';
import { decodeFile } from './decode.ts';
import { RATE } from './resample.ts';
import { buildSegments } from './segments.ts';
import type { Doc, Lang, Mark, MarkKind, Word } from './types.ts';

export interface JobState {
  kind: 'directo' | 'archivo' | 'repaso';
  phase: 'preparando' | 'en-marcha' | 'terminando';
  doc: Doc;
  /** texto aún no definitivo del directo */
  partial: Word[];
  modelProgress: number | null;
  seconds: number;
  total: number;
  /** segundos de audio que el motor todavía no ha procesado */
  lag: number;
  level: number;
  paused: boolean;
  /** el motor ha fallado pero la grabación sigue */
  warning: string | null;
}
export interface NewDoc { title: string; subject?: string; lang: Lang; terms: string }

const uid = () => crypto.randomUUID();

/** La única transcripción en marcha. Vive fuera de React para que cambiar de pantalla no la interrumpa. */
class JobStore {
  state: JobState | null = null;
  private subs = new Set<() => void>();
  private cap: Capture | null = null;
  private writer: AudioWriter | null = null;
  private words: Word[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private samples = 0;
  private sent = 0;
  private done = 0;
  private hold: Float32Array[] = [];
  private held = 0;
  private cancelled = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private lock: { release: () => Promise<void> } | null = null;
  private frame = 0;

  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  get = () => this.state;
  private set(p: Partial<JobState> | null) {
    this.state = p && this.state ? { ...this.state, ...p } : null;
    this.subs.forEach((f) => f());
  }
  private setDoc(p: Partial<Doc>) {
    if (!this.state) return;
    this.set({ doc: { ...this.state.doc, ...p } });
    this.saveTimer ??= setTimeout(() => this.save().catch((e) => this.set({ warning: msg(e) })), 3000);
  }
  private async save() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.state) await putDoc({ ...this.state.doc, updatedAt: Date.now() });
  }
  private begin(kind: JobState['kind'], doc: Doc, total = 0) {
    if (this.state) throw new Error('Ya hay una transcripción en marcha. Termínala antes de empezar otra.');
    this.words = [];
    this.queue = Promise.resolve();
    this.samples = this.sent = this.done = this.held = 0;
    this.hold = [];
    this.cancelled = false;
    this.state = { kind, phase: 'preparando', doc, partial: [], modelProgress: null, seconds: 0, total, lag: 0, level: 0, paused: false, warning: null };
    this.subs.forEach((f) => f());
    addEventListener('beforeunload', guard);
    document.addEventListener('visibilitychange', this.relock);
    this.relock();
    navigator.storage?.persist?.().catch(() => {});
  }
  private relock = () => {
    if (document.visibilityState !== 'visible') return;
    (navigator as any).wakeLock?.request('screen').then((l: any) => { if (this.state) this.lock = l; else l.release(); }).catch(() => {});
  };
  /** Cierra el trabajo. Con discard borra la transcripción antes de avisar a la interfaz. */
  private async end(discard = false) {
    if (discard) {
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = null;
      if (this.state) await deleteDoc(this.state.doc.id).catch(() => {});
    } else await this.save().catch(() => {});
    removeEventListener('beforeunload', guard);
    document.removeEventListener('visibilitychange', this.relock);
    this.lock?.release().catch(() => {});
    this.lock = null;
    this.set(null);
  }
  private blank(o: NewDoc, source: Doc['source']): Doc {
    const now = Date.now();
    return {
      id: uid(), title: o.title, subject: o.subject, lang: o.lang, terms: o.terms, source, pass: source === 'archivo' ? 'completa' : 'directo',
      status: 'en-curso', createdAt: now, updatedAt: now, duration: 0, hasAudio: true, segments: [], marks: [],
    };
  }
  private prepare = (lang: Lang) => engine.prepare(lang, (p) => this.set({ modelProgress: p }));

  /* ---------- Directo ---------- */
  async startLive(kind: 'micro' | 'pestana', o: NewDoc): Promise<string> {
    if (this.state) throw new Error('Ya hay una transcripción en marcha.');
    const stream = await getStream(kind);
    const doc = this.blank(o, kind);
    this.begin('directo', doc);
    try {
      await putDoc(doc);
      this.writer = new AudioWriter(doc.id);
      this.cap = await startCapture(stream, this.onPcm, () => void this.stopLive());
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      await this.end(true);
      throw e;
    }
    // Se graba desde el primer segundo; el texto se pone al día cuando el modelo está listo.
    this.queue = this.prepare(o.lang)
      .then((name) => engine.liveStart(name, o.lang, o.terms))
      .then(() => this.set({ phase: this.state?.phase === 'terminando' ? 'terminando' : 'en-marcha', modelProgress: null }))
      .catch(this.engineFailed);
    return doc.id;
  }
  private engineOk = true;
  private engineFailed = (e: unknown) => {
    this.engineOk = false;
    this.set({ modelProgress: null, warning: `${msg(e)} La grabación continúa y podrás transcribirla al terminar.` });
  };
  private onPcm = (pcm: Float32Array) => {
    const s = this.state;
    if (!s || s.paused || !pcm.length) return;
    this.samples += pcm.length;
    let sq = 0;
    for (let i = 0; i < pcm.length; i++) sq += pcm[i] * pcm[i];
    const db = 10 * Math.log10(sq / pcm.length + 1e-9);
    const level = Math.max(0, Math.min(1, (db + 60) / 50));
    this.writer!.push(pcm).catch((e) => this.set({ warning: msg(e) }));
    this.hold.push(pcm);
    this.held += pcm.length;
    if (this.held >= RATE / 4) this.sendHeld();
    if (++this.frame % 2 === 0) this.set({ seconds: this.samples / RATE, level, lag: (this.sent - this.done) / RATE });
  };
  private sendHeld() {
    if (!this.held) return;
    const a = new Float32Array(this.held);
    let o = 0;
    for (const h of this.hold) { a.set(h, o); o += h.length; }
    this.hold = [];
    this.held = 0;
    const n = a.length;
    this.sent += n;
    this.queue = this.queue.then(async () => {
      if (!this.engineOk) return;
      const { events } = await engine.livePush(a);
      this.done += n;
      this.onEvents(events);
    }).catch(this.engineFailed);
  }
  private onEvents(events: LiveEvent[]) {
    let changed = false;
    for (const e of events) {
      if (e.type === 'commit') { this.words.push(...e.words); changed = true; this.set({ partial: [] }); }
      else if (e.type === 'replace') { this.words = e.words; changed = true; }
      else if (e.type === 'partial') this.set({ partial: [...e.open, ...e.tail].filter((w) => w.text.trim()) });
    }
    if (changed) this.setDoc({ segments: buildSegments(this.words), duration: this.samples / RATE });
  }
  togglePause() { if (this.state) this.set({ paused: !this.state.paused, level: 0 }); }

  async stopLive() {
    const s = this.state;
    if (!s || s.kind !== 'directo' || s.phase === 'terminando' || !this.cap) return;
    const cap = this.cap;
    this.cap = null;
    this.set({ phase: 'terminando', level: 0 });
    await cap.stop().catch(() => {});
    this.sendHeld();
    await this.writer!.flush().catch((e) => this.set({ warning: msg(e) }));
    const tick = setInterval(() => this.set({ lag: (this.sent - this.done) / RATE }), 400);
    await this.queue;
    try { if (this.engineOk) this.onEvents((await engine.liveFinish()).events); } catch (e) { this.engineFailed(e); }
    clearInterval(tick);
    const ok = this.engineOk;
    this.engineOk = true;
    // Si el motor ha fallado, queda como interrumpida y se ofrece transcribir la grabación guardada.
    this.setDoc({ status: ok ? 'lista' : 'en-curso', duration: this.samples / RATE });
    await this.end();
  }

  /* ---------- Archivo y repaso ---------- */
  async startFile(file: File, o: NewDoc, onId: (id: string) => void) {
    const doc = this.blank(o, 'archivo');
    this.begin('archivo', doc);
    try {
      const dec = await decodeFile(file);
      this.set({ total: dec.duration });
      await putDoc(doc);
      onId(doc.id);
      const writer = new AudioWriter(doc.id);
      await this.pass(dec.chunks, (c) => writer.push(c));
      await writer.flush();
      if (this.cancelled) { await this.end(true); return; }
      this.setDoc({ status: 'lista', segments: buildSegments(this.words), duration: this.samples / RATE });
      await this.end();
    } catch (e) {
      const partial = this.words.length > 0;
      await engine.cancel().catch(() => {});
      await this.end(!partial);
      throw e;
    }
  }

  /** Segunda pasada sobre la grabación entera: más precisa que el directo. */
  async review(id: string, lang: Lang) {
    const doc = await getDoc(id);
    if (!doc) return;
    const parts = await audioChunks(id);
    if (!parts.length) throw new Error('Esta transcripción ya no tiene audio guardado.');
    const total = parts.reduce((a, b) => a + b.size, 0) / 2 / RATE;
    this.begin('repaso', { ...doc, lang }, total);
    // El documento guardado no cambia hasta el final: cancelar o cerrar la página no pierde nada.
    try {
      await this.pass(pcmOf(parts));
      if (this.cancelled) { this.state!.doc = doc; await this.end(); return; }
      const previous = doc.segments.length ? { segments: doc.segments, pass: doc.pass } : undefined;
      const marks = this.state!.doc.marks;
      this.setDoc({ status: 'lista', pass: 'completa', lang, previous, marks, segments: buildSegments(this.words), duration: total });
      await this.end();
    } catch (e) {
      await engine.cancel().catch(() => {});
      this.state!.doc = doc;
      await this.end();
      throw e;
    }
  }
  private async pass(chunks: AsyncGenerator<Float32Array<ArrayBuffer>>, tee?: (c: Float32Array) => Promise<void>) {
    const { doc, kind } = this.state!;
    const name = await this.prepare(doc.lang);
    await engine.fileStart(name, doc.lang, doc.terms);
    this.set({ phase: 'en-marcha', modelProgress: null });
    const add = (w: Word[]) => {
      if (!w.length) return;
      this.words.push(...w);
      if (kind === 'archivo') this.setDoc({ segments: buildSegments(this.words) });
    };
    for await (const c of chunks) {
      if (this.cancelled) break;
      this.samples += c.length;
      await tee?.(c);
      const { words, position } = await engine.filePush(c);
      add(words);
      this.set({ seconds: Math.max(position, 0) });
    }
    if (this.cancelled) { await engine.cancel(); return; }
    this.set({ phase: 'terminando' });
    add((await engine.fileFinish()).words);
  }
  cancel() { this.cancelled = true; }

  /* ---------- Marcas durante el directo ---------- */
  addMark(kind: MarkKind): string | null {
    if (!this.state) return null;
    const m: Mark = { id: uid(), t: this.samples / RATE, kind, text: '' };
    this.setDoc({ marks: [...this.state.doc.marks, m] });
    return m.id;
  }
  editMark(id: string, text: string) {
    if (this.state) this.setDoc({ marks: this.state.doc.marks.map((m) => (m.id === id ? { ...m, text } : m)) });
  }
  removeMark(id: string) {
    if (this.state) this.setDoc({ marks: this.state.doc.marks.filter((m) => m.id !== id) });
  }
}
export const msg = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Algo ha fallado. Vuelve a intentarlo.');
const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); };
export const job = new JobStore();

