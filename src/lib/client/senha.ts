'use client';

import { validatePassword } from 'firebase/auth';
import { auth } from '@/lib/firebase';

// ── Senha e erros de cadastro em linguagem simples ──────────────────────────
export const PASSWORD_HINT = 'A senha precisa ter de 8 a 22 caracteres, com pelo menos uma letra maiúscula e um caractere especial (ex.: ! @ # $).';

export const AUTH_ERRORS: Record<string, string> = {
  'auth/invalid-email': 'Esse e-mail não parece válido. Confira se está escrito certinho.',
  'auth/network-request-failed': 'Sem conexão com a internet. Confira sua rede e tente de novo.',
  'auth/too-many-requests': 'Muitas tentativas seguidas. Espere um minuto e tente de novo.',
};

const joinPt = (items: string[]) => items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}` : items[0];

/** O que falta na senha, segundo a política do Firebase. Vazio quando a senha serve. */
export async function describePasswordProblem(password: string): Promise<string> {
  try {
    const status = await validatePassword(auth, password);
    if (status.isValid) return '';
    const opts = status.passwordPolicy.customStrengthOptions;
    const missing: string[] = [];
    if (status.meetsMinPasswordLength === false) missing.push(`pelo menos ${opts.minPasswordLength} caracteres`);
    if (status.meetsMaxPasswordLength === false) missing.push(`no máximo ${opts.maxPasswordLength} caracteres`);
    if (status.containsUppercaseLetter === false) missing.push('uma letra maiúscula');
    if (status.containsLowercaseLetter === false) missing.push('uma letra minúscula');
    if (status.containsNumericCharacter === false) missing.push('um número');
    if (status.containsNonAlphanumericCharacter === false) missing.push('um caractere especial (ex.: ! @ # $; o + e o = não contam)');
    return missing.length ? `Sua senha precisa ter ${joinPt(missing)}.` : PASSWORD_HINT;
  } catch {
    // Sem conseguir ler a política (rede), deixa o Firebase decidir na criação da conta.
    return '';
  }
}
