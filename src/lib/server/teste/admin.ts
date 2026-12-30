import { adminDb, adminStorage } from '@/lib/firebase/admin';
import { getAccountState } from '@/lib/accountState';
import { LeadRow, leadId, normalizeEmail } from '@/lib/server/leads';
import { TESTE_PERFIS, TESTE_TRAVAS, LeadTeste, TesteFunil } from '@/lib/teste';
import { TesteSessao, sessoes } from './sessao';

// O teste grátis visto pelo /admin/leads: o que a pessoa respondeu e até onde ela foi.

const CAMPOS = ['email', 'nome', 'whatsapp', 'perfil', 'trava', 'status', 'criadaEm', 'modo', 'descricao', 'formato', 'baixouEm', 'ofertaInicio', 'checkoutEm', 'checkoutPlano', 'uid'];
type Linha = LeadRow & { preListIds: string[] };
type Conta = { plano: string | null };

const partes = <T,>(lista: T[], n: number) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, i * n + n));

/** Quem fez o teste e assinou, por e-mail e por conta (no pagamento a pessoa pode ter usado outro e-mail). */
async function assinantes(testes: TesteSessao[]) {
  const por = new Map<string, Conta>();
  const guarda = (id: string, d: any) => {
    if (!d || (getAccountState(d).status === 'none' && !d.stripeSubscriptionId)) return;
    const conta = { plano: d.plan && d.plan !== 'free' ? String(d.plan) : null };
    por.set(id, conta);
    if (d.email) por.set(String(d.email).toLowerCase(), conta);
  };
  const usuarios = adminDb.collection('users');
  const emails = testes.map(t => t.email);
  const uids = [...new Set(testes.map(t => t.uid).filter(Boolean))] as string[];
  await Promise.all([
    ...partes(emails, 30).map(async grupo => (await usuarios.where('email', 'in', grupo).get()).docs.forEach((d: any) => guarda(d.id, d.data()))),
    ...uids.map(async uid => guarda(uid, (await usuarios.doc(uid).get()).data())),
  ]);
  return por;
}

function etapa(s: TesteSessao, assinou: boolean): TesteFunil {
  if (assinou) return 'assinou';
  if (s.checkoutEm) return 'pagamento';
  if (s.ofertaInicio) return 'oferta';
  if (s.status === 'pronta') return 'gerou';
  if (s.status === 'liberada') return 'cadastrou';
  return s.status === 'falha_prompt' || s.status === 'falha_imagem' ? 'falhou' : 'andamento';
}

/** Acrescenta os dados do teste a cada lead. Teste sem lead (o registro falhou na hora) também entra na lista. */
export async function juntaTestes(leads: Linha[]): Promise<Linha[]> {
  const testes = (await sessoes().select(...CAMPOS).get()).docs.map(d => d.data() as TesteSessao).filter(t => normalizeEmail(t.email));
  if (!testes.length) return leads;
  const contas = await assinantes(testes);
  const linhas = new Map(leads.map(l => [l.email, l]));

  for (const t of testes) {
    const conta = contas.get(t.email) || (t.uid ? contas.get(t.uid) : undefined);
    const teste: LeadTeste = {
      em: t.criadaEm, etapa: etapa(t, !!conta), baixou: !!t.baixouEm, plano: conta?.plano || t.checkoutPlano || null,
      perfil: TESTE_PERFIS.find(p => p.id === t.perfil)?.label || t.perfil || '',
      trava: TESTE_TRAVAS.find(x => x.id === t.trava)?.label || t.trava || '',
      modo: t.modo || null, formato: t.formato || null, ideia: t.descricao || '',
    };
    const antes = linhas.get(t.email) ?? {
      id: leadId(t.email), email: t.email, name: '', instagram: '', whatsapp: '', sources: [], keywords: [], campaign: '', ad: '',
      createdAt: t.criadaEm, lastSeenAt: t.criadaEm, marketingConsentAt: null, welcomeEmail: null, preListIds: [],
    };
    linhas.set(t.email, {
      ...antes, teste, name: antes.name || t.nome, whatsapp: antes.whatsapp || t.whatsapp || '',
      sources: antes.sources.includes('teste') ? antes.sources : [...antes.sources, 'teste'],
    });
  }
  return [...linhas.values()].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/**
 * Exclusão do lead: apaga os dados pessoais e os arquivos do teste. Fica só o registro sem nome de que
 * aquele e-mail já usou, para a exclusão não virar um segundo teste.
 */
export async function esqueceTeste(id: string) {
  const docs = (await sessoes().select('email').get()).docs.filter(d => d.data().email && leadId(d.data().email) === id);
  for (const d of docs) {
    for (const pasta of ['teste-inputs', 'teste-outputs']) await adminStorage.bucket().deleteFiles({ prefix: `${pasta}/${d.id}/` });
    await d.ref.update({
      email: '', nome: '', whatsapp: null, descricao: '', prompt: '', negativePrompt: null, decisoes: [],
      imagem: null, entradaPath: null, arquivosExpiram: null, tokenHash: '', excluidaEm: new Date().toISOString(),
    });
  }
  return docs.length > 0;
}
