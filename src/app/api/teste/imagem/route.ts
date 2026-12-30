import { NextResponse } from 'next/server';
import * as admin from 'firebase-admin';
import { adminDb } from '@/lib/firebase/admin';
import { HttpError } from '@/lib/server/auth';
import { errorResponse } from '@/lib/server/tool';
import { enviaImagem } from '@/lib/server/teste/imagem';
import { MAX_TENTATIVAS, TesteSessao, agora, exigeAtivo, exigeSessao, sessoes } from '@/lib/server/teste/sessao';

export const dynamic = 'force-dynamic';

/** Nova tentativa da imagem depois de uma falha técnica, com o mesmo prompt. */
export async function POST() {
  try {
    exigeAtivo();
    const { id } = await exigeSessao();
    const ref = sessoes().doc(id);
    await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
      const s = (await tx.get(ref)).data() as TesteSessao;
      if (s.status !== 'falha_imagem') throw new HttpError(409, 'sem_falha', 'A sua imagem já está em andamento.');
      if (s.tentativasImagem >= MAX_TENTATIVAS) throw new HttpError(429, 'sem_tentativas', 'A imagem falhou algumas vezes seguidas. Fale com a gente pelo contato@luisera.com.br.');
      tx.update(ref, { status: 'imagem_fila', statusEm: agora(), erro: null, envios: 0, naoAntes: null, kieTaskId: null, tentativasImagem: s.tentativasImagem + 1 });
    });
    await enviaImagem(id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
