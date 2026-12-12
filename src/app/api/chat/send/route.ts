import * as admin from 'firebase-admin';
import { adminDb } from '@/lib/firebase/admin';
import { withTool } from '@/lib/server/tool';
import { HttpError } from '@/lib/server/auth';
import { refundCredit } from '@/lib/server/credits';
import { textStreamResponse } from '@/lib/server/stream';
import { streamKieChat, ChatTurn } from '@/lib/server/chat/kie';
import {
  CHAT_CONTEXT_CHARS, CHAT_MESSAGE_MAX, CHAT_SYSTEM_PROMPT, CHAT_THREAD_MAX_MESSAGES, ChatEffort,
  chatCostUsd, chatCredits, chatModelById, chatReserve,
} from '@/lib/chat';

/** Marca o fim do texto no stream; depois dela vem o JSON com a cobrança (o cliente em app/dashboard/chat lê). */
const DONE_MARK = '\u0000DONE:';

interface Prepared {
  threadRef: admin.firestore.DocumentReference;
  isNew: boolean;
  turns: ChatTurn[];
  effort: ChatEffort;
  webSearch: boolean;
  modelId: string;
  message: string;
}

/** Lê e valida o pedido e o histórico da conversa (o histórico vem do banco, nunca da tela). */
async function prepare(body: any, uid: string): Promise<Prepared> {
  const model = chatModelById(String(body.modelId || ''));
  if (!model) throw new HttpError(400, 'bad_model', 'Escolha um modelo da lista.');
  const effort = String(body.effort || model.defaultEffort) as ChatEffort;
  if (!model.efforts.includes(effort)) throw new HttpError(400, 'bad_effort', 'Este modelo não aceita esse nível de raciocínio.');
  const message = String(body.message || '').trim();
  if (!message) throw new HttpError(400, 'empty', 'Escreva sua mensagem.');
  if (message.length > CHAT_MESSAGE_MAX) throw new HttpError(400, 'too_long', `A mensagem passou de ${CHAT_MESSAGE_MAX.toLocaleString('pt-BR')} caracteres. Divida em partes.`);
  const threadId = String(body.threadId || '');
  if (!/^[A-Za-z0-9-]{10,64}$/.test(threadId)) throw new HttpError(400, 'bad_thread', 'Conversa inválida. Recarregue a página.');

  const threadRef = adminDb.collection('chat_threads').doc(threadId) as admin.firestore.DocumentReference;
  const snap = await threadRef.get();
  const turns: ChatTurn[] = [];
  if (snap.exists) {
    const t = snap.data()!;
    if (t.userId !== uid) throw new HttpError(404, 'thread_not_found', 'Conversa não encontrada.');
    if ((t.messageCount || 0) >= CHAT_THREAD_MAX_MESSAGES) throw new HttpError(409, 'thread_full', 'Esta conversa chegou ao limite de mensagens. Comece uma nova.');
    // Mensagens mais recentes até o limite de contexto (conversas longas não ficam cada vez mais caras).
    const recent = await threadRef.collection('messages').orderBy('createdAt', 'desc').limit(60).get();
    let chars = message.length;
    for (const d of recent.docs) {
      const m = d.data();
      if (m.error || !m.content) continue;
      if (chars + m.content.length > CHAT_CONTEXT_CHARS) break;
      chars += m.content.length;
      turns.unshift({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content });
    }
    // A conversa precisa começar pela pessoa.
    while (turns.length && turns[0].role !== 'user') turns.shift();
  }
  turns.push({ role: 'user', content: message });
  return { threadRef, isNew: !snap.exists, turns, effort, webSearch: !!body.webSearch, modelId: model.id, message };
}

/**
 * Chat com IA: reserva o teto da mensagem, responde em streaming pela KIE, cobra o uso real
 * (tokens medidos) e devolve a diferença. Falhou: devolve tudo e não grava nada.
 */
export const POST = withTool('chat', async ({ body, user, charge, refund }) => {
  const p: Prepared = body.__prepared;
  const model = chatModelById(p.modelId)!;
  const apiKey = process.env.KIE_AI_API_KEY;
  // Erro lançado aqui (antes do streaming) é estornado pelo withTool.
  if (!apiKey) {
    throw new HttpError(503, 'server_misconfigured', 'O chat está sem a chave da IA no servidor. Avise o suporte.');
  }

  return textStreamResponse(
    async (write) => {
      const started = Date.now();
      const result = await streamKieChat({
        apiKey, model, system: CHAT_SYSTEM_PROMPT, turns: p.turns, effort: p.effort, webSearch: p.webSearch,
        onDelta: (t) => write(t),
      });
      if (!result.text.trim()) throw new HttpError(502, 'empty_answer', 'A IA não devolveu texto. Seus créditos foram devolvidos; tente de novo.');

      // Uso real; se a KIE não informar o uso, cobra o teto reservado.
      const measured = result.inputTokens + result.outputTokens > 0;
      const usd = measured ? chatCostUsd(model, result) : null;
      const kieUsd = result.kieCredits !== undefined ? result.kieCredits * 0.005 : null;
      const realUsd = Math.max(usd ?? 0, kieUsd ?? 0);
      const reserved = charge.charged;
      const credits = charge.trial ? 0 : measured || kieUsd !== null ? Math.min(reserved, chatCredits(realUsd)) : reserved;
      const unused = reserved - credits;
      if (unused > 0) {
        await refundCredit(user.uid, 'chat', { ...charge, charged: unused, fromExtra: Math.min(charge.fromExtra, unused) }, 'chat_unused');
      }

      const now = new Date().toISOString();
      const later = new Date(Date.now() + 1).toISOString();
      const batch = adminDb.batch();
      const msgs = p.threadRef.collection('messages');
      batch.set(msgs.doc(), { role: 'user', content: p.message, createdAt: now });
      const answerRef = msgs.doc();
      batch.set(answerRef, {
        role: 'assistant', content: result.text, createdAt: later,
        modelId: model.id, effort: p.effort, webSearch: p.webSearch, credits,
        usage: {
          inputTokens: result.inputTokens, cachedTokens: result.cachedTokens || 0, outputTokens: result.outputTokens,
          usd: Math.round(realUsd * 1e6) / 1e6, ...(result.kieCredits !== undefined ? { kieCredits: result.kieCredits } : {}),
          reserved, ms: Date.now() - started,
        },
      });
      batch.set(p.threadRef, {
        userId: user.uid,
        modelId: model.id,
        updatedAt: later,
        messageCount: admin.firestore.FieldValue.increment(2),
        ...(p.isNew ? { title: p.message.replace(/\s+/g, ' ').slice(0, 70), createdAt: now } : {}),
      }, { merge: true });
      await batch.commit();

      write(DONE_MARK + JSON.stringify({ messageId: answerRef.id, credits, reserved, remaining: charge.credits + unused, trial: charge.trial }));
    },
    async (err) => {
      await refund('chat_failed');
      if (err instanceof HttpError) return { error: err.message, code: err.code };
      console.error('[chat] falha inesperada', err);
      return { error: 'A conversa foi interrompida. Seus créditos foram devolvidos; tente de novo.', code: 'internal' };
    }
  );
}, {
  // Reserva o teto desta mensagem (histórico + mensagem + saída máxima do esforço escolhido).
  costAsync: async (body, user) => {
    const p = await prepare(body, user.uid);
    body.__prepared = p;
    const contextChars = p.turns.reduce((t, m) => t + m.content.length, 0);
    return chatReserve(chatModelById(p.modelId)!, p.effort, contextChars, p.webSearch).credits;
  },
});
