import { SCOPE, baseUrl, resourceUrl } from '@/lib/server/conector/endereco';

export const dynamic = 'force-dynamic';
// Sem cache: a resposta depende do endereço pedido, e uma cópia guardada com endereço falso mandaria outras pessoas para lá.

/** Diz ao Claude em qual login buscar o acesso do conector. Responde na raiz e em /api/mcp, os dois lugares onde ele procura. */
export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = ((await params).path || []).join('/');
  if (path && path !== 'api/mcp') return Response.json({ error: 'not_found' }, { status: 404 });
  const base = baseUrl(req);
  return Response.json({
    resource: resourceUrl(base), resource_name: 'Creator Lab', authorization_servers: [base], scopes_supported: [SCOPE], bearer_methods_supported: ['header'],
  }, { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
}
