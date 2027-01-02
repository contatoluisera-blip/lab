'use client';

import React, { useState } from 'react';
import { Check, Copy, KeyRound, X } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { CONNECTOR_LIMITS, ConnectorKey, KEY_RENEW_DAYS, KEY_VALIDITY, KEY_VALIDITY_DEFAULT, renewCode, renewPath } from '@/lib/conector';
import { cn } from '@/lib/utils';
import { AccountLimitBox } from './AccountLimitBox';
import { card, useConnector, when } from './ConnectorProvider';
import { KeyItem } from './KeyItem';

/** Comando já com a chave: pedir para a pessoa montar o comando na mão foi onde o primeiro teste travou. */
const codeCommand = (origin: string, key: string) =>
  `claude mcp add --scope user --transport http creator-lab ${origin}/api/mcp --header "Authorization: Bearer ${key}"`;

function CopyField({ value, label, secret }: { value: string; label: string; secret?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2500);
  };
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-gray-400">{label}</p>
      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 pl-4 pr-2 py-2">
        <code className={cn('flex-1 min-w-0 text-sm text-white break-all', secret && 'text-brand-mint')}>{value}</code>
        <button type="button" onClick={copy} className="shrink-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-gray-200 hover:bg-white/10">
          {state === 'copied' ? <Check className="w-4 h-4 text-brand-mint" /> : <Copy className="w-4 h-4" />}
          <span aria-live="polite">{state === 'copied' ? 'Copiado' : state === 'failed' ? 'Selecione e copie' : 'Copiar'}</span>
        </button>
      </div>
    </div>
  );
}

/** Mensagem para colar numa conversa do Claude Code: ele mesmo roda o comando. */
const chatMessage = (origin: string, key: string) =>
  `Conecte a Creator Lab ao Claude Code com o comando abaixo. Se já existir uma conexão chamada creator-lab, remova antes com "claude mcp remove creator-lab". Me avise quando terminar.\n${codeCommand(origin, key)}`;

/** Chave curta vence e a pessoa conecta de novo: o nome antigo ainda está no Claude Code e o comando recusa repetir. */
const replaceHint = (
  <p className="text-sm text-gray-400">Se o terminal disser que “creator-lab” já existe, rode antes <code className="text-gray-200">claude mcp remove creator-lab</code> e repita o comando.</p>
);

/** Página de conectores do Claude. O nome do menu muda entre versões; o endereço é o que a ajuda oficial indica. */
const claudeConnectors = (
  <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener noreferrer" className="text-brand-mint underline underline-offset-4">página de conectores do Claude</a>
);

const steps = 'list-decimal space-y-2 pl-5 text-sm leading-relaxed text-gray-300';

/** O que tem acesso à conta, os dois jeitos de conectar (login ou chave com prazo) e o que já foi aprovado. */
export function ConnectionView() {
  const { keys, expired, requests, limit, busy, run } = useConnector();
  const [name, setName] = useState('');
  const [hours, setHours] = useState<number>(KEY_VALIDITY_DEFAULT);
  const [created, setCreated] = useState<{ key: string; info: ConnectorKey } | null>(null);
  // Esta tela só aparece depois de carregar os dados no navegador: aqui `window` sempre existe.
  const origin = window.location.origin;

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const data = await run<{ key: string; info: ConnectorKey }>('', 'create', { action: 'create-key', name, hours }, 'Não foi possível criar a chave.');
    if (data) { setCreated(data); setName(''); }
  };
  const connections = (keys || []).filter(k => k.kind === 'login');
  const apiKeys = (keys || []).filter(k => k.kind === 'key');
  const isLocal = /\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin);
  const approved = requests.filter(r => r.approvedVia && r.status === 'approved');
  const list = 'divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.03]';

  return (
    <div className="space-y-10">
      {(connections.length > 0 || apiKeys.length > 0) && (
        <section className="space-y-4" aria-labelledby="acessos">
          <div className="space-y-1">
            <h2 id="acessos" className="text-xl font-semibold text-white">O que tem acesso à sua conta</h2>
            <p className="max-w-2xl text-sm text-gray-400">Cada acesso só abre a sua conta e para de valer sozinho na data mostrada. Você pode tirar qualquer um na hora.</p>
          </div>
          <ul className={list}>{[...connections, ...apiKeys].map(k => <KeyItem key={k.id} item={k} />)}</ul>
          {limit && <AccountLimitBox account={limit} />}
        </section>
      )}

      {expired.length > 0 && (
        <section className="space-y-4" aria-labelledby="vencidas">
          <div className="space-y-1">
            <h2 id="vencidas" className="text-xl font-semibold text-white">Chaves vencidas</h2>
            <p className="max-w-2xl text-sm text-gray-400">Não abrem mais a sua conta. Renovar põe a mesma chave para valer de novo, sem trocar nada no Claude. Depois de {KEY_RENEW_DAYS} dias, só criando outra.</p>
          </div>
          <ul className={list}>
            {expired.map(k => (
              <li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                <KeyRound className="w-4 h-4 shrink-0 text-gray-500" />
                <div className="flex-1 min-w-[12rem]">
                  <p className="font-medium text-gray-200">{k.name}</p>
                  <p className="text-sm text-gray-400">{k.prefix}… · venceu em {when(k.expiresAt)}</p>
                </div>
                <div className="ml-5 flex items-center gap-1 sm:ml-0">
                  <Link href={renewPath(renewCode(k.id))} className="rounded-lg px-3 py-2 text-sm font-medium text-brand-mint hover:bg-white/10">Renovar</Link>
                  <button type="button" disabled={!!busy} onClick={() => run(k.id, 'revoke', { action: 'revoke-key', id: k.id }, 'Não foi possível descartar a chave.')}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-gray-300 hover:bg-white/10 hover:text-white disabled:opacity-50"><X className="w-4 h-4" /> Descartar</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section id="conectar" className="space-y-4" aria-labelledby="como-conectar">
        <div className="space-y-1">
          <h2 id="como-conectar" className="text-xl font-semibold text-white">Conectar o Claude</h2>
          <p className="max-w-2xl text-sm text-gray-400">São dois jeitos. Nos dois, o Claude só vê a sua conta e monta pedidos: nada é gerado sem o seu sim.</p>
        </div>

        <div className={cn(card, 'space-y-6')}>
          <div className="space-y-1">
            <h3 className="text-lg font-semibold text-white">Com o seu login</h3>
            <p className="max-w-2xl text-sm text-gray-400">Para usar no dia a dia. Você entra na sua conta e permite o acesso, sem copiar nada. Vale 90 dias e depois é só permitir de novo.</p>
          </div>
          {!isLocal && (
            <div className="space-y-3">
              <h4 className="font-medium text-white">No Claude, pelo site ou aplicativo</h4>
              <ol className={steps}>
                <li>Abra a {claudeConnectors}, clique em Adicionar e escolha o conector personalizado.</li>
                <li>Cole o endereço abaixo e continue. Deixe as opções de entrada como o Claude sugerir e clique em Adicionar.</li>
                <li>Clique em Conectar. A Creator Lab abre: confira a conta e clique em Permitir acesso.</li>
                <li>Em uma conversa nova, peça: “Veja minha conta na Creator Lab”.</li>
              </ol>
              <CopyField value={`${origin}/api/mcp`} label="Endereço do conector. Ele não abre no navegador: só serve para colar no Claude." />
              <p className="text-sm text-gray-400">Se o Claude avisar que não conseguiu concluir, feche as outras abas dele e comece de novo pelo site do Claude, no mesmo navegador em que você usa a Creator Lab. Conectado uma vez, vale também para o aplicativo.</p>
            </div>
          )}
          <div className="space-y-3">
            <h4 className="font-medium text-white">No Claude Code</h4>
            <ol className={steps}>
              <li>Cole o primeiro comando no terminal e tecle Enter.</li>
              <li>Cole o segundo. A Creator Lab abre no navegador.</li>
              <li>Confira a conta e clique em Permitir acesso.</li>
              <li>Em uma conversa nova, peça: “Veja minha conta na Creator Lab”.</li>
            </ol>
            <CopyField value={`claude mcp add --scope user --transport http creator-lab ${origin}/api/mcp`} label="1. Adicionar a Creator Lab" />
            <CopyField value="claude mcp login creator-lab" label="2. Entrar na sua conta" />
            {replaceHint}
          </div>
          {isLocal && <p className="text-sm text-gray-400">Este é o site de teste, que roda só neste computador. Por isso, aqui a conexão funciona no Claude Code, não no site nem no aplicativo de conversa do Claude.</p>}
        </div>

        <div className={cn(card, 'space-y-6')}>
          <div className="space-y-1">
            <h3 className="text-lg font-semibold text-white">Com uma chave temporária</h3>
            <p className="max-w-2xl text-sm text-gray-400">Para um projeto rápido ou um programa seu. Você escolhe por quanto tempo ela vale, e depois disso ela para de funcionar sozinha. Se precisar continuar, o Claude mostra o link para renovar. {isLocal ? 'Serve no Claude Code e em programas.' : 'Serve no Claude Code, no site e no aplicativo do Claude e em programas.'}</p>
          </div>
          <ol className={steps}>
            <li>Dê um nome, escolha a validade e crie a chave.</li>
            <li>No Claude Code, cole o comando pronto no terminal ou cole a mensagem pronta em uma conversa, e ele conecta para você.</li>
            {!isLocal && <li>No site do Claude, abra a {claudeConnectors}, adicione um conector personalizado com o endereço {origin}/api/mcp, escolha a entrada por chave de API e cole só a chave. Se ele perguntar como enviar, escolha Authorization: Bearer.</li>}
            <li>Em uma conversa nova, peça: “Veja minha conta na Creator Lab”.</li>
            <li>Se quiser aprovar sem sair da conversa, ligue a aprovação no chat da chave e defina os limites de créditos.</li>
          </ol>
          {!isLocal && <p className="max-w-2xl text-sm text-gray-400">Se o seu Claude é de equipe ou empresa, não cadastre a chave no conector da organização: todos usariam a sua conta e os seus créditos. Nesse caso, cada pessoa entra com o próprio login.</p>}

          {created && (
            <div className="space-y-3 rounded-2xl border border-brand-emerald/50 bg-black/30 p-4" role="status">
              <p className="text-sm text-gray-200">Chave “{created.info.name}” criada. Vale até {when(created.info.expiresAt)}. Copie agora: por segurança, ela não aparece de novo.</p>
              <CopyField value={codeCommand(origin, created.key)} label="Comando pronto para colar no terminal" />
              {replaceHint}
              <CopyField value={chatMessage(origin, created.key)} label="Mensagem pronta para colar em uma conversa do Claude Code" />
              <CopyField value={created.key} label={isLocal ? 'Só a chave, para programas' : 'Só a chave, para o site do Claude e para programas'} secret />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="max-w-xl text-sm text-gray-400">Quem tiver esta chave usa a sua conta até ela vencer ou você cancelar. Colada em uma conversa, ela fica no histórico: por isso, prefira prazos curtos. Não mande em prints nem para outras pessoas.</p>
                <Button size="sm" variant="outline" onClick={() => setCreated(null)}>Já copiei</Button>
              </div>
            </div>
          )}

          {apiKeys.length < CONNECTOR_LIMITS.keys ? (
            <form onSubmit={create} className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="flex-1 space-y-1.5 text-sm text-gray-300">
                <span className="block">Nome da chave</span>
                <input value={name} onChange={e => setName(e.target.value)} maxLength={CONNECTOR_LIMITS.keyName} placeholder="Ex.: Campanha de janeiro" className="glass-input w-full" />
              </label>
              <label className="space-y-1.5 text-sm text-gray-300">
                <span className="block">Vale por</span>
                <select value={hours} onChange={e => setHours(Number(e.target.value))} className="glass-input w-full sm:w-36">
                  {KEY_VALIDITY.map(v => <option key={v.hours} value={v.hours}>{v.label}</option>)}
                </select>
              </label>
              <Button type="submit" variant="outline" isLoading={busy?.action === 'create'} disabled={!name.trim() || !!busy}>Criar chave</Button>
            </form>
          ) : (
            <p className="text-sm text-gray-400">Você já tem {CONNECTOR_LIMITS.keys} chaves. Cancele uma para criar outra.</p>
          )}
        </div>
      </section>

      {approved.length > 0 && (
        <section className="space-y-4" aria-labelledby="aprovacoes">
          <h2 id="aprovacoes" className="text-xl font-semibold text-white">Últimas aprovações</h2>
          <ul className={list}>
            {approved.map(r => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-5 py-3.5 text-sm">
                <p className="flex-1 min-w-[14rem] text-gray-200">{r.modelName}, {r.free ? 'primeiro uso grátis' : `${r.credits} créditos`}</p>
                <p className="text-gray-400">{r.keyName}</p>
                <p className="w-40 text-gray-400">{r.approvedVia === 'chat' ? 'aprovado no chat' : 'aprovado na Creator Lab'}</p>
                <p className="text-gray-400">{when(r.decidedAt || r.createdAt)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
