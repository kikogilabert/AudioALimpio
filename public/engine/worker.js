// Worker de reconocimiento: mueve audio y JSON entre la página y TinyASR (WebAssembly).
// La parte de hilos está adaptada de la demo de TinyASR (Apache 2.0).
let MEM, H = 0, ctl, runTask, x = null;
const SPIN = 2000;
const FILE_BEAM = 0; // 0: el ancho por defecto (4), el más preciso. Se usa con grabaciones completas.
const LIVE_BEAM = 1; // 1: voraz, el más rápido. Se usa en directo.
const LIVE_BEAM_TERMS = 4; // Con 1 el motor ignora los términos, así que en directo solo se amplía si los hay.
let vad = null, para = null;
const models = {}; // nombre -> puntero
let session = 0, file = 0;

const mem = () => new Uint8Array(MEM.buffer);
function str(p) {
  if (!p) return null;
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}
function parallel_for(n, task, ctx) {
  ctl[1] = n; ctl[4] = task; ctl[5] = ctx;
  Atomics.store(ctl, 2, 0); Atomics.store(ctl, 3, 0);
  Atomics.add(ctl, 0, 1); Atomics.notify(ctl, 0);
  for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; runTask(task, ctx, i); }
  for (let k = 0, done; (done = Atomics.load(ctl, 3)) < H; k++) if (k > SPIN) Atomics.wait(ctl, 3, done, 1);
}
async function getWasm(name) {
  for (const suffix of ['-relaxed.wasm', '.wasm']) {
    const r = await fetch(name + suffix);
    if (!r.ok) continue;
    const b = await r.arrayBuffer();
    if (WebAssembly.validate(b)) return b;
  }
  throw new Error('Este navegador no puede ejecutar TinyASR. Actualízalo o prueba con Chrome o Edge.');
}
async function instantiate() {
  const now = () => performance.now() / 1000;
  const threads = Math.min(4, navigator.hardwareConcurrency || 1);
  if (threads > 1 && self.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
    const helpers = [];
    let timeout;
    try {
      const mod = new WebAssembly.Module(await getWasm('tinyasr-mt'));
      MEM = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      ctl = new Int32Array(new SharedArrayBuffer(64));
      const ex = new WebAssembly.Instance(mod, { env: { memory: MEM, now, parallel_for } }).exports;
      runTask = ex.tinyasr_web_task;
      const STACK = 1 << 20;
      await new Promise((resolve, reject) => {
        let up = 0;
        timeout = setTimeout(() => reject(new Error('los hilos no arrancan')), 10000);
        for (let k = 1; k < threads; k++) {
          const w = new Worker('helper.js');
          helpers.push(w);
          w.onerror = w.onmessageerror = (e) => { e.preventDefault(); reject(e); };
          w.onmessage = () => { if (++up === threads - 1) resolve(); };
          w.postMessage({ mod, memory: MEM, ctl, top: ex.tinyasr_alloc(STACK) + STACK, tls: ex.tinyasr_alloc(ex.__tls_size.value), spin: SPIN });
        }
      });
      H = helpers.length;
      return ex;
    } catch (err) {
      helpers.forEach((w) => w.terminate());
      H = 0;
      console.warn('TinyASR: se usa un solo hilo', err);
    } finally {
      clearTimeout(timeout);
    }
  }
  const ex = new WebAssembly.Instance(new WebAssembly.Module(await getWasm('tinyasr')), { env: { now } }).exports;
  MEM = ex.memory;
  return ex;
}

function put(b) { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return [p, b.length]; }
function cstr(s) { return put(new TextEncoder().encode(s + '\0')); }
function free([p, n]) { x.tinyasr_dealloc(p, n); }
function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try { return f(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
}
function withErr(f, fallback) {
  const err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const p = f(err, 512), e = str(err);
  x.tinyasr_dealloc(err, 512);
  if (!p) throw new Error(e || fallback);
  return p;
}
function loadModel(name, buf) {
  if (models[name]) return;
  // Un solo modelo de idioma a la vez, para no duplicar memoria en móviles.
  for (const k of Object.keys(models)) { x.tinyasr_free(models[k]); delete models[k]; }
  const a = put(new Uint8Array(buf)), v = put(vad);
  let m;
  try { m = withErr((e, n) => x.tinyasr_load(a[0], a[1], v[0], v[1], e, n), 'El modelo no se ha podido cargar'); }
  finally { free(a); free(v); }
  if (para) { const p = put(para); withErr((e, n) => x.tinyasr_set_para(m, p[0], p[1], e, n), 'párrafos'); free(p); }
  if (H) x.tinyasr_set_parallel_for(m, x.tinyasr_web_parallel_for(), 0, H + 1);
  models[name] = m;
}
function setContext(fn, p, terms) {
  if (!terms) return;
  const t = cstr(terms);
  fn(p, t[0], 0, 0, 0);
  free(t);
}
function drop() {
  if (session) { x.tinyasr_session_free(session); session = 0; }
  if (file) { x.tinyasr_file_free(file); file = 0; }
}
function drainFile() {
  const words = [];
  for (let r; (r = x.tinyasr_file_next(file));) words.push(...JSON.parse(str(r)));
  return words;
}

const handlers = {
  async init(m) {
    vad = new Uint8Array(m.vad);
    para = m.para ? new Uint8Array(m.para) : null;
    x = await instantiate();
    return { threads: H + 1 };
  },
  has(m) { return { loaded: !!models[m.name] }; },
  model(m) { drop(); loadModel(m.name, m.buf); return {}; },
  liveStart(m) {
    drop();
    const l = cstr(m.lang);
    try { session = withErr((e, n) => x.tinyasr_session_new(models[m.name], l[0], x.tinyasr_clock(), m.terms ? LIVE_BEAM_TERMS : LIVE_BEAM, 0, e, n), 'No se ha podido iniciar'); }
    finally { free(l); }
    setContext(x.tinyasr_session_set_context, session, m.terms);
    return {};
  },
  livePush(m) { return { events: JSON.parse(str(withPcm(m.pcm, (p) => x.tinyasr_session_push(session, p, m.pcm.length))) || '[]') }; },
  liveFinish() {
    const events = JSON.parse(str(x.tinyasr_session_finish(session)) || '[]');
    drop();
    return { events };
  },
  fileStart(m) {
    drop();
    const l = cstr(m.lang);
    try { file = withErr((e, n) => x.tinyasr_file_new(models[m.name], l[0], FILE_BEAM, e, n), 'No se ha podido iniciar'); }
    finally { free(l); }
    setContext(x.tinyasr_file_set_context, file, m.terms);
    return {};
  },
  filePush(m) {
    withPcm(m.pcm, (p) => x.tinyasr_file_push(file, p, m.pcm.length));
    const words = drainFile();
    return { words, position: x.tinyasr_file_position(file) };
  },
  fileFinish() {
    x.tinyasr_file_finish(file);
    const words = drainFile();
    drop();
    return { words };
  },
  cancel() { drop(); return {}; },
};

let chain = Promise.resolve();
onmessage = (ev) => {
  const { id, type, ...m } = ev.data;
  chain = chain.then(async () => {
    try { postMessage({ id, ok: true, ...(await handlers[type](m)) }); }
    catch (err) { postMessage({ id, ok: false, error: String((err && err.message) || err) }); }
  });
};
