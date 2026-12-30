import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase/admin';
import { HttpError, requireUser } from '@/lib/server/auth';
import { errorResponse } from '@/lib/server/tool';
import { productForPlan, stripeClient } from '@/lib/server/stripe';
import { getAccountState } from '@/lib/accountState';
import { PlanId } from '@/lib/planConfig';
import { TESTE_OFERTA } from '@/lib/teste';
import { levaParaConta } from '@/lib/server/teste/imagem';
import { agora, exigeAtivo, exigeSessao, ofertaValida, sessoes } from '@/lib/server/teste/sessao';

export const dynamic = 'force-dynamic';

/**
 * Pagamento da condição do teste: 50% nas 3 primeiras mensalidades. Só abre para quem concluiu o teste
 * neste aparelho e dentro dos 10 minutos, contados aqui. Depois de aberto, a pessoa tem os 30 minutos
 * mínimos da Stripe para digitar o cartão. A ativação é a mesma do app (webhook e /api/stripe/confirm).
 */
export async function POST(req: Request) {
  try {
    exigeAtivo();
    const user = await requireUser(req);
    const { id, dados } = await exigeSessao();
    const body = await req.json().catch(() => ({}));

    const plan = String(body.plano || '') as PlanId;
    if (!TESTE_OFERTA.plans.includes(plan)) throw new HttpError(400, 'plano', 'A condição do teste vale para os planos Start, Pro e Elite.');

    // Conta nova: cria o perfil igual ao do cadastro da página de planos, mesmo que o prazo tenha acabado.
    const ref = adminDb.collection('users').doc(user.uid);
    let perfil = (await ref.get()).data();
    if (!perfil) {
      const conta = await adminAuth.getUser(user.uid);
      perfil = {
        name: conta.displayName || dados.nome, email: user.email, plan: 'free', credits: 0,
        createdAt: agora(), acquisition: body.marketing?.attribution ?? null,
      };
      await ref.set(perfil);
    }
    if (!ofertaValida(dados)) throw new HttpError(410, 'oferta_encerrada', 'Os 10 minutos da condição terminaram. Você ainda pode assinar pelo valor normal.');
    if (getAccountState(perfil).status !== 'none') {
      throw new HttpError(409, 'ja_assina', 'Sua conta já tem uma assinatura. A condição do teste é para novas assinaturas.');
    }

    const product = await productForPlan(plan, 'monthly');
    if (!product) throw new HttpError(400, 'plan_unavailable', 'Este plano não está disponível para assinatura no momento.');

    const mkt = body.marketing || {};
    const last = mkt.attribution?.last || mkt.attribution?.first || {};
    const clip = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '');
    const origin = req.headers.get('origin') || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

    const session = await stripeClient().checkout.sessions.create({
      mode: 'subscription',
      // Só cartão: o boleto leva dias, e a condição tem prazo.
      payment_method_types: ['card'],
      ...(typeof perfil.stripeCustomerId === 'string' && perfil.stripeCustomerId ? { customer: perfil.stripeCustomerId } : { customer_email: user.email ?? undefined }),
      client_reference_id: user.uid,
      discounts: [{ coupon: TESTE_OFERTA.coupon }],
      // Mínimo da Stripe: 30 minutos a partir da criação (um minuto de folga).
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      metadata: {
        planName: plan, cycle: 'monthly', interval: 'monthly', offer: TESTE_OFERTA.id, teste: id,
        mkt_consent: mkt.consent === 'granted' ? 'granted' : 'denied', fbp: clip(mkt.fbp), fbc: clip(mkt.fbc),
        utm_source: clip(last.utm_source), utm_medium: clip(last.utm_medium), utm_campaign: clip(last.utm_campaign),
        utm_content: clip(last.utm_content), utm_term: clip(last.utm_term),
      },
      line_items: [{ price: product.priceId, quantity: 1 }],
      success_url: `${origin}/dashboard?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/teste?pagamento=cancelado`,
    });

    await sessoes().doc(id).update({ uid: user.uid, checkoutEm: agora(), checkoutPlano: plan });
    await levaParaConta(id, dados, user.uid, user.email).catch(e => console.error('[teste] histórico', id, e instanceof Error ? e.message : e));
    return NextResponse.json({ success: true, url: session.url });
  } catch (error) {
    return errorResponse(error);
  }
}
