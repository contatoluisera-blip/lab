import { NextResponse } from 'next/server';
import { HttpError, requireUser } from '@/lib/server/auth';
import { errorResponse } from '@/lib/server/tool';
import { accountLimit, assertConnectorAccess, createKey, findKeyToRenew, listExpiredKeys, listKeys, renewKey, revokeKey, setAccountLimit, setChatApproval } from '@/lib/server/conector/chaves';
import { addReference, listReferences, publicReference, removeReference } from '@/lib/server/conector/referencias';
import { withResults } from '@/lib/server/conector/resultados';
import { approveRequest, denyRequest, denyRequestsOfKey, listRequests } from '@/lib/server/conector/pedidos';

export const dynamic = 'force-dynamic';

/**
 * Tela do conector: chaves, referências, pedidos esperando aprovação e resultados.
 * Exige o login da pessoa (token do Firebase). Uma chave de API não passa daqui, então não liga a própria aprovação
 * no chat nem aumenta os próprios limites.
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await assertConnectorAccess(user);
    const body = await req.json().catch(() => ({}));
    const reply = (data: unknown) => NextResponse.json({ success: true, data });

    switch (body?.action) {
      case 'list': {
        const [keys, expired, requests, references, account] = await Promise.all([
          listKeys(user.uid), listExpiredKeys(user.uid), listRequests(user.uid).then(withResults), listReferences(user.uid), accountLimit(user.uid),
        ]);
        return reply({ keys, expired, requests, references: references.map(publicReference), account });
      }
      case 'create-key':
        return reply(await createKey(user, body.name, body.hours));
      case 'find-key':
        return reply(await findKeyToRenew(user.uid, body.code));
      case 'renew-key':
        return reply({ key: await renewKey(user.uid, body.code, body.hours) });
      case 'revoke-key':
        await revokeKey(user.uid, body.id);
        await denyRequestsOfKey(user.uid, body.id);
        return reply({ revoked: true });
      case 'set-approval':
        return reply({ chatApproval: await setChatApproval(user.uid, body.id, body) });
      case 'set-account-limit':
        return reply({ account: await setAccountLimit(user.uid, body.perDay) });
      case 'approve':
        return reply({ request: await approveRequest(user, body.id, body.free === true) });
      case 'deny':
        await denyRequest(user.uid, body.id);
        return reply({ denied: true });
      case 'add-reference':
        return reply({ reference: await addReference(user.uid, body.path, body.name) });
      case 'remove-reference':
        await removeReference(user.uid, body.id);
        return reply({ removed: true });
      default:
        throw new HttpError(400, 'bad_action', 'Pedido inválido.');
    }
  } catch (err) {
    return errorResponse(err);
  }
}
