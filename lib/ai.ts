import type { ProviderId } from './types.ts';

/** La petición sale del navegador directa a OpenAI o Anthropic: la clave no pasa por nuestro servidor. */
export const PROVIDERS: Record<ProviderId, { name: string; company: string; prefix: string; keysUrl: string; models: { id: string; label: string }[] }> = {
  openai: {
    name: 'ChatGPT', company: 'OpenAI', prefix: 'sk-', keysUrl: 'https://platform.openai.com/api-keys',
    models: [{ id: 'gpt-6-luna', label: 'Económico (GPT-6 Luna)' }, { id: 'gpt-6.2-sol', label: 'Más capaz (GPT-6.2 Sol)' }],
  },
  anthropic: {
    name: 'Claude', company: 'Anthropic', prefix: 'sk-ant-', keysUrl: 'https://platform.claude.com/settings/keys',
    models: [{ id: 'claude-haiku-5-5', label: 'Económico (Claude Haiku 5.5)' }, { id: 'claude-sonnet-5-6', label: 'Más capaz (Claude Sonnet 5.6)' }],
  },
};
const MAX_OUT = 16000;

export interface AskOptions {
  provider: ProviderId; model: string; key: string; system: string; prompt: string;
  onText: (full: string) => void; signal: AbortSignal;
}

function request(o: AskOptions): [string, RequestInit] {
  const json = { 'content-type': 'application/json' };
  if (o.provider === 'openai')
    return ['https://api.openai.com/v1/responses', {
      method: 'POST', signal: o.signal, headers: { ...json, authorization: `Bearer ${o.key}` },
      body: JSON.stringify({ model: o.model, instructions: o.system, input: o.prompt, reasoning: { effort: 'low' }, max_output_tokens: MAX_OUT, stream: true, store: false }),
    }];
  return ['https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: o.signal,
    headers: { ...json, 'x-api-key': o.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: o.model, system: o.system, messages: [{ role: 'user', content: o.prompt }], output_config: { effort: 'low' }, max_tokens: MAX_OUT, stream: true }),
  }];
}

export function explain(provider: ProviderId, status: number, body: string): string {
  const { company } = PROVIDERS[provider];
  if (status === 401) return `${company} no reconoce la clave. Cópiala otra vez completa o crea una nueva.`;
  if (/insufficient_quota|credit balance|billing/i.test(body)) return `Tu cuenta de API de ${company} no tiene saldo. Se recarga aparte de la suscripción, en la misma web donde creaste la clave.`;
  if (status === 403) return `Esta clave no tiene permiso para usar el modelo. Revisa sus permisos en ${company}.`;
  if (status === 404) return 'Tu cuenta no tiene acceso a este modelo. Prueba con el otro.';
  if (status === 413 || /context|too long|too many tokens/i.test(body)) return 'La clase es demasiado larga para este modelo. Prueba con el otro.';
  if (status === 429) return 'Has hecho demasiadas peticiones seguidas. Espera un minuto y vuelve a intentarlo.';
  if (status >= 500) return `${company} tiene problemas ahora mismo. Vuelve a intentarlo en unos minutos.`;
  return `${company} ha rechazado la petición (error ${status}).`;
}

/** Interpreta un evento del flujo; devuelve el texto nuevo y si ha terminado o se ha cortado. */
export function readEvent(provider: ProviderId, e: any): { text?: string; done?: boolean; cut?: boolean; error?: string } {
  if (e.type === 'error') return { error: JSON.stringify(e) };
  if (provider === 'openai') {
    if (e.type === 'response.output_text.delta') return { text: e.delta };
    if (e.type === 'response.completed') return { done: true };
    if (e.type === 'response.incomplete') return { done: true, cut: true };
    if (e.type === 'response.failed') return { error: JSON.stringify(e.response?.error ?? '') };
  } else {
    if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') return { text: e.delta.text };
    if (e.type === 'message_delta' && e.delta?.stop_reason === 'max_tokens') return { cut: true };
    if (e.type === 'message_stop') return { done: true };
  }
  return {};
}

export async function ask(o: AskOptions): Promise<{ text: string; cut: boolean }> {
  const { company } = PROVIDERS[o.provider];
  const broken = `Se ha cortado la conexión con ${company}. Comprueba tu internet y vuelve a intentarlo.`;
  let r: Response;
  try { r = await fetch(...request(o)); } catch (e) { if (o.signal.aborted) throw e; throw new Error(broken); }
  if (!r.ok || !r.body) throw new Error(explain(o.provider, r.status, await r.text().catch(() => '')));
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '', text = '', cut = false, done = false;
  while (!done) {
    let chunk;
    try { chunk = await reader.read(); } catch (e) { if (o.signal.aborted) throw e; throw new Error(broken); }
    if (chunk.done) break;
    buf += chunk.value;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop()!;
    for (const l of lines) {
      if (!l.startsWith('data:')) continue;
      const raw = l.slice(5).trim();
      if (!raw || raw === '[DONE]') continue;
      const ev = readEvent(o.provider, JSON.parse(raw));
      if (ev.error !== undefined) throw new Error(explain(o.provider, 500, ev.error));
      if (ev.text) { text += ev.text; o.onText(text); }
      cut ||= !!ev.cut;
      done ||= !!ev.done;
    }
  }
  if (!done) throw new Error(broken);
  if (!text.trim()) throw new Error(`${company} no ha devuelto ningún texto. Vuelve a intentarlo.`);
  return { text, cut };
}

/* La clave solo se guarda en este navegador, y solo si se pide. */
const memory: Partial<Record<ProviderId, string>> = {};
export function loadKey(p: ProviderId): { key: string; saved: boolean } {
  let saved: string | null = null;
  try { saved = localStorage.getItem(`clave-${p}`); } catch { /* sin almacenamiento */ }
  return { key: saved ?? memory[p] ?? '', saved: !!saved };
}
export function storeKey(p: ProviderId, key: string, remember: boolean) {
  memory[p] = key;
  try { if (remember && key) localStorage.setItem(`clave-${p}`, key); else localStorage.removeItem(`clave-${p}`); } catch { /* sin almacenamiento */ }
}
