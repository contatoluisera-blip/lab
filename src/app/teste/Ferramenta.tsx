'use client';

import React, { useRef, useState } from 'react';
import { AlertCircle, Check, ImagePlus, Loader2, PenLine, RefreshCw, Sparkles, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { TESTE_DESCRICAO_MAX, TESTE_FORMATOS, TESTE_MODELO, TesteEstado, TesteFormato } from '@/lib/teste';
import type { Rascunho } from './Entrada';
import { Aceite } from './Formulario';
import { Exemplo, Fita, Parede, Titulo, imagem } from './Visual';
import { preparaImagem, promptParcial } from './cliente';

export interface Pedido {
  modo: 'ideia' | 'desenho';
  descricao: string;
  formato: TesteFormato;
  imagem?: string;
  direitos?: boolean;
}

const SUGESTOES: { exemplo: Exemplo; curto: string; ideia: string }[] = [
  { exemplo: 'feirante', curto: 'Retrato na feira', ideia: 'Um feirante de chapéu de palha sorrindo na banca de frutas, de manhã' },
  { exemplo: 'capivara', curto: 'Mascote 3D', ideia: 'Uma capivara 3D vestida de exploradora, piscando e fazendo joia' },
  { exemplo: 'mergulho', curto: 'Salto no pôr do sol', ideia: 'Uma pessoa saltando de paraquedas sobre um parque aquático, no pôr do sol' },
  { exemplo: 'familia', curto: 'Família no sofá', ideia: 'Uma família no sofá, à noite, rindo de um vídeo no celular' },
];
const ESPERA: Exemplo[] = ['heroi', 'capivara', 'torcida', 'personagem', 'helicoptero', 'fogo', 'monitor', 'familia'];

export const PROPORCAO: Record<TesteFormato, string> = { '9:16': 'aspect-[9/16]', '1:1': 'aspect-square', '16:9': 'aspect-video' };

interface Props {
  estado: TesteEstado;
  rascunho: Rascunho | null;
  /** Resposta da IA até agora; null quando nada está sendo escrito nesta tela. */
  escrita: string | null;
  erro: string;
  aoCriar: (p: Pedido) => void;
  aoTentarImagem: () => Promise<void>;
}

/** A ferramenta única do teste: a ideia vira prompt, e o prompt vira imagem, sem outro clique. */
export function Ferramenta({ estado, rascunho, escrita, erro, aoCriar, aoTentarImagem }: Props) {
  const criando = escrita !== null || !['criar', 'falha_prompt'].includes(estado.etapa);
  // O pedido fica aqui para não se perder se a escrita falhar e a pessoa precisar tentar de novo.
  const [pedido, setPedido] = useState<Pedido>({ modo: estado.modo || rascunho?.modo || 'ideia', descricao: estado.descricao || rascunho?.descricao || '', formato: estado.formato || '9:16' });
  if (criando) return <Andamento estado={estado} escrita={escrita} erro={erro} formato={escrita !== null ? pedido.formato : estado.formato || '9:16'} aoTentarImagem={aoTentarImagem} />;
  return <Criar estado={estado} erro={erro} pedido={pedido} muda={p => setPedido(a => ({ ...a, ...p }))} aoCriar={() => aoCriar(pedido)} />;
}

function Criar({ estado, erro, pedido, muda, aoCriar }: { estado: TesteEstado; erro: string; pedido: Pedido; muda: (p: Partial<Pedido>) => void; aoCriar: () => void }) {
  const arquivo = useRef<HTMLInputElement>(null);
  const [aviso, setAviso] = useState('');
  const [lendo, setLendo] = useState(false);
  const desenho = pedido.modo === 'desenho';
  const semTentativas = estado.etapa === 'falha_prompt' && estado.podeTentar === false;
  const mensagem = aviso || erro || (estado.etapa === 'falha_prompt' ? estado.erro : '');

  const escolhe = async (f?: File) => {
    if (!f) return;
    setAviso('');
    setLendo(true);
    try { muda({ imagem: await preparaImagem(f) }); } catch (e) { setAviso((e as Error).message); } finally { setLendo(false); }
  };

  const envia = (e: React.FormEvent) => {
    e.preventDefault();
    setAviso('');
    if (desenho && !pedido.imagem) { setAviso('Envie o seu desenho ou a sua foto.'); return; }
    if (pedido.descricao.trim().length < 8) { setAviso(desenho ? 'Conte em poucas palavras o que você quer fazer com a imagem.' : 'Conte sua ideia com um pouco mais de detalhe.'); return; }
    if (desenho && !pedido.direitos) { setAviso('Confirme que você pode usar essa imagem.'); return; }
    aoCriar();
  };

  return (
    <>
    <div aria-hidden className="hidden md:block fixed inset-0">
      <Parede />
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(5,5,5,0.55),#050505_30%,#050505_70%,rgba(5,5,5,0.55))]" />
    </div>
    <main className="relative z-10 max-w-2xl mx-auto px-5 md:px-6 pt-28 md:pt-32 pb-20 space-y-7">
      <div className="text-center space-y-5 md:space-y-7">
        <Titulo como="h1" script="vamos criar?" className="md:text-7xl">{estado.nome ? `${estado.nome.split(' ')[0]}, o que` : 'O que'}</Titulo>
        <p className="text-gray-400 text-balance">Seu teste está liberado. Ele vale uma imagem, então escolha uma ideia que você queira ver pronta.</p>
      </div>

      <form onSubmit={envia} className="rounded-[28px] border border-white/10 bg-gradient-to-b from-white/[0.06] to-white/[0.015] p-4 md:p-7 space-y-6">
        <div role="group" aria-label="Como você quer começar" className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-black/40 border border-white/[0.08]">
          {([['ideia', 'Tenho uma ideia', PenLine], ['desenho', 'Tenho desenho ou foto', ImagePlus]] as const).map(([id, label, Icon]) => (
            <button key={id} type="button" aria-pressed={pedido.modo === id} onClick={() => { muda({ modo: id }); setAviso(''); }}
              className={cn('flex items-center justify-center gap-2 px-2 py-3 rounded-xl text-[13px] md:text-sm font-semibold transition-colors', pedido.modo === id ? 'bg-brand-emerald/20 text-white' : 'text-gray-400 hover:text-white')}>
              <Icon className="w-4 h-4 shrink-0" /> {label}
            </button>
          ))}
        </div>

        {desenho && (
          <div>
            <input ref={arquivo} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden onChange={e => { escolhe(e.target.files?.[0]); e.target.value = ''; }} />
            {pedido.imagem ? (
              <div className="relative rounded-2xl border border-white/10 bg-black/40 overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={pedido.imagem} alt="A imagem que você enviou" className="w-full max-h-72 object-contain" />
                <button type="button" onClick={() => muda({ imagem: undefined })} aria-label="Trocar a imagem" className="absolute top-3 right-3 w-10 h-10 rounded-full bg-black/70 border border-white/20 text-white flex items-center justify-center hover:bg-black"><X className="w-4 h-4" /></button>
              </div>
            ) : (
              <button type="button" disabled={lendo} onClick={() => arquivo.current?.click()} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); escolhe(e.dataTransfer.files?.[0]); }}
                className="w-full rounded-2xl border border-dashed border-white/20 bg-black/30 px-5 py-9 flex flex-col items-center gap-2 text-center hover:border-brand-emerald/60 transition-colors">
                {lendo ? <Loader2 className="w-6 h-6 text-brand-mint animate-spin" /> : <Upload className="w-6 h-6 text-brand-mint" />}
                <span className="text-sm font-semibold text-white">Enviar desenho ou foto</span>
                <span className="text-xs text-gray-500">Vale rascunho no papel fotografado com o celular. JPG ou PNG.</span>
              </button>
            )}
          </div>
        )}

        <div className="space-y-2.5">
          <label htmlFor="descricao" className="block text-sm font-semibold text-gray-200">{desenho ? 'O que você quer que ela vire?' : 'Conte a sua ideia'}</label>
          <textarea id="descricao" value={pedido.descricao} onChange={e => muda({ descricao: e.target.value })} maxLength={TESTE_DESCRICAO_MAX} rows={4}
            placeholder={desenho ? 'Ex.: transforme meu desenho em uma cena realista, com luz de fim de tarde' : 'Ex.: uma confeiteira sorrindo na vitrine da padaria, ao amanhecer'}
            className="w-full glass-input text-base leading-relaxed resize-none" />
          {!desenho && !pedido.descricao && (
            <div className="space-y-2">
              <p className="text-sm text-gray-400">Sem ideia agora? Comece por uma destas:</p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                {SUGESTOES.map(s => (
                  <button key={s.exemplo} type="button" onClick={() => muda({ descricao: s.ideia })} className="group relative aspect-square rounded-2xl overflow-hidden text-left">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={imagem(s.exemplo)} alt="" className="absolute inset-0 w-full h-full object-cover object-[50%_25%] group-hover:scale-105 transition-transform duration-500" />
                    <span className="absolute inset-x-0 bottom-0 px-3 pb-2.5 pt-8 bg-gradient-to-t from-black/85 to-transparent text-[13px] font-semibold text-white leading-tight">{s.curto}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <fieldset>
          <legend className="text-sm font-semibold text-gray-200 mb-2">Formato</legend>
          <div className="grid grid-cols-3 gap-2">
            {TESTE_FORMATOS.map(f => (
              <button key={f.id} type="button" aria-pressed={pedido.formato === f.id} onClick={() => muda({ formato: f.id })}
                className={cn('rounded-2xl border px-2 py-3 flex flex-col items-center gap-2 transition-colors', pedido.formato === f.id ? 'border-brand-emerald bg-brand-emerald/15 text-white' : 'border-white/10 bg-white/[0.03] text-gray-400 hover:border-white/25')}>
                <span className="h-8 flex items-center"><span className={cn('block rounded-[4px] border-2 border-current', f.id === '9:16' ? 'w-[18px] h-8' : f.id === '1:1' ? 'w-7 h-7' : 'w-10 h-[22px]')} /></span>
                <span className="text-[13px] font-semibold">{f.label}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {desenho && <Aceite marcado={!!pedido.direitos} aoMudar={v => muda({ direitos: v })}>Esta imagem é minha ou tenho autorização para usar, inclusive de quem aparece nela.</Aceite>}

        {mensagem && (
          <div role="alert" className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 flex items-start gap-2 text-red-300 text-sm">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{mensagem}</span>
          </div>
        )}
        {semTentativas ? (
          <p className="text-sm text-gray-400 text-center">O teste falhou algumas vezes seguidas. Escreva para <a href="mailto:contato@luisera.com.br" className="text-brand-mint hover:underline">contato@luisera.com.br</a> e a gente resolve com você.</p>
        ) : (
          <Button type="submit" className="w-full h-14 rounded-full text-base font-bold text-black shadow-[0_0_25px_rgba(16,185,129,0.25)] hover:brightness-110">
            <span className="flex items-center justify-center gap-2"><Sparkles className="w-5 h-5" /> Criar minha imagem</span>
          </Button>
        )}
      </form>
    </main>
    </>
  );
}

type Situacao = 'feito' | 'agora' | 'depois';

function Andamento({ estado, escrita, erro, formato, aoTentarImagem }: { estado: TesteEstado; escrita: string | null; erro: string; formato: TesteFormato; aoTentarImagem: () => Promise<void> }) {
  const [tentando, setTentando] = useState(false);
  const parcial = escrita !== null ? promptParcial(escrita) : estado.prompt || '';
  const escrevendo = escrita !== null || estado.etapa === 'escrevendo';
  const falhou = !escrevendo && estado.etapa === 'falha_imagem';
  const passos: [string, Situacao][] = [
    ['Entendendo a sua ideia', !escrevendo || parcial ? 'feito' : 'agora'],
    ['Escrevendo o prompt', !escrevendo ? 'feito' : parcial ? 'agora' : 'depois'],
    [`Gerando a imagem no ${TESTE_MODELO.nome}`, escrevendo || falhou ? 'depois' : 'agora'],
  ];

  return (
    <main className="relative z-10 max-w-5xl mx-auto px-5 md:px-6 pt-28 md:pt-32 pb-20 space-y-8">
      <div className="text-center space-y-5 md:space-y-7">
        {falhou ? <Titulo como="h1" className="md:text-6xl">A imagem não ficou pronta</Titulo>
          : <Titulo como="h1" script={escrevendo ? 'o seu prompt' : 'a sua imagem'} className="md:text-7xl">{escrevendo ? 'A IA escreve' : 'Agora nasce'}</Titulo>}
        <p className="text-gray-400 text-balance">{falhou ? 'Foi uma falha técnica, e o seu prompt está guardado.' : 'Pode levar alguns minutos. Se precisar sair, volte por este mesmo aparelho: o seu teste continua daqui.'}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[1.2fr_1fr] gap-5 items-start">
        <section className="rounded-[28px] border border-white/10 bg-white/[0.03] p-5 md:p-7 space-y-5 min-w-0">
          <ul className="space-y-3" aria-live="polite">
            {passos.map(([texto, s]) => (
              <li key={texto} className={cn('flex items-center gap-3 text-sm', s === 'depois' ? 'text-gray-600' : s === 'agora' ? 'text-white font-semibold' : 'text-gray-400')}>
                <span className={cn('w-6 h-6 rounded-full flex items-center justify-center shrink-0', s === 'feito' ? 'bg-brand-emerald text-black' : 'border border-white/15')}>
                  {s === 'feito' ? <Check className="w-3.5 h-3.5" strokeWidth={3} /> : s === 'agora' ? <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-mint" /> : null}
                </span>
                {texto}
              </li>
            ))}
          </ul>
          <div className="rounded-2xl bg-black/40 border border-white/[0.06] p-4 h-64 md:h-80 overflow-y-auto flex flex-col-reverse">
            <p className={cn('text-sm leading-relaxed whitespace-pre-wrap break-words mb-auto', parcial ? 'text-gray-300' : 'text-gray-600')}>
              {parcial || 'O texto aparece aqui assim que a IA decidir câmera, luz e composição.'}
              {escrevendo && parcial && <span className="inline-block w-[7px] h-4 ml-0.5 align-text-bottom bg-brand-mint animate-pulse" />}
            </p>
          </div>
        </section>

        <div className={cn('relative w-full mx-auto rounded-[28px] border border-white/10 bg-white/[0.03] overflow-hidden flex flex-col items-center justify-center gap-4 p-6 text-center', PROPORCAO[formato], formato === '9:16' && 'max-w-[320px]')}>
          {!falhou && <Parede colunas="grid-cols-3 md:grid-cols-3" className={cn('blur-md scale-110 transition-opacity duration-1000 [&>div>div:nth-child(n+4)]:hidden', escrevendo ? 'opacity-25' : 'opacity-60')} />}
          {falhou ? (
            <>
              <AlertCircle className="w-7 h-7 text-red-300" />
              <p role="alert" className="text-sm text-gray-300">{erro || estado.erro}</p>
              {estado.podeTentar ? (
                <button onClick={async () => { setTentando(true); await aoTentarImagem(); setTentando(false); }} disabled={tentando} className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-brand-emerald text-black text-sm font-bold disabled:opacity-60">
                  <RefreshCw className={cn('w-4 h-4', tentando && 'animate-spin')} /> Tentar de novo
                </button>
              ) : <a href="mailto:contato@luisera.com.br" className="text-sm text-brand-mint hover:underline">Falar com a gente</a>}
            </>
          ) : (
            <>
              <p className="relative flex items-center gap-2 px-5 py-3 rounded-full bg-black/75 font-semibold text-white">{escrevendo ? <ImagePlus className="w-5 h-5 text-brand-neon" /> : <Loader2 className="w-5 h-5 text-brand-neon animate-spin" />}{escrevendo ? 'Sua imagem aparece aqui' : 'Gerando a sua imagem'}</p>
              {erro && <p className="relative text-xs text-amber-300">{erro} Vamos continuar tentando.</p>}
            </>
          )}
        </div>
      </div>

      {!falhou && (
        <section className="pt-6 space-y-4">
          <h2 className="text-center text-lg font-semibold text-white">Enquanto isso, veja o que mais dá para criar</h2>
          <Fita itens={ESPERA} tamanho="w-32 md:w-44" ciclo={50} video={false} />
        </section>
      )}
    </main>
  );
}
