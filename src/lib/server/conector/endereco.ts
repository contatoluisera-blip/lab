/**
 * Endereço da Creator Lab que recebeu o pedido. Na prévia e no computador é o próprio servidor; no resto, o site
 * oficial: o cabeçalho de host vem de fora e não pode escolher outro endereço.
 */
export function baseUrl(req: Request) {
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || new URL(req.url).host;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return `http://${host}`;
  if (/^[\w-]+\.netlify\.app$/.test(host)) return `https://${host}`;
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://labcreator.com.br').replace(/\/$/, '');
}

/** Endereço do conector. Um acesso só vale no endereço em que foi autorizado: o da prévia não abre o site oficial. */
export const resourceUrl = (base: string) => `${base}/api/mcp`;
/** Onde o Claude descobre como a pessoa faz login. */
export const resourceMetadataUrl = (base: string) => `${base}/.well-known/oauth-protected-resource/api/mcp`;
/** Permissão única do conector: ler a conta e fazer pedidos. */
export const SCOPE = 'creator-lab';
