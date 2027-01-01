'use client';
import type { ReactNode } from 'react';

const secs = (t: string) => t.split(':').reduce((a, b) => a * 60 + Number(b), 0);

/** Muestra el Markdown sencillo que pedimos al modelo. Nunca inserta HTML: todo pasa como texto. */
export function Result({ text, duration, onSeek }: { text: string; duration: number; onSeek?: (t: number) => void }) {
  const inline = (s: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*|\[\d{1,3}:\d{2}(?::\d{2})?\])/g).map((p, i) => {
      if (/^\*\*.+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>;
      const t = /^\[([\d:]+)\]$/.exec(p);
      if (!t) return p;
      // Una hora que no existe en la clase es un error del modelo: se deja como texto, sin enlace.
      return onSeek && secs(t[1]) <= duration ? <button key={i} className="jump" onClick={() => onSeek(secs(t[1]))} aria-label={`Escuchar desde ${t[1]}`}>{t[1]}</button> : p;
    });
  const out: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => { if (list.length) out.push(<ul key={`l${out.length}`}>{list}</ul>); list = []; };
  text.split('\n').forEach((line, i) => {
    const l = line.trim();
    const item = /^[-*•]\s+(.*)/.exec(l);
    if (item) { list.push(<li key={i} className={/^\s{2,}/.test(line) ? 'sub' : undefined}>{inline(item[1])}</li>); return; }
    if (!l) return;
    flush();
    const h = /^(#{1,6})\s+(.*)/.exec(l);
    const answer = /^(?:\*\*)?Respuesta:(?:\*\*)?\s*(.*)/i.exec(l);
    if (h) out.push(h[1].length <= 2 ? <h3 key={i}>{inline(h[2])}</h3> : <h4 key={i}>{inline(h[2])}</h4>);
    else if (answer) out.push(<details key={i}><summary>Ver respuesta</summary><p>{inline(answer[1])}</p></details>);
    else if (!/^(-{3,}|\*{3,})$/.test(l)) out.push(<p key={i}>{inline(l)}</p>);
  });
  flush();
  return <div className="result">{out}</div>;
}
