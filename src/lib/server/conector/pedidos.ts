import * as admin from 'firebase-admin';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { adminDb } from '@/lib/firebase/admin';
import { AuthedUser, HttpError } from '@/lib/server/auth';
import { createGeneration, prepareGeneration } from '@/lib/server/generation/create';
import { newJobId } from '@/lib/server/generation/queue';
import { CONNECTOR_LIMITS, ConnectorRequest, ConnectorRequestStatus, chatApprovalBlock } from '@/lib/conector';
import { KeyCaller, StoredKey, accountLimit, chatRule, chatSpentToday, isLive, keys, today } from './chaves';

/*
 * Pedidos de geração feitos pelo conector. Nascem `pending` e não cobram nada. Há dois caminhos para cobrar:
 * - `approveRequest`: a pessoa, logada, na tela da Creator Lab;
 * - `approveFromCard`: a pessoa, no cartão da conversa. Exige a chave que fez o pedido, o código que só o cartão
 *   recebe, a aprovação no chat ligada e os limites de crédito.
 * O código impede que a IA da conversa aprove por conta própria. Ele NÃO protege contra chave roubada: quem chama o
 * conector direto recebe o código do pedido que criou. Contra isso valem a regra desligada por padrão e os limites.
 */
const requests = () => adminDb.collection('api_requests') as admin.firestore.CollectionReference;
const now = () => new Date().toISOString();

/** Aprovado e parado há mais que isto: a função caiu no meio. */
const APPROVING_STALE_MS = 2 * 60_000;
/** Erros que a pessoa resolve e tenta de novo: o pedido continua esperando. */
const RETRYABLE = new Set(['no_credits', 'payment_issue', 'no_subscription', 'no_access', 'terms_required', 'too_many_active', 'free_use_spent']);

export interface StoredRequest extends Omit<ConnectorRequest, 'id' | 'tool' | 'free'> {
  /** Sem os campos = pedido de antes do preço grátis no cartão. */
  tool?: ConnectorRequest['tool'];
  free?: boolean;
  /** Até quando o Claude está esperando este pedido na conversa, e quando ele leu o resultado (ver `noteConversation`). */
  watchUntil?: string | null;
  seenAt?: string;
  uid: string;
  keyId: string;
  /** Corpo enviado à criação da geração, guardado como foi conferido. */
  body: Record<string, unknown>;
  /** Resumo do corpo: pedido repetido devolve o que já está esperando. */
  fingerprint: string;
  /** Resumo (sha256) do código do cartão. O código em si não fica guardado. */
  cardCodeHash?: string;
}

const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');
const newCode = () => randomBytes(32).toString('base64url');

const isOverdue = (r: Pick<StoredRequest, 'status' | 'expiresAt'>) => r.status === 'pending' && Date.now() > Date.parse(r.expiresAt);

/** O que a tela e o Claude podem ver. */
export function publicRequest(id: string, r: StoredRequest): ConnectorRequest {
  return {
    id, keyName: r.keyName, status: isOverdue(r) ? 'expired' : r.status, kind: r.kind, tool: r.tool ?? (r.kind === 'video' ? 'gen-video' : 'gen-image'), mode: r.mode, modelName: r.modelName,
    prompt: r.prompt, negativePrompt: r.negativePrompt, config: r.config, credits: r.credits, previews: r.previews,
    error: r.error, jobId: r.jobId, // Aprovados sem o campo são de antes da aprovação no chat: só existia a tela.
    approvedVia: r.approvedVia ?? (r.status === 'approved' ? 'screen' : null), free: r.free === true, createdAt: r.createdAt, decidedAt: r.decidedAt, expiresAt: r.expiresAt,
  };
}

/**
 * Confere tudo o que a tela conferiria e deixa o pedido esperando a pessoa.
 * `cardCode` vai só para o cartão da conversa, nunca no texto que a IA lê.
 */
export async function createRequest(caller: KeyCaller, body: Record<string, unknown>, previews: string[]) {
  const { uid } = caller.user;
  const { job } = await prepareGeneration(caller.user, body);
  const fingerprint = createHash('sha256').update(JSON.stringify([job.modelId, job.mode, job.config, job.prompt, job.negativePrompt, job.inputPaths.images])).digest('hex');

  const waiting = (await requests().where('uid', '==', uid).where('status', '==', 'pending').get()).docs
    .map(d => ({ id: d.id, data: d.data() as StoredRequest }))
    .filter(r => !isOverdue(r.data));
  const cardCode = newCode();
  const same = waiting.find(r => r.data.fingerprint === fingerprint);
  if (same) {
    // Um cartão novo apareceu para o mesmo pedido: passa a valer o código dele, se for da mesma chave.
    const sameKey = same.data.keyId === caller.keyId;
    if (sameKey) await requests().doc(same.id).update({ cardCodeHash: hashCode(cardCode) });
    return { request: publicRequest(same.id, same.data), repeated: true, cardCode: sameKey ? cardCode : null };
  }
  if (waiting.length >= CONNECTOR_LIMITS.pending) {
    throw new HttpError(429, 'too_many_pending', `Já existem ${waiting.length} pedidos esperando aprovação. Aprove ou recuse alguns na Creator Lab antes de pedir mais.`);
  }

  const createdAt = now();
  const data: StoredRequest = {
    uid, keyId: caller.keyId, keyName: caller.keyName, status: 'pending',
    kind: job.kind, tool: job.tool, mode: job.mode, modelName: job.modelName, prompt: job.prompt, negativePrompt: job.negativePrompt || null,
    config: job.config, credits: job.credits, previews, body, fingerprint, cardCodeHash: hashCode(cardCode),
    error: null, jobId: null, approvedVia: null, decidedAt: null, createdAt,
    expiresAt: new Date(Date.parse(createdAt) + CONNECTOR_LIMITS.approvalHours * 3600_000).toISOString(),
  };
  const id = `${Date.now().toString().padStart(14, '0')}-${randomUUID()}`;
  await requests().doc(id).create(data);
  return { request: publicRequest(id, data), repeated: false, cardCode };
}

async function loadRequest(uid: string, id: unknown) {
  const snap = typeof id === 'string' && /^[0-9]{14}-[a-f0-9-]{36}$/.test(id) ? await requests().doc(id).get() : null;
  const data = snap?.data() as StoredRequest | undefined;
  if (!snap || !data || data.uid !== uid) throw new HttpError(404, 'request_missing', 'Pedido não encontrado.');
  return { ref: snap.ref, id: snap.id, data };
}

/**
 * O que a conversa já sabe do pedido. Enquanto o Claude acompanha, ou depois de ler o resultado, o cartão não oferece
 * avisá-lo. `id`: de um pedido já lido por `readRequest`, que confere o dono.
 */
export async function noteConversation(id: string, note: Pick<StoredRequest, 'watchUntil' | 'seenAt'>) {
  await requests().doc(id).update(note).catch((e: unknown) => console.error('[conector] acompanhamento', id, e instanceof Error ? e.message : e));
}

/** O Claude ainda não sabe deste resultado nem está esperando por ele? */
export async function claudeMissedIt(uid: string, id: string) {
  const { data } = await loadRequest(uid, id);
  return !data.seenAt && !(data.watchUntil && Date.parse(data.watchUntil) > Date.now());
}

/** Arquivos de referência do pedido, para as miniaturas do cartão. */
export async function requestImagePaths(uid: string, id: string): Promise<string[]> {
  const images = ((await loadRequest(uid, id)).data.body.inputs as { images?: string[] } | undefined)?.images;
  return Array.isArray(images) ? images : [];
}

/** Lê um pedido. Se a aprovação parou no meio, descobre pelo registro da geração o que aconteceu. */
export async function readRequest(uid: string, id: unknown): Promise<ConnectorRequest> {
  const r = await loadRequest(uid, id);
  if (r.data.status === 'approving' && Date.now() - Date.parse(r.data.decidedAt || r.data.createdAt) > APPROVING_STALE_MS) {
    const created = (await adminDb.collection('gen_jobs').doc(r.data.jobId!).get()).exists;
    const patch = created
      ? { status: 'approved' as const, error: null }
      : { status: 'failed' as const, error: 'A aprovação foi interrompida. Confira o saldo no extrato antes de pedir de novo.' };
    await r.ref.update(patch);
    Object.assign(r.data, patch);
  }
  return publicRequest(r.id, r.data);
}

/** Pedidos esperando primeiro, depois os últimos decididos. */
export async function listRequests(uid: string): Promise<ConnectorRequest[]> {
  const snap = await requests().where('uid', '==', uid).get();
  // Aprovação interrompida no meio não pode ficar girando na tela: a leitura individual resolve o estado dela.
  const all = (await Promise.all(snap.docs.map(d => {
    const r = d.data() as StoredRequest;
    return r.status === 'approving' ? readRequest(uid, d.id) : publicRequest(d.id, r);
  }))).sort((a, b) => b.id.localeCompare(a.id));
  const open = (r: ConnectorRequest) => r.status === 'pending' || r.status === 'approving';
  return [...all.filter(open), ...all.filter(r => !open(r)).slice(0, 15)];
}

/**
 * Passa o pedido de `pending` para outro estado numa transação: dois cliques não decidem duas vezes.
 * `rule` confere condições extras dentro da mesma transação e devolve o que gravar junto.
 */
async function decide(
  uid: string, id: unknown, patch: Partial<StoredRequest> & { status: ConnectorRequestStatus },
  rule?: (tx: admin.firestore.Transaction, data: StoredRequest) => Promise<(() => void) | void>,
) {
  const { ref } = await loadRequest(uid, id);
  return adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const data = (await tx.get(ref)).data() as StoredRequest;
    if (isOverdue(data)) throw new HttpError(410, 'request_expired', 'Este pedido venceu. Peça de novo no Claude.');
    if (data.status !== 'pending') throw new HttpError(409, 'request_decided', 'Este pedido já foi respondido.');
    const write = await rule?.(tx, data);
    tx.update(ref, { ...patch, decidedAt: now() });
    write?.();
    return { ref, data };
  });
}

/** O clique veio do cartão deste pedido? Só ele conhece o código, e só a chave que pediu pode usá-lo. */
function assertCard(caller: KeyCaller, data: StoredRequest, code: unknown) {
  const expected = data.cardCodeHash;
  const valid = typeof code === 'string' && !!expected && data.keyId === caller.keyId
    && timingSafeEqual(Buffer.from(hashCode(code)), Buffer.from(expected));
  if (!valid) throw new HttpError(403, 'not_from_card', 'Este cartão não vale para aprovar. A pessoa aprova no cartão mais recente da conversa ou na Creator Lab.');
}

export async function denyRequest(uid: string, id: unknown) {
  await decide(uid, id, { status: 'denied', error: null });
}

export async function denyFromCard(caller: KeyCaller, id: unknown, code: unknown) {
  await decide(caller.user.uid, id, { status: 'denied', error: null }, async (_tx, data) => assertCard(caller, data, code));
}

/** Ao cancelar uma chave, o que ela deixou esperando também cai. */
export async function denyRequestsOfKey(uid: string, keyId: string) {
  const snap = await requests().where('uid', '==', uid).where('status', '==', 'pending').get();
  await Promise.all(snap.docs.filter(d => (d.data() as StoredRequest).keyId === keyId).map(d => denyRequest(uid, d.id).catch(() => {})));
}

/**
 * Cria a geração de um pedido recém-aprovado: confere de novo, cobra o valor mostrado e coloca na fila.
 * `free`: a pessoa viu "grátis". Se outro pedido já gastou o primeiro uso, este volta a esperar, agora com preço.
 */
async function generate(user: AuthedUser, ref: admin.firestore.DocumentReference, data: StoredRequest, jobId: string, via: 'screen' | 'chat', free: boolean) {
  try {
    await createGeneration(user, data.body, {
      jobId, expectedCredits: data.credits, onlyIfFree: free, extra: { origin: { type: 'connector', requestId: ref.id, keyId: data.keyId } },
    });
  } catch (err) {
    // A geração pode ter entrado na fila antes do erro: nesse caso está aprovada e cobrada uma vez só.
    const created = (await adminDb.collection('gen_jobs').doc(jobId).get()).exists;
    if (!created) {
      const retry = err instanceof HttpError && RETRYABLE.has(err.code);
      const message = err instanceof HttpError ? err.message : 'Não foi possível criar a geração. Se os créditos saíram, já foram devolvidos.';
      await ref.update(retry
        ? { status: 'pending', jobId: null, approvedVia: null, free: false, decidedAt: null, error: message }
        : { status: 'failed', jobId: null, error: message });
      throw err instanceof HttpError ? err : new HttpError(500, 'generation_not_created', message);
    }
    console.error('[conector] erro depois de criar a geração', jobId, err instanceof Error ? err.message : err);
  }
  // Se esta gravação falhar, a leitura do pedido acerta o estado depois (ver `readRequest`).
  await ref.update({ status: 'approved' }).catch((e: unknown) => console.error('[conector] aprovado sem gravar', ref.id, e instanceof Error ? e.message : e));
  return publicRequest(ref.id, { ...data, status: 'approved', jobId, approvedVia: via, free, decidedAt: now() });
}

/** A pessoa aprovou na tela, logada. `free`: a tela mostrava "grátis". */
export async function approveRequest(user: AuthedUser, id: unknown, free = false): Promise<ConnectorRequest> {
  const jobId = newJobId();
  const { ref, data } = await decide(user.uid, id, { status: 'approving', jobId, approvedVia: 'screen', free, error: null });
  return generate(user, ref, data, jobId, 'screen', free);
}

/**
 * A pessoa aprovou no cartão da conversa. Regra e limites, da conexão e da conta, são conferidos e gravados junto com a
 * decisão. `free` não fura limite: com ele, ou o uso sai de graça ou nada acontece (ver `chargeCredit`).
 */
export async function approveFromCard(caller: KeyCaller, id: unknown, code: unknown, free = false): Promise<ConnectorRequest> {
  const jobId = newJobId();
  const keyRef = keys().doc(caller.keyId);
  const day = today();
  const { ref, data } = await decide(caller.user.uid, id, { status: 'approving', jobId, approvedVia: 'chat', free, error: null }, async (tx, r) => {
    assertCard(caller, r, code);
    const [snap, account] = await Promise.all([tx.get(keyRef), accountLimit(caller.user.uid, tx)]);
    const key = snap.data() as StoredKey | undefined;
    if (!key || !isLive(key)) throw new HttpError(401, 'invalid_key', 'Este acesso foi cancelado ou venceu.');
    const spent = chatSpentToday(key);
    const cost = free ? 0 : r.credits;
    const blocked = chatApprovalBlock(chatRule(key), spent, cost, account);
    if (blocked) throw new HttpError(403, 'chat_approval_blocked', `${blocked} Aprove na Creator Lab.`);
    return () => { tx.update(keyRef, { chatSpend: { day, credits: spent + cost } }); };
  });
  try {
    return await generate(caller.user, ref, data, jobId, 'chat', free);
  } catch (err) {
    // Nada foi gerado: devolve o espaço do limite do dia.
    if (free) throw err;
    await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
      const spend = ((await tx.get(keyRef)).data() as StoredKey | undefined)?.chatSpend;
      if (spend?.day === day) tx.update(keyRef, { chatSpend: { day, credits: Math.max(0, spend.credits - data.credits) } });
    }).catch(() => {});
    throw err;
  }
}
