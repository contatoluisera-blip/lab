'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { createUserWithEmailAndPassword, sendPasswordResetEmail, signInWithEmailAndPassword, updateProfile } from 'firebase/auth';
import { AlertCircle, ArrowLeft, ArrowRight, Check, Clock, Loader2, Lock, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { auth } from '@/lib/firebase';
import { cn } from '@/lib/utils';
import { AUTH_ERRORS, PASSWORD_HINT, describePasswordProblem } from '@/lib/client/senha';
import { marketingContext, track } from '@/lib/client/tracking';
import { PLAN_CARDS } from '@/lib/planCards';
import { PLAN_CONFIGS, PLAN_PRICES, PlanId, formatBRL } from '@/lib/planConfig';
import { TESTE_OFERTA, TesteEstado, testeOfertaPreco } from '@/lib/teste';
import { Parede, Titulo } from './Visual';
import { ErroTeste, chama, marca } from './cliente';

/** Tempo para a pessoa olhar o resultado e baixar a imagem antes de a condição aparecer. */
const ESPERA_MS = 20_000;

const relogio = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/** Dia da primeira cobrança sem desconto: três meses depois de assinar, como a Stripe conta. */
function dataDaMudanca(hoje: Date) {
  const d = new Date(hoje.getFullYear(), hoje.getMonth() + TESTE_OFERTA.meses, 1);
  d.setDate(Math.min(hoje.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.toLocaleDateString('pt-BR');
}

/**
 * Condição de quem concluiu o teste. O relógio começa no servidor quando ela aparece pela primeira vez;
 * fechar só recolhe para a barra do topo, com o tempo correndo. Terminou, não volta.
 */
export function Oferta({ estado, desvio, querVer, voltouDoPagamento }: { estado: TesteEstado; desvio: number; querVer: boolean; voltouDoPagamento: boolean }) {
  const [fim, setFim] = useState<number | null>(estado.oferta ? Date.parse(estado.oferta.fim) : null);
  const [agora, setAgora] = useState(() => Date.now() + desvio);
  const [aberta, setAberta] = useState(voltouDoPagamento && !!estado.oferta);
  const pedindo = useRef(false);

  const resta = fim === null ? null : fim - agora;
  const encerrada = resta !== null && resta <= 0;

  const mostra = useCallback(async () => {
    if (pedindo.current) return;
    pedindo.current = true;
    try {
      const { data } = await chama<{ data: { fim: string; agora: string } }>('oferta', {});
      setAgora(Date.parse(data.agora));
      setFim(Date.parse(data.fim));
      setAberta(true);
      marca('OfertaVista');
    } catch { pedindo.current = false; /* a condição não apareceu, então o tempo não começou */ }
  }, []);

  // Aparece um pouco depois do resultado, ou logo após o download. Nunca com a aba escondida: o tempo já correria.
  useEffect(() => {
    if (fim !== null || !estado.imagemUrl) return;
    let t: ReturnType<typeof setTimeout>;
    const agenda = () => { clearTimeout(t); if (!document.hidden) t = setTimeout(mostra, querVer ? 1500 : ESPERA_MS); };
    agenda();
    document.addEventListener('visibilitychange', agenda);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', agenda); };
  }, [fim, estado.imagemUrl, querVer, mostra]);

  useEffect(() => {
    if (fim === null || encerrada) return;
    const t = setInterval(() => setAgora(Date.now() + desvio), 500);
    return () => clearInterval(t);
  }, [fim, encerrada, desvio]);

  const barra = fim !== null && !encerrada && !aberta;
  useEffect(() => {
    if (!barra) return;
    document.body.style.paddingTop = '64px';
    return () => { document.body.style.paddingTop = ''; };
  }, [barra]);

  if (fim === null) return null;
  return (
    <>
      {barra && (
        <div className="fixed top-0 inset-x-0 z-50 h-16 px-4 md:px-6 flex items-center justify-center gap-3 md:gap-6 bg-[#06281c] border-b border-brand-emerald/40">
          <p className="text-[13px] md:text-sm text-white leading-tight"><strong>{TESTE_OFERTA.percentOff}% por {TESTE_OFERTA.meses} meses</strong> <span className="text-brand-mint/90 block sm:inline">termina em <span className="tabular-nums font-bold">{relogio(resta!)}</span></span></p>
          <button onClick={() => setAberta(true)} className="shrink-0 px-5 py-2.5 rounded-full bg-brand-emerald text-black text-sm font-bold hover:brightness-110">Ver condição</button>
        </div>
      )}

      {encerrada && !aberta && (
        <section className="relative z-10 max-w-5xl mx-auto px-5 md:px-6 -mt-14 pb-24">
          <div className="rounded-[24px] border border-white/10 bg-white/[0.03] p-6 md:p-8 flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-white">Quer continuar criando?</h2>
              <p className="text-sm text-gray-400">A condição de {TESTE_OFERTA.minutos} minutos terminou. Os planos seguem disponíveis no valor normal, a partir de {formatBRL(PLAN_PRICES.start.monthly)} por mês.</p>
            </div>
            <VerPlanos />
          </div>
        </section>
      )}

      {aberta && <Janela estado={estado} resta={resta!} encerrada={encerrada} aoFechar={() => setAberta(false)} aoEncerrar={() => setFim(0)} />}
    </>
  );
}

const VerPlanos = () => (
  <Link href="/#planos" className="shrink-0 inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-full bg-brand-emerald text-black text-sm font-bold hover:brightness-110">Ver os planos <ArrowRight className="w-4 h-4" /></Link>
);

function Janela({ estado, resta, encerrada, aoFechar, aoEncerrar }: { estado: TesteEstado; resta: number; encerrada: boolean; aoFechar: () => void; aoEncerrar: () => void }) {
  const { user } = useAuth();
  const [plano, setPlano] = useState<PlanId>('pro');
  const [conta, setConta] = useState(false);
  const [abrindo, setAbrindo] = useState(false);
  const [erro, setErro] = useState('');
  const caixa = useRef<HTMLDivElement>(null);

  // Trava a página atrás, prende o foco na janela e fecha com Esc.
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    caixa.current?.focus();
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') aoFechar();
      if (e.key !== 'Tab' || !caixa.current) return;
      const focos = [...caixa.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled])')];
      const [primeiro, ultimo] = [focos[0], focos[focos.length - 1]];
      if (e.shiftKey && (document.activeElement === primeiro || document.activeElement === caixa.current)) { e.preventDefault(); ultimo?.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primeiro?.focus(); }
    };
    document.addEventListener('keydown', tecla);
    return () => { document.body.style.overflow = ''; document.removeEventListener('keydown', tecla); antes?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { caixa.current?.scrollTo({ top: 0 }); }, [conta]);

  /** Abre o pagamento para a conta que já entrou. */
  const paga = async () => {
    setErro('');
    setAbrindo(true);
    try {
      const token = await auth.currentUser!.getIdToken();
      track('InitiateCheckout', { value: testeOfertaPreco(plano), currency: 'BRL', content_name: `${plano}_monthly_${TESTE_OFERTA.id}` });
      const r = await chama<{ url: string }>('checkout', { plano, marketing: marketingContext() }, { Authorization: `Bearer ${token}` });
      window.location.href = r.url;
    } catch (e) {
      setAbrindo(false);
      if (e instanceof ErroTeste && e.code === 'oferta_encerrada') { aoEncerrar(); return; }
      setErro(e instanceof ErroTeste ? e.message : 'Não foi possível abrir o pagamento. Tente de novo.');
      setConta(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end md:items-center justify-center md:p-6 bg-black/75 backdrop-blur-sm" onMouseDown={e => { if (e.target === e.currentTarget && !abrindo) aoFechar(); }}>
      <div ref={caixa} role="dialog" aria-modal="true" aria-labelledby="oferta-titulo" tabIndex={-1}
        className="relative w-full max-w-xl max-h-[94dvh] overflow-y-auto overscroll-contain rounded-t-[28px] md:rounded-[28px] border border-white/10 bg-[#0a100d] shadow-2xl outline-none p-5 md:p-8 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <button onClick={aoFechar} disabled={abrindo} aria-label="Fechar" className="absolute z-10 top-3 right-3 w-11 h-11 rounded-full bg-black/60 text-white hover:bg-black/80 flex items-center justify-center"><X className="w-5 h-5" /></button>

        {encerrada ? (
          <div className="py-10 text-center space-y-5">
            <h2 id="oferta-titulo" className="text-2xl font-extrabold text-white tracking-tight">Os {TESTE_OFERTA.minutos} minutos terminaram</h2>
            <p className="text-gray-400 leading-relaxed">A condição de {TESTE_OFERTA.percentOff}% foi encerrada. A sua imagem continua disponível, e você pode assinar no valor normal quando quiser.</p>
            <VerPlanos />
          </div>
        ) : (
          <>
            {conta ? (
              <>
                <p className="inline-flex items-center gap-2 pr-3 text-sm text-brand-mint font-semibold" role="timer"><Clock className="w-4 h-4" /> Termina em <span className="tabular-nums text-base font-bold text-white">{relogio(resta)}</span></p>
                <Conta estado={estado} plano={plano} abrindo={abrindo} aoVoltar={() => setConta(false)} aoEntrar={paga} />
              </>
            ) : (
              <div className="space-y-5">
                <div className="relative -mx-5 -mt-5 md:-mx-8 md:-mt-8 px-5 md:px-8 pt-20 md:pt-14 pb-1 overflow-hidden">
                  <Parede className="bottom-1/3" />
                  <div aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,rgba(10,16,13,0.25)_0%,rgba(10,16,13,0.8)_42%,#0a100d_68%)]" />
                  <div className="relative space-y-3">
                    <p className="w-fit inline-flex items-center gap-2 px-4 py-2 rounded-full bg-brand-neon text-[#03140d] text-sm font-semibold" role="timer"><Clock className="w-4 h-4" /> Termina em <span className="tabular-nums text-lg leading-none font-bold">{relogio(resta)}</span></p>
                    <h2 id="oferta-titulo"><Titulo como="span" script={`por ${TESTE_OFERTA.meses} meses`} className="block text-[3.4rem] md:text-6xl">{TESTE_OFERTA.percentOff}% de desconto</Titulo></h2>
                  <p className="text-[15px] text-gray-400 leading-relaxed">Condição para quem terminou o teste. Tenha imagem, vídeo, áudio, roteiro e prompts no mesmo lugar.</p>
                  </div>
                </div>

                <div role="radiogroup" aria-label="Escolha o plano" className="space-y-2.5">
                  {TESTE_OFERTA.plans.map(p => (
                    <button key={p} type="button" role="radio" aria-checked={plano === p} onClick={() => setPlano(p)}
                      className={cn('w-full text-left rounded-2xl border px-4 py-3.5 flex items-center gap-3 transition-colors', plano === p ? 'border-brand-emerald bg-brand-emerald/10' : 'border-white/10 bg-white/[0.03] hover:border-white/25')}>
                      <span className={cn('w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0', plano === p ? 'border-brand-emerald bg-brand-emerald text-black' : 'border-white/25')}>{plano === p && <Check className="w-3 h-3" strokeWidth={4} />}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-base font-bold text-white">{PLAN_CONFIGS[p].label}</span>
                        <span className="block text-xs text-gray-400">{PLAN_CONFIGS[p].credits.toLocaleString('pt-BR')} créditos por mês</span>
                      </span>
                      <span className="text-right shrink-0">
                        <span className="block text-xs text-gray-500 line-through">{formatBRL(PLAN_PRICES[p].monthly)}</span>
                        <span className="block text-lg font-extrabold text-white leading-tight">{formatBRL(testeOfertaPreco(p))}<span className="text-xs font-semibold text-gray-400">/mês</span></span>
                      </span>
                    </button>
                  ))}
                </div>

                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
                  {PLAN_CARDS.find(c => c.id === plano)!.features.slice(1).map(f => (
                    <li key={f} className="flex items-start gap-2 text-[13px] text-gray-300"><Check className="w-4 h-4 text-brand-emerald shrink-0 mt-px" /> {f}</li>
                  ))}
                </ul>

                {erro && <Erro>{erro}</Erro>}
                <button onClick={() => (user ? paga() : setConta(true))} disabled={abrindo} className="w-full h-14 rounded-full bg-gradient-to-b from-brand-mint to-brand-neon text-[#03140d] font-bold flex items-center justify-center gap-2 hover:brightness-110 transition disabled:opacity-60">
                  {abrindo ? <><Loader2 className="w-5 h-5 animate-spin" /> Abrindo o pagamento...</> : <>Assinar por {formatBRL(testeOfertaPreco(plano))}/mês <ArrowRight className="w-5 h-5" /></>}
                </button>
                {user && <p className="text-xs text-gray-500 text-center">Você está na conta {user.email}.</p>}
                <p className="text-xs text-gray-400 leading-relaxed text-center text-balance">
                  São {TESTE_OFERTA.meses} cobranças de {formatBRL(testeOfertaPreco(plano))}. A partir de {dataDaMudanca(new Date())}, {formatBRL(PLAN_PRICES[plano].monthly)} por mês. Só no cartão. Cancele quando quiser na área de planos.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const Erro = ({ children }: { children: React.ReactNode }) => (
  <div role="alert" className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 flex items-start gap-2 text-red-300 text-sm"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{children}</span></div>
);

/** Conta e senha, com nome e e-mail do formulário já preenchidos. O perfil é criado pelo servidor ao abrir o pagamento. */
function Conta({ estado, plano, abrindo, aoVoltar, aoEntrar }: { estado: TesteEstado; plano: PlanId; abrindo: boolean; aoVoltar: () => void; aoEntrar: () => Promise<void> }) {
  const [nova, setNova] = useState(true);
  const [email, setEmail] = useState(estado.email || '');
  const [senha, setSenha] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const ocupado = enviando || abrindo;

  const troca = (n: boolean) => { setNova(n); setErro(''); setAviso(''); setSenha(''); };

  const envia = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro('');
    setAviso('');
    if (!email.trim() || !senha) { setErro('Preencha o e-mail e a senha.'); return; }
    setEnviando(true);
    try {
      if (nova) {
        const problema = await describePasswordProblem(senha);
        if (problema) { setErro(problema); return; }
        const c = await createUserWithEmailAndPassword(auth, email.trim(), senha);
        await updateProfile(c.user, { displayName: estado.nome || '' }).catch(() => {});
        track('CompleteRegistration', { content_name: 'teste-gratis' });
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), senha);
      }
      await aoEntrar();
    } catch (err: any) {
      const codigo = err?.code as string;
      if (codigo === 'auth/email-already-in-use') { troca(false); setAviso('Este e-mail já tem conta. Digite a sua senha para continuar com a mesma condição.'); }
      else if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(codigo)) setErro('E-mail ou senha não conferem.');
      else if (['auth/password-does-not-meet-requirements', 'auth/weak-password'].includes(codigo)) setErro(PASSWORD_HINT);
      else setErro(AUTH_ERRORS[codigo] || 'Não foi possível continuar agora. Tente de novo em instantes.');
    } finally {
      setEnviando(false);
    }
  };

  const redefine = async () => {
    setErro('');
    if (!email.trim()) { setErro('Digite o seu e-mail para receber o link.'); return; }
    await sendPasswordResetEmail(auth, email.trim()).catch(() => {});
    setAviso('Se esse e-mail tiver conta, o link para criar uma nova senha chega em instantes. Confira também o spam.');
  };

  return (
    <form onSubmit={envia} noValidate className="mt-3 space-y-4">
      <div className="space-y-2">
        <h2 id="oferta-titulo" className="text-2xl font-extrabold text-white tracking-tight">{nova ? 'Crie a sua senha' : 'Entre na sua conta'}</h2>
        <p className="text-sm text-gray-400">Plano {PLAN_CONFIGS[plano].label}, {formatBRL(testeOfertaPreco(plano))} por mês nos {TESTE_OFERTA.meses} primeiros meses. {nova ? 'Com a conta, a sua imagem já fica no histórico.' : ''}</p>
      </div>
      {aviso && <p role="status" className="p-3 rounded-xl bg-brand-emerald/10 border border-brand-emerald/25 text-sm text-brand-mint">{aviso}</p>}
      <label className="block space-y-1.5"><span className="text-sm font-semibold text-gray-200">E-mail</span>
        <input type="email" inputMode="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} className="w-full glass-input h-12 text-base md:text-sm" /></label>
      <label className="block space-y-1.5"><span className="text-sm font-semibold text-gray-200">{nova ? 'Nova senha' : 'Senha'}</span>
        <input type="password" autoComplete={nova ? 'new-password' : 'current-password'} value={senha} onChange={e => setSenha(e.target.value)} className="w-full glass-input h-12 text-base md:text-sm" />
        {nova && <span className="block text-xs text-gray-500 leading-relaxed">{PASSWORD_HINT}</span>}</label>
      {!nova && <button type="button" onClick={redefine} className="text-sm text-gray-400 hover:text-white underline underline-offset-4">Esqueci a senha</button>}
      {erro && <Erro>{erro}</Erro>}
      <button type="submit" disabled={ocupado} className="w-full h-14 rounded-full bg-gradient-to-b from-brand-mint to-brand-neon text-[#03140d] font-bold flex items-center justify-center gap-2 hover:brightness-110 transition disabled:opacity-60">
        {ocupado ? <><Loader2 className="w-5 h-5 animate-spin" /> Abrindo o pagamento...</> : <><Lock className="w-4 h-4" /> Ir para o pagamento</>}
      </button>
      <p className="text-xs text-gray-500 text-center text-balance">Abra o pagamento antes de o tempo acabar. Depois de aberto, você tem 30 minutos para concluir na página segura da Stripe.</p>
      <div className="flex items-center justify-between gap-4 pt-1 text-sm">
        <button type="button" onClick={aoVoltar} disabled={ocupado} className="inline-flex items-center gap-1.5 py-2 text-gray-400 hover:text-white"><ArrowLeft className="w-4 h-4" /> Trocar de plano</button>
        <button type="button" onClick={() => troca(!nova)} disabled={ocupado} className="py-2 text-brand-mint hover:underline">{nova ? 'Já tenho conta' : 'Criar uma conta'}</button>
      </div>
    </form>
  );
}
