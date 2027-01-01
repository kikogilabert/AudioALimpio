'use client';
import { useEffect, useRef, useState } from 'react';
import { ask, loadKey, PROVIDERS, storeKey } from '@/lib/ai';
import { download, fileName, toPlain } from '@/lib/export';
import { fullPrompt, material, RULES, taskOf, TASKS } from '@/lib/study';
import type { Doc, ProviderId, TaskId } from '@/lib/types';
import { Result } from './Result';

interface Props { doc: Doc; change: (f: (d: Doc) => Doc) => void; onSeek?: (t: number) => void; say: (t: string) => void }

export function Study({ doc, change, onSeek, say }: Props) {
  const [task, setTask] = useState<TaskId>('apuntes');
  const [provider, setProvider] = useState<ProviderId>('openai');
  const [model, setModel] = useState(0);
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(false);
  const [live, setLive] = useState<{ task: TaskId; text: string } | null>(null);
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);
  const p = PROVIDERS[provider];
  const name = fileName(doc.title);
  const noDoubts = task === 'dudas' && !doc.marks.some((m) => m.kind === 'duda');

  const pick = (id: ProviderId) => {
    const k = loadKey(id);
    setProvider(id); setKey(k.key); setRemember(k.saved); setError('');
    try { localStorage.setItem('proveedor', id); } catch { /* sin almacenamiento */ }
  };
  useEffect(() => {
    let last: string | null = null;
    try { last = localStorage.getItem('proveedor'); } catch { /* sin almacenamiento */ }
    pick(last === 'anthropic' ? 'anthropic' : 'openai');
    return () => abort.current?.abort();
  }, []);

  const copy = async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); say(done); setError(''); }
    catch { setError('El navegador no ha dejado copiar. Usa el botón de descargar.'); }
  };
  const generate = async () => {
    const k = key.trim();
    setError('');
    if (!k) return setError(`Pega tu clave de API de ${p.company}.`);
    if (provider === 'openai' && k.startsWith('sk-ant-')) return setError('Esta clave es de Anthropic. Elige Claude.');
    if (!k.startsWith(p.prefix)) return setError(`Las claves de ${p.company} empiezan por ${p.prefix}. Revisa que la has copiado entera.`);
    storeKey(provider, k, remember);
    const ctl = (abort.current = new AbortController());
    const m = p.models[model];
    setLive({ task, text: '' });
    try {
      const r = await ask({ provider, model: m.id, key: k, system: RULES, prompt: `${taskOf(task).ask}\n\n${material(doc)}`, signal: ctl.signal, onText: (text) => setLive({ task, text }) });
      change((d) => ({ ...d, results: { ...d.results, [task]: { text: r.text, cut: r.cut, by: m.label.replace(/^.*\((.*)\)$/, '$1'), at: Date.now() } } }));
    } catch (e) {
      if (!ctl.signal.aborted) setError((e as Error).message);
    } finally {
      setLive(null);
    }
  };

  const saved = doc.results?.[task];
  const shown = live?.task === task ? live.text : saved?.text;
  return (
    <section className="sheet study" aria-labelledby="study-title">
      <h2 id="study-title">Aprovecha la clase</h2>
      <fieldset className="tasks">
        <legend className="sr">Qué quieres obtener</legend>
        {TASKS.map((t) => (
          <label key={t.id}><input type="radio" name="task" checked={task === t.id} onChange={() => { setTask(t.id); setError(''); }} /><span>{t.label}</span></label>
        ))}
      </fieldset>
      <p>{taskOf(task).hint}{noDoubts && ' En esta clase no has marcado ninguna: usa el botón Duda de la barra inferior.'}</p>

      <div className="ways">
        <div className="way">
          <h3>Copiar para tu IA</h3>
          <p>Gratis y sin clave. Copia la clase con las instrucciones y pégala en ChatGPT, Claude o la que uses.</p>
          <div className="row">
            <button className="primary" disabled={noDoubts} onClick={() => copy(fullPrompt(doc, task), 'Copiado. Pégalo en tu IA')}>Copiar</button>
            <button disabled={noDoubts} onClick={() => download(`${name} para IA.txt`, fullPrompt(doc, task))}>Descargar archivo</button>
            <button className="link" onClick={() => download(`${name}.txt`, toPlain(doc))}>Solo la transcripción</button>
          </div>
        </div>
        <form className="way" onSubmit={(e) => { e.preventDefault(); if (!live) void generate(); }}>
          <h3>Con tu clave de API</h3>
          <div className="row">
            <div className="segmented" role="group" aria-label="Proveedor">
              {(Object.keys(PROVIDERS) as ProviderId[]).map((id) => (
                <label key={id}><input type="radio" name="provider" checked={provider === id} disabled={!!live} onChange={() => pick(id)} /><span>{PROVIDERS[id].name}</span></label>
              ))}
            </div>
            <select aria-label="Modelo" value={model} disabled={!!live} onChange={(e) => setModel(Number(e.target.value))}>
              {p.models.map((m, i) => <option key={m.id} value={i}>{m.label}</option>)}
            </select>
          </div>
          <label className="field">
            <span>Clave de {p.company}</span>
            <input className="key" type="password" autoComplete="off" spellCheck={false} value={key} placeholder={`${p.prefix}...`} disabled={!!live} onChange={(e) => setKey(e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={remember} disabled={!!live} onChange={(e) => { setRemember(e.target.checked); if (!e.target.checked) storeKey(provider, key.trim(), false); }} />
            Recordar la clave en este navegador. No lo marques en un ordenador compartido.
          </label>
          <div className="row">
            {live ? <button type="button" onClick={() => abort.current?.abort()}>Detener</button> : <button className="primary" disabled={noDoubts}>Generar</button>}
            <a href={p.keysUrl} target="_blank" rel="noreferrer">Conseguir una clave</a>
          </div>
          <p className="hint">La suscripción a {p.name} no incluye el uso de la API: se paga aparte, según lo que uses. El texto se envía a {p.company}; el audio no.</p>
        </form>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}

      {(live?.task === task || saved) && (
        <div className="answer" aria-busy={!!live}>
          {shown ? <Result text={shown} duration={doc.duration} onSeek={onSeek} /> : <p className="hint" role="status">Leyendo la clase. Puede tardar un poco en empezar.</p>}
          {!live && saved && (
            <>
              {saved.cut && <p className="alert">La respuesta se ha cortado por ser demasiado larga.</p>}
              <div className="row">
                <button onClick={() => copy(saved.text, 'Texto copiado')}>Copiar</button>
                <button onClick={() => download(`${name}, ${taskOf(task).label.toLowerCase()}.md`, `# ${doc.title}\n\n${saved.text}\n`)}>Descargar (.md)</button>
                <button className="link" onClick={() => change((d) => ({ ...d, results: { ...d.results, [task]: undefined } }))}>Borrar</button>
                <span className="hint">Generado con {saved.by}. Puede contener errores: compruébalo con el audio.</span>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
