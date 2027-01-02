import { NextResponse } from 'next/server';
import { adminAuth } from '@/lib/firebase/admin';
import { HttpError, requireUser } from '@/lib/server/auth';
import { errorResponse } from '@/lib/server/tool';
import { assertConnectorAccess } from '@/lib/server/conector/chaves';
import { authorize, denyAuthorization, describeAuthorization, readAuthorization } from '@/lib/server/conector/conexao';
import { baseUrl } from '@/lib/server/conector/endereco';

export const dynamic = 'force-dynamic';

/**
 * Tela de permissão (/conectar). Exige o login da pessoa no cabeçalho, não em cookie: outro site não consegue
 * permitir por ela. O pedido do Claude é conferido de novo em cada passo.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    const base = baseUrl(req);
    const request = await readAuthorization(body?.request && typeof body.request === 'object' ? body.request : {}, base);
    const reply = (data: unknown) => NextResponse.json({ success: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    switch (body?.action) {
      case 'describe':
        await assertConnectorAccess(user);
        return reply(describeAuthorization(request));
      case 'allow': {
        // Sessão encerrada em outro lugar (senha trocada, conta bloqueada) não pode permitir nada.
        await adminAuth.verifyIdToken(req.headers.get('authorization')!.slice(7), true)
          .catch(() => { throw new HttpError(401, 'invalid_token', 'Sua sessão expirou. Saia e entre de novo.'); });
        return reply({ redirect: await authorize(user, request, base, body.chatApproval === true) });
      }
      case 'deny':
        return reply({ redirect: denyAuthorization(request, base) });
      default:
        throw new HttpError(400, 'bad_action', 'Pedido inválido.');
    }
  } catch (err) {
    return errorResponse(err);
  }
}
