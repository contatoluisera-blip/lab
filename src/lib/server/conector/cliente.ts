import { HttpError } from '@/lib/server/auth';

/*
 * Programas que podem pedir acesso à conta de alguém. Cada um se identifica por um endereço público com a própria
 * ficha (client ID metadata document). Só aceitamos fichas publicadas pela Anthropic: não existe cadastro aberto, e
 * o servidor nunca busca um endereço escolhido por um estranho.
 */
const TRUSTED_HOSTS = new Set(['claude.ai', 'claude.com']);
const FRESH_MS = 5 * 60_000;
/** Com a ficha fora do ar, a última lida ainda serve por este tempo. */
const STALE_MS = 24 * 60 * 60_000;
const MAX_BYTES = 32 * 1024;

export interface ConnectorClient { id: string; name: string; host: string; redirectUris: string[] }

const cache = new Map<string, { at: number; client: ConnectorClient }>();
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const unknownClient = () => new HttpError(400, 'invalid_client', 'Este programa não pode se conectar à Creator Lab. Comece a conexão pelo Claude.');

export const isLoopback = (url: URL) => url.protocol === 'http:' && LOOPBACK.has(url.hostname);
const parse = (raw: string) => { try { return new URL(raw); } catch { return null; } };

/** Lê e confere a ficha do programa. */
export async function loadClient(id: unknown): Promise<ConnectorClient> {
  const url = typeof id === 'string' && id.length <= 300 ? parse(id) : null;
  if (!url || url.href !== id || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.pathname === '/' || !TRUSTED_HOSTS.has(url.hostname)) throw unknownClient();
  const known = cache.get(id);
  if (known && Date.now() - known.at < FRESH_MS) return known.client;
  try {
    const res = await fetch(id, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } });
    const body = res.ok ? await res.text() : '';
    if (!body || body.length > MAX_BYTES) throw new Error(`ficha indisponível (${res.status})`);
    const doc = JSON.parse(body);
    const redirectUris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter((u: unknown): u is string => typeof u === 'string') : [];
    if (doc.client_id !== id || !redirectUris.length || (doc.token_endpoint_auth_method ?? 'none') !== 'none') throw new Error('ficha inválida');
    const name = typeof doc.client_name === 'string' ? doc.client_name.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    const client = { id, name: name || 'Claude', host: url.hostname, redirectUris };
    cache.set(id, { at: Date.now(), client });
    return client;
  } catch (e) {
    if (known && Date.now() - known.at < STALE_MS) return known.client;
    console.error('[conector] ficha do programa', e instanceof Error ? e.message : e);
    throw new HttpError(502, 'client_unavailable', 'Não foi possível confirmar que o pedido veio do Claude. Tente de novo em instantes.');
  }
}

/**
 * Endereço de volta pedido pelo programa. Precisa estar na ficha; só a porta pode variar, e só no próprio
 * computador, porque o Claude Code abre uma porta diferente a cada login.
 */
export function checkRedirect(client: ConnectorClient, raw: unknown): URL {
  const asked = typeof raw === 'string' && raw.length <= 500 ? parse(raw) : null;
  const allowed = !!asked && !asked.username && !asked.password && !asked.hash && client.redirectUris.some(item => {
    if (item === raw) return asked.protocol === 'https:' || isLoopback(asked);
    const listed = parse(item);
    return !!listed && isLoopback(listed) && isLoopback(asked) && listed.hostname === asked.hostname && listed.pathname === asked.pathname && listed.search === asked.search;
  });
  if (!asked || !allowed) throw new HttpError(400, 'invalid_redirect_uri', 'O endereço de volta deste pedido não é o do Claude. Por segurança, a conexão foi interrompida.');
  return asked;
}
