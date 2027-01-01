import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Resampler } from '../lib/resample.ts';
import { buildSegments, realign, segmentAt, textOf, wordAt } from '../lib/segments.ts';
import { toMarkdown, toSrt } from '../lib/export.ts';
import type { Doc } from '../lib/types.ts';

const tone = (f: number, rate: number, s: number) => Float32Array.from({ length: rate * s }, (_, i) => Math.sin((2 * Math.PI * f * i) / rate));
function resample(x: Float32Array, rate: number, block: number) {
  const r = new Resampler(rate), out: number[] = [];
  for (let i = 0; i < x.length; i += block) out.push(...r.push(x.slice(i, i + block)));
  out.push(...r.flush());
  return out;
}
for (const rate of [48000, 44100, 22050, 8000]) {
  test(`remuestreo ${rate} Hz: conserva tono, tiempo y duración`, () => {
    const y = resample(tone(440, rate, 1), rate, 1000);
    assert.ok(Math.abs(y.length - 16000) <= 2, String(y.length));
    for (let i = 500; i < 15500; i++) assert.ok(Math.abs(y[i] - Math.sin((2 * Math.PI * 440 * i) / 16000)) < 0.01);
  });
}
test('remuestreo: filtra lo que no cabe en 16 kHz y no depende del tamaño de bloque', () => {
  const y = resample(tone(11000, 48000, 1), 48000, 4096).slice(500, 15500);
  assert.ok(Math.max(...y.map(Math.abs)) < 0.01);
  const x = tone(300, 44100, 1);
  assert.deepEqual(resample(x, 44100, 128), resample(x, 44100, 5000));
});
const W = (t: string, s: number, e = s + 0.3) => ({ text: t, start: s, end: e });
test('párrafos: saltos, pausas y palabras unidas', () => {
  const s = buildSegments([W('Hola', 0), { ...W(',', 0.3), join: true }, W('clase.', 0.6), W('Hoy', 5), { text: '\n\n', start: 6, end: 6, join: true }, W('vemos', 6)]);
  assert.deepEqual(s.map((x) => textOf(x.words)), ['Hola, clase.', 'Hoy', 'vemos']);
});
test('editar conserva los tiempos de lo que no cambia', () => {
  const [s] = buildSegments([W('La', 0), W('mitocondría', 1), W('es', 2), W('importante', 3)]);
  const r = realign(s, 'La mitocondria de la célula es importante.')!;
  assert.deepEqual(r.words.map((w) => w.text), ['La', 'mitocondria', 'de', 'la', 'célula', 'es', 'importante.']);
  assert.equal(r.words[1].start, 1);
  assert.equal(r.words[5].start, 2);
  for (let i = 1; i < r.words.length; i++) assert.ok(r.words[i].start >= r.words[i - 1].start);
  assert.equal(realign(s, '  '), null);
});
test('sincronía y exportación', () => {
  const segments = buildSegments([W('Uno.', 0), W('Dos.', 65)]);
  assert.equal(segmentAt(segments, 64), 0);
  assert.equal(wordAt(segments[1].words, 65.1), 0);
  const d = { title: 'T', createdAt: 0, duration: 70, segments, marks: [{ id: 'a', t: 66, kind: 'duda', text: 'Mirar' }] } as unknown as Doc;
  assert.match(toMarkdown(d), /\*\*1:05\*\* Dos\.\n\n> Duda \(1:06\): Mirar/);
  assert.match(toSrt(d), /2\n00:01:05,000 --> 00:01:05,300\nDos\./);
});
