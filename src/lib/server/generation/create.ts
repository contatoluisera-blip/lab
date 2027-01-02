import { adminDb, adminStorage } from '@/lib/firebase/admin';
import { AuthedUser, HttpError } from '@/lib/server/auth';
import { chargeCredit, refundCredit, ChargeResult, chargeFields } from '@/lib/server/credits';
import { logPlatformAction } from '@/lib/firebase/logAction';
import { GEN_LIMITS, GEN_TERMS_VERSION, GenMode, MAX_INPUT_IMAGES, getModel, maxImagesFor, normalizeConfig, quote, refVideoSeconds } from '@/lib/generation';
import { ToolId, genActiveLimit } from '@/lib/planConfig';
import { sanitizeMusicOptions } from '@/lib/audioStudio';
import { moderatePrompt } from '@/lib/server/generation/moderation';
import { StoredJob, dispatchQueue, newJobId, queuePositions } from '@/lib/server/generation/queue';
import { loadOwnedProject } from '@/lib/server/montagem/projects';
import { storedAudioSeconds } from '@/lib/server/generation/audioMeta';
import { storedVideoSeconds } from '@/lib/server/generation/videoMeta';

/** Pedido conferido, com preço, ainda sem cobrança. */
type PreparedJob = Omit<StoredJob, 'id' | 'chargedCredits' | 'chargedExtra' | 'creditScale'>;

/** Confere que o arquivo existe, é do próprio usuário e respeita tipo e tamanho. */
async function checkInput(uid: string, path: unknown, kind: 'image' | 'video' | 'refVideo' | 'refAudio' | 'avatarAudio', maxBytes?: number) {
  // Entrada: arquivo enviado agora (gen-inputs) ou um resultado anterior da própria pessoa (gen-outputs).
  const own = typeof path === 'string' && (path.startsWith(`gen-inputs/${uid}/`) || path.startsWith(`gen-outputs/${uid}/`));
  if (typeof path !== 'string' || !own || path.includes('..')) {
    throw new HttpError(400, 'bad_input', 'Arquivo de entrada inválido. Envie de novo.');
  }
  const [meta] = await adminStorage.bucket().file(path).getMetadata().catch(() => [null]);
  if (!meta) throw new HttpError(400, 'input_missing', 'Não encontramos o arquivo enviado. Envie de novo.');
  const size = Number(meta.size || 0);
  const type = String(meta.contentType || '');
  if (kind === 'image' && (!/^image\/(jpeg|png)$/.test(type) || size > GEN_LIMITS.imageMaxBytes)) {
    throw new HttpError(400, 'bad_image', 'A imagem precisa ser JPG ou PNG de até 10 MB.');
  }
  if (kind === 'video' && (!/^video\/(mp4|quicktime)$/.test(type) || size > GEN_LIMITS.videoMaxBytes)) {
    throw new HttpError(400, 'bad_video', 'O vídeo precisa ser MP4 ou MOV de até 10 MB.');
  }
  const refVideoMax = maxBytes || GEN_LIMITS.refVideoMaxBytes;
  if (kind === 'refVideo' && (!/^video\/(mp4|quicktime)$/.test(type) || size > refVideoMax)) {
    throw new HttpError(400, 'bad_video', `O vídeo de referência precisa ser MP4 ou MOV de até ${refVideoMax / 1024 / 1024} MB.`);
  }
  if (kind === 'refAudio' && (!/^audio\/(mpeg|mp3|wav|x-wav|wave|vnd\.wave)$/.test(type) || size > (maxBytes || 0))) {
    throw new HttpError(400, 'bad_audio', `O áudio de referência precisa ser MP3 ou WAV de até ${(maxBytes || 0) / 1024 / 1024} MB.`);
  }
  if (kind === 'avatarAudio' && (!/^audio\/(mpeg|mp3|wav|x-wav|wave|vnd\.wave|mp4|x-m4a|m4a)$/.test(type) || size > (maxBytes || 0))) {
    throw new HttpError(400, 'bad_audio', `O áudio de fala precisa ser MP3, WAV ou M4A de até ${(maxBytes || 0) / 1024 / 1024} MB.`);
  }
  return path;
}

/**
 * Confere um pedido de geração (modelo, prompt, termos, moderação, entradas e projeto) e calcula o preço.
 * Não cobra nem entra na fila. Usada pela tela e pelo conector, para os dois seguirem as mesmas regras.
 */
export async function prepareGeneration(user: AuthedUser, body: any) {
  const uid = user.uid;
  const model = getModel(String(body.modelId || ''));
  const mode = body.mode as GenMode;
  if (!model || !model.modes.includes(mode)) throw new HttpError(400, 'bad_model', 'Escolha um modelo compatível com o tipo de geração.');
  // Trilha: dentro de um projeto cobra na Montagem; avulsa, em Gerar Áudio.
  const tool: ToolId = model.kind === 'video' ? 'gen-video' : model.kind === 'audio' ? (body.projectId ? 'montagem' : 'audio') : 'gen-image';

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (prompt.length < 3) throw new HttpError(400, 'missing_prompt', 'Escreva ou importe um prompt antes de gerar.');
  if (prompt.length > GEN_LIMITS.promptMax) throw new HttpError(400, 'prompt_too_long', `O prompt passa de ${GEN_LIMITS.promptMax} caracteres. Encurte e tente de novo.`);
  const negativePrompt = typeof body.negativePrompt === 'string' ? body.negativePrompt.trim().slice(0, 500) : '';

  // Conta: termos aceitos e sem bloqueio.
  const profile = (await adminDb.collection('users').doc(uid).get()).data() || {};
  if (profile.genBlocked) {
    throw new HttpError(403, 'gen_blocked', 'Sua conta está impedida de gerar imagens e vídeos por violar os termos de uso. Fale com o suporte.');
  }
  if (profile.genTerms?.version !== GEN_TERMS_VERSION) {
    throw new HttpError(428, 'terms_required', 'Aceite os termos de uso da geração para continuar.');
  }

  // Trilha: parâmetros do Suno (a letra também passa pela moderação).
  const musicOptions = model.kind === 'audio' && body.music ? sanitizeMusicOptions(body.music) : null;
  const moderation = moderatePrompt(`${prompt}\n${negativePrompt}\n${musicOptions?.lyrics || ''}`);
  if (!moderation.ok) {
    await adminDb.collection('gen_blocked_prompts').add({ uid, email: user.email, prompt: prompt.slice(0, 1000), modelId: model.id, createdAt: new Date().toISOString() });
    throw new HttpError(422, 'prompt_blocked', moderation.reason);
  }

  // Entradas exigidas por cada modo.
  // O limite de cada modelo é o do provedor (src/lib/generation.ts), às vezes dependente da duração.
  const images: string[] = Array.isArray(body.inputs?.images) ? body.inputs.images.slice(0, MAX_INPUT_IMAGES + 1) : [];
  const maxImages = maxImagesFor(model, mode, body.config || {});
  if (images.length > maxImages) throw new HttpError(400, 'too_many_images', `Este modelo aceita até ${maxImages} imagem(ns) neste modo.`);
  if ((mode === 'i2v' || mode === 'i2i') && !images.length) throw new HttpError(400, 'missing_image', 'Envie a imagem de entrada.');
  if (mode === 'avatar' && !images.length) throw new HttpError(400, 'missing_image', 'Envie a foto do rosto que vai falar.');
  const imagePaths = await Promise.all(images.map(p => checkInput(uid, p, 'image')));
  const videoPath = mode === 'v2v' ? await checkInput(uid, body.inputs?.video, 'video') : null;

  // Vídeos de referência (r2v): a duração é medida no arquivo, porque a KIE cobra esses segundos.
  const spec = mode === 'r2v' ? model.refVideos : undefined;
  const rawRefVideos: unknown[] = Array.isArray(body.inputs?.refVideos) ? body.inputs.refVideos.slice(0, 11) : [];
  if (rawRefVideos.length && !spec) throw new HttpError(400, 'refvideo_unsupported', 'Este modelo não aceita vídeo de referência. Escolha outro ou tire os vídeos.');
  if (spec && rawRefVideos.length > spec.max) throw new HttpError(400, 'too_many_videos', `Este modelo aceita até ${spec.max} vídeos de referência.`);
  const refVideoPaths = await Promise.all(rawRefVideos.map(p => checkInput(uid, p, 'refVideo', spec?.maxBytes)));
  const refDurations = await Promise.all(refVideoPaths.map(p => storedVideoSeconds(p).catch(() => null)));
  if (refDurations.some(d => d === null)) throw new HttpError(400, 'bad_video', 'Não conseguimos ler a duração de um dos vídeos. Exporte de novo em MP4 e envie.');
  if (spec) {
    for (const d of refDurations as number[]) {
      if (d < spec.minSeconds - 0.1 || d > spec.maxSeconds + 0.3) {
        throw new HttpError(400, 'bad_video_length', `Cada vídeo de referência precisa ter de ${spec.minSeconds} a ${spec.maxSeconds} s (um deles tem ${d.toFixed(1)} s).`);
      }
    }
  }
  const refSeconds = refVideoSeconds(refDurations as number[]);
  if (spec && refSeconds > spec.maxTotalSeconds) {
    throw new HttpError(400, 'bad_video_length', `Os vídeos de referência somam ${refSeconds} s. Neste modelo o total vai até ${spec.maxTotalSeconds} s.`);
  }
  // Áudios de referência (HappyWan): tipo e tamanho aqui; a duração de cada um (2 a 45 s) a tela confere e a KIE valida.
  const audioSpec = mode === 'r2v' ? model.refAudios : undefined;
  const rawRefAudios: unknown[] = Array.isArray(body.inputs?.refAudios) ? body.inputs.refAudios.slice(0, 11) : [];
  if (rawRefAudios.length && !audioSpec) throw new HttpError(400, 'refaudio_unsupported', 'Este modelo não aceita áudio de referência. Escolha outro ou tire os áudios.');
  if (audioSpec && rawRefAudios.length > audioSpec.max) throw new HttpError(400, 'too_many_audios', `Este modelo aceita até ${audioSpec.max} áudios de referência.`);
  const refAudioPaths = await Promise.all(rawRefAudios.map(p => checkInput(uid, p, 'refAudio', audioSpec?.maxBytes)));
  if (mode === 'r2v' && !images.length && !refVideoPaths.length && !refAudioPaths.length) {
    throw new HttpError(400, 'missing_image', model.refAudios ? 'Envie pelo menos uma imagem, vídeo ou áudio de referência.' : 'Envie pelo menos uma imagem ou vídeo de referência.');
  }

  // Avatar falante (Kling AI Avatar): o vídeo dura o mesmo que o áudio e a KIE cobra por segundo; a duração é medida no arquivo.
  const avatarSpec = mode === 'avatar' ? model.avatarAudio : undefined;
  let avatarAudioPath: string | null = null;
  let audioSeconds: number | undefined;
  if (avatarSpec) {
    avatarAudioPath = await checkInput(uid, body.inputs?.audio, 'avatarAudio', avatarSpec.maxBytes);
    const seconds = await storedAudioSeconds(avatarAudioPath).catch(() => null);
    if (!seconds || seconds <= 0) throw new HttpError(400, 'bad_audio', 'Não conseguimos ler a duração do áudio. Exporte de novo em MP3 ou WAV e envie.');
    if (seconds > avatarSpec.maxSeconds + 0.5) throw new HttpError(400, 'bad_audio_length', `O áudio tem ${Math.round(seconds)} s. Neste modelo vai até ${avatarSpec.maxSeconds / 60} minutos.`);
    audioSeconds = seconds;
  }

  // Dentro de um Projeto de vídeo: o resultado volta para a cena na Montagem.
  let projectId: string | null = null;
  let sceneId: string | null = null;
  if (body.projectId) {
    const project = await loadOwnedProject(uid, body.projectId);
    projectId = project.id;
    sceneId = project.scenes.some(s => s.id === body.sceneId) ? String(body.sceneId) : null;
  }

  const config = normalizeConfig(model, { ...(body.config || {}), refSeconds: refSeconds || undefined, audioSeconds }, mode);
  if (spec?.maxCombinedSeconds && refSeconds && refSeconds + (config.duration || 0) > spec.maxCombinedSeconds) {
    throw new HttpError(400, 'bad_video_length', `Neste modelo os vídeos de referência mais a duração do vídeo vão até ${spec.maxCombinedSeconds} s. Escolha uma duração menor ou vídeos mais curtos.`);
  }
  const price = quote(model, config, mode);
  const job: PreparedJob = {
    uid,
    kind: model.kind,
    mode,
    modelId: model.id,
    modelName: model.name,
    config,
    prompt,
    negativePrompt: negativePrompt || null,
    credits: price.credits,
    tool,
    status: 'queued',
    active: true,
    outputs: [],
    inputPaths: { images: imagePaths, video: videoPath, ...(refVideoPaths.length ? { refVideos: refVideoPaths } : {}), ...(refAudioPaths.length ? { refAudios: refAudioPaths } : {}), ...(avatarAudioPath ? { audio: avatarAudioPath } : {}), ...(mode === 'i2v' ? { lastFrame: body.inputs?.lastFrame === true || (body.inputs?.lastFrame === undefined && imagePaths.length === 2) } : {}) },
    promptId: typeof body.promptId === 'string' ? body.promptId.slice(0, 64) : null,
    projectId,
    sceneId,
    title: model.kind === 'audio' && typeof body.title === 'string' ? body.title.trim().slice(0, 80) || null : null,
    ...(model.kind === 'audio' ? { audioType: 'music' as const, ...(musicOptions ? { musicOptions } : {}) } : {}),
    expectedKieCredits: price.kieCredits,
    refunded: false,
    attempts: 0,
    error: null,
    createdAt: new Date().toISOString(),
  };
  return { job, tool, model, activeLimit: genActiveLimit(profile.plan) };
}

interface CreateOptions {
  /** Id já reservado para o pedido (o conector grava antes de cobrar). */
  jobId?: string;
  /** Preço que a pessoa aprovou: se o preço de hoje for outro, nada é cobrado. */
  expectedCredits?: number;
  /** A pessoa aprovou vendo "grátis": se não for mais o primeiro uso, nada é cobrado. */
  onlyIfFree?: boolean;
  /** Campos extras do pedido (ex.: origem no conector). */
  extra?: Partial<Pick<StoredJob, 'origin'>>;
}

/** Cria a geração: confere tudo, cobra os créditos do modelo escolhido, coloca na fila e tenta enviar na hora. */
export async function createGeneration(user: AuthedUser, body: any, options: CreateOptions = {}) {
  const uid = user.uid;
  const { job: prepared, tool, model, activeLimit } = await prepareGeneration(user, body);
  const credits = prepared.credits;
  if (options.expectedCredits !== undefined && options.expectedCredits !== credits) {
    throw new HttpError(409, 'price_changed', `O preço mudou de ${options.expectedCredits} para ${credits} créditos. Faça o pedido de novo para aprovar o valor atual.`);
  }

  // Limite por pessoa: evita que uma conta ocupe a fila inteira.
  const active = await adminDb.collection('gen_jobs').where('uid', '==', uid).where('active', '==', true).get();
  if (active.size >= activeLimit) {
    throw new HttpError(429, 'too_many_active', `Você já tem ${active.size} gerações em andamento. Espere uma terminar para pedir outra.`);
  }

  let charge: ChargeResult | null = null;
  const id = options.jobId || newJobId();
  try {
    charge = await chargeCredit(uid, tool, credits, options.onlyIfFree);
    const job: Omit<StoredJob, 'id'> = { ...prepared, ...chargeFields(charge), ...options.extra, createdAt: new Date().toISOString() };
    await adminDb.collection('gen_jobs').doc(id).set(job);
    charge = null; // a partir daqui, o estorno é da fila (failJob)
  } catch (err) {
    if (charge) {
      await refundCredit(uid, tool, charge, 'generation_not_created');
      // O pedido nem entrou na fila: o teste grátis não conta como usado.
      if (charge.trial) await adminDb.collection('users').doc(uid).update({ [`trialUsed.${tool}`]: false }).catch(() => {});
    }
    throw err;
  }

  await logPlatformAction(uid, user.email ?? undefined, tool, `Pediu ${model.kind === 'video' ? 'vídeo' : model.kind === 'audio' ? 'trilha' : 'imagem'} (${model.name}, ${credits} créditos)`);
  await dispatchQueue(4).catch(e => console.error('[gen] dispatch após criar', e?.message));
  const positions = await queuePositions([id]);
  return { id, credits, position: positions[id] ?? null };
}
