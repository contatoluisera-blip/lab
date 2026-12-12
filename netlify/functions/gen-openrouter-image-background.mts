import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Reserva da geração de imagens: a OpenRouter só responde quando a imagem está pronta (10 a 60 s),
 * mais do que uma rota comum aguenta. Esta função de segundo plano (até 15 min) faz o pedido e
 * devolve o resultado para /api/gen/openrouter-image.
 * Só aceita pedidos assinados pelo nosso servidor (mesmo segredo de openrouterImageSecret em
 * src/lib/server/generation/queue.ts): ninguém de fora consegue gastar a conta da OpenRouter por aqui.
 */
export default async (req: Request) => {
  const orKey = process.env.OPENROUTER_API_KEY;
  // Endereços aceitos para devolver o resultado: o próprio site que chamou esta função (produção ou prévia)
  // e, se existirem na execução, as variáveis da Netlify. As de deploy nem sempre chegam às funções.
  const sites = [new URL(req.url).origin, process.env.URL, process.env.DEPLOY_PRIME_URL, process.env.DEPLOY_URL]
    .filter(Boolean).map(u => String(u).replace(/\/$/, ''));
  const raw = await req.text();
  if (!orKey) {
    console.error('[gen-or-image] falta OPENROUTER_API_KEY');
    return;
  }
  const secret = createHash('sha256').update(`gen-or-image:${orKey}`).digest('hex');
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'));
  const got = Buffer.from(req.headers.get('x-gen-sig') || '');
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) {
    console.error('[gen-or-image] assinatura inválida');
    return;
  }

  const { jobId, callback, body } = JSON.parse(raw) as { jobId: string; callback: string; body: Record<string, unknown> };
  if (typeof callback !== 'string' || !sites.some(u => callback.startsWith(`${u}/api/gen/openrouter-image?`))) {
    console.error('[gen-or-image] endereço de retorno inválido', jobId);
    return;
  }

  let result: Record<string, unknown>;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/images', {
      method: 'POST',
      headers: { Authorization: `Bearer ${orKey}`, 'Content-Type': 'application/json', 'X-Title': 'Creator Lab' },
      body: JSON.stringify({ ...body, response_format: 'url' }),
    });
    const text = await res.text();
    if (!res.ok) {
      result = { ok: false, status: res.status, error: text.slice(0, 400) };
    } else {
      const json = JSON.parse(text);
      const url = json.data?.[0]?.url;
      result = url ? { ok: true, url, cost: json.usage?.cost } : { ok: false, error: 'sem imagem na resposta' };
    }
  } catch (e) {
    result = { ok: false, error: String((e as Error)?.message || e).slice(0, 400) };
  }

  // Até 3 tentativas de devolver o resultado (a rotina de 1 minuto cancela pelo prazo se nada chegar).
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(callback, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(result) });
      if (res.ok) break;
    } catch { /* tenta de novo */ }
    await new Promise(r => setTimeout(r, 3000));
  }
  console.log('[gen-or-image]', jobId, result.ok ? 'ok' : `falhou: ${String(result.error).slice(0, 120)}`);
};
