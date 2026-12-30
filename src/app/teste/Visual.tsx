import React from 'react';
import { LoopVideo } from '@/components/landing/LoopVideo';
import { cn } from '@/lib/utils';
import css from './pagina.module.css';

// Peças visuais do teste. Todas as imagens foram feitas com IA; o que é gravação com IA por cima diz isso na legenda.
// Para trocar ou acrescentar um exemplo: arquivo 3:4 em /public/media/teste e uma linha nesta lista.

const M = '/media/teste/';

export const EXEMPLOS = {
  heroi: { titulo: 'Cena de ação', video: true },
  capivara: { titulo: 'Mascote de campanha' },
  feirante: { titulo: 'Retrato realista' },
  helicoptero: { titulo: 'Aventura sem dublê' },
  personagem: { titulo: 'Personagem 3D' },
  torcida: { titulo: 'Torcida criada com IA', video: true },
  monitor: { titulo: 'Loop infinito', video: true },
  familia: { titulo: 'Cena em família' },
  mergulho: { titulo: 'Salto sem paraquedista', video: true },
  retrato: { titulo: 'Você em outro cenário' },
  fogo: { titulo: 'Efeito de cinema' },
  jogo: { titulo: 'Estilo game', video: true },
  moradora: { titulo: 'Campanha institucional' },
  ar: { titulo: 'Plano aéreo sem drone', video: true },
  lente: { titulo: 'Ponto de vista impossível' },
} satisfies Record<string, { titulo: string; video?: boolean }>;
export type Exemplo = keyof typeof EXEMPLOS;

export const imagem = (e: string) => `${M}${e}.webp`;

/** Título em bloco. `script` é a parte manuscrita, na linha de baixo. */
export function Titulo({ children, script, como: Tag = 'h2', className, classeScript }: { children: React.ReactNode; script?: string; como?: 'h1' | 'h2' | 'span'; className?: string; classeScript?: string }) {
  return (
    <Tag className={cn(css.bloco, 'text-[2.75rem] md:text-7xl text-white text-balance', className)}>
      {children}
      {script && <> <span className={cn(css.script, 'block text-[1.35em] text-brand-neon -mt-[0.1em] -mb-[0.12em]', classeScript)}>{script}</span></>}
    </Tag>
  );
}

const COLUNAS: Exemplo[][] = [
  ['capivara', 'heroi', 'moradora', 'monitor'],
  ['feirante', 'personagem', 'mergulho', 'familia'],
  ['torcida', 'lente', 'fogo', 'helicoptero'],
  ['ar', 'capivara', 'familia', 'retrato'],
  ['personagem', 'jogo', 'feirante', 'monitor'],
];

/** Parede de imagens que não para de andar. Decorativa: quem usa leitor de tela não ouve a lista. */
export function Parede({ className, colunas = 'grid-cols-3 md:grid-cols-5', prioridade }: { className?: string; colunas?: string; prioridade?: boolean }) {
  return (
    <div aria-hidden className={cn('absolute inset-0 overflow-hidden pointer-events-none', className)}>
      <div className={cn('absolute -inset-x-[12%] -top-[12%] h-[130%] grid gap-2.5 md:gap-4 -rotate-6', colunas)}>
        {COLUNAS.map((c, i) => (
          <div key={i} className={cn('min-w-0', i > 2 && 'hidden md:block')}>
            <div className={i % 2 ? css.desce : css.sobe} style={{ '--ciclo': `${46 + i * 7}s` } as React.CSSProperties}>
              {[...c, ...c].map((e, j) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={j} src={imagem(e)} alt="" loading={prioridade ? 'eager' : 'lazy'} width={480} height={640} className="w-full aspect-[3/4] object-cover rounded-xl md:rounded-2xl mb-2.5 md:mb-4" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Uma linha de resultados passando de lado. */
export function Fita({ itens, volta, ciclo = 60, tamanho = 'w-40 md:w-60', legenda = true, video = true }: { itens: Exemplo[]; volta?: boolean; ciclo?: number; tamanho?: string; legenda?: boolean; video?: boolean }) {
  return (
    <div className="overflow-hidden">
      <div className={cn('flex w-max', volta ? css.fitaVolta : css.fita)} style={{ '--ciclo': `${ciclo}s` } as React.CSSProperties}>
        {[...itens, ...itens].map((e, i) => {
          const x: { titulo: string; video?: boolean } = EXEMPLOS[e];
          return (
            <figure key={i} aria-hidden={i >= itens.length} className={cn('relative shrink-0 mr-3 md:mr-4 aspect-[3/4] rounded-2xl overflow-hidden bg-white/5', tamanho)}>
              {x.video && video
                ? <LoopVideo src={`${M}${e}.mp4`} poster={imagem(e)} label={x.titulo} className="w-full h-full object-cover" />
                // eslint-disable-next-line @next/next/no-img-element
                : <img src={imagem(e)} alt={x.titulo} loading="lazy" className="w-full h-full object-cover" />}
              {legenda && <figcaption className="absolute inset-x-0 bottom-0 px-3 pb-3 pt-10 bg-gradient-to-t from-black/80 to-transparent text-[13px] md:text-sm font-semibold text-white leading-tight">{x.titulo}</figcaption>}
            </figure>
          );
        })}
      </div>
    </div>
  );
}
