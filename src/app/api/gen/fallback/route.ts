import { NextResponse } from 'next/server';
import * as admin from 'firebase-admin';
import { adminDb } from '@/lib/firebase/admin';
import { HttpError, requireUser } from '@/lib/server/auth';
import { errorResponse } from '@/lib/server/tool';
import { chargeCredit } from '@/lib/server/credits';
import { toStored } from '@/lib/creditUnits';
import { logPlatformAction } from '@/lib/firebase/logAction';
import { StoredJob, dispatchQueue, failJob } from '@/lib/server/generation/queue';

export const dynamic = 'force-dynamic';

/**
 * Resposta da pessoa à oferta da reserva (a KIE caiu e a geração pode sair pela OpenRouter, mais cara).
 * accept: cobra só a diferença e manda o pedido para a reserva. Recusou: devolve o crédito.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    const jobId = String(body.jobId || '');
    const ref = adminDb.collection('gen_jobs').doc(jobId) as admin.firestore.DocumentReference;
    const snap = await ref.get();
    const job = snap.exists ? ({ id: snap.id, ...snap.data() } as StoredJob) : null;
    if (!job || job.uid !== user.uid) throw new HttpError(404, 'not_found', 'Geração não encontrada.');
    if (job.status !== 'awaiting_confirmation' || !job.fallback) {
      throw new HttpError(409, 'not_pending', 'Esta geração não está mais esperando resposta. Atualize a página.');
    }

    if (body.accept !== true) {
      await failJob(job.id, 'Você preferiu não gerar pelo provedor reserva. Seu crédito foi devolvido.');
      return NextResponse.json({ success: true, data: { status: 'failed' } });
    }
    if (Date.now() > Date.parse(job.fallback.expiresAt)) {
      await failJob(job.id, 'O prazo para gerar pelo provedor reserva acabou. Seu crédito foi devolvido.');
      throw new HttpError(410, 'offer_expired', 'O prazo para responder acabou e o crédito foi devolvido. Gere de novo quando quiser.');
    }

    // Trava a oferta antes de cobrar: dois cliques não cobram duas vezes.
    const claimed = await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
      const s = await tx.get(ref);
      const d = s.data() as StoredJob | undefined;
      if (!d || d.status !== 'awaiting_confirmation') return false;
      tx.update(ref, { status: 'submitting', submittingAt: new Date().toISOString() });
      return true;
    });
    if (!claimed) throw new HttpError(409, 'not_pending', 'Esta geração já foi respondida.');

    const extra = job.fallback.extra;
    let charge;
    try {
      charge = extra > 0 ? await chargeCredit(user.uid, job.tool, extra) : null;
    } catch (e) {
      // Sem saldo para a diferença: a oferta continua de pé até o prazo.
      await ref.update({ status: 'awaiting_confirmation' });
      throw e;
    }

    await ref.update({
      status: 'queued',
      provider: 'openrouter',
      credits: job.fallback.credits,
      attempts: 0,
      notBefore: null,
      ...(charge && charge.charged > 0 ? {
        chargedCredits: admin.firestore.FieldValue.increment(toStored(charge.charged)),
        chargedExtra: admin.firestore.FieldValue.increment(toStored(charge.fromExtra)),
      } : {}),
      fallbackAcceptedAt: new Date().toISOString(),
    });
    await logPlatformAction(user.uid, user.email ?? undefined, job.tool, `Aceitou gerar pela reserva (${job.modelName}, +${extra} créditos)`);
    await dispatchQueue(4).catch(e => console.error('[gen] dispatch após aceite da reserva', e?.message));
    return NextResponse.json({ success: true, data: { status: 'queued', charged: charge?.charged ?? 0 } });
  } catch (err) {
    return errorResponse(err);
  }
}
