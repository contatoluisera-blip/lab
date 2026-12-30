import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/server/tool';
import { agora, exigeAtivo, exigeSessao, iniciaOferta } from '@/lib/server/teste/sessao';

export const dynamic = 'force-dynamic';

/** A oferta apareceu na tela: começa (ou continua) a contagem de 10 minutos. */
export async function POST() {
  try {
    exigeAtivo();
    const { id } = await exigeSessao();
    return NextResponse.json({ success: true, data: { fim: await iniciaOferta(id), agora: agora() } });
  } catch (error) {
    return errorResponse(error);
  }
}
