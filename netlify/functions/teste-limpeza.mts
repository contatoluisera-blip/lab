import { createHash } from 'node:crypto';

/**
 * Apaga, uma vez por dia, os arquivos do teste grátis com mais de 7 dias.
 * Só roda no deploy publicado. A chave é a mesma de src/app/api/teste/limpeza/route.ts.
 */
export default async () => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const site = process.env.URL;
  if (!secret || !site) {
    console.error('[teste-limpeza] faltam STRIPE_WEBHOOK_SECRET ou URL');
    return;
  }
  const key = createHash('sha256').update(`teste-limpeza:${secret}`).digest('hex').slice(0, 40);
  const res = await fetch(`${site}/api/teste/limpeza`, { method: 'POST', headers: { 'x-teste-key': key } });
  console.log('[teste-limpeza]', res.status, (await res.text()).slice(0, 300));
};

export const config = {
  schedule: '30 6 * * *',
};
