import type { Doc, Mark } from './types.ts';
import { segmentAt, textOf } from './segments.ts';

export const KIND_LABEL = { importante: 'Importante', duda: 'Duda', nota: 'Nota' } as const;

export function clock(t: number): string {
  const s = Math.max(0, Math.floor(t));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const markLine = (m: Mark) => `${KIND_LABEL[m.kind]} (${clock(m.t)})${m.text ? `: ${m.text}` : ''}`;

export function marksBySegment(doc: Pick<Doc, 'segments' | 'marks'>): Map<number, Mark[]> {
  const map = new Map<number, Mark[]>();
  for (const m of [...doc.marks].sort((a, b) => a.t - b.t)) {
    const i = Math.max(0, segmentAt(doc.segments, m.t));
    map.set(i, [...(map.get(i) ?? []), m]);
  }
  return map;
}

export const toPlain = (doc: Doc) => doc.segments.map((s) => textOf(s.words)).join('\n\n') + '\n';

export const toTimed = (doc: Doc) => doc.segments.map((s) => `[${clock(s.start)}] ${textOf(s.words)}`).join('\n');

export function toMarkdown(doc: Doc): string {
  const marks = marksBySegment(doc);
  const date = new Date(doc.createdAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
  const out = [`# ${doc.title}`, `${doc.subject ? `${doc.subject}. ` : ''}${date}. Duración: ${clock(doc.duration)}.`];
  if (!doc.segments.length) for (const m of doc.marks) out.push(`> ${markLine(m)}`);
  doc.segments.forEach((s, i) => {
    out.push(`**${clock(s.start)}** ${textOf(s.words)}`);
    for (const m of marks.get(i) ?? []) out.push(`> ${markLine(m)}`);
  });
  return out.join('\n\n') + '\n';
}

const srtTime = (t: number) => {
  const ms = Math.round(t * 1000);
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

export function toSrt(doc: Doc): string {
  const cues: { start: number; end: number; text: string }[] = [];
  for (const s of doc.segments) {
    let from = 0;
    for (let i = 0; i < s.words.length; i++) {
      const part = s.words.slice(from, i + 1);
      const text = textOf(part);
      if (i === s.words.length - 1 || text.length >= 70 || (text.length > 30 && /[.?!,;:…]$/.test(text))) {
        cues.push({ start: part[0].start, end: Math.max(part[part.length - 1].end, part[0].start + 0.3), text });
        from = i + 1;
      }
    }
  }
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}

export const fileName = (title: string) => title.replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80) || 'transcripcion';

export function download(name: string, data: Blob | string) {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type: 'text/plain;charset=utf-8' }) : data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
