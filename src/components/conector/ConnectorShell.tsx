'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ConnectorProvider, useConnector } from './ConnectorProvider';

const TABS = [
  { href: '/dashboard/conector', label: 'Pedidos' },
  { href: '/dashboard/conector/conexao', label: 'Conexão e segurança' },
];

function Frame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { keys, requests, loadError, actionError } = useConnector();
  const waiting = requests.filter(r => r.status === 'pending').length;
  const error = actionError || (keys ? loadError : '');
  return (
    <div className="space-y-8 pb-16">
      <header className="space-y-5">
        <h1 className="text-3xl font-bold text-white tracking-tight">Creator Lab no Claude</h1>
        <nav aria-label="Seções do conector" className="flex gap-6 border-b border-white/10">
          {TABS.map(tab => {
            const active = pathname === tab.href;
            return (
              <Link key={tab.href} href={tab.href} aria-current={active ? 'page' : undefined}
                className={cn('-mb-px inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors',
                  active ? 'border-brand-emerald text-white' : 'border-transparent text-gray-400 hover:text-white')}>
                {tab.label}
                {tab.href === TABS[0].href && waiting > 0 && (
                  <span className="rounded-full bg-brand-emerald px-2 py-0.5 text-xs font-semibold text-black" aria-label={`${waiting} esperando aprovação`}>{waiting}</span>
                )}
              </Link>
            );
          })}
        </nav>
      </header>
      {error && <p role="alert" className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">{error}</p>}
      {keys ? children : loadError
        ? <p role="alert" className="py-24 text-center text-gray-300">{loadError}</p>
        : <div className="flex justify-center py-24"><Loader2 className="w-6 h-6 animate-spin text-brand-mint" aria-label="Carregando" /></div>}
    </div>
  );
}

/** Moldura das duas telas do conector: título, abas e avisos. */
export function ConnectorShell({ children }: { children: React.ReactNode }) {
  return <ConnectorProvider><Frame>{children}</Frame></ConnectorProvider>;
}
