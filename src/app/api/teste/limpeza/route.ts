import { createHash } from 'crypto';
import { NextResponse } from 'next/server';
import { adminDb, adminStorage } from '@/lib/firebase/admin';
import { agora, sessoes } from '@/lib/server/teste/sessao';

export const dynamic = 'force-dynamic';

/** Rotina diária: apaga os arquivos dos testes com mais de 7 dias. A imagem de quem assinou já está na conta. */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const key = secret && createHash('sha256').update(`teste-limpeza:${secret}`).digest('hex').slice(0, 40);
  if (!key || req.headers.get('x-teste-key') !== key || !adminDb) return NextResponse.json({ ok: false }, { status: 401 });

  const vencidas = await sessoes().where('arquivosExpiram', '<=', agora()).limit(200).get();
  let apagadas = 0;
  for (const doc of vencidas.docs) {
    try {
      for (const pasta of ['teste-inputs', 'teste-outputs']) await adminStorage.bucket().deleteFiles({ prefix: `${pasta}/${doc.id}/` });
      await doc.ref.update({ arquivosExpiram: null, imagem: null, entradaPath: null });
      apagadas++;
    } catch (e) {
      console.error('[teste] limpeza', doc.id, e instanceof Error ? e.message : e);
    }
  }
  return NextResponse.json({ ok: true, apagadas });
}
