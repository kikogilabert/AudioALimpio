'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteDoc, listDocs, renameSubject } from '@/lib/db';
import { clock } from '@/lib/export';
import { job, msg } from '@/lib/job';
import { checkName, loadSubjects, saveSubjects, subjectNames, type Subjects } from '@/lib/subjects';
import type { Doc, Lang } from '@/lib/types';
import { useJob } from './hooks';

const today = () => `Clase del ${new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}`;
const remember = (k: string, v?: string) => {
  try { if (v === undefined) return localStorage.getItem(k) ?? ''; localStorage.setItem(k, v); } catch { /* sin almacenamiento */ }
  return '';
};

const ALL = '*';
const subjectLess = (tab: string) => tab === ALL || !tab;
let sessionError = '';

export function Home() {
  const running = useJob();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [title, setTitle] = useState('');
  const [lang, setLang] = useState<Lang>('es');
  const [terms, setTerms] = useState('');
  const [error, setError] = useState('');
  const [subjects, setSubjects] = useState<Subjects>({});
  /** separador abierto: ALL, '' (sin asignatura) o el nombre de una asignatura */
  const [tab, setTab] = useState(ALL);
  const [naming, setNaming] = useState<{ from?: string; value: string; error?: string } | null>(null);
  const [drag, setDrag] = useState(false);
  const [canTab, setCanTab] = useState(true);
  const tabsRef = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => { listDocs().then(setDocs).catch((e) => setError(msg(e))); }, []);
  useEffect(load, [load, running === null]);
  useEffect(() => {
    const all = loadSubjects();
    setSubjects(all);
    openTab(remember('asignatura-abierta') || ALL, all);
    setCanTab(!!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad/.test(navigator.userAgent));
  }, []);

  const names = subjectNames(subjects, docs ?? []);
  const subject = tab === ALL ? undefined : tab || undefined;
  const shown = docs?.filter((d) => tab === ALL || (d.subject ?? '') === tab);
  const loose = docs?.filter((d) => !d.subject).length ?? 0;

  // Cada asignatura recuerda su idioma y sus palabras; fuera de ellas se usan los últimos.
  function openTab(name: string, all = subjects) {
    setTab(name);
    remember('asignatura-abierta', name);
    setNaming(null);
    const own = name !== ALL && name ? all[name] : undefined;
    setLang(own ? own.lang : remember('lang') === 'en' ? 'en' : 'es');
    setTerms(own ? own.terms : subjectLess(name) ? remember('terms') : '');
  }
  // En el móvil los separadores se deslizan: deja a la vista el que está abierto.
  useEffect(() => {
    const row = tabsRef.current, el = row?.querySelector<HTMLElement>('[aria-current]');
    if (row && el) row.scrollLeft = el.offsetLeft - row.offsetLeft - 24;
  }, [tab, names.length]);
  const store = (all: Subjects) => { setSubjects(all); saveSubjects(all); };
  const prefs = (l: Lang, t: string) => {
    setLang(l);
    setTerms(t);
    if (subject) store({ ...subjects, [subject]: { lang: l, terms: t } });
    else { remember('lang', l); remember('terms', t); }
  };
  const saveName = async () => {
    if (!naming) return;
    const r = checkName(naming.value, names, naming.from);
    if ('error' in r) return setNaming({ ...naming, error: r.error });
    try {
      const all = { ...subjects };
      if (naming.from) {
        if (r.name !== naming.from) await renameSubject(naming.from, r.name);
        all[r.name] = all[naming.from] ?? { lang, terms };
        if (r.name !== naming.from) delete all[naming.from];
      } else all[r.name] = { lang, terms: '' };
      store(all);
      load();
      openTab(r.name, all);
    } catch (e) { setError(msg(e)); }
  };
  const removeSubject = async (name: string) => {
    const n = docs?.filter((d) => d.subject === name).length ?? 0;
    if (!confirm(`¿Borrar la asignatura «${name}»?${n ? ` Sus clases (${n}) no se borran: quedarán sin asignatura.` : ''}`)) return;
    try {
      await renameSubject(name);
      const { [name]: _, ...rest } = subjects;
      store(rest);
      load();
      openTab(ALL, rest);
    } catch (e) { setError(msg(e)); }
  };

  const options = (fallback: string) => ({ title: title.trim() || fallback, subject, lang, terms: terms.trim() });
  const live = async (kind: 'micro' | 'pestana') => {
    setError('');
    try { location.hash = await job.startLive(kind, options(today())); } catch (e) { setError(msg(e)); }
  };
  const upload = async (file?: File) => {
    if (!file) return;
    setError('');
    try { await job.startFile(file, options(file.name.replace(/\.[^.]+$/, '')), (id) => { location.hash = id; }); }
    catch (e) { sessionError = msg(e); location.hash = ''; dispatchEvent(new Event('job-error')); }
  };
  useEffect(() => {
    // La subida puede fallar cuando esta pantalla ya se ha desmontado y vuelto a montar.
    const show = () => { if (sessionError) { setError(sessionError); sessionError = ''; } };
    show();
    addEventListener('job-error', show);
    return () => removeEventListener('job-error', show);
  }, []);
  const remove = async (d: Doc) => {
    if (!confirm(`¿Borrar «${d.title}» con su audio y sus notas? No se puede deshacer.`)) return;
    await deleteDoc(d.id);
    load();
  };

  return (
    <main className="home">
      <header className="home-head">
        <h1>A limpio</h1>
        <p>Transcribe tus clases y quédate con los apuntes. El audio se procesa en tu navegador y no se sube a ningún sitio.</p>
      </header>

      {error && <p className="alert" role="alert">{error}</p>}
      {running && (
        <a className="running" href={`#${running.doc.id}`}>
          {running.kind === 'directo' ? 'Grabando' : 'Transcribiendo'} «{running.doc.title}». Volver a la transcripción
        </a>
      )}

      <div className="binder">
      <div className="binder-head">
      <nav className="tabs" aria-label="Asignaturas" ref={tabsRef}>
        <button aria-current={tab === ALL || undefined} onClick={() => openTab(ALL)}>Todas</button>
        {names.map((n) => <button key={n} title={n} aria-current={tab === n || undefined} onClick={() => openTab(n)}>{n}</button>)}
        {names.length > 0 && loose > 0 && <button aria-current={tab === '' || undefined} onClick={() => openTab('')}>Sin asignatura</button>}
      </nav>
      <button className="add" onClick={() => setNaming({ value: '' })}>Añadir asignatura</button>
      </div>
      <section className="sheet setup" aria-label={subject ? `Nueva clase de ${subject}` : 'Nueva clase'}>
        {naming ? (
          <form className="naming" onSubmit={(e) => { e.preventDefault(); void saveName(); }}>
            <label className="field grow">
              <span>{naming.from ? `Nuevo nombre para ${naming.from}` : 'Nombre de la asignatura'}</span>
              <input autoFocus value={naming.value} maxLength={60} placeholder="Álgebra" onChange={(e) => setNaming({ ...naming, value: e.target.value, error: undefined })}
                onKeyDown={(e) => { if (e.key === 'Escape') setNaming(null); }} />
            </label>
            <button className="primary">{naming.from ? 'Guardar' : 'Añadir'}</button>
            <button type="button" onClick={() => setNaming(null)}>Cancelar</button>
            {naming.error && <p className="alert" role="alert">{naming.error}</p>}
          </form>
        ) : subject && (
          <div className="subject-head">
            <h2>{subject}</h2>
            <button className="link" disabled={!!running} onClick={() => setNaming({ from: subject, value: subject })}>Cambiar nombre</button>
            <button className="link" disabled={!!running} onClick={() => removeSubject(subject)}>Borrar asignatura</button>
          </div>
        )}
        <div className="fields">
          <label className="field grow">
            <span>Título</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={today()} maxLength={120} />
          </label>
          <fieldset className="field">
            <legend>Idioma de la clase</legend>
            <div className="segmented">
              {(['es', 'en'] as const).map((l) => (
                <label key={l}><input type="radio" name="lang" checked={lang === l} onChange={() => prefs(l, terms)} /><span>{l === 'es' ? 'Español' : 'Inglés'}</span></label>
              ))}
            </div>
          </fieldset>
        </div>
        <p className="hint">Elige el idioma en el que se habla. Las palabras sueltas en inglés suelen salir bien, pero las frases enteras en otro idioma pueden perderse.</p>
        <label className="field">
          <span>Palabras difíciles que se dirán en clase (opcional)</span>
          <input aria-describedby="terms-hint" value={terms} onChange={(e) => prefs(lang, e.target.value)} placeholder="Gram-Schmidt, Karnaugh, biestable, VerilUOC" maxLength={400} />
          <small className="hint" id="terms-hint">Nombres propios, siglas o tecnicismos, separados por comas. Si el modelo duda al oírlos, tendrá en cuenta cómo se escriben. Pon solo los que suelan salir mal.</small>
        </label>

        <div className="ways">
          <div
            className={`way drop${drag ? ' over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); if (!running) void upload(e.dataTransfer.files[0]); }}
          >
            <h2>Desde una grabación</h2>
            <p><mark>Da el mejor resultado</mark>, porque el modelo escucha las frases completas antes de escribirlas.</p>
            <input ref={input} type="file" hidden accept="audio/*,video/*,.m4a,.mp3,.wav,.ogg,.opus,.flac,.aac,.mp4,.mov,.mkv,.webm"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void upload(f); }} />
            <div className="row">
              <button className="primary" disabled={!!running} onClick={() => input.current?.click()}>Elegir audio o vídeo</button>
              <span className="hint">o arrástralo aquí</span>
            </div>
          </div>
          <div className="way">
            <h2>En directo</h2>
            <p>Lee el texto mientras hablan. La clase queda grabada y al terminar puedes repasarla para afinar el texto.</p>
            <div className="row">
              <button className="primary" disabled={!!running} onClick={() => live('micro')}>Usar el micrófono</button>
              {canTab && <button disabled={!!running} onClick={() => live('pestana')}>Escuchar una pestaña</button>}
            </div>
          </div>
        </div>
        {names.length > 0 && !subject && <p className="hint">Esta clase se guardará sin asignatura. Abre una arriba para guardarla en ella, o asígnala después.</p>}
        <p className="hint">La primera vez se descarga el modelo (unos 32 MB por idioma). Pide permiso antes de grabar a otras personas.</p>
      </section>
      </div>

      <section className="library">
        <h2>{subject ? `Clases de ${subject}` : tab === '' ? 'Clases sin asignatura' : 'Tus transcripciones'}</h2>
        {shown?.length === 0 && <p className="hint">{subject ? 'Todavía no hay ninguna. Las que hagas con esta asignatura abierta aparecerán aquí.' : 'Todavía no hay ninguna. Las que hagas se guardan solo en este navegador.'}</p>}
        <ul>
          {shown?.map((d) => (
            <li key={d.id}>
              <a href={`#${d.id}`}>
                <strong>{d.title}</strong>
                <span>
                  {tab === ALL && d.subject && `${d.subject}, `}
                  {new Date(d.createdAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })}, {clock(d.duration)}
                  {running?.doc.id === d.id ? ', en marcha' : d.status === 'en-curso' ? ', interrumpida' : d.pass === 'directo' ? ', sin repasar' : ''}
                </span>
              </a>
              <button className="quiet" disabled={running?.doc.id === d.id} onClick={() => remove(d)} aria-label={`Borrar ${d.title}`}>Borrar</button>
            </li>
          ))}
        </ul>
      </section>
      <footer className="hint">
        <p>Creado por <a href="https://github.com/kikogilabert" target="_blank" rel="noreferrer">Kiko Gilabert</a>.</p>
        Reconocimiento de voz con <a href="https://github.com/dkaraush/tinyasr">TinyASR</a>, de Telegram. Puede equivocarse: contrasta lo importante con el audio.
      </footer>
    </main>
  );
}
