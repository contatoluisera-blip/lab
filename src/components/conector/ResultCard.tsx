import React from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import type { ConnectorRequest } from '@/lib/conector';
import { STATUS_LABEL } from '@/lib/generation';

/** Geração aprovada pelo conector: andamento enquanto gera, arquivo quando fica pronta. */
export function ResultCard({ request }: { request: ConnectorRequest }) {
  const { result } = request;
  const gallery = request.kind === 'video' ? '/dashboard/videos' : '/dashboard/imagens';
  const ready = result?.status === 'completed';
  return (
    <article className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
      {ready && result.outputs.map(o => (o.type === 'video'
        ? <video key={o.url} src={o.url} controls playsInline preload="metadata" className="max-h-[28rem] w-full bg-black object-contain" />
        : (
          <a key={o.url} href={o.url} target="_blank" rel="noreferrer" aria-label="Abrir em tamanho real">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={o.url} alt={request.prompt.slice(0, 120)} loading="lazy" className="max-h-[28rem] w-full bg-black object-contain" />
          </a>
        )))}
      {!ready && (
        <div className="flex min-h-40 flex-col items-center justify-center gap-3 bg-black/40 p-6 text-center text-sm text-gray-300">
          {result?.status === 'failed'
            ? <p>{result.error || 'A geração falhou.'}</p>
            : result?.status === 'awaiting_confirmation'
              ? <p>O provedor está fora do ar e há uma opção reserva com outro preço. <Link href={gallery} className="text-brand-mint underline underline-offset-4">Decidir agora</Link></p>
              : <><Loader2 className="w-5 h-5 animate-spin text-brand-mint" /><p aria-live="polite">{result ? STATUS_LABEL[result.status] : 'Abrindo'}</p></>}
        </div>
      )}
      <div className="flex items-baseline justify-between gap-3 px-4 py-3 text-sm">
        <p className="text-gray-200">{request.modelName}</p>
        <p className="shrink-0 text-gray-400">{request.free ? 'primeiro uso grátis' : result?.status === 'failed' ? 'créditos devolvidos' : `${request.credits} créditos`}</p>
      </div>
    </article>
  );
}
