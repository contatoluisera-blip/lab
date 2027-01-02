'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { signOut } from 'firebase/auth';
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/context/AuthContext';
import { callTool } from '@/lib/client/api';
import { auth } from '@/lib/firebase';
import { CHAT_APPROVAL_DEFAULT } from '@/lib/conector';
import { errorText } from './ConnectorProvider';

const API = '/api/conector/autorizar';

interface Details { name: string; verifiedBy: string; returnsTo: string; thisComputer: boolean }

const CAN = [
  'Ver seu plano, seus créditos, suas marcas e suas criações',
  'Guardar como referência as imagens que você mandar na conversa',
  'Montar pedidos de imagem e vídeo, que só geram depois do seu sim',
];

/** Permissão para o Claude usar a conta. Nada é liberado sem o clique da pessoa, logada. */
export function AuthorizeView({ request }: { request: Record<string, string> }) {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState('');
  const [chatApproval, setChatApproval] = useState(false);
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null);
  const [leaving, setLeaving] = useState('');
  const uid = user?.uid;

  useEffect(() => {
    if (loading) return;
    if (!uid) {
      router.replace(`/login?next=${encodeURIComponent(`/conectar?${new URLSearchParams(request)}`)}`);
      return;
    }
    let active = true;
    callTool<Details>(API, { action: 'describe', request })
      .then(({ data }) => { if (active) { setDetails(data); setError(''); } })
      .catch(e => { if (active) { setDetails(null); setError(errorText(e, 'Não foi possível abrir este pedido de conexão.')); } });
    return () => { active = false; };
  }, [loading, uid, request, router]);

  const decide = async (action: 'allow' | 'deny') => {
    setBusy(action);
    setError('');
    try {
      const { data } = await callTool<{ redirect: string }>(API, { action, request, chatApproval });
      setLeaving(data.redirect);
      window.location.assign(data.redirect);
    } catch (e) {
      setError(errorText(e, 'Não foi possível concluir. Tente de novo.'));
      setBusy(null);
    }
  };
  // Sem passar pelo `signOut` do contexto, que leva ao login e perderia este pedido.
  const switchAccount = () => { setDetails(null); signOut(auth).catch(() => setError('Não foi possível sair desta conta. Tente de novo.')); };

  // Dentro de uma moldura de outro site, o clique poderia ser induzido.
  const framed = typeof window !== 'undefined' && window.self !== window.top;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-5 py-10">
      <div className="rounded-3xl border border-white/10 bg-[#0c0e0d]/95 p-6 sm:p-8">
        {!loading && framed ? (
          <p role="alert" className="text-gray-200">Por segurança, esta página só funciona aberta direto no navegador.</p>
        ) : leaving ? (
          <div className="space-y-4" role="status">
            <h1 className="text-2xl font-bold text-white">Voltando ao Claude</h1>
            <p className="text-gray-300">Se nada acontecer em alguns segundos, <a href={leaving} className="text-brand-mint underline underline-offset-4">continue por aqui</a>. Depois, pode fechar esta aba.</p>
          </div>
        ) : details && user ? (
          <div className="space-y-6">
            <header className="space-y-2">
              <h1 className="text-2xl font-bold leading-tight text-white text-balance">Conectar o {details.name} à sua Creator Lab?</h1>
              <p className="text-sm text-gray-400">
                Conta <span className="text-gray-200 break-all">{user.email}</span>.{' '}
                <button type="button" onClick={switchAccount} disabled={!!busy} className="text-brand-mint underline underline-offset-4">Usar outra conta</button>
              </p>
            </header>

            <section className="space-y-3" aria-labelledby="pode">
              <h2 id="pode" className="font-medium text-white">O Claude vai poder</h2>
              <ul className="space-y-2.5 text-gray-200">
                {CAN.map(item => <li key={item} className="flex gap-3"><Check className="mt-1 h-4 w-4 shrink-0 text-brand-mint" aria-hidden />{item}</li>)}
              </ul>
              <p className="text-sm text-gray-400">Ele não vê sua senha, não muda seu plano e não apaga nada. O que ele consulta aqui entra na sua conversa com o Claude.</p>
            </section>

            <label className="flex cursor-pointer gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <input type="checkbox" checked={chatApproval} onChange={e => setChatApproval(e.target.checked)} disabled={!!busy} className="mt-1 h-4 w-4 shrink-0 accent-emerald-500" />
              <span className="space-y-1">
                <span className="block text-white">Quero aprovar sem sair da conversa</span>
                <span className="block text-sm text-gray-400">Até {CHAT_APPROVAL_DEFAULT.perRequest} créditos por pedido e {CHAT_APPROVAL_DEFAULT.perDay} por dia. Você muda ou desliga quando quiser. Sem marcar, você aprova na Creator Lab.</span>
              </span>
            </label>

            <div className="space-y-4">
              <p className="text-sm text-gray-300">
                Só permita se foi você quem começou esta conexão agora. O acesso vai para {details.thisComputer ? <>um programa <strong className="font-medium text-white">neste computador</strong> ({details.returnsTo})</> : <strong className="font-medium text-white">{details.returnsTo}</strong>}.
              </p>
              {error && <p role="alert" className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">{error}</p>}
              <div className="flex flex-col gap-3 sm:flex-row">
                <Button onClick={() => decide('allow')} isLoading={busy === 'allow'} disabled={!!busy}>Permitir acesso</Button>
                <Button variant="outline" onClick={() => decide('deny')} isLoading={busy === 'deny'} disabled={!!busy}>Não permitir</Button>
              </div>
            </div>
          </div>
        ) : error ? (
          <div className="space-y-4">
            <h1 className="text-2xl font-bold text-white">Não foi possível conectar</h1>
            <p role="alert" className="text-gray-300">{error}</p>
            {user && <p className="text-sm text-gray-400">Conta <span className="break-all">{user.email}</span>. <button type="button" onClick={switchAccount} className="text-brand-mint underline underline-offset-4">Usar outra conta</button></p>}
          </div>
        ) : (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-brand-mint" aria-label="Carregando" /></div>
        )}
      </div>
    </main>
  );
}
