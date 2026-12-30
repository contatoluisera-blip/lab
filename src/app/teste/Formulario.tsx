'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowRight, Loader2, Mail, MessageCircle, User, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { marketingContext, track } from '@/lib/client/tracking';
import { TESTE_PERFIS, TESTE_TRAVAS } from '@/lib/teste';
import type { Rascunho } from './Entrada';
import { Titulo, imagem } from './Visual';
import { ErroTeste, chama } from './cliente';
import css from './pagina.module.css';

/** 61999998888 → (61) 99999-8888, enquanto digita. */
function mascaraFone(v: string) {
  const n = v.replace(/\D/g, '').replace(/^55(?=\d{10,})/, '').slice(0, 11);
  if (n.length <= 2) return n;
  const corte = n.length > 10 ? 7 : 6;
  return `(${n.slice(0, 2)}) ${n.slice(2, corte)}${n.length > corte ? `-${n.slice(corte)}` : ''}`;
}

/** Cadastro que libera o teste. Abre por cima da página e mantém à vista a ideia que a pessoa escreveu. */
export function Cadastro({ rascunho, aoLiberar, aoFechar }: { rascunho: Rascunho; aoLiberar: () => Promise<boolean>; aoFechar: () => void }) {
  const caixa = useRef<HTMLDivElement>(null);
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [perfil, setPerfil] = useState('');
  const [trava, setTrava] = useState('');
  const [termos, setTermos] = useState(false);
  const [novidades, setNovidades] = useState(false);
  const [website, setWebsite] = useState(''); // armadilha para robôs: campo invisível
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [codigo, setCodigo] = useState('');

  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    caixa.current?.focus();
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { aoFechar(); return; }
      if (e.key !== 'Tab') return;
      const f = caixa.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([tabindex="-1"])');
      if (!f?.length) return;
      const [a, z] = [f[0], f[f.length - 1]];
      if (e.shiftKey && (document.activeElement === a || document.activeElement === caixa.current)) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener('keydown', tecla);
    return () => { document.body.style.overflow = ''; document.removeEventListener('keydown', tecla); antes?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ideia = rascunho.descricao.trim();
  const envia = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro('');
    setCodigo('');
    if (nome.trim().length < 2 || !email.trim()) { setErro('Preencha seu nome e e-mail.'); return; }
    if (!perfil || !trava) { setErro('Responda as duas perguntas rápidas para liberar o teste.'); return; }
    if (!termos) { setErro('Aceite os termos e a política de privacidade para continuar.'); return; }
    setEnviando(true);
    try {
      const r = await chama<{ eventId?: string }>('cadastro', { nome, email, whatsapp, perfil, trava, termos, novidades, website, marketing: marketingContext() });
      if (r.eventId) track('Lead', { content_name: 'teste-gratis' }, r.eventId);
      const abriu = await aoLiberar();
      if (abriu) window.scrollTo({ top: 0 });
      else setErro('O teste foi liberado, mas a tela não abriu. Atualize a página.');
    } catch (err) {
      setErro((err as Error).message);
      setCodigo(err instanceof ErroTeste ? err.code : '');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end md:items-center justify-center md:p-6 bg-black/80 backdrop-blur-sm" onMouseDown={e => { if (e.target === e.currentTarget && !enviando) aoFechar(); }}>
      <div ref={caixa} role="dialog" aria-modal="true" aria-labelledby="cadastro-titulo" tabIndex={-1}
        className={cn('relative w-full max-w-4xl max-h-[94dvh] overflow-y-auto overscroll-contain rounded-t-[28px] md:rounded-[32px] bg-[#0a100d] border border-white/10 outline-none md:grid md:grid-cols-[0.8fr_1fr]', css.entra)}>
        <button type="button" onClick={aoFechar} disabled={enviando} aria-label="Fechar" className="absolute top-3 right-3 z-10 w-11 h-11 rounded-full bg-black/50 text-white hover:bg-black/80 flex items-center justify-center"><X className="w-5 h-5" /></button>
        <div className={cn('relative md:h-auto overflow-hidden', ideia && rascunho.modo === 'ideia' ? 'h-52' : 'h-44')}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imagem(rascunho.modo === 'desenho' ? 'personagem' : 'heroi-g')} alt="" className="absolute inset-0 w-full h-full object-cover object-[50%_22%]" />
          <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-[#0a100d] via-[#0a100d]/30 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 px-5 md:p-8 space-y-3">
            <h2 id="cadastro-titulo"><Titulo como="span" script="para criar" className="block text-4xl md:text-6xl">Falta só isto</Titulo></h2>
            {ideia && rascunho.modo === 'ideia' && <p className="w-fit max-w-full rounded-2xl rounded-bl-md bg-white text-[#03140d] px-4 py-2 md:py-3 text-[15px] md:text-base font-semibold break-words"><span className="line-clamp-1 md:line-clamp-4">{ideia}</span></p>}
          </div>
        </div>
      <form onSubmit={envia} noValidate className="p-5 md:p-8 md:pt-14 space-y-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <input type="text" name="website" value={website} onChange={e => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] w-px h-px opacity-0" />

        <Campo rotulo="Seu nome" icon={User}><input type="text" value={nome} onChange={e => setNome(e.target.value)} placeholder="Seu nome" autoComplete="name" maxLength={120} className="w-full glass-input !pl-11 text-base md:text-sm h-12" /></Campo>
        <Campo rotulo="Seu melhor e-mail" icon={Mail}><input type="email" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Seu melhor e-mail" autoComplete="email" className="w-full glass-input !pl-11 text-base md:text-sm h-12" /></Campo>
        <Campo rotulo="WhatsApp com DDD (opcional)" icon={MessageCircle}><input type="tel" inputMode="tel" value={whatsapp} onChange={e => setWhatsapp(mascaraFone(e.target.value))} placeholder="WhatsApp com DDD (opcional)" autoComplete="tel-national" className="w-full glass-input !pl-11 text-base md:text-sm h-12" /></Campo>

        <Escolha pergunta="O que você faz?" opcoes={TESTE_PERFIS} valor={perfil} aoEscolher={setPerfil} />
        <Escolha pergunta="O que mais trava você hoje?" opcoes={TESTE_TRAVAS} valor={trava} aoEscolher={setTrava} />

        <div className="space-y-2.5 pt-1">
          <Aceite marcado={termos} aoMudar={setTermos}>
            Li e aceito os <a href="/termos-de-uso" target="_blank" className="text-brand-mint hover:underline">termos de uso</a> e a <a href="/politica-de-privacidade" target="_blank" className="text-brand-mint hover:underline">política de privacidade</a>.
          </Aceite>
          <Aceite marcado={novidades} aoMudar={setNovidades}>Quero receber novidades e dicas da Creator Lab. Posso cancelar quando quiser. (opcional)</Aceite>
        </div>

        {erro && (
          <div role="alert" className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 flex items-start gap-2 text-red-300 text-sm">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              {erro}
              {['tem_conta', 'ja_usou', 'muitos_do_aparelho'].includes(codigo) && (
                <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 font-semibold">
                  {codigo === 'tem_conta' && <Link href="/login" className="py-1 text-brand-mint hover:underline">Entrar na minha conta</Link>}
                  <Link href="/#planos" className="py-1 text-brand-mint hover:underline">Ver os planos</Link>
                </p>
              )}
            </div>
          </div>
        )}
        <Button type="submit" disabled={enviando} className="w-full h-14 rounded-full text-base font-bold text-black shadow-[0_0_25px_rgba(16,185,129,0.25)] hover:brightness-110">
          {enviando
            ? <span className="flex items-center justify-center gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Liberando...</span>
            : <span className="flex items-center justify-center gap-2">Liberar meu teste grátis <ArrowRight className="w-5 h-5" /></span>}
        </Button>
        <p className="text-center text-sm text-gray-400">Sem cartão. É um teste por pessoa.</p>
      </form>
      </div>
    </div>
  );
}

function Campo({ rotulo, icon: Icon, children }: { rotulo: string; icon: typeof User; children: React.ReactNode }) {
  return (
    <label className="relative block">
      <span className="sr-only">{rotulo}</span>
      <Icon className="w-4 h-4 text-gray-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
      {children}
    </label>
  );
}

function Escolha({ pergunta, opcoes, valor, aoEscolher }: { pergunta: string; opcoes: readonly { id: string; label: string }[]; valor: string; aoEscolher: (id: string) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-gray-200 mb-2">{pergunta}</legend>
      <div className="flex flex-wrap gap-2">
        {opcoes.map(o => (
          <button key={o.id} type="button" aria-pressed={valor === o.id} onClick={() => aoEscolher(o.id)}
            className={cn('px-3.5 py-2.5 rounded-full border text-[13px] transition-colors', valor === o.id
              ? 'border-brand-emerald bg-brand-emerald/20 text-white font-semibold'
              : 'border-white/10 bg-white/[0.03] text-gray-300 hover:border-white/25')}>
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function Aceite({ marcado, aoMudar, children }: { marcado: boolean; aoMudar: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer">
      <input type="checkbox" checked={marcado} onChange={e => aoMudar(e.target.checked)} className="mt-0.5 w-5 h-5 rounded border-white/20 bg-black/50 accent-brand-emerald shrink-0 cursor-pointer" />
      <span className="text-[13px] text-gray-400 leading-snug">{children}</span>
    </label>
  );
}
