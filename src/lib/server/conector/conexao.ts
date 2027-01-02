import * as admin from 'firebase-admin';
import { createHash, randomBytes } from 'crypto';
import { adminAuth, adminDb } from '@/lib/firebase/admin';
import { AuthedUser, HttpError } from '@/lib/server/auth';
import { CHAT_APPROVAL_DEFAULT, CONNECTOR_LIMITS } from '@/lib/conector';
import { KeyCaller, StoredKey, StoredLogin, assertConnectorAccess, hashKey, isLive, keys, listKeys, requireKey, revokeKey, toCaller } from './chaves';
import { checkRedirect, isLoopback, loadClient } from './cliente';
import { SCOPE, baseUrl, resourceUrl } from './endereco';
import { denyRequestsOfKey } from './pedidos';

/*
 * Conexão por login (OAuth 2.1 com PKCE), no lugar de copiar uma chave:
 * 1. o Claude abre /conectar; a pessoa entra na conta dela e permite (`authorize`);
 * 2. o Claude troca o código, que vale uma vez e por minutos, pelos acessos (`exchangeCode`);
 * 3. o acesso de uso vence em uma hora e é renovado com outro, que também muda a cada uso (`refreshAccess`).
 * Renovar com um acesso já trocado indica cópia: a conexão inteira cai. Trocar a senha ou bloquear a conta também
 * derruba, na renovação seguinte.
 */
const codes = () => adminDb.collection('api_codes') as admin.firestore.CollectionReference;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CODE_MS = 5 * MINUTE;
const ACCESS_MS = 60 * MINUTE;
/** Sem uso por este tempo, a conexão vence. */
const IDLE_MS = 30 * DAY;
/** Mesmo em uso, a pessoa autoriza de novo depois disso. */
export const CONNECTION_DAYS = 90;
/** Duas janelas do Claude podem renovar ao mesmo tempo com o mesmo acesso: neste intervalo não é tratado como cópia. */
const REUSE_GRACE_MS = MINUTE;
const KEEP = { access: 10, refresh: 20 };

const TOKEN_FORMAT = /^cl_(at|rt)_([a-f0-9]{64})_[A-Za-z0-9_-]{43}$/;
const CODE_FORMAT = /^cl_ac_[A-Za-z0-9_-]{43}$/;
const CHALLENGE_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_FORMAT = /^[A-Za-z0-9._~-]{43,128}$/;

const secret = () => randomBytes(32).toString('base64url');
const iso = (ms: number) => new Date(ms).toISOString();

/** Erro no formato que o protocolo manda responder ao programa. */
export class OAuthError extends Error {
  /** `reason`: o que não bateu. Fica só no nosso registro (ver `noteRefusal`), nunca na resposta. */
  constructor(readonly code: string, message: string, readonly reason = '') { super(message); }
}
const badGrant = (message = 'Autorização inválida ou vencida. Conecte de novo.', reason = '') => new OAuthError('invalid_grant', message, reason);

interface StoredCode {
  uid: string;
  email: string | null;
  clientId: string;
  clientName: string;
  redirectUri: string;
  challenge: string;
  resource: string;
  chatApproval: boolean;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  connectionId: string | null;
  /** Última recusa na troca deste código, para descobrir por que uma conexão não fechou. */
  refusedAt?: string;
  refusal?: string;
}

/**
 * Anota na permissão o motivo de uma recusa. Sem isso, "o Claude não chamou" e "chamou e foi recusado" parecem iguais.
 * Só grava se o pedido trouxer um código que existe: quem não recebeu uma permissão não escreve nada no banco.
 */
export async function noteRefusal(body: string, reason: string) {
  const code = body.match(/cl_ac_[A-Za-z0-9_-]{43}/)?.[0];
  if (code) await codes().doc(hashKey(code)).update({ refusedAt: iso(Date.now()), refusal: reason.slice(0, 120) }).catch(() => {});
}

/** O que o Claude manda na abertura de /conectar, conferido. Nada aqui depende de quem está logado. */
export async function readAuthorization(raw: Record<string, unknown>, base: string) {
  const client = await loadClient(raw.client_id);
  const redirect = checkRedirect(client, raw.redirect_uri);
  const broken = (message: string) => new HttpError(400, 'invalid_request', `${message} Comece a conexão de novo pelo Claude.`);
  if (raw.response_type !== 'code') throw broken('Pedido de conexão incompleto.');
  if (raw.code_challenge_method !== 'S256' || typeof raw.code_challenge !== 'string' || !CHALLENGE_FORMAT.test(raw.code_challenge)) throw broken('Pedido de conexão sem a proteção obrigatória.');
  if (raw.state !== undefined && (typeof raw.state !== 'string' || raw.state.length > 2048)) throw broken('Pedido de conexão inválido.');
  if (!sameResource(raw.resource, resourceUrl(base))) throw broken('Este pedido é para outro endereço.');
  return { client, redirect, redirectUri: raw.redirect_uri as string, challenge: raw.code_challenge, state: raw.state as string | undefined };
}
type Authorization = Awaited<ReturnType<typeof readAuthorization>>;

/** O Claude diz para qual conector quer o acesso. Sem dizer, só existe um; dizendo outro, é erro. */
const sameResource = (asked: unknown, resource: string) => asked === undefined || asked === null || (typeof asked === 'string' && asked.replace(/\/$/, '') === resource);

function goBack(a: Authorization, base: string, params: Record<string, string>) {
  const url = new URL(a.redirect.href);
  for (const [k, v] of Object.entries({ ...params, ...(a.state !== undefined ? { state: a.state } : {}), iss: base })) url.searchParams.set(k, v);
  return url.href;
}

/** O que a tela mostra antes de a pessoa decidir. */
export const describeAuthorization = (a: Authorization) => ({
  name: a.client.name, verifiedBy: a.client.host, returnsTo: a.redirect.hostname, thisComputer: isLoopback(a.redirect),
});

export const denyAuthorization = (a: Authorization, base: string) => goBack(a, base, { error: 'access_denied' });

/** A pessoa permitiu, logada. Devolve o endereço de volta ao Claude com o código de uso único. */
export async function authorize(user: AuthedUser, a: Authorization, base: string, chatApproval: boolean) {
  await assertConnectorAccess(user);
  await assertRoom(user.uid);
  const old = await codes().where('uid', '==', user.uid).get();
  await Promise.all(old.docs.filter(d => Date.parse((d.data() as StoredCode).expiresAt) < Date.now() - DAY).map(d => d.ref.delete().catch(() => {})));
  const code = `cl_ac_${secret()}`;
  const at = Date.now();
  const data: StoredCode = {
    uid: user.uid, email: user.email, clientId: a.client.id, clientName: a.client.name, redirectUri: a.redirectUri, challenge: a.challenge,
    resource: resourceUrl(base), chatApproval, createdAt: iso(at), expiresAt: iso(at + CODE_MS), usedAt: null, connectionId: null,
  };
  await codes().doc(hashKey(code)).create(data);
  return goBack(a, base, { code });
}

async function assertRoom(uid: string) {
  if ((await listKeys(uid)).filter(k => k.kind === 'login').length >= CONNECTOR_LIMITS.connections) {
    throw new HttpError(429, 'too_many_connections', `Você já tem ${CONNECTOR_LIMITS.connections} conexões. Desconecte uma em Conexão e segurança e tente de novo.`);
  }
}

/** Conta bloqueada ou senha trocada depois da autorização: a conexão não continua. */
async function accountStillTrusts(uid: string, authorizedAt: string) {
  try {
    const account = await adminAuth.getUser(uid);
    // O Firebase guarda este horário sem os milésimos.
    return !account.disabled && Date.parse(account.tokensValidAfterTime || account.metadata.creationTime) <= Date.parse(authorizedAt);
  } catch (e) {
    if ((e as { code?: string })?.code === 'auth/user-not-found') return false;
    throw e;
  }
}

/** Um par novo de acessos, com o que fica guardado (resumos) e o que vai para o Claude. */
function issue(id: string, login: StoredLogin) {
  const at = Date.now();
  const end = Date.parse(login.expiresAt);
  const access = `cl_at_${id}_${secret()}`;
  const refresh = `cl_rt_${id}_${secret()}`;
  const accessEnd = Math.min(at + ACCESS_MS, end);
  const stored: StoredLogin = {
    ...login,
    access: [...login.access.filter(t => Date.parse(t.expiresAt) > at), { hash: hashKey(access), expiresAt: iso(accessEnd) }].slice(-KEEP.access),
    refresh: [...login.refresh.filter(t => Date.parse(t.expiresAt) > at), { hash: hashKey(refresh), expiresAt: iso(Math.min(at + IDLE_MS, end)), usedAt: null }].slice(-KEEP.refresh),
  };
  return { stored, reply: { access_token: access, token_type: 'Bearer', expires_in: Math.max(1, Math.floor((accessEnd - at) / 1000)), refresh_token: refresh, scope: SCOPE } };
}

async function dropConnection(uid: string, id: string, why: string) {
  console.warn('[conector] conexão derrubada:', why, id.slice(0, 8));
  await revokeKey(uid, id).catch(() => {});
  await denyRequestsOfKey(uid, id).catch(() => {});
}

type Form = Record<string, string | undefined>;

/** Troca o código pelos acessos. Usar o mesmo código duas vezes derruba a conexão que ele criou. */
export async function exchangeCode(form: Form, base: string) {
  const { code = '', code_verifier: verifier = '' } = form;
  if (!CODE_FORMAT.test(code)) throw badGrant();
  const ref = codes().doc(hashKey(code));
  const found = (await ref.get()).data() as StoredCode | undefined;
  if (!found) throw badGrant();
  const wrong = [
    (!VERIFIER_FORMAT.test(verifier) || createHash('sha256').update(verifier).digest('base64url') !== found.challenge) && 'prova',
    found.clientId !== form.client_id && 'programa',
    found.redirectUri !== form.redirect_uri && 'volta',
    (found.resource !== resourceUrl(base) || !sameResource(form.resource, found.resource)) && 'endereço do conector',
  ].filter(Boolean);
  if (wrong.length) throw badGrant(undefined, `não bateu: ${wrong.join(', ')}`);
  const user = { uid: found.uid, email: found.email };
  await assertConnectorAccess(user);
  if (!(await accountStillTrusts(found.uid, found.createdAt))) throw badGrant(undefined, 'senha trocada ou conta bloqueada');

  const id = randomBytes(32).toString('hex');
  const result = await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const data = (await tx.get(ref)).data() as StoredCode | undefined;
    if (!data) throw badGrant();
    if (data.usedAt) return { reused: data.connectionId };
    if (Date.parse(data.expiresAt) <= Date.now()) throw badGrant(undefined, 'código vencido');
    const at = Date.now();
    const { stored, reply } = issue(id, {
      clientId: data.clientId, resource: data.resource, authorizedAt: data.createdAt, expiresAt: iso(at + CONNECTION_DAYS * DAY), access: [], refresh: [],
    });
    const connection: StoredKey = {
      uid: data.uid, email: data.email, name: data.clientName, prefix: '', createdAt: iso(at), lastUsedAt: null, revokedAt: null, login: stored,
      chatApproval: { ...CHAT_APPROVAL_DEFAULT, enabled: data.chatApproval },
    };
    tx.create(keys().doc(id), connection);
    tx.update(ref, { usedAt: iso(at), connectionId: id });
    return { reply };
  });
  if (!('reply' in result)) {
    if (result.reused) await dropConnection(found.uid, result.reused, 'código usado de novo');
    throw badGrant(undefined, 'código usado de novo');
  }
  return result.reply;
}

/** Renova o acesso. O acesso de renovação muda a cada uso. */
export async function refreshAccess(form: Form, base: string) {
  const token = form.refresh_token || '';
  const [, type, id] = token.match(TOKEN_FORMAT) || [];
  if (type !== 'rt') throw badGrant();
  const ref = keys().doc(id);
  const hash = hashKey(token);
  const check = (data: StoredKey | undefined) => {
    const entry = data?.login?.refresh.find(t => t.hash === hash);
    if (!data?.login || !entry || data.revokedAt || data.login.clientId !== form.client_id || data.login.resource !== resourceUrl(base) || !sameResource(form.resource, data.login.resource)) throw badGrant();
    const at = Date.now();
    if (Date.parse(data.login.expiresAt) <= at || Date.parse(entry.expiresAt) <= at) throw badGrant('A conexão venceu. Conecte de novo.');
    return { data, login: data.login, entry };
  };
  const first = check((await ref.get()).data() as StoredKey | undefined);
  const { uid, email } = first.data;
  await assertConnectorAccess({ uid, email });
  if (!(await accountStillTrusts(uid, first.login.authorizedAt))) {
    await dropConnection(uid, id, 'senha trocada ou conta bloqueada');
    throw badGrant('O acesso desta conta mudou. Conecte de novo.');
  }
  const reply = await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const { login, entry } = check((await tx.get(ref)).data() as StoredKey | undefined);
    if (entry.usedAt && Date.now() - Date.parse(entry.usedAt) > REUSE_GRACE_MS) return null;
    const marked = login.refresh.map(t => (t.hash === hash && !t.usedAt ? { ...t, usedAt: iso(Date.now()) } : t));
    const next = issue(id, { ...login, refresh: marked });
    tx.update(ref, { login: next.stored });
    return next.reply;
  });
  if (!reply) {
    await dropConnection(uid, id, 'acesso de renovação usado de novo');
    throw badGrant('Por segurança, a conexão foi encerrada. Conecte de novo.');
  }
  return reply;
}

/** O Claude avisa que a pessoa saiu por lá. Acesso desconhecido não é erro: já não vale mesmo. */
export async function revokeByToken(token: string) {
  const [, , id] = token.match(TOKEN_FORMAT) || [];
  if (!id) return;
  const data = (await keys().doc(id).get()).data() as StoredKey | undefined;
  const hash = hashKey(token);
  if (!data?.login || data.revokedAt || ![...data.login.access, ...data.login.refresh].some(t => t.hash === hash)) return;
  await revokeKey(data.uid, id);
  await denyRequestsOfKey(data.uid, id);
}

/** Quem está chamando o conector: conexão por login ou chave de API. */
export async function requireCaller(req: Request): Promise<KeyCaller> {
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1] || '';
  if (!token.startsWith('cl_at_')) return requireKey(req);
  const invalid = new HttpError(401, 'invalid_token', 'O acesso venceu ou foi desconectado. Conecte a Creator Lab de novo.');
  const [, type, id] = token.match(TOKEN_FORMAT) || [];
  if (type !== 'at') throw invalid;
  const snap = await keys().doc(id).get();
  const data = snap.data() as StoredKey | undefined;
  const hash = hashKey(token);
  if (!data?.login || !isLive(data) || data.login.resource !== resourceUrl(baseUrl(req))) throw invalid;
  if (!data.login.access.some(t => t.hash === hash && Date.parse(t.expiresAt) > Date.now())) throw invalid;
  const user = { uid: data.uid, email: data.email };
  await assertConnectorAccess(user);
  return toCaller(snap, data, user);
}
