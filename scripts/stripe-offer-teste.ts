/**
 * Cupom da condição do teste grátis (/teste): 50% nas 3 primeiras mensalidades de Start, Pro e Elite.
 * Não tem código promocional: só entra pelo pagamento do teste (src/app/api/teste/checkout).
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/stripe-offer-teste.ts          # só confere
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/stripe-offer-teste.ts --apply  # cria se faltar
 */
import Stripe from 'stripe';
import { PlanId } from '../src/lib/planConfig';
import { TESTE_OFERTA } from '../src/lib/teste';

const apply = process.argv.includes('--apply');
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

async function produtoMensal(plan: PlanId) {
  const envId = process.env[`STRIPE_PRODUCT_${plan.toUpperCase()}`];
  if (envId) {
    const p = await stripe.products.retrieve(envId).catch(() => null);
    if (p?.active) return p.id;
  }
  const r = await stripe.products.search({ query: `active:'true' AND metadata['plan']:'${plan}' AND metadata['cycle']:'monthly'`, limit: 1 });
  return r.data[0]?.id || null;
}

(async () => {
  console.log(apply ? 'MODO: aplicar' : 'MODO: só conferir (use --apply para criar)');
  const { coupon, percentOff, meses, plans, id } = TESTE_OFERTA;
  const products = (await Promise.all(plans.map(produtoMensal))).filter(Boolean) as string[];
  if (products.length !== plans.length) throw new Error(`faltam produtos na Stripe: ${products.join(' ')}`);

  const existe = await stripe.coupons.retrieve(coupon, { expand: ['applies_to'] }).catch(() => null);
  if (existe) {
    const igual = existe.valid && existe.percent_off === percentOff && existe.duration_in_months === meses
      && [...(existe.applies_to?.products || [])].sort().join() === [...products].sort().join();
    console.log(coupon, 'EXISTE', `${existe.percent_off}%`, existe.duration, existe.duration_in_months ?? '', igual ? '✓' : '✗ diferente do esperado');
    return;
  }
  console.log(coupon, 'FALTA', `${percentOff}% · ${meses} cobranças mensais`, products.join(' '));
  if (!apply) return;
  const c = await stripe.coupons.create({
    id: coupon, name: `Teste grátis · ${percentOff}% por ${meses} meses`, percent_off: percentOff,
    duration: 'repeating', duration_in_months: meses, applies_to: { products }, metadata: { offer: id },
  });
  console.log('   criado', c.id);
})().catch(e => { console.error('ERRO', e.message); process.exit(1); });
