import type { DocumentSnapshot, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import sharp from 'sharp';
import { CLIENT_CAPABILITIES_META_KEY, ClientCapabilities, InputRequiredResult, McpServer, ServerContext, ToolAnnotations, inputRequired, inputResponse } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { adminDb, adminStorage } from '@/lib/firebase/admin';
import { HttpError } from '@/lib/server/auth';
import { AccountProfile, checkTool, getAccountState } from '@/lib/accountState';
import { BRAND_FONTS, LETTERING_ROLES } from '@/lib/brand';
import { CHAT_APPROVAL_DEFAULT, CONNECTOR_LIMITS, ConnectorRequest, REFERENCE_TYPES, chatApprovalBlock, configLabel, renewPath } from '@/lib/conector';
import { GEN_MODELS, GEN_TERMS_VERSION, GenConfig, GenKind, GenMode, GenModel, GenStatus, STATUS_LABEL, getModel, maxImagesFor, minCredits, normalizeConfig, optionsFor, quote } from '@/lib/generation';
import { fromStored } from '@/lib/creditUnits';
import type { StoredJob } from '@/lib/server/generation/queue';
import { listBrandKits } from '@/lib/server/montagem/brand';
import { CARD_ERROR, CARD_HTML, CARD_META, CARD_MIME, CARD_RESOURCE_META, CARD_URI, PREVIOUS_CARD_URI, CardData } from './cartao';
import { ExpiredKey, KeyCaller, accountLimit } from './chaves';
import { countCall } from './consultas';
import { approveFromCard, claudeMissedIt, createRequest, denyFromCard, listRequests, noteConversation, readRequest, requestImagePaths } from './pedidos';
import { listReferences, readReference, startUpload } from './referencias';
import { currentJobs } from './resultados';

/*
 * Ferramentas que o Claude enxerga. Todas leem a conta, menos `enviar_referencia`, que
 * abre espaço para uma imagem nova, e `pedir_geracao`, que só deixa um pedido esperando: nenhuma cobra crédito,
 * apaga ou altera algo que já existe. Todas contam no limite de consultas por minuto da conta (ver `consultas.ts`).
 *
 * As `cartao_*` são do cartão de aprovação, acionadas pelo clique da pessoa. O chat não as oferece à IA
 * (`visibility: ['app']`), mas isso é combinado entre programas, não uma trava. O que vale é conferido em
 * pedidos.ts: o código do cartão, a regra da chave e os limites de crédito.
 */

const INSTRUCTIONS = `Creator Lab é a plataforma de criação de conteúdo da pessoa com quem você conversa: gera imagens e vídeos e guarda a ID Visual dela.

Como trabalhar:
1. Se o pedido envolve a marca, leia ver_id_visual antes de escrever o prompt.
2. Referências: se a pessoa disse que subiu a imagem na Creator Lab, use ver_referencias. Se mandou o arquivo na conversa e você consegue rodar comandos, use enviar_referencia. Se não consegue, peça que ela suba na página da Creator Lab.
3. Escolha o modelo com listar_modelos e confira o preço com orcar_geracao. Diga à pessoa o modelo e o preço em créditos.
4. pedir_geracao não gera nem cobra: cria um pedido para a pessoa aprovar e mostra um cartão na conversa. Se aprova_no_chat for true, diga em uma frase que é só aprovar no cartão. Se for false, ou se ela disser que o cartão não apareceu ou não deixou aprovar, mande o link de aprovar_em. Se o Claude pedir uma confirmação quando ela clicar no cartão, quem confirma é ela. O cartão também mostra o resultado.
5. Quem aprova é a pessoa. Nunca clique em Aprovar por ela, na conversa ou num navegador que você controla, e nunca use as ferramentas cartao_*: elas são do cartão.
6. Logo depois de pedir_geracao e da sua frase, chame acompanhar_pedido: ele espera a pessoa decidir e devolve o que aconteceu. Nunca pergunte se ela já aprovou, nem por texto nem com opções para escolher: ela já respondeu no cartão. Siga o proximo_passo de cada resposta. Mais tarde, para saber de um pedido, use ver_pedido.
7. Nunca diga que algo foi gerado, aprovado ou cobrado sem ter visto isso em acompanhar_pedido ou ver_pedido.
8. Se uma ferramenta responder que a chave venceu, mostre à pessoa o link de renovar que veio na resposta. Quem renova é ela, logada. Depois que ela disser que renovou, chame a mesma ferramenta de novo: a chave continua a mesma e não é preciso reconectar.

Escreva os prompts em inglês, com a cena descrita em detalhe. Textos que aparecem na imagem ficam no idioma pedido.`;

const MODES: Record<'image' | 'video', { text: GenMode; image: GenMode }> = {
  image: { text: 't2i', image: 'i2i' },
  video: { text: 't2v', image: 'i2v' },
};
const KIND_OF = { imagem: 'image', video: 'video' } as const;
const KIND_NAME: Record<GenKind, string> = { image: 'imagem', video: 'vídeo', audio: 'áudio' };
/** O Claude recebe uma prévia leve; o arquivo inteiro vai pelo link. */
const PREVIEW_MAX_BYTES = 90 * 1024;

/** Cada espera de `acompanhar_pedido`. A hospedagem encerra qualquer resposta em 60 s: sobra tempo para a última consulta. */
const WAIT_MS = 35_000;
const WAIT_STEP_MS = 2_000;
/** Tempo que o Claude leva entre uma espera e outra. */
const WAIT_GAP_MS = 15_000;
/** Sem novidade por este tempo, o Claude para de esperar. O cartão continua valendo. */
const PATIENCE_MS = 3 * 60_000;
/** Situações em que a geração não anda mais sozinha. */
const SETTLED = new Set<GenStatus>(['completed', 'failed', 'awaiting_confirmation']);

type Result = { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError?: boolean; _meta?: Record<string, unknown> };

const text = (data: unknown): Result => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] });

/** Erro conhecido vira explicação para o Claude; o resto não vaza detalhe interno. */
const guard = async (fn: () => Promise<Result>): Promise<Result> => {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof HttpError)) console.error('[conector] erro inesperado:', err instanceof Error ? err.message : err);
    if (err instanceof HttpError && err.code === 'terms_required') {
      return { content: [{ type: 'text', text: 'A pessoa ainda não aceitou os termos da geração. Ela aceita ao abrir Gerar Imagem na Creator Lab; depois disso, peça de novo.' }], isError: true, _meta: { [CARD_ERROR]: true } };
    }
    const message = err instanceof HttpError ? err.message : 'A Creator Lab não conseguiu responder agora. Nada foi cobrado. Tente de novo em instantes.';
    return { content: [{ type: 'text', text: message }], isError: true, _meta: { [CARD_ERROR]: true } };
  }
};

const values = (options?: { value: string | number }[]) => options?.map(o => o.value);

function describeModel(m: GenModel) {
  const kind = m.kind as 'image' | 'video';
  const { text: byText, image: byImage } = MODES[kind];
  const opts = optionsFor(m);
  return {
    modelo: m.id, nome: m.name, resumo: m.tagline, a_partir_de_creditos: minCredits(m),
    a_partir_de_texto: m.modes.includes(byText),
    imagens_de_referencia: m.modes.includes(byImage) ? maxImagesFor(m, byImage) : 0,
    proporcoes: values(opts.aspects), resolucoes: values(opts.resolutions), duracoes_s: values(m.durations), qualidades: values(m.qualities),
    audio: m.nativeAudio ? 'sempre' : m.audioToggle ? 'opcional' : undefined,
  };
}

const configShape = {
  modelo: z.string().describe('Id do modelo, como em listar_modelos.'),
  proporcao: z.string().optional().describe('Ex.: 9:16. Só valores que o modelo aceita.'),
  resolucao: z.string().optional(),
  duracao_s: z.number().optional().describe('Só vídeo.'),
  qualidade: z.string().optional(),
  com_audio: z.boolean().optional().describe('Só nos modelos com áudio opcional.'),
};
type ConfigArgs = { modelo: string; proporcao?: string; resolucao?: string; duracao_s?: number; qualidade?: string; com_audio?: boolean };

/** Modelo, modo e configuração. Valor que o modelo não aceita é erro: trocar calado mudaria o que a pessoa aprovou. */
function resolveConfig(a: ConfigArgs, hasImages: boolean) {
  const model = getModel(a.modelo);
  if (!model || model.kind === 'audio') throw new HttpError(400, 'bad_model', 'Modelo não encontrado. Use um id de listar_modelos.');
  const mode = MODES[model.kind][hasImages ? 'image' : 'text'];
  if (!model.modes.includes(mode)) {
    throw new HttpError(400, 'bad_mode', hasImages ? `${model.name} não aceita imagem de referência.` : `${model.name} precisa de uma imagem de referência.`);
  }
  const asked: GenConfig = {
    ...(a.proporcao !== undefined ? { aspect: a.proporcao } : {}), ...(a.resolucao !== undefined ? { resolution: a.resolucao } : {}),
    ...(a.duracao_s !== undefined ? { duration: a.duracao_s } : {}), ...(a.qualidade !== undefined ? { quality: a.qualidade } : {}),
    ...(a.com_audio !== undefined ? { audio: a.com_audio } : {}),
  };
  const config = normalizeConfig(model, asked, mode);
  const opts = optionsFor(model, mode);
  const accepted: Record<string, (string | number)[] | undefined> = {
    aspect: values(opts.aspects), resolution: values(opts.resolutions), duration: values(model.durations), quality: values(model.qualities),
  };
  const label: Record<string, string> = { aspect: 'proporcao', resolution: 'resolucao', duration: 'duracao_s', quality: 'qualidade', audio: 'com_audio' };
  for (const [field, value] of Object.entries(asked)) {
    if (config[field as keyof GenConfig] === value) continue;
    if (field === 'audio' && value === false && config.audio === undefined) continue;
    const list = accepted[field];
    throw new HttpError(400, 'bad_config', list?.includes(value as string)
      ? `${model.name} não combina ${label[field]} ${value} com as outras opções escolhidas. Ele usaria ${config[field as keyof GenConfig]}.`
      : `${model.name} não aceita ${label[field]} ${value}. ${list?.length ? `Aceita: ${list.join(', ')}.` : 'Este modelo não tem essa opção.'}`);
  }
  return { model, mode, config };
}

const jobsOf = async (uid: string): Promise<StoredJob[]> => {
  const snap = await adminDb.collection('gen_jobs').where('uid', '==', uid).get();
  return snap.docs.map((d: QueryDocumentSnapshot) => ({ id: d.id, ...d.data() }) as StoredJob);
};

/** Ids de ver_referencias ("ref_…") ou de ver_biblioteca ("geração/posição") viram arquivos da própria pessoa. */
async function resolveImages(uid: string, ids: string[]) {
  return Promise.all(ids.map(async raw => {
    if (raw.startsWith('ref_')) {
      const reference = await readReference(uid, raw);
      return { path: reference.path, url: reference.url };
    }
    const [, jobId, index] = raw.match(/^([\w-]{8,64})\/([0-3])$/) || [];
    const snap = jobId ? await adminDb.collection('gen_jobs').doc(jobId).get() : null;
    const job = snap?.data() as StoredJob | undefined;
    const out = job?.uid === uid && job.kind === 'image' && job.status === 'completed' ? job.outputs?.[Number(index)] : undefined;
    if (!out?.path) throw new HttpError(404, 'image_missing', `Não encontramos a imagem ${raw}. Use um id de ver_referencias ou de ver_biblioteca.`);
    return { path: out.path, url: out.url };
  }));
}

async function preview(path: string, sizes = [[1024, 72], [768, 65], [512, 60]]) {
  try {
    const [file] = await adminStorage.bucket().file(path).download();
    for (const [side, quality] of sizes) {
      const buffer = await sharp(file).resize(side, side, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#808080' }).jpeg({ quality }).toBuffer();
      if (buffer.length <= PREVIEW_MAX_BYTES) return buffer.toString('base64');
    }
  } catch (e) {
    console.error('[conector] prévia', e instanceof Error ? e.message : e);
  }
  return null; // sem prévia, o link resolve
}

const FREE_NOTE = 'É o primeiro uso desta ferramenta: este pedido não cobra créditos.';

const asImage = (data: string | null) => (data ? `data:image/jpeg;base64,${data}` : undefined);

/** Este pedido cairia agora no primeiro uso grátis da ferramenta? Mesma conta que a cobrança faz ao aprovar. */
function isFree(profile: AccountProfile | undefined, r: Pick<ConnectorRequest, 'tool' | 'credits'>) {
  const check = checkTool(getAccountState(profile), profile?.trialUsed, r.tool, r.credits);
  return check.ok && check.trial;
}

/** Situação de um pedido para o cartão da conversa. `full` inclui as miniaturas das referências. */
async function cardData(caller: KeyCaller, baseUrl: string, r: ConnectorRequest, full: boolean): Promise<CardData> {
  const { uid } = caller.user;
  const waiting = r.status === 'pending';
  const [profile, limit, paths, jobs] = await Promise.all([
    adminDb.collection('users').doc(uid).get().then((d: DocumentSnapshot) => d.data() as AccountProfile | undefined),
    waiting ? accountLimit(uid) : null,
    full && r.previews.length ? requestImagePaths(uid, r.id) : [],
    r.status === 'approved' && r.jobId ? currentJobs([r.jobId]) : [],
  ]);
  const job = jobs[0];
  const gratis = waiting ? isFree(profile, r) : r.free;
  const card: CardData = {
    pedido: r.id, tipo: r.kind === 'video' ? 'video' : 'image', titulo: `${r.kind === 'video' ? 'Vídeo' : 'Imagem'} no ${r.modelName}`,
    detalhes: configLabel(r.config), creditos: r.credits, gratis, saldo: getAccountState(profile).credits, prompt: r.prompt, evitar: r.negativePrompt,
    estado: 'esperando', mensagem: r.error, arquivos: [], avisar: false,
    bloqueio: limit && chatApprovalBlock(caller.chatApproval, caller.chatSpentToday, gratis ? 0 : r.credits, limit),
    link: `${baseUrl}/dashboard/conector?pedido=${r.id}`, linkRegras: `${baseUrl}/dashboard/conector/conexao`,
  };
  if (full) card.referencias = (await Promise.all(paths.slice(0, 6).map(p => preview(p, [[200, 65]])))).map(asImage).filter((i): i is string => !!i);

  if (r.status === 'pending') return card;
  if (r.status === 'approving') return { ...card, estado: 'aprovando', mensagem: 'Aprovado. Entrando na fila.' };
  if (r.status === 'denied') return { ...card, estado: 'recusado', mensagem: 'Pedido recusado. Nada foi cobrado.' };
  if (r.status === 'expired') return { ...card, estado: 'vencido', mensagem: 'O prazo para aprovar acabou. Nada foi cobrado.' };
  if (r.status === 'failed') return { ...card, estado: 'falhou', mensagem: r.error || 'Não pôde ser gerado.' };
  if (!job) return { ...card, estado: 'falhou', mensagem: 'A geração não foi encontrada. Confira na Creator Lab.' };
  if (job.status === 'failed') return { ...card, estado: 'falhou', mensagem: `A geração falhou e os créditos foram devolvidos. ${job.error || ''}`.trim() };
  if (job.status === 'awaiting_confirmation') {
    return { ...card, estado: 'decidir', mensagem: 'O provedor está fora do ar e há uma opção reserva com outro preço.', link: `${baseUrl}/dashboard/${job.kind === 'video' ? 'videos' : 'imagens'}` };
  }
  if (job.status !== 'completed') {
    return { ...card, estado: 'gerando', mensagem: `${STATUS_LABEL[job.status]}. ${job.kind === 'video' ? 'Vídeo leva alguns minutos.' : 'Leva cerca de um minuto.'}` };
  }
  const arquivos = await Promise.all(job.outputs.map(async o => (o.type === 'video'
    ? { tipo: 'video' as const, url: o.url }
    : { tipo: 'image' as const, imagem: o.path ? asImage(await preview(o.path, [[900, 74], [720, 66], [512, 60]])) : undefined })));
  return { ...card, estado: 'pronto', mensagem: null, arquivos, avisar: await claudeMissedIt(uid, r.id) };
}

/** Sem conta nenhuma: o que as ferramentas enxergariam se uma chave vencida chegasse até elas. */
const NOBODY: KeyCaller = { user: { uid: '', email: null }, keyId: '', keyName: '', chatApproval: CHAT_APPROVAL_DEFAULT, chatSpentToday: 0 };

/** Resposta de toda ferramenta quando a chave venceu: pede ao Claude para abrir a tela de renovar ou, se ele não sabe, manda o link. */
const askToRenew = (key: ExpiredKey, baseUrl: string, fromCard: boolean) => async (ctx: ServerContext): Promise<Result | InputRequiredResult> => {
  const link = `${baseUrl}${renewPath(key.code16)}`;
  const since = new Date(key.expiredAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const answer = inputResponse(ctx.mcpReq.inputResponses, 'renovar');
  const can = (ctx.mcpReq.envelope as Record<string, ClientCapabilities | undefined> | undefined)?.[CLIENT_CAPABILITIES_META_KEY]?.elicitation?.url;
  // O Claude só abre endereço https; no site de teste deste computador, vai o link no texto.
  if (!fromCard && answer.kind === 'missing' && can && link.startsWith('https://')) {
    return inputRequired({ inputRequests: { renovar: inputRequired.elicitUrl({ url: link, message: `A chave “${key.keyName}” da Creator Lab venceu em ${since}. Abra a Creator Lab para renovar e depois volte aqui.` }) } });
  }
  const opened = answer.kind === 'elicit' && answer.action === 'accept';
  return {
    content: [
      { type: 'text', text: `A chave “${key.keyName}” da Creator Lab venceu em ${since}${opened ? ' e ainda não foi renovada' : ''}. Para renovar, abra ${link}` },
      { type: 'text', text: 'Nada foi feito nem cobrado. Mostre este link à pessoa: ela entra na conta dela, escolhe o novo prazo e clica em Renovar. Não abra nem clique por ela. Quando ela disser que renovou, chame esta ferramenta de novo: a chave continua a mesma.' },
    ],
    isError: true, _meta: { [CARD_ERROR]: true },
  };
};

interface ToolInfo { title: string; description: string; annotations: ToolAnnotations; _meta?: Record<string, unknown> }

/**
 * Um servidor por requisição, já amarrado à conta da chave. `baseUrl`: endereço da Creator Lab nos links.
 * Com a chave vencida, as ferramentas aparecem, mas nenhuma roda: todas respondem com `askToRenew`.
 */
export function buildConnector(access: KeyCaller | ExpiredKey, baseUrl: string) {
  const expired = access instanceof ExpiredKey ? access : null;
  const caller = access instanceof ExpiredKey ? NOBODY : access;
  const { uid } = caller.user;
  const page = `${baseUrl}/dashboard/conector`;
  const server = new McpServer({ name: 'creator-lab', title: 'Creator Lab', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const reads = { readOnlyHint: true, openWorldHint: false };
  const card = async (r: ConnectorRequest, full = false) => cardData(caller, baseUrl, r, full);
  const tool = <A extends z.ZodObject>(name: string, config: ToolInfo & { inputSchema: A }, run: (args: z.infer<A>, signal: AbortSignal) => Promise<Result>) => {
    const info: ToolInfo & { inputSchema: z.ZodObject } = config;
    const fromCard = name.startsWith('cartao_');
    const blocked = expired && askToRenew(expired, baseUrl, fromCard);
    return server.registerTool(name, info, async (args, ctx) => (blocked ? blocked(ctx) : guard(async () => {
      await countCall(uid, fromCard ? 'cartao' : 'conversa');
      return run(args as z.infer<A>, ctx.mcpReq.signal);
    })));
  };

  for (const [name, cardUri] of [['pedido', CARD_URI], ['pedido-anterior', PREVIOUS_CARD_URI]]) {
    server.registerResource(name, cardUri, { title: 'Pedido na Creator Lab', description: 'Cartão em que a pessoa aprova ou recusa um pedido.', mimeType: CARD_MIME, _meta: CARD_RESOURCE_META },
      async uri => ({ contents: [{ uri: uri.href, mimeType: CARD_MIME, text: CARD_HTML, _meta: CARD_RESOURCE_META }] }));
  }

  const jobOf = async (r: ConnectorRequest) => (r.status === 'approved' && r.jobId ? (await currentJobs([r.jobId]))[0] : null);
  /** Situação de um pedido em palavras, para o Claude. Com o resultado pronto, mostra a imagem. */
  const tellRequest = async (r: ConnectorRequest, job: StoredJob | null, next?: string): Promise<Result> => {
    const say = (situacao: string, more: Record<string, unknown> = {}) =>
      text({ pedido: r.id, modelo: r.modelName, creditos: r.credits, situacao, ...more, ...(next ? { proximo_passo: next } : {}) });
    if (r.status === 'pending') return say('Esperando a aprovação da pessoa.', { ...(r.error ? { motivo: r.error } : {}), aprovar_em: `${page}?pedido=${r.id}` });
    if (r.status === 'approving') return say('Aprovado, entrando na fila. Consulte de novo em instantes.');
    if (r.status === 'denied') return say('A pessoa recusou. Nada foi cobrado. Pergunte o que mudar antes de pedir de novo.');
    if (r.status === 'expired') return say('Venceu sem aprovação. Nada foi cobrado.');
    if (r.status === 'failed') return say('Não pôde ser gerado.', { motivo: r.error });

    if (!job) return say('A geração não foi encontrada. A pessoa pode conferir na Creator Lab.');
    if (job.status === 'failed') return say('A geração falhou e os créditos foram devolvidos.', { motivo: job.error });
    const cobrado = { creditos_cobrados: fromStored(job.chargedCredits) };
    if (job.status === 'awaiting_confirmation') {
      return say('O provedor está fora do ar e há uma opção reserva com outro preço. A pessoa decide na Creator Lab.', { decidir_em: `${baseUrl}/dashboard/${job.kind === 'video' ? 'videos' : 'imagens'}` });
    }
    if (job.status !== 'completed') return say(`Aprovado. ${STATUS_LABEL[job.status]}. ${job.kind === 'video' ? 'Vídeo leva alguns minutos.' : 'Imagem leva cerca de um minuto.'}`, cobrado);

    await noteConversation(r.id, { seenAt: new Date().toISOString() });
    const result = say('Pronto e salvo na Creator Lab. A pessoa já vê o resultado no cartão.', {
      ...cobrado, arquivos: job.outputs.map((o, i) => ({ ...(job.kind === 'image' ? { id_na_biblioteca: `${job.id}/${i}` } : {}), link: o.url })),
    });
    if (job.kind === 'image' && job.outputs[0]?.path) {
      const data = await preview(job.outputs[0].path);
      if (data) result.content.push({ type: 'image', data, mimeType: 'image/jpeg' });
    }
    return result;
  };

  tool('ver_conta', {
    title: 'Ver conta',
    description: 'Plano, créditos disponíveis, gerações em andamento e pedidos esperando aprovação.',
    inputSchema: z.object({}),
    annotations: { title: 'Ver conta', ...reads },
  }, async () => {
    const [profile, active, requests] = await Promise.all([
      adminDb.collection('users').doc(uid).get(),
      adminDb.collection('gen_jobs').where('uid', '==', uid).where('active', '==', true).get(),
      listRequests(uid),
    ]);
    const data = profile.data() || {};
    const account = getAccountState(data);
    return text({
      plano: account.planLabel || 'Sem plano', situacao: account.statusLabel, creditos: account.credits, renovacao: account.renewalLabel,
      termos_de_geracao_aceitos: data.genTerms?.version === GEN_TERMS_VERSION,
      geracoes_em_andamento: active.size,
      esperando_aprovacao: requests.filter(r => r.status === 'pending').map(r => ({ pedido: r.id, tipo: KIND_NAME[r.kind], modelo: r.modelName, creditos: r.credits })),
      aprovar_em: page,
    });
  });

  tool('ver_id_visual', {
    title: 'Ver ID Visual',
    description: 'Marcas salvas na conta: cores, fonte e letterings. Leia antes de criar algo para uma marca.',
    inputSchema: z.object({}),
    annotations: { title: 'Ver ID Visual', ...reads },
  }, async () => {
    const kits = await listBrandKits(uid);
    if (!kits.length) return text({ marcas: [], aviso: 'Nenhuma ID Visual salva. A pessoa pode criar uma na Creator Lab, em ID Visual.' });
    return text({
      marcas: kits.map(k => ({
        nome: k.name, cores: k.colors, cores_das_referencias: k.colorRefs.flatMap(r => r.palette).slice(0, 12),
        fonte: BRAND_FONTS.find(f => f.id === k.textStyle.fontId)?.label, cor_do_texto: k.textStyle.textColor, cor_da_tarja: k.textStyle.boxColor,
        letterings: k.letterings.map(l => ({ nome: l.name, uso: LETTERING_ROLES.find(r => r.id === l.role)?.label, texto: l.text || undefined, arquivo: l.url })),
      })),
    });
  });

  tool('listar_modelos', {
    title: 'Listar modelos',
    description: 'Modelos de imagem ou de vídeo, com as opções que cada um aceita e o menor preço em créditos.',
    inputSchema: z.object({ tipo: z.enum(['imagem', 'video']) }),
    annotations: { title: 'Listar modelos', ...reads },
  }, async ({ tipo }: { tipo: 'imagem' | 'video' }) => {
    const kind = KIND_OF[tipo];
    const usable = GEN_MODELS.filter(m => m.kind === kind && (m.modes.includes(MODES[kind].text) || m.modes.includes(MODES[kind].image)));
    return text({ modelos: usable.map(describeModel) });
  });

  tool('orcar_geracao', {
    title: 'Orçar geração',
    description: 'Preço exato em créditos de uma imagem ou vídeo. Não cria pedido e não cobra.',
    inputSchema: z.object({ ...configShape, com_imagem_de_referencia: z.boolean().optional() }),
    annotations: { title: 'Orçar geração', ...reads },
  }, async (a: ConfigArgs & { com_imagem_de_referencia?: boolean }) => {
    const { model, mode, config } = resolveConfig(a, a.com_imagem_de_referencia === true);
    const profile = (await adminDb.collection('users').doc(uid).get()).data() as AccountProfile | undefined;
    const credits = quote(model, config, mode).credits;
    const free = isFree(profile, { tool: model.kind === 'video' ? 'gen-video' : 'gen-image', credits });
    return text({ modelo: model.name, configuracao: config, creditos: credits, ...(free ? { gratis: FREE_NOTE } : {}), saldo: getAccountState(profile).credits });
  });

  tool('pedir_geracao', {
    title: 'Pedir geração',
    description: 'Cria um pedido de imagem ou vídeo e mostra um cartão na conversa. Não gera e não cobra: isso só acontece quando a pessoa aprova, no cartão ou na Creator Lab. Devolve também o link de aprovação.',
    inputSchema: z.object({
      ...configShape,
      prompt: z.string().describe('Descrição completa do que gerar, em inglês, até 2500 caracteres.'),
      evitar: z.string().optional().describe('O que não deve aparecer.'),
      imagens_de_referencia: z.array(z.string()).max(10).optional().describe('Ids de ver_referencias, enviar_referencia ou ver_biblioteca. Em vídeo, é a imagem que será animada.'),
    }),
    annotations: { title: 'Pedir geração', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: CARD_URI, visibility: ['model'] } },
  }, async (a: ConfigArgs & { prompt: string; evitar?: string; imagens_de_referencia?: string[] }) => {
    const ids = a.imagens_de_referencia || [];
    const { model, mode, config } = resolveConfig(a, ids.length > 0);
    const images = await resolveImages(uid, ids);
    const { request, repeated, cardCode } = await createRequest(caller, {
      modelId: model.id, mode, prompt: a.prompt, negativePrompt: a.evitar || '', config, inputs: { images: images.map(i => i.path) },
    }, images.map(i => i.url));
    const shown = await card(request, true);
    const balance = shown.saldo;
    const covered = shown.gratis || balance >= request.credits;
    const inChat = !shown.bloqueio && covered && !!cardCode;
    const result = text({
      pedido: request.id, situacao: 'Esperando a aprovação da pessoa. Nada foi gerado nem cobrado.', creditos: request.credits, ...(shown.gratis ? { gratis: FREE_NOTE } : {}), saldo: balance,
      ...(!covered ? { aviso: 'O saldo não cobre este pedido.' } : {}),
      ...(repeated ? { aviso_repetido: 'Este pedido já existia e continua esperando. Nenhum outro foi criado.' } : {}),
      aprova_no_chat: inChat, ...(shown.bloqueio ? { aprova_no_chat_motivo: shown.bloqueio } : {}),
      aprovar_em: shown.link, vence_em: request.expiresAt,
      proximo_passo: !covered ? 'Diga que o saldo não cobre e sugira uma opção mais barata.'
        : `${inChat ? 'Diga em uma frase que é só aprovar no cartão' : 'Mostre o link de aprovar_em e explique o motivo'} e chame acompanhar_pedido em seguida. Não pergunte se ela aprovou.`,
    });
    // O código de aprovação vai só aqui: `_meta` é do cartão, não do texto que a IA lê.
    result._meta = { [CARD_META]: { ...shown, ...(cardCode ? { codigo: cardCode } : {}) } };
    return result;
  });

  tool('ver_pedido', {
    title: 'Ver pedido',
    description: 'Situação de um pedido agora, sem esperar: aguardando aprovação, gerando, pronto (com prévia e link) ou recusado.',
    inputSchema: z.object({ pedido: z.string().describe('Id devolvido por pedir_geracao.') }),
    annotations: { title: 'Ver pedido', ...reads },
  }, async ({ pedido }: { pedido: string }) => {
    const r = await readRequest(uid, pedido);
    return tellRequest(r, await jobOf(r));
  });

  tool('acompanhar_pedido', {
    title: 'Acompanhar pedido',
    description: 'Espera a pessoa decidir no cartão (e, em imagem, o resultado ficar pronto) e devolve o que aconteceu. Chame logo depois de pedir_geracao, em vez de perguntar se ela aprovou.',
    inputSchema: z.object({ pedido: z.string().describe('Id devolvido por pedir_geracao.') }),
    annotations: { title: 'Acompanhar pedido', ...reads },
  }, async ({ pedido }: { pedido: string }, signal) => {
    const until = Date.now() + WAIT_MS;
    let r = await readRequest(uid, pedido);
    await noteConversation(r.id, { watchUntil: new Date(until + WAIT_GAP_MS).toISOString() });
    for (;;) {
      const job = await jobOf(r);
      const deciding = r.status === 'pending' || r.status === 'approving';
      const open = deciding || (r.kind !== 'video' && !!job && !SETTLED.has(job.status));
      if (open && !signal.aborted && Date.now() + WAIT_STEP_MS <= until) {
        await new Promise(done => setTimeout(done, WAIT_STEP_MS));
        r = await readRequest(uid, pedido);
        continue;
      }
      const again = open && !signal.aborted && Date.now() - Date.parse(r.decidedAt || r.createdAt) < PATIENCE_MS;
      if (!again) await noteConversation(r.id, { watchUntil: null });
      return tellRequest(r, job, again ? 'Ainda sem novidade. Chame acompanhar_pedido de novo agora, sem escrever nada e sem perguntar nada.'
        : deciding ? 'Pare de esperar e termine a resposta. Diga só que o cartão continua valendo até o prazo e que ela pode aprovar quando quiser. Não pergunte se ela aprovou.'
          : open || (r.kind === 'video' && job && !SETTLED.has(job.status)) ? 'Termine a resposta. Diga que foi aprovado e que o resultado aparece no cartão quando ficar pronto.'
            : undefined);
    }
  });

  const forCard = { ui: { visibility: ['app'] } };
  const cardReply = async (r: ConnectorRequest): Promise<Result> => {
    const shown = await card(r);
    return { ...text({ pedido: r.id, estado: shown.estado }), _meta: { [CARD_META]: shown } };
  };
  const cardDecision = z.object({ pedido: z.string(), codigo: z.string().describe('Código que só o cartão conhece.'), gratis: z.boolean().optional().describe('O cartão mostrava "grátis".') });

  tool('cartao_situacao', {
    title: 'Situação no cartão',
    description: 'Uso exclusivo do cartão de aprovação. Para consultar um pedido, use ver_pedido.',
    inputSchema: z.object({ pedido: z.string() }),
    annotations: { title: 'Situação no cartão', ...reads },
    _meta: forCard,
  }, async ({ pedido }: { pedido: string }) => cardReply(await readRequest(uid, pedido)));

  tool('cartao_aprovar', {
    title: 'Aprovar e gerar',
    description: 'Uso exclusivo do cartão, quando a pessoa clica em Aprovar. Cobra créditos. Exige um código que só o cartão tem: não chame.',
    inputSchema: cardDecision,
    annotations: { title: 'Aprovar e gerar', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    // Gasta créditos: o Claude Code sempre pergunta à pessoa, mesmo no modo automático ou com a conexão já liberada.
    _meta: { ...forCard, 'anthropic/requiresUserInteraction': true },
  }, async ({ pedido, codigo, gratis }: { pedido: string; codigo: string; gratis?: boolean }) => cardReply(await approveFromCard(caller, pedido, codigo, gratis === true)));

  tool('cartao_recusar', {
    title: 'Recusar pedido',
    description: 'Uso exclusivo do cartão, quando a pessoa clica em Recusar. Exige um código que só o cartão tem: não chame.',
    inputSchema: cardDecision,
    annotations: { title: 'Recusar pedido', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    _meta: forCard,
  }, async ({ pedido, codigo }: { pedido: string; codigo: string }) => {
    await denyFromCard(caller, pedido, codigo);
    return cardReply(await readRequest(uid, pedido));
  });

  tool('ver_referencias', {
    title: 'Ver referências',
    description: 'Imagens que a pessoa enviou, pela página da Creator Lab ou pela conversa, da mais nova para a mais antiga. Mostra as primeiras para você ver o que há nelas.',
    inputSchema: z.object({ mostrar: z.number().int().min(0).max(6).optional().describe('Quantas imagens mostrar. Padrão: 3.') }),
    annotations: { title: 'Ver referências', ...reads },
  }, async ({ mostrar = 3 }: { mostrar?: number }) => {
    const list = await listReferences(uid);
    const shown = await Promise.all(list.slice(0, mostrar).map(r => preview(r.path, [[640, 70], [448, 60]])));
    const result = text({
      referencias: list.map(r => ({ id: r.id, nome: r.name, enviada_pela: r.source === 'chat' ? 'conversa' : 'página', tamanho: `${r.width}x${r.height}`, criada_em: r.createdAt })),
      ...(list.length ? { imagens_abaixo: list.slice(0, mostrar).filter((_, i) => shown[i]).map(r => r.id) } : { aviso: 'Nenhuma referência enviada ainda.' }),
      enviar_em: page,
    });
    for (const data of shown) if (data) result.content.push({ type: 'image', data, mimeType: 'image/jpeg' });
    return result;
  });

  tool('enviar_referencia', {
    title: 'Enviar referência',
    description: 'Prepara o envio de uma imagem que a pessoa mandou na conversa (um arquivo que você consegue ler). Devolve um comando para você rodar e o id da referência. Só serve se você roda comandos no computador dela; se não, peça que ela suba a imagem na página da Creator Lab.',
    inputSchema: z.object({
      nome: z.string().describe('Nome curto que ajude a pessoa a reconhecer a imagem.'),
      formato: z.enum(Object.keys(REFERENCE_TYPES) as [keyof typeof REFERENCE_TYPES, ...(keyof typeof REFERENCE_TYPES)[]]),
    }),
    annotations: { title: 'Enviar referência', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ nome, formato }: { nome: string; formato: keyof typeof REFERENCE_TYPES }) => {
    const upload = await startUpload(uid, nome, formato);
    const headers = Object.entries(upload.headers).map(([k, v]) => `-H '${k}: ${v}'`).join(' ');
    return text({
      referencia: upload.id,
      comando: `curl -sS --fail-with-body -X PUT ${headers} --upload-file 'CAMINHO_DO_ARQUIVO' '${upload.url}'`,
      como_usar: 'Troque CAMINHO_DO_ARQUIVO pelo caminho da imagem e rode. Sem erro, a referência já pode entrar em pedir_geracao. Até 10 MB. O endereço é temporário: não mostre à pessoa.',
      vale_ate: upload.expiresAt,
    });
  });

  tool('ver_biblioteca', {
    title: 'Ver biblioteca',
    description: 'Últimas imagens ou vídeos prontos na conta, com link. O id de uma imagem serve de referência em pedir_geracao.',
    inputSchema: z.object({
      tipo: z.enum(['imagem', 'video']),
      busca: z.string().optional().describe('Palavra do prompt.'),
      quantidade: z.number().int().min(1).max(CONNECTOR_LIMITS.library).optional(),
    }),
    annotations: { title: 'Ver biblioteca', ...reads },
  }, async ({ tipo, busca, quantidade = 10 }: { tipo: 'imagem' | 'video'; busca?: string; quantidade?: number }) => {
    const term = busca?.trim().toLowerCase();
    const jobs = (await jobsOf(uid))
      .filter(j => j.kind === KIND_OF[tipo] && j.status === 'completed' && j.outputs?.length && (!term || j.prompt.toLowerCase().includes(term)))
      .sort((a, b) => b.id.localeCompare(a.id))
      .slice(0, quantidade);
    return text({
      itens: jobs.map(j => ({
        ids: j.outputs.map((o, i) => (o.path ? `${j.id}/${i}` : null)).filter(Boolean), modelo: j.modelName, criado_em: j.createdAt,
        prompt: j.prompt.slice(0, 240), links: j.outputs.map(o => o.url),
      })),
    });
  });

  return server;
}
