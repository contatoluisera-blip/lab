import * as admin from 'firebase-admin';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { adminDb, adminStorage } from '@/lib/firebase/admin';
import { HttpError } from '@/lib/server/auth';
import { CONNECTOR_LIMITS, ConnectorReference, REFERENCE_TYPES } from '@/lib/conector';
import { GEN_LIMITS } from '@/lib/generation';

/*
 * Imagens de referência do conector. Chegam por dois caminhos e terminam iguais:
 * - pela tela: o navegador envia o arquivo e avisa (`addReference`);
 * - pela conversa: o Claude pede um endereço de envio (`startUpload`) e manda o arquivo direto para o Storage,
 *   sem passar pela função do site. A imagem é tratada na primeira vez que alguém a procura.
 */
const references = () => adminDb.collection('api_references') as admin.firestore.CollectionReference;

/** Mesmo teto da tela de geração: acima disso alguns provedores recusam o arquivo. */
const MAX_SIDE = 1920;
const UPLOAD_MINUTES = 15;
/** Endereço pedido e nunca usado some da lista. */
const WAITING_MS = 60 * 60_000;
const ID = /^ref_[a-f0-9-]{36}$/;

interface StoredReference {
  uid: string;
  name: string;
  source: 'chat' | 'screen';
  status: 'waiting' | 'ready';
  rawPath: string;
  path: string | null;
  url: string | null;
  width: number | null;
  height: number | null;
  /** Definido na criação: tratar a mesma imagem duas vezes ao mesmo tempo dá o mesmo link. */
  token: string;
  createdAt: string;
}
export interface ReadyReference extends ConnectorReference { path: string }

const cleanName = (raw: unknown) =>
  (typeof raw === 'string' ? raw.replace(/\.[^.]+$/, '').replace(/[\s_]+/g, ' ').trim().slice(0, 60) : '') || 'Imagem';
const isStale = (r: StoredReference) => r.status === 'waiting' && Date.now() - Date.parse(r.createdAt) > WAITING_MS;
const toReady = (id: string, r: StoredReference): ReadyReference => ({
  id, name: r.name, source: r.source, url: r.url!, width: r.width!, height: r.height!, createdAt: r.createdAt, path: r.path!,
});

/** Trata o arquivo recebido: endireita, limita o tamanho e guarda. Devolve null se ele ainda não chegou. */
async function settle(id: string, r: StoredReference): Promise<ReadyReference | null> {
  if (r.status === 'ready') return toReady(id, r);
  const bucket = adminStorage.bucket();
  const raw = bucket.file(r.rawPath);
  const [meta] = await raw.getMetadata().catch(() => [null]);
  if (!meta) {
    // Outra consulta pode ter acabado de tratar este arquivo.
    const again = (await references().doc(id).get()).data() as StoredReference | undefined;
    return again?.status === 'ready' ? toReady(id, again) : null;
  }
  const reject = async () => {
    await Promise.all([references().doc(id).delete(), raw.delete().catch(() => {})]);
    throw new HttpError(400, 'bad_image', `"${r.name}" não pôde ser lida. Envie uma imagem JPG, PNG ou WEBP de até ${GEN_LIMITS.imageMaxBytes / 1024 / 1024} MB.`);
  };
  if (Number(meta.size || 0) > GEN_LIMITS.imageMaxBytes) return reject();

  let out: { data: Buffer; info: sharp.OutputInfo };
  let transparent = false;
  try {
    const [file] = await raw.download();
    transparent = !(await sharp(file).stats()).isOpaque;
    const image = sharp(file).rotate().resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true });
    // Logo com fundo transparente continua transparente; o resto vira JPEG leve.
    out = await (transparent ? image.png({ compressionLevel: 9 }) : image.jpeg({ quality: 92 })).toBuffer({ resolveWithObject: true });
  } catch {
    return reject();
  }
  const path = `gen-inputs/${r.uid}/${id}.${transparent ? 'png' : 'jpg'}`;
  await bucket.file(path).save(out.data, {
    metadata: { contentType: transparent ? 'image/png' : 'image/jpeg', cacheControl: 'private, max-age=604800', metadata: { firebaseStorageDownloadTokens: r.token } },
  });
  const patch = {
    status: 'ready' as const, path, width: out.info.width, height: out.info.height,
    url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${r.token}`,
  };
  await references().doc(id).update(patch);
  await raw.delete().catch(() => {});
  return toReady(id, { ...r, ...patch });
}

const blank = (uid: string, name: unknown, source: StoredReference['source'], rawPath: string): StoredReference => ({
  uid, name: cleanName(name), source, status: 'waiting', rawPath, path: null, url: null, width: null, height: null,
  token: randomUUID(), createdAt: new Date().toISOString(),
});

/** Endereço de uso curto para o Claude enviar um arquivo que a pessoa mandou na conversa. */
export async function startUpload(uid: string, name: unknown, type: keyof typeof REFERENCE_TYPES) {
  const waiting = (await references().where('uid', '==', uid).where('status', '==', 'waiting').get()).docs.filter(d => !isStale(d.data() as StoredReference));
  if (waiting.length >= CONNECTOR_LIMITS.uploads) {
    throw new HttpError(429, 'too_many_uploads', 'Há muitos envios abertos. Termine os que começou ou espere alguns minutos.');
  }
  const id = `ref_${randomUUID()}`;
  const contentType = REFERENCE_TYPES[type];
  const headers = { 'x-goog-content-length-range': `0,${GEN_LIMITS.imageMaxBytes}` };
  const data = blank(uid, name, 'chat', `gen-inputs/${uid}/${id}-original.${type}`);
  const expires = Date.now() + UPLOAD_MINUTES * 60_000;
  const [url] = await adminStorage.bucket().file(data.rawPath).getSignedUrl({ version: 'v4', action: 'write', expires, contentType, extensionHeaders: headers });
  await references().doc(id).create(data);
  return { id, url: url as string, headers: { 'Content-Type': contentType, ...headers }, expiresAt: new Date(expires).toISOString() };
}

/** A tela já enviou o arquivo para a pasta da pessoa: confere, trata e guarda na lista. */
export async function addReference(uid: string, rawPath: unknown, name: unknown): Promise<ConnectorReference> {
  const [, folder, id] = (typeof rawPath === 'string' && rawPath.match(/^gen-inputs\/([^/]+)\/(ref_[a-f0-9-]{36})-original\.(?:jpg|png)$/)) || [];
  if (!id || folder !== uid) throw new HttpError(400, 'bad_input', 'Arquivo inválido. Envie de novo.');
  const data = blank(uid, name, 'screen', rawPath as string);
  await references().doc(id).create(data);
  const ready = await settle(id, data);
  if (!ready) {
    await references().doc(id).delete();
    throw new HttpError(400, 'input_missing', 'Não encontramos o arquivo enviado. Envie de novo.');
  }
  return publicReference(ready);
}

export const publicReference = ({ id, name, source, url, width, height, createdAt }: ReadyReference): ConnectorReference =>
  ({ id, name, source, url, width, height, createdAt });

/** Últimas referências prontas. Aproveita para tratar o que chegou pela conversa. */
export async function listReferences(uid: string): Promise<ReadyReference[]> {
  const snap = await references().where('uid', '==', uid).get();
  const recent = snap.docs
    .map(d => ({ id: d.id, data: d.data() as StoredReference }))
    .filter(r => !isStale(r.data))
    .sort((a, b) => b.data.createdAt.localeCompare(a.data.createdAt))
    .slice(0, CONNECTOR_LIMITS.references);
  // Um arquivo ilegível não pode derrubar a lista inteira.
  const settled = await Promise.all(recent.map(r => settle(r.id, r.data).catch(() => null)));
  return settled.filter((r): r is ReadyReference => !!r);
}

/** Referência pronta para entrar num pedido. */
export async function readReference(uid: string, id: string): Promise<ReadyReference> {
  const data = ID.test(id) ? ((await references().doc(id).get()).data() as StoredReference | undefined) : undefined;
  if (!data || data.uid !== uid) throw new HttpError(404, 'reference_missing', `Não encontramos a referência ${id}. Use um id de ver_referencias.`);
  const ready = await settle(id, data);
  if (!ready) throw new HttpError(409, 'reference_waiting', `O arquivo da referência ${id} ainda não chegou. Envie com o comando devolvido por enviar_referencia e tente de novo.`);
  return ready;
}

/** Apaga a referência e o arquivo, a não ser que um pedido aberto ou uma geração em andamento dependa dele. */
export async function removeReference(uid: string, id: unknown) {
  const ref = typeof id === 'string' && ID.test(id) ? references().doc(id) : null;
  const data = (await ref?.get())?.data() as StoredReference | undefined;
  if (!ref || !data || data.uid !== uid) throw new HttpError(404, 'reference_missing', 'Referência não encontrada.');
  if (data.path) {
    const [waiting, active] = await Promise.all([
      adminDb.collection('api_requests').where('uid', '==', uid).where('status', 'in', ['pending', 'approving']).get(),
      adminDb.collection('gen_jobs').where('uid', '==', uid).where('active', '==', true).get(),
    ]);
    const used = [...waiting.docs.map((d: admin.firestore.QueryDocumentSnapshot) => d.data().body?.inputs?.images), ...active.docs.map((d: admin.firestore.QueryDocumentSnapshot) => d.data().inputPaths?.images)]
      .some(images => Array.isArray(images) && images.includes(data.path));
    if (used) throw new HttpError(409, 'reference_in_use', 'Esta imagem está num pedido aberto ou numa geração em andamento. Remova depois que terminar.');
  }
  await ref.delete();
  await Promise.all([data.path, data.rawPath].map(p => (p ? adminStorage.bucket().file(p).delete().catch(() => {}) : null)));
}
