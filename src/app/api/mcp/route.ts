import { createMcpHandler } from '@modelcontextprotocol/server';
import { HttpError } from '@/lib/server/auth';
import { ExpiredKey } from '@/lib/server/conector/chaves';
import { requireCaller } from '@/lib/server/conector/conexao';
import { SCOPE, baseUrl, resourceMetadataUrl } from '@/lib/server/conector/endereco';
import { buildConnector } from '@/lib/server/conector/mcp';

export const dynamic = 'force-dynamic';

/**
 * Conector da Creator Lab para o Claude (protocolo MCP, sem sessão). O acesso, por login ou chave de API, vai no cabeçalho.
 * Cada requisição confere o acesso e monta um servidor só para aquela conta.
 */
async function handle(req: Request) {
  // Aberto no navegador, este endereço não tem o que mostrar: leva à tela que explica como conectar.
  if (req.method === 'GET' && req.headers.get('accept')?.includes('text/html')) {
    return new Response(null, { status: 303, headers: { Location: `${baseUrl(req)}/dashboard/conector/conexao#conectar`, 'Cache-Control': 'no-store' } });
  }
  try {
    // Chave vencida não abre nada, mas o conector responde: é assim que a conversa recebe o link de renovar.
    const access = await requireCaller(req).catch(e => { if (e instanceof ExpiredKey) return e; throw e; });
    const handler = createMcpHandler(() => buildConnector(access, baseUrl(req)), {
      onerror: e => console.error('[conector] protocolo:', e.message),
    });
    return await handler.fetch(req);
  } catch (err) {
    const known = err instanceof HttpError ? err : null;
    if (!known) console.error('[conector] erro inesperado:', err instanceof Error ? err.message : err);
    const status = known?.status ?? 500;
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32000, message: known?.message ?? 'A Creator Lab não conseguiu responder agora.' } },
      // Este cabeçalho é o que faz o Claude oferecer o login.
      { status, headers: status === 401 ? { 'WWW-Authenticate': `Bearer ${req.headers.get('authorization') ? 'error="invalid_token", ' : ''}resource_metadata="${resourceMetadataUrl(baseUrl(req))}", scope="${SCOPE}"` } : {} },
    );
  }
}

export { handle as GET, handle as POST, handle as DELETE };
