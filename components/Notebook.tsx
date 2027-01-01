'use client';
import { Fragment, memo, useEffect, useRef, useState } from 'react';
import { clock, KIND_LABEL, marksBySegment } from '@/lib/export';
import { textOf } from '@/lib/segments';
import type { Mark, Segment, Word } from '@/lib/types';

interface MarkActions { onText: (id: string, text: string) => void; onRemove: (id: string) => void }

function MarkNote({ m, actions, focus, onSeek }: { m: Mark; actions?: MarkActions; focus?: boolean; onSeek?: (t: number) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) ref.current?.focus(); }, [focus]);
  return (
    <div className={`note ${m.kind}`}>
      <div className="note-head">
        {onSeek ? <button className="time" onClick={() => onSeek(m.t)}>{KIND_LABEL[m.kind]}, {clock(m.t)}</button> : <span>{KIND_LABEL[m.kind]}, {clock(m.t)}</span>}
        {actions && <button className="quiet x" onClick={() => actions.onRemove(m.id)} aria-label={`Quitar ${KIND_LABEL[m.kind].toLowerCase()} de ${clock(m.t)}`}>Quitar</button>}
      </div>
      {actions
        ? <input ref={ref} value={m.text} placeholder="Escribe una nota" aria-label={`Nota en ${clock(m.t)}`}
            onChange={(e) => actions.onText(m.id, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} />
        : m.text && <p>{m.text}</p>}
    </div>
  );
}

interface ParaProps {
  seg: Segment; index: number; marks?: Mark[]; activeWord: number; focusMark: string | null;
  onSeek?: (t: number) => void; onEdit?: (index: number, text: string) => void; actions?: MarkActions;
}
const Para = memo(function Para({ seg, index, marks, activeWord, focusMark, onSeek, onEdit, actions }: ParaProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; }
  }, [draft]);
  const save = () => { if (draft !== null && draft.trim() !== textOf(seg.words)) onEdit?.(index, draft); setDraft(null); };
  return (
    <div className={`para${activeWord >= 0 ? ' active' : ''}`} id={`p${index}`}>
      <div className="margin">
        <div className="margin-head">
          {onSeek ? <button className="time" onClick={() => onSeek(seg.start)} aria-label={`Ir a ${clock(seg.start)}`}>{clock(seg.start)}</button> : <span className="time">{clock(seg.start)}</span>}
          {onEdit && draft === null && <button className="quiet edit" onClick={() => setDraft(textOf(seg.words))} aria-label={`Editar el párrafo de ${clock(seg.start)}`}>Editar</button>}
        </div>
        {marks?.map((m) => <MarkNote key={m.id} m={m} actions={actions} focus={m.id === focusMark} onSeek={onSeek} />)}
      </div>
      {draft !== null ? (
        <div className="editing">
          <textarea ref={box} autoFocus value={draft} aria-label="Texto del párrafo" onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save(); }} />
          <div className="row"><button className="primary" onClick={save}>Guardar</button><button onClick={() => setDraft(null)}>Cancelar</button></div>
        </div>
      ) : (
        <p onClick={onSeek && ((e) => { const s = (e.target as HTMLElement).dataset.s; if (s) onSeek(Number(s)); })}
          onDoubleClick={onEdit && (() => { getSelection()?.removeAllRanges(); setDraft(textOf(seg.words)); })}>
          {seg.words.map((w, i) => (
            <Fragment key={i}>{i > 0 && !w.join ? ' ' : ''}<span data-s={w.start} className={i === activeWord ? 'now' : undefined}>{w.text}</span></Fragment>
          ))}
        </p>
      )}
    </div>
  );
}, (a, b) => a.seg.words.length === b.seg.words.length && a.seg === b.seg && a.activeWord === b.activeWord && a.focusMark === b.focusMark
  && a.onSeek === b.onSeek && a.onEdit === b.onEdit && same(a.marks, b.marks));
const same = (a?: Mark[], b?: Mark[]) => (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((m, i) => m === b![i]);

interface Props {
  segments: Segment[]; marks: Mark[]; partial?: Word[]; active?: { seg: number; word: number } | null; focusMark?: string | null;
  onSeek?: (t: number) => void; onEdit?: (i: number, text: string) => void; actions?: MarkActions;
}
/** Hoja tipo Cornell: horas y marcas en el margen, texto a la derecha. */
export function Notebook({ segments, marks, partial, active, focusMark = null, onSeek, onEdit, actions }: Props) {
  const by = marksBySegment({ segments, marks });
  const loose = segments.length ? [] : marks;
  return (
    <div className="sheet notebook">
      {segments.map((s, i) => (
        <Para key={s.id} seg={s} index={i} marks={by.get(i)} activeWord={active?.seg === i ? active.word : -1} focusMark={focusMark}
          onSeek={onSeek} onEdit={onEdit} actions={actions} />
      ))}
      {(!!partial?.length || !!loose.length) && (
        <div className="para">
          <div className="margin">{loose.map((m) => <MarkNote key={m.id} m={m} actions={actions} focus={m.id === focusMark} />)}</div>
          <p className="partial">{textOf(partial ?? [])}</p>
        </div>
      )}
    </div>
  );
}
