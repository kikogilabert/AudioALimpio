'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteAudio, getDoc, listDocs, putDoc, wavOf } from '@/lib/db';
import { clock, download, fileName, toMarkdown, toPlain, toSrt } from '@/lib/export';
import { job, msg } from '@/lib/job';
import { loadSubjects, subjectNames } from '@/lib/subjects';
import { realign, segmentAt, wordAt } from '@/lib/segments';
import type { Doc, Lang, MarkKind } from '@/lib/types';
import { useJob } from './hooks';
import { Notebook } from './Notebook';
import { Study } from './Study';

const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75];

export function DocView({ id }: { id: string }) {
  const run = useJob();
  const mine = run?.doc.id === id ? run : null;
  const [stored, setDoc] = useState<Doc | null | undefined>(undefined);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [active, setActive] = useState<{ seg: number; word: number } | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const doc = mine?.kind === 'archivo' ? mine.doc : stored;
  const locked = !!mine;
  const ref = useRef(doc);
  ref.current = doc;

  useEffect(() => {
    if (mine) return;
    let gone = false, u: string | null = null;
    getDoc(id).then(async (d) => {
      if (gone) return;
      setDoc(d ?? null);
      if (!d?.hasAudio) return;
      const wav = await wavOf(id);
      if (gone || !wav) return;
      setUrl((u = URL.createObjectURL(wav)));
    }).catch((e) => setError(msg(e)));
    return () => { gone = true; setUrl(null); setPlaying(false); if (u) URL.revokeObjectURL(u); };
  }, [id, !mine]);

  useEffect(() => { listDocs().then((all) => setNames(subjectNames(loadSubjects(), all))).catch(() => {}); }, []);

  // Guardado automático de ediciones, con una pequeña espera mientras se escribe.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    if (ref.current) putDoc(ref.current).catch((e) => setError(msg(e)));
  }, []);
  const change = useCallback((f: (d: Doc) => Doc) => {
    if (!ref.current) return;
    const next = { ...f(ref.current), updatedAt: Date.now() };
    ref.current = next;
    setDoc(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 500);
  }, [flush]);
  useEffect(() => { addEventListener('pagehide', flush); return () => { removeEventListener('pagehide', flush); flush(); }; }, [flush]);

  const sync = useCallback(() => {
    const t = audio.current?.currentTime ?? 0;
    setTime(t);
    const segs = ref.current?.segments ?? [];
    const seg = segmentAt(segs, t);
    const word = seg < 0 ? -1 : wordAt(segs[seg].words, t);
    setActive((a) => (a?.seg === seg && a.word === word ? a : { seg, word }));
  }, []);
  useEffect(() => {
    if (!playing) return;
    let f = 0;
    const loop = () => { sync(); f = requestAnimationFrame(loop); };
    loop();
    return () => cancelAnimationFrame(f);
  }, [playing, sync]);
  const seg = active?.seg ?? -1;
  useEffect(() => {
    if (!playing || seg < 0 || !follow.current) return;
    const el = document.getElementById(`p${seg}`), r = el?.getBoundingClientRect();
    if (el && r && (r.top < 80 || r.bottom > innerHeight - 140))
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [seg, playing]);

  const toggle = useCallback(() => { const a = audio.current; follow.current = true; if (a) a.paused ? void a.play() : a.pause(); }, []);
  // Al escuchar desde los apuntes de la IA, la página no se mueve: se seguiría leyendo en el mismo sitio.
  const follow = useRef(true);
  const seek = useCallback((t: number) => { follow.current = true; playAt(t); }, []);
  const hear = useCallback((t: number) => { follow.current = false; playAt(t); }, []);
  const playAt = (t: number) => {
    const a = audio.current;
    if (!a) return;
    a.currentTime = Math.max(0, t);
    sync();
    void a.play();
  };
  const skip = (d: number) => { const a = audio.current; if (a) { a.currentTime = Math.max(0, a.currentTime + d); sync(); } };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA|BUTTON|SELECT|SUMMARY|A/.test((e.target as HTMLElement).tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ') { e.preventDefault(); toggle(); }
      if (e.key === 'ArrowLeft') skip(-5);
      if (e.key === 'ArrowRight') skip(5);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [toggle]);

  const edit = useCallback((i: number, text: string) => change((d) => {
    const s = realign(d.segments[i], text);
    return { ...d, segments: s ? d.segments.map((x, k) => (k === i ? s : x)) : d.segments.filter((_, k) => k !== i) };
  }), [change]);
  const actions = {
    onText: (mid: string, text: string) => change((d) => ({ ...d, marks: d.marks.map((m) => (m.id === mid ? { ...m, text } : m)) })),
    onRemove: (mid: string) => change((d) => ({ ...d, marks: d.marks.filter((m) => m.id !== mid) })),
  };
  const addMark = (kind: MarkKind) => {
    const m = { id: crypto.randomUUID(), t: audio.current?.currentTime ?? 0, kind, text: '' };
    change((d) => ({ ...d, marks: [...d.marks, m] }));
    setFocus(m.id);
  };
  const review = async (lang: Lang) => {
    setError('');
    flush();
    audio.current?.pause();
    try { await job.review(id, lang); } catch (e) { setError(msg(e)); }
  };
  const undo = () => change((d) => (d.previous ? { ...d, ...d.previous, previous: undefined } : d));
  const say = (t: string) => { setToast(t); setTimeout(() => setToast(''), 2500); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(toPlain(ref.current!)); say('Texto copiado'); }
    catch { setError('El navegador no ha dejado copiar. Descarga el texto desde el menú Descargar.'); }
  };
  const dropAudio = async () => {
    if (!confirm('¿Borrar el audio y conservar el texto? No podrás volver a escucharlo ni repasarlo.')) return;
    await deleteAudio(id);
    setUrl(null);
    change((d) => ({ ...d, hasAudio: false }));
  };

  if (doc === undefined) return <main className="doc">{error && <p className="alert">{error}</p>}</main>;
  if (doc === null) return <main className="doc"><p>Esta transcripción no está en este navegador.</p><p><a href="#">Ver tus transcripciones</a></p></main>;

  const pct = mine ? (mine.phase === 'preparando' ? null : mine.total ? Math.min(99, Math.round((mine.seconds / mine.total) * 100)) : null) : null;
  const name = fileName(doc.title);
  const broken = !locked && doc.status === 'en-curso';
  const canReview = !locked && doc.hasAudio && doc.source !== 'archivo';
  return (
    <main className="doc">
      <nav><a href="#">Tus transcripciones</a></nav>
      <header className="doc-head">
        <div className="title-line">
          <h1><input value={doc.title} disabled={locked} aria-label="Título" maxLength={120} onChange={(e) => change((d) => ({ ...d, title: e.target.value }))} /></h1>
          {!locked && doc.segments.length > 0 && (
            <div className="row">
              <button onClick={copy}>Copiar texto</button>
              <details className="menu" onClick={(e) => { if ((e.target as HTMLElement).tagName === 'BUTTON') e.currentTarget.open = false; }}>
                <summary>Descargar</summary>
                <div>
                  <button onClick={() => download(`${name}.txt`, toPlain(doc))}>Texto (.txt)</button>
                  <button onClick={() => download(`${name}.md`, toMarkdown(doc))}>Con horas y notas (.md)</button>
                  <button onClick={() => download(`${name}.srt`, toSrt(doc))}>Subtítulos (.srt)</button>
                  {doc.hasAudio && <button onClick={async () => { const w = await wavOf(id); if (w) download(`${name}.wav`, w); }}>Audio (.wav)</button>}
                </div>
              </details>
            </div>
          )}
        </div>
        <p className="hint meta">
          {!locked && names.length > 0 && (
            <select aria-label="Asignatura" value={doc.subject ?? ''} onChange={(e) => change((d) => ({ ...d, subject: e.target.value || undefined }))}>
              <option value="">Sin asignatura</option>
              {names.map((n) => <option key={n}>{n}</option>)}
            </select>
          )}
          {new Date(doc.createdAt).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}
          {doc.duration > 0 && `, ${clock(doc.duration)}`}
          {doc.hasAudio && !locked && <> <button className="link" onClick={dropAudio}>Borrar solo el audio</button></>}
          {doc.previous && !locked && <> <button className="link" onClick={undo}>Volver al texto anterior al repaso</button></>}
        </p>
      </header>

      {error && <p className="alert" role="alert">{error}</p>}
      {mine?.warning && <p className="alert" role="alert">{mine.warning}</p>}
      {mine && (
        <div className="progress" role="status">
          <div className="row">
            <strong>
              {mine.phase === 'preparando'
                ? `Preparando el modelo${mine.modelProgress !== null ? `, ${Math.round(mine.modelProgress * 100)} %` : ''}`
                : `${mine.kind === 'repaso' ? 'Repasando la grabación' : 'Transcribiendo'}${pct !== null ? `, ${pct} %` : ''}`}
            </strong>
            <button onClick={() => { job.cancel(); if (mine.kind === 'archivo') location.hash = ''; }}>Cancelar</button>
          </div>
          <progress value={mine.phase === 'preparando' ? mine.modelProgress ?? undefined : pct ?? undefined} max={mine.phase === 'preparando' ? 1 : 100} />
          <p className="hint">Puedes ir leyendo. No cierres esta pestaña hasta que termine.</p>
        </div>
      )}
      {broken && (
        <div className="advice">
          <p>{doc.source === 'archivo'
            ? 'La transcripción se interrumpió. Esto es lo que dio tiempo a escribir; para tenerla completa, vuelve a subir el archivo.'
            : 'La grabación se interrumpió, pero el audio está guardado hasta ese momento.'}</p>
          {canReview && <button className="primary" disabled={!!run} onClick={() => review(doc.lang)}>Transcribir lo grabado</button>}
        </div>
      )}
      {canReview && !broken && doc.pass === 'directo' && (
        <div className="advice">
          <p><strong>Este texto es el del directo.</strong> Repasar la grabación completa da un resultado más preciso. Sustituye el texto, conserva tus marcas y se puede deshacer.</p>
          <button className="primary" disabled={!!run} onClick={() => review(doc.lang)}>Repasar la grabación</button>
        </div>
      )}

      {!locked && doc.segments.length > 0 && <Study doc={doc} change={change} onSeek={url ? hear : undefined} say={say} />}
      {!locked && doc.segments.length > 0 && (
        <p className="hint">¿Ves una errata? Pulsa Editar o haz doble clic en el párrafo.{url && ' Un clic en una palabra reproduce el audio desde ahí.'}</p>
      )}
      {doc.segments.length > 0 || doc.marks.length > 0
        ? <Notebook segments={doc.segments} marks={doc.marks} active={active} focusMark={focus} onSeek={url ? seek : undefined}
            onEdit={locked ? undefined : edit} actions={locked ? undefined : actions} />
        : !locked && (
          <div className="advice">
            <p>No se ha reconocido voz en este audio. Comprueba que se oye bien y que el idioma es el correcto ({doc.lang === 'es' ? 'español' : 'inglés'}).</p>
            {doc.hasAudio && <button disabled={!!run} onClick={() => review(doc.lang === 'es' ? 'en' : 'es')}>Probar en {doc.lang === 'es' ? 'inglés' : 'español'}</button>}
          </div>
        )}

      {url && !locked && (
        <div className="bar">
          <audio ref={audio} src={url} preload="auto" onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); sync(); }} onEnded={() => setPlaying(false)}
            onLoadedMetadata={(e) => { e.currentTarget.playbackRate = speed; }} />
          <div className="bar-in">
            <div className="row">
              <button onClick={() => skip(-10)} aria-label="Retroceder 10 segundos">-10 s</button>
              <button className="primary play" onClick={toggle}>{playing ? 'Pausar' : 'Escuchar'}</button>
              <button onClick={() => { const s = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; setSpeed(s); if (audio.current) audio.current.playbackRate = s; }}
                aria-label={`Velocidad ${speed}. Cambiar`}>{String(speed).replace('.', ',')}x</button>
            </div>
            <div className="track">
              <span className="clock">{clock(time)}</span>
              <div className="rail">
                <input type="range" min={0} max={doc.duration || 1} step={0.1} value={time} aria-label="Posición" aria-valuetext={clock(time)}
                  onChange={(e) => { if (audio.current) { audio.current.currentTime = Number(e.target.value); sync(); } }} />
                {doc.marks.map((m) => <i key={m.id} className={m.kind} style={{ left: `${(m.t / (doc.duration || 1)) * 100}%` }} />)}
              </div>
              <span className="clock">{clock(doc.duration)}</span>
            </div>
            <div className="row marks" role="group" aria-label="Marcar este momento">
              <button className="tag importante" onClick={() => addMark('importante')}>Importante</button>
              <button className="tag duda" onClick={() => addMark('duda')}>Duda</button>
              <button className="tag nota" onClick={() => addMark('nota')}>Nota</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
