import type { Metadata } from 'next';
import { AuthorizeView } from '@/components/conector/AuthorizeView';

export const metadata: Metadata = { title: 'Conectar ao Claude · Creator Lab', robots: { index: false, follow: false }, referrer: 'no-referrer' };

const FIELDS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];

/** Aberta pelo Claude: a pessoa entra na conta dela e permite, ou não, a conexão. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  // Campo repetido fica de fora e o servidor recusa o pedido.
  const request = Object.fromEntries(FIELDS.flatMap(k => (typeof query[k] === 'string' ? [[k, query[k] as string]] : [])));
  return <AuthorizeView request={request} />;
}
