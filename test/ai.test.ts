import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ask, explain } from '../lib/ai.ts';
import { fullPrompt } from '../lib/study.ts';
import type { Doc } from '../lib/types.ts';

const run = (provider: 'openai' | 'anthropic', events: object[], status = 200) => {
  const bytes = new TextEncoder().encode(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  let sent: any;
  globalThis.fetch = (async (url: string, init: any) => {
    sent = { url, headers: init.headers, body: JSON.parse(init.body) };
    // trozos de 7 bytes: parte líneas y tildes por la mitad
    return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); } }), { status });
  }) as any;
  return ask({ provider, model: 'm', key: 'k', system: 's', prompt: 'p', onText() {}, signal: new AbortController().signal }).then((r) => ({ r, sent }));
};
test('OpenAI: lee el flujo y no guarda la petición', async () => {
  const { r, sent } = await run('openai', [{ type: 'response.created' }, { type: 'response.output_text.delta', delta: 'Álge' }, { type: 'response.output_text.delta', delta: 'bra' }, { type: 'response.completed' }]);
  assert.deepEqual(r, { text: 'Álgebra', cut: false });
  assert.equal(sent.body.store, false);
});
test('Claude: lee el flujo, ignora el razonamiento y avisa si se corta', async () => {
  const { r } = await run('anthropic', [{ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'x' } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Ñu' } }, { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' }]);
  assert.deepEqual(r, { text: 'Ñu', cut: true });
});
test('un flujo a medias es un error, no un resultado', () => assert.rejects(run('openai', [{ type: 'response.output_text.delta', delta: 'a' }]), /cortado/));
test('errores comprensibles', () => {
  assert.match(explain('openai', 429, '{"error":{"code":"insufficient_quota"}}'), /saldo/);
  assert.match(explain('anthropic', 400, 'Your credit balance is too low'), /saldo/);
  assert.match(explain('openai', 429, 'rate_limit_exceeded'), /Espera/);
});
test('el texto para copiar lleva instrucciones, horas y marcas', () => {
  const doc = { title: 'Tema 1', terms: '', duration: 70, segments: [{ id: 's0', start: 65, end: 66, words: [{ text: 'Hola.', start: 65, end: 66 }] }], marks: [{ id: 'a', t: 66, kind: 'duda', text: 'Mirar' }] } as unknown as Doc;
  const t = fullPrompt(doc, 'dudas');
  assert.match(t, /\[1:05\] Hola\./);
  assert.match(t, /\[1:06\] Duda: Mirar/);
});
