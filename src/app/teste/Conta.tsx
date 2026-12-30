'use client';

import React, { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Titulo } from './Visual';
import css from './pagina.module.css';

/** Quanto a conta reserva por imagem na Creator Lab. Folgado de propósito: escrever a ideia, esperar e baixar. */
const MINUTOS_AQUI = 15;
const SEMANAS_MES = 52 / 12;

const tempo = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`);

/** A pessoa põe os próprios números: a página não promete um ganho, mostra a conta. */
export function Conta({ aoComecar }: { aoComecar: () => void }) {
  const [semana, setSemana] = useState(4);
  const [minutos, setMinutos] = useState(120);
  const [hora, setHora] = useState(50);
  const horas = Math.round((semana * SEMANAS_MES * (minutos - MINUTOS_AQUI)) / 60);

  return (
    <section className="relative bg-brand-neon text-[#03140d] py-16 md:py-28">
      <div className="max-w-6xl mx-auto px-5 md:px-6 grid lg:grid-cols-[1fr_1.05fr] gap-10 lg:gap-20 items-center">
        <div className="space-y-8">
          <Titulo script="no fim do mês?" className="text-[#03140d]" classeScript="text-[#03140d]">Quanto tempo sobra</Titulo>
          <div className="space-y-4">
            <Regua rotulo="Imagens que você faz por semana" valor={String(semana)} min={1} max={20} passo={1} v={semana} muda={setSemana} />
            <Regua rotulo="Tempo gasto em cada uma hoje" valor={tempo(minutos)} min={30} max={300} passo={15} v={minutos} muda={setMinutos} />
            <Regua rotulo="Quanto vale a sua hora" valor={`R$ ${hora}`} min={20} max={250} passo={5} v={hora} muda={setHora} />
          </div>
        </div>

        <div className="rounded-[32px] bg-[#03140d] text-white p-6 md:p-10 space-y-7" aria-live="polite">
          <div>
            <p className={cn(css.bloco, 'text-[5.5rem] md:text-[9rem] leading-[0.95]! text-brand-neon tabular-nums normal-case!')}>{horas}h</p>
            <p className="text-lg md:text-xl font-semibold">de volta para você, todo mês</p>
          </div>
          <div className="pt-7 border-t border-white/15">
            <p className={cn(css.bloco, 'text-5xl md:text-7xl tabular-nums')}>R$ {(horas * hora).toLocaleString('pt-BR')}</p>
            <p className="text-lg md:text-xl font-semibold mt-1">é o que essas horas valem em trabalho pago</p>
          </div>
          <button data-criar onClick={aoComecar} className="w-full h-14 rounded-full bg-brand-neon text-[#03140d] font-bold flex items-center justify-center gap-2 hover:brightness-110 transition">Testar com uma imagem grátis <ArrowRight className="w-5 h-5" /></button>
          <p className="text-sm text-gray-400 leading-relaxed">Estimativa com os números que você escolheu, reservando {MINUTOS_AQUI} minutos por imagem na Creator Lab. Não é promessa de ganho.</p>
        </div>
      </div>
    </section>
  );
}

function Regua({ rotulo, valor, min, max, passo, v, muda }: { rotulo: string; valor: string; min: number; max: number; passo: number; v: number; muda: (n: number) => void }) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-4 font-semibold"><span>{rotulo}</span><span className={cn(css.bloco, 'text-3xl shrink-0 tabular-nums')} style={{ textTransform: 'none' }}>{valor}</span></span>
      <input type="range" min={min} max={max} step={passo} value={v} aria-valuetext={valor} onChange={e => muda(Number(e.target.value))} className={css.regua} style={{ '--p': `${((v - min) / (max - min)) * 100}%` } as React.CSSProperties} />
    </label>
  );
}
