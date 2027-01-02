import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/server/auth';
import { errorResponse } from '@/lib/server/tool';
import { createGeneration } from '@/lib/server/generation/create';

export const dynamic = 'force-dynamic';

/**
 * Cria um pedido de geração: valida, cobra os créditos do modelo escolhido,
 * coloca na fila e tenta enviar na hora. A tela acompanha pelo Firestore.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    return NextResponse.json({ success: true, data: await createGeneration(user, body) });
  } catch (err) {
    return errorResponse(err);
  }
}
