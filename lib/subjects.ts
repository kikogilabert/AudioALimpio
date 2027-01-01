import type { Doc, Lang } from './types.ts';

/** Lo que recuerda cada asignatura. El nombre hace de identificador y cada transcripción guarda el suyo,
 *  así que aunque se pierda esta lista las clases siguen agrupadas. */
export interface SubjectPrefs { lang: Lang; terms: string }
export type Subjects = Record<string, SubjectPrefs>;
const KEY = 'asignaturas';

export function loadSubjects(): Subjects {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}
export function saveSubjects(s: Subjects) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* sin almacenamiento */ }
}

const same = (a: string, b: string) => a.localeCompare(b, 'es', { sensitivity: 'base' }) === 0;

export function subjectNames(subjects: Subjects, docs: Pick<Doc, 'subject'>[]): string[] {
  const names = new Set([...Object.keys(subjects), ...docs.flatMap((d) => (d.subject ? [d.subject] : []))]);
  return [...names].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
}

/** Limpia un nombre nuevo; devuelve el motivo si no sirve. `current` es el que se está renombrando. */
export function checkName(raw: string, names: string[], current?: string): { name: string } | { error: string } {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) return { error: 'Escribe un nombre para la asignatura.' };
  const taken = names.find((n) => n !== current && same(n, name));
  if (taken) return { error: `Ya tienes una asignatura llamada «${taken}».` };
  return { name };
}
