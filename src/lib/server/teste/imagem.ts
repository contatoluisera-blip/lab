import { randomUUID } from 'crypto';
import * as admin from 'firebase-admin';
import { adminDb, adminStorage } from '@/lib/firebase/admin';
import { buildKiePayload, createKieTask, getKieRecord } from '@/lib/server/generation/kie';
import { TESTE_MODELO } from '@/lib/teste';
import { TesteSessao, agora, arquivosAte, limites, mudaStatus, sessoes } from './sessao';

// Imagem do teste: fila própria, separada da fila de quem assina (gen_jobs).
// A KIE aceita 20 pedidos a cada 10 s por conta e o app usa até 16; o teste fica com os 4 que sobram.
// Não há aviso da KIE nem rotina: quem está com a tela aberta consulta o estado e faz o próprio pedido andar.

const KIE_KEY = () => process.env.KIE_AI_API_KEY || '';
const LIMITE = 4;
const JANELA_MS = 10_000;
const MAX_ENVIOS = 5;
const CONFERIR_MS = 4_000;
const PARADO_MS = 2 * 60_000;
const MAX_ESPERA_MS = 10 * 60_000;
const FALHA = 'A imagem não ficou pronta por uma falha técnica. Tente de novo: isso não gasta o seu teste.';

export async function assinaLeitura(path: string, baixarComo?: string) {
  const [url] = await adminStorage.bucket().file(path).getSignedUrl({
    action: 'read', expires: Date.now() + 6 * 3600_000,
    ...(baixarComo ? { responseDisposition: `attachment; filename="${baixarComo}"` } : {}),
  });
  return url as string;
}

/** Envia o pedido à KIE, se houver vaga no ritmo. Sem vaga, continua na fila até a próxima consulta. */
export async function enviaImagem(id: string) {
  const ref = sessoes().doc(id);
  const ritmoRef = limites().doc('ritmo');
  const s = await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    const dados = (await tx.get(ref)).data() as TesteSessao | undefined;
    const ritmo = await tx.get(ritmoRef);
    const t = Date.now();
    if (!dados || dados.status !== 'imagem_fila' || (dados.naoAntes && Date.parse(dados.naoAntes) > t)) return null;
    const envios = ((ritmo.data()?.envios as number[]) || []).filter(e => e > t - JANELA_MS);
    if (envios.length >= LIMITE) return null;
    tx.set(ritmoRef, { envios: [...envios, t] });
    tx.update(ref, { status: 'imagem_envio', statusEm: agora(), envios: (dados.envios || 0) + 1 });
    return dados;
  });
  if (!s) return;

  try {
    if (!KIE_KEY()) throw new Error('KIE_AI_API_KEY ausente');
    const comImagem = s.modo === 'desenho' && !!s.entradaPath;
    const payload = buildKiePayload(TESTE_MODELO.id, comImagem ? 'i2i' : 't2i', { aspect: s.formato || '9:16', resolution: TESTE_MODELO.resolucao }, {
      prompt: s.prompt || '', negativePrompt: s.negativePrompt || undefined,
      imageUrls: comImagem ? [await assinaLeitura(s.entradaPath!)] : [],
    });
    const r = await createKieTask(KIE_KEY(), payload);
    if (r.ok) {
      await mudaStatus(id, 'imagem', { kieTaskId: r.taskId, conferidaEm: agora() });
      return;
    }
    if (r.retry && (s.envios || 0) + 1 < MAX_ENVIOS) {
      await mudaStatus(id, 'imagem_fila', { naoAntes: new Date(Date.now() + 5_000).toISOString() });
      return;
    }
    console.error('[teste] KIE recusou', id, r.reason, r.message);
    await mudaStatus(id, 'falha_imagem', {
      erro: r.reason === 'provider_rejected' ? 'O modelo de imagem não aceitou este pedido. Tente de novo em instantes.' : FALHA,
    });
  } catch (e) {
    console.error('[teste] falha ao enviar', id, e instanceof Error ? e.message : e);
    await mudaStatus(id, 'falha_imagem', { erro: FALHA });
  }
}

const enderecoPublico = (path: string, token: string) =>
  `https://firebasestorage.googleapis.com/v0/b/${adminStorage.bucket().name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;

/** Cópia leve em JPG para a tela. JPG porque, no Instagram, a pessoa salva tocando e segurando a imagem. */
async function guardaLeve(id: string, original: Buffer) {
  const { default: sharp } = await import('sharp');
  const leve = await sharp(original).resize({ width: 1600, height: 1920, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  const path = `teste-outputs/${id}/tela.jpg`;
  const token = randomUUID();
  await adminStorage.bucket().file(path).save(leve, {
    metadata: { contentType: 'image/jpeg', cacheControl: 'private, max-age=604800', metadata: { firebaseStorageDownloadTokens: token } },
  });
  return enderecoPublico(path, token);
}

/** Teste pronto sem a cópia leve (falhou na hora ou é de antes dela existir): tenta mais uma vez. */
export async function completaLeve(id: string, s: TesteSessao) {
  if (!s.imagem || s.imagem.leve !== undefined) return;
  let leve: string | null = null;
  try {
    const [original] = await adminStorage.bucket().file(s.imagem.path).download();
    leve = await guardaLeve(id, original);
  } catch (e) {
    console.error('[teste] cópia leve', id, e instanceof Error ? e.message : e);
  }
  await sessoes().doc(id).update({ imagem: { ...s.imagem, leve } });
}

async function guarda(id: string, url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${res.status}`);
  const contentType = res.headers.get('content-type')?.split(';')[0] || 'image/png';
  const path = `teste-outputs/${id}/imagem.${contentType.includes('jpeg') ? 'jpg' : 'png'}`;
  const token = randomUUID();
  const original = Buffer.from(await res.arrayBuffer());
  const [leve] = await Promise.all([
    guardaLeve(id, original).catch(e => { console.error('[teste] cópia leve', id, e instanceof Error ? e.message : e); return null; }),
    adminStorage.bucket().file(path).save(original, { metadata: { contentType, metadata: { firebaseStorageDownloadTokens: token } } }),
  ]);
  return { path, contentType, url: enderecoPublico(path, token), ...(leve ? { leve } : {}) };
}

/** Faz o pedido andar: envia se está na fila, confere se está gerando, guarda se terminou. */
export async function avancaImagem(id: string, s: TesteSessao) {
  const idade = Date.now() - Date.parse(s.statusEm);
  if (s.status === 'imagem_envio' && idade > PARADO_MS) { await mudaStatus(id, 'imagem_fila'); return enviaImagem(id); }
  if (s.status === 'finalizando' && idade > PARADO_MS) { await mudaStatus(id, 'imagem'); return; }
  if (s.status === 'imagem_fila') return enviaImagem(id);
  if (s.status !== 'imagem' || !s.kieTaskId) return;
  if (s.conferidaEm && Date.now() - Date.parse(s.conferidaEm) < CONFERIR_MS) return;

  await sessoes().doc(id).update({ conferidaEm: agora() });
  const r = await getKieRecord(KIE_KEY(), s.kieTaskId);
  if (r.state === 'fail' || (r.state === 'success' && !r.urls.length)) {
    console.error('[teste] geração falhou', id, r.failMsg);
    await mudaStatus(id, 'falha_imagem', { erro: FALHA });
    return;
  }
  if (r.state !== 'success') {
    if (idade > MAX_ESPERA_MS) await mudaStatus(id, 'falha_imagem', { erro: 'A imagem demorou demais e foi cancelada. Tente de novo.' });
    return;
  }

  // Só uma consulta guarda o resultado, mesmo com duas abas abertas.
  const ref = sessoes().doc(id);
  const minha = await adminDb.runTransaction(async (tx: admin.firestore.Transaction) => {
    if ((await tx.get(ref)).data()?.status !== 'imagem') return false;
    tx.update(ref, { status: 'finalizando', statusEm: agora() });
    return true;
  });
  if (!minha) return;
  try {
    const imagem = await guarda(id, r.urls[0]);
    await mudaStatus(id, 'pronta', { imagem, prontaEm: agora(), arquivosExpiram: arquivosAte(), creditosKie: r.creditsConsumed ?? null, erro: null });
  } catch (e) {
    console.error('[teste] falha ao guardar', id, e instanceof Error ? e.message : e);
    await mudaStatus(id, 'imagem', { conferidaEm: agora() });
  }
}

/** Leva a imagem do teste para o histórico de Gerar Imagem da conta. Uma falha aqui não impede a assinatura. */
export async function levaParaConta(id: string, s: TesteSessao, uid: string, email: string | null) {
  if (!s.imagem || s.vinculadaEm) return;
  const jobId = `${Date.parse(s.prontaEm || agora()).toString().padStart(14, '0')}-teste${id.slice(0, 6)}`;
  const bucket = adminStorage.bucket();
  const path = `gen-outputs/${uid}/${jobId}/0.${s.imagem.path.endsWith('jpg') ? 'jpg' : 'png'}`;
  const token = randomUUID();
  const [bytes] = await bucket.file(s.imagem.path).download();
  await bucket.file(path).save(bytes, { metadata: { contentType: s.imagem.contentType, metadata: { firebaseStorageDownloadTokens: token } } });
  await adminDb.collection('gen_jobs').doc(jobId).set({
    uid, email, kind: 'image', mode: 't2i', modelId: TESTE_MODELO.id, modelName: TESTE_MODELO.nome,
    config: { aspect: s.formato || '9:16', resolution: TESTE_MODELO.resolucao },
    prompt: s.prompt || '', negativePrompt: s.negativePrompt || null,
    credits: 0, chargedCredits: 0, tool: 'gen-image', status: 'completed', active: false, refunded: false, attempts: 0, error: null,
    outputs: [{ url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`, type: 'image', stored: true, path }],
    promptId: null, projectId: null, sceneId: null, title: null, origem: 'teste',
    createdAt: s.prontaEm || agora(), completedAt: s.prontaEm || agora(),
  });
  await sessoes().doc(id).update({ vinculadaEm: agora() });
}
