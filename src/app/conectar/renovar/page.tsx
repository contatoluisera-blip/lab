import type { Metadata } from 'next';
import { RenewView } from '@/components/conector/RenewView';

export const metadata: Metadata = { title: 'Renovar chave · Creator Lab', robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** Aberta pelo link que o Claude recebe quando a chave venceu: a pessoa entra na conta dela e escolhe o novo prazo. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { chave } = await searchParams;
  return <RenewView code={typeof chave === 'string' ? chave : ''} />;
}
