import { SCOPE, baseUrl } from '@/lib/server/conector/endereco';

export const dynamic = 'force-dynamic';
// Sem cache: a resposta depende do endereço pedido, e uma cópia guardada com endereço falso mandaria outras pessoas para lá.

/** Ficha pública do login da Creator Lab, no formato que o Claude procura para saber como conectar. */
export function GET(req: Request) {
  const base = baseUrl(req);
  return Response.json({
    issuer: base,
    authorization_endpoint: `${base}/conectar`,
    token_endpoint: `${base}/api/oauth/token`,
    revocation_endpoint: `${base}/api/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    scopes_supported: [SCOPE],
  }, { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
}
