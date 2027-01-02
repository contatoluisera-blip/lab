'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { callTool } from '@/lib/client/api';
import type { AccountLimit, ConnectorKey, ConnectorReference, ConnectorRequest } from '@/lib/conector';

const API = '/api/conector';
const REFRESH_MS = 8_000;

export const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
export const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const card = 'rounded-2xl border border-white/10 bg-white/[0.03] p-5 md:p-6';

export type Action = 'approve' | 'deny' | 'revoke' | 'create' | 'rule' | 'limit';

interface ConnectorState {
  /** `null` enquanto carrega pela primeira vez. */
  keys: ConnectorKey[] | null;
  /** Chaves vencidas que ainda dá para renovar. */
  expired: ConnectorKey[];
  requests: ConnectorRequest[];
  references: ConnectorReference[];
  /** Limite da conta na aprovação no chat. `null` enquanto carrega. */
  limit: AccountLimit | null;
  loadError: string;
  actionError: string;
  busy: { id: string; action: Action } | null;
  load: () => Promise<void>;
  /** Executa uma ação e recarrega. Devolve `null` se falhou; o motivo aparece no topo da tela. */
  run: <T>(id: string, action: Action, body: Record<string, unknown>, fallback: string) => Promise<T | null>;
}

const Context = createContext<ConnectorState | null>(null);

export function useConnector() {
  const value = useContext(Context);
  if (!value) throw new Error('useConnector precisa do ConnectorProvider');
  return value;
}

/** Dados do conector, compartilhados pelas duas telas (Pedidos e Conexão). */
export function ConnectorProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [keys, setKeys] = useState<ConnectorKey[] | null>(null);
  const [expired, setExpired] = useState<ConnectorKey[]>([]);
  const [requests, setRequests] = useState<ConnectorRequest[]>([]);
  const [references, setReferences] = useState<ConnectorReference[]>([]);
  const [limit, setLimit] = useState<AccountLimit | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState<ConnectorState['busy']>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await callTool<{ keys: ConnectorKey[]; expired: ConnectorKey[]; requests: ConnectorRequest[]; references: ConnectorReference[]; account: AccountLimit }>(API, { action: 'list' });
      setKeys(data.keys);
      setExpired(data.expired);
      setRequests(data.requests);
      setReferences(data.references);
      setLimit(data.account);
      setLoadError('');
    } catch (e) {
      setLoadError(errorText(e, 'Não foi possível carregar. Confira sua conexão.'));
    }
  }, []);

  // Pedidos chegam do Claude com esta tela aberta: confere de tempos em tempos, só com a aba visível.
  useEffect(() => {
    if (!user) return;
    load();
    const check = () => { if (document.visibilityState === 'visible') load(); };
    const timer = setInterval(check, REFRESH_MS);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [user, load]);

  const run = useCallback(async <T,>(id: string, action: Action, body: Record<string, unknown>, fallback: string) => {
    setBusy({ id, action });
    setActionError('');
    try {
      return (await callTool<T>(API, body)).data;
    } catch (e) {
      setActionError(errorText(e, fallback));
      return null;
    } finally {
      await load();
      setBusy(null);
    }
  }, [load]);

  const value = useMemo(() => ({ keys, expired, requests, references, limit, loadError, actionError, busy, load, run }),
    [keys, expired, requests, references, limit, loadError, actionError, busy, load, run]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
