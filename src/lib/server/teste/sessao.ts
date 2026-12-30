import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import * as admin from 'firebase-admin';
import { cookies } from 'next/headers';
import { adminDb } from '@/lib/firebase/admin';
import { HttpError } from '@/lib/server/auth';
import { emailDescartavel, emailUnico, exigeSemConta, foneUnico, redeUnica } from '@/lib/server/teste/pessoa';
import { TESTE_DIAS_ARQUIVO, TESTE_OFERTA, TesteEstado, TesteFormato } from '@/lib/teste';

// Sessão do teste grátis: uma por e-mail (teste_sessoes/{hash do e-mail}). Só o servidor lê e grava:
// as regras do Firestore fecham tudo o que não está listado nelas.

export type TesteStatus =
  | 'liberada' | 'prompt' | 'falha_prompt'
  | 'imagem_fila' | 'imagem_envio' | 'imagem' | 'finalizando' | 'falha_imagem'
  | 'pronta';

export interface TesteSessao {
  email: string;
  nome: string;
  whatsapp: string | null;
  perfil: string;
  trava: string;
  status: TesteStatus;
  statusEm: string;
  criadaEm: string;
  tokenHash: string;
  consentimento: 'granted' | 'denied';
  tentativasPrompt: number;
  tentativasImagem: number;
  envios: number;
  naoAntes?: string | null;
  contouNoDia?: boolean;
  modo?: 'ideia' | 'desenho';
  descricao?: string;
  formato?: TesteFormato;
  prompt?: string;
  negativePrompt?: string | null;
  decisoes?: string[];
  entradaPath?: string | null;
  kieTaskId?: string | null;
  conferidaEm?: string | null;
  creditosKie?: number | null;
  /** `leve`: a cópia que a tela mostra (o original passa de 9 MB). Nulo = não deu para criar; a tela usa o original. */
  imagem?: { path: string; url: string; contentType: string; leve?: string | null } | null;
  prontaEm?: string | null;
  arquivosExpiram?: string | null;
  baixouEm?: string | null;
  ofertaInicio?: string | null;
  ofertaFim?: string | null;
  checkoutEm?: string | null;
  checkoutPlano?: string | null;
  uid?: string | null;
  vinculadaEm?: string | null;
  erro?: string | null;
}

export const MAX_TENTATIVAS = 3;
const COOKIE = 'cl_teste';
const COOKIE_DIAS = 90;
/** Prompt sem resposta por mais que isto: a função caiu no meio. */
const PROMPT_PARADO_MS = 4 * 60_000;
/** Cadastros por rede e por dia. Folgado: no celular, muita gente divide o mesmo endereço da operadora. */
const POR_REDE_DIA = 20;
/** Cadastros por dia do mesmo modelo de aparelho na mesma rede: segura quem limpa o navegador ou usa a aba anônima. */
const POR_APARELHO_DIA = 3;

export const agora = () => new Date().toISOString();
const sha = (v: string) => createHash('sha256').update(v).digest('hex');

export const testeAtivo = () => process.env.TESTE_ATIVO === '1';
/** Testes por dia (cada um custa cerca de R$ 0,80). */
const maxPorDia = () => { const n = Number(process.env.TESTE_MAX_DIA); return Number.isFinite(n) && n >= 0 && process.env.TESTE_MAX_DIA ? n : 100; };
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

export function exigeAtivo() {
  if (!testeAtivo()) throw new HttpError(503, 'teste_fechado', 'O teste grátis está fechado no momento.');
  if (!adminDb) throw new HttpError(503, 'server_misconfigured', 'O teste está indisponível agora. Tente de novo em instantes.');
}

export const sessoes = () => adminDb.collection('teste_sessoes') as admin.firestore.CollectionReference;
export const limites = () => adminDb.collection('teste_limites') as admin.firestore.CollectionReference;
export const idDoEmail = (email: string) => sha(emailUnico(email)).slice(0, 32);

// ── Cookie da sessão ─────────────────────────────────────────────────────────
async function gravaCookie(id: string, token: string) {
  (await cookies()).set(COOKIE, `${id}.${token}`, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: COOKIE_DIAS * 86400,
  });
}

/** Sessão deste aparelho, ou null. */
export async function sessaoAtual(): Promise<{ id: string; dados: TesteSessao } | null> {
  const [id, token] = ((await cookies()).get(COOKIE)?.value || '').split('.');
  if (!id || !token || !/^[a-f0-9]{32}$/.test(id)) return null;
  const dados = (await sessoes().doc(id).get()).data() as TesteSessao | undefined;
  if (!dados) return null;
  const a = Buffer.from(sha(token));
  const b = Buffer.from(dados.tokenHash || '');
  return a.length === b.length && timingSafeEqual(a, b) ? { id, dados } : null;
}

export async function exigeSessao() {
  const s = await sessaoAtual();
  if (!s) throw new HttpError(401, 'sem_sessao', 'Preencha o formulário para liberar o teste.');
  return s;
}

/** A pessoa já gastou o teste (ou está no meio dele)? Falha técnica não conta como uso. */
const jaComecou = (s: TesteSessao) => s.status !== 'liberada' && s.status !== 'falha_prompt';

export interface Cadastro {
  email: string; nome: string; whatsapp: string | null; perfil: string; trava: string;
  consentimento: 'granted' | 'denied'; ip: string | null; navegador: string | null;
}

/**
 * Abre a sessão do teste: uma por e-mail, por aparelho e por WhatsApp, e só para quem não tem conta.
 * Quem já começou só continua no mesmo aparelho, para ninguém ver o resultado de outra pessoa pelo e-mail.
 */
export async function abreSessao(c: Cadastro) {
  const id = idDoEmail(c.email);
  const atual = await sessaoAtual();
  if (atual && atual.id === id) return { id, nova: false };
  const usou = new HttpError(409, 'ja_usou', 'O teste grátis é um por pessoa, e este já foi usado.');
  if (atual && jaComecou(atual.dados)) throw usou;
  if (emailDescartavel(c.email)) throw new HttpError(400, 'email_descartavel', 'Use um e-mail seu, de verdade. E-mails temporários não liberam o teste.');
  await exigeSemConta(c.email);

  const token = randomBytes(24).toString('hex');
  const ref = sessoes().doc(id);
  const dia = hoje();
  const ip = c.ip && redeUnica(c.ip);
  const redeRef = ip ? limites().doc(`rede_${dia}_${sha(`${dia}:${ip}`).slice(0, 24)}`) : null;
  const aparelhoRef = ip && c.navegador ? limites().doc(`aparelho_${dia}_${sha(`${dia}:${ip}:${c.navegador}`).slice(0, 24)}`) : null;
  const telRef = c.whatsapp ? limites().doc(`tel_${sha(foneUnico(c.whatsapp)).slice(0, 32)}`) : null;

  await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const snap = await tx.get(ref);
    const rede = redeRef ? await tx.get(redeRef) : null;
    const aparelho = aparelhoRef ? await tx.get(aparelhoRef) : null;
    const tel = telRef ? await tx.get(telRef) : null;
    const antes = snap.data() as TesteSessao | undefined;
    if (antes && jaComecou(antes)) throw usou;
    if (tel?.exists && tel.data()?.sessao !== id) throw usou;
    const total = Number(rede?.data()?.total || 0);
    if (!antes && total >= POR_REDE_DIA) {
      throw new HttpError(429, 'muitos_da_rede', 'Muitos testes saíram desta rede hoje. Tente amanhã ou use outra conexão.');
    }
    const doAparelho = Number(aparelho?.data()?.total || 0);
    if (!antes && doAparelho >= POR_APARELHO_DIA) {
      throw new HttpError(429, 'muitos_do_aparelho', 'Este aparelho já liberou testes hoje. O teste grátis é um por pessoa.');
    }
    const dados: Partial<TesteSessao> = {
      email: c.email, nome: c.nome, whatsapp: c.whatsapp, perfil: c.perfil, trava: c.trava,
      tokenHash: sha(token), consentimento: c.consentimento,
      ...(antes ? {} : { status: 'liberada', statusEm: agora(), criadaEm: agora(), tentativasPrompt: 0, tentativasImagem: 0, envios: 0 }),
    };
    tx.set(ref, dados, { merge: true });
    if (redeRef && !antes) tx.set(redeRef, { total: total + 1, em: agora() });
    if (aparelhoRef && !antes) tx.set(aparelhoRef, { total: doAparelho + 1, em: agora() });
    if (telRef) tx.set(telRef, { sessao: id, em: agora() });
  });
  await gravaCookie(id, token);
  return { id, nova: true };
}

/**
 * Reserva a vez de escrever o prompt e conta o teste no limite do dia (só na primeira tentativa).
 * Dois cliques ao mesmo tempo: só um passa.
 */
export async function reservaPrompt(id: string, pedido: Pick<TesteSessao, 'modo' | 'descricao' | 'formato'>) {
  const ref = sessoes().doc(id);
  const diaRef = limites().doc(`dia_${hoje()}`);
  await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const s = (await tx.get(ref)).data() as TesteSessao | undefined;
    const dia = Number((await tx.get(diaRef)).data()?.total || 0);
    if (!s) throw new HttpError(401, 'sem_sessao', 'Preencha o formulário para liberar o teste.');
    const parado = s.status === 'prompt' && Date.now() - Date.parse(s.statusEm) > PROMPT_PARADO_MS;
    if (jaComecou(s) && !parado) throw new HttpError(409, 'ja_comecou', 'O seu teste já está em andamento.');
    if (s.tentativasPrompt >= MAX_TENTATIVAS) throw new HttpError(429, 'sem_tentativas', 'O teste falhou algumas vezes seguidas. Fale com a gente pelo contato@luisera.com.br.');
    if (!s.contouNoDia && dia >= maxPorDia()) {
      throw new HttpError(429, 'dia_cheio', 'As vagas de teste de hoje acabaram. Seu cadastro está guardado: volte amanhã e o teste continua liberado.');
    }
    tx.update(ref, { ...pedido, status: 'prompt', statusEm: agora(), erro: null, contouNoDia: true, tentativasPrompt: s.tentativasPrompt + 1 });
    if (!s.contouNoDia) tx.set(diaRef, { total: dia + 1, em: agora() });
  });
}

export const mudaStatus = (id: string, status: TesteStatus, extra: Partial<TesteSessao> = {}) =>
  sessoes().doc(id).update({ status, statusEm: agora(), ...extra });

// ── Oferta de 10 minutos ─────────────────────────────────────────────────────
/** Começa a contar na primeira vez que a oferta aparece. Atualizar a página não reinicia. */
export async function iniciaOferta(id: string): Promise<string> {
  const ref = sessoes().doc(id);
  return adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const s = (await tx.get(ref)).data() as TesteSessao | undefined;
    if (!s || s.status !== 'pronta') throw new HttpError(409, 'sem_resultado', 'A condição aparece quando o seu teste termina.');
    if (s.ofertaFim) return s.ofertaFim;
    const inicio = Date.now();
    const fim = new Date(inicio + TESTE_OFERTA.minutos * 60_000).toISOString();
    tx.update(ref, { ofertaInicio: new Date(inicio).toISOString(), ofertaFim: fim });
    return fim;
  });
}

export const ofertaValida = (s: TesteSessao) => !!s.ofertaFim && Date.now() <= Date.parse(s.ofertaFim);

export const arquivosAte = () => new Date(Date.now() + TESTE_DIAS_ARQUIVO * 86400_000).toISOString();

// ── O que a tela pode ver ────────────────────────────────────────────────────
export function estadoPublico(s: TesteSessao | null): TesteEstado {
  if (!s) return { etapa: 'formulario', agora: agora() };
  const parado = s.status === 'prompt' && Date.now() - Date.parse(s.statusEm) > PROMPT_PARADO_MS;
  const etapa: TesteEstado['etapa'] =
    s.status === 'liberada' ? 'criar'
      : s.status === 'prompt' ? (parado ? 'falha_prompt' : 'escrevendo')
        : s.status === 'falha_prompt' || s.status === 'falha_imagem' ? s.status
          : s.status === 'pronta' ? 'pronto' : 'gerando';
  return {
    etapa, nome: s.nome, email: s.email, modo: s.modo, descricao: s.descricao, formato: s.formato,
    prompt: s.prompt, decisoes: s.decisoes, imagemUrl: s.imagem?.leve || s.imagem?.url,
    erro: s.erro || (parado ? 'A escrita do prompt foi interrompida. Tente de novo.' : null),
    podeTentar: etapa === 'falha_prompt' ? s.tentativasPrompt < MAX_TENTATIVAS : etapa === 'falha_imagem' ? s.tentativasImagem < MAX_TENTATIVAS : undefined,
    oferta: s.ofertaFim ? { fim: s.ofertaFim } : null,
    agora: agora(),
  };
}
