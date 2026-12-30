import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { HttpError } from '@/lib/server/auth';
import { errorResponse } from '@/lib/server/tool';
import { normalizeEmail, upsertLead } from '@/lib/server/leads';
import { sendMetaEvent } from '@/lib/server/meta';
import { abreSessao, exigeAtivo } from '@/lib/server/teste/sessao';
import { TESTE_PERFIS, TESTE_TRAVAS } from '@/lib/teste';

export const dynamic = 'force-dynamic';

const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** WhatsApp brasileiro com DDD, só números com o 55. Vazio = não informado; null = inválido. */
function whatsapp(v: unknown): string | null {
  const n = texto(v, 30).replace(/\D/g, '').replace(/^0+/, '');
  if (!n) return '';
  const local = n.length > 11 && n.startsWith('55') ? n.slice(2) : n;
  return /^[1-9]\d9?\d{8}$/.test(local) ? `55${local}` : null;
}

/** Formulário do teste grátis: registra o lead e libera um teste neste aparelho. */
export async function POST(req: Request) {
  try {
    exigeAtivo();
    const body = await req.json().catch(() => ({}));
    // Campo invisível preenchido: robô. Responde como se tivesse dado certo e não libera nada.
    if (body.website) return NextResponse.json({ success: true });

    const nome = texto(body.nome, 120);
    const email = normalizeEmail(body.email);
    const fone = whatsapp(body.whatsapp);
    if (nome.length < 2 || !email) throw new HttpError(400, 'dados', 'Preencha seu nome e um e-mail válido.');
    if (fone === null) throw new HttpError(400, 'whatsapp', 'Confira o WhatsApp: precisa ter o DDD e o número. Ou deixe em branco.');
    const perfil = TESTE_PERFIS.find(p => p.id === body.perfil);
    const trava = TESTE_TRAVAS.find(t => t.id === body.trava);
    if (!perfil || !trava) throw new HttpError(400, 'dados', 'Responda as duas perguntas rápidas para liberar o teste.');
    if (body.termos !== true) throw new HttpError(400, 'termos', 'Aceite os termos de uso e a política de privacidade para continuar.');

    const consentimento = body.marketing?.consent === 'granted' ? 'granted' as const : 'denied' as const;
    const ip = req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
    const sessao = await abreSessao({ email, nome, whatsapp: fone || null, perfil: perfil.id, trava: trava.id, consentimento, ip, navegador: req.headers.get('user-agent') });

    const novidades = body.novidades === true;
    await upsertLead({
      email, name: nome, source: 'teste', whatsapp: fone || undefined, tool: 'teste-gratis',
      attribution: body.marketing?.attribution, consent: consentimento,
      marketingConsent: novidades,
      // Sem o aceite das novidades, a pessoa não entra na lista de e-mails.
      skipSegment: !novidades,
    }).catch(e => console.error('[teste] falha ao registrar o lead', e));

    const eventId = randomUUID();
    if (sessao.nova && consentimento === 'granted') {
      await sendMetaEvent({
        name: 'Lead', eventId, email, fbp: body.marketing?.fbp, fbc: body.marketing?.fbc, ip,
        userAgent: req.headers.get('user-agent'), sourceUrl: `${req.headers.get('origin') || ''}/teste`, contentName: 'teste-gratis',
      });
    }
    return NextResponse.json({ success: true, eventId });
  } catch (error) {
    return errorResponse(error);
  }
}
