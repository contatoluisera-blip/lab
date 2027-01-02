import * as admin from 'firebase-admin';
import { adminDb } from '@/lib/firebase/admin';
import { HttpError } from '@/lib/server/auth';
import { CONNECTOR_LIMITS } from '@/lib/conector';

/*
 * Consultas por minuto de uma conta, somando todas as conexões. O cartão conta à parte: ele confere o pedido sozinho, e
 * isso não pode travar a conversa, nem o contrário. Duas chamadas no mesmo instante podem passar por pouco do limite:
 * ele existe contra abuso, não para contar certo. Coleção fechada nas regras.
 */
const LIMIT = { conversa: CONNECTOR_LIMITS.callsPerMinute, cartao: CONNECTOR_LIMITS.cardCallsPerMinute };

export async function countCall(uid: string, from: keyof typeof LIMIT) {
  const ref = adminDb.collection('api_usage').doc(uid) as admin.firestore.DocumentReference;
  const minute = new Date().toISOString().slice(0, 16);
  try {
    const data = (await ref.get()).data() as { minute?: string; conversa?: number; cartao?: number } | undefined;
    const same = data?.minute === minute;
    if (same && (data?.[from] ?? 0) >= LIMIT[from]) {
      throw new HttpError(429, 'too_many_calls', 'Foram muitas consultas à Creator Lab em pouco tempo. Nada foi feito nem cobrado. Espere um minuto e tente de novo.');
    }
    await (same ? ref.update({ [from]: admin.firestore.FieldValue.increment(1) }) : ref.set({ minute, [from]: 1 }));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // Contador fora do ar não impede a pessoa de trabalhar.
    console.error('[conector] contador de consultas:', err instanceof Error ? err.message : err);
  }
}
