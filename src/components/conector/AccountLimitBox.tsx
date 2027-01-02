'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { AccountLimit, CONNECTOR_LIMITS } from '@/lib/conector';
import { useConnector } from './ConnectorProvider';

/** Teto da conta na aprovação no chat: soma todas as conexões. */
export function AccountLimitBox({ account }: { account: AccountLimit }) {
  const { busy, run } = useConnector();
  const [value, setValue] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run('conta', 'limit', { action: 'set-account-limit', perDay: Number(value) }, 'Não foi possível salvar o limite.')) setValue(null);
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4">
      {value === null ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex-1 min-w-[14rem] text-sm">
            <p className="font-medium text-white">Limite da conta no chat: {account.perDay} créditos por dia</p>
            <p className="text-gray-400">Soma o que você aprova em todas as conversas. Hoje: {account.spentToday}. Acima disso, você ainda pode aprovar na Creator Lab.</p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setValue(String(account.perDay))} disabled={!!busy}>Mudar limite</Button>
        </div>
      ) : (
        <form onSubmit={save} className="flex flex-wrap items-end gap-3">
          <label className="space-y-1.5 text-sm text-gray-300">
            <span className="block">Créditos por dia, somando todas as conexões</span>
            <input type="number" inputMode="numeric" min={1} max={CONNECTOR_LIMITS.chatPerDay} step={1} required autoFocus value={value} onChange={e => setValue(e.target.value)} className="glass-input w-40" />
          </label>
          <Button type="submit" size="sm" isLoading={busy?.action === 'limit'} disabled={!!busy}>Salvar limite</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setValue(null)} disabled={!!busy}>Voltar</Button>
        </form>
      )}
    </div>
  );
}
