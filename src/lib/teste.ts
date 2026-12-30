// ─────────────────────────────────────────────────────────────
// Teste grátis (/teste) — regras e tipos usados na tela e no servidor.
// Ambiente paralelo ao app: rotas em /api/teste, coleções teste_sessoes e teste_limites,
// arquivos em teste-inputs/ e teste-outputs/. Plano: docs/plano-campanhas-e-teste-gratis.md
// ─────────────────────────────────────────────────────────────
import { PLAN_PRICES, PlanId } from '@/lib/planConfig';

/** Condição de quem conclui o teste: 50% nas 3 primeiras mensalidades, só no plano mensal. */
export const TESTE_OFERTA = {
  id: 'teste50',
  coupon: 'TESTE50_MENSAL',
  percentOff: 50,
  meses: 3,
  minutos: 10,
  plans: ['start', 'pro', 'elite'] as PlanId[],
} as const;

export const testeOfertaPreco = (plan: PlanId) =>
  Math.round(PLAN_PRICES[plan].monthly * (1 - TESTE_OFERTA.percentOff / 100) * 100) / 100;

/** Modelo da imagem do teste (o mesmo dos vídeos de divulgação). */
export const TESTE_MODELO = { id: 'nano-banana-2', nome: 'Nano Banana 2', resolucao: '2K' } as const;

export const TESTE_DIAS_ARQUIVO = 7;
export const TESTE_DESCRICAO_MAX = 600;

export const TESTE_FORMATOS = [
  { id: '9:16', label: 'Vertical', ficha: '9:16 (vertical)' },
  { id: '1:1', label: 'Quadrado', ficha: '1:1 (quadrado)' },
  { id: '16:9', label: 'Horizontal', ficha: '16:9 (horizontal)' },
] as const;
export type TesteFormato = typeof TESTE_FORMATOS[number]['id'];

export const TESTE_PERFIS = [
  { id: 'criador', label: 'Criador de conteúdo' },
  { id: 'freelancer', label: 'Freelancer ou social media' },
  { id: 'agencia', label: 'Agência' },
  { id: 'empresa', label: 'Tenho uma empresa' },
  { id: 'comecando', label: 'Estou começando' },
] as const;

export const TESTE_TRAVAS = [
  { id: 'tempo', label: 'Falta de tempo' },
  { id: 'custo', label: 'Custo de várias ferramentas' },
  { id: 'qualidade', label: 'O resultado não fica bom' },
  { id: 'nao_sei', label: 'Não sei usar IA' },
] as const;

/** Em que ponto a pessoa está. `formulario` = ainda não se cadastrou neste aparelho. */
export type TesteEtapa = 'formulario' | 'criar' | 'escrevendo' | 'gerando' | 'falha_prompt' | 'falha_imagem' | 'pronto';

export interface TesteEstado {
  etapa: TesteEtapa;
  nome?: string;
  email?: string;
  modo?: 'ideia' | 'desenho';
  descricao?: string;
  formato?: TesteFormato;
  prompt?: string;
  decisoes?: string[];
  imagemUrl?: string;
  erro?: string | null;
  /** Ainda dá para tentar de novo depois de uma falha técnica. */
  podeTentar?: boolean;
  oferta?: { fim: string } | null;
  /** Hora do servidor: a tela conta o tempo por ela, não pelo relógio do aparelho. */
  agora: string;
}

// ── Admin ────────────────────────────────────────────────────────────────────
/** Até onde a pessoa foi, na ordem do funil. */
export const TESTE_FUNIL = [
  { id: 'cadastrou', label: 'Só cadastrou' },
  { id: 'andamento', label: 'Parou gerando' },
  { id: 'falhou', label: 'Deu erro' },
  { id: 'gerou', label: 'Gerou a imagem' },
  { id: 'oferta', label: 'Viu a oferta' },
  { id: 'pagamento', label: 'Abriu o pagamento' },
  { id: 'assinou', label: 'Assinou' },
] as const;
export type TesteFunil = typeof TESTE_FUNIL[number]['id'];

export interface LeadTeste {
  em: string;
  etapa: TesteFunil;
  baixou: boolean;
  plano: string | null;
  perfil: string;
  trava: string;
  modo: 'ideia' | 'desenho' | null;
  formato: string | null;
  ideia: string;
}
