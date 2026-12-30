'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ImagePlus, Sparkles } from 'lucide-react';
import { FEEDBACK_PRINTS } from '@/components/landing/FeedbackMarquee';
import { cn } from '@/lib/utils';
import { TESTE_DESCRICAO_MAX, TESTE_MODELO } from '@/lib/teste';
import { AntesDepois } from './AntesDepois';
import { Conta } from './Conta';
import { Cadastro } from './Formulario';
import { Exemplo, Fita, Parede, Titulo, imagem } from './Visual';
import css from './pagina.module.css';

export interface Rascunho { modo: 'ideia' | 'desenho'; descricao: string }

const FITA_1: Exemplo[] = ['heroi', 'capivara', 'feirante', 'torcida', 'personagem', 'helicoptero', 'monitor', 'familia'];
const FITA_2: Exemplo[] = ['retrato', 'jogo', 'fogo', 'moradora', 'ar', 'lente', 'mergulho'];

const IDEIAS = [
  'um feirante na banca de frutas',
  'uma capivara 3D fazendo joia',
  'um salto de paraquedas no pôr do sol',
  'meu produto num fundo verde',
];

// Prints de quem acompanha as aulas do Luisera, em colunas (posição em FEEDBACK_PRINTS). Falam das aulas e do
// trabalho dele, não do app: o título da seção precisa continuar dizendo isso.
const PRINTS = [[18, 4], [7, 12], [11, 10], [5], [16, 15], [0, 8]];

const TROCADAS = ['Chat para o roteiro', 'Site de imagem', 'Site de vídeo', 'Gerador de voz', 'Planilha de orçamento'];

/** Página de chegada dos anúncios. A ideia vem primeiro; o cadastro abre por cima e a leva para a ferramenta. */
export function Entrada({ aoLiberar, aoMudarRascunho }: { aoLiberar: () => Promise<boolean>; aoMudarRascunho: (r: Rascunho) => void }) {
  const [rascunho, setRascunho] = useState<Rascunho>({ modo: 'ideia', descricao: '' });
  const [aberto, setAberto] = useState(false);
  const [convite, setConvite] = useState(false); // botão fixo do celular
  const pagina = useRef<HTMLElement>(null);

  const abre = (modo: Rascunho['modo'] = rascunho.modo) => {
    const r = { ...rascunho, modo };
    setRascunho(r);
    aoMudarRascunho(r);
    setAberto(true);
  };

  useEffect(() => {
    // O botão fixo só aparece onde não há outro botão de criar à vista.
    const visiveis = new Set<Element>();
    const io = new IntersectionObserver(es => {
      es.forEach(e => (e.isIntersecting ? visiveis.add(e.target) : visiveis.delete(e.target)));
      setConvite(visiveis.size === 0);
    });
    pagina.current!.querySelectorAll('[data-criar]').forEach(e => io.observe(e));
    return () => io.disconnect();
  }, []);

  return (
    <>
      <main ref={pagina} className="relative z-10">
        {/* Abertura */}
        <section className="relative min-h-[100svh] flex items-end md:items-center overflow-hidden bg-[#050505]">
          <Parede prioridade className="bottom-[26%] md:bottom-0 md:left-[34%]" colunas="grid-cols-3 md:grid-cols-5" />
          <div aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,rgba(5,5,5,0.92)_0%,rgba(5,5,5,0)_20%,rgba(5,5,5,0)_30%,rgba(5,5,5,0.92)_52%,#050505_64%)] md:bg-[linear-gradient(90deg,#050505_30%,rgba(5,5,5,0.8)_42%,rgba(5,5,5,0)_62%)]" />
          <div className="relative w-full max-w-7xl mx-auto px-5 md:px-10 pb-7 md:pt-32 md:pb-16">
            <div className={cn('max-w-[640px] space-y-5 md:space-y-7', css.entra)}>
              <Titulo como="h1" script="em minutos" className="text-[3.6rem] md:text-[6.4rem] xl:text-[7.4rem] leading-[1.02]!">Sua ideia vira imagem</Titulo>
              <p className="text-[17px] md:text-xl text-gray-200 leading-snug max-w-lg">Escreva uma frase ou envie um rascunho. A IA cuida do prompt, da câmera e da luz. Você baixa a imagem pronta.</p>
              <ul className="flex flex-wrap gap-2">
                {['Teste grátis', 'Sem cartão'].map(t => (
                  <li key={t} className="inline-flex items-center gap-1.5 pl-1.5 pr-3 py-1.5 rounded-full bg-brand-neon text-[#03140d] text-[13px] md:text-sm font-bold leading-none">
                    <span className="w-4 h-4 rounded-full bg-[#03140d] text-brand-neon flex items-center justify-center"><Check className="w-2.5 h-2.5" strokeWidth={4} /></span>{t}
                  </li>
                ))}
              </ul>
              <CampoIdeia valor={rascunho.descricao} aoMudar={descricao => setRascunho(r => ({ ...r, descricao }))} aoEnviar={() => abre('ideia')} />
              <div>
                <button type="button" onClick={() => abre('desenho')} className="inline-flex items-center gap-2 py-2 text-[15px] font-semibold text-brand-mint hover:text-white"><ImagePlus className="w-5 h-5" /> Tenho um desenho ou foto</button>
              </div>
            </div>
          </div>
        </section>

        {/* Resultados passando */}
        <section className="py-14 md:py-24 space-y-8 md:space-y-12">
          <div className={cn('max-w-7xl mx-auto px-5 md:px-10', css.surge)}><Titulo script="dá para criar">Olha o que</Titulo></div>
          <div className="space-y-3 md:space-y-4">
            <Fita itens={FITA_1} ciclo={62} tamanho="w-48 md:w-72" />
            <Fita itens={FITA_2} ciclo={70} tamanho="w-36 md:w-56" volta />
          </div>
          <p className="max-w-7xl mx-auto px-5 md:px-10 text-sm text-gray-400">Imagens e cenas feitas com IA. O teste grátis gera uma imagem; os vídeos fazem parte dos planos.</p>
        </section>

        {/* Antes e depois */}
        <section className="max-w-7xl mx-auto px-5 md:px-10 pb-16 md:pb-28 space-y-8 md:space-y-12">
          <div className={css.surge}><Titulo script="e veja a mágica">Arraste</Titulo></div>
          <AntesDepois />
        </section>

        {/* Da frase à imagem */}
        <section className="max-w-7xl mx-auto px-5 md:px-10 pb-16 md:pb-28">
          <div className={cn('relative rounded-[32px] overflow-hidden min-h-[760px] md:min-h-[600px] bg-[#050505] flex items-end', css.surge)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imagem('feirante-g')} alt="Feirante de chapéu de palha sentado em frente à banca de frutas" loading="lazy" className="absolute inset-x-0 top-0 w-full h-[62%] md:h-full object-cover object-[50%_0%]" />
            <div aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,rgba(5,5,5,0)_30%,#050505_62%)] md:bg-[linear-gradient(180deg,rgba(5,5,5,0)_28%,rgba(5,5,5,0.94)_74%)]" />
            <div className="relative w-full p-5 md:p-10 grid md:grid-cols-[1fr_1.25fr] gap-5 md:gap-12 items-end">
              <Titulo script="sai cena de filme" className="md:text-6xl">Entra frase simples,</Titulo>
              <div className="space-y-3">
                <p className="w-fit max-w-full rounded-2xl rounded-bl-md bg-white text-[#03140d] px-4 py-3 font-semibold">um feirante na banca de frutas</p>
                <p className="rounded-2xl rounded-br-md bg-[#03140d]/90 border border-brand-neon/40 px-4 py-3 text-[15px] leading-relaxed text-brand-mint">Retrato na altura dos olhos, lente 50mm em f/2.8. Luz suave da manhã filtrada pelo toldo listrado, pele com textura real, frutas maduras em primeiro plano e feira desfocada ao fundo.</p>
              </div>
            </div>
          </div>
        </section>

        <Conta aoComecar={() => abre()} />

        {/* Dinheiro */}
        <section className="max-w-7xl mx-auto px-5 md:px-10 py-16 md:py-28 space-y-8 md:space-y-12">
          <div className={css.surge}><Titulo script="mais trabalho pago">Menos hora gasta,</Titulo></div>
          <div className="grid md:grid-cols-6 gap-4 md:gap-5">
            <Ganho className="md:col-span-4 min-h-[460px]" titulo="Venda a ideia antes de gravar" texto="Mostre a cena pronta ao cliente antes de gastar com equipe, locação e equipamento." fundo="ar-g" posicao="object-[50%_50%]">
              <div className="absolute top-4 left-4 md:top-6 md:left-6 w-36 md:w-60">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imagem('projeto')} alt="Maquete 3D do mesmo parque aquático" loading="lazy" className="w-full rounded-xl border-4 border-white shadow-2xl -rotate-3" />
                <span className="mt-2 block text-sm font-semibold text-white [text-shadow:0_1px_8px_#000]">O projeto que virou cena</span>
              </div>
            </Ganho>
            <Ganho className="md:col-span-2 min-h-[460px]" titulo="Cobre por entregas maiores" texto="Mascote, campanha, capa e cena entram no mesmo orçamento." fundo="capivara-g" posicao="object-[50%_20%]" />
            <div className={cn('md:col-span-6 rounded-3xl bg-white text-[#03140d] p-6 md:p-10 grid md:grid-cols-2 gap-7 items-center', css.surge)}>
              <div>
                <h3 className={cn(css.bloco, 'text-4xl md:text-5xl')}>Pare de pagar por cinco ferramentas</h3>
                <p className="mt-3 text-lg leading-snug text-[#03140d]/75">Roteiro, imagem, vídeo, voz e orçamento num lugar só, com um único saldo de créditos.</p>
              </div>
              <ul className="flex flex-wrap gap-2.5">
                {TROCADAS.map((t, i) => <li key={t} className="px-4 py-2.5 rounded-full bg-[#03140d]/[0.07] font-semibold line-through decoration-2 decoration-red-500 text-[#03140d]/60" style={{ rotate: `${(i % 3) - 1}deg` }}>{t}</li>)}
                <li className="px-5 py-2.5 rounded-full bg-brand-neon font-bold">1 Creator Lab</li>
              </ul>
            </div>
          </div>
        </section>

        {/* Quem usa */}
        <section className="py-16 md:py-24 space-y-8 md:space-y-12 bg-[#0c2a1f] overflow-hidden">
          <div className={cn('max-w-7xl mx-auto px-5 md:px-10', css.surge)}><Titulo script="aprova">Quem aprende com o Luisera</Titulo></div>
          <div className={cn('flex w-max items-start', css.fita)} style={{ '--ciclo': '55s' } as React.CSSProperties}>
            {[...PRINTS, ...PRINTS].map((coluna, i) => (
              <div key={i} aria-hidden={i >= PRINTS.length} className="w-[280px] md:w-[360px] shrink-0 mr-4 md:mr-5 space-y-4 md:space-y-5">
                {coluna.map(n => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={n} src={FEEDBACK_PRINTS[n]} alt="Mensagem recebida de quem acompanha as aulas do Luisera" loading="lazy" className="w-full rounded-2xl shadow-xl" />
                ))}
              </div>
            ))}
          </div>
        </section>

        {/* Fechamento */}
        <section className="relative overflow-hidden bg-[#050505]">
          <Parede />
          <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(5,5,5,0.9)_15%,rgba(5,5,5,0.25)_80%)]" />
          <div className="relative max-w-3xl mx-auto px-5 py-28 md:py-44 text-center space-y-8">
            <Titulo script="pode ser a sua" className="text-[3.4rem] md:text-8xl">A próxima imagem</Titulo>
            <button data-criar onClick={() => abre()} className="inline-flex h-16 px-9 items-center gap-2 rounded-full bg-brand-neon text-[#03140d] text-lg font-bold hover:brightness-110 transition"><Sparkles className="w-5 h-5" /> Criar minha imagem grátis</button>
            <p className="text-gray-300">Uma imagem por pessoa, no {TESTE_MODELO.nome}, em {TESTE_MODELO.resolucao} e sem marca d&apos;água.</p>
          </div>
        </section>
      </main>

      {/* No celular, o convite acompanha a leitura. */}
      {convite && !aberto && (
        <div className={cn('md:hidden fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]', css.entra)}>
          <button onClick={() => abre()} className="w-full h-14 rounded-full bg-brand-neon text-[#03140d] font-bold flex items-center justify-center gap-2 border-4 border-[#03140d] shadow-[0_10px_40px_rgba(0,0,0,0.6)]">Criar minha imagem grátis <ArrowRight className="w-5 h-5" /></button>
        </div>
      )}

      {aberto && <Cadastro rascunho={rascunho} aoLiberar={aoLiberar} aoFechar={() => setAberto(false)} />}
    </>
  );
}

function Ganho({ titulo, texto, fundo, posicao, className, children }: { titulo: string; texto: string; fundo: string; posicao: string; className?: string; children?: React.ReactNode }) {
  return (
    <article className={cn('relative rounded-3xl overflow-hidden flex items-end', className, css.surge)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imagem(fundo)} alt="" loading="lazy" className={cn('absolute inset-0 w-full h-full object-cover', posicao)} />
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,rgba(5,5,5,0)_40%,rgba(5,5,5,0.92)_88%)]" />
      {children}
      <div className="relative p-5 md:p-8">
        <h3 className={cn(css.bloco, 'text-4xl md:text-5xl text-white')}>{titulo}</h3>
        <p className="mt-2 text-[17px] leading-snug text-gray-200 max-w-md">{texto}</p>
      </div>
    </article>
  );
}

/** O campo da ideia, com exemplos se escrevendo sozinhos enquanto está vazio. */
function CampoIdeia({ valor, aoMudar, aoEnviar }: { valor: string; aoMudar: (v: string) => void; aoEnviar: () => void }) {
  const [exemplo, setExemplo] = useState(IDEIAS[0]);

  useEffect(() => {
    if (valor || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let i = 0, n = IDEIAS[0].length, apagando = true;
    let t: ReturnType<typeof setTimeout>;
    const passo = () => {
      n += apagando ? -1 : 1;
      if (n <= 0) { apagando = false; i = (i + 1) % IDEIAS.length; n = 1; }
      setExemplo(IDEIAS[i].slice(0, n));
      const cheio = !apagando && n >= IDEIAS[i].length;
      if (cheio) apagando = true;
      t = setTimeout(passo, cheio ? 2400 : apagando ? 18 : 48);
    };
    t = setTimeout(passo, 2400);
    return () => clearTimeout(t);
  }, [valor]);

  return (
    <form data-criar onSubmit={e => { e.preventDefault(); aoEnviar(); }} className="rounded-[26px] md:rounded-full bg-white p-2 flex flex-col md:flex-row md:items-center gap-2 shadow-[0_20px_70px_-10px_rgba(52,211,153,0.55)]">
      <input type="text" aria-label="Escreva a sua ideia" value={valor} onChange={e => aoMudar(e.target.value)} maxLength={TESTE_DESCRICAO_MAX} placeholder={exemplo} autoComplete="off" enterKeyHint="go"
        className="shrink-0 md:shrink md:flex-1 min-w-0 h-14 px-4 md:pl-6 rounded-full bg-transparent text-[#03140d] text-[17px] placeholder:text-[#03140d]/50 outline-none focus-visible:ring-2 ring-brand-emerald" />
      <button type="submit" className="h-14 px-7 rounded-full bg-[#03140d] text-white font-bold flex items-center justify-center gap-2 hover:bg-brand-jade transition-colors"><Sparkles className="w-5 h-5 text-brand-neon" /> Criar grátis</button>
    </form>
  );
}
