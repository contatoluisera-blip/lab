'use client';

import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useUserProfile } from '@/context/UserProfileContext';
import { Button } from '@/components/ui/Button';
import { ConnectorRequest, ConnectorRequestStatus, configLabel } from '@/lib/conector';
import type { GenKind } from '@/lib/generation';
import { cn } from '@/lib/utils';
import { card, useConnector, when } from './ConnectorProvider';
import { ReferencesSection } from './ReferencesSection';
import { ResultCard } from './ResultCard';

const KIND: Record<GenKind, string> = { image: 'Imagem', video: 'Vídeo', audio: 'Áudio' };
const CLOSED: Partial<Record<ConnectorRequestStatus, string>> = { denied: 'Recusado', expired: 'Venceu', failed: 'Não foi gerado' };

function PendingCard({ request, highlighted, balance, free, busy, onApprove, onDeny }: {
  request: ConnectorRequest; highlighted: boolean; balance: number; free: boolean; busy: '' | 'approve' | 'deny';
  onApprove: () => void; onDeny: () => void;
}) {
  const short = !free && balance < request.credits;
  return (
    <article className={cn(card, 'space-y-4', highlighted && 'border-brand-emerald/60')}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-lg font-semibold text-white">{KIND[request.kind]} no {request.modelName}</h3>
        <p className="text-lg font-semibold text-brand-mint">{free ? 'Grátis' : `${request.credits} créditos`}</p>
      </div>
      <p className="text-sm text-gray-400">
        {[configLabel(request.config), `pedido por ${request.keyName}`, `vence ${when(request.expiresAt)}`].filter(Boolean).join(' · ')}
      </p>
      {request.previews.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {request.previews.map((url, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={url} src={url} alt={`Imagem de referência ${i + 1}`} className="h-24 w-24 rounded-lg object-cover border border-white/10" />
          ))}
        </div>
      )}
      <p className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-black/40 p-4 text-sm leading-relaxed text-gray-200">{request.prompt}</p>
      {request.negativePrompt && <p className="text-sm text-gray-400">Evitar: {request.negativePrompt}</p>}
      {request.error && <p role="alert" className="text-sm text-amber-300">{request.error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onApprove} isLoading={busy === 'approve'} disabled={!!busy || short}>Aprovar e gerar</Button>
        <Button variant="outline" onClick={onDeny} isLoading={busy === 'deny'} disabled={!!busy}>Recusar</Button>
        <p className={cn('text-sm', short ? 'text-amber-300' : 'text-gray-400')}>
          {short ? `Seu saldo é de ${balance} créditos e não cobre este pedido.`
            : free ? `É o primeiro uso desta ferramenta: nada será cobrado. Depois, um pedido como este custa ${request.credits} créditos.`
            : `Seu saldo fica em ${balance - request.credits} créditos.`}
        </p>
      </div>
    </article>
  );
}

/** Pedidos feitos pelo Claude: o que espera aprovação, os resultados e as referências. */
export function RequestsView() {
  const { user } = useAuth();
  const { account, canUseTool, refreshProfile } = useUserProfile();
  const { requests, references, busy, run, load } = useConnector();
  // Esta tela só aparece depois de carregar os dados no navegador: aqui `window` sempre existe.
  const [highlight] = useState(() => new URLSearchParams(window.location.search).get('pedido') || '');

  const isFree = (r: ConnectorRequest) => { const use = canUseTool(r.tool, r.credits); return use.ok && use.trial; };
  const approve = async (r: ConnectorRequest) => {
    // Vai junto o que a tela mostrava: quem viu "grátis" nunca é cobrado sem aprovar de novo.
    await run(r.id, 'approve', { action: 'approve', id: r.id, free: isFree(r) }, 'Não foi possível aprovar agora.');
    refreshProfile();
  };
  const deny = (r: ConnectorRequest) => run(r.id, 'deny', { action: 'deny', id: r.id }, 'Não foi possível recusar agora.');

  const pending = requests.filter(r => r.status === 'pending' || r.status === 'approving')
    .sort((a, b) => Number(b.id === highlight) - Number(a.id === highlight));
  const approved = requests.filter(r => r.status === 'approved');
  const closed = requests.filter(r => CLOSED[r.status]);

  return (
    <div className="space-y-10">
      <section className="space-y-4" aria-labelledby="pedidos">
        <h2 id="pedidos" className="text-xl font-semibold text-white">Esperando sua aprovação</h2>
        {pending.length === 0
          ? <p className="text-sm text-gray-400">Nenhum pedido agora. Quando o Claude pedir uma geração, ela aparece aqui.</p>
          : pending.map(r => (
            <PendingCard key={r.id} request={r} highlighted={r.id === highlight} balance={account.credits} free={isFree(r)}
              busy={r.status === 'approving' ? 'approve' : busy?.id === r.id && (busy.action === 'approve' || busy.action === 'deny') ? busy.action : ''}
              onApprove={() => approve(r)} onDeny={() => deny(r)} />
          ))}
      </section>

      {approved.length > 0 && (
        <section className="space-y-4" aria-labelledby="resultados">
          <h2 id="resultados" className="text-xl font-semibold text-white">Resultados</h2>
          <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {approved.map(r => <ResultCard key={r.id} request={r} />)}
          </div>
        </section>
      )}

      {user && <ReferencesSection uid={user.uid} references={references} onChange={load} />}

      {closed.length > 0 && (
        <section className="space-y-4" aria-labelledby="historico">
          <h2 id="historico" className="text-xl font-semibold text-white">Pedidos que não foram gerados</h2>
          <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.03]">
            {closed.map(r => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-5 py-3.5 text-sm">
                <p className="flex-1 min-w-[14rem] text-gray-200">{KIND[r.kind]} no {r.modelName}, {r.credits} créditos</p>
                <p className="text-gray-400">{when(r.createdAt)}</p>
                <p className="w-32 text-gray-400">{CLOSED[r.status]}</p>
                {r.error && <p className="w-full text-amber-300">{r.error}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
