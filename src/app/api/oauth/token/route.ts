import { HttpError } from '@/lib/server/auth';
import { OAuthError, exchangeCode, noteRefusal, refreshAccess } from '@/lib/server/conector/conexao';
import { baseUrl } from '@/lib/server/conector/endereco';

export const dynamic = 'force-dynamic';

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' } });

/** Onde o Claude troca a autorização da pessoa por um acesso temporário e depois o renova. */
export async function POST(req: Request) {
  const body = await req.text().catch(() => '');
  try {
    if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/x-www-form-urlencoded')) throw new OAuthError('invalid_request', 'Formato inválido.');
    const params = new URLSearchParams(body);
    const form: Record<string, string> = {};
    for (const [k, v] of params) {
      if (k in form) throw new OAuthError('invalid_request', 'Campo repetido.');
      form[k] = v;
    }
    if (form.grant_type === 'authorization_code') return reply(await exchangeCode(form, baseUrl(req)));
    if (form.grant_type === 'refresh_token') return reply(await refreshAccess(form, baseUrl(req)));
    throw new OAuthError('unsupported_grant_type', 'Tipo de pedido não aceito.');
  } catch (err) {
    await noteRefusal(body, err instanceof OAuthError ? err.reason || err.message : err instanceof HttpError ? err.code : 'erro interno');
    if (err instanceof OAuthError) return reply({ error: err.code, error_description: err.message }, 400);
    if (err instanceof HttpError && err.status < 500) return reply({ error: 'invalid_grant', error_description: err.message }, 400);
    console.error('[conector] login:', err instanceof Error ? err.message : err);
    return reply({ error: 'server_error', error_description: 'A Creator Lab não conseguiu responder agora.' }, 503);
  }
}
