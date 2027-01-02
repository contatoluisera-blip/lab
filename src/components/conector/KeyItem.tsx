'use client';

import React, { useState } from 'react';
import { KeyRound, Link2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CONNECTOR_LIMITS, ConnectorKey } from '@/lib/conector';
import { cn } from '@/lib/utils';
import { useConnector, when } from './ConnectorProvider';

const quiet = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-gray-300 hover:bg-white/10 hover:text-white disabled:opacity-50';

const day = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

/** Um acesso à conta (conexão ou chave): quem é, o que pode aprovar no chat e como tirar. */
export function KeyItem({ item }: { item: ConnectorKey }) {
  const { busy, limit, run } = useConnector();
  const rule = item.chatApproval;
  const login = item.kind === 'login';
  const Icon = login ? Link2 : KeyRound;
  const [revoking, setRevoking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [perRequest, setPerRequest] = useState(String(rule.perRequest));
  const [perDay, setPerDay] = useState(String(rule.perDay));

  const edit = () => { setPerRequest(String(rule.perRequest)); setPerDay(String(rule.perDay)); setEditing(true); };
  const save = async (enabled: boolean, limits = { perRequest: Number(perRequest), perDay: Number(perDay) }) => {
    if (await run(item.id, 'rule', { action: 'set-approval', id: item.id, enabled, ...limits }, 'Não foi possível salvar a regra.')) setEditing(false);
  };
  const saving = busy?.id === item.id && busy.action === 'rule';
  const field = (id: string, label: string, value: string, set: (v: string) => void, max: number) => (
    <label htmlFor={`${id}-${item.id}`} className="space-y-1.5 text-sm text-gray-300">
      <span className="block">{label}</span>
      <input id={`${id}-${item.id}`} type="number" inputMode="numeric" min={1} max={max} step={1} required value={value} onChange={e => set(e.target.value)} className="glass-input w-40" />
    </label>
  );

  return (
    <li className="space-y-4 px-5 py-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Icon className="w-4 h-4 shrink-0 text-brand-mint" />
        <div className="flex-1 min-w-[12rem]">
          <p className="font-medium text-white">{item.name}</p>
          <p className="text-sm text-gray-400">
            {[login ? `desde ${day(item.createdAt)}` : `${item.prefix}…`, item.lastUsedAt ? `usada em ${when(item.lastUsedAt)}` : 'ainda não usada', `vale até ${login ? day(item.expiresAt) : when(item.expiresAt)}`].join(' · ')}
          </p>
        </div>
        <div className="ml-5 flex items-center gap-1 sm:ml-0">
          {revoking && <button type="button" onClick={() => setRevoking(false)} className={quiet}>Manter</button>}
          {/* Primeiro clique avisa o que acontece; o segundo cancela. */}
          <button type="button" disabled={!!busy} className={cn(quiet, revoking && 'bg-amber-400/15 text-amber-200')}
            onClick={() => (revoking ? run(item.id, 'revoke', { action: 'revoke-key', id: item.id }, login ? 'Não foi possível desconectar.' : 'Não foi possível cancelar a chave.') : setRevoking(true))}>
            <X className="w-4 h-4" /> {login ? (revoking ? 'Sim, desconectar' : 'Desconectar') : revoking ? 'Sim, cancelar' : 'Cancelar chave'}
          </button>
        </div>
        {revoking && <p role="status" className="w-full pl-8 text-sm text-gray-400">O Claude perde o acesso na hora, e os pedidos dele que esperam aprovação são recusados.</p>}
      </div>

      <div className="sm:pl-8">
        {!editing ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-black/30 px-4 py-3">
            <div className="flex-1 min-w-[14rem] text-sm">
              <p className="font-medium text-white">Aprovação no chat: {rule.enabled ? 'ligada' : 'desligada'}</p>
              <p className="text-gray-400">
                {rule.enabled
                  ? `Até ${rule.perRequest} créditos por pedido e ${rule.perDay} por dia. Hoje: ${item.chatSpentToday}.${limit && rule.perDay > limit.perDay ? ` O limite da conta, de ${limit.perDay} por dia, vale primeiro.` : ''}`
                  : 'Você aprova cada pedido na Creator Lab.'}
              </p>
            </div>
            {rule.enabled
              ? <button type="button" onClick={edit} disabled={!!busy} className={quiet}>Mudar limites</button>
              : <Button type="button" size="sm" variant="outline" onClick={edit} disabled={!!busy}>Ligar</Button>}
            {rule.enabled && <button type="button" onClick={() => save(false, rule)} disabled={!!busy} className={quiet}>Desligar</button>}
          </div>
        ) : (
          <form onSubmit={e => { e.preventDefault(); save(true); }} className="space-y-4 rounded-xl bg-black/30 p-4">
            <div className="space-y-1 text-sm">
              <p className="font-medium text-white">Aprovar no cartão que aparece na conversa</p>
              <p className="max-w-xl text-gray-400">Você aprova com um clique, sem sair do Claude. {login ? 'Comece com valores baixos: eles são o máximo que pode ser gasto por aqui se alguém usar o seu Claude.' : 'Com isso ligado, quem tiver esta chave também consegue gastar até estes limites: guarde bem a chave e comece com valores baixos.'} Acima deles, o pedido espera você na Creator Lab.</p>
            </div>
            <div className="flex flex-wrap gap-4">
              {field('pedido', 'Créditos por pedido', perRequest, setPerRequest, CONNECTOR_LIMITS.chatPerRequest)}
              {field('dia', 'Créditos por dia', perDay, setPerDay, CONNECTOR_LIMITS.chatPerDay)}
            </div>
            <div className="flex flex-wrap gap-3">
              <Button type="submit" size="sm" isLoading={saving} disabled={!!busy}>{rule.enabled ? 'Salvar limites' : 'Ligar aprovação no chat'}</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)} disabled={!!busy}>Voltar</Button>
            </div>
          </form>
        )}
      </div>
    </li>
  );
}
