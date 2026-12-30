'use client';

import React, { useState, useSyncExternalStore } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TESTE_DIAS_ARQUIVO, TESTE_MODELO, TesteEstado } from '@/lib/teste';
import { Titulo } from './Visual';
import { marca } from './cliente';

/** Instagram e Facebook abrem os links num navegador próprio, que costuma bloquear downloads. */
const dentroDeApp = () => /Instagram|FBAN|FBAV/i.test(navigator.userAgent);

export function Resultado({ estado, aoMostrar }: { estado: TesteEstado; aoMostrar: () => void }) {
  const [copiado, setCopiado] = useState(false);
  const noApp = useSyncExternalStore(() => () => {}, dentroDeApp, () => false);
  const formato = estado.formato || '9:16';

  const copia = async () => {
    try {
      await navigator.clipboard.writeText(estado.prompt || '');
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch { /* sem permissão: o texto continua selecionável na tela */ }
  };

  return (
    <main className="relative z-10 max-w-5xl mx-auto px-5 md:px-6 pt-28 md:pt-32 pb-28 space-y-8">
      <div className="text-center space-y-5 md:space-y-7">
        {estado.imagemUrl ? <Titulo como="h1" script="está pronta" className="md:text-8xl">Sua imagem</Titulo> : <Titulo como="h1" className="md:text-6xl">O seu teste foi concluído</Titulo>}
        <p className="text-gray-400 text-balance">{estado.imagemUrl ? `Ela é sua. Baixe agora: fica guardada por ${TESTE_DIAS_ARQUIVO} dias.` : `A imagem ficou guardada por ${TESTE_DIAS_ARQUIVO} dias e já foi apagada. O prompt continua aqui.`}</p>
      </div>

      <div className={cn('grid grid-cols-1 gap-6 items-start', formato === '16:9' ? 'max-w-3xl mx-auto' : 'md:grid-cols-2')}>
        {estado.imagemUrl && (
          <div className={cn('space-y-4 w-full mx-auto', formato === '9:16' && 'max-w-[400px]')}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={estado.imagemUrl} alt="A imagem criada no seu teste" onLoad={aoMostrar} onError={aoMostrar} style={{ aspectRatio: formato.replace(':', '/') }} className="w-full object-cover bg-white/[0.04] rounded-[24px] border border-white/10 shadow-[0_30px_80px_-20px_rgba(16,185,129,0.35)]" />
            <a href="/api/teste/baixar" onClick={() => marca('ImagemBaixada')}
              className="w-full h-14 rounded-full bg-gradient-to-b from-brand-mint to-brand-neon text-[#03140d] font-bold flex items-center justify-center gap-2 hover:brightness-110 transition">
              <Download className="w-5 h-5" /> Baixar a imagem
            </a>
            {noApp && <p className="text-xs text-gray-400 text-center">Se o download não começar, toque e segure a imagem para salvar.</p>}
          </div>
        )}

        <section className="rounded-[24px] border border-white/10 bg-white/[0.03] p-5 md:p-7 space-y-5 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-white">O prompt que criou a imagem</h2>
            <button onClick={copia} className="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-full border border-white/15 bg-white/5 text-sm font-semibold text-white hover:border-brand-emerald/60">
              {copiado ? <><Check className="w-4 h-4 text-brand-mint" /> Copiado</> : <><Copy className="w-4 h-4" /> Copiar</>}
            </button>
          </div>
          {estado.descricao && <p className="text-sm text-gray-400"><span className="text-gray-500">Você escreveu:</span> {estado.descricao}</p>}
          <p className="text-sm text-gray-300 leading-relaxed whitespace-pre-wrap break-words max-h-80 overflow-y-auto rounded-2xl bg-black/40 border border-white/[0.06] p-4">{estado.prompt}</p>
          <p className="text-sm text-gray-400"><span className="font-semibold text-gray-200">Por que em inglês?</span> É o idioma em que as IAs de imagem costumam seguir melhor os detalhes. Você escreve em português e a Creator Lab faz essa parte.</p>
          {!!estado.decisoes?.length && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-gray-200">O que a IA decidiu por você</h3>
              <ul className="space-y-1.5">
                {estado.decisoes.map(d => <li key={d} className="flex items-start gap-2 text-sm text-gray-400"><Check className="w-4 h-4 text-brand-emerald shrink-0 mt-0.5" /> <span className="min-w-0 break-words">{d}</span></li>)}
              </ul>
            </div>
          )}
          <p className="text-xs text-gray-500">Imagem gerada no {TESTE_MODELO.nome}, em {TESTE_MODELO.resolucao}.</p>
        </section>
      </div>
    </main>
  );
}
