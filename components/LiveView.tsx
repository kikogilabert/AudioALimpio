'use client';
import { useEffect, useRef, useState } from 'react';
import { clock } from '@/lib/export';
import { job } from '@/lib/job';
import type { MarkKind } from '@/lib/types';
import { useJob } from './hooks';
import { Notebook } from './Notebook';

const KINDS: { kind: MarkKind; label: string; key: string }[] = [
  { kind: 'importante', label: 'Importante', key: 'i' },
  { kind: 'duda', label: 'Duda', key: 'd' },
  { kind: 'nota', label: 'Nota', key: 'n' },
];
const actions = { onText: (id: string, t: string) => job.editMark(id, t), onRemove: (id: string) => job.removeMark(id) };

export function LiveView() {
  const s = useJob()!;
  const [focus, setFocus] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const end = useRef<HTMLDivElement>(null);
  const mark = (kind: MarkKind) => setFocus(job.addMark(kind));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
      const k = KINDS.find((x) => x.key === e.key.toLowerCase());
      if (k) { e.preventDefault(); mark(k.kind); }
    };
    // Deja de seguir el texto si se sube a releer, y vuelve a seguirlo al llegar al final.
    let y = scrollY;
    const onScroll = () => {
      const bottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 40;
      if (bottom) setFollow(true);
      else if (scrollY < y - 4) setFollow(false);
      y = scrollY;
    };
    addEventListener('keydown', onKey);
    addEventListener('scroll', onScroll, { passive: true });
    return () => { removeEventListener('keydown', onKey); removeEventListener('scroll', onScroll); };
  }, []);
  useEffect(() => { if (follow) end.current?.scrollIntoView({ block: 'end' }); }, [follow, s.doc.segments, s.partial]);

  const ending = s.phase === 'terminando';
  const empty = !s.doc.segments.length && !s.partial.length;
  return (
    <main className="doc">
      <header className="doc-head"><div className="title-line"><h1>{s.doc.title}</h1></div></header>
      {s.warning && <p className="alert" role="alert">{s.warning}</p>}
      {(!empty || s.doc.marks.length > 0) && <Notebook segments={s.doc.segments} marks={s.doc.marks} partial={s.partial} focusMark={focus} actions={actions} />}
      {empty && !s.warning && (
        <p className="waiting">
          {s.phase === 'preparando'
            ? `Ya se está grabando. Preparando el modelo${s.modelProgress !== null ? `: ${Math.round(s.modelProgress * 100)} %` : ''}. El texto se pondrá al día solo.`
            : 'Escuchando. El texto aparecerá aquí en cuanto alguien hable.'}
        </p>
      )}
      <div ref={end} className="live-end" />
      <div className="bar live-bar">
        {!follow && <button className="to-end" onClick={() => setFollow(true)}>Volver al final</button>}
        <div className="bar-in">
          <div className="rec">
            <span className={`dot${s.paused || ending ? ' off' : ''}`} style={{ '--level': s.level } as React.CSSProperties} />
            <span className="clock">{clock(s.seconds)}</span>
            <span className="hint" role="status">
              {ending ? 'Terminando de escribir' : s.paused ? 'En pausa' : s.lag > 4 ? `El texto va ${Math.round(s.lag)} s por detrás` : ''}
            </span>
          </div>
          <div className="row marks" role="group" aria-label="Marcar este momento">
            {KINDS.map((k) => <button key={k.kind} className={`tag ${k.kind}`} disabled={ending} onClick={() => mark(k.kind)} title={`Tecla ${k.key.toUpperCase()}`}>{k.label}</button>)}
          </div>
          <div className="row">
            <button disabled={ending} onClick={() => job.togglePause()}>{s.paused ? 'Reanudar' : 'Pausar'}</button>
            <button className="primary" disabled={ending} onClick={() => void job.stopLive()}>Terminar</button>
          </div>
        </div>
      </div>
    </main>
  );
}
