import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/server/tool';
import { avancaImagem, completaLeve } from '@/lib/server/teste/imagem';
import { estadoPublico, exigeAtivo, sessaoAtual } from '@/lib/server/teste/sessao';

export const dynamic = 'force-dynamic';

/** Em que ponto está o teste deste aparelho. Cada consulta também faz a imagem andar (envio e conferência). */
export async function GET() {
  try {
    exigeAtivo();
    let s = await sessaoAtual();
    if (s && ['imagem_fila', 'imagem_envio', 'imagem', 'finalizando'].includes(s.dados.status)) {
      await avancaImagem(s.id, s.dados).catch(e => console.error('[teste] avanço', s?.id, e instanceof Error ? e.message : e));
      s = await sessaoAtual();
    }
    if (s?.dados.status === 'pronta' && s.dados.imagem && s.dados.imagem.leve === undefined) {
      await completaLeve(s.id, s.dados).catch(e => console.error('[teste] cópia leve', s?.id, e instanceof Error ? e.message : e));
      s = await sessaoAtual();
    }
    return NextResponse.json({ success: true, data: estadoPublico(s?.dados ?? null) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
