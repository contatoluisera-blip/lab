// ─────────────────────────────────────────────────────────────
// Fila de geração de imagens e vídeos
//
// Cada pedido vira um documento em `gen_jobs` (id ordenado pelo tempo).
// Ciclo: queued → submitting → processing → finalizing → completed | failed.
// - O disparador envia no máximo GEN_RATE_LIMIT pedidos a cada 10 s (a KIE aceita 20 por conta;
//   o resto fica para a Foto de Estúdio). O excedente espera na fila, em ordem de chegada.
// - A KIE avisa quando termina (callback). Se o aviso não chegar (ex.: localhost), a consulta
//   de status da tela e a rotina de 1 minuto conferem direto na KIE.
// - Falhou em qualquer etapa: o crédito volta uma única vez.
// - KIE fora do ar (sem resposta, erro de servidor, sem saldo, chave recusada): depois de tentativas
//   espaçadas, o pedido para em `awaiting_confirmation` com a oferta da reserva (o mesmo modelo na
//   OpenRouter, preço em src/lib/generation.ts → FALLBACKS). Aceitou: cobra a diferença e gera lá.
//   Recusou ou não respondeu em 30 min: o crédito volta. Sem reserva para o modelo: o crédito volta na hora.
// ─────────────────────────────────────────────────────────────

import * as admin from 'firebase-admin';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { adminDb, adminStorage } from '@/lib/firebase/admin';
import { GenConfig, GenJob, GenMode, GenOutput, fallbackQuote, getModel, modelsWithFallback } from '@/lib/generation';
import { ToolId } from '@/lib/planConfig';
import { buildKiePayload, createKieTask, framesOf, getKieRecord } from './kie';
import { createOpenRouterImage, createOpenRouterVideo, getOpenRouterVideo, openrouterStatus } from '@/lib/server/openrouter';
import type { MusicOptions } from '@/lib/audioStudio';
import { refundFields } from '@/lib/server/credits';

const KIE_KEY = () => process.env.KIE_AI_API_KEY || '';
export const GEN_RATE_LIMIT = 16;
const WINDOW_MS = 10_000;
const PROCESSING_TIMEOUT_MS = 30 * 60_000;
const SUBMITTING_STALE_MS = 2 * 60_000;
const FINALIZING_STALE_MS = 5 * 60_000;
const RECHECK_MS = 12_000;
/** Espera antes de cada nova tentativa na KIE (a fila roda a cada ~15 s, então é o mínimo). */
const RETRY_DELAYS_MS = [5_000, 20_000, 45_000];
/** Falhas da KIE que indicam queda (não recusa de conteúdo): estas abrem a oferta da reserva. */
const OUTAGE_REASONS = new Set(['network', 'provider_down', 'provider_quota', 'provider_auth', 'rate_limit']);
/** Prazo para a pessoa aceitar a reserva. */
export const FALLBACK_OFFER_MS = 30 * 60_000;

const jobs = () => adminDb.collection('gen_jobs') as admin.firestore.CollectionReference;
const now = () => new Date().toISOString();

export interface StoredJob extends GenJob {
  inputPaths: { images: string[]; video?: string | null; lastFrame?: boolean; /** Vídeos de referência (r2v). */ refVideos?: string[]; /** Áudios de referência (r2v). */ refAudios?: string[]; /** Áudio de fala (avatar). */ audio?: string | null };
  negativePrompt?: string | null;
  kieTaskId?: string | null;
  expectedKieCredits: number;
  kieCreditsConsumed?: number | null;
  costMismatch?: boolean;
  refunded: boolean;
  chargedCredits: number;
  /** Parte paga com créditos avulsos (volta para o avulso no estorno). */
  chargedExtra?: number;
  /** 10 = `credits` na escala nova; `chargedCredits` e `chargedExtra` ficam sempre na unidade do banco. */
  creditScale?: number;
  /** Parâmetros do Suno escolhidos em Gerar Áudio. */
  musicOptions?: MusicOptions | null;
  tool: ToolId;
  lastCheckedAt?: string | null;
  attempts: number;
  /** Próxima tentativa só a partir daqui (tentativas espaçadas). */
  notBefore?: string | null;
  /** Pedido na OpenRouter (vídeo) ou marca do envio de imagem em segundo plano. */
  providerTaskId?: string | null;
  providerReason?: string | null;
  providerMessage?: string | null;
  /** Custo real na OpenRouter (US$), quando informado. */
  providerCostUsd?: number | null;
  /** Pedido feito por fora da tela (conector do Claude) e aprovado pela pessoa. Sem o campo = feito na tela. */
  origin?: { type: 'connector'; requestId: string; keyId: string } | null;
}

/** Id em ordem de criação: permite listar as gerações de alguém pela ordem sem índice composto. */
export function newJobId() {
  return `${Date.now().toString().padStart(14, '0')}-${randomUUID().slice(0, 8)}`;
}

// ── Assinaturas (callback da KIE e rotina agendada) ──────────────────────────
function secret(scope: string) {
  return createHash('sha256').update(`${scope}:${KIE_KEY()}`).digest('hex');
}
export function jobSignature(jobId: string) {
  return createHmac('sha256', secret('gen-callback')).update(jobId).digest('hex').slice(0, 32);
}
export function verifyJobSignature(jobId: string, sig: string | null) {
  if (!sig) return false;
  const a = Buffer.from(jobSignature(jobId));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function dispatchKey() {
  return secret('gen-dispatch').slice(0, 40);
}

function callbackUrl(jobId: string) {
  const base = (process.env.NEXT_PUBLIC_APP_URL || process.env.URL || '').replace(/\/$/, '');
  if (!base || /localhost|127\.0\.0\.1/.test(base)) return undefined; // sem endereço público: a consulta de status cobre
  return `${base}/api/gen/callback?job=${encodeURIComponent(jobId)}&sig=${jobSignature(jobId)}`;
}

// ── Estorno único ────────────────────────────────────────────────────────────
async function failJob(jobId: string, error: string, extra: Record<string, unknown> = {}) {
  const ref = jobs().doc(jobId);
  await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const job = snap.data() as StoredJob;
    if (job.status === 'completed' || job.status === 'failed') return;
    const updates: Record<string, unknown> = { status: 'failed', active: false, error, completedAt: now(), ...extra };
    if (!job.refunded && job.chargedCredits > 0) {
      const userRef = adminDb.collection('users').doc(job.uid);
      tx.update(userRef, { ...refundFields(job.chargedCredits, job.chargedExtra), updatedAt: now() });
      tx.set(userRef.collection('credit_ledger').doc(), {
        tool: job.tool, delta: job.chargedCredits, reason: 'generation_failed', jobId, createdAt: now(),
      });
      updates.refunded = true;
    }
    tx.update(ref, updates);
  });
}

// ── Envio para a KIE ─────────────────────────────────────────────────────────
async function signedRead(path: string) {
  const [url] = await adminStorage.bucket().file(path).getSignedUrl({ action: 'read', expires: Date.now() + 24 * 3600_000 });
  return url as string;
}

async function submit(job: StoredJob) {
  if (job.provider === 'openrouter') return submitOpenRouter(job);
  const apiKey = KIE_KEY();
  if (!apiKey) return failJob(job.id, 'A geração está indisponível no momento (chave do provedor ausente). Seu crédito foi devolvido.');

  let imageUrls: string[] = [];
  let videoUrl: string | undefined;
  let refVideoUrls: string[] = [];
  let refAudioUrls: string[] = [];
  let audioUrl: string | undefined;
  try {
    imageUrls = await Promise.all((job.inputPaths?.images || []).map(signedRead));
    if (job.inputPaths?.video) videoUrl = await signedRead(job.inputPaths.video);
    refVideoUrls = await Promise.all((job.inputPaths?.refVideos || []).map(signedRead));
    refAudioUrls = await Promise.all((job.inputPaths?.refAudios || []).map(signedRead));
    if (job.inputPaths?.audio) audioUrl = await signedRead(job.inputPaths.audio);
  } catch (e: any) {
    console.error('[gen] falha ao assinar entradas', job.id, e?.message);
    return failJob(job.id, 'Não foi possível ler os arquivos enviados. Seu crédito foi devolvido; envie de novo.');
  }

  const payload = buildKiePayload(job.modelId, job.mode as GenMode, job.config as GenConfig, {
    prompt: job.prompt, negativePrompt: job.negativePrompt || undefined, imageUrls, lastFrame: job.inputPaths?.lastFrame, videoUrl, refVideoUrls, refAudioUrls, audioUrl, title: job.title || undefined,
    music: job.musicOptions || null,
  });
  // Só no ambiente local: simula a KIE fora do ar para testar a reserva (vai direto à oferta, sem reenvios).
  if (process.env.NODE_ENV !== 'production' && process.env.GEN_SIMULATE_KIE_DOWN === '1') {
    return offerFallback(job, 'network', 'KIE fora do ar (simulação local)');
  }
  const result = await createKieTask(apiKey, payload, callbackUrl(job.id));
  const ref = jobs().doc(job.id);

  if (result.ok) {
    await ref.update({ status: 'processing', kieTaskId: result.taskId, submittedAt: now(), lastCheckedAt: now() });
    return;
  }
  if (result.retry && job.attempts < RETRY_DELAYS_MS.length) {
    // Limite da KIE ou instabilidade: volta para a fila, na mesma posição, e espera um pouco mais a cada vez.
    await ref.update({
      status: 'queued', attempts: admin.firestore.FieldValue.increment(1),
      notBefore: new Date(Date.now() + RETRY_DELAYS_MS[job.attempts]).toISOString(),
    });
    return;
  }
  console.error('[gen] KIE recusou', job.id, result.reason, result.message);
  if (OUTAGE_REASONS.has(result.reason)) return offerFallback(job, result.reason, result.message);
  const message = result.reason === 'provider_quota'
    ? 'O provedor de geração está sem saldo. Já avisamos o suporte. Seu crédito foi devolvido.'
    : result.reason === 'provider_rejected'
      ? 'O provedor recusou este pedido (conteúdo ou arquivo não aceito). Seu crédito foi devolvido; ajuste o prompt ou a imagem.'
      : 'O provedor de geração não respondeu. Seu crédito foi devolvido; tente de novo em instantes.';
  await failJob(job.id, message, { providerReason: result.reason, providerMessage: result.message.slice(0, 300) });
}

/**
 * Envia os pedidos da fila respeitando o limite de 10 s. Seguro para rodar em paralelo:
 * cada envio reserva sua vaga e o pedido numa transação.
 */
export async function dispatchQueue(max = GEN_RATE_LIMIT) {
  const metaRef = adminDb.collection('gen_meta').doc('ratelimit') as admin.firestore.DocumentReference;
  let sent = 0;
  for (let i = 0; i < max; i++) {
    const claimed: StoredJob | null = await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
      const t = Date.now();
      const meta = await tx.get(metaRef);
      const stamps: number[] = ((meta.data()?.stamps as number[]) || []).filter(s => s > t - WINDOW_MS);
      if (stamps.length >= GEN_RATE_LIMIT) return null;
      const queued = await tx.get(jobs().where('status', '==', 'queued').limit(50));
      const ready = queued.docs.filter((d: any) => !d.data().notBefore || Date.parse(d.data().notBefore) <= t);
      if (!ready.length) return null;
      const oldest = ready.reduce((a: any, b: any) => (a.id < b.id ? a : b));
      tx.update(oldest.ref, { status: 'submitting', submittingAt: new Date(t).toISOString() });
      tx.set(metaRef, { stamps: [...stamps, t] });
      return { id: oldest.id, ...oldest.data() } as StoredJob;
    });
    if (!claimed) break;
    await submit(claimed);
    sent++;
  }
  return sent;
}

// ── Conclusão ────────────────────────────────────────────────────────────────
async function storeOutput(job: StoredJob, url: string, index: number, seconds?: number, headers?: Record<string, string>): Promise<GenOutput> {
  const type: GenOutput['type'] = job.kind === 'video' ? 'video' : job.kind === 'audio' ? 'audio' : 'image';
  const extra = seconds ? { seconds: Math.round(seconds * 100) / 100 } : {};
  try {
    const res = await fetch(url, headers ? { headers } : undefined);
    if (!res.ok) throw new Error(`download ${res.status}`);
    const contentType = res.headers.get('content-type') || (type === 'video' ? 'video/mp4' : type === 'audio' ? 'audio/mpeg' : 'image/png');
    const ext = type === 'video' ? 'mp4' : type === 'audio' ? (contentType.includes('wav') ? 'wav' : 'mp3') : contentType.includes('jpeg') ? 'jpg' : 'png';
    const path = `gen-outputs/${job.uid}/${job.id}/${index}.${ext}`;
    const token = randomUUID();
    const bucket = adminStorage.bucket();
    await bucket.file(path).save(Buffer.from(await res.arrayBuffer()), {
      metadata: { contentType, metadata: { firebaseStorageDownloadTokens: token } },
    });
    return {
      url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`,
      type,
      stored: true,
      path,
      ...extra,
    };
  } catch (e: any) {
    console.error('[gen] falha ao copiar resultado', job.id, e?.message);
    // Sem cópia, o link da KIE ainda vale por 14 dias. O da OpenRouter exige a chave: não serve para a tela.
    if (headers) throw e;
    return { url, type, stored: false, ...extra };
  }
}

/** Confere a geração na KIE e conclui se terminou. Só uma execução conclui (trava "finalizing"). */
export async function refreshJob(jobId: string) {
  const ref = jobs().doc(jobId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const job = { id: snap.id, ...snap.data() } as StoredJob;
  if (job.status === 'processing' && job.provider === 'openrouter') return refreshOpenRouter(job);
  if (job.status !== 'processing' || !job.kieTaskId) return job.status;

  const record = await getKieRecord(KIE_KEY(), job.kieTaskId);
  await ref.update({ lastCheckedAt: now() });

  if (record.state === 'fail') {
    await failJob(job.id, 'A geração falhou no provedor. Seu crédito foi devolvido; tente ajustar o prompt.', {
      providerMessage: (record.failMsg || '').slice(0, 300),
    });
    return 'failed';
  }
  // Trilha (Suno): "success" chega antes do MP3 final de cada faixa; espera, sem dar como falha.
  if (record.state !== 'success' || (job.kind === 'audio' && record.incomplete)) {
    const started = Date.parse(job.submittedAt || job.createdAt);
    if (Date.now() - started > PROCESSING_TIMEOUT_MS) {
      await failJob(job.id, 'A geração passou de 30 minutos e foi cancelada. Seu crédito foi devolvido.');
      return 'failed';
    }
    return 'processing';
  }
  if (!record.urls.length) {
    await failJob(job.id, 'O provedor terminou sem devolver o arquivo. Seu crédito foi devolvido.');
    return 'failed';
  }

  const claimed = await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const s = await tx.get(ref);
    if (s.data()?.status !== 'processing') return false;
    tx.update(ref, { status: 'finalizing', finalizingAt: now() });
    return true;
  });
  if (!claimed) return 'finalizing';

  const outputs = await Promise.all(record.urls.slice(0, 4).map((u, i) => storeOutput(job, u, i, record.durations?.[i])));
  const consumed = record.creditsConsumed ?? null;
  const costMismatch = consumed != null && consumed > job.expectedKieCredits * 1.15;
  if (costMismatch) console.warn('[gen] consumo acima do previsto', job.id, job.modelId, consumed, job.expectedKieCredits);

  await ref.update({
    status: 'completed', active: false, outputs, completedAt: now(),
    kieCreditsConsumed: consumed, costMismatch,
  });
  return 'completed';
}

/** Rotina de manutenção: destrava pedidos parados e confere os que estão gerando. */
export async function sweep() {
  const t = Date.now();
  const stuck = await jobs().where('status', 'in', ['submitting', 'finalizing']).limit(50).get();
  for (const d of stuck.docs) {
    const data = d.data() as StoredJob & { submittingAt?: string; finalizingAt?: string };
    if (data.status === 'submitting' && t - Date.parse(data.submittingAt || data.createdAt) > SUBMITTING_STALE_MS) {
      await d.ref.update({ status: 'queued' });
    }
    if (data.status === 'finalizing' && t - Date.parse(data.finalizingAt || data.createdAt) > FINALIZING_STALE_MS) {
      await d.ref.update({ status: 'processing' });
    }
  }
  const offers = await jobs().where('status', '==', 'awaiting_confirmation').limit(50).get();
  for (const d of offers.docs) {
    const data = d.data() as StoredJob;
    if (data.fallback && t > Date.parse(data.fallback.expiresAt)) {
      await failJob(d.id, 'O provedor principal continuou fora do ar e não houve resposta sobre a reserva em 30 minutos. Seu crédito foi devolvido.');
    }
  }
  const processing = await jobs().where('status', '==', 'processing').limit(100).get();
  let checked = 0;
  for (const d of processing.docs) {
    const data = d.data() as StoredJob;
    if (t - Date.parse(data.lastCheckedAt || data.createdAt) < RECHECK_MS) continue;
    await refreshJob(d.id).catch(e => console.error('[gen] sweep refresh', d.id, e?.message));
    checked++;
  }
  return { reset: stuck.size, checked };
}

/** Posição de cada pedido na fila (1 = próximo a sair). */
export async function queuePositions(ids: string[]) {
  if (!ids.length) return {};
  const queued = await jobs().where('status', '==', 'queued').select().get();
  const order = queued.docs.map((d: any) => d.id).sort();
  return Object.fromEntries(ids.map(id => [id, order.indexOf(id) + 1 || null]));
}

/** Se o pedido do usuário pode ser atualizado agora (sem consultar a KIE demais). */
export function shouldRecheck(job: StoredJob) {
  return job.status === 'processing' && Date.now() - Date.parse(job.lastCheckedAt || job.createdAt) > RECHECK_MS;
}

// ── Reserva (OpenRouter) ─────────────────────────────────────────────────────
const promptOf = (job: StoredJob) =>
  (job.negativePrompt ? `${job.prompt}\nAvoid: ${job.negativePrompt}` : job.prompt).slice(0, 2500);

/** Por que a reserva não serve para este pedido ('' = serve). */
function fallbackBlocker(job: StoredJob) {
  if (job.inputPaths?.refVideos?.length || job.inputPaths?.refAudios?.length || job.inputPaths?.audio || job.inputPaths?.video) return 'video_input';
  const spec = getModel(job.modelId)?.fallback;
  if (!spec) return 'no_fallback';
  if (job.mode === 'i2v') {
    const f = framesOf({ imageUrls: job.inputPaths.images, lastFrame: job.inputPaths.lastFrame });
    if (f.middle.length) return 'frames';
    if (f.last && spec.frames !== 'first_last') return 'frames';
  }
  return '';
}

/** A KIE caiu: oferece a reserva, segue direto (se não custar mais) ou devolve o crédito. */
export async function offerFallback(job: StoredJob, reason: string, message: string) {
  const ref = jobs().doc(job.id);
  const model = getModel(job.modelId);
  const quote = model && !fallbackBlocker(job)
    ? fallbackQuote(model, job.config as GenConfig, job.mode as GenMode, { images: job.inputPaths?.images?.length || 0 })
    : null;
  const providerInfo = { providerReason: reason, providerMessage: String(message || '').slice(0, 300) };

  if (!quote) {
    // Até 3 sugestões, uma por empresa, para não listar três versões do mesmo modelo.
    const families = new Set<string>();
    const others = model ? modelsWithFallback(model.kind, job.mode as GenMode)
      .filter(m => m.id !== model.id && !families.has(m.family || m.id) && families.add(m.family || m.id))
      .slice(0, 3).map(m => m.name) : [];
    const tip = others.length
      ? ` Enquanto isso, ${others.length > 1 ? `${others.slice(0, -1).join(', ')} ou ${others[others.length - 1]}` : others[0]} ${others.length > 1 ? 'têm' : 'tem'} um provedor reserva.`
      : ' Tente de novo em alguns minutos.';
    return failJob(job.id, `O provedor do ${job.modelName} está fora do ar agora. Seu crédito foi devolvido.${tip}`, providerInfo);
  }

  const extra = Math.max(0, quote.credits - job.credits);
  const offer = {
    credits: Math.max(quote.credits, job.credits), extra, orModel: quote.orModel, usd: Math.round(quote.usd * 1000) / 1000,
    offeredAt: now(), expiresAt: new Date(Date.now() + FALLBACK_OFFER_MS).toISOString(),
  };
  if (extra === 0) {
    // A reserva não custa mais: segue sem perguntar, pelo mesmo preço.
    await ref.update({ provider: 'openrouter', fallback: offer, attempts: 0, notBefore: null, ...providerInfo });
    return submitOpenRouter({ ...job, provider: 'openrouter', fallback: offer });
  }
  await ref.update({ status: 'awaiting_confirmation', fallback: offer, notBefore: null, ...providerInfo });
}

/** Assinatura do pedido de imagem para a função de segundo plano (só o nosso servidor sabe gerar). */
export function openrouterImageSecret() {
  return createHash('sha256').update(`gen-or-image:${process.env.OPENROUTER_API_KEY || ''}`).digest('hex');
}

function siteUrl() {
  // Local (next dev): gera a imagem no próprio servidor, sem a função de segundo plano da Netlify.
  if (process.env.NODE_ENV !== 'production') return '';
  // Na prévia do Netlify, URL é o site de produção; DEPLOY_PRIME_URL é a própria prévia.
  const base = (process.env.DEPLOY_PRIME_URL || process.env.URL || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  return base && !/localhost|127\.0\.0\.1/.test(base) ? base : '';
}

/** Corpo do POST /images na OpenRouter: só os campos que cada modelo aceita (catálogo /images/models). */
function openrouterImageBody(job: StoredJob, orModel: string, imageUrls: string[]) {
  const c = job.config as GenConfig;
  const gemini = orModel.startsWith('google/');
  const openai = orModel.startsWith('openai/');
  return {
    model: orModel,
    prompt: promptOf(job),
    n: 1,
    ...(c.aspect ? { aspect_ratio: c.aspect } : {}),
    ...(!openai && c.resolution ? { resolution: c.resolution } : {}),
    ...(openai ? { quality: c.quality || 'medium' } : {}),
    ...(!gemini ? { output_format: 'png' } : {}),
    ...(job.mode === 'i2i' && imageUrls.length
      ? { input_references: imageUrls.map(url => ({ type: 'image_url', image_url: { url } })) } : {}),
  };
}

async function submitOpenRouter(job: StoredJob) {
  const ref = jobs().doc(job.id);
  const orModel = job.fallback?.orModel || getModel(job.modelId)?.fallback?.orModel;
  if (!process.env.OPENROUTER_API_KEY || !orModel) {
    return failJob(job.id, 'O provedor reserva está indisponível. Seu crédito foi devolvido; tente de novo em alguns minutos.');
  }
  let imageUrls: string[] = [];
  try {
    imageUrls = await Promise.all((job.inputPaths?.images || []).map(signedRead));
  } catch (e: any) {
    return failJob(job.id, 'Não foi possível ler os arquivos enviados. Seu crédito foi devolvido; envie de novo.');
  }

  try {
    if (job.kind === 'image') {
      const body = openrouterImageBody(job, orModel, imageUrls);
      const site = siteUrl();
      if (site) {
        // Imagem síncrona (10 a 60 s): roda numa função de segundo plano, que devolve o resultado assinado.
        const payload = JSON.stringify({ jobId: job.id, callback: `${site}/api/gen/openrouter-image?job=${encodeURIComponent(job.id)}&sig=${jobSignature(job.id)}`, body });
        const sig = createHmac('sha256', openrouterImageSecret()).update(payload).digest('hex');
        const res = await fetch(`${site}/.netlify/functions/gen-openrouter-image-background`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gen-sig': sig }, body: payload });
        if (!res.ok && res.status !== 202) throw new Error(`função de segundo plano ${res.status}`);
        await ref.update({ status: 'processing', provider: 'openrouter', providerTaskId: 'image-background', submittedAt: now(), lastCheckedAt: now() });
        return;
      }
      // Sem endereço público (rodando local): gera aqui mesmo.
      await ref.update({ status: 'processing', provider: 'openrouter', providerTaskId: 'image-inline', submittedAt: now(), lastCheckedAt: now() });
      const result = await createOpenRouterImage(body);
      await completeOpenRouterImage(job.id, { ok: Boolean(result.url), url: result.url, cost: result.cost, error: result.url ? undefined : 'sem imagem na resposta' });
      return;
    }

    // Vídeo: texto → vídeo ou imagem → vídeo (primeiro e, se o modelo aceitar, último frame).
    const c = job.config as GenConfig;
    const model = getModel(job.modelId)!;
    const f = job.mode === 'i2v' ? framesOf({ imageUrls, lastFrame: job.inputPaths.lastFrame }) : { first: undefined, last: undefined };
    const resolution = orModel === 'minimax/hailuo-3' ? '2K' : String(c.resolution || '').toLowerCase() || undefined;
    const created = await createOpenRouterVideo({
      model: orModel,
      prompt: promptOf(job),
      duration: orModel.startsWith('google/veo') ? 8 : c.duration,
      resolution,
      aspect_ratio: c.aspect,
      generate_audio: Boolean(model.nativeAudio || c.audio),
      firstFrameUrl: f.first,
      lastFrameUrl: f.last,
    });
    await ref.update({ status: 'processing', provider: 'openrouter', providerTaskId: created.id, submittedAt: now(), lastCheckedAt: now() });
  } catch (e: any) {
    const status = openrouterStatus(e);
    console.error('[gen] OpenRouter recusou', job.id, status, e?.message);
    const message = status === 402 || status === 403
      ? 'O provedor reserva está sem saldo no momento. Já avisamos o suporte. Seu crédito foi devolvido.'
      : status >= 400 && status < 500
        ? 'O provedor reserva recusou este pedido (conteúdo ou configuração não aceitos). Seu crédito foi devolvido.'
        : 'O provedor reserva também não respondeu. Seu crédito foi devolvido; tente de novo em alguns minutos.';
    await failJob(job.id, message, { providerMessage: String(e?.message || '').slice(0, 300) });
  }
}

/** Resultado da imagem gerada na OpenRouter (vindo da função de segundo plano ou do envio local). */
export async function completeOpenRouterImage(jobId: string, result: { ok: boolean; url?: string; cost?: number; error?: string; status?: number }) {
  const ref = jobs().doc(jobId);
  const snap = await ref.get();
  if (!snap.exists) return;
  const job = { id: snap.id, ...snap.data() } as StoredJob;
  if (job.status !== 'processing' || job.provider !== 'openrouter') return;
  if (!result.ok || !result.url || !/^https:\/\//.test(result.url)) {
    const quota = result.status === 402 || result.status === 403;
    return failJob(jobId, quota
      ? 'O provedor reserva está sem saldo no momento. Já avisamos o suporte. Seu crédito foi devolvido.'
      : 'A geração falhou no provedor reserva. Seu crédito foi devolvido; tente ajustar o prompt.', { providerMessage: String(result.error || '').slice(0, 300) });
  }
  const claimed = await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const s = await tx.get(ref);
    if (s.data()?.status !== 'processing') return false;
    tx.update(ref, { status: 'finalizing', finalizingAt: now() });
    return true;
  });
  if (!claimed) return;
  try {
    const output = await storeOutput(job, result.url, 0);
    await ref.update({ status: 'completed', active: false, outputs: [output], completedAt: now(), providerCostUsd: result.cost ?? null });
  } catch (e: any) {
    await ref.update({ status: 'processing' });
    throw e;
  }
}

/** Confere o vídeo na OpenRouter e conclui se terminou. */
async function refreshOpenRouter(job: StoredJob) {
  const ref = jobs().doc(job.id);
  const started = Date.parse(job.submittedAt || job.createdAt);
  const timedOut = Date.now() - started > PROCESSING_TIMEOUT_MS;
  if (job.kind === 'image' || !job.providerTaskId) {
    // A imagem chega pela função de segundo plano; aqui só o prazo.
    if (timedOut) { await failJob(job.id, 'A geração passou de 30 minutos e foi cancelada. Seu crédito foi devolvido.'); return 'failed'; }
    return 'processing';
  }
  const video = await getOpenRouterVideo(job.providerTaskId);
  await ref.update({ lastCheckedAt: now() });
  if (video.status === 'failed' || video.status === 'cancelled' || video.status === 'expired') {
    await failJob(job.id, 'A geração falhou no provedor reserva. Seu crédito foi devolvido; tente ajustar o prompt.', {
      providerMessage: String(typeof video.error === 'string' ? video.error : JSON.stringify(video.error || '')).slice(0, 300),
    });
    return 'failed';
  }
  if (video.status !== 'completed' || !video.unsigned_urls?.length) {
    if (timedOut) { await failJob(job.id, 'A geração passou de 30 minutos e foi cancelada. Seu crédito foi devolvido.'); return 'failed'; }
    return 'processing';
  }
  const claimed = await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const s = await tx.get(ref);
    if (s.data()?.status !== 'processing') return false;
    tx.update(ref, { status: 'finalizing', finalizingAt: now() });
    return true;
  });
  if (!claimed) return 'finalizing';
  try {
    const output = await storeOutput(job, video.unsigned_urls[0], 0, undefined, { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` });
    await ref.update({ status: 'completed', active: false, outputs: [output], completedAt: now(), providerCostUsd: video.usage?.cost ?? null });
    return 'completed';
  } catch (e: any) {
    // O arquivo ainda não está disponível (a OpenRouter avisa 409 por alguns segundos): tenta na próxima volta.
    await ref.update({ status: 'processing' });
    return 'processing';
  }
}

export { failJob };
