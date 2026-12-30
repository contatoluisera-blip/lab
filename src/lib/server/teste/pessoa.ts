import { adminAuth } from '@/lib/firebase/admin';
import { HttpError } from '@/lib/server/auth';

// Quem é a pessoa por trás do cadastro: as regras que fazem o teste ser um por pessoa.

/**
 * O mesmo endereço escrito de outro jeito conta como a mesma pessoa: nome+1@... cai na caixa de nome@...,
 * e o Gmail ignora pontos. Serve só para comparar: a mensagem continua indo para o e-mail digitado.
 */
export function emailUnico(email: string) {
  const corte = email.lastIndexOf('@');
  const dominio = email.slice(corte + 1).replace(/^googlemail\.com$/, 'gmail.com');
  let caixa = email.slice(0, corte);
  caixa = caixa.split('+')[0] || caixa;
  if (dominio === 'gmail.com') caixa = caixa.replace(/\./g, '') || caixa;
  return `${caixa}@${dominio}`;
}

/** Caixas descartáveis mais comuns: abrem na hora, sem dono. */
const DESCARTAVEIS = new Set([
  '10minutemail.com', '10minutemail.net', 'dispostable.com', 'emailondeck.com', 'fakeinbox.com', 'getnada.com', 'grr.la',
  'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com', 'inboxkitten.com', 'mail.tm', 'maildrop.cc',
  'mailinator.com', 'mailnesia.com', 'minuteinbox.com', 'mohmal.com', 'moakt.com', 'nada.email', 'sharklasers.com', 'spamgourmet.com',
  'temp-mail.org', 'tempail.com', 'tempmail.com', 'tempmailo.com', 'tempr.email', 'throwawaymail.com', 'trashmail.com', 'tuamaeaquelaursa.com',
  'yopmail.com', 'yopmail.fr', 'yopmail.net',
]);
export const emailDescartavel = (email: string) => DESCARTAVEIS.has(email.slice(email.lastIndexOf('@') + 1));

/** 55 61 98888-7777 e 55 61 8888-7777 são o mesmo celular, com e sem o nono dígito. */
export const foneUnico = (fone: string) => fone.replace(/^(55\d{2})9(\d{8})$/, '$1$2');

/** No IPv6 o fim do endereço muda sozinho no mesmo aparelho; o começo (/64) identifica a conexão. */
export function redeUnica(ip: string) {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [inicio, fim] = ip.split('::');
  const a = inicio ? inicio.split(':') : [];
  const b = fim ? fim.split(':') : [];
  const grupos = fim === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return grupos.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':');
}

/** O teste é para quem ainda não tem conta, com ou sem plano. Sem conseguir conferir, não libera. */
export async function exigeSemConta(email: string) {
  for (const e of new Set([email, emailUnico(email)])) {
    const existe = await adminAuth.getUserByEmail(e).then(() => true, (err: { code?: string }) => {
      if (err?.code === 'auth/user-not-found') return false;
      console.error('[teste] conferência de conta', err?.code || err);
      throw new HttpError(503, 'conferencia', 'Não conseguimos conferir o seu e-mail agora. Tente de novo em instantes.');
    });
    // A mesma resposta para conta com e sem plano: o formulário é público e não deve contar quem assina.
    if (existe) throw new HttpError(409, 'tem_conta', 'Este e-mail já tem cadastro na Creator Lab. O teste grátis é para quem ainda não tem conta.');
  }
}
