'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Globe, Loader2, MessageSquarePlus, Send, Trash2, User, Square } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { getAuthed } from '@/lib/client/api';
import { useUserProfile } from '@/context/UserProfileContext';
import { UpgradeGate } from '@/components/ui/UpgradeGate';
import { Markdown } from '@/components/chat/Markdown';
import {
  CHAT_CONTEXT_CHARS, CHAT_MESSAGE_MAX, CHAT_MODELS, ChatEffort, ChatMessage, ChatThread, DEFAULT_CHAT_MODEL,
  EFFORT_LABEL, chatModelById, chatReserve, chatTypical,
} from '@/lib/chat';

const DONE_MARK = '\u0000DONE:';
const ERROR_MARK = '\u0000ERROR:';
const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);

/** Caracteres do histórico que vão junto (mesma regra do servidor). */
function contextChars(messages: ChatMessage[], next: string) {
  let chars = next.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.error) continue;
    if (chars + m.content.length > CHAT_CONTEXT_CHARS) break;
    chars += m.content.length;
  }
  return chars;
}

export default function ChatPage() {
  const { hasToolAccess, account, refreshProfile } = useUserProfile();
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [threadId, setThreadId] = useState<string>(() => newId());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [modelId, setModelId] = useState(DEFAULT_CHAT_MODEL);
  const model = chatModelById(modelId)!;
  const [effort, setEffort] = useState<ChatEffort>(model.defaultEffort);
  const [webSearch, setWebSearch] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  // Modelo novo pode não ter o esforço escolhido (Gemini não tem "Máximo").
  useEffect(() => { if (!model.efforts.includes(effort)) setEffort(model.defaultEffort); }, [model, effort]);

  const loadThreads = useCallback(async () => {
    try { setThreads((await getAuthed<{ threads: ChatThread[] }>('/api/chat/threads')).threads); } catch { /* lista é secundária */ }
  }, []);
  useEffect(() => { loadThreads(); }, [loadThreads]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages.length, streamText]);

  const openThread = async (t: ChatThread) => {
    if (sending) return;
    setThreadId(t.id); setMessages([]); setError(''); setLoadingThread(true);
    if (chatModelById(t.modelId)) setModelId(t.modelId);
    try { setMessages((await getAuthed<{ messages: ChatMessage[] }>(`/api/chat/threads?id=${t.id}`)).messages); }
    catch (e: any) { setError(e.message); }
    finally { setLoadingThread(false); }
  };

  const newThread = () => { if (sending) return; setThreadId(newId()); setMessages([]); setError(''); setInput(''); };

  const deleteThread = async (t: ChatThread) => {
    if (!confirm(`Apagar a conversa "${t.title}"? Não dá para desfazer.`)) return;
    const token = await auth.currentUser?.getIdToken();
    await fetch(`/api/chat/threads?id=${t.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    setThreads(list => list.filter(x => x.id !== t.id));
    if (t.id === threadId) newThread();
  };

  const reserve = useMemo(() => chatReserve(model, effort, contextChars(messages, input || ' '), webSearch).credits, [model, effort, messages, input, webSearch]);
  const typical = chatTypical(model, effort);
  const tooLong = input.length > CHAT_MESSAGE_MAX;
  const noBalance = account.credits < reserve;

  const send = async () => {
    const text = input.trim();
    if (!text || sending || tooLong) return;
    setError(''); setSending(true); setStreamText('');
    const userMsg: ChatMessage = { id: newId(), role: 'user', content: text, createdAt: new Date().toISOString() };
    setMessages(list => [...list, userMsg]);
    setInput('');
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let full = '';
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Faça login para continuar.');
      const res = await fetch('/api/chat/send', {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ threadId, modelId, effort, webSearch, message: text }),
      });
      if (!res.ok || !res.headers.get('content-type')?.includes('text/plain')) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || 'Não foi possível enviar agora.');
      }
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        full += decoder.decode(value, { stream: true });
        const errAt = full.indexOf(ERROR_MARK);
        if (errAt >= 0) {
          let payload: any = {};
          try { payload = JSON.parse(full.slice(errAt + ERROR_MARK.length)); } catch { /* ignore */ }
          throw new Error(payload.error || 'A conversa foi interrompida. Seus créditos foram devolvidos.');
        }
        const doneAt = full.indexOf(DONE_MARK);
        setStreamText(doneAt >= 0 ? full.slice(0, doneAt) : full);
      }
      const doneAt = full.indexOf(DONE_MARK);
      if (doneAt < 0) throw new Error('A resposta chegou incompleta. Seus créditos foram devolvidos; tente de novo.');
      const meta = JSON.parse(full.slice(doneAt + DONE_MARK.length));
      setMessages(list => [...list, {
        id: meta.messageId, role: 'assistant', content: full.slice(0, doneAt), createdAt: new Date().toISOString(),
        modelId, effort, webSearch, credits: meta.credits,
      }]);
      loadThreads();
    } catch (e: any) {
      const stopped = e?.name === 'AbortError';
      // Nada foi gravado: a mensagem volta para a caixa para tentar de novo.
      setMessages(list => list.filter(m => m.id !== userMsg.id));
      setInput(text);
      setError(stopped ? 'Resposta interrompida.' : e.message);
    } finally {
      setSending(false); setStreamText(''); abortRef.current = null;
      refreshProfile();
    }
  };

  if (!hasToolAccess('chat')) {
    return (
      <div className="max-w-xl mx-auto pt-16 text-center space-y-4">
        <h1 className="text-2xl font-bold text-white">Chat com IA</h1>
        <p className="text-gray-400 text-sm">Converse com GPT 6.3 Astra, GPT 6.2 Sol e Gemini 4 num lugar só.</p>
        <UpgradeGate locked requiredPlan="Pro" mode="button" label="Chat com IA — assine um plano" />
      </div>
    );
  }

  const families = ['OpenAI', 'Google'] as const;

  return (
    <div className="flex gap-5 h-[calc(100vh-7rem)] max-w-7xl mx-auto">
      {/* Conversas */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col rounded-2xl border border-white/[0.07] bg-black/30 overflow-hidden">
        <button type="button" onClick={newThread} disabled={sending}
          className="m-3 flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-brand-emerald/15 border border-brand-emerald/30 text-brand-mint text-xs font-semibold hover:bg-brand-emerald/25 disabled:opacity-50">
          <MessageSquarePlus className="w-4 h-4" /> Nova conversa
        </button>
        <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
          {threads.length === 0 && <p className="text-[11px] text-gray-500 px-2">Suas conversas aparecem aqui.</p>}
          {threads.map(t => (
            <div key={t.id} className={`group flex items-center gap-1 rounded-lg ${t.id === threadId ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'}`}>
              <button type="button" onClick={() => openThread(t)} className="flex-1 min-w-0 text-left px-2.5 py-2">
                <span className="block truncate text-xs text-gray-200">{t.title}</span>
                <span className="block text-[10px] text-gray-500">{chatModelById(t.modelId)?.name || t.modelId} · {new Date(t.updatedAt).toLocaleDateString('pt-BR')}</span>
              </button>
              <button type="button" onClick={() => deleteThread(t)} title="Apagar" className="opacity-0 group-hover:opacity-100 p-1.5 mr-1 text-gray-500 hover:text-red-300">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Conversa atual */}
      <section className="flex-1 min-w-0 flex flex-col rounded-2xl border border-white/[0.07] bg-[#050807] overflow-hidden">
        {/* Modelo e opções */}
        <div className="p-4 border-b border-white/[0.06] space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {families.map(f => (
              <div key={f} className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] uppercase tracking-[0.18em] text-gray-500 mr-1">{f}</span>
                {CHAT_MODELS.filter(m => m.family === f).map(m => (
                  <button key={m.id} type="button" onClick={() => setModelId(m.id)} disabled={sending} title={m.tagline}
                    className={`px-3 py-1.5 rounded-full text-xs border transition-colors ${m.id === modelId ? 'bg-brand-emerald text-black border-brand-emerald font-semibold' : 'border-white/10 text-gray-300 hover:bg-white/5'}`}>
                    {m.name}{m.highlight && m.id !== modelId ? <span className="ml-1 text-[9px] text-brand-mint">{m.highlight}</span> : null}
                  </button>
                ))}
              </div>
            ))}
            <button type="button" onClick={newThread} disabled={sending} className="lg:hidden ml-auto p-2 rounded-full border border-white/10 text-gray-300" title="Nova conversa">
              <MessageSquarePlus className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[11px] text-gray-500">{model.tagline}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase tracking-[0.18em] text-gray-500 mr-1">Raciocínio</span>
            {model.efforts.map(e => (
              <button key={e} type="button" onClick={() => setEffort(e)} disabled={sending} title={EFFORT_LABEL[e].hint}
                className={`px-2.5 py-1 rounded-full text-[11px] border ${e === effort ? 'border-brand-emerald text-brand-mint bg-brand-emerald/10' : 'border-white/10 text-gray-400 hover:bg-white/5'}`}>
                {EFFORT_LABEL[e].label}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-1.5 text-[11px] text-gray-300 cursor-pointer" title={model.family === 'Google' ? 'Busca no Google' : 'Busca na web'}>
              <input type="checkbox" checked={webSearch} onChange={e => setWebSearch(e.target.checked)} disabled={sending} className="accent-emerald-500" />
              <Globe className="w-3.5 h-3.5" /> Pesquisar na web
            </label>
          </div>
        </div>

        {/* Mensagens */}
        <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5">
          {loadingThread && <p className="text-xs text-gray-500 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Abrindo conversa…</p>}
          {!loadingThread && messages.length === 0 && !sending && (
            <div className="h-full flex flex-col items-center justify-center text-center gap-3 text-gray-400">
              <Bot className="w-10 h-10 text-brand-emerald/50" />
              <p className="text-sm max-w-md">Pergunte qualquer coisa: roteiro, gancho, legenda, estratégia, orçamento, prompt para imagem ou vídeo.</p>
              <p className="text-[11px] text-gray-500 max-w-md">Você paga pelo tamanho da resposta: uma pergunta curta no {model.name} sai por volta de {typical} crédito{typical > 1 ? 's' : ''}.</p>
            </div>
          )}
          {messages.map(m => (
            <div key={m.id} className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : ''}`}>
              {m.role === 'assistant' && <div className="w-7 h-7 shrink-0 rounded-full bg-brand-emerald/10 border border-brand-emerald/25 flex items-center justify-center"><Bot className="w-3.5 h-3.5 text-brand-mint" /></div>}
              <div className={m.role === 'user' ? 'max-w-[85%] px-4 py-2.5 rounded-2xl rounded-tr-sm bg-white/[0.07] text-sm text-gray-100 whitespace-pre-wrap' : 'flex-1 min-w-0'}>
                {m.role === 'user' ? m.content : <Markdown text={m.content} />}
                {m.role === 'assistant' && (
                  <p className="mt-1 text-[10px] text-gray-500">
                    {chatModelById(m.modelId || '')?.name || ''}{m.effort ? ` · ${EFFORT_LABEL[m.effort].label}` : ''}{m.webSearch ? ' · com busca' : ''}{typeof m.credits === 'number' ? (m.credits === 0 ? ' · 1º uso grátis' : ` · ${m.credits} crédito${m.credits === 1 ? '' : 's'}`) : ''}
                  </p>
                )}
              </div>
              {m.role === 'user' && <div className="w-7 h-7 shrink-0 rounded-full bg-white/[0.06] flex items-center justify-center"><User className="w-3.5 h-3.5 text-gray-400" /></div>}
            </div>
          ))}
          {sending && (
            <div className="flex gap-3">
              <div className="w-7 h-7 shrink-0 rounded-full bg-brand-emerald/10 border border-brand-emerald/25 flex items-center justify-center"><Bot className="w-3.5 h-3.5 text-brand-mint" /></div>
              <div className="flex-1 min-w-0">
                {streamText ? <Markdown text={streamText} /> : (
                  <p className="text-xs text-gray-500 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {effort === 'low' ? 'Escrevendo…' : 'Pensando…'}{webSearch ? ' (pesquisando na web)' : ''}</p>
                )}
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Caixa de mensagem */}
        <div className="p-3 md:p-4 border-t border-white/[0.06] space-y-2">
          {error && <p className="text-xs text-amber-300">{error}</p>}
          <div className="flex items-end gap-2">
            <textarea
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
              rows={Math.min(8, Math.max(1, input.split('\n').length))}
              placeholder={`Mensagem para o ${model.name}…`}
              className="flex-1 resize-none glass-input text-sm leading-relaxed max-h-56"
              disabled={sending}
            />
            {sending ? (
              <button type="button" onClick={() => abortRef.current?.abort()} title="Parar"
                className="h-11 w-11 shrink-0 rounded-xl border border-white/15 text-gray-200 flex items-center justify-center hover:bg-white/10">
                <Square className="w-4 h-4" />
              </button>
            ) : (
              <button type="button" onClick={send} disabled={!input.trim() || tooLong || noBalance} title="Enviar (Enter)"
                className="h-11 w-11 shrink-0 rounded-xl bg-brand-emerald text-black flex items-center justify-center hover:bg-brand-mint disabled:opacity-40">
                <Send className="w-4 h-4" />
              </button>
            )}
          </div>
          <p className="text-[10px] text-gray-500">
            {tooLong
              ? <span className="text-amber-300">A mensagem passou de {CHAT_MESSAGE_MAX.toLocaleString('pt-BR')} caracteres.</span>
              : noBalance
                ? <span className="text-amber-300">Esta mensagem pode custar até {reserve} créditos e você tem {account.credits}. Troque para um modelo mais barato, diminua o raciocínio ou comece uma conversa nova.</span>
                : <>Esta mensagem custa até {reserve} crédito{reserve > 1 ? 's' : ''}; você paga só o que a resposta usar (em geral ~{typical}). Shift + Enter pula linha.</>}
          </p>
        </div>
      </section>
    </div>
  );
}
