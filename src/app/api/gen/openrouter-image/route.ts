import { NextRequest, NextResponse } from 'next/server';
import { completeOpenRouterImage, verifyJobSignature } from '@/lib/server/generation/queue';

export const dynamic = 'force-dynamic';

/**
 * Resultado da imagem gerada pela reserva (OpenRouter), enviado pela função de segundo plano
 * netlify/functions/gen-openrouter-image-background.mts. A assinatura identifica o pedido.
 */
export async function POST(req: NextRequest) {
  const jobId = req.nextUrl.searchParams.get('job') || '';
  if (!verifyJobSignature(jobId, req.nextUrl.searchParams.get('sig'))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  try {
    await completeOpenRouterImage(jobId, {
      ok: body.ok === true,
      url: typeof body.url === 'string' ? body.url : undefined,
      cost: typeof body.cost === 'number' ? body.cost : undefined,
      error: typeof body.error === 'string' ? body.error : undefined,
      status: typeof body.status === 'number' ? body.status : undefined,
    });
  } catch (e: any) {
    console.error('[gen] resultado da reserva', jobId, e?.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
