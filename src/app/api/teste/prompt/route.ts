import Anthropic from '@anthropic-ai/sdk';
import { adminStorage } from '@/lib/firebase/admin';
import { HttpError } from '@/lib/server/auth';
import { describeProviderError, errorResponse } from '@/lib/server/tool';
import { AI_MODELS, anthropicClient } from '@/lib/server/ai';
import { textStreamResponse } from '@/lib/server/stream';
import { PROMPT_STANDARD } from '@/lib/server/prompts/standard';
import { moderatePrompt } from '@/lib/server/generation/moderation';
import { enviaImagem } from '@/lib/server/teste/imagem';
import { exigeAtivo, exigeSessao, mudaStatus, reservaPrompt, arquivosAte } from '@/lib/server/teste/sessao';
import { TESTE_DESCRICAO_MAX, TESTE_FORMATOS, TESTE_MODELO } from '@/lib/teste';

export const dynamic = 'force-dynamic';

/** ~3 MB por imagem em base64; a tela já reduz para no máximo 1600px. */
const MAX_IMAGEM = 4_000_000;

/** Mesmo formato do Gerador de Prompts do app: o padrão de direção pede estas chaves. */
const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['leituraImagem', 'ficha', 'prompt', 'negativePrompt', 'decisoes', 'perguntas', 'seFalhar'],
  properties: {
    leituraImagem: { type: 'string' },
    ficha: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['item', 'valor'], properties: { item: { type: 'string' }, valor: { type: 'string' } } },
    },
    prompt: { type: 'string' },
    negativePrompt: { type: 'string' },
    decisoes: { type: 'array', items: { type: 'string' } },
    perguntas: { type: 'array', items: { type: 'string' } },
    seFalhar: { type: 'string' },
  },
} as const;

/**
 * Teste grátis: transforma a ideia (ou o desenho) em prompt, mostrando a escrita na tela,
 * e já põe a imagem na fila ao terminar. Um uso por pessoa; falha técnica não conta.
 */
export async function POST(req: Request) {
  try {
    exigeAtivo();
    const { id } = await exigeSessao();
    const body = await req.json().catch(() => ({}));

    const modo = body.modo === 'desenho' ? 'desenho' as const : 'ideia' as const;
    const formato = TESTE_FORMATOS.find(f => f.id === body.formato);
    const descricao = typeof body.descricao === 'string' ? body.descricao.trim().slice(0, TESTE_DESCRICAO_MAX) : '';
    if (!formato) throw new HttpError(400, 'formato', 'Escolha o formato da imagem.');
    if (descricao.length < 8) throw new HttpError(400, 'descricao', 'Conte sua ideia com um pouco mais de detalhe.');
    const moderacao = moderatePrompt(descricao);
    if (!moderacao.ok) throw new HttpError(422, 'bloqueado', moderacao.reason);

    let imagem: { tipo: 'image/jpeg' | 'image/png'; dados: string } | null = null;
    if (modo === 'desenho') {
      const m = typeof body.imagem === 'string' ? body.imagem.match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/) : null;
      if (!m) throw new HttpError(400, 'imagem', 'Envie o desenho ou a foto em JPG ou PNG.');
      if (m[2].length > MAX_IMAGEM) throw new HttpError(400, 'imagem', 'Imagem grande demais. Use uma de até 3 MB.');
      if (body.direitos !== true) throw new HttpError(400, 'direitos', 'Confirme que você pode usar essa imagem.');
      imagem = { tipo: m[1] as 'image/jpeg' | 'image/png', dados: m[2] };
    }

    const anthropic = anthropicClient();
    await reservaPrompt(id, { modo, descricao, formato: formato.id });

    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (imagem) {
      content.push({ type: 'text', text: 'Imagem 1 — imagem base enviada pela pessoa (pode ser um desenho feito à mão)' });
      content.push({ type: 'image', source: { type: 'base64', media_type: imagem.tipo, data: imagem.dados } });
    }
    content.push({
      type: 'text',
      text: [
        `MODO: ${imagem ? 'IMAGE TO IMAGE' : 'TEXT TO IMAGE'}`, '',
        imagem ? 'O que deve mudar na imagem:' : 'Descreva a imagem:', descricao, '',
        'ESCOLHAS DO USUÁRIO (obrigatórias):', `- Modelo / plataforma: ${TESTE_MODELO.nome}`, `- Proporção: ${formato.ficha}`, '',
        'LACUNAS (decida pelos Padrões e liste em "decisoes"):', '- todos os outros campos: auto',
        ...(imagem ? ['', 'Se a imagem for um desenho ou rascunho, use-o como guia de composição e de elementos e transforme em uma imagem finalizada, no estilo que a descrição pedir.'] : []),
      ].join('\n'),
    });

    return textStreamResponse(
      async (enviar) => {
        // Se a pessoa fechar a tela no meio, o trabalho segue e o resultado espera por ela.
        const write = (t: string) => { try { enviar(t); } catch { /* tela fechada */ } };
        let comecou = false;
        const vivo = setInterval(() => { if (!comecou) write(' '); }, 4000);
        try {
          let entradaPath: string | null = null;
          if (imagem) {
            entradaPath = `teste-inputs/${id}/entrada.${imagem.tipo === 'image/png' ? 'png' : 'jpg'}`;
            await adminStorage.bucket().file(entradaPath).save(Buffer.from(imagem.dados, 'base64'), { metadata: { contentType: imagem.tipo } });
          }
          const stream = anthropic.beta.messages.stream({
            model: AI_MODELS.anthropicPrompts,
            max_tokens: 16000,
            output_config: { effort: 'medium', format: { type: 'json_schema', schema: ESQUEMA } },
            betas: ['server-side-fallback-2026-06-01'],
            fallbacks: [{ model: 'claude-opus-4-8' }],
            system: [{ type: 'text', text: PROMPT_STANDARD, cache_control: { type: 'ephemeral' } }],
            messages: [{ role: 'user', content }],
          });
          let texto = '';
          stream.on('text', t => { comecou = true; texto += t; write(t); });
          const final = await stream.finalMessage();
          if (final.stop_reason === 'refusal') throw new HttpError(422, 'recusado', 'A IA não pôde criar este prompt. Mude a descrição e tente de novo.');
          if (final.stop_reason === 'max_tokens') throw new HttpError(502, 'cortado', 'A resposta foi cortada no meio. Tente de novo.');
          const r = JSON.parse(texto);
          if (!moderatePrompt(r.prompt).ok) throw new HttpError(422, 'bloqueado', 'Este pedido não segue os termos de uso da geração. Mude a descrição e tente de novo.');
          await mudaStatus(id, 'imagem_fila', {
            prompt: String(r.prompt).slice(0, 2500), negativePrompt: String(r.negativePrompt || '').slice(0, 300) || null,
            decisoes: (r.decisoes || []).slice(0, 4).map((d: unknown) => String(d).slice(0, 300)),
            entradaPath, arquivosExpiram: entradaPath ? arquivosAte() : null,
            tentativasImagem: 1, envios: 0, naoAntes: null,
          });
          await enviaImagem(id).catch(e => console.error('[teste] envio', id, e instanceof Error ? e.message : e));
        } finally {
          clearInterval(vivo);
        }
      },
      async (err) => {
        const e = err instanceof HttpError ? err : describeProviderError(err, 'IA');
        const erro = err instanceof HttpError ? e.message : 'Não foi possível escrever o prompt agora. Tente de novo: isso não gasta o seu teste.';
        console.error('[teste] prompt', id, e.code, err instanceof Error ? err.message : err);
        await mudaStatus(id, 'falha_prompt', { erro }).catch(() => {});
        return { error: erro, code: e.code };
      },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
