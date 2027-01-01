export type Lang = 'es' | 'en';
export interface Word { text: string; start: number; end: number; join?: boolean }
export interface Segment { id: string; start: number; end: number; words: Word[] }
export type MarkKind = 'importante' | 'duda' | 'nota';
export interface Mark { id: string; t: number; kind: MarkKind; text: string }
export type TaskId = 'apuntes' | 'preguntas' | 'dudas' | 'diapositivas';
export type ProviderId = 'openai' | 'anthropic';
export interface StudyResult { text: string; by: string; at: number; cut: boolean }
export interface Doc {
  id: string;
  title: string;
  /** nombre de la asignatura, si tiene */
  subject?: string;
  lang: Lang;
  terms: string;
  source: 'micro' | 'pestana' | 'archivo';
  /** directo: texto provisional; completa: hecha sobre la grabación entera */
  pass: 'directo' | 'completa';
  /** en-curso mientras se graba o transcribe; si se cierra la página queda así y se ofrece recuperarla */
  status: 'en-curso' | 'lista';
  createdAt: number;
  updatedAt: number;
  duration: number;
  hasAudio: boolean;
  segments: Segment[];
  marks: Mark[];
  /** lo que ha generado la IA, por tipo */
  results?: Partial<Record<TaskId, StudyResult>>;
  /** versión anterior al repaso, para poder deshacerlo */
  previous?: { segments: Segment[]; pass: Doc['pass'] };
}
