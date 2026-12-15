// ─────────────────────────────────────────────────────────────
// Geração de imagens e vídeos — catálogo, opções e preço (fonte única)
// A tela e o servidor leem daqui: o preço mostrado é sempre o cobrado.
// Só entram modelos com preço confirmado na KIE AI (docs.kie.ai, kie.ai/pricing).
// Para mudar preço ou modelo, edite só este arquivo.
// ─────────────────────────────────────────────────────────────

export type GenKind = 'image' | 'video' | 'audio';
/** r2v: vídeo guiado por imagens de referência (personagem, produto, cenário), sem frame inicial. */
/** avatar: uma foto e um áudio de fala viram um vídeo com sincronia labial (Kling AI Avatar). */
export type GenMode = 't2i' | 'i2i' | 't2v' | 'i2v' | 'r2v' | 'v2v' | 't2a' | 'avatar';

/** Versão dos termos de uso da geração. Mudou o texto? Suba a versão: todos aceitam de novo. */
export const GEN_TERMS_VERSION = '2026-11-04';

/**
 * Regra de preço (docs/creditos-multiplos.md, forma B):
 * - custo em reais = custo em dólar × câmbio com IOF e taxas do cartão internacional;
 * - cada crédito cobrado cobre no máximo R$ 0,067 de custo;
 * - acima de 20 créditos, o preço sobe para o múltiplo de 5 seguinte (números fáceis de ler);
 * - cada tipo tem um piso (imagem 8, vídeo 5, trilha 8), e alguns modelos têm piso próprio (`minCredits`).
 */
export const USD_TO_BRL = 5.72;
export const MAX_COST_PER_CREDIT_BRL = 0.067;
/** Piso por tipo: a imagem barata não cai abaixo de ~2× o custo; rascunhos têm piso próprio de 5. */
export const KIND_MIN_CREDITS: Record<GenKind, number> = { image: 8, video: 5, audio: 8 };
/** A KIE vende créditos a US$ 0,005 cada: serve para conferir o consumo real de cada geração. */
export const KIE_USD_PER_CREDIT = 0.005;

export function creditsForUsd(usd: number, floor = 5) {
  let credits = Math.ceil((usd * USD_TO_BRL) / MAX_COST_PER_CREDIT_BRL - 1e-9);
  if (credits > 20) credits = 5 * Math.ceil(credits / 5);
  return Math.max(floor, credits);
}

export interface GenConfig {
  aspect?: string;
  resolution?: string;
  duration?: number;
  quality?: string;
  audio?: boolean;
  /**
   * Referências → vídeo: soma dos segundos dos vídeos de referência (arredondados para cima, um a um).
   * A KIE cobra esses segundos; o servidor mede os arquivos e grava o valor medido.
   */
  refSeconds?: number;
  /**
   * Avatar falante: segundos do áudio de fala (arredondados para cima). O vídeo dura o mesmo que o áudio e a KIE
   * cobra por segundo; o servidor mede o arquivo e grava o valor medido.
   */
  audioSeconds?: number;
}

/** Áudio de fala do modo avatar (Kling AI Avatar 2.0). */
export interface AvatarAudioSpec {
  maxSeconds: number;
  maxBytes: number;
}

/** Vídeos de referência aceitos no modo r2v (limites de cada modelo em docs.kie.ai, conferidos em 03/12/2026). */
export interface RefVideoSpec {
  /** Quantos vídeos a plataforma aceita (a KIE às vezes aceita mais). */
  max: number;
  /** Duração de cada vídeo, em segundos. */
  minSeconds: number;
  maxSeconds: number;
  /** Soma das durações dos vídeos. */
  maxTotalSeconds: number;
  /** Vídeos de entrada + duração gerada não podem passar disto (Wan 3.0: 30 s). */
  maxCombinedSeconds?: number;
  /** Área em pixels aceita (Seedance: de 480p a 720p). */
  minPixels?: number;
  maxPixels?: number;
  /** Como o prompt cita os vídeos. */
  syntax?: string;
  /** Tamanho máximo de cada vídeo (padrão: GEN_LIMITS.refVideoMaxBytes). */
  maxBytes?: number;
  /** Preço em dólar com vídeo de referência (a KIE tem tabela própria e soma os segundos de entrada). */
  priceUsd: (c: GenConfig, refSeconds: number) => number;
}

/** Áudios de referência aceitos no modo r2v (HappyWan: voz, música ou som para o vídeo seguir). */
export interface RefAudioSpec {
  max: number;
  minSeconds: number;
  maxSeconds: number;
  maxTotalSeconds: number;
  maxBytes: number;
  /** Como o prompt cita os áudios. */
  syntax?: string;
}

/** Arredondamento dos segundos de cada vídeo de referência (igual na tela e no servidor). */
export const refVideoSeconds = (durations: number[]) => durations.reduce((t, d) => t + Math.max(1, Math.ceil(d - 0.05)), 0);


export interface GenOption<T extends string | number = string> {
  value: T;
  label: string;
  hint?: string;
}

export interface GenModel {
  id: string;
  kind: GenKind;
  name: string;
  tagline: string;
  badges: string[];
  modes: GenMode[];
  aspects?: GenOption[];
  resolutions?: GenOption[];
  durations?: GenOption<number>[];
  qualities?: GenOption[];
  /** Título do grupo de `qualities` na tela, quando o campo serve a outra coisa (ex.: fundo do Nano Banana 3). */
  qualityLabel?: string;
  /** Áudio opcional (liga e desliga). */
  audioToggle?: boolean;
  /** Áudio sempre gerado pelo modelo. */
  nativeAudio?: boolean;
  /**
   * Imagens de entrada aceitas em cada modo: o máximo que o provedor aceita (esquema de cada modelo em docs.kie.ai,
   * conferido em 23/11/2026). Quando o limite depende da configuração, `maxImagesBy` refina.
   */
  maxImages?: Partial<Record<GenMode, number>>;
  /** Limite que depende da configuração (ex.: Kling 4.0, frames por duração). */
  maxImagesBy?: (mode: GenMode, c: GenConfig) => number | undefined;
  /** Opções que o provedor restringe num modo (ex.: Grok com várias referências só até 720p). */
  modeLimits?: Partial<Record<GenMode, { resolutions?: string[]; aspects?: string[] }>>;
  /** Como o prompt cita as imagens, por modo, quando o modelo tem sintaxe própria (ex.: @image1). */
  refSyntax?: Partial<Record<GenMode, string>>;
  /** Aceita vídeos de referência no modo r2v. */
  refVideos?: RefVideoSpec;
  /** Aceita áudios de referência no modo r2v. Os segundos de áudio não entram no preço. */
  refAudios?: RefAudioSpec;
  /** Modo avatar: o áudio de fala aceito (o preço vem dos segundos dele, em `audioSeconds`). */
  avatarAudio?: AvatarAudioSpec;
  /** Reserva na OpenRouter quando a KIE cai (o mesmo modelo, preço próprio). Sem o campo: não há reserva. */
  fallback?: FallbackSpec;
  defaults: GenConfig;
  /** Preço em dólar da configuração escolhida (tabela oficial da KIE); alguns modos têm tabela própria. */
  priceUsd: (c: GenConfig, mode?: GenMode) => number;
  /**
   * Piso em créditos deste modelo, no lugar do piso do tipo (ex.: rascunhos a 5, Veo Lite a 20).
   * O cobrado é o maior entre isto e a regra de custo.
   */
  minCredits?: (c: GenConfig) => number;
  /** Empresa do modelo (agrupa a lista). */
  family?: string;
  /** Aparece entre os recomendados, antes de "ver todos". */
  featured?: boolean;
  /** Selo curto de destaque (ex.: "Mais barato"). */
  highlight?: string;
  /** Ajusta combinações que o provedor não aceita (ex.: 10 s não existe em 1080p). */
  constrain?: (c: GenConfig) => GenConfig;
}

const IMAGE_ASPECTS: GenOption[] = [
  { value: '9:16', label: '9:16', hint: 'Reels e Stories' },
  { value: '4:5', label: '4:5', hint: 'Feed' },
  { value: '1:1', label: '1:1', hint: 'Quadrado' },
  { value: '16:9', label: '16:9', hint: 'Horizontal' },
  { value: '3:4', label: '3:4', hint: 'Retrato' },
  { value: '21:9', label: '21:9', hint: 'Cinema' },
];

const VIDEO_ASPECTS: GenOption[] = [
  { value: '9:16', label: '9:16', hint: 'Reels e Stories' },
  { value: '16:9', label: '16:9', hint: 'Horizontal' },
  { value: '1:1', label: '1:1', hint: 'Quadrado' },
];

const BASE_MODELS: GenModel[] = [
  {
    id: 'nano-banana-2',
    kind: 'image',
    name: 'Nano Banana 2',
    tagline: 'Rápido e fiel ao prompt. O melhor custo para frames, testes e volume.',
    badges: ['Até 4K', 'Edita com referência'],
    modes: ['t2i', 'i2i'],
    aspects: IMAGE_ASPECTS,
    resolutions: [
      { value: '1K', label: '1K', hint: 'Teste' },
      { value: '2K', label: '2K', hint: 'Entrega' },
      { value: '4K', label: '4K', hint: 'Impressão' },
    ],
    maxImages: { i2i: 10 },
    defaults: { aspect: '9:16', resolution: '2K' },
    priceUsd: (c) => ({ '1K': 0.04, '2K': 0.06, '4K': 0.09 } as Record<string, number>)[c.resolution || '2K'] ?? 0.09,
  },
  {
    id: 'nano-banana-pro',
    kind: 'image',
    name: 'Nano Banana Pro',
    tagline: 'O modelo mais caro e mais capaz: máximo detalhe, textos legíveis e composições complexas.',
    badges: ['Premium', 'Texto na imagem', 'Alto detalhe'],
    modes: ['t2i', 'i2i'],
    aspects: IMAGE_ASPECTS,
    resolutions: [
      { value: '1K', label: '1K', hint: 'Teste' },
      { value: '2K', label: '2K', hint: 'Entrega' },
      { value: '4K', label: '4K', hint: 'Impressão' },
    ],
    maxImages: { i2i: 8 },
    defaults: { aspect: '9:16', resolution: '2K' },
    priceUsd: (c) => (c.resolution === '4K' ? 0.12 : 0.09),
    minCredits: (c) => (c.resolution === '4K' ? 12 : 8),
  },
  {
    id: 'kling-3',
    kind: 'video',
    name: 'Kling 3.0',
    tagline: 'Movimento natural e física convincente. Primeiro e último frame.',
    badges: ['Até 10 s', 'Áudio opcional', 'Último frame'],
    modes: ['t2v', 'i2v'],
    aspects: VIDEO_ASPECTS,
    durations: [
      { value: 5, label: '5 s' },
      { value: 10, label: '10 s' },
    ],
    qualities: [
      { value: 'std', label: 'Padrão', hint: '720p' },
      { value: 'pro', label: 'Pro', hint: '1080p' },
      { value: '4k', label: '4K', hint: 'Ultra' },
    ],
    audioToggle: true,
    maxImages: { i2v: 2 },
    defaults: { aspect: '9:16', duration: 5, quality: 'pro', audio: false },
    priceUsd: (c) => {
      const perSecond = c.quality === '4k' ? 0.335 : c.quality === 'std' ? (c.audio ? 0.10 : 0.07) : (c.audio ? 0.135 : 0.09);
      return perSecond * (c.duration === 10 ? 10 : 5);
    },
  },
  {
    id: 'veo-fast',
    kind: 'video',
    name: 'Veo 3.1 Fast',
    tagline: 'Google Veo com som e fala nativos. Ótimo para cenas com diálogo.',
    badges: ['Áudio e fala nativos', '8 s', 'Até 3 referências'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS.filter(a => a.value !== '1:1'),
    resolutions: [
      { value: '720p', label: '720p', hint: 'Teste' },
      { value: '1080p', label: '1080p', hint: 'Entrega' },
    ],
    durations: [{ value: 8, label: '8 s' }],
    nativeAudio: true,
    maxImages: { i2v: 2, r2v: 3 },
    defaults: { aspect: '9:16', resolution: '1080p', duration: 8 },
    priceUsd: (c) => (c.resolution === '720p' ? 0.30 : 0.325),
  },
  {
    id: 'veo-quality',
    kind: 'video',
    name: 'Veo 3.1 Quality',
    tagline: 'A versão de máxima qualidade do Veo, para a entrega final.',
    badges: ['Qualidade máxima', 'Áudio e fala nativos', '8 s'],
    modes: ['t2v', 'i2v'],
    aspects: VIDEO_ASPECTS.filter(a => a.value !== '1:1'),
    resolutions: [
      { value: '720p', label: '720p' },
      { value: '1080p', label: '1080p', hint: 'Entrega' },
    ],
    durations: [{ value: 8, label: '8 s' }],
    nativeAudio: true,
    maxImages: { i2v: 2 },
    defaults: { aspect: '9:16', resolution: '1080p', duration: 8 },
    priceUsd: (c) => (c.resolution === '720p' ? 1.25 : 1.275),
  },
  {
    id: 'wan-v2v',
    kind: 'video',
    name: 'Wan 2.6',
    tagline: 'Transforma um vídeo seu mantendo o movimento: estilo, cenário, personagem.',
    badges: ['Vídeo para vídeo', 'Até 10 s'],
    modes: ['v2v'],
    resolutions: [
      { value: '720p', label: '720p', hint: 'Teste' },
      { value: '1080p', label: '1080p', hint: 'Entrega' },
    ],
    durations: [
      { value: 5, label: '5 s' },
      { value: 10, label: '10 s' },
    ],
    defaults: { resolution: '1080p', duration: 5 },
    priceUsd: (c) => {
      const table = c.resolution === '720p' ? { 5: 0.35, 10: 0.70 } : { 5: 0.53, 10: 1.05 };
      return table[c.duration === 10 ? 10 : 5];
    },
  },
];

const perSec = (table: Record<string, number>, key: string | undefined, fallback: string, seconds: number) =>
  (table[key || fallback] ?? table[fallback]) * seconds;

const DUR_5_10: GenOption<number>[] = [{ value: 5, label: '5 s' }, { value: 10, label: '10 s' }];
const DUR_5_15: GenOption<number>[] = [...DUR_5_10, { value: 15, label: '15 s' }];
const SEEDANCE_PIXELS = { minPixels: 409_600, maxPixels: 927_408 };
/** Seedance 2.5 aceita de 4 a 30 s; estas são as durações oferecidas. */
const SEEDANCE25_DURS: GenOption<number>[] = [4, 5, 6, 8, 10, 12, 15].map(v => ({ value: v, label: `${v} s` }));
/**
 * HappyWan (docs.kie.ai/market/happywan/video, 15/12/2026). A KIE aceita de 2 a 45 s; a duração "automática" (-1)
 * fica de fora porque o preço só seria conhecido depois. Proporção "adaptive" é usada sozinha no modo com frame.
 */
const HAPPYWAN_DURS: GenOption<number>[] = [3, 5, 8, 10, 12, 15, 20, 30, 45].map(v => ({ value: v, label: `${v} s` }));
const HAPPYWAN_ASPECTS: GenOption[] = [...VIDEO_ASPECTS, { value: '3:4', label: '3:4', hint: 'Retrato' }, { value: '4:3', label: '4:3', hint: 'Clássico' }, { value: '21:9', label: '21:9', hint: 'Cinema' }];
/** Vídeos: até 10, MP4/MOV de 2 a 45 s e até 100 MB cada, somando até 45 s; entrada + saída até 90 s. */
const HAPPYWAN_REF_VIDEOS = { max: 10, minSeconds: 2, maxSeconds: 45, maxTotalSeconds: 45, maxCombinedSeconds: 90, maxBytes: 100 * 1024 * 1024, syntax: 'Video1, Video2…' };
/** Áudios: até 10, MP3/WAV de 2 a 45 s e até 15 MB cada, somando até 45 s. */
/**
 * Kling AI Avatar 2.0 (docs.kie.ai/market/kling/ai-avatar-standard e -pro, 15/12/2026): uma foto JPG/PNG até 10 MB e um
 * áudio de até 5 min e 100 MB. A KIE aceita MP3, WAV, AAC, MP4 e OGG; a plataforma aceita MP3, WAV e M4A, cuja
 * duração o servidor consegue medir para cobrar (o preço é por segundo de áudio).
 */
const KLING_AVATAR_AUDIO: AvatarAudioSpec = { maxSeconds: 300, maxBytes: 100 * 1024 * 1024 };
const HAPPYWAN_REF_AUDIOS: RefAudioSpec = { max: 10, minSeconds: 2, maxSeconds: 45, maxTotalSeconds: 45, maxBytes: 15 * 1024 * 1024, syntax: 'Audio1, Audio2…' };

/** GPT Image 2.6 (Flare e Sunburst): formatos aceitos e níveis de qualidade da KIE. */
const GPT26_ASPECTS: GenOption[] = IMAGE_ASPECTS.concat([{ value: '4:3', label: '4:3', hint: 'Clássico' }, { value: '2:3', label: '2:3', hint: 'Retrato' }]);
const GPT26_QUALITIES: GenOption[] = [
  { value: 'low', label: 'Rascunho' }, { value: 'medium', label: 'Padrão' }, { value: 'high', label: 'Alta' },
  { value: 'xhigh', label: 'Máxima' }, { value: 'max', label: 'Ultra', hint: 'Mais caro' },
];
/**
 * O GPT Image 2.6 é cobrado por tokens. Valores de referência da KIE por imagem (kie.ai/gpt-image-2-6, 26/11/2026),
 * por qualidade em 1K / 2K / 4K, com 10% de folga para formatos verticais. Com referências, + ~US$ 0,011 por imagem:
 * cobramos 8 (US$ 0,09) no modo com referência.
 */
const GPT26_TABLE: Record<string, [number, number, number]> = {
  low: [0.0222, 0.045, 0.0747], medium: [0.0391, 0.0795, 0.1321], high: [0.0474, 0.0963, 0.1601],
  xhigh: [0.0843, 0.1713, 0.2846], max: [0.1896, 0.3853, 0.6404],
};
const gpt26Price = (c: GenConfig, mode?: GenMode) => {
  const row = GPT26_TABLE[c.quality || 'medium'] ?? GPT26_TABLE.medium;
  const base = row[c.resolution === '1K' ? 0 : c.resolution === '4K' ? 2 : 1];
  return base * 1.1 + (mode === 'i2i' ? 0.09 : 0);
};

/**
 * Motores adicionais da KIE (preço e campos conferidos em docs.kie.ai e nas páginas de preço, nov/2026).
 * Ficaram de fora os que têm preço ambíguo na própria KIE (Seedance 2 padrão, Imagen 4 Ultra,
 * Seedream 4.5, Wan 2.7 vídeo para vídeo) até a KIE publicar o valor por configuração.
 */
const EXTRA_MODELS: GenModel[] = [
  // ── Imagem ────────────────────────────────────────────────
  {
    id: 'gpt-image-2', kind: 'image', family: 'OpenAI', featured: true,
    name: 'GPT Image 2',
    tagline: 'O modelo de imagem da OpenAI: entende pedidos longos e acerta texto e layout.',
    badges: ['Texto e layout', 'Até 16 referências'],
    modes: ['t2i', 'i2i'],
    aspects: IMAGE_ASPECTS.filter(a => a.value !== '4:5').concat([{ value: '4:3', label: '4:3', hint: 'Clássico' }]),
    resolutions: [{ value: '1K', label: '1K', hint: 'Teste' }, { value: '2K', label: '2K', hint: 'Entrega' }, { value: '4K', label: '4K', hint: 'Impressão' }],
    maxImages: { i2i: 16 },
    defaults: { aspect: '9:16', resolution: '2K' },
    priceUsd: (c) => ({ '1K': 0.03, '2K': 0.05, '4K': 0.08 } as Record<string, number>)[c.resolution || '2K'] ?? 0.08,
  },
  {
    id: 'gpt-image-26', kind: 'image', family: 'OpenAI', featured: true, highlight: 'Mais novo',
    name: 'GPT Image 2.6',
    tagline: 'A versão Sunburst do GPT Image 2.6: imagem refinada e edições consistentes, a mais nova da OpenAI.',
    badges: ['Edição consistente', 'Até 16 referências', 'Até 4K'],
    modes: ['t2i', 'i2i'],
    aspects: GPT26_ASPECTS,
    resolutions: [{ value: '1K', label: '1K', hint: 'Teste' }, { value: '2K', label: '2K', hint: 'Entrega' }, { value: '4K', label: '4K', hint: 'Impressão' }],
    qualities: GPT26_QUALITIES,
    maxImages: { i2i: 16 },
    defaults: { aspect: '9:16', resolution: '2K', quality: 'medium' },
    priceUsd: gpt26Price,
  },
  {
    id: 'gpt-image-26-flare', kind: 'image', family: 'OpenAI',
    name: 'GPT Image 2.6 Flare',
    tagline: 'A versão rápida do GPT Image 2.6, com layout melhor para pôster, produto e peças com texto.',
    badges: ['Rápido', 'Layout e texto', 'Até 16 referências'],
    modes: ['t2i', 'i2i'],
    aspects: GPT26_ASPECTS,
    resolutions: [{ value: '1K', label: '1K', hint: 'Teste' }, { value: '2K', label: '2K', hint: 'Entrega' }, { value: '4K', label: '4K', hint: 'Impressão' }],
    qualities: GPT26_QUALITIES,
    maxImages: { i2i: 16 },
    defaults: { aspect: '9:16', resolution: '2K', quality: 'medium' },
    priceUsd: gpt26Price,
  },
  {
    id: 'gpt-image-26-economy', kind: 'image', family: 'OpenAI', highlight: 'Rascunho',
    name: 'GPT Image 2.6 Economy',
    tagline: 'O GPT Image 2.6 em 1K pelo menor custo: para testar a ideia antes da versão final.',
    badges: ['1K', 'Até 16 referências'],
    modes: ['t2i', 'i2i'],
    aspects: [
      { value: '9:16', label: '9:16', hint: 'Reels e Stories' }, { value: '1:1', label: '1:1', hint: 'Quadrado' },
      { value: '16:9', label: '16:9', hint: 'Horizontal' }, { value: '2:3', label: '2:3', hint: 'Retrato' },
      { value: '4:3', label: '4:3', hint: 'Clássico' }, { value: '21:9', label: '21:9', hint: 'Cinema' },
    ],
    maxImages: { i2i: 16 },
    defaults: { aspect: '9:16' },
    priceUsd: () => 0.025,
    minCredits: () => 5, // rascunho
  },
  {
    id: 'nano-banana-3', kind: 'image', family: 'Google', featured: true, highlight: 'Mais novo',
    name: 'Nano Banana 3',
    tagline: 'O Nano Banana mais novo: até 8K, fundo transparente e até 14 referências (10 de objeto e 4 de personagem).',
    badges: ['Até 8K', 'Fundo transparente', 'Até 14 referências'],
    modes: ['t2i', 'i2i'],
    // Proporções aceitas pela KIE (docs.kie.ai/market/google/nano-banana-3, 12/12/2026); "auto" fica de fora.
    aspects: [
      ...IMAGE_ASPECTS,
      { value: '2:3', label: '2:3', hint: 'Retrato' }, { value: '3:2', label: '3:2', hint: 'Foto' },
      { value: '4:3', label: '4:3', hint: 'Clássico' }, { value: '5:4', label: '5:4', hint: 'Quase quadrado' },
      { value: '1:4', label: '1:4', hint: 'Faixa alta' }, { value: '4:1', label: '4:1', hint: 'Banner' },
      { value: '1:8', label: '1:8', hint: 'Faixa muito alta' }, { value: '8:1', label: '8:1', hint: 'Banner longo' },
    ],
    resolutions: [
      { value: '1K', label: '1K', hint: 'Teste' }, { value: '2K', label: '2K', hint: 'Entrega' },
      { value: '4K', label: '4K', hint: 'Impressão' }, { value: '8K', label: '8K', hint: 'Máxima' },
    ],
    // O campo `background` da KIE: auto, transparent (PNG com transparência) ou opaque.
    qualityLabel: 'Fundo',
    qualities: [
      { value: 'auto', label: 'Automático' },
      { value: 'transparent', label: 'Transparente', hint: 'PNG recortado' },
      { value: 'opaque', label: 'Sólido' },
    ],
    maxImages: { i2i: 14 },
    defaults: { aspect: '9:16', resolution: '2K', quality: 'auto' },
    // kie.ai/nano-banana-3 (12/12/2026): 1K US$ 0,02 · 2K 0,03 · 4K 0,045 · 8K 0,09 por imagem.
    priceUsd: (c) => ({ '1K': 0.02, '2K': 0.03, '4K': 0.045, '8K': 0.09 } as Record<string, number>)[c.resolution || '2K'] ?? 0.09,
  },
  {
    id: 'kling-image-4', kind: 'image', family: 'Kling', highlight: 'Novo',
    name: 'Kling Image 4.0',
    tagline: 'O modelo de imagem da Kling: de 2K a 8K, com até 10 referências citadas no prompt.',
    badges: ['De 2K a 8K', 'Até 10 referências'],
    modes: ['t2i', 'i2i'],
    // Proporções aceitas pela KIE (docs.kie.ai/market/kling-4-0/image, 12/12/2026); "auto" fica de fora.
    aspects: [
      { value: '9:16', label: '9:16', hint: 'Reels e Stories' }, { value: '3:4', label: '3:4', hint: 'Retrato' },
      { value: '1:1', label: '1:1', hint: 'Quadrado' }, { value: '16:9', label: '16:9', hint: 'Horizontal' },
      { value: '2:3', label: '2:3', hint: 'Retrato' }, { value: '3:2', label: '3:2', hint: 'Foto' },
      { value: '4:3', label: '4:3', hint: 'Clássico' }, { value: '21:9', label: '21:9', hint: 'Cinema' },
    ],
    resolutions: [{ value: '2K', label: '2K', hint: 'Entrega' }, { value: '4K', label: '4K', hint: 'Impressão' }, { value: '8K', label: '8K', hint: 'Máxima' }],
    maxImages: { i2i: 10 },
    refSyntax: { i2i: '@image_1, @image_2…' },
    defaults: { aspect: '9:16', resolution: '2K' },
    // kie.ai/kling-image-4-0 (12/12/2026): 2K US$ 0,0565 · 4K 0,085 · 8K 0,1415 por imagem; cada referência + US$ 0,0025
    // (conta o máximo, 10, no modo com referência).
    priceUsd: (c, mode) => (({ '2K': 0.0565, '4K': 0.085, '8K': 0.1415 } as Record<string, number>)[c.resolution || '2K'] ?? 0.1415) + (mode === 'i2i' ? 0.025 : 0),
  },
  {
    id: 'nano-banana-21', kind: 'image', family: 'Google',
    name: 'Nano Banana 2.1',
    tagline: 'A nova versão do Nano Banana 2: mais fiel ao prompt e às referências, pelo mesmo custo baixo.',
    badges: ['Até 4K', 'Até 10 referências'],
    modes: ['t2i', 'i2i'],
    aspects: IMAGE_ASPECTS,
    resolutions: [{ value: '1K', label: '1K', hint: 'Teste' }, { value: '2K', label: '2K', hint: 'Entrega' }, { value: '4K', label: '4K', hint: 'Impressão' }],
    maxImages: { i2i: 10 },
    defaults: { aspect: '9:16', resolution: '2K' },
    priceUsd: (c) => ({ '1K': 0.02, '2K': 0.03, '4K': 0.045 } as Record<string, number>)[c.resolution || '2K'] ?? 0.045,
  },
  {
    id: 'seedream-55', kind: 'image', family: 'ByteDance', highlight: 'Mais novo',
    name: 'Seedream 5.5',
    tagline: 'O Seedream mais novo: fotorrealismo e edição em várias etapas sem perder o que já estava certo.',
    badges: ['Fotorrealismo', 'Até 10 referências', 'Até 3K'],
    modes: ['t2i', 'i2i'],
    aspects: IMAGE_ASPECTS.filter(a => a.value !== '4:5').concat([{ value: '4:3', label: '4:3', hint: 'Clássico' }]),
    resolutions: [{ value: '1K', label: '1K', hint: 'Teste' }, { value: '2K', label: '2K', hint: 'Entrega' }, { value: '3K', label: '3K', hint: 'Alta' }],
    maxImages: { i2i: 10 },
    defaults: { aspect: '9:16', resolution: '2K' },
    // Na edição, cada imagem de entrada é cobrada à parte (~US$ 0,0072 cada, medido em 26/11/2026).
    // O preço não sabe quantas vieram, então conta o máximo (10) para nunca ficar abaixo do custo.
    priceUsd: (c, mode) => (({ '1K': 0.018, '2K': 0.0315, '3K': 0.071 } as Record<string, number>)[c.resolution || '2K'] ?? 0.071) + (mode === 'i2i' ? 0.072 : 0),
  },
  {
    id: 'seedream-5-pro', kind: 'image', family: 'ByteDance', featured: true,
    name: 'Seedream 5.0 Pro',
    tagline: 'Fotorrealismo forte e edição com até 10 referências, da ByteDance.',
    badges: ['Fotorrealismo', 'Edita com referência'],
    modes: ['t2i', 'i2i'],
    aspects: IMAGE_ASPECTS.filter(a => a.value !== '4:5').concat([{ value: '4:3', label: '4:3', hint: 'Clássico' }]),
    resolutions: [{ value: '1K', label: '1K', hint: 'Teste' }, { value: '2K', label: '2K', hint: 'Entrega' }],
    maxImages: { i2i: 10 },
    defaults: { aspect: '9:16', resolution: '2K' },
    // + até 9 imagens extras de referência a US$ 0,0025 (a primeira é grátis); continua no piso de 8 créditos.
    priceUsd: (c) => (c.resolution === '1K' ? 0.035 : 0.07) + 0.0225,
  },
  {
    id: 'flux-3-klein', kind: 'image', family: 'Black Forest Labs', highlight: 'Mais barato',
    name: 'FLUX 3 Klein',
    tagline: 'Rapidíssimo e barato: ideal para testar composição antes de gastar na versão final.',
    badges: ['Até 4K', 'Edita com referência'],
    modes: ['t2i', 'i2i'],
    aspects: IMAGE_ASPECTS.concat([{ value: '4:3', label: '4:3', hint: 'Clássico' }]).filter(a => a.value !== '4:5'),
    resolutions: [{ value: '1K', label: '1K', hint: 'Teste' }, { value: '2K', label: '2K', hint: 'Entrega' }, { value: '4K', label: '4K', hint: 'Impressão' }],
    maxImages: { i2i: 10 },
    defaults: { aspect: '9:16', resolution: '2K' },
    priceUsd: (c) => ({ '1K': 0.008, '2K': 0.0125, '4K': 0.0325 } as Record<string, number>)[c.resolution || '2K'] ?? 0.0325,
    minCredits: () => 5, // rascunho
  },
  {
    id: 'ideogram-v3', kind: 'image', family: 'Ideogram',
    name: 'Ideogram V3',
    tagline: 'O melhor para tipografia, logotipos, capas e peças com texto.',
    badges: ['Tipografia', 'Design'],
    modes: ['t2i'],
    aspects: [
      { value: '9:16', label: '9:16', hint: 'Reels e Stories' }, { value: '3:4', label: '3:4', hint: 'Retrato' },
      { value: '1:1', label: '1:1', hint: 'Quadrado' }, { value: '4:3', label: '4:3', hint: 'Clássico' }, { value: '16:9', label: '16:9', hint: 'Horizontal' },
    ],
    qualities: [{ value: 'TURBO', label: 'Turbo', hint: 'Rápido' }, { value: 'BALANCED', label: 'Equilibrado' }, { value: 'QUALITY', label: 'Qualidade', hint: 'Final' }],
    defaults: { aspect: '9:16', quality: 'BALANCED' },
    priceUsd: (c) => ({ TURBO: 0.0175, BALANCED: 0.035, QUALITY: 0.05 } as Record<string, number>)[c.quality || 'BALANCED'] ?? 0.05,
    minCredits: (c) => (c.quality === 'TURBO' ? 5 : 8), // Turbo é rascunho
  },
  {
    id: 'imagen4-fast', kind: 'image', family: 'Google',
    name: 'Imagen 4 Fast',
    tagline: 'O Imagen do Google em versão rápida: boa fidelidade por um custo baixo.',
    badges: ['Rápido', 'Negative prompt'],
    modes: ['t2i'],
    aspects: [
      { value: '9:16', label: '9:16', hint: 'Reels e Stories' }, { value: '3:4', label: '3:4', hint: 'Retrato' },
      { value: '1:1', label: '1:1', hint: 'Quadrado' }, { value: '4:3', label: '4:3', hint: 'Clássico' }, { value: '16:9', label: '16:9', hint: 'Horizontal' },
    ],
    defaults: { aspect: '9:16' },
    priceUsd: () => 0.02,
    minCredits: () => 5, // rascunho
  },

  // ── Vídeo ─────────────────────────────────────────────────
  {
    id: 'veo-lite', kind: 'video', family: 'Google', highlight: 'Veo mais barato',
    name: 'Veo 3.1 Lite',
    tagline: 'O Veo com som e fala nativos pela metade do preço do Fast.',
    badges: ['Áudio e fala nativos', '8 s', 'Até 3 referências'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS.filter(a => a.value !== '1:1'),
    resolutions: [{ value: '720p', label: '720p', hint: 'Teste' }, { value: '1080p', label: '1080p', hint: 'Entrega' }],
    durations: [{ value: 8, label: '8 s' }],
    nativeAudio: true,
    maxImages: { i2v: 2, r2v: 3 },
    defaults: { aspect: '9:16', resolution: '1080p', duration: 8 },
    priceUsd: (c) => (c.resolution === '720p' ? 0.15 : 0.175),
    minCredits: () => 20, // piso de modelo premium (Veo com áudio nativo)
  },
  {
    id: 'kling-turbo', kind: 'video', family: 'Kling', featured: true,
    name: 'Kling 3.0 Turbo',
    tagline: 'O Kling mais rápido, com som sempre ligado. Ótimo para volume.',
    badges: ['Áudio nativo', 'Até 10 s'],
    modes: ['t2v', 'i2v'],
    aspects: VIDEO_ASPECTS,
    resolutions: [{ value: '720p', label: '720p', hint: 'Teste' }, { value: '1080p', label: '1080p', hint: 'Entrega' }],
    durations: DUR_5_10,
    nativeAudio: true,
    maxImages: { i2v: 1 },
    defaults: { aspect: '9:16', resolution: '1080p', duration: 5 },
    priceUsd: (c) => perSec({ '720p': 0.09, '1080p': 0.1125 }, c.resolution, '1080p', c.duration === 10 ? 10 : 5),
  },
  {
    id: 'kling-4', kind: 'video', family: 'Kling', highlight: 'Mais novo',
    name: 'Kling 4.0',
    tagline: 'A geração mais nova do Kling: movimento e coerência de cena em outro nível.',
    badges: ['Frames intermediários', 'Até 10 referências', 'Até 10 s'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS,
    resolutions: [{ value: '720p', label: '720p', hint: 'Teste' }, { value: '1080p', label: '1080p', hint: 'Entrega' }],
    durations: DUR_5_10,
    // Frames (inicial + intermediários + final): 6 em 5 s e 10 em 10 s. Referências: até 10. Mesmo preço nos dois modos.
    maxImages: { i2v: 10, r2v: 10 },
    maxImagesBy: (mode, c) => (mode === 'i2v' ? (c.duration === 10 ? 10 : 6) : undefined),
    refSyntax: { i2v: '@first_frame, @keyframe_1, @keyframe_2… e @last_frame', r2v: '@image_1, @image_2…' },
    // Com vídeo: tabela menor, mas a KIE cobra o maior entre 2× a saída e entrada + saída (kie.ai/kling-4-0).
    refVideos: {
      max: 3, minSeconds: 2, maxSeconds: 30, maxTotalSeconds: 30, syntax: '@video_1, @video_2…',
      priceUsd: (c, ref) => { const out = c.duration === 10 ? 10 : 5; return ({ '720p': 0.085, '1080p': 0.1275 } as Record<string, number>)[c.resolution || '1080p'] * Math.max(2 * out, out + ref); },
    },
    defaults: { aspect: '9:16', resolution: '1080p', duration: 5 },
    priceUsd: (c) => perSec({ '720p': 0.1425, '1080p': 0.2125 }, c.resolution, '1080p', c.duration === 10 ? 10 : 5),
  },
  {
    id: 'seedance-fast', kind: 'video', family: 'ByteDance', featured: true,
    name: 'Seedance 2 Fast',
    tagline: 'O Seedance da ByteDance: cenas cinematográficas com áudio, primeiro e último frame.',
    badges: ['Áudio nativo', 'Primeiro e último frame', 'Até 9 referências'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS,
    resolutions: [{ value: '480p', label: '480p', hint: 'Rascunho' }, { value: '720p', label: '720p', hint: 'Entrega' }],
    durations: DUR_5_10,
    nativeAudio: true,
    maxImages: { i2v: 2, r2v: 9 },
    // Com vídeo: tabela menor × (segundos de entrada + saída) (kie.ai/seedance-2-0).
    refVideos: {
      max: 3, minSeconds: 2, maxSeconds: 15, maxTotalSeconds: 15, ...SEEDANCE_PIXELS, syntax: 'Video1, Video2…',
      priceUsd: (c, ref) => perSec({ '480p': 0.034, '720p': 0.075 }, c.resolution, '720p', (c.duration === 10 ? 10 : 5) + ref),
    },
    defaults: { aspect: '9:16', resolution: '720p', duration: 5 },
    priceUsd: (c) => perSec({ '480p': 0.059, '720p': 0.124 }, c.resolution, '720p', c.duration === 10 ? 10 : 5),
  },
  {
    id: 'seedance-25', kind: 'video', family: 'ByteDance', featured: true, highlight: 'Mais novo',
    name: 'Seedance 2.5',
    tagline: 'O Seedance mais novo: até 1080p, cenas mais longas e até 16 imagens de referência na mesma cena.',
    badges: ['Áudio nativo', 'Até 16 referências', 'Até 1080p', '4 a 15 s'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS,
    resolutions: [{ value: '480p', label: '480p', hint: 'Rascunho' }, { value: '720p', label: '720p', hint: 'Teste' }, { value: '1080p', label: '1080p', hint: 'Entrega' }],
    durations: SEEDANCE25_DURS,
    nativeAudio: true,
    // A KIE aceita até 30 referências; a plataforma envia até 16 (MAX_INPUT_IMAGES).
    maxImages: { i2v: 2, r2v: 16 },
    refSyntax: { r2v: 'Image1, Image2… (dê um papel a cada uma)' },
    // Com vídeo: tabela menor × (segundos de entrada + saída) (kie.ai/seedance-2-5).
    refVideos: {
      max: 3, minSeconds: 2, maxSeconds: 30, maxTotalSeconds: 30, ...SEEDANCE_PIXELS, syntax: 'Video1, Video2…',
      priceUsd: (c, ref) => perSec({ '480p': 0.085, '720p': 0.19, '1080p': 0.475 }, c.resolution, '720p', (c.duration || 5) + ref),
    },
    defaults: { aspect: '9:16', resolution: '720p', duration: 5 },
    // Sem vídeo de entrada (kie.ai/seedance-2-5). O 4K sai em HEVC, que nem todo navegador toca: fica de fora.
    priceUsd: (c) => perSec({ '480p': 0.14, '720p': 0.315, '1080p': 0.79 }, c.resolution, '720p', c.duration || 5),
  },
  {
    id: 'seedance-25-flash', kind: 'video', family: 'ByteDance',
    name: 'Seedance 2.5 Flash',
    tagline: 'O Seedance 2.5 mais rápido e mais barato, em até 720p, com áudio e referências.',
    badges: ['Áudio nativo', 'Até 10 referências', '4 a 15 s'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS,
    resolutions: [{ value: '480p', label: '480p', hint: 'Rascunho' }, { value: '720p', label: '720p', hint: 'Entrega' }],
    durations: SEEDANCE25_DURS,
    nativeAudio: true,
    maxImages: { i2v: 2, r2v: 10 },
    refSyntax: { r2v: 'Image1, Image2… (dê um papel a cada uma)' },
    refVideos: {
      max: 3, minSeconds: 2, maxSeconds: 30, maxTotalSeconds: 30, ...SEEDANCE_PIXELS, syntax: 'Video1, Video2…',
      priceUsd: (c, ref) => perSec({ '480p': 0.0575, '720p': 0.1275 }, c.resolution, '720p', (c.duration || 5) + ref),
    },
    defaults: { aspect: '9:16', resolution: '720p', duration: 5 },
    priceUsd: (c) => perSec({ '480p': 0.0925, '720p': 0.205 }, c.resolution, '720p', c.duration || 5),
  },
  {
    id: 'kling-4-flash', kind: 'video', family: 'Kling',
    name: 'Kling 4.0 Flash',
    tagline: 'O Kling 4.0 rápido e mais barato, em 720p, com cenas de até 20 s.',
    badges: ['720p', 'Até 20 s', 'Até 10 referências'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS,
    durations: [{ value: 5, label: '5 s' }, { value: 10, label: '10 s' }, { value: 15, label: '15 s' }, { value: 20, label: '20 s' }],
    // Imagem → vídeo só com o primeiro frame (a versão Flash não aceita intermediários nem final).
    maxImages: { i2v: 1, r2v: 10 },
    refSyntax: { i2v: '@first_frame', r2v: '@image_1, @image_2…' },
    // Com vídeo: US$ 0,0565/s (kie.ai/kling-4-0-flash); a página não diz como soma a entrada, então segue a regra do Kling 4.0.
    refVideos: {
      max: 3, minSeconds: 2, maxSeconds: 20, maxTotalSeconds: 20, syntax: '@video_1, @video_2…',
      priceUsd: (c, ref) => { const out = c.duration || 5; return 0.0565 * Math.max(2 * out, out + ref); },
    },
    defaults: { aspect: '9:16', duration: 5 },
    priceUsd: (c) => 0.085 * (c.duration || 5),
  },
  {
    id: 'wan-30', kind: 'video', family: 'Alibaba', highlight: 'Mais novo',
    name: 'Wan 3.0',
    tagline: 'O Wan mais novo: áudio, cenas de até 30 s, primeiro e último frame e até 10 referências.',
    badges: ['Áudio opcional', 'Até 30 s', 'Até 10 referências'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: [...VIDEO_ASPECTS, { value: '3:4', label: '3:4', hint: 'Retrato' }, { value: '4:3', label: '4:3', hint: 'Clássico' }],
    resolutions: [{ value: '480P', label: '480p', hint: 'Rascunho' }, { value: '720P', label: '720p', hint: 'Teste' }, { value: '1080P', label: '1080p', hint: 'Entrega' }],
    durations: [...DUR_5_15, { value: 30, label: '30 s' }],
    audioToggle: true,
    maxImages: { i2v: 2, r2v: 10 },
    refSyntax: { r2v: 'Image1, Image2…' },
    // Mesma tabela, cobrada sobre entrada + saída; entrada + saída até 30 s (kie.ai/wan3.0-video).
    refVideos: {
      max: 3, minSeconds: 2, maxSeconds: 15, maxTotalSeconds: 15, maxCombinedSeconds: 30, syntax: 'Video1, Video2…',
      priceUsd: (c, ref) => perSec({ '480P': 0.04, '720P': 0.08, '1080P': 0.16 }, c.resolution, '1080P', (c.duration || 5) + ref),
    },
    defaults: { aspect: '9:16', resolution: '1080P', duration: 5, audio: true },
    // Mesmo preço com ou sem áudio (kie.ai/wan3.0-video).
    priceUsd: (c) => perSec({ '480P': 0.04, '720P': 0.08, '1080P': 0.16 }, c.resolution, '1080P', c.duration || 5),
  },
  {
    id: 'minimax-h3', kind: 'video', family: 'MiniMax', highlight: 'Mais novo',
    name: 'MiniMax H3',
    tagline: 'O sucessor do Hailuo: vídeo em 2K com áudio, primeiro e último frame e até 9 referências.',
    badges: ['Áudio nativo', 'Até 2K', 'Até 15 s'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS,
    resolutions: [{ value: '768P', label: '768p', hint: 'Teste' }, { value: '2K', label: '2K', hint: 'Entrega' }],
    durations: [{ value: 6, label: '6 s' }, { value: 10, label: '10 s' }, { value: 15, label: '15 s' }],
    nativeAudio: true,
    maxImages: { i2v: 2, r2v: 9 },
    // Mesma tabela, cobrada sobre entrada + saída, mais as imagens (kie.ai/minimax-h3).
    refVideos: {
      max: 3, minSeconds: 2, maxSeconds: 15, maxTotalSeconds: 15,
      priceUsd: (c, ref) => perSec({ '768P': 0.04, '2K': 0.065 }, c.resolution, '2K', (c.duration || 6) + ref) + 0.18,
    },
    defaults: { aspect: '9:16', resolution: '2K', duration: 6 },
    // + US$ 0,02 por imagem de entrada: até 2 frames ou 9 referências, cobrados pelo máximo do modo.
    priceUsd: (c, mode) => perSec({ '768P': 0.04, '2K': 0.065 }, c.resolution, '2K', c.duration || 6)
      + (mode === 'r2v' ? 0.18 : mode === 'i2v' ? 0.04 : 0),
  },
  {
    id: 'kling-avatar-std', kind: 'video', family: 'Kling', highlight: 'Novo',
    name: 'Kling AI Avatar 2.0',
    tagline: 'Uma foto e um áudio de fala viram um vídeo falando, com a boca sincronizada. Em 720p, até 5 minutos.',
    badges: ['Sincronia labial', '720p', 'Até 5 min'],
    modes: ['avatar'],
    maxImages: { avatar: 1 },
    avatarAudio: KLING_AVATAR_AUDIO,
    defaults: {},
    // kie.ai/kling-ai-avatar (15/12/2026): US$ 0,0505 por segundo em 720p (Standard). O vídeo dura o mesmo que o áudio.
    priceUsd: (c) => 0.0505 * Math.max(1, c.audioSeconds || 1),
  },
  {
    id: 'kling-avatar-pro', kind: 'video', family: 'Kling',
    name: 'Kling AI Avatar 2.0 Pro',
    tagline: 'O avatar falante em 1080p: mais detalhe no rosto e nas mãos, até 5 minutos.',
    badges: ['Sincronia labial', '1080p', 'Até 5 min'],
    modes: ['avatar'],
    maxImages: { avatar: 1 },
    avatarAudio: KLING_AVATAR_AUDIO,
    defaults: {},
    // kie.ai/kling-ai-avatar (15/12/2026): US$ 0,101 por segundo em 1080p (Pro).
    priceUsd: (c) => 0.101 * Math.max(1, c.audioSeconds || 1),
  },
  {
    id: 'happywan', kind: 'video', family: 'Alibaba', highlight: 'Novo',
    name: 'HappyWan',
    tagline: 'Texto, primeiro e último frame ou referências de imagem, vídeo e áudio, com cenas de até 45 s e som.',
    badges: ['Áudio opcional', 'Até 45 s', 'Imagem, vídeo e áudio de referência'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: HAPPYWAN_ASPECTS,
    resolutions: [{ value: '480P', label: '480p', hint: 'Rascunho' }, { value: '720P', label: '720p', hint: 'Teste' }, { value: '1080P', label: '1080p', hint: 'Entrega' }],
    durations: HAPPYWAN_DURS,
    audioToggle: true,
    // Limites da KIE (docs.kie.ai/market/happywan/video, 15/12/2026): até 50 imagens de referência; no frame, primeiro e último.
    maxImages: { i2v: 2, r2v: 50 },
    refSyntax: { r2v: 'Image1, Image2…' },
    refVideos: {
      ...HAPPYWAN_REF_VIDEOS,
      // A entrada é cobrada pelo mesmo preço da saída (kie.ai/happywan).
      priceUsd: (c, ref) => perSec({ '480P': 0.05, '720P': 0.10, '1080P': 0.20 }, c.resolution, '1080P', (c.duration || 5) + ref),
    },
    refAudios: HAPPYWAN_REF_AUDIOS,
    defaults: { aspect: '9:16', resolution: '1080P', duration: 5, audio: true },
    // kie.ai/happywan (15/12/2026): US$ 0,05/s em 480P, 0,10 em 720P, 0,20 em 1080P; com ou sem áudio, o mesmo preço.
    priceUsd: (c) => perSec({ '480P': 0.05, '720P': 0.10, '1080P': 0.20 }, c.resolution, '1080P', c.duration || 5),
  },
  {
    id: 'happywan-prime', kind: 'video', family: 'Alibaba',
    name: 'HappyWan Prime',
    tagline: 'A versão de maior qualidade do HappyWan, com as mesmas referências de imagem, vídeo e áudio.',
    badges: ['Maior qualidade', 'Até 45 s', 'Imagem, vídeo e áudio de referência'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: HAPPYWAN_ASPECTS,
    resolutions: [{ value: '480P', label: '480p', hint: 'Rascunho' }, { value: '720P', label: '720p', hint: 'Teste' }, { value: '1080P', label: '1080p', hint: 'Entrega' }],
    durations: HAPPYWAN_DURS,
    audioToggle: true,
    maxImages: { i2v: 2, r2v: 50 },
    refSyntax: { r2v: 'Image1, Image2…' },
    refVideos: {
      ...HAPPYWAN_REF_VIDEOS,
      // Saída e vídeo de entrada têm tabelas próprias (kie.ai/happywan).
      priceUsd: (c, ref) => perSec({ '480P': 0.068, '720P': 0.14, '1080P': 0.28 }, c.resolution, '1080P', c.duration || 5)
        + perSec({ '480P': 0.0408, '720P': 0.084, '1080P': 0.168 }, c.resolution, '1080P', ref),
    },
    refAudios: HAPPYWAN_REF_AUDIOS,
    defaults: { aspect: '9:16', resolution: '1080P', duration: 5, audio: true },
    // kie.ai/happywan (15/12/2026): US$ 0,068/s em 480P, 0,14 em 720P, 0,28 em 1080P.
    priceUsd: (c) => perSec({ '480P': 0.068, '720P': 0.14, '1080P': 0.28 }, c.resolution, '1080P', c.duration || 5),
  },
  {
    id: 'happyhorse-11', kind: 'video', family: 'Alibaba',
    name: 'HappyHorse 1.1',
    tagline: 'Vídeo da Alibaba com movimento natural, em 1080p, a partir de texto, imagem ou referências.',
    badges: ['Até 1080p', 'Até 15 s', 'Até 9 referências'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: [...VIDEO_ASPECTS, { value: '4:5', label: '4:5', hint: 'Feed' }],
    resolutions: [{ value: '720p', label: '720p', hint: 'Teste' }, { value: '1080p', label: '1080p', hint: 'Entrega' }],
    durations: DUR_5_15,
    maxImages: { i2v: 1, r2v: 9 },
    refSyntax: { r2v: '[Image 1], [Image 2]…' },
    defaults: { aspect: '9:16', resolution: '1080p', duration: 5 },
    priceUsd: (c) => perSec({ '720p': 0.1125, '1080p': 0.145 }, c.resolution, '1080p', c.duration || 5),
  },
  {
    id: 'grok-imagine', kind: 'video', family: 'xAI', highlight: 'Mais barato',
    name: 'Grok Imagine',
    tagline: 'O vídeo da xAI, com áudio sempre ligado e o menor custo por segundo.',
    badges: ['Áudio nativo', 'Até 15 s', 'Até 7 referências'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: [...VIDEO_ASPECTS, { value: '2:3', label: '2:3', hint: 'Retrato' }],
    resolutions: [{ value: '480p', label: '480p', hint: 'Rascunho' }, { value: '720p', label: '720p', hint: 'Teste' }, { value: '1080p', label: '1080p', hint: 'Entrega' }],
    durations: [{ value: 6, label: '6 s' }, { value: 10, label: '10 s' }, { value: 15, label: '15 s' }],
    nativeAudio: true,
    maxImages: { i2v: 1, r2v: 7 },
    // Com várias imagens a KIE só aceita até 720p.
    modeLimits: { r2v: { resolutions: ['480p', '720p'] } },
    refSyntax: { r2v: '@image1, @image2…' },
    defaults: { aspect: '9:16', resolution: '720p', duration: 6 },
    priceUsd: (c) => perSec({ '480p': 0.012, '720p': 0.0225, '1080p': 0.04 }, c.resolution, '720p', c.duration || 6),
  },
  {
    id: 'pixverse-v6', kind: 'video', family: 'PixVerse',
    name: 'PixVerse V6 Max',
    tagline: 'Efeitos e estilos virais com ótimo custo, áudio opcional.',
    badges: ['Até 1080p', 'Áudio opcional', 'Até 7 referências'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS,
    resolutions: [{ value: '540p', label: '540p', hint: 'Rascunho' }, { value: '720p', label: '720p', hint: 'Teste' }, { value: '1080p', label: '1080p', hint: 'Entrega' }],
    durations: DUR_5_10,
    audioToggle: true,
    // Com referências usa o PixVerse V6 Fusion (pixverse-v6/reference-to-video), mais barato que o V6 Max.
    maxImages: { i2v: 1, r2v: 7 },
    refSyntax: { r2v: '@img1, @img2…' },
    defaults: { aspect: '9:16', resolution: '1080p', duration: 5, audio: false },
    priceUsd: (c, mode) => {
      const t = mode === 'r2v'
        ? (c.audio ? { '540p': 0.036, '720p': 0.048, '1080p': 0.092 } : { '540p': 0.028, '720p': 0.036, '1080p': 0.072 })
        : c.audio ? { '540p': 0.044, '720p': 0.06, '1080p': 0.112 } : { '540p': 0.036, '720p': 0.044, '1080p': 0.088 };
      return perSec(t, c.resolution, '1080p', c.duration === 10 ? 10 : 5);
    },
  },
  {
    id: 'hailuo-23-std', kind: 'video', family: 'MiniMax',
    name: 'Hailuo 2.3',
    tagline: 'Movimento expressivo de pessoas e animação a partir de uma imagem.',
    badges: ['Imagem → vídeo', '6 ou 10 s'],
    modes: ['i2v'],
    resolutions: [{ value: '768P', label: '768p', hint: 'Teste' }, { value: '1080P', label: '1080p', hint: 'Só 6 s' }],
    durations: [{ value: 6, label: '6 s' }, { value: 10, label: '10 s' }],
    maxImages: { i2v: 1 },
    defaults: { resolution: '768P', duration: 6 },
    constrain: (c) => (c.resolution === '1080P' ? { ...c, duration: 6 } : c),
    priceUsd: (c) => (c.resolution === '1080P' ? 0.26 : c.duration === 10 ? 0.26 : 0.15),
  },
  {
    id: 'hailuo-23-pro', kind: 'video', family: 'MiniMax',
    name: 'Hailuo 2.3 Pro',
    tagline: 'A versão Pro do Hailuo, com mais detalhe e consistência.',
    badges: ['Imagem → vídeo', 'Pro'],
    modes: ['i2v'],
    resolutions: [{ value: '768P', label: '768p', hint: 'Teste' }, { value: '1080P', label: '1080p', hint: 'Só 6 s' }],
    durations: [{ value: 6, label: '6 s' }, { value: 10, label: '10 s' }],
    maxImages: { i2v: 1 },
    defaults: { resolution: '1080P', duration: 6 },
    constrain: (c) => (c.resolution === '1080P' ? { ...c, duration: 6 } : c),
    priceUsd: (c) => (c.resolution === '1080P' ? 0.39 : c.duration === 10 ? 0.45 : 0.22),
  },
  {
    id: 'hailuo-02-pro', kind: 'video', family: 'MiniMax',
    name: 'Hailuo 02 Pro',
    tagline: 'Primeiro e último frame em 1080p, sem áudio. Transições precisas.',
    badges: ['Primeiro e último frame', '6 s · 1080p'],
    modes: ['i2v'],
    durations: [{ value: 6, label: '6 s' }],
    maxImages: { i2v: 2 },
    defaults: { duration: 6 },
    priceUsd: () => 0.285,
  },
  {
    id: 'wan-27', kind: 'video', family: 'Alibaba',
    name: 'Wan 2.7',
    tagline: 'O Wan mais recente: bom movimento, negative prompt e primeiro e último frame.',
    badges: ['Primeiro e último frame', 'Até 5 referências', 'Até 10 s'],
    modes: ['t2v', 'i2v', 'r2v'],
    aspects: VIDEO_ASPECTS,
    resolutions: [{ value: '720p', label: '720p', hint: 'Teste' }, { value: '1080p', label: '1080p', hint: 'Entrega' }],
    durations: DUR_5_10,
    // Referências pelo wan/2-7-r2v (mesmo preço da família 2.7).
    maxImages: { i2v: 2, r2v: 5 },
    refSyntax: { r2v: 'image 1, image 2… (por extenso, em inglês)' },
    defaults: { aspect: '9:16', resolution: '1080p', duration: 5 },
    priceUsd: (c) => perSec({ '720p': 0.08, '1080p': 0.12 }, c.resolution, '1080p', c.duration === 10 ? 10 : 5),
  },
  {
    id: 'runway', kind: 'video', family: 'Runway', highlight: 'Rápido',
    name: 'Runway',
    tagline: 'Clipes curtos de 5 s, rápidos e baratos, para testar movimento e câmera.',
    badges: ['5 s', 'Sem áudio'],
    modes: ['t2v', 'i2v'],
    aspects: VIDEO_ASPECTS,
    resolutions: [{ value: '720p', label: '720p', hint: 'Teste' }, { value: '1080p', label: '1080p', hint: 'Entrega' }],
    durations: [{ value: 5, label: '5 s' }],
    maxImages: { i2v: 1 },
    defaults: { aspect: '9:16', resolution: '1080p', duration: 5 },
    priceUsd: (c) => (c.resolution === '720p' ? 0.06 : 0.15),
  },
];

/** Empresa de cada modelo da base original. */
const BASE_FAMILY: Record<string, { family: string; featured?: boolean; highlight?: string }> = {
  'nano-banana-2': { family: 'Google', featured: true },
  'nano-banana-pro': { family: 'Google', featured: true, highlight: 'Premium' },
  'kling-3': { family: 'Kling', featured: true },
  'veo-fast': { family: 'Google', featured: true },
  'veo-quality': { family: 'Google', highlight: 'Qualidade máxima' },
  'wan-v2v': { family: 'Alibaba', featured: true },
};

/**
 * Trilha sonora da Montagem: Suno V6 na KIE, instrumental, com a duração pedida (10 a 360 s).
 * Preço oficial (kie.ai/suno-api): 12 créditos KIE = US$ 0,06 por pedido, que devolve mais de uma versão.
 */
const AUDIO_MODELS: GenModel[] = [
  {
    id: 'suno-v6', kind: 'audio', family: 'Suno', featured: true,
    name: 'Suno V6',
    tagline: 'Trilha instrumental ou música com letra, no clima e na duração que você escolher.',
    badges: ['Instrumental ou com voz', 'Até 6 min'],
    modes: ['t2a'],
    durations: [10, 15, 30, 45, 60, 90, 120, 180, 240, 300, 360].map(v => ({ value: v, label: v < 60 ? `${v} s` : `${Math.floor(v / 60)} min${v % 60 ? ` ${v % 60} s` : ''}` })),
    defaults: { duration: 30 },
    priceUsd: () => 0.06,
  },
];

// ── Reserva na OpenRouter ─────────────────────────────────────────────────────
/**
 * Quando a KIE cai, a geração pode sair pelo mesmo modelo na OpenRouter, com o aceite da pessoa.
 * O custo de cada modelo lá vem dos catálogos públicos (openrouter.ai/api/v1/images/models e
 * /videos/models, conferidos em 09/12/2026), mais a taxa de 5,5% da compra de créditos.
 * O crédito da reserva segue a mesma regra de preço da plataforma (`creditsForUsd`): a margem não muda.
 * Só entram os modos que a OpenRouter aceita do mesmo jeito: na reserva não há referências de vídeo
 * (r2v), nem frames intermediários.
 */
export interface FallbackSpec {
  /** Modelo equivalente na OpenRouter. */
  orModel: string;
  /** Custo em US$ na OpenRouter, sem a taxa. null = esta configuração ou modo não existe lá. */
  costUsd: (c: GenConfig, mode: GenMode, inputs: FallbackInputs) => number | null;
  /** Frames de vídeo aceitos na reserva (imagem → vídeo). */
  frames?: 'first' | 'first_last';
}
export interface FallbackInputs { images: number }
export const OPENROUTER_FEE = 1.055;

/** Tokens de vídeo do Seedance (largura × altura × 24 quadros × segundos ÷ 1024). */
const SEEDANCE_PX: Record<string, [number, number]> = { '480p': [480, 854], '720p': [720, 1280], '1080p': [1080, 1920] };
const seedanceTokens = (res: string | undefined, seconds: number) => {
  const [w, h] = SEEDANCE_PX[res || '720p'] || SEEDANCE_PX['720p'];
  return (w * h * 24 * seconds) / 1024;
};
const videoOnly = (mode: GenMode) => mode === 't2v' || mode === 'i2v';
const imageOnly = (mode: GenMode) => mode === 't2i' || mode === 'i2i';
/** Gemini (Nano Banana): cobra por token de imagem gerada (1K, 2K, 4K). */
const geminiTokens: Record<string, number> = { '1K': 1120, '2K': 1680, '4K': 2520 };

const FALLBACKS: Record<string, FallbackSpec> = {
  // Imagens
  'nano-banana-2': { orModel: 'google/gemini-3.1-flash-image', costUsd: (c, m, i) => imageOnly(m) ? (geminiTokens[c.resolution || '2K'] ?? 2520) * 6e-5 + i.images * 0.001 : null },
  'nano-banana-21': { orModel: 'google/gemini-nano-banana-2.1', costUsd: (c, m, i) => imageOnly(m) ? (geminiTokens[c.resolution || '2K'] ?? 2520) * 3e-5 + i.images * 0.001 : null },
  // Nano Banana 3: mesmo preço do 2.1 na OpenRouter; lá não há 8K nem o campo de fundo (transparente/sólido).
  'nano-banana-3': { orModel: 'google/gemini-nano-banana-3', costUsd: (c, m, i) => imageOnly(m) && c.resolution !== '8K' && (c.quality || 'auto') === 'auto' ? (geminiTokens[c.resolution || '2K'] ?? 2520) * 3e-5 + i.images * 0.001 : null },
  'nano-banana-pro': { orModel: 'google/gemini-3-pro-image', costUsd: (c, m, i) => imageOnly(m) ? (c.resolution === '4K' ? 2000 : 1120) * 1.2e-4 + i.images * 0.002 : null },
  // OpenAI: a OpenRouter cobra a tabela oficial por token, a mesma que a KIE repassa; 15% de folga.
  'gpt-image-2': { orModel: 'openai/gpt-image-2', costUsd: (c, m) => imageOnly(m) ? (getModel('gpt-image-2')!.priceUsd(c, m)) * 1.15 : null },
  'gpt-image-26': { orModel: 'openai/gpt-image-2.6-sunburst', costUsd: (c, m) => imageOnly(m) ? gpt26Price(c, m) * 1.15 : null },
  'gpt-image-26-flare': { orModel: 'openai/gpt-image-2.6-flare', costUsd: (c, m) => imageOnly(m) ? gpt26Price(c, m) * 1.15 : null },
  'seedream-55': { orModel: 'bytedance-seed/seedream-5-5', costUsd: (c, m, i) => !imageOnly(m) || c.resolution === '3K' ? null : (c.resolution === '1K' ? 0.02 : 0.035) + i.images * 0.008 },
  'seedream-5-pro': { orModel: 'bytedance-seed/seedream-5-0-pro', costUsd: (c, m, i) => imageOnly(m) ? (c.resolution === '1K' ? 0.045 : 0.09) + i.images * 0.003 : null },
  'flux-3-klein': { orModel: 'black-forest-labs/flux-3-image-klein', costUsd: (c, m) => imageOnly(m) ? ({ '1K': 0.009, '2K': 0.014, '4K': 0.036 } as Record<string, number>)[c.resolution || '2K'] ?? 0.036 : null },
  // Vídeos (texto → vídeo e imagem → vídeo)
  'seedance-fast': { orModel: 'bytedance/seedance-2.0-fast', frames: 'first_last', costUsd: (c, m) => videoOnly(m) ? seedanceTokens(c.resolution, c.duration || 5) * 5.6e-6 : null },
  'seedance-25': { orModel: 'bytedance/seedance-2.5', frames: 'first_last', costUsd: (c, m) => videoOnly(m) ? seedanceTokens(c.resolution, c.duration || 5) * (c.resolution === '1080p' ? 1.17e-5 : 1.07e-5) : null },
  'seedance-25-flash': { orModel: 'bytedance/seedance-2.5-flash', frames: 'first_last', costUsd: (c, m) => videoOnly(m) ? seedanceTokens(c.resolution, c.duration || 5) * 7e-6 : null },
  'wan-30': { orModel: 'alibaba/wan-3.0', frames: 'first_last', costUsd: (c, m) => videoOnly(m) ? (({ '480P': 0.05, '720P': 0.1, '1080P': 0.2 } as Record<string, number>)[c.resolution || '1080P'] ?? 0.2) * (c.duration || 5) : null },
  // Na OpenRouter o MiniMax H3 (Hailuo 3) só sai em 2K: a reserva cobra o 2K mesmo se a pessoa pediu 768p.
  'minimax-h3': { orModel: 'minimax/hailuo-3', frames: 'first_last', costUsd: (c, m) => videoOnly(m) ? 0.13 * (c.duration || 6) : null },
  'happyhorse-11': { orModel: 'alibaba/happyhorse-1.1', frames: 'first', costUsd: (c, m) => videoOnly(m) ? (c.resolution === '720p' ? 0.0988 : 0.1278) * (c.duration || 5) : null },
  // Grok na OpenRouter: até 720p.
  'grok-imagine': { orModel: 'x-ai/grok-imagine-video', frames: 'first', costUsd: (c, m) => videoOnly(m) && c.resolution !== '1080p' ? (c.resolution === '480p' ? 0.05 : 0.07) * (c.duration || 6) + (m === 'i2v' ? 0.002 : 0) : null },
  'veo-fast': { orModel: 'google/veo-3.1-fast', frames: 'first_last', costUsd: (c, m) => videoOnly(m) ? (c.resolution === '720p' ? 0.10 : 0.12) * 8 : null },
  'veo-lite': { orModel: 'google/veo-3.1-lite', frames: 'first_last', costUsd: (c, m) => videoOnly(m) ? (c.resolution === '720p' ? 0.05 : 0.08) * 8 : null },
  'veo-quality': { orModel: 'google/veo-3.1', frames: 'first_last', costUsd: (c, m) => videoOnly(m) ? 0.40 * 8 : null },
};

export const GEN_MODELS: GenModel[] = [
  ...BASE_MODELS.map(m => ({ ...m, ...BASE_FAMILY[m.id] })),
  ...EXTRA_MODELS,
  ...AUDIO_MODELS,
].map(m => (FALLBACKS[m.id] ? { ...m, fallback: FALLBACKS[m.id] } : m));

/**
 * Preço da geração pela reserva (OpenRouter), na mesma regra de crédito da plataforma.
 * null = o modelo ou a configuração não tem reserva.
 */
export function fallbackQuote(model: GenModel, config: GenConfig, mode: GenMode, inputs: FallbackInputs) {
  const spec = model.fallback;
  if (!spec) return null;
  const c = normalizeConfig(model, config, mode);
  const cost = spec.costUsd(c, mode, inputs);
  if (cost == null) return null;
  const usd = cost * OPENROUTER_FEE;
  const credits = creditsForUsd(usd, model.minCredits?.(c) ?? KIND_MIN_CREDITS[model.kind]);
  return { usd, credits, orModel: spec.orModel };
}

/** Modelos que têm reserva num modo (para sugerir outro quando um modelo cai sem reserva). */
export function modelsWithFallback(kind: GenKind, mode: GenMode) {
  return modelsFor(kind, mode).filter(m => m.fallback && m.fallback.costUsd(normalizeConfig(m, m.defaults, mode), mode, { images: 0 }) != null);
}

export const GEN_MODES: Record<GenKind, { id: GenMode; label: string; description: string }[]> = {
  image: [
    { id: 't2i', label: 'Criar do zero', description: 'A imagem nasce só do prompt.' },
    { id: 'i2i', label: 'Com referência', description: 'Edite uma foto ou use imagens como referência.' },
  ],
  video: [
    { id: 'i2v', label: 'Imagem → vídeo', description: 'Anime um frame seu, com primeiro e último quadro.' },
    { id: 'r2v', label: 'Referências → vídeo', description: 'Imagens de personagem, produto ou cenário guiam o vídeo, sem fixar o primeiro quadro.' },
    { id: 't2v', label: 'Texto → vídeo', description: 'A cena nasce só do prompt.' },
    { id: 'v2v', label: 'Vídeo → vídeo', description: 'Transforme um vídeo mantendo o movimento.' },
    { id: 'avatar', label: 'Avatar falante', description: 'Uma foto e um áudio de fala viram um vídeo com a boca sincronizada.' },
  ],
  audio: [
    { id: 't2a', label: 'Trilha', description: 'Música instrumental a partir do clima e do estilo.' },
  ],
};

export function getModel(id: string) {
  return GEN_MODELS.find(m => m.id === id) || null;
}

export function modelsFor(kind: GenKind, mode: GenMode) {
  return GEN_MODELS.filter(m => m.kind === kind && m.modes.includes(mode));
}

function pick<T extends string | number>(options: GenOption<T>[] | undefined, value: unknown, fallback: T | undefined) {
  if (!options?.length) return undefined;
  return options.find(o => o.value === value)?.value ?? (options.some(o => o.value === fallback) ? fallback : undefined) ?? options[0].value;
}

/** Máximo de imagens de entrada do modelo neste modo e configuração (0 = não aceita). */
export function maxImagesFor(model: GenModel, mode: GenMode, config: GenConfig = {}) {
  const base = model.maxImages?.[mode] ?? 0;
  const by = model.maxImagesBy?.(mode, normalizeConfig(model, config, mode));
  return by === undefined ? base : Math.min(base, by);
}

/** Maior limite de imagens entre todos os modelos (o servidor nunca lê mais que isto; HappyWan aceita 50). */
export const MAX_INPUT_IMAGES = 50;

/** Opções do modelo neste modo (alguns modos restringem resolução ou proporção). */
export function optionsFor(model: GenModel, mode?: GenMode) {
  const lim = mode ? model.modeLimits?.[mode] : undefined;
  return {
    aspects: lim?.aspects && model.aspects ? model.aspects.filter(a => lim.aspects!.includes(a.value)) : model.aspects,
    resolutions: lim?.resolutions && model.resolutions ? model.resolutions.filter(r => lim.resolutions!.includes(r.value)) : model.resolutions,
  };
}

/** Normaliza a configuração para os valores aceitos pelo modelo (o servidor confia só nisto). */
export function normalizeConfig(model: GenModel, raw: GenConfig = {}, mode?: GenMode): GenConfig {
  const opts = optionsFor(model, mode);
  const config: GenConfig = {
    aspect: pick(opts.aspects, raw.aspect, model.defaults.aspect),
    resolution: pick(opts.resolutions, raw.resolution, model.defaults.resolution),
    duration: pick(model.durations, Number(raw.duration), model.defaults.duration),
    quality: pick(model.qualities, raw.quality, model.defaults.quality),
    audio: model.audioToggle ? Boolean(raw.audio ?? model.defaults.audio) : model.nativeAudio ? true : undefined,
    refSeconds: mode === 'r2v' && model.refVideos && Number(raw.refSeconds) > 0
      ? Math.min(Math.round(Number(raw.refSeconds)), model.refVideos.maxTotalSeconds) : undefined,
    audioSeconds: mode === 'avatar' && model.avatarAudio && Number(raw.audioSeconds) > 0
      ? Math.min(Math.ceil(Number(raw.audioSeconds) - 0.05), model.avatarAudio.maxSeconds) : undefined,
  };
  if (model.constrain) Object.assign(config, model.constrain(config));
  // Só as opções que o modelo tem (o Firestore não aceita campos vazios).
  for (const key of Object.keys(config) as (keyof GenConfig)[]) if (config[key] === undefined) delete config[key];
  return config;
}

export function quote(model: GenModel, config: GenConfig, mode?: GenMode) {
  const c = normalizeConfig(model, config, mode);
  const usd = mode === 'r2v' && model.refVideos && c.refSeconds ? model.refVideos.priceUsd(c, c.refSeconds) : model.priceUsd(c, mode);
  const credits = creditsForUsd(usd, model.minCredits?.(c) ?? KIND_MIN_CREDITS[model.kind]);
  return { usd, credits, kieCredits: Math.round(usd / KIE_USD_PER_CREDIT) };
}

/** Menor custo em créditos do modelo, para o "a partir de". */
export function minCredits(model: GenModel) {
  let min = Infinity;
  const res = model.resolutions?.map(r => r.value) ?? [undefined];
  const dur = model.durations?.map(d => d.value) ?? [undefined];
  const qual = model.qualities?.map(q => q.value) ?? [undefined];
  for (const resolution of res) for (const duration of dur) for (const quality of qual) {
    min = Math.min(min, quote(model, { resolution, duration, quality, audio: false }).credits);
  }
  return min;
}

/** awaiting_confirmation: a KIE caiu e a pessoa decide se gera pela reserva (mais cara) ou recebe o crédito de volta. */
export type GenStatus = 'queued' | 'submitting' | 'processing' | 'finalizing' | 'completed' | 'failed' | 'awaiting_confirmation';

/** Oferta de geração pela reserva (OpenRouter), gravada no pedido enquanto espera o aceite. */
export interface GenFallbackOffer {
  /** Créditos pela reserva (o total; a pessoa já pagou `credits`). */
  credits: number;
  /** Diferença a cobrar se aceitar. */
  extra: number;
  orModel: string;
  /** Custo previsto na OpenRouter, em US$ (com a taxa). */
  usd: number;
  offeredAt: string;
  /** Prazo para responder; depois disso o crédito volta sozinho. */
  expiresAt: string;
}

export interface GenOutput {
  url: string;
  type: 'image' | 'video' | 'audio';
  /** Duração em segundos (trilhas). */
  seconds?: number;
  /** Guardado no Storage da Creator Lab (sem prazo) ou só no link da KIE (14 dias). */
  stored: boolean;
  /** Caminho no Storage: permite reaproveitar o resultado como entrada (ex.: animar uma imagem). */
  path?: string;
}

export interface GenJob {
  id: string;
  uid: string;
  kind: GenKind;
  mode: GenMode;
  modelId: string;
  modelName: string;
  config: GenConfig;
  prompt: string;
  credits: number;
  status: GenStatus;
  active: boolean;
  outputs: GenOutput[];
  /** Miniaturas das entradas (imagens de referência), para mostrar no histórico. */
  inputPreviews?: string[];
  error?: string | null;
  promptId?: string | null;
  /** Projeto de vídeo e cena de origem (Montagem). */
  projectId?: string | null;
  sceneId?: string | null;
  /** Áudio: trilha, locução ou efeito sonoro (Gerar Áudio). Sem o campo = trilha. */
  audioType?: 'music' | 'voice' | 'sfx' | null;
  /** Locução: tempo de cada palavra (legenda na Montagem e arquivo .srt). */
  words?: { w: string; s: number; e: number }[];
  /** Título dado pela pessoa (trilha, locução ou efeito). */
  title?: string | null;
  /** Por onde a geração saiu. Sem o campo = KIE. */
  provider?: 'kie' | 'openrouter';
  /** A KIE caiu: oferta de reserva esperando o aceite (status awaiting_confirmation). */
  fallback?: GenFallbackOffer | null;
  createdAt: string;
  submittedAt?: string | null;
  completedAt?: string | null;
}

export const STATUS_LABEL: Record<GenStatus, string> = {
  queued: 'Na fila',
  submitting: 'Enviando',
  processing: 'Gerando',
  finalizing: 'Finalizando',
  completed: 'Pronto',
  failed: 'Falhou',
  awaiting_confirmation: 'Aguardando sua resposta',
};

/** Limites de entrada (iguais na tela e no servidor). */
export const GEN_LIMITS = {
  promptMax: 2500,
  /** Tamanho que o Gerador de Prompts mira: sobra espaço para o "Avoid: ..." que alguns modelos recebem no fim. */
  promptTarget: 2000,
  imageMaxBytes: 10 * 1024 * 1024,
  videoMaxBytes: 10 * 1024 * 1024,
  videoMinSeconds: 2,
  videoMaxSeconds: 10,
  /** Vídeos de referência (r2v): até 50 MB cada, o menor limite entre os modelos (Seedance 2 Fast e MiniMax H3). */
  refVideoMaxBytes: 50 * 1024 * 1024,
  /** Gerações ativas por pessoa ao mesmo tempo: depende do plano (GEN_ACTIVE_LIMIT em planConfig.ts). */
};
