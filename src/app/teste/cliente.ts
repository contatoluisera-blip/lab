'use client';

import { getConsent } from '@/lib/client/tracking';
import { STREAM_ERROR_MARK } from '@/lib/client/api';
import { TesteEstado } from '@/lib/teste';

// Chamadas e utilitários da tela do teste. A sessão vai no cookie do aparelho, sem login.

export class ErroTeste extends Error {
  constructor(message: string, public code = 'erro', public status = 0) { super(message); }
}

const SEM_REDE = 'Sem conexão com a internet. Confira sua rede e tente de novo.';

export async function chama<T = any>(rota: string, corpo?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/teste/${rota}`, corpo === undefined
      ? { cache: 'no-store', headers }
      : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(corpo) });
  } catch { throw new ErroTeste(SEM_REDE, 'rede'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ErroTeste(json.error || 'Não foi possível continuar agora. Tente de novo em instantes.', json.code, res.status);
  return json;
}

export const buscaEstado = async () => (await chama<{ data: TesteEstado }>('estado')).data;

/** Pede o prompt e devolve cada pedaço conforme a IA escreve. */
export async function escrevePrompt(corpo: unknown, aoEscrever: (texto: string) => void) {
  let res: Response;
  try {
    res = await fetch('/api/teste/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  } catch { throw new ErroTeste(SEM_REDE, 'rede'); }
  if (!res.ok || !res.body || !res.headers.get('content-type')?.includes('text/plain')) {
    const json = await res.json().catch(() => ({}));
    throw new ErroTeste(json.error || 'Não foi possível começar agora. Tente de novo.', json.code, res.status);
  }
  const leitor = res.body.getReader();
  const decoder = new TextDecoder();
  let texto = '';
  for (;;) {
    const { value, done } = await leitor.read();
    if (done) return;
    texto += decoder.decode(value, { stream: true });
    // Erro no meio da escrita: o servidor já guardou o motivo, e a tela lê pelo estado.
    if (texto.includes(STREAM_ERROR_MARK)) return;
    aoEscrever(texto);
  }
}

/** Texto do campo "prompt" dentro do JSON ainda incompleto. Vazio enquanto a IA não chegou nele. */
export function promptParcial(json: string): string {
  const inicio = json.match(/"prompt"\s*:\s*"/);
  if (!inicio) return '';
  const resto = json.slice(inicio.index! + inicio[0].length);
  const bruto = resto.match(/^(?:[^"\\]|\\u[0-9a-fA-F]{4}|\\[^u])*/)?.[0] ?? '';
  try { return JSON.parse(`"${bruto}"`); } catch { return ''; }
}

const LADO_MAX = 1600;

/** Reduz a foto ou o desenho no próprio aparelho antes de enviar. */
export async function preparaImagem(arquivo: File): Promise<string> {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const escala = Math.min(1, LADO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * escala));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * escala));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; // desenho em PNG transparente não pode virar fundo preto
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.88);
  } catch {
    throw new ErroTeste('Não consegui abrir esse arquivo. Use uma imagem em JPG ou PNG.', 'imagem');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Eventos próprios do funil, só com consentimento. Os padrão da Meta passam por `track`. */
export function marca(evento: 'TesteIniciado' | 'TesteConcluido' | 'ImagemBaixada' | 'OfertaVista', dados: Record<string, unknown> = {}) {
  if (getConsent() !== 'granted') return;
  try {
    window.fbq?.('trackCustom', evento, dados);
    window.gtag?.('event', evento, dados);
  } catch { /* medição nunca atrapalha o teste */ }
}
