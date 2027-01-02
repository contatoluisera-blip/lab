import * as admin from 'firebase-admin';
import { createHash, randomBytes } from 'crypto';
import { adminDb, isAdminReady } from '@/lib/firebase/admin';
import { AuthedUser, HttpError, isTeamMember } from '@/lib/server/auth';
import { ACCOUNT_PER_DAY_DEFAULT, AccountLimit, CHAT_APPROVAL_DEFAULT, CONNECTOR_LIMITS, ChatApproval, ConnectorKey, KEY_RENEW_DAYS, KEY_VALIDITY, renewCode } from '@/lib/conector';

/*
 * Acessos ao conector: chaves de API e conexões por login (ver `conexao.ts`), na mesma coleção, com a mesma regra de
 * aprovação no chat. O banco guarda só o resumo (sha256) dos segredos: quem ler o banco não consegue usá-los. O id
 * do documento é o resumo da chave ou, na conexão por login, um número sorteado. Coleção fechada nas regras.
 */
export const keys = () => adminDb.collection('api_keys') as admin.firestore.CollectionReference;
/** Escolhas da conta inteira. Hoje só o teto por dia. Coleção fechada nas regras. */
const accounts = () => adminDb.collection('api_accounts') as admin.firestore.CollectionReference;
const PREFIX = 'cl_live_';
const KEY_FORMAT = /^cl_live_[A-Za-z0-9_-]{43}$/;
/** Grava o último uso no máximo uma vez por minuto. */
const TOUCH_MS = 60_000;
const HOUR_MS = 3_600_000;
/** Chaves criadas antes de existir o prazo valem isto a partir da criação: nenhuma chave fica sem vencer. */
const OLD_KEY_MS = 90 * 24 * HOUR_MS;

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

/** Conexão por login: o que o Claude recebe vence sozinho e é trocado de tempos em tempos. */
export interface StoredLogin {
  clientId: string;
  /** Endereço do conector em que vale. */
  resource: string;
  authorizedAt: string;
  /** Depois disso, a pessoa autoriza de novo. */
  expiresAt: string;
  access: { hash: string; expiresAt: string }[];
  /** `usedAt`: já trocado. Guardado para perceber quando alguém tenta usar de novo. */
  refresh: { hash: string; expiresAt: string; usedAt: string | null }[];
}

export interface StoredKey {
  uid: string;
  email: string | null;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  /** Só nas chaves: quando vence, pelo prazo escolhido ao criar ou ao renovar. */
  expiresAt?: string;
  /** Só nas chaves: última renovação. */
  renewedAt?: string;
  /** Só nas conexões por login. */
  login?: StoredLogin;
  /** Sem o campo = desligada (chaves criadas antes da aprovação no chat). */
  chatApproval?: ChatApproval;
  /** Créditos aprovados no chat no dia `day`. Num dia novo, recomeça do zero. */
  chatSpend?: { day: string; credits: number };
}

/** Dia no horário de Brasília, para o limite virar à meia-noite de quem usa. */
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
export const chatRule = (k: StoredKey): ChatApproval => k.chatApproval ?? CHAT_APPROVAL_DEFAULT;
export const chatSpentToday = (k: StoredKey) => (k.chatSpend?.day === today() ? k.chatSpend.credits : 0);

/**
 * Teto da conta e o que já foi aprovado hoje no chat. A soma vem dos próprios acessos, que nunca são apagados: tirar
 * uma conexão e criar outra não abre espaço novo. Com `tx`, vale junto com a decisão.
 */
export async function accountLimit(uid: string, tx?: admin.firestore.Transaction): Promise<AccountLimit> {
  const choice = accounts().doc(uid);
  const all = keys().where('uid', '==', uid);
  const [own, used] = await Promise.all([tx ? tx.get(choice) : choice.get(), tx ? tx.get(all) : all.get()]);
  return {
    perDay: (own.data() as { perDay?: number } | undefined)?.perDay ?? ACCOUNT_PER_DAY_DEFAULT,
    spentToday: used.docs.reduce((sum, d) => sum + chatSpentToday(d.data() as StoredKey), 0),
  };
}

export interface KeyCaller {
  user: AuthedUser;
  keyId: string;
  keyName: string;
  chatApproval: ChatApproval;
  chatSpentToday: number;
}

/**
 * Chave certa, mas vencida. Não abre a conta: serve só para o conector explicar o que houve e mandar o link de
 * renovar, em vez de sumir da conversa (ver `mcp.ts`).
 */
export class ExpiredKey extends HttpError {
  constructor(readonly keyName: string, readonly expiredAt: string, readonly code16: string) {
    super(401, 'expired_key', 'Esta chave venceu. Renove na Creator Lab.');
  }
}

/** Protótipo: o conector funciona só para contas da equipe. Abrir para clientes = mudar só aqui. */
export async function assertConnectorAccess(user: AuthedUser) {
  if (!(await isTeamMember(user))) throw new HttpError(403, 'connector_closed', 'O conector ainda está em teste e não foi liberado para a sua conta.');
}

export const expiresAt = (k: StoredKey) => k.login?.expiresAt ?? k.expiresAt ?? new Date(Date.parse(k.createdAt) + OLD_KEY_MS).toISOString();

/** Cancelado, vencido ou, na conexão por login, parado até o último acesso vencer: não serve mais e some da tela. */
export const isLive = (k: StoredKey) => {
  const at = new Date().toISOString();
  if (k.revokedAt || expiresAt(k) <= at) return false;
  return !k.login || k.login.refresh.some(t => !t.usedAt && t.expiresAt > at) || k.login.access.some(t => t.expiresAt > at);
};

/** Chave vencida há pouco e não cancelada: a pessoa, logada, pode pôr para valer de novo. */
const canRenew = (k: StoredKey) => {
  const end = Date.parse(expiresAt(k));
  return !k.login && !k.revokedAt && end <= Date.now() && end > Date.now() - KEY_RENEW_DAYS * 24 * HOUR_MS;
};

const validityHours = (k: StoredKey) => {
  const hours = Math.round((Date.parse(expiresAt(k)) - Date.parse(k.renewedAt ?? k.createdAt)) / HOUR_MS);
  return KEY_VALIDITY.find(v => v.hours === hours)?.hours ?? null;
};

const publicKey = (id: string, k: StoredKey): ConnectorKey => ({
  id, kind: k.login ? 'login' : 'key', name: k.name, prefix: k.prefix, expiresAt: expiresAt(k), createdAt: k.createdAt, lastUsedAt: k.lastUsedAt,
  chatApproval: chatRule(k), chatSpentToday: chatSpentToday(k), validityHours: k.login ? null : validityHours(k),
});

export async function listKeys(uid: string): Promise<ConnectorKey[]> {
  const snap = await keys().where('uid', '==', uid).get();
  return snap.docs
    .filter(d => isLive(d.data() as StoredKey))
    .map(d => publicKey(d.id, d.data() as StoredKey))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Vencidas que ainda dá para renovar, da que venceu por último para a mais antiga. */
export async function listExpiredKeys(uid: string): Promise<ConnectorKey[]> {
  const snap = await keys().where('uid', '==', uid).get();
  return snap.docs
    .filter(d => canRenew(d.data() as StoredKey))
    .map(d => publicKey(d.id, d.data() as StoredKey))
    .sort((a, b) => b.expiresAt.localeCompare(a.expiresAt));
}

const readValidity = (rawHours: unknown) => {
  const validity = KEY_VALIDITY.find(v => v.hours === rawHours);
  if (!validity) throw new HttpError(400, 'bad_validity', 'Escolha por quanto tempo a chave vale.');
  return validity.hours * HOUR_MS;
};

async function assertRoomForKey(uid: string) {
  if ((await listKeys(uid)).filter(k => k.kind === 'key').length >= CONNECTOR_LIMITS.keys) {
    throw new HttpError(429, 'too_many_keys', `Você já tem ${CONNECTOR_LIMITS.keys} chaves valendo. Cancele uma antes.`);
  }
}

/** A chave do link de renovar, só entre as da própria pessoa. */
export async function findKeyToRenew(uid: string, code: unknown) {
  const missing = new HttpError(404, 'key_missing', `Não encontramos esta chave na sua conta. Ela pode ser de outra conta, ter sido cancelada ou ter vencido há mais de ${KEY_RENEW_DAYS} dias. Nesse caso, crie outra.`);
  if (typeof code !== 'string' || !/^[a-f0-9]{16}$/.test(code)) throw missing;
  const found = (await keys().where('uid', '==', uid).get()).docs.find(d => renewCode(d.id) === code);
  const data = found?.data() as StoredKey | undefined;
  if (!found || !data || data.login || !(isLive(data) || canRenew(data))) throw missing;
  return { key: publicKey(found.id, data), live: isLive(data) };
}

/**
 * Põe a mesma chave para valer de novo, com prazo novo: quem já conectou não precisa trocar nada no Claude.
 * Chamada só pela tela, com o login da pessoa. Uma chave não renova a si mesma.
 */
export async function renewKey(uid: string, code: unknown, rawHours: unknown) {
  const ms = readValidity(rawHours);
  const { key, live } = await findKeyToRenew(uid, code);
  if (live) return key; // dois cliques, ou já renovada em outra aba
  await assertRoomForKey(uid);
  const ref = keys().doc(key.id);
  return adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const data = (await tx.get(ref)).data() as StoredKey | undefined;
    if (!data || data.uid !== uid || !canRenew(data)) throw new HttpError(409, 'key_changed', 'Esta chave mudou agora há pouco. Recarregue a página.');
    const at = Date.now();
    const change = { renewedAt: new Date(at).toISOString(), expiresAt: new Date(at + ms).toISOString() };
    tx.update(ref, change);
    return publicKey(ref.id, { ...data, ...change });
  });
}

/**
 * Cria a chave e devolve o texto inteiro: é a única vez que ele existe fora das mãos da pessoa.
 * O texto são 32 bytes sorteados pelo gerador seguro do sistema (256 bits): não dá para adivinhar nem derivar de outra.
 */
export async function createKey(user: AuthedUser, rawName: unknown, rawHours: unknown) {
  const name = (typeof rawName === 'string' ? rawName.replace(/\s+/g, ' ').trim() : '').slice(0, CONNECTOR_LIMITS.keyName);
  if (!name) throw new HttpError(400, 'missing_name', 'Dê um nome para a chave.');
  const ms = readValidity(rawHours);
  await assertRoomForKey(user.uid);
  const key = PREFIX + randomBytes(32).toString('base64url');
  const at = Date.now();
  const data: StoredKey = {
    uid: user.uid, email: user.email, name, prefix: key.slice(0, PREFIX.length + 4),
    createdAt: new Date(at).toISOString(), expiresAt: new Date(at + ms).toISOString(), lastUsedAt: null, revokedAt: null,
  };
  const id = hashKey(key);
  await keys().doc(id).create(data);
  return { key, info: publicKey(id, data) };
}

async function loadOwnKey(uid: string, id: unknown) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new HttpError(400, 'bad_key', 'Conexão inválida.');
  const snap = await keys().doc(id).get();
  if (!snap.exists || (snap.data() as StoredKey).uid !== uid) throw new HttpError(404, 'key_missing', 'Conexão não encontrada.');
  return snap;
}

export async function revokeKey(uid: string, id: unknown) {
  const snap = await loadOwnKey(uid, id);
  await snap.ref.update({ revokedAt: new Date().toISOString(), ...((snap.data() as StoredKey).login ? { 'login.access': [], 'login.refresh': [] } : {}) });
}

const readLimit = (value: unknown, max: number, label: string) => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw new HttpError(400, 'bad_limit', `O limite por ${label} precisa ser um número inteiro de 1 a ${max}.`);
  }
  return value;
};

/** Teto da conta. Chamada só pela tela: nenhuma conexão muda o próprio limite. */
export async function setAccountLimit(uid: string, rawPerDay: unknown) {
  await accounts().doc(uid).set({ perDay: readLimit(rawPerDay, CONNECTOR_LIMITS.chatPerDay, 'dia'), updatedAt: new Date().toISOString() });
  return accountLimit(uid);
}

/** Liga, desliga ou muda os limites da aprovação no chat. Chamada só pela tela: uma chave não muda a própria regra. */
export async function setChatApproval(uid: string, id: unknown, raw: { enabled?: unknown; perRequest?: unknown; perDay?: unknown }) {
  const snap = await loadOwnKey(uid, id);
  if (!isLive(snap.data() as StoredKey)) throw new HttpError(409, 'key_revoked', 'Este acesso foi cancelado ou venceu.');
  const perRequest = readLimit(raw.perRequest, CONNECTOR_LIMITS.chatPerRequest, 'pedido');
  const perDay = readLimit(raw.perDay, CONNECTOR_LIMITS.chatPerDay, 'dia');
  if (perDay < perRequest) throw new HttpError(400, 'bad_limit', 'O limite por dia não pode ser menor que o limite por pedido.');
  const chatApproval: ChatApproval = { enabled: raw.enabled === true, perRequest, perDay };
  await snap.ref.update({ chatApproval });
  return chatApproval;
}

/** Lê a chave do cabeçalho (`Authorization: Bearer` ou `x-api-key`). Nunca da URL, que fica em registros. */
export async function requireKey(req: Request): Promise<KeyCaller> {
  if (!isAdminReady) throw new HttpError(503, 'server_misconfigured', 'Servidor indisponível. Avise o suporte.');
  const key = (req.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1] || req.headers.get('x-api-key') || '').trim();
  const invalid = new HttpError(401, 'invalid_key', 'Acesso ausente ou inválido. Conecte sua conta da Creator Lab ou use uma chave de API.');
  if (!KEY_FORMAT.test(key)) throw invalid;
  const snap = await keys().doc(hashKey(key)).get();
  const data = snap.data() as StoredKey | undefined;
  if (!data || data.revokedAt || data.login) throw invalid;
  const user = { uid: data.uid, email: data.email };
  await assertConnectorAccess(user);
  // Só quem tem a chave certa chega aqui: dizer que venceu não ajuda quem está tentando adivinhar.
  if (!isLive(data)) {
    if (canRenew(data)) throw new ExpiredKey(data.name, expiresAt(data), renewCode(snap.id));
    throw new HttpError(401, 'expired_key', 'Esta chave venceu. Crie outra na Creator Lab, em Conexão e segurança.');
  }
  return toCaller(snap, data, user);
}

/** Anota o último uso e monta quem está chamando, igual para chave e conexão por login. */
export async function toCaller(snap: admin.firestore.DocumentSnapshot, data: StoredKey, user: AuthedUser): Promise<KeyCaller> {
  if (!data.lastUsedAt || Date.now() - Date.parse(data.lastUsedAt) > TOUCH_MS) {
    await snap.ref.update({ lastUsedAt: new Date().toISOString() }).catch(() => {});
  }
  return { user, keyId: snap.id, keyName: data.name, chatApproval: chatRule(data), chatSpentToday: chatSpentToday(data) };
}
