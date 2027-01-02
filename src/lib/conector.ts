// ─────────────────────────────────────────────────────────────
// Conector (uso da Creator Lab por dentro do Claude)
// Tipos e limites usados na tela e no servidor.
// O acesso (login ou chave) só permite LER a conta e PEDIR gerações. Quem gasta crédito é a pessoa, ao aprovar o pedido
// logada na Creator Lab ou, se ela ligou isso para a conexão, no cartão que aparece na conversa.
// ─────────────────────────────────────────────────────────────

import type { GenConfig, GenKind, GenMode, GenStatus } from './generation';
import type { ToolId } from './planConfig';

export const CONNECTOR_LIMITS = {
  /** Chaves ativas por conta. */
  keys: 5,
  /** Conexões por login ativas por conta: cada computador ou aplicativo ligado é uma. */
  connections: 10,
  keyName: 40,
  /** Pedidos esperando aprovação ao mesmo tempo. */
  pending: 10,
  /** Prazo para aprovar; depois disso o pedido vence sem cobrar. */
  approvalHours: 24,
  /** Imagens por consulta à biblioteca. */
  library: 20,
  /** Referências mostradas na tela e ao Claude. */
  references: 24,
  /** Envios pela conversa abertos ao mesmo tempo. */
  uploads: 10,
  /** Maiores limites de créditos que a pessoa pode escolher para a aprovação no chat. */
  chatPerRequest: 500,
  chatPerDay: 2000,
  /** Consultas por minuto de uma conta, somando todas as conexões: as da conversa e as que o cartão faz sozinho. */
  callsPerMinute: 60,
  cardCallsPerMinute: 120,
};

/** Teto da conta na aprovação no chat, somando todas as conexões, até a pessoa escolher outro. */
export const ACCOUNT_PER_DAY_DEFAULT = 200;

/** Prazos que a pessoa pode escolher ao criar uma chave. Toda chave vence: não existe a opção "para sempre". */
export const KEY_VALIDITY = [
  { hours: 1, label: '1 hora' },
  { hours: 24, label: '1 dia' },
  { hours: 24 * 7, label: '7 dias' },
  { hours: 24 * 30, label: '30 dias' },
  { hours: 24 * 90, label: '90 dias' },
] as const;
export const KEY_VALIDITY_DEFAULT = 24 * 7;
/** Até quantos dias depois de vencer a pessoa ainda pode renovar a mesma chave. Depois disso, só criando outra. */
export const KEY_RENEW_DAYS = 30;

/** Regra de aprovação no chat, uma por chave. Só muda na tela, com o login da pessoa. */
export interface ChatApproval {
  enabled: boolean;
  /** Créditos por pedido. Acima disso, a aprovação é na Creator Lab. */
  perRequest: number;
  /** Créditos aprovados no chat por dia (horário de Brasília). */
  perDay: number;
}

/** Desligada até a pessoa ligar. Os valores são a sugestão que a tela mostra. */
export const CHAT_APPROVAL_DEFAULT: ChatApproval = { enabled: false, perRequest: 50, perDay: 200 };

/** Teto da conta inteira: vale junto com o de cada conexão, para várias conexões não somarem limites. */
export interface AccountLimit {
  perDay: number;
  /** Créditos já aprovados no chat hoje, por todas as conexões, inclusive as que já foram tiradas. */
  spentToday: number;
}

/** Por que este pedido não pode ser aprovado no chat. `null` = pode. `credits`: o que vai ser cobrado (0 no uso grátis). */
export function chatApprovalBlock(rule: ChatApproval, spentToday: number, credits: number, account: AccountLimit): string | null {
  if (!rule.enabled) return 'A aprovação no chat está desligada para esta conexão.';
  if (credits > rule.perRequest) return `Este pedido passa do seu limite de ${rule.perRequest} créditos por pedido no chat.`;
  if (spentToday + credits > rule.perDay) return `Este pedido passa do seu limite de ${rule.perDay} créditos por dia no chat. Hoje você já aprovou ${spentToday}.`;
  if (account.spentToday + credits > account.perDay) {
    return `Este pedido passa do limite da sua conta, de ${account.perDay} créditos por dia no chat, somando todas as conexões. Hoje você já aprovou ${account.spentToday}.`;
  }
  return null;
}

/** Formatos aceitos como referência. */
export const REFERENCE_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;

/** Imagem que a pessoa enviou, pela tela ou pela conversa, para usar nos pedidos. */
export interface ConnectorReference {
  id: string;
  name: string;
  source: 'chat' | 'screen';
  url: string;
  width: number;
  height: number;
  createdAt: string;
}

/** Um acesso à conta: conexão por login ou chave de API. É o que a tela pode mostrar. */
export interface ConnectorKey {
  id: string;
  kind: 'login' | 'key';
  name: string;
  /** Começo da chave, para a pessoa reconhecer qual é. Vazio nas conexões por login. */
  prefix: string;
  /** Quando deixa de valer: a chave, no prazo escolhido ao criar; a conexão por login, quando pede uma autorização nova. */
  expiresAt: string;
  createdAt: string;
  lastUsedAt: string | null;
  chatApproval: ChatApproval;
  /** Créditos já aprovados no chat hoje por esta chave. */
  chatSpentToday: number;
  /** Último prazo escolhido, em horas. `null` se não for um dos prazos da lista. Só nas chaves. */
  validityHours: number | null;
}

/** Endereço da tela em que a pessoa renova uma chave vencida. O código só diz qual é a chave: não dá acesso a nada. */
export const renewPath = (code: string) => `/conectar/renovar?chave=${code}`;
/** Começo do id da chave, que já é um resumo sem volta do texto dela. */
export const renewCode = (id: string) => id.slice(0, 16);

/**
 * pending: esperando a pessoa · approving: aprovado, sendo cobrado agora · approved: virou geração
 * denied: recusado · expired: venceu · failed: aprovado, mas não pôde ser criado
 */
export type ConnectorRequestStatus = 'pending' | 'approving' | 'approved' | 'denied' | 'expired' | 'failed';

export interface ConnectorRequest {
  id: string;
  keyName: string;
  status: ConnectorRequestStatus;
  kind: GenKind;
  /** Ferramenta que cobra: é ela que diz se o pedido cai no primeiro uso grátis. */
  tool: ToolId;
  mode: GenMode;
  modelName: string;
  prompt: string;
  negativePrompt: string | null;
  config: GenConfig;
  credits: number;
  /** Imagens de referência do pedido. */
  previews: string[];
  error: string | null;
  jobId: string | null;
  /** Onde a pessoa aprovou. `null` enquanto não há aprovação. */
  approvedVia: 'screen' | 'chat' | null;
  /** Aprovado como primeiro uso grátis: nada foi cobrado. */
  free: boolean;
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string;
  /** Andamento e arquivos da geração, quando aprovado. Só na tela. */
  result?: { status: GenStatus; error: string | null; outputs: { url: string; type: 'image' | 'video' | 'audio' }[] };
}

/** Configuração em uma linha, igual na tela e no cartão da conversa. */
export const configLabel = (c: GenConfig) =>
  [c.aspect, c.resolution, c.duration ? `${c.duration} s` : '', c.quality === 'auto' ? '' : c.quality, c.audio ? 'com áudio' : ''].filter(Boolean).join(' · ');
