import { NextResponse } from 'next/server';
import { HttpError } from '@/lib/server/auth';
import { errorResponse } from '@/lib/server/tool';
import { assinaLeitura } from '@/lib/server/teste/imagem';
import { agora, exigeAtivo, exigeSessao, sessoes } from '@/lib/server/teste/sessao';

export const dynamic = 'force-dynamic';

/** Baixa a imagem do teste (link assinado que o navegador salva como arquivo). */
export async function GET() {
  try {
    exigeAtivo();
    const { id, dados } = await exigeSessao();
    if (!dados.imagem) throw new HttpError(404, 'sem_imagem', 'A imagem não está mais disponível: ela fica guardada por 7 dias.');
    const url = await assinaLeitura(dados.imagem.path, `creator-lab-teste.${dados.imagem.path.endsWith('jpg') ? 'jpg' : 'png'}`);
    if (!dados.baixouEm) await sessoes().doc(id).update({ baixouEm: agora() });
    return NextResponse.redirect(url, 302);
  } catch (error) {
    return errorResponse(error);
  }
}
