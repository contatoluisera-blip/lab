'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signOut } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/context/AuthContext';
import { callTool } from '@/lib/client/api';
import { auth } from '@/lib/firebase';
import { ConnectorKey, KEY_VALIDITY, renewPath } from '@/lib/conector';
import { errorText, when } from './ConnectorProvider';

const API = '/api/conector';
const DEFAULT_HOURS = 24;

/** Põe uma chave vencida para valer de novo. Só com o clique da pessoa, logada: nem a chave nem o Claude fazem isso. */
export function RenewView({ code }: { code: string }) {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [found, setFound] = useState<{ key: ConnectorKey; live: boolean } | null>(null);
  const [hours, setHours] = useState<number>(DEFAULT_HOURS);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const uid = user?.uid;

  useEffect(() => {
    if (loading) return;
    if (!uid) {
      router.replace(`/login?next=${encodeURIComponent(renewPath(encodeURIComponent(code)))}`);
      return;
    }
    let active = true;
    callTool<{ key: ConnectorKey; live: boolean }>(API, { action: 'find-key', code })
      .then(({ data }) => { if (active) { setFound(data); setHours(data.key.validityHours ?? DEFAULT_HOURS); setError(''); } })
      .catch(e => { if (active) { setFound(null); setError(errorText(e, 'Não foi possível abrir esta chave.')); } });
    return () => { active = false; };
  }, [loading, uid, code, router]);

  const renew = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await callTool<{ key: ConnectorKey }>(API, { action: 'renew-key', code, hours });
      setFound({ key: data.key, live: true });
    } catch (err) {
      setError(errorText(err, 'Não foi possível renovar. Tente de novo.'));
    } finally {
      setBusy(false);
    }
  };
  const switchAccount = () => { setFound(null); signOut(auth).catch(() => setError('Não foi possível sair desta conta. Tente de novo.')); };

  // Dentro de uma moldura de outro site, o clique poderia ser induzido.
  const framed = typeof window !== 'undefined' && window.self !== window.top;
  const rule = found?.key.chatApproval;
  const account = user && (
    <p className="text-sm text-gray-400">
      Conta <span className="text-gray-200 break-all">{user.email}</span>.{' '}
      <button type="button" onClick={switchAccount} disabled={busy} className="text-brand-mint underline underline-offset-4">Usar outra conta</button>
    </p>
  );
  const manage = <Link href="/dashboard/conector/conexao" className="text-brand-mint underline underline-offset-4">Conexão e segurança</Link>;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-5 py-10">
      <div className="rounded-3xl border border-white/10 bg-[#0c0e0d]/95 p-6 sm:p-8">
        {!loading && framed ? (
          <p role="alert" className="text-gray-200">Por segurança, esta página só funciona aberta direto no navegador.</p>
        ) : found?.live ? (
          <div className="space-y-4" role="status">
            <h1 className="text-2xl font-bold leading-tight text-white text-balance">Chave “{found.key.name}” valendo até {when(found.key.expiresAt)}</h1>
            <p className="text-gray-300">Volte ao Claude e diga que renovou. A chave continua a mesma: você não precisa copiar nem trocar nada.</p>
            <p className="text-sm text-gray-400">Para cancelar antes, abra {manage}.</p>
          </div>
        ) : found ? (
          <form onSubmit={renew} className="space-y-6">
            <header className="space-y-2">
              <h1 className="text-2xl font-bold leading-tight text-white text-balance">Renovar a chave “{found.key.name}”?</h1>
              {account}
            </header>
            <p className="text-gray-200">Ela começa com <code className="text-white">{found.key.prefix}</code> e venceu em {when(found.key.expiresAt)}. Renovada, volta a funcionar onde já está conectada.</p>
            <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm text-gray-300">
              {rule?.enabled
                ? `Aprovação no chat ligada: até ${rule.perRequest} créditos por pedido e ${rule.perDay} por dia.`
                : 'Aprovação no chat desligada: você aprova cada pedido na Creator Lab.'}
            </p>
            <label className="block space-y-1.5 text-sm text-gray-300">
              <span className="block">Vale por mais</span>
              <select value={hours} onChange={e => setHours(Number(e.target.value))} disabled={busy} className="glass-input w-full">
                {KEY_VALIDITY.map(v => <option key={v.hours} value={v.hours}>{v.label}</option>)}
              </select>
            </label>
            <div className="space-y-4">
              <p className="text-sm text-gray-300">Só renove se você estava usando esta chave agora. Se ela foi parar com outra pessoa, não renove: descarte em {manage}.</p>
              {error && <p role="alert" className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">{error}</p>}
              <Button type="submit" isLoading={busy} disabled={busy}>Renovar</Button>
            </div>
          </form>
        ) : error ? (
          <div className="space-y-4">
            <h1 className="text-2xl font-bold text-white">Não foi possível renovar</h1>
            <p role="alert" className="text-gray-300">{error}</p>
            {account}
            <p className="text-sm text-gray-400">Para criar outra chave, abra {manage}.</p>
          </div>
        ) : (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-brand-mint" aria-label="Carregando" /></div>
        )}
      </div>
    </main>
  );
}
