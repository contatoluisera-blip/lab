// ─────────────────────────────────────────────────────────────
// Chat com IA: catálogo dos modelos de texto da KIE AI, opções e preço (fonte única).
// A tela e o servidor leem daqui: o teto mostrado antes de enviar é o máximo cobrado.
//
// Campos e valores aceitos conferidos em docs.kie.ai em 12/12/2026:
// - GPT (endpoint Responses, /codex/v1/responses): model, stream, input, reasoning.effort
//   (low | medium | high | xhigh | max), tools [web_search] — busca e funções não andam juntas.
// - Gemini 4 (endpoint compatível com OpenAI, /<modelo>-openai/v1/chat/completions): messages, stream,
//   tools [googleSearch], include_thoughts, reasoning_effort (low | medium | high | xhigh).
//   temperature, topP e topK não têm efeito no Gemini 4: não são enviados.
// Preços por milhão de tokens nas páginas kie.ai/<modelo> (12/12/2026). O raciocínio conta como saída.
//
// Cobrança: antes de enviar, reserva o teto (`chatReserve`); quando a resposta termina, cobra só o
// uso real medido pela KIE (`chatCostUsd`) e devolve a diferença. Mesma regra de preço da plataforma
// (`creditsForUsd`: cada crédito cobre no máximo R$ 0,067 de custo), com piso de 1 crédito por resposta.
// ─────────────────────────────────────────────────────────────

import { creditsForUsd } from './generation';

export type ChatApi = 'responses' | 'gemini';
export type ChatEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ChatModel {
  id: string;
  /** Nome do modelo na KIE. */
  kieModel: string;
  api: ChatApi;
  name: string;
  family: 'OpenAI' | 'Google';
  tagline: string;
  /** US$ por milhão de tokens. */
  price: { input: number; cachedInput: number; output: number };
  /** Esforços de raciocínio que a KIE aceita neste modelo. */
  efforts: ChatEffort[];
  defaultEffort: ChatEffort;
  highlight?: string;
  /** Tokens de entrada que a KIE soma por conta própria em cada pedido (instruções internas do endpoint). */
  hiddenInput?: number;
}

export const CHAT_MODELS: ChatModel[] = [
  {
    id: 'gpt-6-3-astra', kieModel: 'gpt-6-3-astra', api: 'responses', family: 'OpenAI', highlight: 'Mais capaz',
    name: 'GPT 6.3 Astra',
    tagline: 'O GPT mais novo e mais capaz: raciocínio profundo para estratégia, roteiro e análise.',
    price: { input: 2.4, cachedInput: 0.12, output: 12 },
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium',
    // Medido em 12/12/2026: ~5.090 tokens de entrada num "diga oi" (a KIE cobra pelo uso informado).
    hiddenInput: 5_100,
  },
  {
    id: 'gpt-6-2-astra', kieModel: 'gpt-6-2-astra', api: 'responses', family: 'OpenAI',
    name: 'GPT 6.2 Astra',
    tagline: 'A versão anterior do Astra, com o mesmo preço. Boa para comparar respostas.',
    price: { input: 2.4, cachedInput: 0.12, output: 12 },
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium',
  },
  {
    id: 'gpt-6-2-sol', kieModel: 'gpt-6-2-sol', api: 'responses', family: 'OpenAI', highlight: 'Melhor custo',
    name: 'GPT 6.2 Sol',
    tagline: 'Rápido e barato: legendas, ideias, revisão de texto e dúvidas do dia a dia.',
    price: { input: 0.6, cachedInput: 0.03, output: 3 },
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium',
  },
  {
    id: 'gemini-4-neon', kieModel: 'gemini-4-neon', api: 'gemini', family: 'Google',
    name: 'Gemini 4 Neon',
    tagline: 'O Gemini mais forte: pesquisa, análise e textos longos, com busca no Google.',
    price: { input: 1.2, cachedInput: 0.06, output: 6 },
    efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium',
  },
  {
    id: 'gemini-4-carbon', kieModel: 'gemini-4-carbon', api: 'gemini', family: 'Google',
    name: 'Gemini 4 Carbon',
    tagline: 'Equilíbrio entre qualidade e custo para o trabalho do dia a dia.',
    // A página da KIE avisa que o cache de entrada volta a US$ 0,20 por milhão desde 01/12/2026.
    price: { input: 0.8, cachedInput: 0.2, output: 4 },
    efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium',
  },
  {
    id: 'gemini-4-hydrogen', kieModel: 'gemini-4-hydrogen', api: 'gemini', family: 'Google', highlight: 'Mais barato',
    name: 'Gemini 4 Hydrogen',
    tagline: 'O Gemini mais leve e barato: respostas rápidas e conversas longas.',
    price: { input: 0.6, cachedInput: 0.03, output: 3 },
    efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium',
  },
];

export const DEFAULT_CHAT_MODEL = 'gpt-6-2-sol';

export const EFFORT_LABEL: Record<ChatEffort, { label: string; hint: string }> = {
  low: { label: 'Rápido', hint: 'Responde direto, pensa pouco' },
  medium: { label: 'Equilibrado', hint: 'O padrão' },
  high: { label: 'Profundo', hint: 'Pensa mais antes de responder' },
  xhigh: { label: 'Muito profundo', hint: 'Para problemas difíceis' },
  max: { label: 'Máximo', hint: 'O mais lento e mais caro' },
};

export const chatModelById = (id: string) => CHAT_MODELS.find(m => m.id === id);

/** Tamanho máximo de cada mensagem enviada. */
export const CHAT_MESSAGE_MAX = 12_000;
/** Quanto do histórico vai junto (em caracteres, das mensagens mais recentes): segura o custo de conversas longas. */
export const CHAT_CONTEXT_CHARS = 48_000;
/** Mensagens por conversa (depois disso, a pessoa começa outra). */
export const CHAT_THREAD_MAX_MESSAGES = 200;

/** Tokens de saída (texto + raciocínio) que o teto da reserva cobre em cada esforço. */
const OUTPUT_BUDGET: Record<ChatEffort, number> = { low: 3_000, medium: 6_000, high: 12_000, xhigh: 20_000, max: 32_000 };
/** A busca na web soma os trechos encontrados à entrada. */
const WEB_SEARCH_INPUT = 8_000;
/** Instruções fixas do assistente, em tokens. */
const SYSTEM_TOKENS = 400;

/** Estimativa de tokens de um texto em português (~3,5 caracteres por token, arredonda para cima). */
export const estimateTokens = (chars: number) => Math.ceil(chars / 3.5);

export interface ChatUsage {
  inputTokens: number;
  cachedTokens?: number;
  outputTokens: number;
}

/** Custo real em dólar de uma resposta, pelo uso medido. */
export function chatCostUsd(model: ChatModel, u: ChatUsage) {
  const cached = Math.min(u.cachedTokens || 0, u.inputTokens);
  return ((u.inputTokens - cached) * model.price.input + cached * model.price.cachedInput + u.outputTokens * model.price.output) / 1_000_000;
}

/** Créditos de uma resposta: mesma regra da plataforma, piso de 1. */
export const chatCredits = (usd: number) => creditsForUsd(usd, 1);

/**
 * Teto cobrado de uma mensagem: entrada estimada (instruções + histórico + mensagem [+ busca]) e a saída
 * máxima prevista para o esforço. A cobrança final é o uso real, nunca acima disto.
 */
export function chatReserve(model: ChatModel, effort: ChatEffort, contextChars: number, webSearch: boolean) {
  const input = SYSTEM_TOKENS + (model.hiddenInput || 0) + estimateTokens(contextChars) + (webSearch ? WEB_SEARCH_INPUT : 0);
  const usd = chatCostUsd(model, { inputTokens: input, outputTokens: OUTPUT_BUDGET[effort] });
  return { usd, credits: chatCredits(usd) };
}

/** Custo típico de uma pergunta curta (para a tela): ~1.500 tokens de entrada e a saída média do esforço. */
export function chatTypical(model: ChatModel, effort: ChatEffort) {
  const output = { low: 800, medium: 1_800, high: 4_000, xhigh: 7_000, max: 12_000 }[effort];
  return chatCredits(chatCostUsd(model, { inputTokens: 1_500 + (model.hiddenInput || 0), outputTokens: output }));
}

/** Instruções do assistente (vão em toda mensagem). */
export const CHAT_SYSTEM_PROMPT = [
  'Você é o assistente de IA da Creator Lab, plataforma brasileira para criadores de conteúdo, videomakers e agências.',
  'Responda sempre em português do Brasil, salvo se a pessoa escrever em outro idioma ou pedir outro.',
  'Seja direto e prático: comece pela resposta, depois os detalhes. Use listas e títulos curtos quando ajudarem a ler.',
  'Você ajuda com roteiros, ganchos, legendas, estratégia de conteúdo, precificação, propostas, edição, fotografia,',
  'prompts para gerar imagem e vídeo com IA, e qualquer outra dúvida.',
  'Quando não souber ou a informação puder estar desatualizada, diga isso em vez de inventar.',
].join(' ');

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  modelId?: string;
  effort?: ChatEffort;
  webSearch?: boolean;
  /** Créditos cobrados por esta resposta (escala nova). */
  credits?: number;
  /** Resposta cortada por erro do provedor. */
  error?: string;
}

export interface ChatThread {
  id: string;
  title: string;
  modelId: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}
