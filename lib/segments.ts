import type { Segment, Word } from './types.ts';

const ENDS = /[.?!…]["»”')\]]*$/;
const MAX_WORDS = 55;
const MAX_HARD = 110;
const PAUSE = 2;

/** Agrupa las palabras en párrafos: saltos del modelo, pausas largas tras una frase o párrafos demasiado largos. */
export function buildSegments(words: Word[]): Segment[] {
  const out: Segment[] = [];
  let cur: Word[] = [];
  const close = () => {
    if (cur.length) out.push({ id: `s${out.length}`, start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (const w of words) {
    if (!w.text.trim()) { if (w.text.includes('\n')) close(); continue; }
    const last = cur[cur.length - 1];
    if (last) {
      const ended = ENDS.test(last.text);
      if ((ended && (w.start - last.end > PAUSE || cur.length >= MAX_WORDS)) || cur.length >= MAX_HARD) close();
    }
    cur.push(cur.length ? w : { ...w, join: undefined });
  }
  close();
  return out;
}

export function textOf(words: Word[]): string {
  return words.map((w, i) => (i && !w.join ? ' ' : '') + w.text).join('');
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');

/** Tras editar un párrafo, conserva los tiempos de las palabras que siguen ahí y reparte el hueco entre las nuevas. */
export function realign(seg: Segment, text: string): Segment | null {
  const next = text.trim().split(/\s+/).filter(Boolean);
  if (!next.length) return null;
  const old = seg.words.map((w) => norm(w.text));
  const neu = next.map(norm);
  const n = old.length, m = neu.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i][j] = old[i] === neu[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const match: number[] = new Array(m).fill(-1);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (old[i] === neu[j]) match[j++] = i++;
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  const words: Word[] = [];
  for (let j = 0; j < m; ) {
    if (match[j] >= 0) {
      const o = seg.words[match[j]];
      words.push({ text: next[j], start: o.start, end: o.end });
      j++;
      continue;
    }
    let k = j;
    while (k < m && match[k] < 0) k++;
    const from = j ? words[j - 1].end : seg.start;
    const to = Math.max(from, k < m ? seg.words[match[k]].start : seg.end);
    const step = (to - from) / (k - j);
    for (let q = j; q < k; q++) words.push({ text: next[q], start: from + step * (q - j), end: from + step * (q - j + 1) });
    j = k;
  }
  return { ...seg, words };
}

/** Última palabra que ya ha empezado en el instante t; -1 si ninguna. */
export function wordAt(words: Word[], t: number): number {
  let lo = 0, hi = words.length - 1, r = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= t) { r = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return r;
}

export function segmentAt(segs: { start: number }[], t: number): number {
  let r = -1;
  for (let i = 0; i < segs.length && segs[i].start <= t + 0.01; i++) r = i;
  return r;
}
