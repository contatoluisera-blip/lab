import { revokeByToken } from '@/lib/server/conector/conexao';

export const dynamic = 'force-dynamic';

/** A pessoa desconectou pelo Claude: o acesso deixa de valer aqui também. */
export async function POST(req: Request) {
  try {
    await revokeByToken(new URLSearchParams(await req.text()).get('token') || '');
    return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[conector] desconectar:', err instanceof Error ? err.message : err);
    return new Response(null, { status: 503, headers: { 'Retry-After': '5' } });
  }
}
