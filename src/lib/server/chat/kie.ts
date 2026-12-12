// ─────────────────────────────────────────────────────────────
// Chamada de chat na KIE AI, em streaming, nos dois formatos que ela oferece:
// - GPT: endpoint Responses (/codex/v1/responses), eventos response.output_text.delta e response.completed;
// - Gemini 4: endpoint compatível com OpenAI (/<modelo>-openai/v1/chat/completions), chunks com choices[].delta
//   e, no último, usage e credits_consumed.
// A KIE às vezes responde erro com HTTP 200 e corpo {code, msg}: o corpo é sempre conferido.
// ─────────────────────────────────────────────────────────────

import { HttpError } from '../auth';
import type { ChatEffort, ChatModel, ChatUsage } from '@/lib/chat';

const KIE_BASE = 'https://api.kie.ai';

export interface ChatTurn { role: 'user' | 'assistant'; content: string }

export interface ChatStreamResult extends ChatUsage {
  text: string;
  /** Créditos da KIE debitados, quando ela informa (Gemini). */
  kieCredits?: number;
}

function kieError(status: number, msg: string): HttpError {
  if (status === 401) return new HttpError(502, 'provider_auth', 'A chave da IA foi recusada. Avise o suporte.');
  if (status === 402) return new HttpError(502, 'provider_quota', 'O provedor de IA está sem saldo agora. Avise o suporte.');
  if (status === 429) return new HttpError(429, 'rate_limit', 'Muita gente usando agora. Espere alguns segundos e tente de novo.');
  if (status === 400 || status === 422) return new HttpError(400, 'provider_rejected', `A IA recusou o pedido${msg ? `: ${msg.slice(0, 160)}` : ''}.`);
  return new HttpError(502, 'provider_error', 'A IA não respondeu agora. Seus créditos foram devolvidos; tente de novo.');
}

function bodyFor(model: ChatModel, system: string, turns: ChatTurn[], effort: ChatEffort, webSearch: boolean) {
  if (model.api === 'responses') {
    return {
      url: `${KIE_BASE}/codex/v1/responses`,
      body: {
        model: model.kieModel,
        stream: true,
        input: [
          { role: 'developer', content: [{ type: 'input_text', text: system }] },
          ...turns.map(t => ({
            role: t.role,
            content: [{ type: t.role === 'assistant' ? 'output_text' : 'input_text', text: t.content }],
          })),
        ],
        reasoning: { effort },
        ...(webSearch ? { tools: [{ type: 'web_search' }] } : {}),
      },
    };
  }
  return {
    url: `${KIE_BASE}/${model.kieModel}-openai/v1/chat/completions`,
    body: {
      messages: [
        { role: 'system', content: [{ type: 'text', text: system }] },
        ...turns.map(t => ({ role: t.role, content: [{ type: 'text', text: t.content }] })),
      ],
      stream: true,
      tools: webSearch ? [{ type: 'function', function: { name: 'googleSearch' } }] : [],
      include_thoughts: false,
      reasoning_effort: effort === 'max' ? 'xhigh' : effort,
    },
  };
}

/** Lê eventos SSE ("event:" opcional + "data:") de um corpo em streaming. */
async function* sseEvents(res: Response): AsyncGenerator<{ event?: string; data: string }> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.search(/\r?\n\r?\n/)) >= 0) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx).replace(/^\r?\n\r?\n/, '');
      let event: string | undefined;
      const data: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) yield { event, data: data.join('\n') };
    }
  }
  if (buf.trim().startsWith('data:')) yield { data: buf.trim().slice(5).trim() };
}

/**
 * Envia a conversa e repassa o texto a `onDelta` conforme chega. Devolve o texto completo e o uso medido.
 * Lança HttpError com mensagem em português se a KIE recusar ou cair.
 */
export async function streamKieChat(opts: {
  apiKey: string;
  model: ChatModel;
  system: string;
  turns: ChatTurn[];
  effort: ChatEffort;
  webSearch: boolean;
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}): Promise<ChatStreamResult> {
  const { url, body } = bodyFor(opts.model, opts.system, opts.turns, opts.effort, opts.webSearch);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal: opts.signal,
    });
  } catch {
    throw new HttpError(502, 'network', 'Não foi possível falar com a IA agora. Seus créditos foram devolvidos; tente de novo.');
  }

  const type = res.headers.get('content-type') || '';
  if (!res.ok || type.includes('application/json')) {
    // Erro com HTTP de erro, ou HTTP 200 com {code, msg} / {error: {message}}.
    const raw = await res.text().catch(() => '');
    let json: any = null;
    try { json = JSON.parse(raw); } catch { /* corpo não JSON */ }
    const code = Number(json?.code) || res.status;
    const msg = json?.msg || json?.error?.message || '';
    console.error('[chat] KIE recusou', { model: opts.model.kieModel, status: res.status, code, msg: String(msg).slice(0, 300) });
    throw kieError(code === 200 ? 502 : code, msg);
  }

  let text = '';
  const out: ChatStreamResult = { text: '', inputTokens: 0, outputTokens: 0 };
  for await (const ev of sseEvents(res)) {
    if (ev.data === '[DONE]') break;
    let data: any;
    try { data = JSON.parse(ev.data); } catch { continue; }
    if (data?.code && data.code !== 200 && data.msg) throw kieError(Number(data.code), data.msg);

    if (opts.model.api === 'responses') {
      const type = data?.type || ev.event;
      if (type === 'response.output_text.delta' && typeof data.delta === 'string') {
        text += data.delta;
        opts.onDelta(data.delta);
      } else if (type === 'response.completed' || type === 'response.incomplete') {
        const u = data?.response?.usage || {};
        out.inputTokens = Number(u.input_tokens) || 0;
        out.cachedTokens = Number(u.input_tokens_details?.cached_tokens) || 0;
        out.outputTokens = Number(u.output_tokens) || 0;
      } else if (type === 'response.failed' || type === 'error') {
        const msg = data?.response?.error?.message || data?.error?.message || data?.message || '';
        console.error('[chat] resposta falhou', { model: opts.model.kieModel, msg: String(msg).slice(0, 300) });
        throw kieError(502, msg);
      }
    } else {
      const delta = data?.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta) {
        text += delta;
        opts.onDelta(delta);
      }
      if (data?.usage) {
        out.inputTokens = Number(data.usage.prompt_tokens) || out.inputTokens;
        out.cachedTokens = Number(data.usage.prompt_tokens_details?.cached_tokens) || out.cachedTokens;
        out.outputTokens = Number(data.usage.completion_tokens) || out.outputTokens;
      }
      if (data?.credits_consumed !== undefined) out.kieCredits = Number(data.credits_consumed) || 0;
    }
  }
  out.text = text;
  return out;
}
